/**
 * DexHunter adapter — STUB until partner key is provisioned (roster S2, OQ-4).
 * Docs mapped 2026-12-19: base https://api-us.dexhunterv3.app, auth header
 * X-Partner-Id, flow build → signTx → POST /swap/sign → submitTx.
 * Unique value once unblocked: limit orders + DCA schedules.
 */
import { TypedError } from '../util/errors.js';
import type { AdapterHealth, DeFiAdapter, Network } from './types.js';
import { nowIso } from './types.js';

const BASE = 'https://api-us.dexhunterv3.app';

export class DexHunterAdapter implements DeFiAdapter {
  readonly id = 'dexhunter';
  readonly displayName = 'DexHunter (aggregator — key required)';
  readonly networkSupport: Network[] = ['mainnet'];

  constructor(private partnerId?: string) {}

  /** Public via the interface: capability routing skips blocked adapters. */
  get blockedReason(): string {
    return this.partnerId
      ? 'DexHunter: partner key present but endpoints are unverified (roster S2 — needs a V-gate run against the live API).'
      : 'DexHunter: X-Partner-Id API key required. Self-serve signup: https://app.dexhunter.io/partners (docs/07 OQ-4).';
  }

  async health(): Promise<AdapterHealth> {
    return {
      id: this.id,
      ok: false,
      lastCheck: nowIso(),
      blockedReason: this.blockedReason,
      detail: this.partnerId ? 'key present, endpoints unverified' : 'no partner key configured',
    };
  }

  private unavailable(): never {
    throw new TypedError('ADAPTER_UNAVAILABLE', this.blockedReason, { docs: 'https://docs.dexhunter.io' });
  }

  async quote(): Promise<never> { return this.unavailable(); }
  async buildTx(): Promise<never> { return this.unavailable(); }
  async rates(): Promise<never> { return this.unavailable(); }
  async positions(): Promise<never> { return this.unavailable(); }
  async submitSigned(): Promise<never> { return this.unavailable(); }

  /** Once keyed (OQ-4 resolved): POST /swap/estimate, /swap/build, /swap/limit/*, /dca/create, /swap/sign. */
  get docsUrl(): string {
    return `https://api-us.dexhunterv3.app (base), partner signup: https://app.dexhunter.io/partners${BASE ? '' : ''}`;
  }
}