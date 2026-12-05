-- ============================================================================
-- CRYPTOZOMBIES — RPC PÚBLICA SEGURA PARA VERIFICAR NICKNAME ÚNICO NO CADASTRO
-- Execute este script no SQL Editor do Supabase:
-- https://supabase.com/dashboard/project/gknnbkwykvijewqxmbbr/sql
-- ============================================================================

CREATE OR REPLACE FUNCTION public.rpc_is_nickname_available(
  p_nickname TEXT,
  p_current_wallet TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_clean TEXT := LOWER(TRIM(COALESCE(p_nickname, '')));
  v_taken BOOLEAN := FALSE;
BEGIN
  IF LENGTH(v_clean) < 2 THEN
    RETURN jsonb_build_object('available', false, 'reason', 'O nickname deve ter pelo menos 2 caracteres.');
  END IF;

  -- Verifica em public.profiles e também em contas recém-cadastradas (auth.users metadata)
  SELECT (
    EXISTS (
      SELECT 1
      FROM public.profiles p
      WHERE LOWER(TRIM(COALESCE(p.player_name, ''))) = v_clean
        AND (p_current_wallet IS NULL OR p.wallet_address <> p_current_wallet)
    )
    OR EXISTS (
      SELECT 1
      FROM auth.users u
      WHERE LOWER(TRIM(COALESCE(u.raw_user_meta_data->>'player_name', ''))) = v_clean
        AND (p_current_wallet IS NULL OR ('auth_' || u.id::text) <> p_current_wallet)
    )
  ) INTO v_taken;

  IF v_taken THEN
    RETURN jsonb_build_object('available', false, 'reason', 'Este nome de comandante já está em uso. Escolha outro.');
  END IF;

  RETURN jsonb_build_object('available', true);
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_is_nickname_available(TEXT, TEXT) TO anon, authenticated;
