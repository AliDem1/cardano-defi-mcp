/**
 * portfolioSummary unit tests — BigInt-exact display (round-3 regression),
 * fail-closed address validation, honest gap notes when sources fail.
 */
import { describe, expect, it } from 'vitest';
import { portfolioSummary } from '../../src/orchestration/portfolio.js';
import { TypedError } from '../../src/util/errors.js';
import type { ChainAdapter } from '../../src/adapters/chain.js';
import type { SurfAdapter } from '../../src/adapters/surf.js';
import type { PriceService } from '../../src/adapters/prices.js';
import type { Position } from '../../src/adapters/types.js';

const ADDR = 'addr1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqfx49jf';

interface DepsOver {
  balances?: { unit: string; quantity: string }[];
  throwBalances?: boolean;
  selected?: number | null;
  throwPrices?: boolean;
  positions?: Position[];
  throwPositions?: boolean;
  addressOk?: boolean;
}

function deps(over: DepsOver = {}) {
  const chain = {
    assertAddress: (a: string): string => {
      if (over.addressOk === false) throw new TypedError('VALIDATION', `Invalid address for network mainnet: ${a}`);
      return a;
    },
    balances: async (): Promise<{ unit: string; quantity: string }[]> => {
      if (over.throwBalances) throw new TypedError('NETWORK_DOW', 'koios down');
      return over.balances ?? [];
    },
  } as unknown as ChainAdapter;
  const surf = {
    positions: async (): Promise<Position[]> => {
      if (over.throwPositions) throw new TypedError('NETWORK_DOW', 'surf down');
      return over.positions ?? [];
    },
  } as unknown as SurfAdapter;
  const prices = {
    read: async (): Promise<{ selected: number | null }> => {
      if (over.throwPrices) throw new TypedError('NETWORK_DOW', 'prices down');
      return { selected: over.selected === undefined ? 0.13 : over.selected };
    },
  } as unknown as PriceService;
  return { chain, surf, prices };
}

describe('portfolioSummary', () => {
  it('rejects wrong-network/invalid addresses fail-closed (before any fetch)', async () => {
    await expect(portfolioSummary(deps({ addressOk: false }), ADDR, 'mainnet')).rejects.toMatchObject({ code: 'VALIDATION' });
  });

  it('formats ADA amounts BigInt-exact (round-3 regression: no float precision loss)', async () => {
    const huge = '12345678901234567890'; // > 2^53 lovelace — Number() would corrupt this
    const s = await portfolioSummary(deps({ balances: [{ unit: 'lovelace', quantity: huge }] }), ADDR, 'mainnet');
    expect(s.balances[0]?.ada).toBe('12345678901234.56789');
    expect(s.totals.adaBalance).toBe('12345678901234.56789');
    // the naive float path would produce a different (wrong) string:
    expect((Number(huge) / 1_000_000).toFixed(6)).not.toBe('12345678901234.56789');
  });

  it('values lovelace at the selected ADA price', async () => {
    const s = await portfolioSummary(deps({ balances: [{ unit: 'lovelace', quantity: '2000000' }], selected: 0.13 }), ADDR, 'mainnet');
    expect(s.adaUsd).toBe(0.13);
    expect(s.balances[0]?.usdValue).toBe(0.26);
    expect(s.totals.adaUsdValue).toBe(0.26);
    expect(s.totals.adaBalance).toBe('2');
  });

  it('selected null (sources disagree) → adaUsd null + honest note, no valuation', async () => {
    const s = await portfolioSummary(deps({ balances: [{ unit: 'lovelace', quantity: '1000000' }], selected: null }), ADDR, 'mainnet');
    expect(s.adaUsd).toBeNull();
    expect(s.balances[0]?.usdValue).toBeUndefined();
    expect(s.notes.join(' ')).toContain('disagree');
  });

  it('chain failure → note, empty balances, still returns', async () => {
    const s = await portfolioSummary(deps({ throwBalances: true }), ADDR, 'mainnet');
    expect(s.balances).toEqual([]);
    expect(s.notes.join(' ')).toContain('chain balances unavailable');
  });

  it('price service failure → note, adaUsd null, still returns', async () => {
    const s = await portfolioSummary(deps({ throwPrices: true, balances: [{ unit: 'lovelace', quantity: '1000000' }] }), ADDR, 'mainnet');
    expect(s.adaUsd).toBeNull();
    expect(s.notes.join(' ')).toContain('price service unavailable');
  });

  it('surf failure → positionSources reports it honestly; liqwid/indigo gaps always noted', async () => {
    const s = await portfolioSummary(deps({ throwPositions: true }), ADDR, 'mainnet');
    const srcs = s.positionSources;
    expect(srcs.find((x) => x.protocol === 'surf')?.status).toBe('unavailable');
    expect(srcs.find((x) => x.protocol === 'liqwid')?.status).toBe('unavailable');
    expect(srcs.find((x) => x.protocol === 'indigo')?.status).toBe('unavailable');
    expect(s.notes.join(' ')).toContain('Surf positions unavailable');
  });

  it('passes through surf positions', async () => {
    const pos: Position = {
      protocol: 'surf', kind: 'lending-supply', asset: 'lovelace', amountBase: '1000000',
      apy: 0.052, source: 'protocol-api',
    };
    const s = await portfolioSummary(deps({ positions: [pos] }), ADDR, 'mainnet');
    expect(s.positions).toHaveLength(1);
    expect(s.totals.positionCount).toBe(1);
    expect(s.positionSources.find((x) => x.protocol === 'surf')?.status).toBe('ok');
  });
});