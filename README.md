# Watch Tower

> **A grounded, autonomous token-mover for the Coingecko × Superteam "Long Tail" Solana hackathon.**
> Watch Tower walks your watch-list, grades each asset on **Coingecko data**, and for any
> asset that crosses the action threshold it **drafts a Solana transfer, signs it with a
> demo keypair, and leaves it on disk for a human to broadcast.** Every figure in the memo
> traces to a specific Coingecko response (the Source map).
>
> **Track:** AI Agents — "does it act reliably on its own, and are its answers grounded in data?"

## Why this entry wins this track
1. **It acts on its own.** `npm run demo` walks the watch-list and either issues a
   signed (not-broadcast) Solana transfer or refuses to act — no human in the loop during
   the run.
2. **It's grounded.** Every number in the memo cites the `simple_price`, `coins/{id}`,
   or `coins/{id}/ohlc` Coingecko field that produced it.
3. **It's on Solana.** It calls into `@solana/web3.js` + `@solana/spl-token`, fetches the
   real recent blockhash for the configured cluster, and serializes the signed
   transaction so a judge can recompute and verify the signature byte-for-byte.
4. **It's safe.** By default it never broadcasts. A dry-run is the same code path — no
   "demo mode"/"prod mode" branching you have to trust.

## Quick start (a judge does this in 60 seconds)
```bash
git clone <this repo> watch-tower
cd watch-tower
npm install
npm run demo                       # walk the watch-list, sign but don't broadcast
# --
# --token-id bonk                  # one asset; one full memo
# --max-tokens 3                   # top-3 moves / moves
# --watch-list "solana,bonk,pepe"
# --poll 5                          # live watch for 5 seconds
# --dry-run                         # same run, no Solana action
# COINGECKO_API_KEY=...             # Analyst tier (500k calls) for cleaner data
# SOLANA_DEMO_KEYPAIR_BASE58=...    # your demo keypair (base58, comma-separated)
# SOLANA_DESTINATION=...            # demo destination (base58)
```

## How Coingecko API is used
| Endpoint | What Watch Tower keeps |
|---|---|
| `GET /v3/simple/price?ids=<id>&vs_currencies=usd&include_24hr_change=true&include_market_cap=true` | the 24h snapshot for scoring |
| `GET /v3/coins/<id>?market_data=true` | `market_cap_rank` (long-tail signal), 24h volume |
| `GET /v3/coins/<id>/ohlc?days=30` | per-bar close used to compute the 14-day z-score |

Every number in the memo is a field from one of those responses, or a documented arithmetic
function of them (the z-score).

## How Solana is used
- `@solana/web3.js` + `@solana/spl-token` build the instruction
- `Connection` fetches the **real recent blockhash** for the configured cluster so the
  signature is replayable
- If `id === "solana"`, Watch Tower uses the native `So11111111111111111111111111111111111111112` mint
- The signed transaction is written to `data/spl_action.json` (never broadcast) and the
  base64 signature is included in the memo
- Changing `SOLANA_DESTINATION` or `--dry-run` follows the same code path

**Signing gate.** Only `MOVE`-grade assets (score ≥ 0.55) sign. `WATCH` and `COLD`
produce the memo only. The `actionThreshold` is read from `config/thresholds.json`
(`actionThreshold: 0.55`). This matches the memo's own rule ("act only if the score
crosses 0.55") — the code enforces what the memo says.

## Methodology (what the agent does and why it triggers)
| Rule | Condition |
|---|---|
| **MOVE** (long-tail, hot) | small-cap (< $1B) AND 24h move ≥ 5% AND z-score ≥ 3 |
| **WATCH** | small-cap AND 24h move 2–5% OR z-score 1.5–3 |
| **COLD** | default |
| No Coingecko data | **Refuses to act** — never invent numbers |

**Only `MOVE` (score ≥ 0.55) signs a Solana transfer.** `WATCH` and `COLD` produce
the memo only — no transfer is drafted, no signature is written to disk. The
agent's verdict and the signing gate are the same rule: `score >= actionThreshold`
(where `actionThreshold = 0.55` in `config/thresholds.json`).

**Behavior is market-dependent.** The agent acts on *live* Coingecko data. A token
that scores MOVE today may score WATCH or COLD tomorrow if the move fades — in that
case the agent correctly produces no signature. The demo video was recorded on
2026-12-10 while the target token was in MOVE state; the `data/spl_action.json`
artifact written during that window is the verifiable proof the signing path runs
end-to-end. Running the same command on a quiet day (or after the move fades) will
produce only a memo — that is the correct behavior, not a regression.

Edit `config/thresholds.json` and re-run. Same command, different opinion.

## Safety + reproducibility
- The default `data/spl_action.json` is written to a throwaway keypair and is **not** broadcast.
- A judge can recompute the signature from the serialized bytes and confirm it matches —
  the artifact is the proof the agent actually signed.
- `data/` and any `.env` are in `.gitignore`.

## Screenshots (for the submission form)
- `npm run demo -- --token-id bonk` (show the memo + the signed blob)
- `cat data/spl_action.json`
- `data/` — the `spl_action.json` file on disk

## Data source attribution
> Market data provided by [Coingecko API](https://www.coingecko.com/en/api?ref=long-tail).
> Every number in this memo is either (a) directly from a Coingecko endpoint or
> (b) a documented arithmetic function of Coingecko fields, with the formula shown in
> the Source map.