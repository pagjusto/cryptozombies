-- ============================================================================
-- CRYPTOZOMBIES — RPC AUTORIZADA: DÉBITO DE SALDO (BAÚS, CONTRATOS, UPGRADES)
-- Execute este script no SQL Editor do Supabase:
-- https://supabase.com/dashboard/project/gknnbkwykvijewqxmbbr/sql
-- ============================================================================

CREATE OR REPLACE FUNCTION public.rpc_spend_player_balance(
  p_wallet TEXT,
  p_currency TEXT,
  p_amount NUMERIC,
  p_reason TEXT DEFAULT 'Compra no jogo',
  p_tx_type TEXT DEFAULT 'buy_chest',
  p_add_invested_usdt NUMERIC DEFAULT 0
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_mnc NUMERIC := 0;
  v_usdt NUMERIC := 0;
  v_invested NUMERIC := 0;
  v_curr TEXT := LOWER(TRIM(COALESCE(p_currency, 'coins')));
BEGIN
  IF NOT public.is_own_wallet(p_wallet) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'unauthorized_wallet');
  END IF;

  IF p_amount IS NULL OR p_amount <= 0 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_amount');
  END IF;

  SELECT COALESCE(mnc_balance, 0), COALESCE(usdt_balance, 0), COALESCE(total_invested, 0)
  INTO v_mnc, v_usdt, v_invested
  FROM public.profiles
  WHERE wallet_address = p_wallet
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'profile_not_found');
  END IF;

  IF v_curr IN ('usdt', 'usd') THEN
    IF v_usdt + 0.0001 < p_amount THEN
      RETURN jsonb_build_object('ok', false, 'error', 'insufficient_usdt', 'usdt_balance', v_usdt);
    END IF;
    v_usdt := GREATEST(0, v_usdt - p_amount);
  ELSE
    IF v_mnc + 0.0001 < p_amount THEN
      RETURN jsonb_build_object('ok', false, 'error', 'insufficient_coins', 'mnc_balance', v_mnc);
    END IF;
    v_mnc := GREATEST(0, v_mnc - p_amount);
  END IF;

  IF COALESCE(p_add_invested_usdt, 0) > 0 THEN
    v_invested := v_invested + p_add_invested_usdt;
  END IF;

  PERFORM set_config('app.server_authority', 'on', true);

  UPDATE public.profiles
  SET mnc_balance = ROUND(v_mnc, 4),
      usdt_balance = ROUND(v_usdt, 4),
      total_invested = ROUND(v_invested, 4),
      updated_at = NOW()
  WHERE wallet_address = p_wallet;

  INSERT INTO public.transactions (wallet_address, type, amount_mnc, net_usdt, tax_pct, details, status)
  VALUES (
    p_wallet,
    COALESCE(NULLIF(TRIM(p_tx_type), ''), 'buy_chest'),
    CASE WHEN v_curr IN ('usdt', 'usd') THEN 0 ELSE ROUND(p_amount, 4) END,
    CASE WHEN v_curr IN ('usdt', 'usd') THEN ROUND(p_amount, 4) ELSE 0 END,
    0,
    jsonb_build_object('reason', COALESCE(p_reason, ''), 'currency', v_curr),
    'completed'
  );

  RETURN jsonb_build_object(
    'ok', true,
    'mnc_balance', ROUND(v_mnc, 4),
    'usdt_balance', ROUND(v_usdt, 4),
    'total_invested', ROUND(v_invested, 4)
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_spend_player_balance(TEXT, TEXT, NUMERIC, TEXT, TEXT, NUMERIC) TO authenticated;
