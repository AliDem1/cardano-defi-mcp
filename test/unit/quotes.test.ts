import { describe, expect, it } from 'vitest';
import { compareSwapQuotes } from '../../src/orchestration/quotes.js';
import { AdapterRegistry } from '../../src/adapters/registry.js';
import type { DeFiAdapter, Quote } from '../../src/adapters/types.js';
import { nowIso } from '../../src/adapters/types.js';
import { TypedError } from '../../src/util/errors.js';

const REQ = { tokenIn: 'lovelace', tokenOut: 'out-token', amountBase: 1_500_000n, slippageBps: 50 };

function quoteAdapter(id: string, amountOut: string, fail = false): DeFiAdapter {
  return {
    id,
    displayName: id,
    networkSupport: ['mainnet'],
    health: async () => ({ id, ok: true, lastCheck: '' }),
    quote: async (): Promise<Quote> => {
      if (fail) throw new TypedError('UPSTREAM_ERROR', `${id}: boom`);
      return {
        adapterId: id,
        tokenIn: 'lovelace',
        tokenOut: 'out-token',
        amountInBase: '1500000',
        amountOutBase: amountOut,
        minAmountOutBase: '0',
        fees: {},
        feeUnitsVerified: false, // OQ-1: fees untrusted until verified
        routes: [],
        asOf: nowIso(),
        raw: {},
      };
    },
  };
}

describe('compareSwapQuotes', () => {
  it('ranks by amountOut with bigint-safe comparison and explains losses', async () => {
    const r = new AdapterRegistry();
    r.register(quoteAdapter('small', '200'));
    r.register(quoteAdapter('big', '1000')); // string-compare would wrongly rank '200' first
    const cmp = await compareSwapQuotes(r, REQ, 'mainnet');
    expect(cmp.best?.adapterId).toBe('big');
    expect(cmp.quotes.map((q) => q.rank)).toEqual([1, 2]);
    expect(cmp.quotes[1].lostBecause).toContain('lower amountOut');
    expect(cmp.warnings.join(' ')).toContain('OQ-1'); // fee-unverified warning
  });

  it('surfaces failed adapters as warnings without failing the comparison', async () => {
    const r = new AdapterRegistry();
    r.register(quoteAdapter('broken', '1', true));
    r.register(quoteAdapter('ok', '5'));
    const cmp = await compareSwapQuotes(r, REQ, 'mainnet');
    expect(cmp.best?.adapterId).toBe('ok');
    expect(cmp.warnings.join(' ')).toContain('broken');
  });

  it('throws ADAPTER_UNAVAILABLE when nothing can quote', async () => {
    const r = new AdapterRegistry();
    r.register({
      id: 'reads-only',
      displayName: 'reads-only',
      networkSupport: ['mainnet'],
      health: async () => ({ id: 'reads-only', ok: true, lastCheck: '' }),
    });
    await expect(compareSwapQuotes(r, REQ, 'mainnet')).rejects.toMatchObject({ code: 'ADAPTER_UNAVAILABLE' });
  });

  it('warns when only a single source is available (v1 reality)', async () => {
    const r = new AdapterRegistry();
    r.register(quoteAdapter('only', '7'));
    const cmp = await compareSwapQuotes(r, REQ, 'mainnet');
    expect(cmp.warnings.join(' ')).toContain('Single quote source');
    expect(cmp.best?.adapterId).toBe('only');
  });
});