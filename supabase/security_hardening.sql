-- ============================================================================
-- CRYPTOZOMBIES — BLINDAGEM DE BANCO (RLS RESTRITIVO + AUTORIDADE NO SERVIDOR)
-- Execute este script no SQL Editor do Supabase:
-- https://supabase.com/dashboard/project/gknnbkwykvijewqxmbbr/sql
-- ============================================================================

-- 1. Colunas auxiliares para rastreio de autoridade e anti-cheat
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES auth.users(id),
  ADD COLUMN IF NOT EXISTS last_mining_claim_at TIMESTAMPTZ DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS is_admin BOOLEAN DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS referral_coins_earned NUMERIC NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_profiles_user_id ON public.profiles(user_id);

-- 2. Tabela de Auditoria de Segurança
CREATE TABLE IF NOT EXISTS public.security_audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  wallet_address TEXT NOT NULL,
  user_id UUID,
  action TEXT NOT NULL,
  details JSONB DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.security_audit_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Admins podem ler logs de auditoria" ON public.security_audit_logs;
CREATE POLICY "Admins podem ler logs de auditoria"
  ON public.security_audit_logs
  FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.user_id = auth.uid() AND p.is_admin = TRUE
    )
  );

-- 3. Função Helper: verifica se a carteira pertence ao usuário autenticado
CREATE OR REPLACE FUNCTION public.is_own_wallet(p_wallet TEXT)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
AS $$
  SELECT
    auth.uid() IS NOT NULL
    AND (
      p_wallet = ('auth_' || auth.uid()::text)
      OR EXISTS (
        SELECT 1 FROM public.profiles p
        WHERE p.wallet_address = p_wallet
          AND p.user_id = auth.uid()
      )
    );
$$;

-- 4. Remover TODAS as políticas antigas permissivas das tabelas protegidas
DO $$
DECLARE
  pol RECORD;
BEGIN
  FOR pol IN
    SELECT schemaname, tablename, policyname
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename IN ('profiles', 'user_heroes', 'user_inventory', 'transactions', 'player_maps')
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I.%I', pol.policyname, pol.schemaname, pol.tablename);
  END LOOP;
END $$;

-- 5. Novas políticas RLS restritas ao dono da conta
-- PROFILES
CREATE POLICY "Jogador le proprio perfil"
  ON public.profiles FOR SELECT
  USING (public.is_own_wallet(wallet_address));

CREATE POLICY "Jogador cria proprio perfil"
  ON public.profiles FOR INSERT
  WITH CHECK (public.is_own_wallet(wallet_address));

CREATE POLICY "Jogador atualiza dados nao-financeiros do perfil"
  ON public.profiles FOR UPDATE
  USING (public.is_own_wallet(wallet_address))
  WITH CHECK (public.is_own_wallet(wallet_address));

-- USER_HEROES
CREATE POLICY "Jogador gerencia proprios herois"
  ON public.user_heroes FOR ALL
  USING (public.is_own_wallet(wallet_address))
  WITH CHECK (public.is_own_wallet(wallet_address));

-- USER_INVENTORY
CREATE POLICY "Jogador gerencia proprio inventario"
  ON public.user_inventory FOR ALL
  USING (public.is_own_wallet(wallet_address))
  WITH CHECK (public.is_own_wallet(wallet_address));

-- TRANSACTIONS (Somente leitura para o jogador; escrita apenas via RPC/Servidor)
CREATE POLICY "Jogador le proprias transacoes"
  ON public.transactions FOR SELECT
  USING (public.is_own_wallet(wallet_address));

-- PLAYER_MAPS
CREATE POLICY "Jogador gerencia proprio mapa"
  ON public.player_maps FOR ALL
  USING (public.is_own_wallet(wallet_address))
  WITH CHECK (public.is_own_wallet(wallet_address));

-- 6. Trigger Anti-Cheat: protege colunas financeiras contra UPDATE direto pelo cliente
CREATE OR REPLACE FUNCTION public.protect_profile_financial_columns()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_server_auth TEXT := current_setting('app.server_authority', true);
BEGIN
  -- Permite alterações financeiras se vierem de service_role ou RPC autorizada
  IF auth.role() = 'service_role' OR v_server_auth = 'on' THEN
    RETURN NEW;
  END IF;

  -- Impede que o cliente altere diretamente saldos, investimento, admin ou bônus de indicação
  IF NEW.mnc_balance IS DISTINCT FROM OLD.mnc_balance THEN
    NEW.mnc_balance := OLD.mnc_balance;
  END IF;
  IF NEW.usdt_balance IS DISTINCT FROM OLD.usdt_balance THEN
    NEW.usdt_balance := OLD.usdt_balance;
  END IF;
  IF NEW.total_invested IS DISTINCT FROM OLD.total_invested THEN
    NEW.total_invested := OLD.total_invested;
  END IF;
  IF NEW.studio_revenue IS DISTINCT FROM OLD.studio_revenue THEN
    NEW.studio_revenue := OLD.studio_revenue;
  END IF;
  IF NEW.referral_coins_earned IS DISTINCT FROM OLD.referral_coins_earned THEN
    NEW.referral_coins_earned := OLD.referral_coins_earned;
  END IF;
  IF NEW.is_admin IS DISTINCT FROM OLD.is_admin THEN
    NEW.is_admin := OLD.is_admin;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_profile_financial_columns ON public.profiles;
CREATE TRIGGER trg_protect_profile_financial_columns
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.protect_profile_financial_columns();

-- 7. RPC Autorizada: Crédito de Mineração com trava de taxa/tempo (Anti-Cheat)
CREATE OR REPLACE FUNCTION public.rpc_credit_mining_reward(
  p_wallet TEXT,
  p_amount_mnc NUMERIC
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_last_claim TIMESTAMPTZ;
  v_elapsed_sec NUMERIC;
  v_max_hourly NUMERIC;
  v_max_allowed NUMERIC;
  v_new_balance NUMERIC;
BEGIN
  IF NOT public.is_own_wallet(p_wallet) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'unauthorized_wallet');
  END IF;

  IF p_amount_mnc IS NULL OR p_amount_mnc <= 0 OR p_amount_mnc > 250 THEN
    INSERT INTO public.security_audit_logs(wallet_address, user_id, action, details)
    VALUES (p_wallet, auth.uid(), 'BLOCKED_MINING_ANOMALY', jsonb_build_object('attempted_amount', p_amount_mnc));
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_amount');
  END IF;

  SELECT last_mining_claim_at INTO v_last_claim
  FROM public.profiles
  WHERE wallet_address = p_wallet
  FOR UPDATE;

  v_elapsed_sec := GREATEST(1, EXTRACT(EPOCH FROM (NOW() - COALESCE(v_last_claim, NOW() - INTERVAL '10 minutes'))));

  SELECT COALESCE(SUM(coins_per_hour), 5) INTO v_max_hourly
  FROM public.user_heroes
  WHERE wallet_address = p_wallet AND status = 'work';

  -- Teto teórico máximo com margem de tolerância de 25% para lag/burst
  v_max_allowed := GREATEST(0.5, (v_max_hourly / 3600.0) * v_elapsed_sec * 1.25);

  IF p_amount_mnc > v_max_allowed THEN
    INSERT INTO public.security_audit_logs(wallet_address, user_id, action, details)
    VALUES (p_wallet, auth.uid(), 'CAPPED_MINING_CLAIM', jsonb_build_object(
      'attempted', p_amount_mnc,
      'max_allowed', v_max_allowed,
      'elapsed_sec', v_elapsed_sec
    ));
    p_amount_mnc := v_max_allowed;
  END IF;

  PERFORM set_config('app.server_authority', 'on', true);

  UPDATE public.profiles
  SET mnc_balance = COALESCE(mnc_balance, 0) + p_amount_mnc,
      last_mining_claim_at = NOW()
  WHERE wallet_address = p_wallet
  RETURNING mnc_balance INTO v_new_balance;

  RETURN jsonb_build_object('ok', true, 'credited', p_amount_mnc, 'new_balance', v_new_balance);
END;
$$;

-- 8. RPC Autorizada: Solicitação de Saque Atômica (Valida saldo e registra transação pendente)
CREATE OR REPLACE FUNCTION public.rpc_request_withdrawal(
  p_wallet TEXT,
  p_amount_mnc NUMERIC,
  p_miner_rate NUMERIC DEFAULT 0.01
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_balance NUMERIC;
  v_invested NUMERIC;
  v_withdrawn_usd NUMERIC;
  v_tax_pct NUMERIC := 15;
  v_gross_usd NUMERIC;
  v_net_usd NUMERIC;
  v_new_balance NUMERIC;
  v_tx_id UUID;
BEGIN
  IF NOT public.is_own_wallet(p_wallet) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'unauthorized_wallet');
  END IF;

  IF p_amount_mnc IS NULL OR p_amount_mnc < 100 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'minimum_withdrawal_100_coins');
  END IF;

  SELECT COALESCE(mnc_balance, 0), COALESCE(total_invested, 0)
  INTO v_balance, v_invested
  FROM public.profiles
  WHERE wallet_address = p_wallet
  FOR UPDATE;

  IF v_balance < p_amount_mnc THEN
    RETURN jsonb_build_object('ok', false, 'error', 'insufficient_balance');
  END IF;

  SELECT COALESCE(SUM(net_usdt), 0) INTO v_withdrawn_usd
  FROM public.transactions
  WHERE wallet_address = p_wallet AND type = 'withdraw' AND status IN ('completed', 'pending');

  -- Tabela progressiva de taxa de saque conforme ROI
  IF v_invested > 0 THEN
    IF v_withdrawn_usd >= v_invested * 2 THEN v_tax_pct := 0;
    ELSIF v_withdrawn_usd >= v_invested THEN v_tax_pct := 5;
    ELSIF v_withdrawn_usd >= v_invested * 0.5 THEN v_tax_pct := 10;
    ELSE v_tax_pct := 15;
    END IF;
  END IF;

  v_gross_usd := p_amount_mnc * COALESCE(p_miner_rate, 0.01);
  v_net_usd := ROUND(v_gross_usd * (1 - v_tax_pct / 100.0), 4);

  PERFORM set_config('app.server_authority', 'on', true);

  UPDATE public.profiles
  SET mnc_balance = mnc_balance - p_amount_mnc
  WHERE wallet_address = p_wallet
  RETURNING mnc_balance INTO v_new_balance;

  INSERT INTO public.transactions (wallet_address, type, amount_mnc, net_usdt, tax_pct, status, details)
  VALUES (
    p_wallet,
    'withdraw',
    p_amount_mnc,
    v_net_usd,
    v_tax_pct,
    'pending',
    jsonb_build_object('gross_usdt', v_gross_usd, 'requested_at', NOW())
  )
  RETURNING id INTO v_tx_id;

  RETURN jsonb_build_object(
    'ok', true,
    'tx_id', v_tx_id,
    'net_usdt', v_net_usd,
    'tax_pct', v_tax_pct,
    'new_balance', v_new_balance
  );
END;
$$;

-- 9. RPC Autorizada: Evolução Permanente da Base Médica
CREATE OR REPLACE FUNCTION public.rpc_upgrade_base(
  p_wallet TEXT,
  p_target_house_id TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_req_frags NUMERIC;
  v_req_coins NUMERIC;
  v_balance NUMERIC;
  v_frags NUMERIC;
BEGIN
  IF NOT public.is_own_wallet(p_wallet) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'unauthorized_wallet');
  END IF;

  IF p_target_house_id = 'reinforced' THEN
    v_req_frags := 20;
    v_req_coins := 1500;
  ELSIF p_target_house_id = 'advanced' THEN
    v_req_frags := 40;
    v_req_coins := 4000;
  ELSE
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_house_tier');
  END IF;

  SELECT COALESCE(mnc_balance, 0) INTO v_balance
  FROM public.profiles WHERE wallet_address = p_wallet FOR UPDATE;

  SELECT COALESCE(construction_fragments, 0) INTO v_frags
  FROM public.user_inventory WHERE wallet_address = p_wallet FOR UPDATE;

  IF v_frags < v_req_frags THEN
    RETURN jsonb_build_object('ok', false, 'error', 'insufficient_fragments');
  END IF;

  IF v_balance < v_req_coins THEN
    RETURN jsonb_build_object('ok', false, 'error', 'insufficient_coins');
  END IF;

  PERFORM set_config('app.server_authority', 'on', true);

  UPDATE public.profiles
  SET mnc_balance = mnc_balance - v_req_coins,
      current_house_id = p_target_house_id
  WHERE wallet_address = p_wallet;

  UPDATE public.user_inventory
  SET construction_fragments = construction_fragments - v_req_frags
  WHERE wallet_address = p_wallet;

  INSERT INTO public.transactions (wallet_address, type, amount_mnc, status, details)
  VALUES (
    p_wallet,
    'upgrade_base',
    v_req_coins,
    'completed',
    jsonb_build_object('target_house_id', p_target_house_id, 'fragments_spent', v_req_frags)
  );

  RETURN jsonb_build_object('ok', true, 'house_id', p_target_house_id);
END;
$$;
