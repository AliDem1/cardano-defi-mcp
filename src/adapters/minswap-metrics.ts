/**
 * Minswap Metrics API adapter — read-only prices, pools, candlesticks, timeseries.
 * Base: https://api-mainnet-prod.minswap.org (no auth; 429 + backoff).
 * V2 sweep 12/12 endpoints verified 2026-12-19 (research/LOG.md L4).
 * Bonus: metrics span other protocols (type enum: SundaeSwap*, WingRiders*, VyFinance,
 * CswapV1, MuesliSwap, DanogoCLMMV1, Splash*) — LOG K3.
 */
import { httpJson } from '../util/http.js';
import type { AdapterHealth, DeFiAdapter, RateQuote } from './types.js';
import { nowIso } from './types.js';

const BASES: Record<string, string> = {
  mainnet: 'https://api-mainnet-prod.minswap.org',
  // preprod/preview: not documented (OQ-2) — mainnet only in v1
};

export interface MetricsOpts {
  cacheTtlMs?: number;
  secrets?: string[];
}

export class MinswapMetricsAdapter implements DeFiAdapter {
  readonly id = 'minswap-metrics';
  readonly displayName = 'Minswap Metrics API';
  readonly networkSupport = ['mainnet'] as const;

  constructor(private opts: MetricsOpts = {}) {}

  private url(path: string): string {
    const base = BASES.mainnet!;
    return `${base}${path}`;
  }

  private async get<T>(path: string): Promise<T> {
    return httpJson<T>(this.url(path), undefined, {
      label: this.id,
      cacheTtlMs: this.opts.cacheTtlMs ?? 60_000,
      secrets: this.opts.secrets,
    });
  }

  private async post<T>(path: string, body: unknown): Promise<T> {
    return httpJson<T>(this.url(path), { method: 'POST', body: JSON.stringify(body) }, {
      label: this.id,
      secrets: this.opts.secrets,
    });
  }

  async health(): Promise<AdapterHealth> {
    try {
      await this.get<unknown>('/v1/assets?limit=1&only_verified=true');
      return { id: this.id, ok: true, lastCheck: nowIso() };
    } catch (e) {
      return { id: this.id, ok: false, lastCheck: nowIso(), detail: (e as Error).message };
    }
  }

  async listAssets(params: { term?: string; limit?: number; only_verified?: boolean; search_after?: string[] } = {}) {
    const q = new URLSearchParams();
    if (params.term) q.set('term', params.term);
    q.set('limit', String(params.limit ?? 20));
    if (params.only_verified !== undefined) q.set('only_verified', String(params.only_verified));
    if (params.search_after) q.set('search_after', params.search_after.join(','));
    return this.get(`/v1/assets?${q.toString()}`);
  }

  async assetsMetrics(body: Record<string, unknown> = {}) {
    return this.post('/v1/assets/metrics', { limit: 20, ...body });
  }

  async assetMetrics(assetId: string, currency?: 'ada' | 'usd') {
    const q = currency ? `?currency=${currency}` : '';
    return this.get(`/v1/assets/${encodeURIComponent(assetId)}/metrics${q}`);
  }

  async assetCandlestick(assetId: string, params: { interval: string; start_time?: number; end_time?: number; limit?: number; currency?: string }) {
    const q = new URLSearchParams({ interval: params.interval });
    if (params.start_time) q.set('start_time', String(params.start_time));
    if (params.end_time) q.set('end_time', String(params.end_time));
    if (params.limit) q.set('limit', String(params.limit));
    if (params.currency) q.set('currency', params.currency);
    return this.get(`/v1/assets/${encodeURIComponent(assetId)}/price/candlestick?${q.toString()}`);
  }

  async assetTimeseries(assetId: string, period: string, currency?: string) {
    const q = new URLSearchParams({ period });
    if (currency) q.set('currency', currency);
    return this.get(`/v1/assets/${encodeURIComponent(assetId)}/price/timeseries?${q.toString()}`);
  }

  async poolsMetrics(body: Record<string, unknown> = {}) {
    return this.post('/v1/pools/metrics', { limit: 20, ...body });
  }

  async poolMetrics(poolId: string, currency?: 'ada' | 'usd') {
    const q = currency ? `?currency=${currency}` : '';
    return this.get(`/v1/pools/${encodeURIComponent(poolId)}/metrics${q}`);
  }

  async poolSeries(poolId: string, kind: 'price' | 'volume' | 'tvl' | 'fees', period: string, extra: Record<string, string> = {}) {
    const path = kind === 'price' ? 'price/timeseries' : kind === 'volume' ? 'volume/timeseries' : kind === 'tvl' ? 'tvl/timeseries' : 'fees/timeseries';
    const q = new URLSearchParams({ period, ...extra });
    return this.get(`/v1/pools/${encodeURIComponent(poolId)}/${path}?${q.toString()}`);
  }

  async poolCandlestick(poolId: string, params: { interval: string; start_time?: number; end_time?: number; limit?: number }) {
    const q = new URLSearchParams({ interval: params.interval });
    if (params.start_time) q.set('start_time', String(params.start_time));
    if (params.end_time) q.set('end_time', String(params.end_time));
    if (params.limit) q.set('limit', String(params.limit));
    return this.get(`/v1/pools/${encodeURIComponent(poolId)}/price/candlestick?${q.toString()}`);
  }

  /** LP fee APRs across all protocols the metrics API covers → RateQuote[] (source: protocol-api). */
  async rates(protocols?: string[]): Promise<RateQuote[]> {
    const res = (await this.poolsMetrics({ limit: 100, sort_field: 'liquidity', sort_direction: 'desc' })) as {
      pool_metrics?: {
        type?: string;
        lp_asset?: { currency_symbol?: string; token_name?: string };
        asset_a?: { metadata?: { ticker?: string } };
        asset_b?: { metadata?: { ticker?: string } };
        trading_fee_apr?: number;
      }[];
    };
    const out: RateQuote[] = [];
    const asOf = nowIso();
    for (const p of res.pool_metrics ?? []) {
      if (protocols && p.type && !protocols.includes(p.type)) continue;
      if (typeof p.trading_fee_apr === 'number') {
        const lp = p.lp_asset?.currency_symbol ?? '';
        out.push({
          protocol: p.type ?? 'minswap',
          poolId: lp + (p.lp_asset?.token_name ?? ''),
          asset: lp + (p.lp_asset?.token_name ?? ''),
          assetSymbol: `${p.asset_a?.metadata?.ticker ?? '?'}/${p.asset_b?.metadata?.ticker ?? '?'}`,
          type: 'lp-fee',
          value: p.trading_fee_apr / 100,
          convention: 'fee-tier',
          source: 'protocol-api',
          asOf,
          meta: { note: 'trading_fee_apr is reported in percent by the API; normalized to decimal' },
        });
      }
    }
    return out;
  }
}