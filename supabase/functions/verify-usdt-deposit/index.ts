// Supabase Edge Function: verify-usdt-deposit
// Verifica na blockchain (EVM JSON-RPC) se o txHash de USDT foi confirmado para a carteira tesouraria.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const CHAIN_CONFIG: Record<string, { rpc: string; usdtContract: string; decimals: number; network: string }> = {
  '0x38': {
    rpc: 'https://bsc-dataseed.binance.org',
    usdtContract: '0x55d398326f99059ff775485246999027b3197955',
    decimals: 18,
    network: 'BNB Smart Chain',
  },
  '0x89': {
    rpc: 'https://polygon-rpc.com',
    usdtContract: '0xc2132d05d31c914a87c6611c10748aeb04b58e8f',
    decimals: 6,
    network: 'Polygon',
  },
  '0x1': {
    rpc: 'https://eth.llamarpc.com',
    usdtContract: '0xdac17f958d2ee523a2206206994597c13d831ec7',
    decimals: 6,
    network: 'Ethereum',
  },
  '0xa4b1': {
    rpc: 'https://arb1.arbitrum.io/rpc',
    usdtContract: '0xfd086bc7cd5c481dcc9c85ebe478a1c0b69fcbb9',
    decimals: 6,
    network: 'Arbitrum One',
  },
  '0x2105': {
    rpc: 'https://mainnet.base.org',
    usdtContract: '0xfde4c96c8593536e31f229ea8f37b2ada2699bb2',
    decimals: 6,
    network: 'Base',
  },
};

const TRANSFER_TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const SOLANA_USDT_MINT = 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB';
const SOLANA_RPC = 'https://api.mainnet-beta.solana.com';

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const { walletAddress, txHash, chainId, expectedUsdt, packageId } = await req.json();
    const treasury = (
      Deno.env.get('TREASURY_WALLET_ADDRESS') ||
      '0x51435A318BE0BBc9Bc0C3988511CFf0A4870Ae85'
    ).toLowerCase();
    const treasurySolana = (Deno.env.get('TREASURY_SOLANA_ADDRESS') || '').trim();

    if (!walletAddress || !txHash || !chainId || !expectedUsdt) {
      return new Response(JSON.stringify({ ok: false, error: 'missing_parameters' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // Ramo Solana (USDT SPL)
    if (String(chainId).toLowerCase() === 'solana') {
      const solRes = await fetch(SOLANA_RPC, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'getTransaction',
          params: [txHash, { encoding: 'jsonParsed', maxSupportedTransactionVersion: 0 }],
        }),
      });
      const solJson = await solRes.json();
      const tx = solJson?.result;

      if (!tx) {
        return new Response(JSON.stringify({ ok: false, error: 'solana_tx_not_found' }), {
          status: 404,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
      if (tx.meta?.err) {
        return new Response(JSON.stringify({ ok: false, error: 'solana_tx_failed' }), {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }

      let receivedUsdt = 0;
      const preBalances = tx.meta?.preTokenBalances || [];
      const postBalances = tx.meta?.postTokenBalances || [];

      for (const post of postBalances) {
        if (post.mint === SOLANA_USDT_MINT && (!treasurySolana || post.owner === treasurySolana)) {
          const pre = preBalances.find((p: any) => p.accountIndex === post.accountIndex);
          const preAmt = Number(pre?.uiTokenAmount?.uiAmount || 0);
          const postAmt = Number(post?.uiTokenAmount?.uiAmount || 0);
          if (postAmt > preAmt) {
            receivedUsdt += postAmt - preAmt;
          }
        }
      }

      if (receivedUsdt + 0.01 < Number(expectedUsdt)) {
        return new Response(JSON.stringify({ ok: false, error: 'insufficient_solana_usdt', receivedUsdt }), {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }

      const supabaseAdmin = createClient(
        Deno.env.get('SUPABASE_URL') ?? '',
        Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
      );

      const { data, error } = await supabaseAdmin.rpc('rpc_register_verified_deposit', {
        p_wallet: walletAddress,
        p_tx_hash: txHash,
        p_payer_address: walletAddress,
        p_chain_id: 'solana',
        p_network: 'Solana',
        p_amount_usdt: receivedUsdt,
        p_package_id: packageId || null,
      });

      if (error || !data?.ok) {
        return new Response(JSON.stringify({ ok: false, error: error?.message || data?.error || 'db_error' }), {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }

      return new Response(JSON.stringify({ ok: true, txHash, verifiedAmountUsdt: receivedUsdt, network: 'Solana' }), {
        status: 200,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const chain = CHAIN_CONFIG[String(chainId).toLowerCase()];
    if (!chain) {
      return new Response(JSON.stringify({ ok: false, error: 'unsupported_chain' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // 1. Consulta recibo da transação na blockchain
    const rpcRes = await fetch(chain.rpc, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'eth_getTransactionReceipt',
        params: [txHash],
      }),
    });
    const rpcJson = await rpcRes.json();
    const receipt = rpcJson?.result;

    if (!receipt) {
      return new Response(JSON.stringify({ ok: false, error: 'tx_pending_or_not_found' }), {
        status: 404,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    if (receipt.status !== '0x1') {
      return new Response(JSON.stringify({ ok: false, error: 'tx_reverted_onchain' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // 2. Valida evento ERC-20 Transfer para a carteira tesouraria
    let verifiedAmountUsdt = 0;
    let payerAddress = receipt.from || '';

    for (const log of receipt.logs || []) {
      if (
        String(log.address || '').toLowerCase() === chain.usdtContract &&
        Array.isArray(log.topics) &&
        log.topics[0]?.toLowerCase() === TRANSFER_TOPIC &&
        log.topics.length >= 3
      ) {
        const toAddress = '0x' + log.topics[2].slice(26).toLowerCase();
        if (!treasury || toAddress === treasury) {
          const rawValue = BigInt(log.data || '0x0');
          const divisor = 10n ** BigInt(chain.decimals);
          const whole = Number(rawValue / divisor);
          const frac = Number(rawValue % divisor) / Number(divisor);
          verifiedAmountUsdt += whole + frac;
          payerAddress = '0x' + log.topics[1].slice(26).toLowerCase();
        }
      }
    }

    if (verifiedAmountUsdt + 0.01 < Number(expectedUsdt)) {
      return new Response(
        JSON.stringify({ ok: false, error: 'insufficient_usdt_transfer', verifiedAmountUsdt }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // 3. Registra no Supabase via service_role (anti-replay)
    const supabaseAdmin = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
    );

    const { data, error } = await supabaseAdmin.rpc('rpc_register_verified_deposit', {
      p_wallet: walletAddress,
      p_tx_hash: txHash,
      p_payer_address: payerAddress,
      p_chain_id: String(chainId).toLowerCase(),
      p_network: chain.network,
      p_amount_usdt: verifiedAmountUsdt,
      p_package_id: packageId || null,
    });

    if (error || !data?.ok) {
      return new Response(
        JSON.stringify({ ok: false, error: error?.message || data?.error || 'db_error' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    return new Response(
      JSON.stringify({ ok: true, txHash, verifiedAmountUsdt, network: chain.network }),
      { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  } catch (err) {
    return new Response(JSON.stringify({ ok: false, error: String(err) }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }
});
