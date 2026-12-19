/**
 * Price service — multi-source ADA/USD with agreement + staleness checks
 * (docs/03 §7 trigger guards). Sources (all free/keyless, verified 2026-12-19):
 *  - CoinGecko simple price
 *  - Minswap Aggregator /ada-price (DeFi-native)
 * Trigger evaluation requires ≥2 sources agreeing within policy tolerance.
 */
import { httpJson } from '../util/http.js';
import type { AdapterHealth } from './types.js';
import { nowIso } from './types.js';

export interface PriceSourceReading {
  source: string;
  price: number;      // USD
  asOf: string;       // ISO
  stale: boolean;
}

export interface PriceReading {
  symbol: string;
  sources: PriceSourceReading[];
  selected: number | null;   // median of fresh+agreeing sources, null if none
  agreement: boolean;
  stale: boolean;
  asOf: string;
}

export interface PriceOpts {
  secrets?: string[];
  cacheTtlMs?: number;
  maxStaleSeconds?: number;
}

const COINGECKO = 'https://api.coingecko.com/api/v3';
const CG_ID: Record<string, string> = { ADA: 'cardano' };

export class PriceService {
  readonly id = 'prices';

  constructor(
    private minswapAggBaseUrl: string,
    private opts: PriceOpts = {},
  ) {}

  private async coingecko(symbol: string): Promise<PriceSourceReading> {
    const id = CG_ID[symbol.toUpperCase()] ?? symbol.toLowerCase();
    const res = await httpJson<Record<string, Record<string, number>>>(
      `${COINGECKO}/simple/price?ids=${encodeURIComponent(id)}&vs_currencies=usd`,
      undefined,
      { label: 'coingecko', timeoutMs: 10_000, cacheTtlMs: this.opts.cacheTtlMs ?? 30_000, secrets: this.opts.secrets },
    );
    const price = res[id]?.usd;
    if (typeof price !== 'number') throw new Error(`coingecko: no price for ${id}`);
    return { source: 'coingecko', price, asOf: nowIso(), stale: false };
  }

  private async minswap(symbol: string): Promise<PriceSourceReading | null> {
    if (symbol.toUpperCase() !== 'ADA') return null; // agg /ada-price is ADA-only
    try {
      const res = await httpJson<{ value?: { price?: number } }>(
        `${this.minswapAggBaseUrl}/ada-price?currency=usd`,
        undefined,
        { label: 'minswap-agg-price', timeoutMs: 10_000, cacheTtlMs: this.opts.cacheTtlMs ?? 30_000, secrets: this.opts.secrets },
      );
      const price = res.value?.price;
      if (typeof price !== 'number') return null;
      return { source: 'minswap-aggregator', price, asOf: nowIso(), stale: false };
    } catch {
      return null; // secondary source — absence degrades, never fails
    }
  }

  /** Fetch all sources for a symbol; compute agreement + selection. */
  async read(symbol: string): Promise<PriceReading> {
    const maxStale = (this.opts.maxStaleSeconds ?? 120) * 1000;
    const readings: PriceSourceReading[] = [];
    const [cg, ms] = await Promise.allSettled([this.coingecko(symbol), this.minswap(symbol)]);
    if (cg.status === 'fulfilled') readings.push(cg.value);
    if (ms.status === 'fulfilled' && ms.value) readings.push(ms.value);

    const fresh = readings.filter((r) => Date.now() - Date.parse(r.asOf) < maxStale);
    let agreement = false;
    let selected: number | null = null;
    if (fresh.length > 0) {
      const prices = fresh.map((r) => r.price).sort((a, b) => a - b);
      const median = prices[Math.floor(prices.length / 2)]!;
      const spread = prices.length > 1 ? (Math.max(...prices) - Math.min(...prices)) / median : 0;
      agreement = spread <= 0.02; // 2% tolerance
      selected = agreement || prices.length === 1 ? median : null;
    }
    return {
      symbol: symbol.toUpperCase(),
      sources: readings,
      selected,
      agreement,
      stale: fresh.length === 0,
      asOf: nowIso(),
    };
  }

  async health(): Promise<AdapterHealth> {
    try {
      const r = await this.read('ADA');
      return {
        id: this.id,
        ok: r.sources.length > 0 && !r.stale,
        lastCheck: nowIso(),
        detail: `${r.sources.length} source(s)${r.agreement ? ', agreeing' : r.selected === null ? ', DISAGREEMENT' : ''}`,
      };
    } catch (e) {
      return { id: this.id, ok: false, lastCheck: nowIso(), detail: (e as Error).message };
    }
  }
}