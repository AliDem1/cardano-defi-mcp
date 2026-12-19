/**
 * Indigo REST adapter — CDP/synthetics reads.
 * Base: https://analytics.indigoprotocol.io/api — NOTE: published OpenAPI (/api/docs/v1)
 * is STALE (v1 retired); live routes are a mix of unversioned (/assets) and v3
 * (/v3/loans, /v3/liquidations, /v3/analytics/*). Verified 2026-12-19 (LOG F1–F7, K2).
 * Writes are NOT reimplemented here: Indigo ships an official MCP (@indigoprotocol/indigo-mcp,
 * 69 tools, unsigned-CBOR write pattern) — we compose it, per docs/02 §7.
 * ⚠️ Pyth-priced writes have a 280s submission deadline (handled by their MCP, not us).
 */
import { httpJson } from '../util/http.js';
import type { AdapterHealth, DeFiAdapter, RateQuote } from './types.js';
import { nowIso } from './types.js';

const BASE = 'https://analytics.indigoprotocol.io/api';

export interface IndigoOpts {
  cacheTtlMs?: number;
  secrets?: string[];
}

export class IndigoAdapter implements DeFiAdapter {
  readonly id = 'indigo';
  readonly displayName = 'Indigo Protocol (CDP / iAssets)';
  readonly networkSupport = ['mainnet'] as const;

  constructor(private opts: IndigoOpts = {}) {}

  private async get<T>(path: string, cacheTtlMs?: number): Promise<T> {
    return httpJson<T>(`${BASE}${path}`, undefined, {
      label: this.id,
      cacheTtlMs: cacheTtlMs ?? this.opts.cacheTtlMs ?? 60_000,
      secrets: this.opts.secrets,
    });
  }

  async health(): Promise<AdapterHealth> {
    try {
      await this.get<unknown[]>('/assets', 10_000);
      return { id: this.id, ok: true, lastCheck: nowIso() };
    } catch (e) {
      return { id: this.id, ok: false, lastCheck: nowIso(), detail: (e as Error).message };
    }
  }

  /** All iAssets with on-chain state (unversioned route — verified live). */
  async assets(): Promise<unknown[]> {
    return this.get<unknown[]>('/assets');
  }

  /** Single asset detail incl. interest.rate, fees, prices, pyth config (v3 — verified live). */
  async asset(name: string): Promise<Record<string, unknown>> {
    return this.get(`/v3/assets/${encodeURIComponent(name.toUpperCase())}`);
  }

  async loans(): Promise<unknown> {
    return this.get('/v3/loans');
  }

  async liquidations(): Promise<unknown> {
    return this.get('/v3/liquidations');
  }

  async analyticsTvl(): Promise<unknown> {
    return this.get('/v3/analytics/tvl');
  }

  /** CDP debt rates (interest.rate per iAsset) → RateQuote[] (source: protocol-api). */
  async rates(): Promise<RateQuote[]> {
    const assets = await this.assets();
    const asOf = nowIso();
    const out: RateQuote[] = [];
    for (const a of Array.isArray(assets) ? assets : []) {
      const rec = a as Record<string, unknown>;
      const name = typeof rec.asset === 'string' ? rec.asset : undefined;
      if (!name) continue;
      try {
        const detail = await this.asset(name);
        const cols = Array.isArray(detail.collateralAssets) ? detail.collateralAssets : [];
        for (const c of cols) {
          const interest = (c as Record<string, unknown>).interest as Record<string, unknown> | undefined;
          const rate = interest?.rate;
          if (typeof rate === 'number') {
            out.push({
              protocol: 'indigo',
              asset: name,
              assetSymbol: name,
              type: 'cdp-debt',
              value: rate / 100,
              convention: 'apr',
              source: 'protocol-api',
              asOf,
              meta: { unitaryInterest: interest?.unitaryInterest, collateral: (c as Record<string, unknown>).collateralAsset },
            });
          }
        }
      } catch {
        /* best-effort per asset */
      }
    }
    return out;
  }

  /** Owner-filtered loans: v1 API had POST /loans {wallet}; v3 equivalent unconfirmed (OQ-8). */
  async positionsByOwner(_owner: string): Promise<unknown> {
    // Probe-friendly passthrough; returns upstream error verbatim if route differs.
    return this.get('/v3/loans');
  }
}