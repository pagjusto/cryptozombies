-- ============================================================================
-- CRYPTOZOMBIES — RPC ADMIN: POOL DE LIQUIDEZ (ENTRADAS, SAÍDAS, PASSIVO)
-- Execute este script no SQL Editor do Supabase:
-- https://supabase.com/dashboard/project/gknnbkwykvijewqxmbbr/sql
-- ============================================================================

CREATE OR REPLACE FUNCTION public.rpc_admin_liquidity_pool()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_is_admin BOOLEAN := FALSE;
  v_total_deposits_usdt NUMERIC := 0;
  v_deposits_count INTEGER := 0;
  v_paid_withdrawals_usdt NUMERIC := 0;
  v_paid_withdrawals_count INTEGER := 0;
  v_pending_withdrawals_usdt NUMERIC := 0;
  v_pending_withdrawals_count INTEGER := 0;
  v_players_usdt_balance NUMERIC := 0;
  v_players_coins_balance NUMERIC := 0;
  v_players_count INTEGER := 0;
BEGIN
  SELECT EXISTS (
    SELECT 1
    FROM auth.users u
    LEFT JOIN public.profiles p ON p.auth_user_id = u.id
    WHERE u.id = auth.uid()
      AND (
        COALESCE(p.is_admin, FALSE) = TRUE
        OR LOWER(COALESCE(u.email, '')) = 'renanzanferrari@live.com'
      )
  ) INTO v_is_admin;

  IF NOT v_is_admin THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_admin');
  END IF;

  SELECT COALESCE(SUM(amount_usdt), 0), COUNT(*)
  INTO v_total_deposits_usdt, v_deposits_count
  FROM public.onchain_deposits
  WHERE status = 'verified';

  SELECT COALESCE(SUM(net_usdt), 0), COUNT(*)
  INTO v_paid_withdrawals_usdt, v_paid_withdrawals_count
  FROM public.transactions
  WHERE type = 'withdraw' AND status = 'completed';

  SELECT COALESCE(SUM(net_usdt), 0), COUNT(*)
  INTO v_pending_withdrawals_usdt, v_pending_withdrawals_count
  FROM public.transactions
  WHERE type = 'withdraw' AND status = 'pending';

  SELECT
    COALESCE(SUM(usdt_balance), 0),
    COALESCE(SUM(mnc_balance), 0),
    COUNT(*)
  INTO v_players_usdt_balance, v_players_coins_balance, v_players_count
  FROM public.profiles;

  RETURN jsonb_build_object(
    'ok', true,
    'total_deposits_usdt', ROUND(v_total_deposits_usdt, 4),
    'deposits_count', v_deposits_count,
    'paid_withdrawals_usdt', ROUND(v_paid_withdrawals_usdt, 4),
    'paid_withdrawals_count', v_paid_withdrawals_count,
    'pending_withdrawals_usdt', ROUND(v_pending_withdrawals_usdt, 4),
    'pending_withdrawals_count', v_pending_withdrawals_count,
    'players_usdt_balance', ROUND(v_players_usdt_balance, 4),
    'players_coins_balance', ROUND(v_players_coins_balance, 4),
    'players_count', v_players_count
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_admin_liquidity_pool() TO authenticated;
