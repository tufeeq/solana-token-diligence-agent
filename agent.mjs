#!/usr/bin/env node
// Solana Token Diligence Agent — headless runner (Node 18+, zero dependencies)
// Usage: node agent.mjs <coingecko-coin-id> [--mint <solana-mint>]
// Env:   COINGECKO_DEMO_KEY (optional) — free demo key raises rate limits.
// The agent gathers CoinGecko market data + Solana on-chain checks and prints
// a due-diligence memo in which every figure is traced to its source.
// Research only: it never trades, signs, or touches keys.

const coinId = (process.argv[2] || "bonk").toLowerCase();
const mintIdx = process.argv.indexOf("--mint");
const PRESET_MINTS = {
  bonk: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263",
  dogwifcoin: "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm",
  "usd-coin": "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
};
const mint = mintIdx > -1 ? process.argv[mintIdx + 1] : PRESET_MINTS[coinId];
const CG_KEY = process.env.COINGECKO_DEMO_KEY || "";

const fmt = (n) => {
  if (n == null || isNaN(n)) return "n/a";
  if (Math.abs(n) >= 1e9) return "$" + (n / 1e9).toFixed(2) + "B";
  if (Math.abs(n) >= 1e6) return "$" + (n / 1e6).toFixed(2) + "M";
  if (Math.abs(n) >= 1e3) return "$" + (n / 1e3).toFixed(1) + "K";
  if (Math.abs(n) < 0.01 && n !== 0) return "$" + n.toPrecision(3);
  return "$" + n.toFixed(2);
};
const pct = (n) => (n == null || isNaN(n) ? "n/a" : (n >= 0 ? "+" : "") + n.toFixed(1) + "%");

async function cg(path) {
  const r = await fetch("https://api.coingecko.com/api/v3" + path, {
    headers: CG_KEY ? { "x-cg-demo-api-key": CG_KEY } : {},
  });
  if (!r.ok) throw new Error("CoinGecko HTTP " + r.status);
  return r.json();
}
const RPC_ENDPOINTS = [
  "https://solana-rpc.publicnode.com",
  "https://api.mainnet-beta.solana.com",
];
async function rpc(method, params) {
  let lastErr;
  for (const url of RPC_ENDPOINTS) {
    try {
      const r = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      });
      const j = await r.json();
      if (j.error) throw new Error(j.error.message);
      return j.result;
    } catch (e) { lastErr = e; }
  }
  throw lastErr;
}

const notes = [];
console.error(`[agent] resolving ${coinId} …`);
const arr = await cg(`/coins/markets?vs_currency=usd&ids=${encodeURIComponent(coinId)}&price_change_percentage=24h,7d`);
if (!arr?.[0]) {
  console.error(`[agent] coin id "${coinId}" not found on CoinGecko.`);
  process.exit(1);
}
const a = arr[0];
const m = {
  name: a.name, symbol: (a.symbol || "").toUpperCase(), price: a.current_price,
  chg24: a.price_change_percentage_24h, chg7: a.price_change_percentage_7d_in_currency,
  mcap: a.market_cap, vol: a.total_volume, athChg: a.ath_change_percentage, rank: a.market_cap_rank,
};
console.error(`[agent] markets ok: ${m.name} (${m.symbol})`);

let chart = null;
try {
  const ch = await cg(`/coins/${encodeURIComponent(coinId)}/market_chart?vs_currency=usd&days=30`);
  if (ch?.prices?.length > 1) chart = ch.prices;
  console.error(`[agent] chart ok: ${chart?.length ?? 0} points`);
} catch (e) { notes.push(`Chart unavailable (${e.message}).`); }

let onchain = null;
if (mint) {
  try {
    // Parse the SPL mint account directly: mint authority (offset 0),
    // supply u64 (offset 36), decimals (offset 44), freeze authority (offset 46).
    const acct = await rpc("getAccountInfo", [mint, { encoding: "base64" }]);
    if (!acct?.value) throw new Error("mint account not found");
    const b = Buffer.from(acct.value.data[0], "base64");
    const mintAuthActive = b.readUInt32LE(0) === 1;
    const freezeAuthActive = b.readUInt32LE(46) === 1;
    const decimals = b[44];
    const supply = Number(b.readBigUInt64LE(36)) / 10 ** decimals;
    onchain = { mint, mintAuthActive, freezeAuthActive, decimals, supply, top10Pct: null };
    console.error(`[agent] solana ok: mintAuth=${mintAuthActive} freezeAuth=${freezeAuthActive} supply=${supply.toExponential(2)}`);
    // Holder concentration is best-effort: several free RPCs block this call.
    try {
      const big = await rpc("getTokenLargestAccounts", [mint]);
      const top = (big.value || []).slice(0, 10).reduce((s, x) => s + parseFloat(x.uiAmountString || 0), 0);
      if (supply) onchain.top10Pct = (top / supply) * 100;
    } catch (e) { notes.push(`Holder-concentration call blocked by free RPC (${e.message}); mint/freeze authority checks above still stand.`); }
  } catch (e) { notes.push(`Solana RPC check failed (${e.message}).`); }
} else {
  notes.push("No Solana mint supplied — on-chain step skipped (pass --mint <address>).");
}

let dd = null, vol30 = null;
if (chart) {
  const vals = chart.map((p) => p[1]);
  dd = (vals[vals.length - 1] / Math.max(...vals) - 1) * 100;
  const rets = vals.slice(1).map((v, i) => Math.log(v / vals[i]));
  const mean = rets.reduce((x, y) => x + y, 0) / rets.length;
  vol30 = Math.sqrt(rets.reduce((s, r) => s + (r - mean) ** 2, 0) / rets.length) * 100;
}
const volMcap = m.vol && m.mcap ? (m.vol / m.mcap) * 100 : null;

let score = 100; const flags = [];
if (m.mcap != null) {
  if (m.mcap < 1e6) { flags.push("Market cap under $1M [CoinGecko markets] — extremely illiquid."); score -= 35; }
  else if (m.mcap < 1e7) { flags.push(`Market cap ${fmt(m.mcap)} [CoinGecko markets] — small; expect violent moves.`); score -= 18; }
  else flags.push(`Market cap ${fmt(m.mcap)} [CoinGecko markets] — established size.`);
}
if (volMcap != null) {
  if (volMcap < 0.5) { flags.push(`24h volume is only ${volMcap.toFixed(2)}% of market cap [app-computed from CoinGecko markets] — thin trading.`); score -= 12; }
  else flags.push(`24h volume/market-cap ${volMcap.toFixed(1)}% [app-computed from CoinGecko markets] — active trading.`);
}
if (dd != null) {
  if (dd < -60) { flags.push(`Price is ${dd.toFixed(0)}% below its 30-day high [app-computed from CoinGecko chart] — severe drawdown.`); score -= 22; }
  else if (dd < -30) { flags.push(`Price is ${dd.toFixed(0)}% below its 30-day high [app-computed from CoinGecko chart] — deep pullback.`); score -= 10; }
  else flags.push(`Price is ${dd.toFixed(0)}% from its 30-day high [app-computed from CoinGecko chart].`);
}
if (vol30 != null) {
  if (vol30 > 12) { flags.push(`Daily volatility ≈ ${vol30.toFixed(1)}% [app-computed from CoinGecko chart] — size positions accordingly.`); score -= 8; }
  else flags.push(`Daily volatility ≈ ${vol30.toFixed(1)}% [app-computed from CoinGecko chart].`);
}
if (onchain) {
  if (onchain.mintAuthActive) { flags.push("Mint authority is still active [Solana RPC getAccountInfo] — the issuer can create new supply and dilute holders."); score -= 20; }
  else flags.push("Mint authority revoked [Solana RPC getAccountInfo] — supply cannot be inflated by the issuer.");
  if (onchain.freezeAuthActive) { flags.push("Freeze authority is still active [Solana RPC getAccountInfo] — accounts can be frozen; treat with caution."); score -= 10; }
  else flags.push("Freeze authority revoked [Solana RPC getAccountInfo] — holder accounts cannot be frozen by the issuer.");
}
if (onchain?.top10Pct != null) {
  if (onchain.top10Pct > 50) { flags.push(`Top 10 accounts hold ${onchain.top10Pct.toFixed(1)}% of supply [Solana RPC] — extreme concentration.`); score -= 25; }
  else if (onchain.top10Pct > 30) { flags.push(`Top 10 accounts hold ${onchain.top10Pct.toFixed(1)}% of supply [Solana RPC] — concentrated.`); score -= 12; }
  else flags.push(`Top 10 accounts hold ${onchain.top10Pct.toFixed(1)}% of supply [Solana RPC] — reasonably distributed.`);
}
if (m.athChg != null && m.athChg < -90) { flags.push(`Price is ${m.athChg.toFixed(0)}% below all-time high [CoinGecko markets].`); score -= 8; }
score = Math.max(0, Math.min(100, score));
const verdict = score >= 70 ? "PASS" : score >= 45 ? "CAUTION" : "AVOID";

console.log(`# Diligence memo — ${m.name} (${m.symbol})
Generated by Solana Token Diligence Agent · ${new Date().toISOString()}

## Verdict: ${verdict} (app-computed risk score ${score}/100 — not a CoinGecko field)

## Sourced metrics
- Price: ${fmt(m.price)} [CoinGecko markets]
- 24h change: ${pct(m.chg24)} [CoinGecko markets]
- 7d change: ${pct(m.chg7)} [CoinGecko markets]
- Market cap: ${fmt(m.mcap)}${m.rank ? ` (rank #${m.rank})` : ""} [CoinGecko markets]
- 24h volume: ${fmt(m.vol)} [CoinGecko markets]
- Volume/market-cap: ${volMcap != null ? volMcap.toFixed(2) + "% [app-computed from CoinGecko markets]" : "n/a"}
- Distance from 30d high: ${dd != null ? dd.toFixed(1) + "% [app-computed from CoinGecko chart]" : "n/a"}
- Daily volatility (30d): ${vol30 != null ? vol30.toFixed(1) + "% [app-computed from CoinGecko chart]" : "n/a"}
${onchain ? `- Solana mint: ${onchain.mint} [Solana RPC]\n- Mint authority: ${onchain.mintAuthActive ? "ACTIVE" : "revoked"} · Freeze authority: ${onchain.freezeAuthActive ? "ACTIVE" : "revoked"} [Solana RPC getAccountInfo]\n- Total supply: ${onchain.supply.toLocaleString("en-US")} (decimals ${onchain.decimals}) [Solana RPC getAccountInfo]\n- Top-10 holder concentration: ${onchain.top10Pct != null ? onchain.top10Pct.toFixed(1) + "% of supply" : "n/a (free RPC blocks this call — see gaps)"} [Solana RPC getTokenLargestAccounts]` : "- Solana on-chain: not checked"}

## Risk flags
${flags.map((f) => "- " + f).join("\n")}

## Gaps & honesty notes
${notes.length ? notes.map((n) => "- " + n).join("\n") : "- None: all planned sources returned data."}
- Risk score and verdict are computed by this app from the sourced inputs above; they are not CoinGecko fields and not financial advice.
- Holder concentration uses the 20 largest token accounts; exchange/pool wallets can inflate it.

Market data by CoinGecko (https://www.coingecko.com/en/api). Built for Long Tail (AI Agents track) by TAG.`);
