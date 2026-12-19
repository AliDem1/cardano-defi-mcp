/**
 * Minswap Aggregator API adapter — PRIMARY swap layer.
 * Base: https://agg-api.minswap.org/aggregator — no auth, 100 req/s per IP.
 * Flow: /estimate → /build-tx (unsigned CBOR) → user signs → /finalize-and-submit-tx.
 * 19 protocols incl. DanogoCLMMV1 (spec: research/api-specs/minswap-aggregator-openapi.yaml).
 * ⚠️ Fee-field units unverified (OQ-1) → feeUnitsVerified:false until confirmed; ranking
 *    uses amountOut only and surfaces fee fields raw with a warning.
 */
import { httpJson } from '../util/http.js';
import { randomUUID } from 'node:crypto';
import { TypedError } from '../util/errors.js';
import type { AdapterHealth, BuiltTx, DeFiAdapter, Network, Quote, QuoteRequest, RouteHop, SignedTx } from './types.js';
import { nowIso } from './types.js';

const BASES: Record<string, string> = {
  mainnet: 'https://agg-api.minswap.org/aggregator',
  // preprod: unknown (OQ-2) — mainnet only in v1
};

/** Protocols routable by the aggregator (spec enum, verified 2026-12-19). */
export const AGG_PROTOCOLS = [
  'MinswapV2', 'Minswap', 'MinswapStable', 'MuesliSwap', 'Splash', 'SundaeSwapV3', 'SundaeSwap',
  'SundaeSwapStable', 'SundaeSwapV4', 'VyFinance', 'CswapV1', 'WingRidersV2', 'WingRiders',
  'WingRidersStableV2', 'Spectrum', 'SplashStable', 'ChakraBondingCurve', 'OpenDjedV1', 'DanogoCLMMV1',
] as const;

interface EstimateBody {
  amount: string;
  token_in: string;
  token_out: string;
  slippage: number;
  include_protocols?: string[];
  exclude_protocols?: string[];
  allow_multi_hops?: boolean;
  allow_non_atomic_multi_hops?: boolean;
  partner?: string;
  amount_in_decimal?: boolean;
}

interface EstimateResponse {
  token_in?: string;
  token_out?: string;
  amount_in?: string;
  amount_out?: string;
  min_amount_out?: string;
  total_lp_fee?: string;
  total_dex_fee?: string;
  aggregator_fee?: string;
  deposits?: string;
  avg_price_impact?: number;
  paths?: {
    lp_token?: string; token_in?: string; token_out?: string; amount_in?: string;
    amount_out?: string; min_amount_out?: string; lp_fee?: string; dex_fee?: string;
    deposits?: string; price_impact?: number; pool_id?: string; pool_out_ref?: string; protocol?: string;
  }[][];
  callback_paths?: unknown;
}

export interface AggOpts {
  network?: Network;
  cacheTtlMs?: number;
  secrets?: string[];
}

export class MinswapAggregatorAdapter implements DeFiAdapter {
  readonly id = 'minswap-aggregator';
  readonly displayName = 'Minswap Aggregator API (19 protocols)';
  readonly networkSupport: Network[] = ['mainnet'];

  constructor(private opts: AggOpts = {}) {}

  private get base(): string {
    const b = BASES[this.opts.network ?? 'mainnet'];
    if (!b) throw new TypedError('UNSUPPORTED_NETWORK', `Minswap Aggregator has no known ${this.opts.network} endpoint (OQ-2)`, { known: Object.keys(BASES) });
    return b;
  }

  private async post<T>(path: string, body: unknown, cacheTtlMs = 0): Promise<T> {
    return httpJson<T>(`${this.base}${path}`, { method: 'POST', body: JSON.stringify(body) }, {
      label: this.id,
      cacheTtlMs,
      secrets: this.opts.secrets,
    });
  }

  private async get<T>(path: string, cacheTtlMs = 30_000): Promise<T> {
    return httpJson<T>(`${this.base}${path}`, undefined, {
      label: this.id,
      cacheTtlMs,
      secrets: this.opts.secrets,
    });
  }

  async health(): Promise<AdapterHealth> {
    try {
      await this.get<{ value?: { price?: number } }>('/ada-price?currency=usd');
      return { id: this.id, ok: true, lastCheck: nowIso() };
    } catch (e) {
      return { id: this.id, ok: false, lastCheck: nowIso(), detail: (e as Error).message };
    }
  }

  async adaPrice(currency: 'usd' | 'ada' = 'usd'): Promise<{ price: number; change24h?: number; asOf: string }> {
    const res = await this.get<{ currency?: string; value?: { price?: number; change_24h?: number } }>(`/ada-price?currency=${currency}`);
    return { price: res.value?.price ?? NaN, change24h: res.value?.change_24h, asOf: nowIso() };
  }

  async tokens(query: string, opts: { only_verified?: boolean; limit?: number } = {}) {
    return this.post('/tokens', { query, only_verified: opts.only_verified ?? true });
  }

  async wallet(address: string) {
    return this.get(`/wallet?address=${encodeURIComponent(address)}`);
  }

  async pendingOrders(address: string) {
    // NOTE: parameter is `owner_address` (per saved OpenAPI spec) — not `address`
    return this.get(`/pending-orders?owner_address=${encodeURIComponent(address)}`);
  }

  /** Build the /estimate request body (kept verbatim — /build-tx must match it exactly). */
  estimateBody(req: QuoteRequest, extra: { includeProtocols?: string[]; excludeProtocols?: string[]; partner?: string } = {}): EstimateBody {
    return {
      amount: req.amountBase.toString(),
      token_in: req.tokenIn,
      token_out: req.tokenOut,
      slippage: req.slippageBps / 100,
      allow_multi_hops: req.allowMultiHops ?? false,
      allow_non_atomic_multi_hops: false, // D15: atomic routes only in v1
      amount_in_decimal: false,
      ...(extra.includeProtocols ? { include_protocols: extra.includeProtocols } : {}),
      ...(extra.excludeProtocols ? { exclude_protocols: extra.excludeProtocols } : {}),
      ...(extra.partner ? { partner: extra.partner } : {}),
    };
  }

  async quote(req: QuoteRequest, extra: Parameters<MinswapAggregatorAdapter['estimateBody']>[1] = {}): Promise<Quote> {
    const body = this.estimateBody(req, extra);
    const est = await this.post<EstimateResponse>('/estimate', body);
    if (!est.amount_out || !est.min_amount_out) {
      throw new TypedError('UPSTREAM_ERROR', 'Minswap agg /estimate returned no amount_out', { body: est });
    }
    const routes: RouteHop[][] = (est.paths ?? []).map((hopList) =>
      hopList.map((h) => ({
        protocol: h.protocol,
        poolId: h.pool_id,
        poolOutRef: h.pool_out_ref,
        amountIn: h.amount_in,
        amountOut: h.amount_out,
      })),
    );
    return {
      adapterId: this.id,
      tokenIn: req.tokenIn,
      tokenOut: req.tokenOut,
      amountInBase: est.amount_in ?? req.amountBase.toString(),
      amountOutBase: est.amount_out,
      minAmountOutBase: est.min_amount_out,
      fees: {
        lp: est.total_lp_fee,
        dex: est.total_dex_fee,
        aggregator: est.aggregator_fee,
        deposits: est.deposits,
      },
      feeUnitsVerified: false, // OQ-1 — do not rank on fees until verified
      priceImpactPct: est.avg_price_impact,
      routes,
      asOf: nowIso(),
      raw: { body, response: est }, // body kept for build-tx exact match
    };
  }

  /**
   * Build the unsigned swap tx. `estimateRef` must be the `raw.body` from a prior
   * quote() call (the API re-estimates and fails if min_amount_out degrades).
   */
  async buildTx(params: { sender: string; minAmountOut: string; estimateBody: EstimateBody }): Promise<BuiltTx> {
    const res = await this.post<{ cbor?: string }>('/build-tx', {
      sender: params.sender,
      min_amount_out: params.minAmountOut,
      estimate: params.estimateBody,
    });
    if (!res.cbor) throw new TypedError('UPSTREAM_ERROR', 'Minswap agg /build-tx returned no cbor', { response: res });
    const b = params.estimateBody;
    return {
      id: randomUUID(),
      adapterId: this.id,
      cbor: res.cbor,
      explain: `Swap ${b.amount} ${b.token_in === 'lovelace' ? 'lovelace (ADA)' : b.token_in} → ${b.token_out}, slippage ${b.slippage}%, min-out ${params.minAmountOut} (unsigned; user must sign)`,
      structured: {
        sender: params.sender,
        tokenIn: b.token_in,
        tokenOut: b.token_out,
        amountIn: b.amount,
        minAmountOut: params.minAmountOut,
        slippagePct: b.slippage,
      },
      createdAt: nowIso(),
    };
  }

  async submitSigned(signed: SignedTx): Promise<{ txHash: string }> {
    if (!signed.witnessSet) {
      throw new TypedError('VALIDATION', 'minswap-aggregator submission requires witnessSet (CIP-30 signTx output)', {
        hint: 'sign the cbor with your wallet, then call submit_signed_tx with { cbor, witnessSet }',
      });
    }
    // Submission retries are safe by design: the same signed CBOR hashes to the same tx
    // hash and the network deduplicates — at-most-once semantics hold even with retries.
    const res = await this.post<unknown>('/finalize-and-submit-tx', {
      cbor: signed.cbor,
      witness_set: signed.witnessSet,
    });
    const hash =
      (res as { txHash?: string; transaction_hash?: string; hash?: string }).txHash ??
      (res as { transaction_hash?: string }).transaction_hash ??
      (res as { hash?: string }).hash ??
      JSON.stringify(res).slice(0, 120);
    return { txHash: String(hash) };
  }

  async cancelTx(params: { sender: string; orders: unknown[] }): Promise<BuiltTx> {
    const res = await this.post<{ cbor?: string }>('/cancel-tx', { sender: params.sender, orders: params.orders });
    if (!res.cbor) throw new TypedError('UPSTREAM_ERROR', 'cancel-tx returned no cbor', { response: res });
    return {
      id: randomUUID(),
      adapterId: this.id,
      cbor: res.cbor,
      explain: `Cancel ${params.orders.length} pending order(s) — unsigned; user must sign`,
      structured: { sender: params.sender, orderCount: params.orders.length },
      createdAt: nowIso(),
    };
  }
}