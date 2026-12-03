-- ============================================================================
-- CRYPTOZOMBIES — RPC ADMIN: USUÁRIOS CADASTRADOS, VALOR COMPRADO & MINERAÇÃO DIÁRIA
-- Execute este script no SQL Editor do Supabase:
-- https://supabase.com/dashboard/project/gknnbkwykvijewqxmbbr/sql
-- ============================================================================

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS auth_user_id UUID,
  ADD COLUMN IF NOT EXISTS is_admin BOOLEAN NOT NULL DEFAULT FALSE;

CREATE OR REPLACE FUNCTION public.rpc_admin_users_overview()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_is_admin BOOLEAN := FALSE;
  v_users JSONB := '[]'::jsonb;
BEGIN
  -- Verifica se o usuário autenticado é admin (por flag is_admin ou e-mail oficial)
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

  SELECT COALESCE(jsonb_agg(row_to_json(t) ORDER BY t.created_at DESC), '[]'::jsonb)
  INTO v_users
  FROM (
    SELECT
      p.wallet_address,
      p.player_name,
      au.email,
      COALESCE(p.mnc_balance, 0) AS mnc_balance,
      COALESCE(p.usdt_balance, 0) AS usdt_balance,
      COALESCE(p.total_invested, 0) AS total_invested,
      COALESCE(dep.purchased_usdt, 0) AS onchain_purchased_usdt,
      COALESCE(dep.deposits_count, 0) AS deposits_count,
      COALESCE(h.heroes_count, 0) AS heroes_count,
      COALESCE(h.active_heroes_count, 0) AS active_heroes_count,
      ROUND(COALESCE(h.daily_mining_coins, 0), 2) AS estimated_daily_mining_coins,
      ROUND(COALESCE(tx24.claimed_24h_coins, 0), 2) AS claimed_24h_coins,
      p.created_at,
      p.last_login_at
    FROM public.profiles p
    LEFT JOIN auth.users au
      ON au.id = p.auth_user_id
    LEFT JOIN (
      SELECT
        wallet_address,
        SUM(amount_usdt) AS purchased_usdt,
        COUNT(*) AS deposits_count
      FROM public.onchain_deposits
      WHERE status = 'verified'
      GROUP BY wallet_address
    ) dep ON dep.wallet_address = p.wallet_address
    LEFT JOIN (
      SELECT
        wallet_address,
        COUNT(*) AS heroes_count,
        COUNT(*) FILTER (WHERE status = 'work') AS active_heroes_count,
        SUM(COALESCE(coins_per_hour, 0)) * 24 AS daily_mining_coins
      FROM public.user_heroes
      GROUP BY wallet_address
    ) h ON h.wallet_address = p.wallet_address
    LEFT JOIN (
      SELECT
        wallet_address,
        SUM(COALESCE(amount_mnc, 0)) AS claimed_24h_coins
      FROM public.transactions
      WHERE type = 'claim_reward'
        AND created_at >= NOW() - INTERVAL '24 hours'
      GROUP BY wallet_address
    ) tx24 ON tx24.wallet_address = p.wallet_address
  ) t;

  RETURN jsonb_build_object('ok', true, 'users', v_users);
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_admin_users_overview() TO authenticated;

-- Garante flag is_admin = true para renanzanferrari@live.com
UPDATE public.profiles
SET is_admin = TRUE
WHERE auth_user_id IN (
  SELECT id FROM auth.users WHERE LOWER(email) = 'renanzanferrari@live.com'
);
