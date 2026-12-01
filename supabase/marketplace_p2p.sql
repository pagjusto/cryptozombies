-- ============================================================================
-- CRYPTOZOMBIES — MARKETPLACE P2P GLOBAL (TABELA + RPCs ATÔMICAS)
-- Execute este script no SQL Editor do Supabase:
-- https://supabase.com/dashboard/project/gknnbkwykvijewqxmbbr/sql
-- ============================================================================

-- 1. Tabela global de anúncios P2P
CREATE TABLE IF NOT EXISTS public.marketplace_listings (
  id TEXT PRIMARY KEY,
  seller_wallet TEXT NOT NULL REFERENCES public.profiles(wallet_address) ON DELETE CASCADE,
  seller_name TEXT NOT NULL DEFAULT 'Comandante',
  hero_id TEXT NOT NULL,
  miner_data JSONB NOT NULL,
  price_coins NUMERIC(18, 4) NOT NULL CHECK (price_coins > 0),
  status TEXT NOT NULL DEFAULT 'active', -- 'active' | 'sold' | 'cancelled'
  buyer_wallet TEXT,
  fee_coins NUMERIC(18, 4) DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  sold_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_marketplace_active ON public.marketplace_listings(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_marketplace_seller ON public.marketplace_listings(seller_wallet);

ALTER TABLE public.marketplace_listings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Todos podem ver anuncios ativos" ON public.marketplace_listings;
CREATE POLICY "Todos podem ver anuncios ativos"
  ON public.marketplace_listings
  FOR SELECT
  USING (status = 'active' OR public.is_own_wallet(seller_wallet) OR public.is_own_wallet(buyer_wallet));

-- 2. RPC: Anunciar herói à venda (move para custódia do marketplace atomicamente)
CREATE OR REPLACE FUNCTION public.rpc_list_hero_for_sale(
  p_wallet TEXT,
  p_hero_id TEXT,
  p_price_coins NUMERIC,
  p_miner_data JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_seller_name TEXT;
  v_hero_exists BOOLEAN;
  v_listing_id TEXT;
BEGIN
  IF NOT public.is_own_wallet(p_wallet) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'unauthorized_wallet');
  END IF;

  IF p_price_coins IS NULL OR p_price_coins < 1 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_price');
  END IF;

  SELECT EXISTS(
    SELECT 1 FROM public.user_heroes
    WHERE id = p_hero_id AND wallet_address = p_wallet
  ) INTO v_hero_exists;

  IF NOT v_hero_exists THEN
    RETURN jsonb_build_object('ok', false, 'error', 'hero_not_owned');
  END IF;

  SELECT COALESCE(player_name, 'Comandante') INTO v_seller_name
  FROM public.profiles
  WHERE wallet_address = p_wallet;

  v_listing_id := 'listing-' || EXTRACT(EPOCH FROM NOW())::BIGINT::TEXT || '-' || SUBSTRING(gen_random_uuid()::TEXT FROM 1 FOR 6);

  -- Remove herói da equipe ativa para custódia
  DELETE FROM public.user_heroes
  WHERE id = p_hero_id AND wallet_address = p_wallet;

  INSERT INTO public.marketplace_listings (
    id, seller_wallet, seller_name, hero_id, miner_data, price_coins, status
  ) VALUES (
    v_listing_id, p_wallet, v_seller_name, p_hero_id, p_miner_data, p_price_coins, 'active'
  );

  RETURN jsonb_build_object('ok', true, 'listing_id', v_listing_id);
END;
$$;

-- 3. RPC: Cancelar anúncio próprio e devolver herói para a equipe
CREATE OR REPLACE FUNCTION public.rpc_cancel_marketplace_listing(
  p_wallet TEXT,
  p_listing_id TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_listing RECORD;
  v_m JSONB;
BEGIN
  IF NOT public.is_own_wallet(p_wallet) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'unauthorized_wallet');
  END IF;

  SELECT * INTO v_listing
  FROM public.marketplace_listings
  WHERE id = p_listing_id AND status = 'active'
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'listing_not_found');
  END IF;

  IF v_listing.seller_wallet <> p_wallet THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_listing_owner');
  END IF;

  UPDATE public.marketplace_listings
  SET status = 'cancelled'
  WHERE id = p_listing_id;

  v_m := v_listing.miner_data;

  INSERT INTO public.user_heroes (
    id, wallet_address, hero_id, class_id, name, rarity, rarity_name,
    power, speed, durability, current_stamina, max_stamina,
    current_health, max_health, status, weapon_id, equipped_gear, coins_per_hour
  ) VALUES (
    v_listing.hero_id,
    p_wallet,
    COALESCE(v_m->>'heroId', 'verdant'),
    COALESCE(v_m->>'classId', 'explorer'),
    COALESCE(v_m->>'name', 'Sobrevivente'),
    COALESCE(v_m->>'rarity', 'common'),
    COALESCE(v_m->>'rarityName', 'Comum'),
    COALESCE((v_m->>'power')::NUMERIC, 1),
    COALESCE((v_m->>'speed')::NUMERIC, 1),
    COALESCE((v_m->>'durability')::NUMERIC, 100),
    COALESCE((v_m->>'currentStamina')::NUMERIC, 100),
    COALESCE((v_m->>'maxStamina')::NUMERIC, 100),
    COALESCE((v_m->>'currentHealth')::NUMERIC, 100),
    COALESCE((v_m->>'maxHealth')::NUMERIC, 100),
    'work',
    v_m->>'weaponId',
    COALESCE(v_m->'equippedGear', '{}'::jsonb),
    COALESCE((v_m->>'coinsPerHour')::NUMERIC, 2.0)
  )
  ON CONFLICT (id) DO UPDATE SET wallet_address = p_wallet, status = 'work';

  RETURN jsonb_build_object('ok', true, 'listing_id', p_listing_id);
END;
$$;

-- 4. RPC Atômica: Comprar herói de outro jogador (Transfere herói + Coins com taxa de 5%)
CREATE OR REPLACE FUNCTION public.rpc_buy_marketplace_hero(
  p_buyer_wallet TEXT,
  p_listing_id TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_listing RECORD;
  v_buyer_balance NUMERIC;
  v_fee NUMERIC;
  v_seller_net NUMERIC;
  v_m JSONB;
BEGIN
  IF NOT public.is_own_wallet(p_buyer_wallet) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'unauthorized_wallet');
  END IF;

  SELECT * INTO v_listing
  FROM public.marketplace_listings
  WHERE id = p_listing_id AND status = 'active'
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'listing_unavailable');
  END IF;

  IF v_listing.seller_wallet = p_buyer_wallet THEN
    RETURN jsonb_build_object('ok', false, 'error', 'cannot_buy_own_hero');
  END IF;

  SELECT COALESCE(mnc_balance, 0) INTO v_buyer_balance
  FROM public.profiles
  WHERE wallet_address = p_buyer_wallet
  FOR UPDATE;

  IF v_buyer_balance < v_listing.price_coins THEN
    RETURN jsonb_build_object('ok', false, 'error', 'insufficient_balance');
  END IF;

  v_fee := ROUND(v_listing.price_coins * 0.05, 4);
  v_seller_net := v_listing.price_coins - v_fee;

  PERFORM set_config('app.server_authority', 'on', true);

  -- 1. Deduz Coins do comprador
  UPDATE public.profiles
  SET mnc_balance = mnc_balance - v_listing.price_coins
  WHERE wallet_address = p_buyer_wallet;

  -- 2. Credita Coins líquidos ao vendedor (+95%) e registra receita da plataforma (5%)
  UPDATE public.profiles
  SET mnc_balance = COALESCE(mnc_balance, 0) + v_seller_net,
      studio_revenue = COALESCE(studio_revenue, 0) + v_fee
  WHERE wallet_address = v_listing.seller_wallet;

  -- 3. Transfere herói para o comprador
  v_m := v_listing.miner_data;
  INSERT INTO public.user_heroes (
    id, wallet_address, hero_id, class_id, name, rarity, rarity_name,
    power, speed, durability, current_stamina, max_stamina,
    current_health, max_health, status, weapon_id, equipped_gear, coins_per_hour
  ) VALUES (
    v_listing.hero_id,
    p_buyer_wallet,
    COALESCE(v_m->>'heroId', 'verdant'),
    COALESCE(v_m->>'classId', 'explorer'),
    COALESCE(v_m->>'name', 'Sobrevivente'),
    COALESCE(v_m->>'rarity', 'common'),
    COALESCE(v_m->>'rarityName', 'Comum'),
    COALESCE((v_m->>'power')::NUMERIC, 1),
    COALESCE((v_m->>'speed')::NUMERIC, 1),
    100,
    COALESCE((v_m->>'currentStamina')::NUMERIC, 100),
    COALESCE((v_m->>'maxStamina')::NUMERIC, 100),
    COALESCE((v_m->>'maxHealth')::NUMERIC, 100),
    COALESCE((v_m->>'maxHealth')::NUMERIC, 100),
    'work',
    v_m->>'weaponId',
    COALESCE(v_m->'equippedGear', '{}'::jsonb),
    COALESCE((v_m->>'coinsPerHour')::NUMERIC, 2.0)
  )
  ON CONFLICT (id) DO UPDATE SET wallet_address = p_buyer_wallet, status = 'work', durability = 100;

  -- 4. Marca anúncio como vendido
  UPDATE public.marketplace_listings
  SET status = 'sold',
      buyer_wallet = p_buyer_wallet,
      fee_coins = v_fee,
      sold_at = NOW()
  WHERE id = p_listing_id;

  -- 5. Registra transações de compra e venda
  INSERT INTO public.transactions (wallet_address, type, amount_mnc, tax_pct, status, details)
  VALUES
    (p_buyer_wallet, 'market_buy', v_listing.price_coins, 5, 'completed', jsonb_build_object('listing_id', p_listing_id, 'hero_id', v_listing.hero_id)),
    (v_listing.seller_wallet, 'market_sell', v_seller_net, 5, 'completed', jsonb_build_object('listing_id', p_listing_id, 'hero_id', v_listing.hero_id, 'fee_coins', v_fee));

  RETURN jsonb_build_object(
    'ok', true,
    'listing_id', p_listing_id,
    'price_coins', v_listing.price_coins,
    'fee_coins', v_fee,
    'seller_net', v_seller_net
  );
END;
$$;
