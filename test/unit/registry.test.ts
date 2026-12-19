import { describe, expect, it } from 'vitest';
import { AdapterRegistry } from '../../src/adapters/registry.js';
import type { DeFiAdapter, Network } from '../../src/adapters/types.js';
import { TypedError } from '../../src/util/errors.js';

function fake(
  id: string,
  caps: { quote?: boolean; rates?: boolean; buildTx?: boolean } = {},
  networks: Network[] = ['mainnet'],
): DeFiAdapter {
  const a: DeFiAdapter = {
    id,
    displayName: id,
    networkSupport: networks,
    health: async () => ({ id, ok: true, lastCheck: '' }),
  };
  if (caps.quote) a.quote = async () => { throw new Error('n/a in test'); };
  if (caps.rates) a.rates = async () => [];
  if (caps.buildTx) a.buildTx = async () => { throw new Error('n/a in test'); };
  return a;
}

describe('AdapterRegistry', () => {
  it('registers, gets, requires', () => {
    const r = new AdapterRegistry();
    const a = fake('minswap-aggregator', { quote: true, buildTx: true });
    r.register(a);
    expect(r.get('minswap-aggregator')).toBe(a);
    expect(r.get('nope')).toBeUndefined();
    expect(r.require('minswap-aggregator')).toBe(a);
    try {
      r.require('nope');
      expect.unreachable('require should throw for unknown adapter');
    } catch (e) {
      expect(e).toBeInstanceOf(TypedError);
      const te = e as TypedError;
      expect(te.code).toBe('ADAPTER_UNAVAILABLE');
      expect(te.details?.known).toContain('minswap-aggregator');
    }
  });

  it('withCap filters by capability and network', () => {
    const r = new AdapterRegistry();
    r.register(fake('agg', { quote: true }, ['mainnet']));
    r.register(fake('liqwid-swap', { quote: true }, ['mainnet', 'preview']));
    r.register(fake('reads-only', { rates: true }));
    expect(r.withCap('quote').map((a) => a.id).sort()).toEqual(['agg', 'liqwid-swap']);
    expect(r.withCap('quote', 'preview').map((a) => a.id)).toEqual(['liqwid-swap']);
    expect(r.withCap('buildTx')).toHaveLength(0);
    expect(r.withCap('rates')).toHaveLength(1);
    expect(r.list()).toHaveLength(3);
  });

  it('withCap excludes blocked adapters (key-gated stubs are never routed)', () => {
    const r = new AdapterRegistry();
    const blockedStub: DeFiAdapter = {
      id: 'blocked-stub',
      displayName: 'blocked stub',
      networkSupport: ['mainnet'],
      blockedReason: 'key required (OQ-4)',
      health: async () => ({ id: 'blocked-stub', ok: false, lastCheck: '', blockedReason: 'key required (OQ-4)' }),
      quote: async () => {
        throw new Error('must never be routed');
      },
    };
    r.register(fake('agg', { quote: true }, ['mainnet']));
    r.register(blockedStub);
    expect(r.withCap('quote').map((a) => a.id)).toEqual(['agg']);
    expect(r.get('blocked-stub')).toBeDefined(); // still listed for health/inventory
    expect(r.list()).toHaveLength(2);
  });

  it('re-registering the same id replaces', () => {
    const r = new AdapterRegistry();
    r.register(fake('dup'));
    const second = fake('dup', { rates: true });
    r.register(second);
    expect(r.list()).toHaveLength(1);
    expect(r.get('dup')).toBe(second);
  });
});