/**
 * Surf (Flow Lending) REST adapter — PRIMARY lending #2.
 * Base https://surflending.org/api — "Flow Lending V1 API" v1.1.0 (spec saved:
 * research/api-specs/surf-openapi.json). Reads live-verified 2026-12-19 (LOG D1–D2, K1, L3).
 * Builders return CborResponse {cbor}; bodies are wrapped: { request: {...} } with
 * poolId+address required (BaseRequest); action-specific fields are NOT in the
 * published spec → passthrough (validate poolId/address, forward the rest).
 * ⚠️ Quirk (LOG L3): invalid input → HTTP 500 (not 400) → retry5xx:false, map by body.
 * ⚠️ V1-API-vs-V2-pools question open (OQ-6) — builders are mainnet-until-confirmed.
 */
import { httpJson } from '../util/http.js';
import { randomUUID } from 'node:crypto';
import { TypedError } from '../util/errors.js';
import type { AdapterHealth, BuiltTx, DeFiAdapter, Position, RateQuote } from './types.js';
import { nowIso } from './types.js';

const BASE = 'https://surflending.org/api';

export interface SurfOpts {
  cacheTtlMs?: number;
  secrets?: string[];
}

export class SurfAdapter implements DeFiAdapter {
  readonly id = 'surf';
  readonly displayName = 'Surf / Flow Lending';
  readonly networkSupport = ['mainnet'] as const;

  constructor(private opts: SurfOpts = {}) {}

  private httpOpts(retry5xx = true) {
    return { label: this.id, retry5xx, secrets: this.opts.secrets };
  }

  private async get<T>(path: string, params?: Record<string, string | boolean>, cacheTtlMs?: number): Promise<T> {
    const q = params
      ? `?${new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)] as [string, string])).toString()}`
      : '';
    return httpJson<T>(`${BASE}${path}${q}`, undefined, {
      ...this.httpOpts(),
      cacheTtlMs: cacheTtlMs ?? this.opts.cacheTtlMs ?? 60_000,
    });
  }

  async health(): Promise<AdapterHealth> {
    try {
      await this.get<unknown>('/getPoolIds', undefined, 10_000);
      return { id: this.id, ok: true, lastCheck: nowIso() };
    } catch (e) {
      return { id: this.id, ok: false, lastCheck: nowIso(), detail: (e as Error).message };
    }
  }

  // ---------------------------------------------------------------- reads

  async getPoolIds(): Promise<string[]> {
    const res = await this.get<{ poolIds?: string[] }>('/getPoolIds');
    return res.poolIds ?? [];
  }

  /**
   * Live shape (verified 2026-12-19 + OpenAPI AllPoolInfosResponse):
   * `{ poolInfos: { [poolId]: PoolInfo }, unavailablePools, stalePools, complete, generatedAt }`.
   * Normalized to PoolInfo[] with `poolId` injected; a bare array is also tolerated.
   */
  async getAllPoolInfos(): Promise<Array<Record<string, unknown>>> {
    const res = await this.get<unknown>('/getAllPoolInfos');
    if (Array.isArray(res)) return res as Array<Record<string, unknown>>;
    if (res && typeof res === 'object') {
      const pi = (res as { poolInfos?: unknown }).poolInfos;
      if (pi && typeof pi === 'object' && !Array.isArray(pi)) {
        return Object.entries(pi as Record<string, Record<string, unknown>>).map(([poolId, info]) => ({
          ...(info ?? {}),
          poolId,
        }));
      }
      if (Array.isArray(pi)) return pi as Array<Record<string, unknown>>;
    }
    return [];
  }

  async getPositions(poolId: string, address?: string): Promise<unknown> {
    return this.get('/getPositions', { poolId, ...(address ? { address } : {}) });
  }

  async getAllPositions(address?: string, isLeverage?: boolean): Promise<Array<Record<string, unknown>>> {
    const res = await this.get<unknown>('/getAllPositions', {
      ...(address ? { address } : {}),
      ...(isLeverage !== undefined ? { isLeverage } : {}),
    });
    if (Array.isArray(res)) return res as Array<Record<string, unknown>>;
    // Live shape (round 15): { positions: [{ poolId, positions: [...] }, ...] } grouped by pool.
    // The bare-array assumption made this always return [] — real Surf positions were invisible.
    if (res && typeof res === 'object' && Array.isArray((res as { positions?: unknown }).positions)) {
      const out: Array<Record<string, unknown>> = [];
      for (const group of (res as { positions: Array<Record<string, unknown>> }).positions) {
        const inner = Array.isArray(group?.positions) ? (group.positions as Array<Record<string, unknown>>) : [];
        for (const p of inner) out.push({ ...p, poolId: p.poolId ?? group.poolId });
      }
      return out;
    }
    return [];
  }

  async getOrders(poolId: string, address?: string): Promise<unknown> {
    return this.get('/getOrders', { poolId, ...(address ? { address } : {}) });
  }

  async getOrderInfo(outRef: string): Promise<unknown> {
    return this.get('/getOrderInfo', { outRef });
  }

  // ------------------------------------------------------------- builders

  /** POST /api/<path> with { request } wrapper; expect CborResponse. retry5xx:false (Surf 500-quirk). */
  private async build(path: string, request: Record<string, unknown>, explain: string): Promise<BuiltTx> {
    if (typeof request.poolId !== 'string' || !request.poolId) {
      throw new TypedError('VALIDATION', `Surf ${path}: request.poolId is required (list via getPoolIds)`);
    }
    if (typeof request.address !== 'string' || !request.address) {
      throw new TypedError('VALIDATION', `Surf ${path}: request.address is required`);
    }
    const res = await httpJson<{ cbor?: string; error?: string }>(
      `${BASE}${path}`,
      { method: 'POST', body: JSON.stringify({ request }) },
      { ...this.httpOpts(false), timeoutMs: 30_000 },
    );
    if (!res || typeof res.cbor !== 'string' || !res.cbor) {
      throw new TypedError('UPSTREAM_ERROR', `Surf ${path} returned no cbor${res?.error ? `: ${res.error}` : ''}`, {
        response: res,
        hint: 'Surf returns HTTP 500 with {error} on invalid input — check request fields (spec omits action fields; see OQ-6)',
      });
    }
    return {
      id: randomUUID(),
      adapterId: this.id,
      cbor: res.cbor,
      explain,
      structured: { path, ...request },
      createdAt: nowIso(),
    };
  }

  depositLiquidity(request: Record<string, unknown>): Promise<BuiltTx> {
    return this.build('/depositLiquidity', request, `Surf: deposit liquidity into pool ${request.poolId} — unsigned; user must sign`);
  }

  withdrawLiquidity(request: Record<string, unknown>): Promise<BuiltTx> {
    return this.build('/withdrawLiquidity', request, `Surf: withdraw liquidity from pool ${request.poolId} — unsigned; user must sign`);
  }

  borrow(request: Record<string, unknown>): Promise<BuiltTx> {
    return this.build('/borrow', request, `Surf: borrow from pool ${request.poolId} — unsigned; user must sign`);
  }

  repay(request: Record<string, unknown>): Promise<BuiltTx> {
    return this.build('/repay', request, `Surf: repay borrow in pool ${request.poolId} — unsigned; user must sign`);
  }

  addCollateral(request: Record<string, unknown>): Promise<BuiltTx> {
    return this.build('/addCollateral', request, `Surf: add collateral in pool ${request.poolId} — unsigned; user must sign`);
  }

  cancelOrder(request: Record<string, unknown>): Promise<BuiltTx> {
    return this.build('/cancelOrder', request, `Surf: cancel order in pool ${request.poolId} — unsigned; user must sign`);
  }

  repayWithCollateral(request: Record<string, unknown>): Promise<BuiltTx> {
    return this.build('/repayWithCollateral', request, `Surf: repay with collateral in pool ${request.poolId} — unsigned; user must sign`);
  }

  oneClickBorrowLeverage(request: Record<string, unknown>): Promise<BuiltTx> {
    return this.build('/oneClickBorrowLeverage', request, `Surf: one-click leverage borrow in pool ${request.poolId} — HIGH RISK; unsigned; user must sign`);
  }

  // ----------------------------------------------------------- normalize

  /** Pool rates from live pool infos: supplyApy / borrowApr (LOG K1). */
  async rates(): Promise<RateQuote[]> {
    const pools = await this.getAllPoolInfos();
    const asOf = nowIso();
    const out: RateQuote[] = [];
    for (const p of pools) {
      const poolId = typeof p.poolId === 'string' ? p.poolId : typeof p.id === 'string' ? p.id : undefined;
      const supply = typeof p.supplyApy === 'number' ? p.supplyApy : undefined;
      const borrow = typeof p.borrowApr === 'number' ? p.borrowApr : undefined;
      const assetRec = p.asset as { ticker?: string } | undefined;
      const symbol =
        typeof p.symbol === 'string' ? p.symbol : typeof assetRec?.ticker === 'string' ? assetRec.ticker : undefined;
      if (supply !== undefined) {
        out.push({
          protocol: 'surf', poolId, asset: symbol ?? poolId ?? '?', assetSymbol: symbol,
          type: 'supply', value: supply / 100, convention: 'apr',
          source: 'protocol-api', asOf,
          meta: {
            field: 'supplyApy',
            // Units honesty (docs/03 §4.1): the OpenAPI does NOT document units. Percent
            // assumed — plausibility-checked 2026-12-19 (decimal reading would imply
            // 28–37% borrow on an ADA pool; percent gives 0.05–0.4%, consistent with
            // Liqwid-scale Cardano lending). Confirmation requested via OQ-6 (Surf team).
            units: 'percent (assumed — spec undocumented, OQ-6)',
            historicalApy: p.historicalApy,
            adjustment: p.supplyApyAdjustment,
          },
        });
      }
      if (borrow !== undefined) {
        out.push({
          protocol: 'surf', poolId, asset: symbol ?? poolId ?? '?', assetSymbol: symbol,
          type: 'borrow', value: borrow / 100, convention: 'apr',
          source: 'protocol-api', asOf,
          meta: { field: 'borrowApr', units: 'percent (assumed — spec undocumented, OQ-6)' },
        });
      }
    }
    return out;
  }

  /** Positions for an address (PoolPosition shape per spec: principal/collateral/interestRate/outRef). */
  async positions(owner: string): Promise<Position[]> {
    const raw = await this.getAllPositions(owner);
    const out: Position[] = [];
    const asOf = nowIso();
    for (const p of raw) {
      const principalAsset = p.principalAsset as { policyId?: string; assetName?: string } | undefined;
      const unit = principalAsset?.policyId
        ? principalAsset.policyId + (principalAsset.assetName ?? '')
        : 'lovelace';
      out.push({
        protocol: 'surf',
        kind: typeof p.borrowId === 'object' && p.borrowId !== null ? 'lending-borrow' : 'lending-supply',
        asset: unit,
        amountBase: typeof p.principal === 'number' ? String(Math.round(p.principal)) : undefined,
        apy: typeof p.interestRate === 'number' ? p.interestRate / 100 : undefined,
        details: {
          poolId: p.poolId,
          collateral: p.collateral,
          ltv: p.ltv,
          borrowId: p.borrowId,
          outRef: p.outRef,
        },
        source: 'protocol-api',
      });
      void asOf;
    }
    return out;
  }
}