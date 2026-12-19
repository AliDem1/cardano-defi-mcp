import { afterEach, describe, expect, it, vi } from 'vitest';
import { DefiLlamaAdapter } from '../../src/adapters/defillama.js';
import { installFetchMock, loadFixture, responseBody, untruncate } from '../helpers.js';

afterEach(() => vi.unstubAllGlobals());

describe('cardanoProtocols()', () => {
  it('filters to Cardano TVL>0 and sorts descending', async () => {
    installFetchMock(() => ({
      body: [
        { name: 'Small', chainTvls: { Cardano: 100 } },
        { name: 'Minswap', category: 'Dexs', chainTvls: { Cardano: 10_000_000, Ethereum: 5 } },
        { name: 'None', chainTvls: {} },
        { name: 'Zero', chainTvls: { Cardano: 0 } },
      ],
    }));
    const rows = await new DefiLlamaAdapter().cardanoProtocols();
    expect(rows.map((r) => r.name)).toEqual(['Minswap', 'Small']);
    expect(rows[0]).toMatchObject({ category: 'Dexs', tvlCardano: 10_000_000 });
  });

  it('fixture is consistent (rows sorted desc, positive, Minswap present)', () => {
    const rows = untruncate<{ name: string; tvlCardano: number }>(
      loadFixture('defillama', 'cardano-protocols').response,
    );
    expect(rows.length).toBeGreaterThan(20);
    for (let i = 1; i < rows.length; i++) {
      expect(rows[i - 1].tvlCardano).toBeGreaterThanOrEqual(rows[i].tvlCardano);
    }
    expect(rows.every((r) => r.tvlCardano > 0)).toBe(true);
    // DefiLlama names it "Minswap DEX" (fixture-verified)
    expect(rows.some((r) => r.name.startsWith('Minswap'))).toBe(true);
  });
});

describe('tvl()', () => {
  it('returns the float; fixture-consistent (minswap live TVL recorded)', async () => {
    const want = responseBody<number>(loadFixture('defillama', 'tvl-minswap'));
    expect(want).toBeGreaterThan(0);
    installFetchMock((url) => {
      expect(url).toContain('/tvl/minswap');
      return { body: want };
    });
    expect(await new DefiLlamaAdapter().tvl('minswap')).toBe(want);
  });
});

describe('health()', () => {
  it('ok on 200 (with /chains fallback path)', async () => {
    installFetchMock(() => ({ body: { tvl: 1 } }));
    expect((await new DefiLlamaAdapter().health()).ok).toBe(true);
  });
});