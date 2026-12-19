import { afterEach, describe, expect, it, vi } from 'vitest';
import { PriceService } from '../../src/adapters/prices.js';
import { installFetchMock } from '../helpers.js';

const AGG = 'https://agg-api.minswap.org/aggregator';

afterEach(() => vi.unstubAllGlobals());

function route(prices: { cg?: number; ms?: number; cgFail?: boolean }) {
  return (url: string) => {
    if (url.includes('coingecko')) {
      return prices.cgFail ? { body: {} } : { body: { cardano: { usd: prices.cg } } };
    }
    if (url.includes('ada-price')) {
      return { body: { value: { price: prices.ms } } };
    }
    return { status: 404, body: {} };
  };
}

describe('PriceService.read — multi-source agreement (docs/03 §7 trigger guards)', () => {
  it('selects the median when sources agree (≤2% spread)', async () => {
    installFetchMock(route({ cg: 0.133, ms: 0.1331 }));
    const r = await new PriceService(AGG).read('ADA');
    expect(r.sources).toHaveLength(2);
    expect(r.agreement).toBe(true);
    expect(r.selected).toBe(0.1331); // upper median of two sorted prices
    expect(r.stale).toBe(false);
  });

  it('refuses to select when sources disagree', async () => {
    installFetchMock(route({ cg: 0.13, ms: 0.2 }));
    const r = await new PriceService(AGG).read('ADA');
    expect(r.agreement).toBe(false);
    expect(r.selected).toBeNull();
    expect(r.sources).toHaveLength(2);
  });

  it('degrades to the surviving source when one provider has no data', async () => {
    installFetchMock(route({ cgFail: true, ms: 0.133 }));
    const r = await new PriceService(AGG).read('ADA');
    expect(r.sources).toHaveLength(1);
    expect(r.sources[0].source).toBe('minswap-aggregator');
    expect(r.selected).toBe(0.133);
  });

  it('non-ADA symbol skips the minswap source; all-dead → stale, no selection', async () => {
    installFetchMock(route({ cgFail: true }));
    const r = await new PriceService(AGG).read('BTC');
    expect(r.symbol).toBe('BTC');
    expect(r.sources).toHaveLength(0);
    expect(r.selected).toBeNull();
    expect(r.stale).toBe(true);
  });

  it('health reflects source availability', async () => {
    installFetchMock(route({ cg: 0.133, ms: 0.1331 }));
    const h = await new PriceService(AGG).health();
    expect(h.ok).toBe(true);
    expect(h.id).toBe('prices');
  });
});