// ============================================================================
// CRYPTOZOMBIES — SERVIÇO DE SINCRONIZAÇÃO EM NUVEM (SUPABASE)
// ============================================================================

import { supabase, isSupabaseConfigured } from '../lib/supabaseClient';
import { sanitizeMinerCoinsPerHour, getHeroBaseCoinsPerHour } from '../data/cryptoZombiesConfig';

/**
 * Carrega todos os dados do jogador a partir do Supabase.
 * Se o jogador não existir no Supabase, retorna null para que os dados locais sejam migrados.
 */
export async function loadPlayerDataFromSupabase(walletAddress) {
  if (!isSupabaseConfigured || !supabase || !walletAddress) return null;

  try {
    // 1. Busca perfil do jogador
    const { data: profile, error: profileErr } = await supabase
      .from('profiles')
      .select('*')
      .eq('wallet_address', walletAddress)
      .maybeSingle();

    if (profileErr) {
      console.warn('[Supabase] Erro ao buscar perfil:', profileErr.message);
      return null;
    }

    if (!profile) return null; // Jogador novo, precisa de migração inicial

    // 2. Busca lista de heróis
    const { data: heroes, error: heroesErr } = await supabase
      .from('user_heroes')
      .select('*')
      .eq('wallet_address', walletAddress)
      .order('order_index', { ascending: true });

    if (heroesErr) {
      console.warn('[Supabase] Erro ao buscar heróis:', heroesErr.message);
    }

    // 3. Busca inventário e baús
    const { data: inventory, error: invErr } = await supabase
      .from('user_inventory')
      .select('*')
      .eq('wallet_address', walletAddress)
      .maybeSingle();

    if (invErr) {
      console.warn('[Supabase] Erro ao buscar inventário:', invErr.message);
    }

    // 4. Mapeia heróis para o formato interno do jogo com taxas de mineração oficiais e contagem real de idade
    const mappedHeroes = (heroes || []).map(h => {
      const createdAt = h.created_at ? new Date(h.created_at).getTime() : Date.now();
      const firstCombatAt = (h.equipped_gear && typeof h.equipped_gear._firstCombatAt === 'number')
        ? h.equipped_gear._firstCombatAt
        : (h.status === 'work' ? createdAt : null);

      return sanitizeMinerCoinsPerHour({
        id: h.id,
        heroId: h.hero_id,
        classId: h.class_id,
        name: h.name,
        rarity: h.rarity,
        rarityName: h.rarity_name,
        power: Number(h.power),
        speed: Number(h.speed),
        durability: Number(h.durability),
        currentStamina: Number(h.currentStamina !== undefined ? h.currentStamina : (h.current_stamina !== undefined ? h.current_stamina : 100)),
        maxStamina: Number(h.max_stamina || 100),
        currentHealth: Number(h.currentHealth !== undefined ? h.currentHealth : (h.current_health !== undefined ? h.current_health : 100)),
        maxHealth: Number(h.max_health || 100),
        status: h.status,
        weaponId: h.weapon_id,
        equippedGear: h.equipped_gear || {},
        coinsPerHour: Number(h.coins_per_hour),
        createdAt,
        firstCombatAt
      });
    });

    return {
      profile: {
        walletAddress: profile.wallet_address,
        playerName: profile.player_name,
        playerAvatar: profile.player_avatar,
        mncBalance: Number(profile.mnc_balance),
        usdtBalance: Number(profile.usdt_balance),
        totalInvested: Number(profile.total_invested),
        studioRevenue: Number(profile.studio_revenue),
        currentHouseId: profile.current_house_id,
        lastActiveAt: profile.last_login_at || profile.updated_at || null
      },
      heroes: mappedHeroes.length > 0 ? mappedHeroes : null,
      inventory: inventory ? {
        inventoryChests: inventory.inventory_chests || [],
        purchasedChests: inventory.purchased_chests || [],
        gearStash: inventory.gear_stash || [],
        constructionChests: inventory.construction_chests || [],
        constructionFragments: Number(inventory.construction_fragments || 0)
      } : null
    };
  } catch (err) {
    console.warn('[Supabase] Falha de conexão ao carregar dados:', err);
    return null;
  }
}

/**
 * Sincroniza o perfil do jogador no Supabase
 */
export async function syncProfileToSupabase(walletAddress, data) {
  if (!isSupabaseConfigured || !supabase || !walletAddress) return;

  try {
    const { data: authData } = await supabase.auth.getUser();
    const userId = authData?.user?.id || null;

    const payload = {
      wallet_address: walletAddress,
      ...(userId ? { auth_user_id: userId, user_id: userId } : {}),
      player_name: data.playerName || 'Comandante das Minas',
      player_avatar: data.playerAvatar || 'hunter',
      mnc_balance: data.mncBalance !== undefined ? Number(data.mncBalance) : 0,
      usdt_balance: data.usdtBalance !== undefined ? Number(data.usdtBalance) : 0,
      total_invested: data.totalInvested !== undefined ? Number(data.totalInvested) : 0,
      studio_revenue: data.studioRevenue !== undefined ? Number(data.studioRevenue) : 0,
      current_house_id: data.currentHouseId || 'tiny',
      last_login_at: new Date().toISOString()
    };

    const { error } = await supabase
      .from('profiles')
      .upsert(payload, { onConflict: 'wallet_address' });

    if (error) {
      console.warn('[Supabase] Erro ao sincronizar perfil:', error.message);
    }
  } catch (err) {
    console.warn('[Supabase] Falha ao sincronizar perfil:', err);
  }
}

/**
 * Verifica se um nickname já está em uso por outro jogador (case-insensitive).
 * Nunca permite dois usuários com o mesmo nickname.
 */
export async function isNicknameAvailable(nickname, currentAccountKey = null) {
  const clean = (nickname || '').trim();
  if (clean.length < 2) {
    return { available: false, reason: 'O nickname deve ter pelo menos 2 caracteres.' };
  }

  if (!isSupabaseConfigured || !supabase) {
    return { available: true };
  }

  try {
    // 1. Tenta RPC SECURITY DEFINER (funciona mesmo antes do login com RLS ativo)
    const { data: rpcData, error: rpcErr } = await supabase.rpc('rpc_is_nickname_available', {
      p_nickname: clean,
      p_current_wallet: currentAccountKey || null
    });
    if (!rpcErr && typeof rpcData?.available === 'boolean') {
      return rpcData;
    }

    // 2. Fallback direto caso a RPC ainda não tenha sido aplicada
    const { data, error } = await supabase
      .from('profiles')
      .select('wallet_address, player_name')
      .ilike('player_name', clean)
      .limit(5);

    if (error) {
      console.warn('[Supabase] Erro ao verificar disponibilidade de nickname:', error.message);
      return { available: true };
    }

    const takenByOther = (data || []).some((row) => {
      if (!row?.player_name) return false;
      const sameName = row.player_name.trim().toLowerCase() === clean.toLowerCase();
      if (!sameName) return false;
      if (currentAccountKey && row.wallet_address === currentAccountKey) return false;
      return true;
    });

    if (takenByOther) {
      return { available: false, reason: 'Este nickname já está em uso por outro jogador. Escolha outro.' };
    }

    return { available: true };
  } catch (err) {
    console.warn('[Supabase] Falha ao verificar nickname:', err);
    return { available: true };
  }
}

/**
 * Sincroniza a lista de heróis do jogador no Supabase
 */
export async function syncHeroesToSupabase(walletAddress, heroes = []) {
  if (!isSupabaseConfigured || !supabase || !walletAddress || !heroes.length) return;

  try {
    const records = heroes.map((h, idx) => {
      const gear = { ...(h.equippedGear || {}) };
      if (h.firstCombatAt) {
        gear._firstCombatAt = h.firstCombatAt;
      }
      return {
        id: h.id || `hero_${idx}_${Date.now()}`,
        wallet_address: walletAddress,
        hero_id: h.heroId || h.classId || 'verdant',
        class_id: h.classId || 'explorer',
        name: h.name || 'Sobrevivente',
        rarity: h.rarity || 'common',
        rarity_name: h.rarityName || 'Comum',
        power: Number(h.power || 1),
        speed: Number(h.speed || 1),
        durability: Number(h.durability !== undefined ? h.durability : 100),
        current_stamina: Number(h.currentStamina !== undefined ? h.currentStamina : 100),
        max_stamina: Number(h.maxStamina || 100),
        current_health: Number(h.currentHealth !== undefined ? h.currentHealth : 100),
        max_health: Number(h.maxHealth || 100),
        status: h.status || 'work',
        weapon_id: h.weaponId || null,
        equipped_gear: gear,
        coins_per_hour: Number(h.coinsPerHour || getHeroBaseCoinsPerHour(h.rarity, h.power)),
        order_index: idx
      };
    });

    const { error } = await supabase
      .from('user_heroes')
      .upsert(records, { onConflict: 'id' });

    if (error) {
      console.warn('[Supabase] Erro ao sincronizar heróis:', error.message);
    }
  } catch (err) {
    console.warn('[Supabase] Falha ao sincronizar heróis:', err);
  }
}

/**
 * Sincroniza o inventário e baús do jogador
 */
export async function syncInventoryToSupabase(walletAddress, invData = {}) {
  if (!isSupabaseConfigured || !supabase || !walletAddress) return;

  try {
    const payload = {
      wallet_address: walletAddress,
      inventory_chests: invData.inventoryChests || [],
      purchased_chests: invData.purchasedChests || [],
      gear_stash: invData.gearStash || [],
      construction_chests: invData.constructionChests || [],
      construction_fragments: Number(invData.constructionFragments || 0)
    };

    const { error } = await supabase
      .from('user_inventory')
      .upsert(payload, { onConflict: 'wallet_address' });

    if (error) {
      console.warn('[Supabase] Erro ao sincronizar inventário:', error.message);
    }
  } catch (err) {
    console.warn('[Supabase] Falha ao sincronizar inventário:', err);
  }
}

/**
 * Registra uma transação financeira ou de jogo no Supabase
 */
export async function logTransactionToSupabase(walletAddress, tx) {
  if (!isSupabaseConfigured || !supabase || !walletAddress || !tx) return;

  try {
    const payload = {
      wallet_address: walletAddress,
      type: tx.type || 'generic',
      amount_mnc: Number(tx.amountMnc || 0),
      net_usdt: Number(tx.netUsdt || 0),
      tax_pct: Number(tx.taxPct || 0),
      details: tx.details || {},
      status: tx.status || 'completed'
    };

    const { error } = await supabase
      .from('transactions')
      .insert([payload]);

    if (error) {
      console.warn('[Supabase] Erro ao registrar transação:', error.message);
    }
  } catch (err) {
    console.warn('[Supabase] Falha ao registrar transação:', err);
  }
}

/**
 * Credita recompensa de mineração validada pelo servidor (Anti-Cheat RPC)
 */
export async function creditMiningOnServer(walletAddress, amountMnc) {
  if (!isSupabaseConfigured || !supabase || !walletAddress || !amountMnc || amountMnc <= 0) {
    return null;
  }
  try {
    const { data, error } = await supabase.rpc('rpc_credit_mining_reward', {
      p_wallet: walletAddress,
      p_amount_mnc: Number(amountMnc)
    });
    if (error) {
      console.warn('[Supabase RPC] creditMiningOnServer fallback:', error.message);
      return null;
    }
    return data;
  } catch (err) {
    console.warn('[Supabase RPC] Falha em creditMiningOnServer:', err);
    return null;
  }
}

/**
 * Solicita saque de forma atômica no servidor (valida saldo e registra pendente)
 */
export async function requestWithdrawalOnServer(walletAddress, amountMnc, minerRate = 0.01) {
  if (!isSupabaseConfigured || !supabase || !walletAddress || !amountMnc) {
    return null;
  }
  try {
    const { data, error } = await supabase.rpc('rpc_request_withdrawal', {
      p_wallet: walletAddress,
      p_amount_mnc: Number(amountMnc),
      p_miner_rate: Number(minerRate)
    });
    if (error) {
      console.warn('[Supabase RPC] requestWithdrawalOnServer fallback:', error.message);
      return null;
    }
    return data;
  } catch (err) {
    console.warn('[Supabase RPC] Falha em requestWithdrawalOnServer:', err);
    return null;
  }
}

/**
 * Evolui a Base Médica de forma atômica no servidor (deduz fragmentos e Coins)
 */
export async function upgradeBaseOnServer(walletAddress, targetHouseId) {
  if (!isSupabaseConfigured || !supabase || !walletAddress || !targetHouseId) {
    return null;
  }
  try {
    const { data, error } = await supabase.rpc('rpc_upgrade_base', {
      p_wallet: walletAddress,
      p_target_house_id: targetHouseId
    });
    if (error) {
      console.warn('[Supabase RPC] upgradeBaseOnServer fallback:', error.message);
      return null;
    }
    return data;
  } catch (err) {
    console.warn('[Supabase RPC] Falha em upgradeBaseOnServer:', err);
    return null;
  }
}

/**
 * Busca anúncios ativos do Marketplace P2P Global
 */
export async function fetchGlobalMarketplaceListings(currentWallet = null) {
  if (!isSupabaseConfigured || !supabase) return null;
  try {
    const { data, error } = await supabase
      .from('marketplace_listings')
      .select('*')
      .eq('status', 'active')
      .order('created_at', { ascending: false })
      .limit(100);

    if (error) {
      console.warn('[Supabase Market] Erro ao buscar anúncios:', error.message);
      return null;
    }

    return (data || []).map((row) => ({
      id: row.id,
      seller: row.seller_wallet === currentWallet ? 'Você (Minha Carteira)' : (row.seller_name || 'Comandante'),
      sellerWallet: row.seller_wallet,
      isMyListing: Boolean(currentWallet && row.seller_wallet === currentWallet),
      miner: row.miner_data || {},
      priceBcoin: Number(row.price_coins || 0),
      listedAt: row.created_at ? new Date(row.created_at).toLocaleString('pt-BR') : 'Recente'
    }));
  } catch (err) {
    console.warn('[Supabase Market] Falha ao buscar anúncios:', err);
    return null;
  }
}

/**
 * Anuncia herói no Marketplace P2P Global (atômico no servidor)
 */
export async function listHeroInMarketplaceOnServer(walletAddress, heroId, priceCoins, minerData) {
  if (!isSupabaseConfigured || !supabase || !walletAddress || !heroId) return null;
  try {
    const { data, error } = await supabase.rpc('rpc_list_hero_for_sale', {
      p_wallet: walletAddress,
      p_hero_id: heroId,
      p_price_coins: Number(priceCoins),
      p_miner_data: minerData
    });
    if (error) {
      console.warn('[Supabase Market RPC] listHero fallback:', error.message);
      return null;
    }
    return data;
  } catch (err) {
    console.warn('[Supabase Market RPC] Falha em listHeroInMarketplaceOnServer:', err);
    return null;
  }
}

/**
 * Cancela anúncio próprio no Marketplace P2P Global (devolve herói)
 */
export async function cancelMarketplaceListingOnServer(walletAddress, listingId) {
  if (!isSupabaseConfigured || !supabase || !walletAddress || !listingId) return null;
  try {
    const { data, error } = await supabase.rpc('rpc_cancel_marketplace_listing', {
      p_wallet: walletAddress,
      p_listing_id: listingId
    });
    if (error) {
      console.warn('[Supabase Market RPC] cancelListing fallback:', error.message);
      return null;
    }
    return data;
  } catch (err) {
    console.warn('[Supabase Market RPC] Falha em cancelMarketplaceListingOnServer:', err);
    return null;
  }
}

/**
 * Compra herói no Marketplace P2P Global (transferência atômica + 5% taxa)
 */
export async function buyMarketplaceHeroOnServer(buyerWallet, listingId) {
  if (!isSupabaseConfigured || !supabase || !buyerWallet || !listingId) return null;
  try {
    const { data, error } = await supabase.rpc('rpc_buy_marketplace_hero', {
      p_buyer_wallet: buyerWallet,
      p_listing_id: listingId
    });
    if (error) {
      console.warn('[Supabase Market RPC] buyHero fallback:', error.message);
      return null;
    }
    return data;
  } catch (err) {
    console.warn('[Supabase Market RPC] Falha em buyMarketplaceHeroOnServer:', err);
    return null;
  }
}

/**
 * Verifica depósito USDT on-chain via Edge Function + registra anti-replay no Supabase
 */
export async function verifyOnchainDepositOnServer({ walletAddress, txHash, chainId, network, expectedUsdt, packageId }) {
  if (!isSupabaseConfigured || !supabase || !walletAddress || !txHash) return null;
  try {
    // 1. Tenta validar via Edge Function (verifica eth_getTransactionReceipt na blockchain)
    const { data: fnData, error: fnErr } = await supabase.functions.invoke('verify-usdt-deposit', {
      body: { walletAddress, txHash, chainId, expectedUsdt, packageId }
    });
    if (!fnErr && fnData?.ok) {
      return fnData;
    }

    // 2. Fallback para RPC anti-replay direta caso a Edge Function ainda não esteja implantada
    const { data: rpcData, error: rpcErr } = await supabase.rpc('rpc_register_verified_deposit', {
      p_wallet: walletAddress,
      p_tx_hash: txHash,
      p_payer_address: walletAddress,
      p_chain_id: chainId || '0x38',
      p_network: network || 'BNB Smart Chain',
      p_amount_usdt: Number(expectedUsdt || 0),
      p_package_id: packageId || null
    });
    if (rpcErr) {
      console.warn('[Supabase Deposit] Fallback RPC erro:', rpcErr.message);
      return null;
    }
    return rpcData;
  } catch (err) {
    console.warn('[Supabase Deposit] Falha ao verificar depósito on-chain:', err);
    return null;
  }
}

/**
 * Busca saques pendentes para aprovação manual no Painel Admin
 */
export async function fetchPendingWithdrawals() {
  if (!isSupabaseConfigured || !supabase) return [];
  try {
    const { data, error } = await supabase
      .from('transactions')
      .select('*')
      .eq('type', 'withdraw')
      .eq('status', 'pending')
      .order('created_at', { ascending: true });

    if (error) {
      console.warn('[Supabase Admin] Erro ao buscar saques pendentes:', error.message);
      return [];
    }
    return data || [];
  } catch (err) {
    console.warn('[Supabase Admin] Falha ao buscar saques pendentes:', err);
    return [];
  }
}

/**
 * Liquida ou estorna saque pendente manualmente via Painel Admin
 */
export async function settleWithdrawalOnServer(txId, status, payoutTxHash = null) {
  if (!isSupabaseConfigured || !supabase || !txId) return null;
  try {
    const { data, error } = await supabase.rpc('rpc_admin_settle_withdrawal', {
      p_tx_id: txId,
      p_status: status,
      p_payout_tx_hash: payoutTxHash || null
    });
    if (error) {
      console.warn('[Supabase Admin] Erro ao liquidar saque:', error.message);
      return { ok: false, error: error.message };
    }
    return data;
  } catch (err) {
    console.warn('[Supabase Admin] Falha em settleWithdrawalOnServer:', err);
    return { ok: false, error: String(err) };
  }
}

/**
 * Busca visão geral dos usuários cadastrados, valor comprado e mineração diária (apenas Admin)
 */
export async function fetchAdminUsersOverview() {
  if (!isSupabaseConfigured || !supabase) {
    return { ok: false, error: 'supabase_not_configured', users: [] };
  }
  try {
    const { data, error } = await supabase.rpc('rpc_admin_users_overview');
    if (error) {
      console.warn('[Supabase Admin] Erro ao buscar usuários:', error.message);
      return { ok: false, error: error.message, users: [] };
    }
    if (!data?.ok) {
      return { ok: false, error: data?.error || 'unknown_error', users: [] };
    }
    return { ok: true, users: data.users || [] };
  } catch (err) {
    console.warn('[Supabase Admin] Falha em fetchAdminUsersOverview:', err);
    return { ok: false, error: String(err), users: [] };
  }
}

/**
 * Busca métricas da Pool de Liquidez no Supabase (apenas Admin)
 */
export async function fetchAdminLiquidityPool() {
  if (!isSupabaseConfigured || !supabase) {
    return { ok: false, error: 'supabase_not_configured' };
  }
  try {
    const { data, error } = await supabase.rpc('rpc_admin_liquidity_pool');
    if (!error && data?.ok) {
      return { ok: true, fromRpc: true, ...data };
    }
    // Fallback usando rpc_admin_users_overview + saques pendentes caso rpc_admin_liquidity_pool ainda não tenha sido executada
    const [usersRes, pendingList] = await Promise.all([
      fetchAdminUsersOverview(),
      fetchPendingWithdrawals(),
    ]);
    if (usersRes?.ok) {
      const users = usersRes.users || [];
      const total_deposits_usdt = users.reduce((s, u) => s + Number(u.onchain_purchased_usdt || 0), 0);
      const deposits_count = users.reduce((s, u) => s + Number(u.deposits_count || 0), 0);
      const players_usdt_balance = users.reduce((s, u) => s + Number(u.usdt_balance || 0), 0);
      const players_coins_balance = users.reduce((s, u) => s + Number(u.mnc_balance || 0), 0);
      const pending_withdrawals_usdt = (pendingList || []).reduce((s, w) => s + Number(w.net_usdt || 0), 0);
      return {
        ok: true,
        fromRpc: false,
        total_deposits_usdt,
        deposits_count,
        paid_withdrawals_usdt: 0,
        paid_withdrawals_count: 0,
        pending_withdrawals_usdt,
        pending_withdrawals_count: (pendingList || []).length,
        players_usdt_balance,
        players_coins_balance,
        players_count: users.length,
      };
    }
    return { ok: false, error: error?.message || data?.error || 'unknown_error' };
  } catch (err) {
    console.warn('[Supabase Admin] Falha em fetchAdminLiquidityPool:', err);
    return { ok: false, error: String(err) };
  }
}

/**
 * Consulta saldo real on-chain (USDT BEP-20 + BNB) da carteira tesouraria na BNB Smart Chain
 */
export async function fetchTreasuryOnChainBalance(
  treasuryAddress = '0x51435A318BE0BBc9Bc0C3988511CFf0A4870Ae85'
) {
  const BSC_RPC = 'https://bsc-dataseed.binance.org';
  const BSC_USDT = '0x55d398326f99059ff775485246999027b3197955';
  const cleanAddr = treasuryAddress.toLowerCase().replace(/^0x/, '').padStart(64, '0');
  const balanceOfData = `0x70a08231${cleanAddr}`;

  try {
    const [usdtRes, bnbRes] = await Promise.all([
      fetch(BSC_RPC, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'eth_call',
          params: [{ to: BSC_USDT, data: balanceOfData }, 'latest'],
        }),
      }).then((r) => r.json()),
      fetch(BSC_RPC, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 2,
          method: 'eth_getBalance',
          params: [treasuryAddress, 'latest'],
        }),
      }).then((r) => r.json()),
    ]);

    const parse18 = (hex) => {
      if (!hex || hex === '0x') return 0;
      const bi = BigInt(hex);
      const divisor = 10n ** 18n;
      return Number(bi / divisor) + Number(bi % divisor) / 1e18;
    };

    return {
      ok: true,
      usdtBsc: parse18(usdtRes?.result),
      bnbBsc: parse18(bnbRes?.result),
      treasuryAddress,
    };
  } catch (err) {
    return { ok: false, error: String(err), usdtBsc: 0, bnbBsc: 0, treasuryAddress };
  }
}

/**
 * Debita saldo (Coins ou USDT) de forma atômica no servidor via RPC autorizada
 */
export async function spendBalanceOnServer(
  walletAddress,
  currency,
  amount,
  reason = 'Compra no jogo',
  txType = 'buy_chest',
  addInvestedUsdt = 0
) {
  if (!isSupabaseConfigured || !supabase || !walletAddress || !(Number(amount) > 0)) return null;
  try {
    const { data, error } = await supabase.rpc('rpc_spend_player_balance', {
      p_wallet: walletAddress,
      p_currency: currency,
      p_amount: Number(amount),
      p_reason: reason,
      p_tx_type: txType,
      p_add_invested_usdt: Number(addInvestedUsdt || 0)
    });
    if (error) {
      console.warn('[Supabase] Erro em rpc_spend_player_balance:', error.message);
      return { ok: false, error: error.message };
    }
    return data;
  } catch (err) {
    console.warn('[Supabase] Falha em spendBalanceOnServer:', err);
    return { ok: false, error: String(err) };
  }
}

/**
 * Reivindica sessão única ativa no servidor para impedir login/mineração simultânea
 */
export async function claimActiveSessionOnServer(walletAddress, sessionToken, force = false) {
  if (!isSupabaseConfigured || !supabase || !walletAddress || !sessionToken) return { ok: true };
  try {
    const { data, error } = await supabase.rpc('rpc_claim_active_session', {
      p_wallet: walletAddress,
      p_session_token: sessionToken,
      p_force: Boolean(force)
    });
    if (error) return { ok: true }; // fallback silencioso se SQL ainda não foi aplicado
    return data || { ok: true };
  } catch {
    return { ok: true };
  }
}

export async function heartbeatActiveSessionOnServer(walletAddress, sessionToken) {
  if (!isSupabaseConfigured || !supabase || !walletAddress || !sessionToken) return { ok: true };
  try {
    const { data, error } = await supabase.rpc('rpc_heartbeat_active_session', {
      p_wallet: walletAddress,
      p_session_token: sessionToken
    });
    if (error) return { ok: true };
    return data || { ok: true };
  } catch {
    return { ok: true };
  }
}

export async function releaseActiveSessionOnServer(walletAddress, sessionToken) {
  if (!isSupabaseConfigured || !supabase || !walletAddress || !sessionToken) return;
  try {
    await supabase.rpc('rpc_release_active_session', {
      p_wallet: walletAddress,
      p_session_token: sessionToken
    });
  } catch {}
}
