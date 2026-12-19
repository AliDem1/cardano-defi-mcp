/** Adapter registry with capability lookup (docs/03 §4). */
import { TypedError } from '../util/errors.js';
import type { DeFiAdapter, Network } from './types.js';

export type Capability = 'quote' | 'rates' | 'positions' | 'buildTx' | 'submitSigned';

export class AdapterRegistry {
  private map = new Map<string, DeFiAdapter>();

  register(adapter: DeFiAdapter): void {
    this.map.set(adapter.id, adapter);
  }

  get(id: string): DeFiAdapter | undefined {
    return this.map.get(id);
  }

  require(id: string): DeFiAdapter {
    const a = this.map.get(id);
    if (!a) {
      throw new TypedError('ADAPTER_UNAVAILABLE', `Unknown adapter "${id}"`, {
        known: [...this.map.keys()],
      });
    }
    return a;
  }

  list(): DeFiAdapter[] {
    return [...this.map.values()];
  }

  /** Adapters implementing a capability, optionally filtered by network support. */
  withCap(cap: Capability, network?: Network): DeFiAdapter[] {
    return this.list().filter(
      (a) => typeof a[cap] === 'function' && (!network || a.networkSupport.includes(network)),
    );
  }
}