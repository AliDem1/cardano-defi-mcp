/**
 * Chain adapter — Koios REST (keyless, community-run).
 * mainnet https://api.koios.rest · preprod https://preprod.koios.rest · preview https://preview.koios.rest
 * (domains verified live 2026-12-19, LOG J11 — note: koios.rest, NOT koios.id).
 * Used for: balances, UTxOs (lending builds need utxos!), address validation, tip.
 */
import { httpJson } from '../util/http.js';
import { bech32 } from 'bech32';
import { TypedError } from '../util/errors.js';
import type { AdapterHealth, DeFiAdapter, Network } from './types.js';
import { nowIso } from './types.js';

const URLS: Record<Network, string> = {
  mainnet: 'https://api.koios.rest',
  preprod: 'https://preprod.koios.rest',
  preview: 'https://preview.koios.rest',
};

const HRP: Record<Network, string[]> = {
  mainnet: ['addr', 'stake'],
  preprod: ['addr_test', 'stake_test'],
  preview: ['addr_test', 'stake_test'],
};

export interface ChainOpts {
  network?: Network;
  cacheTtlMs?: number;
  secrets?: string[];
}

export interface Balance {
  unit: string;          // 'lovelace' or token id
  quantity: string;      // base units as string
}

export class ChainAdapter implements DeFiAdapter {
  readonly id = 'chain';
  readonly displayName = 'Chain reads (Koios)';
  readonly networkSupport: Network[] = ['mainnet', 'preprod', 'preview'];

  readonly network: Network;
  private opts: ChainOpts;

  constructor(opts: ChainOpts = {}) {
    this.opts = opts;
    this.network = opts.network ?? 'mainnet';
  }

  private get base(): string {
    return URLS[this.network];
  }

  private async post<T>(path: string, body: unknown): Promise<T> {
    return httpJson<T>(`${this.base}/api/v1/${path.replace(/^\/+/, '')}`, { method: 'POST', body: JSON.stringify(body) }, {
      label: `koios[${this.network}]`,
      cacheTtlMs: 15_000,
      secrets: this.opts.secrets,
    });
  }

  async health(): Promise<AdapterHealth> {
    try {
      const tip = await this.tip();
      return { id: this.id, ok: true, lastCheck: nowIso(), detail: `epoch ${tip.epoch_no ?? '?'} height ${tip.abs_slot ?? '?'}` };
    } catch (e) {
      return { id: this.id, ok: false, lastCheck: nowIso(), detail: (e as Error).message };
    }
  }

  async tip(): Promise<{ abs_slot?: number; epoch_no?: number; block_time?: number; hash?: string }> {
    const res = await httpJson<Array<Record<string, unknown>>>(`${this.base}/api/v1/tip`, undefined, { label: 'koios-tip' });
    const t = Array.isArray(res) ? res[0] : res;
    return (t ?? {}) as { abs_slot?: number; epoch_no?: number; block_time?: number; hash?: string };
  }

  /** Validate bech32 address format + network prefix (docs/04 §6: wrong-network is a hard error). */
  validateAddress(address: string, network: Network = this.network): { ok: boolean; reason?: string } {
    try {
      const { prefix } = bech32.decode(address);
      const allowed = HRP[network];
      if (!allowed.includes(prefix)) {
        return { ok: false, reason: `address prefix "${prefix}" does not match network "${network}" (expected ${allowed.join(' or ')})` };
      }
      return { ok: true };
    } catch (e) {
      return { ok: false, reason: `not a valid bech32 address: ${(e as Error).message}` };
    }
  }

  assertAddress(address: string): string {
    const v = this.validateAddress(address);
    if (!v.ok) throw new TypedError('VALIDATION', `Invalid address for network ${this.network}: ${v.reason}`, { address: address.slice(0, 16) + '…' });
    return address;
  }

  async addressInfo(address: string): Promise<unknown[]> {
    this.assertAddress(address);
    return this.post('/address_info', { _addresses: [address] });
  }

  async addressAssets(address: string): Promise<Array<Record<string, unknown>>> {
    this.assertAddress(address);
    return this.post('/address_assets', { _addresses: [address] });
  }

  async addressUtxos(address: string): Promise<Array<Record<string, unknown>>> {
    this.assertAddress(address);
    return this.post('/address_utxos', { _addresses: [address] });
  }

  /** Balances as [{unit, quantity}] — lovelace + native tokens. */
  async balances(address: string): Promise<Balance[]> {
    this.assertAddress(address);
    const assets = await this.addressAssets(address);
    const out: Balance[] = [];
    for (const a of assets) {
      const unit = typeof a.asset === 'string' ? a.asset : undefined;
      const qty = a.quantity;
      if (unit && (typeof qty === 'string' || typeof qty === 'number')) {
        out.push({ unit, quantity: String(qty) });
      }
    }
    // Koios address_assets includes policy+name units; lovelace comes from address_info or utxos sum.
    const info = await this.addressInfo(address).catch(() => []);
    const lovelace = Array.isArray(info) && info.length > 0
      ? (info[0] as Record<string, unknown>).total_balance ?? (info[0] as Record<string, unknown>).amount
      : undefined;
    if (lovelace !== undefined) {
      const existing = out.find((b) => b.unit === 'lovelace');
      if (existing) existing.quantity = String(lovelace);
      else out.unshift({ unit: 'lovelace', quantity: String(lovelace) });
    }
    return out;
  }

  /** UTxOs in the shape Liqwid's builders expect: ["txhash#index", ...] plus raw. */
  async utxoRefs(address: string): Promise<{ refs: string[]; raw: Array<Record<string, unknown>> }> {
    this.assertAddress(address);
    const utxos = await this.addressUtxos(address);
    const refs: string[] = [];
    for (const u of utxos) {
      const txHash = u.tx_hash ?? u.txHash;
      const idx = u.tx_index ?? u.txIndex;
      if (txHash !== undefined && idx !== undefined) refs.push(`${txHash}#${idx}`);
    }
    return { refs, raw: utxos };
  }
}