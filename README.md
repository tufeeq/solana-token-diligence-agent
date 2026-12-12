# Solana Token Diligence Agent

Give the agent a token. It gathers live market data from CoinGecko, checks the
token on Solana, and writes a due-diligence memo in which **every figure is
traced to its source**. Research and reporting only — the agent never trades,
never signs, and never touches keys.

Built Dec 13, 2026 for the CoinGecko × Superteam **Long Tail** hackathon,
**AI Agents** track, by TAG with AI coding assistance (the hackathon's AI
tooling approach: CoinGecko MCP / Agent Skill pattern).

> Research tool, not financial advice. Meme coins are extremely volatile and
> most new tokens go to zero.

## What it does

- **Agent trace UI** — watch five steps execute: resolve token → fetch
  CoinGecko markets → fetch 30-day chart → Solana on-chain check → score &
  write memo.
- **Sourced memo** — price, 24h/7d change, market cap, volume
  [CoinGecko markets]; drawdown from 30-day high and daily volatility
  [app-computed from CoinGecko chart]; top-10 holder concentration
  [Solana RPC `getTokenLargestAccounts` / `getTokenSupply`].
- **Risk flags + verdict** — PASS / CAUTION / AVOID from an app-computed
  0–100 risk score. Scores are labeled as app-computed everywhere; they are
  not CoinGecko fields.
- **Honest gaps** — if a source fails (rate limit, RPC error), the memo says
  so and the web UI falls back to a clearly labeled Dec 12, 2026 snapshot.
- **Export** — download or copy the memo as markdown.
- **Headless mode** — `node agent.mjs bonk` prints the same memo in a
  terminal; `--mint <address>` adds the Solana check for any token.

## How CoinGecko API is used

CoinGecko API is the data core:

- `/coins/markets` — price, 24h/7d change, market cap, 24h volume, rank,
  ATH distance for the researched token.
- `/coins/{id}/market_chart` (30d) — price history behind the chart,
  drawdown and volatility computations.

Every displayed figure carries a source tag; CoinGecko attribution appears in
the header, footer, chart caption and memo. A free demo key
(`x-cg-demo-api-key`) raises rate limits; the key is read from the browser
field / `COINGECKO_DEMO_KEY` env var and is never committed.

## How Solana is used

- For Solana tokens, the agent resolves the SPL mint and queries Solana
  mainnet JSON-RPC (read-only): `getTokenSupply` and
  `getTokenLargestAccounts` produce the top-10 holder concentration — a
  core rug-risk signal.
- Preset Solana mints: BONK, WIF, USDC (official Circle mint); any other
  Solana token works via `--mint` in the CLI.
- The agent is read-only by design: no wallet connection, no signing, no
  key handling anywhere.

## Setup

Web UI (zero build):

```bash
npx serve .        # or any static server; then open the printed URL
```

Headless agent (Node 18+):

```bash
cp .env.example .env   # optional: add COINGECKO_DEMO_KEY
node agent.mjs bonk
node agent.mjs popcat --mint 7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr
```

## Built during Long Tail (Dec 1–15, 2026)

New project built Dec 13, 2026 during the hackathon window. It is a distinct
project from the same builder's Trading-track entry (Meme Momentum Terminal):
this is a research agent that produces sourced memos, not a trading desk.
Not a reskin of a Builder Kit recipe.

## Screenshots

- `screenshots/01-agent-memo.png` — verdict, sourced metrics, risk flags
- `screenshots/02-agent-trace.png` — five-step agent trace + memo export
- `screenshots/03-cli.png` — headless `agent.mjs` run

## License

MIT — see LICENSE.
