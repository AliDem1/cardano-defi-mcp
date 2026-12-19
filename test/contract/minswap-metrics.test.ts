import { afterEach, describe, expect, it, vi } from 'vitest';
import { MinswapMetricsAdapter } from '../../src/adapters/minswap-metrics.js';
import { installFetchMock, loadFixture, responseBody } from '../helpers.js';
import { clearHttpCache } from '../../src/util/http.js';

afterEach(() => vi.unstubAllGlobals());

describe('rates() — LP fee APRs with protocol-api provenance (docs/03 §4.1)', () => {
  it('converts percent trading_fee_apr to decimals from the recorded fixture', async () => {
    const rawBody = responseBody<Record<string, unknown>>(loadFixture('minswap-metrics', 'pools-metrics'));
    const calls = installFetchMock((url, init) => {
      expect(url).toContain('/v1/pools/metrics');
      expect(String(init?.method)).toBe('POST');
      return { body: rawBody };
    });
    const quotes = await new MinswapMetricsAdapter().rates();
    expect(quotes.length).toBeGreaterThan(0);
    for (const q of quotes) {
      expect(q.type).toBe('lp-fee');
      expect(q.convention).toBe('fee-tier');
      expect(q.source).toBe('protocol-api');
      expect(q.value).toBeGreaterThanOrEqual(0);
      expect(q.meta?.note).toContain('percent');
    }
    // spot-check ordering: first quote ↔ first pool with a numeric apr in the fixture
    const pools = (rawBody as { pool_metrics: { trading_fee_apr?: number }[] }).pool_metrics;
    const firstWithApr = pools.find((p) => typeof p.trading_fee_apr === 'number');
    if (firstWithApr?.trading_fee_apr !== undefined) {
      expect(quotes[0].value).toBeCloseTo(firstWithApr.trading_fee_apr / 100, 10);
    }
    expect(calls.length).toBe(1);
  });

  it('filters by protocol list (subset property)', async () => {
    const rawBody = responseBody<Record<string, unknown>>(loadFixture('minswap-metrics', 'pools-metrics'));
    installFetchMock(() => ({ body: rawBody }));
    const danogo = await new MinswapMetricsAdapter().rates(['DanogoCLMMV1']);
    for (const q of danogo) expect(q.protocol).toBe('DanogoCLMMV1');
  });
});

describe('reads', () => {
  it('listAssets builds query params and returns the recorded body', async () => {
    const body = responseBody<Record<string, unknown>>(loadFixture('minswap-metrics', 'assets'));
    const calls = installFetchMock(() => ({ body }));
    const res = await new MinswapMetricsAdapter().listAssets({ term: 'MIN', limit: 5, only_verified: true });
    expect(calls[0].url).toContain('term=MIN');
    expect(calls[0].url).toContain('limit=5');
    expect(calls[0].url).toContain('only_verified=true');
    expect(res).toEqual(body);
  });

  it('health: ok on 200, false on persistent 500', async () => {
    installFetchMock(() => ({ body: { assets: [] } }));
    expect((await new MinswapMetricsAdapter().health()).ok).toBe(true);
    clearHttpCache(); // same-URL cache from the healthy call would mask the failure path
    installFetchMock(() => ({ status: 500, body: {} }));
    expect((await new MinswapMetricsAdapter().health()).ok).toBe(false);
  }, 20_000);
});

describe('fixture consistency — documented quirks (V7 evidence)', () => {
  it('ADA has an EMPTY currency_symbol — asset-id building must special-case it', () => {
    const body = responseBody<{ assets: { currency_symbol: string; token_name: string; metadata?: { ticker?: string } }[] }>(
      loadFixture('minswap-metrics', 'assets'),
    );
    const ada = body.assets.find((a) => a.metadata?.ticker === 'ADA');
    expect(ada).toBeDefined();
    expect(ada?.currency_symbol).toBe('');
    expect(ada?.token_name).toBe('');
  });

  it('native token ids are 56-hex policy + hex name', () => {
    const body = responseBody<{ assets: { currency_symbol: string; token_name: string }[] }>(
      loadFixture('minswap-metrics', 'assets'),
    );
    const tok = body.assets.find((a) => a.currency_symbol.length === 56);
    expect(tok).toBeDefined();
    expect(tok!.currency_symbol + tok!.token_name).toMatch(/^[0-9a-f]{56,}[0-9a-f]*$/);
  });
});