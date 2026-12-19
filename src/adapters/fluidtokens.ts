/**
 * FluidTokens Provider API adapter — STUB until API key is granted (roster L3, OQ-7).
 * 401-without-key verified 2026-12-19 (alive, gated). OAS: https://api.fluidtokens.com/docs.
 * Access request: fluidtokens@gmail.com. Endpoints mapped: market data, positions by
 * lender address, pool lifecycle (new/borrow/cancel/modify).
 */
import { TypedError } from '../util/errors.js';
import type { AdapterHealth, DeFiAdapter, Network } from './types.js';
import { nowIso } from './types.js';

const BASE = 'https://api.fluidtokens.com';

export class FluidTokensAdapter implements DeFiAdapter {
  readonly id = 'fluidtokens';
  readonly displayName = 'FluidTokens (lending — key required)';
  readonly networkSupport: Network[] = ['mainnet'];

  constructor(private apiKey?: string) {}

  /** Public via the interface: capability routing skips blocked adapters. */
  get blockedReason(): string {
    return this.apiKey
      ? 'FluidTokens: API key present but endpoints are unverified (roster L3 — needs a V-gate run).'
      : 'FluidTokens: x-api-key required. Access request: fluidtokens@gmail.com (docs/07 OQ-7; draft message ready).';
  }

  async health(): Promise<AdapterHealth> {
    return {
      id: this.id,
      ok: false,
      lastCheck: nowIso(),
      blockedReason: this.blockedReason,
      detail: this.apiKey ? 'key present, endpoints unverified' : 'no API key configured (FLUIDTOKENS_API_KEY in secrets.env)',
    };
  }

  private unavailable(): never {
    throw new TypedError('ADAPTER_UNAVAILABLE', this.blockedReason, { docs: 'https://api.fluidtokens.com/docs' });
  }

  async quote(): Promise<never> { return this.unavailable(); }
  async buildTx(): Promise<never> { return this.unavailable(); }
  async rates(): Promise<never> { return this.unavailable(); }
  async positions(): Promise<never> { return this.unavailable(); }
  async submitSigned(): Promise<never> { return this.unavailable(); }

  /** Once keyed: GET /providers/token-pairs-info, /positions-summary, /liquidity/*; POST /providers/pools/*. */
  get docsUrl(): string {
    return `${BASE}/docs`;
  }
}