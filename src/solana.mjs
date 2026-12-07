// Solana JSON-RPC client for Solana Radar Trader.
//
// Talks to a public Solana RPC endpoint (default: api.mainnet-beta.solana.com,
// no key). Used to verify onchain what CoinGecko reports: that a screened
// token's mint actually exists on Solana, its decimals and its onchain
// supply. This is the tool's Solana onchain leg — it needs no CoinGecko key
// and no wallet.
//
// A mint is "verified" when getAccountInfo returns a Mint account owned by
// the SPL Token program or the Token-2022 program. Supply comes from
// getTokenSupply. Failures are recorded, never fatal: a token simply scores
// as unverified.

const DEFAULT_RPC = 'https://api.mainnet-beta.solana.com';
const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const TOKEN_2022_PROGRAM = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';

export function rpcUrl() {
  return process.env.SOLANA_RPC_URL || DEFAULT_RPC;
}

async function rpc(method, params) {
  const res = await fetch(rpcUrl(), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`Solana RPC ${res.status} on ${method}`);
  const body = await res.json();
  if (body.error) throw new Error(`Solana RPC ${method}: ${body.error.message}`);
  return body.result;
}

/** Verify one mint onchain: account exists, is a Mint, supply + decimals. */
export async function verifyMint(mint) {
  const out = { mint, verified: false, decimals: null, supply: null, supply_ui: null, error: null };
  try {
    const [info, supply] = await Promise.all([
      rpc('getAccountInfo', [mint, { encoding: 'base64' }]),
      rpc('getTokenSupply', [mint]),
    ]);
    const owner = info?.value?.owner;
    if (owner === TOKEN_PROGRAM || owner === TOKEN_2022_PROGRAM) {
      out.verified = true;
      out.program = owner === TOKEN_2022_PROGRAM ? 'Token-2022' : 'Token';
      out.decimals = supply.value.decimals;
      out.supply = supply.value.amount;
      out.supply_ui = supply.value.uiAmount;
    } else {
      out.error = owner ? `owner is ${owner}, not a Token program` : 'account not found';
    }
  } catch (e) {
    out.error = e.message;
  }
  return out;
}

/** Current slot, used only as a liveness check for the RPC. */
export async function slot() {
  return rpc('getSlot', []);
}
