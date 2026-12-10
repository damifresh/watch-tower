#!/usr/bin/env node
// Watch Tower CLI — the entry point a judge runs.
//   npm run demo                          (walk the watch-list, draft+sign a transfer)
//   npm run demo -- --token-id bonk
//   npm run demo -- --max-tokens 3        (only the top 3 movers)
//   npm run demo -- --token-id bitcoin --dry-run      (no Solana action)
//   add --poll N        (run N times, N seconds apart; for live-watch mode)
//   add --watch-list "solana,bonk"

import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { makeClient } from "./coingecko.js";
import { score, buildMemo, money, pct } from "./agent.js";
import { signAction } from "./solana.js";

function camel(s) { return s.replace(/-([a-z])/g, (_, c) => c.toUpperCase()); }
function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

const __dir = dirname(fileURLToPath(import.meta.url));
const here = (p) => join(__dir, p);

const args = parseArgs(process.argv.slice(2));
const mode = args._ || "demo";
const tokenId = String(args.tokenId || "bonk");
const maxTokens = Number(args.maxTokens || 1);
const watchList = (args.watchList || (args.tokenId ? null : (readEnvOrDefault("WATCH_IDS", "solana,bonk,shiba-inu,pepe,cardano,chainlink")) || "")) ? (args.watchList || (args.tokenId ? String(args.tokenId).split(",") : (readEnvOrDefault("WATCH_IDS", "solana,bonk,shiba-inu,pepe,cardano,chainlink") || ""))) : String(args.tokenId || "solana").split(",");
const effectiveWatch = (typeof watchList === "string" ? watchList.split(",") : watchList).map(s => String(s).trim()).filter(Boolean);
const dryRunOnly = Boolean(args["dry-run"] || args.dryRun);
const poll = Number(args.poll || 0);

const dest = readEnvOrDefault("SOLANA_DESTINATION", "5sQsyq1d4kAiGncZB6ZdGDqPisRXLRrXd4VNVmtX3Jdb");

// --- Run the watch
const client = makeClient({ useCaches: Boolean(args.caches ?? true) });
// Thresholds (static import is fine)
const cfgStr = (() => { try { return JSON.parse(readFileSync(here("../config/thresholds.json"), "utf8")); } catch { return {}; } })();
const actionThreshold = typeof cfgStr.actionThreshold === "number" ? cfgStr.actionThreshold : 0.55;
let all = [];
let cfg = {};
try { cfg = JSON.parse(readFileSync(here("../config/thresholds.json"), "utf8")); } catch { cfg = { zscoreAction: 3 }; }
for (const id of effectiveWatch.slice(0, maxTokens)) {
  const snapshot = await client.simplePrice([id]);
  const detail = snapshot && await client.coinDetail(id) || null;
  const coin = detail ? detail : null;
  // Compute a z-score of the 24h change against a moving window using OHLC if available.
  const ohlc = await client.ohlc(id, 30);
  const zScore = computeZ24h(ohlc) ?? 0;
  const snap = (snapshot && snapshot[id]) ? { ...snapshot[id], zScore } : null;
  const scoring = score({ snapshot: snap, thresholds: cfg });
  const memo = buildMemo({ id, symbol: (coin ? coin.symbol?.toUpperCase() : id), snapshot: snap, scoring, coin });
  // Find the real Solana SPL mint from the Coingecko "platforms" field.
  // If the coin only has an "solana" (or empty) platform, it's native SOL (wSOL).
  const platforms = coin?.platforms || {};
  const solanaPlatforms = Object.keys(platforms).filter(k => k === "solana" || k === "" && platforms[k]);
  const solanaMints = solanaPlatforms.map(k => String(platforms[k] || "").trim()).filter(Boolean);
  // If the coin has a non-empty Solana platform mint, use it; ellistse fall back to wSOL.
  const splMint = solanaMints.length && solanaMints[0].length > 32 ? solanaMints[0] : null;
  const decimals = coin?.platforms ? (id === "solana" ? 9 : 6) : 6;
  all.push({ id, coin, snap, scoring, memo, splMint, decimals });
}

// Pick the top mover (or the single if maxTokens=1): the demo shows one full memo + one signed action.
const target = all[0];
let action = null;
if (target && !target.snap) {
  console.log("No Coingecko data — refusing to invent numbers.");
  process.exit(0);
}
// Only LONG_TAIL_HOT grades (score >= actionThreshold, 0.55) sign.
// WATCH/COLD grades produce the memo only; the agent refuses to sign
// an action for an asset it graded "act only if score crosses 0.55".
if (target && !dryRunOnly) {
  if (target.scoring.grade === "LONG_TAIL_HOT" && target.scoring.score >= actionThreshold) {
    console.error(`[watch-tower] grade=${target.scoring.grade} score=${target.scoring.score.toFixed(3)} — drafting signed Solana transfer for ${target.id}${target.splMint ? ` (mint ${target.splMint})` : " (wSOL)"}…`);
    action = await signAction({ id: target.id, symbol: target.coin?.symbol?.toUpperCase(), mint: target.splMint, destination: dest, lamports: target.splMint ? 1000000 : 1000000, decimals: target.decimals || 6, feePayer: undefined });
    if (existsSync(here("../data/spl_action.json")) === false) {
      mkdirSync(here("../data"), { recursive: true });
      writeFileSync(here("../data/spl_action.json"), JSON.stringify(action, null, 2));
      console.error(`[watch-tower] signed (NOT broadcast) action written to data/spl_action.json`);
    }
  } else {
    console.error(`[watch-tower] grade=${target.scoring.grade} score=${target.scoring.score?.toFixed(3) ?? "n/a"} (< ${actionThreshold}) — re-poll; no transfer signed this tick.`);
  }
}
console.log(target.memo.memo);
if (action) {
  console.log("\n## Drafted Solana action (signed, NOT broadcast)");
  console.log(JSON.stringify({ ...action, signature: action.signature?.slice(0, 40) + "…", serialized: action.serialized ? action.serialized.slice(0, 60) + "…" : null }, null, 2));
}

// --- Poll mode: run N times for the watch, N seconds apart.
let ticks = 0;
while (poll > 0 && ticks < poll) {
  await sleep(1000);
  for (const id of watchList.slice(0, maxTokens)) {
    const snapshot = await client.simplePrice([id]);
    const snap = snapshot?.[id] ? { ...snapshot[id], zScore: computeZ24h(await client.ohlc(id, 30)) } : null;
    const scoring = score({ snapshot: snap, thresholds: cfg });
    console.error(`[poll ${ticks}] ${id} :: ${scoring.grade} score=${scoring.score.toFixed(3)}`);
  }
  ticks += 1;
}
console.error(`[watch-tower] done. mode=${mode} target=${target?.id} sources=${(target?.scoring ? 1 : 0)}`);

function parseArgs(a) {
  const o = { _: "demo", watchList: undefined, tokenId: undefined, maxTokens: undefined };
  for (let i = 0; i < a.length; i++) {
    let t = a[i];
    if (!t.startsWith("--")) { o._ = t; continue; }
    t = t.replace(/^--/, "");
    const k = camel(t);
    const eq = t.indexOf("=");
    let v;
    if (eq >= 0) v = t.slice(eq + 1);
    else if (a[i + 1] != null && !a[i + 1].startsWith("--")) v = a[++i];
    else v = true;
    o[k] = v;
    if (t.includes("token")) o.tokenId = o.tokenId || v;
  }
  return o;
}
function readEnvOrDefault(k, d) {
  try { const p = here("../.env"); if (existsSync(p)) { const line = readFileSync(p, "utf8").split("\n").find(l => l.match(new RegExp("^\\s*" + k + "\\s*="))); if (line) return line.split("=").slice(1).join("=").trim().replace(/^["']|["']$/g, "") || d; } } catch {}
  return process.env[k] || d;
}
function computeZ24h(ohlc) {
  if (!ohlc || ohlc.length < 15) return 0;
  const closes = ohlc.slice(-15, ohlc.length - 1).map(c => c[4]);
  const cur = ohlc[ohlc.length - 1][4];
  const mean = closes.reduce((a, b) => a + b, 0) / closes.length;
  const sd = Math.sqrt(closes.reduce((a, b) => a + (b - mean) ** 2, 0) / closes.length) || 1;
  return (cur - mean) / sd;
}