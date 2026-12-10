// Coingecko client, zero external deps, degrades to (no data) on limits/absence.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const BASE = "https://api.coingecko.com/api/v3";
const __dir = dirname(fileURLToPath(import.meta.url));

export class CoingeckoClient {
  constructor({ apiKey = "", cacheDir = join(__dir, "..", "data"), timeoutMs = 12000, cacheAgeMs = 3600e3 } = {}) {
    this.apiKey = apiKey; this.cacheDir = cacheDir; this.timeoutMs = timeoutMs;
    this.cacheAgeMs = cacheAgeMs; this.log = [];
  }
  isPro() { return Boolean(this.apiKey); }
  headers() { const h = { accept: "application/json" }; if (this.apiKey) h["x-cg-pro-api-key"] = this.apiKey; return h; }

  async fetchJSON(name, path) {
    const url = BASE + path;
    const hit = this._readCache(name);
    if (hit) { this.log.push({ name, status: "cache", ms: 0 }); return hit; }
    const t0 = Date.now();
    try {
      const ctrl = new AbortController();
      const tid = setTimeout(() => ctrl.abort(), this.timeoutMs);
      const res = await fetch(url, { headers: this.headers(), signal: ctrl.signal });
      clearTimeout(tid);
      const ms = Date.now() - t0;
      const text = await res.text();
      if (!res.ok) { this.log.push({ name, url, status: res.status, ms }); return null; }
      let j; try { j = JSON.parse(text); } catch { this.log.push({ name, url, status: "badjson", ms }); return null; }
      if (j && j.status && (j.status.error_code || j.status.error_message)) {
        this.log.push({ name, url, status: "limited", ms }); return null;
      }
      this._writeCache(name, j);
      this.log.push({ name, url, status: res.status, ms });
      return j;
    } catch (e) {
      this.log.push({ name, url, status: "error", ms: Date.now() - t0 });
      return null;
    }
  }

  simplePrice(ids, vs = "usd") {
    const list = (Array.isArray(ids) ? ids : [ids]).join(",");
    return this.fetchJSON(`simple_${list}`, `/simple/price?ids=${list}&vs_currencies=${vs}&include_24hr_change=true&include_market_cap=true`);
  }
  trending() { return this.fetchJSON("trending", "/search/trending"); }
  coinDetail(id) { return this.fetchJSON(`coin_${id}`, `/coins/${id}?localization=false&tickers=false&market_data=true&community_data=false&developer_data=false`); }
  ohlc(id, days = 30) { return this.fetchJSON(`ohlc_${id}_${days}`, `/coins/${id}/ohlc?vs_currency=usd&days=${days}`); }

  _path(name) { return join(this.cacheDir, name.replace(/[^a-zA-Z0-9._-]/g, "_") + ".json"); }
  _readCache(name) {
    const p = this._path(name);
    if (!existsSync(p)) return null;
    try { const { data, ts } = JSON.parse(readFileSync(p, "utf8")); if (Date.now() - ts > this.cacheAgeMs) return null; return data; } catch { return null; }
  }
  _writeCache(name, data) {
    try { const p = this._path(name); if (!existsSync(this.cacheDir)) mkdirSync(this.cacheDir, { recursive: true });
      writeFileSync(p, JSON.stringify({ data, ts: Date.now(), fetchedAt: new Date().toISOString(), pro: this.isPro() }, null, 2));
    } catch {}
  }
  audit() { return this.log; }
}

export function loadConfig() {
  let cfg = { apiKey: "", useCaches: true };
  const env = process.env;
  cfg.apiKey = env.COINGECKO_API_KEY || "";
  try { const p = join(__dir, "..", ".env"); if (existsSync(p)) for (const line of readFileSync(p, "utf8").split("\n")) { const m = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*)\s*$/); if (m && env[m[1]] === undefined) env[m[1]] = m[2].replace(/^["']|["']$/g, ""); } cfg.apiKey = env.COINGECKO_API_KEY || cfg.apiKey; } catch {}
  try { cfg.thresholds = JSON.parse(readFileSync(join(__dir, "..", "config", "thresholds.json"), "utf8")); } catch {}
  return cfg;
}
export function makeClient(overrides = {}) { const c = loadConfig(); return new CoingeckoClient({ apiKey: c.apiKey, ...overrides }); }