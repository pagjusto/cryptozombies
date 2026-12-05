-- ============================================================================
-- CRYPTOZOMBIES — VALIDADOR DE SESSÃO ÚNICA (ANTI-FRAUDE MULTI-ABA / MULTI-LOGIN)
-- Execute este script no SQL Editor do Supabase:
-- https://supabase.com/dashboard/project/gknnbkwykvijewqxmbbr/sql
-- ============================================================================

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS active_session_token TEXT,
  ADD COLUMN IF NOT EXISTS active_session_at TIMESTAMPTZ;

CREATE OR REPLACE FUNCTION public.rpc_claim_active_session(
  p_wallet TEXT,
  p_session_token TEXT,
  p_force BOOLEAN DEFAULT FALSE
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_cur_token TEXT;
  v_cur_at TIMESTAMPTZ;
  v_is_active_elsewhere BOOLEAN := FALSE;
BEGIN
  IF NOT public.is_own_wallet(p_wallet) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'unauthorized_wallet');
  END IF;

  SELECT active_session_token, active_session_at
  INTO v_cur_token, v_cur_at
  FROM public.profiles
  WHERE wallet_address = p_wallet
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', true, 'claimed', true);
  END IF;

  v_is_active_elsewhere := (
    v_cur_token IS NOT NULL
    AND v_cur_token <> p_session_token
    AND v_cur_at IS NOT NULL
    AND v_cur_at >= NOW() - INTERVAL '45 seconds'
  );

  IF v_is_active_elsewhere AND NOT COALESCE(p_force, FALSE) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'session_already_active');
  END IF;

  UPDATE public.profiles
  SET active_session_token = p_session_token,
      active_session_at = NOW()
  WHERE wallet_address = p_wallet;

  RETURN jsonb_build_object('ok', true, 'claimed', true);
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_heartbeat_active_session(
  p_wallet TEXT,
  p_session_token TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_cur_token TEXT;
BEGIN
  IF NOT public.is_own_wallet(p_wallet) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'unauthorized_wallet');
  END IF;

  SELECT active_session_token INTO v_cur_token
  FROM public.profiles
  WHERE wallet_address = p_wallet;

  IF v_cur_token IS NOT NULL AND v_cur_token <> p_session_token THEN
    RETURN jsonb_build_object('ok', false, 'error', 'session_replaced');
  END IF;

  UPDATE public.profiles
  SET active_session_token = p_session_token,
      active_session_at = NOW()
  WHERE wallet_address = p_wallet;

  RETURN jsonb_build_object('ok', true);
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_release_active_session(
  p_wallet TEXT,
  p_session_token TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
BEGIN
  IF NOT public.is_own_wallet(p_wallet) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'unauthorized_wallet');
  END IF;

  UPDATE public.profiles
  SET active_session_token = NULL,
      active_session_at = NULL
  WHERE wallet_address = p_wallet
    AND active_session_token = p_session_token;

  RETURN jsonb_build_object('ok', true);
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_claim_active_session(TEXT, TEXT, BOOLEAN) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_heartbeat_active_session(TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_release_active_session(TEXT, TEXT) TO authenticated;
