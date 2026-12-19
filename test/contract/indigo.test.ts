import { afterEach, describe, expect, it, vi } from 'vitest';
import { IndigoAdapter } from '../../src/adapters/indigo.js';
import { installFetchMock, loadFixture, responseBody } from '../helpers.js';

afterEach(() => vi.unstubAllGlobals());

const INDIGO_BASE = 'https://analytics.indigoprotocol.io/api';

describe('routes match the live-verified paths (LOG F3/F4)', () => {
  it('assets/asset/loans/liquidations/analyticsTvl hit the right URLs', async () => {
    const calls = installFetchMock((url) => {
      if (url.endsWith('/assets')) return { body: [{ asset: 'iUSD' }] };
      if (url.includes('/v3/assets/')) return { body: { collateralAssets: [] } };
      if (url.includes('/v3/loans')) return { body: [] };
      if (url.includes('/v3/liquidations')) return { body: [] };
      if (url.includes('/v3/analytics/tvl')) return { body: { usd: [] } };
      return { status: 404, body: {} };
    });
    const a = new IndigoAdapter();
    await a.assets();
    await a.asset('iusd');
    await a.loans();
    await a.liquidations();
    await a.analyticsTvl();
    const urls = calls.map((c) => c.url);
    expect(urls).toContain(`${INDIGO_BASE}/assets`);
    expect(urls.some((u) => u === `${INDIGO_BASE}/v3/assets/IUSD`)).toBe(true); // uppercased
    expect(urls.some((u) => u.includes('/v3/loans'))).toBe(true);
    expect(urls.some((u) => u.includes('/v3/liquidations'))).toBe(true);
    expect(urls.some((u) => u.includes('/v3/analytics/tvl'))).toBe(true);
  });
});

describe('rates() — cdp-debt from interest.rate (LOG K2)', () => {
  it('normalizes fixture rates to decimals per collateral asset', async () => {
    const fx = loadFixture('indigo', 'asset-iusd');
    const detail = responseBody<{ collateralAssets: { interest?: { rate?: number } }[] }>(fx);
    const fxRates = detail.collateralAssets
      .map((c) => c.interest?.rate)
      .filter((r): r is number => typeof r === 'number');
    expect(fxRates.length).toBeGreaterThan(0);

    installFetchMock((url) => {
      if (url.endsWith('/assets')) return { body: [{ asset: 'iUSD' }] };
      if (url.includes('/v3/assets/')) return { body: detail };
      return { status: 404, body: {} };
    });
    const quotes = await new IndigoAdapter().rates();
    expect(quotes.map((q) => q.value).sort()).toEqual(fxRates.map((r) => r / 100).sort());
    for (const q of quotes) {
      expect(q.protocol).toBe('indigo');
      expect(q.asset).toBe('iUSD');
      expect(q.type).toBe('cdp-debt');
      expect(q.convention).toBe('apr');
      expect(q.source).toBe('protocol-api');
    }
  });
});

describe('fixture consistency', () => {
  it('asset-iusd carries interest.rate + fee fields (K2 evidence)', () => {
    const detail = responseBody<Record<string, unknown>>(loadFixture('indigo', 'asset-iusd'));
    expect(detail.name).toBe('iUSD');
    expect(detail.debtMintingFeePercent).toBeDefined();
    const cols = detail.collateralAssets as { interest?: { rate?: number } }[];
    expect(Array.isArray(cols)).toBe(true);
    expect(cols.some((c) => typeof c.interest?.rate === 'number')).toBe(true);
  });

  it('analytics-tvl-v3 has usd + stakingUsd series', () => {
    const body = responseBody<Record<string, unknown>>(loadFixture('indigo', 'analytics-tvl-v3'));
    expect(Array.isArray(body.usd)).toBe(true);
    expect('stakingUsd' in body).toBe(true);
  });

  it('loans-v3 + liquidations-v3 recorded live (331 loans / 3088 liquidations at record time)', () => {
    const loans = loadFixture('indigo', 'loans-v3');
    const liqs = loadFixture('indigo', 'liquidations-v3');
    expect(loans.status).toBe('ok');
    expect(liqs.status).toBe('ok');
    const l = loans.response as { __truncated?: boolean; totalItems?: number };
    expect(l.totalItems ?? 0).toBeGreaterThan(100);
  });
});

describe('health', () => {
  it('ok on 200', async () => {
    installFetchMock(() => ({ body: [] }));
    expect((await new IndigoAdapter().health()).ok).toBe(true);
  });
});