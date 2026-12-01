-- ============================================================================
-- CRYPTOZOMBIES — DEPÓSITOS & SAQUES ON-CHAIN (ANTI-REPLAY + LIQUIDAÇÃO)
-- Execute este script no SQL Editor do Supabase:
-- https://supabase.com/dashboard/project/gknnbkwykvijewqxmbbr/sql
-- ============================================================================

-- 1. Tabela de depósitos on-chain verificados (tx_hash único impede replay attack)
CREATE TABLE IF NOT EXISTS public.onchain_deposits (
  tx_hash TEXT PRIMARY KEY,
  wallet_address TEXT NOT NULL REFERENCES public.profiles(wallet_address) ON DELETE CASCADE,
  payer_address TEXT,
  chain_id TEXT NOT NULL,
  network TEXT NOT NULL,
  amount_usdt NUMERIC(18, 4) NOT NULL CHECK (amount_usdt > 0),
  package_id TEXT,
  status TEXT NOT NULL DEFAULT 'verified', -- 'verified' | 'pending_review'
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_onchain_deposits_wallet ON public.onchain_deposits(wallet_address, created_at DESC);

ALTER TABLE public.onchain_deposits ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Jogador le proprios depositos" ON public.onchain_deposits;
CREATE POLICY "Jogador le proprios depositos"
  ON public.onchain_deposits
  FOR SELECT
  USING (public.is_own_wallet(wallet_address));

-- 2. RPC: Registra depósito on-chain verificado (bloqueia reutilização do mesmo tx_hash)
CREATE OR REPLACE FUNCTION public.rpc_register_verified_deposit(
  p_wallet TEXT,
  p_tx_hash TEXT,
  p_payer_address TEXT,
  p_chain_id TEXT,
  p_network TEXT,
  p_amount_usdt NUMERIC,
  p_package_id TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_exists BOOLEAN;
BEGIN
  IF p_tx_hash IS NULL OR LENGTH(TRIM(p_tx_hash)) < 10 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_tx_hash');
  END IF;

  SELECT EXISTS(
    SELECT 1 FROM public.onchain_deposits WHERE LOWER(tx_hash) = LOWER(TRIM(p_tx_hash))
  ) INTO v_exists;

  IF v_exists THEN
    RETURN jsonb_build_object('ok', false, 'error', 'tx_hash_already_used');
  END IF;

  PERFORM set_config('app.server_authority', 'on', true);

  INSERT INTO public.onchain_deposits (
    tx_hash, wallet_address, payer_address, chain_id, network, amount_usdt, package_id, status
  ) VALUES (
    LOWER(TRIM(p_tx_hash)), p_wallet, p_payer_address, p_chain_id, p_network, p_amount_usdt, p_package_id, 'verified'
  );

  UPDATE public.profiles
  SET total_invested = COALESCE(total_invested, 0) + p_amount_usdt
  WHERE wallet_address = p_wallet;

  INSERT INTO public.transactions (wallet_address, type, net_usdt, status, details)
  VALUES (
    p_wallet,
    'deposit_usdt',
    p_amount_usdt,
    'completed',
    jsonb_build_object(
      'tx_hash', LOWER(TRIM(p_tx_hash)),
      'chain_id', p_chain_id,
      'network', p_network,
      'package_id', p_package_id
    )
  );

  RETURN jsonb_build_object('ok', true, 'tx_hash', LOWER(TRIM(p_tx_hash)));
END;
$$;

-- 3. RPC Admin: Liquidar ou estornar saque pendente
CREATE OR REPLACE FUNCTION public.rpc_admin_settle_withdrawal(
  p_tx_id UUID,
  p_status TEXT, -- 'completed' | 'failed'
  p_payout_tx_hash TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_tx RECORD;
  v_is_admin BOOLEAN := FALSE;
BEGIN
  IF auth.role() <> 'service_role' THEN
    SELECT EXISTS(
      SELECT 1 FROM public.profiles WHERE user_id = auth.uid() AND is_admin = TRUE
    ) INTO v_is_admin;
    IF NOT v_is_admin THEN
      RETURN jsonb_build_object('ok', false, 'error', 'admin_only');
    END IF;
  END IF;

  SELECT * INTO v_tx
  FROM public.transactions
  WHERE id = p_tx_id AND type = 'withdraw' AND status = 'pending'
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'pending_withdrawal_not_found');
  END IF;

  PERFORM set_config('app.server_authority', 'on', true);

  IF p_status = 'completed' THEN
    UPDATE public.transactions
    SET status = 'completed',
        details = COALESCE(details, '{}'::jsonb) || jsonb_build_object(
          'payout_tx_hash', p_payout_tx_hash,
          'settled_at', NOW()
        )
    WHERE id = p_tx_id;
    RETURN jsonb_build_object('ok', true, 'status', 'completed');
  ELSIF p_status = 'failed' THEN
    -- Estorna os Coins ao jogador automaticamente em caso de falha/rejeição
    UPDATE public.profiles
    SET mnc_balance = COALESCE(mnc_balance, 0) + v_tx.amount_mnc
    WHERE wallet_address = v_tx.wallet_address;

    UPDATE public.transactions
    SET status = 'failed',
        details = COALESCE(details, '{}'::jsonb) || jsonb_build_object('refunded_at', NOW())
    WHERE id = p_tx_id;
    RETURN jsonb_build_object('ok', true, 'status', 'failed_refunded');
  END IF;

  RETURN jsonb_build_object('ok', false, 'error', 'invalid_status');
END;
$$;
