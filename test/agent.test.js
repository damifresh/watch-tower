import { test } from "node:test";
import assert from "node:assert/strict";
import { score, buildMemo } from "../src/agent.js";

test("score: a long tail hot asset gets >= 0.55", () => {
  const s = score({ snapshot: { usd_market_cap: 200e6, usd_24h_change: 40, zScore: 5 } });
  assert.ok(s.score >= 0.55, `expected >=0.55, got ${s.score}`);
  assert.equal(s.grade, "LONG_TAIL_HOT");
});

test("score: a mega-cap COLD asset refuses the action", () => {
  const s = score({ snapshot: { usd_market_cap: 50e9, usd_24h_change: 0.5, zScore: 0.3 } });
  assert.ok(s.score < 0.30);
  assert.notEqual(s.grade, "LONG_TAIL_HOT");
});

test("buildMemo: traces numbers to Coingecko fields", () => {
  const s = score({ snapshot: { usd_market_cap: 200e6, usd_24h_change: 40, zScore: 5 } });
  const { memo } = buildMemo({ id: "bonk", symbol: "BONK", snapshot: { usd_market_cap: 200e6, usd_24h_change: 40, usd: 2.4e-7, zScore: 5 }, scoring: s, coin: { market_cap_rank: 220 } });
  assert.ok(memo.includes("BONK"));
  assert.ok(memo.includes("Source map"));
  assert.ok(memo.includes("simple_price.bonk.usd_24h_change"));
  assert.ok(memo.includes("MOVE"));
});

test("buildMemo: refuses to act on (no data)", () => {
  const s = score({ snapshot: null });
  const { memo } = buildMemo({ id: "x", symbol: "X", snapshot: null, scoring: s, coin: null });
  assert.ok(memo.includes("refuses to act"));
});