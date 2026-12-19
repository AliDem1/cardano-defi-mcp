/**
 * DefiLlama free API adapter — market context (TVL, protocol lists, chain history).
 * https://api.llama.fi — no key. NOTE: free yield endpoints (/pools, /chart) were
 * shut down 2026-11-13 (LOG/docs) — yields come from protocol APIs + AlphaGrowth instead.
 */
import { httpJson } from '../util/http.js';
import type { AdapterHealth } from './types.js';
import { nowIso } from './types.js';

const BASE = 'https://api.llama.fi';

export interface DefiLlamaOpts {
  cacheTtlMs?: number;
  secrets?: string[];
}

export interface CardanoProtocolRow {
  name: string;
  category: string | null;
  tvlCardano: number;
  chains: string[] | null;
}

export class DefiLlamaAdapter {
  readonly id = 'defillama';
  readonly displayName = 'DefiLlama (free market data)';
  readonly networkSupport = ['mainnet'] as const;

  constructor(private opts: DefiLlamaOpts = {}) {}

  private async get<T>(path: string, cacheTtlMs?: number): Promise<T> {
    return httpJson<T>(`${BASE}${path}`, undefined, {
      label: this.id,
      cacheTtlMs: cacheTtlMs ?? this.opts.cacheTtlMs ?? 3_600_000, // 1h — big payloads, slow-moving
      secrets: this.opts.secrets,
    });
  }

  async health(): Promise<AdapterHealth> {
    try {
      await this.get<unknown>('/chain/cardano', 60_000).catch(async () => {
        // fallback probe: chains list is smaller than protocols? try /protocols is huge; use coins?
        return this.get<unknown[]>('/chains', 300_000);
      });
      return { id: this.id, ok: true, lastCheck: nowIso() };
    } catch (e) {
      return { id: this.id, ok: false, lastCheck: nowIso(), detail: (e as Error).message };
    }
  }

  /** All protocols with Cardano TVL, sorted desc (verified live: 85 rows on 2026-12-19). */
  async cardanoProtocols(): Promise<CardanoProtocolRow[]> {
    const all = await this.get<{ name: string; category?: string; chainTvls?: Record<string, number>; chains?: string[] }[]>('/protocols');
    const rows: CardanoProtocolRow[] = [];
    for (const p of all) {
      const tvl = p.chainTvls?.Cardano;
      if (typeof tvl === 'number' && tvl > 0) {
        rows.push({ name: p.name, category: p.category ?? null, tvlCardano: tvl, chains: p.chains ?? null });
      }
    }
    rows.sort((a, b) => b.tvlCardano - a.tvlCardano);
    return rows;
  }

  async protocol(slug: string): Promise<unknown> {
    return this.get(`/protocol/${encodeURIComponent(slug)}`);
  }

  async tvl(protocol: string): Promise<unknown> {
    return this.get(`/tvl/${encodeURIComponent(protocol)}`);
  }

  async historicalChainTvl(chain = 'Cardano'): Promise<unknown> {
    return this.get(`/v2/historicalChainTvl/${encodeURIComponent(chain)}`);
  }
}