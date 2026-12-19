/**
 * Adapter contracts + normalized data shapes (docs/03 §4, §4.1).
 * Every number surfaced to a client carries provenance (source/convention/asOf).
 */

export type SourceKind = 'protocol-api' | 'aggregator' | 'third-party-indexer' | 'derived-onchain';
export type Network = 'mainnet' | 'preprod' | 'preview';

export interface RateQuote {
  protocol: string;
  poolId?: string;
  asset: string;               // 'lovelace' or token id
  assetSymbol?: string;
  type: 'supply' | 'borrow' | 'lp-fee' | 'cdp-debt';
  value: number;               // decimal rate: 0.00578 = 0.578%
  convention: 'apr' | 'apy-compounded' | 'fee-tier' | 'custom-p2p';
  source: SourceKind;
  asOf: string;                // ISO timestamp of the underlying data
  flags?: string[];            // e.g. batching, delisting, private
  meta?: Record<string, unknown>;
}

export interface RouteHop {
  protocol?: string;
  poolId?: string;
  poolOutRef?: string;
  amountIn?: string;
  amountOut?: string;
}

export interface Quote {
  adapterId: string;
  tokenIn: string;
  tokenOut: string;
  amountInBase: string;
  amountOutBase: string;
  minAmountOutBase: string;
  fees: { lp?: string; dex?: string; aggregator?: string; deposits?: string };
  /** false while fee-unit semantics are unverified (Minswap agg OQ-1) — ranking must not trust fees. */
  feeUnitsVerified: boolean;
  priceImpactPct?: number;
  routes: RouteHop[][];
  asOf: string;
  /** Verbatim upstream response (audit + build-tx needs the exact estimate body). */
  raw: unknown;
}

export interface BuiltTx {
  id: string;
  adapterId: string;
  cbor: string;
  /** Human-readable intent summary assembled from API metadata. */
  explain: string;
  structured: Record<string, unknown>;
  createdAt: string;
  expiresAt?: string;
}

export interface Position {
  protocol: string;
  kind: 'lending-supply' | 'lending-borrow' | 'cdp' | 'dex-lp' | 'balance' | 'order';
  asset: string;
  assetSymbol?: string;
  amountBase?: string;
  usdValue?: number;
  apy?: number;
  details?: Record<string, unknown>;
  source: SourceKind;
}

export interface AdapterHealth {
  id: string;
  ok: boolean;
  version?: string;
  lastCheck: string;
  detail?: string;
  blockedReason?: string;
}

export interface QuoteRequest {
  tokenIn: string;             // 'lovelace' or token id
  tokenOut: string;
  amountBase: bigint;
  slippageBps: number;
  allowMultiHops?: boolean;
}

/** Params for adapters that build transactions; adapter-specific fields ride along. */
export interface BuildParams {
  sender: string;
  [key: string]: unknown;
}

export interface SignedTx {
  cbor: string;
  /** Wallet signature (Liqwid flow) or witness set (Minswap finalize flow). */
  signature?: string;
  witnessSet?: string;
}

export interface DeFiAdapter {
  id: string;
  displayName: string;
  readonly networkSupport: readonly Network[];
  /** When set, the adapter is provisionally blocked (missing key / unverified endpoints):
   *  capability routing (withCap) skips it until unblocked; health() explains why. */
  readonly blockedReason?: string;
  health(): Promise<AdapterHealth>;
  rates?(): Promise<RateQuote[]>;
  positions?(owner: string): Promise<Position[]>;
  quote?(req: QuoteRequest): Promise<Quote>;
  buildTx?(params: BuildParams): Promise<BuiltTx>;
  submitSigned?(signed: SignedTx): Promise<{ txHash: string }>;
}

export const nowIso = (): string => new Date().toISOString();