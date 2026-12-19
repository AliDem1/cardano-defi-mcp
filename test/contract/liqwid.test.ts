import { afterEach, describe, expect, it, vi } from 'vitest';
import { LiqwidAdapter } from '../../src/adapters/liqwid.js';
import { installFetchMock, loadFixture } from '../helpers.js';
import { TOKEN_UNIT } from '../helpers.js';

afterEach(() => vi.unstubAllGlobals());

const market = (id: string, supply: number, borrow: number, flags: Record<string, boolean> = {}) => ({
  id,
  displayName: id,
  supplyAPY: supply,
  borrowAPY: borrow,
  lqSupplyAPY: 0,
  batching: !!flags.batching,
  private: !!flags.private,
  delisting: !!flags.delisting,
  exchangeRate: 1,
  receiptAsset: { currencySymbol: TOKEN_UNIT },
  asset: { price: 0.13, logo: '', decimals: 6, currencySymbol: '', hexName: '' },
});

const marketsResponse = (results: unknown[], totalCount = results.length) => ({
  body: { data: { liqwid: { data: { markets: { totalCount, results } } } } },
});

describe('markets()', () => {
  it('returns the fixture-consistent normalized shape (35 live markets recorded)', async () => {
    const fx = loadFixture('liqwid', 'markets-page0');
    const doc = fx.response as { markets: unknown[]; totalCount: number };
    expect(doc.totalCount).toBeGreaterThan(10);
    installFetchMock(() => marketsResponse(doc.markets, doc.totalCount));
    const res = await new LiqwidAdapter().markets(0, 50);
    expect(res.totalCount).toBe(doc.totalCount);
    expect(res.markets).toEqual(doc.markets);
    expect(res.markets[0]).toHaveProperty('supplyAPY');
    expect(res.markets[0]).toHaveProperty('borrowAPY');
  });

  it('identifies the app via X-App-Source header', async () => {
    const calls = installFetchMock(() => marketsResponse([]));
    await new LiqwidAdapter().markets();
    const headers = calls[0].init?.headers as Record<string, string>;
    expect(headers['X-App-Source']).toBe('cardano-defi-mcp');
  });
});

describe('rates() — percent→decimal normalization with flags', () => {
  it('normalizes supply+borrow APYs and carries market flags', async () => {
    installFetchMock(() =>
      marketsResponse([market('Ada', 0.578, 0.723), market('Usdc', 3.2, 4.1, { batching: true })]),
    );
    const quotes = await new LiqwidAdapter().rates();
    expect(quotes).toHaveLength(4); // supply+borrow per market
    const adaSupply = quotes.find((q) => q.assetSymbol === 'Ada' && q.type === 'supply');
    expect(adaSupply?.value).toBeCloseTo(0.00578, 10); // 0.578% → 0.00578
    expect(adaSupply?.convention).toBe('apr');
    expect(adaSupply?.source).toBe('protocol-api');
    const usdc = quotes.filter((q) => q.assetSymbol === 'Usdc');
    expect(usdc.length).toBe(2);
    for (const q of usdc) expect(q.flags).toContain('batching');
  });

  it('fixture rates-normalized is consistent (ADA supply 0.578% → 0.00578, LOG K/C5)', () => {
    // recorder caps items at 25 but records totalItems — assert against both
    const doc = loadFixture('liqwid', 'rates-normalized').response as {
      __truncated: boolean;
      totalItems: number;
      items: Record<string, unknown>[];
    };
    expect(doc.totalItems).toBeGreaterThan(50);
    const rows = doc.items;
    expect(rows.length).toBeGreaterThan(10);
    const ada = rows.find((r) => r.protocol === 'liqwid' && r.assetSymbol === 'ADA' && r.type === 'supply');
    expect(ada).toBeDefined();
    expect(ada?.value).toBeCloseTo(0.00578, 4);
    expect(ada?.convention).toBe('apr');
    expect(ada?.source).toBe('protocol-api');
  });
});

describe('transaction builders (documented + OQ-5 discovered)', () => {
  it('buildSupplyTx posts the documented query and returns cbor', async () => {
    const calls = installFetchMock(() => ({
      body: { data: { liqwid: { transactions: { supply: { cbor: '84a4supply' } } } } },
    }));
    const input = {
      marketId: 'Ada',
      amount: 1_000_000,
      address: 'addr1x',
      changeAddress: 'addr1x',
      otherAddresses: [],
      utxos: [],
    };
    const r = await new LiqwidAdapter().buildSupplyTx(input);
    expect(r.cbor).toBe('84a4supply');
    const sent = JSON.parse(String(calls[0].init?.body)) as { query: string; variables: { input: unknown } };
    expect(sent.query).toContain('transactions { supply');
    expect(sent.variables.input).toEqual(input);
  });

  it('buildWithdrawTx posts the withdraw query', async () => {
    const calls = installFetchMock(() => ({
      body: { data: { liqwid: { transactions: { withdraw: { cbor: '84a4withdraw' } } } } },
    }));
    const r = await new LiqwidAdapter().buildWithdrawTx({ marketId: 'Ada', amount: 1, address: 'a', changeAddress: 'a', otherAddresses: [], utxos: [] });
    expect(r.cbor).toBe('84a4withdraw');
    expect(String(calls[0].init?.body)).toContain('withdraw');
  });

  it('buildBorrowTx exists (OQ-5 discovery) and posts borrow', async () => {
    const calls = installFetchMock(() => ({
      body: { data: { liqwid: { transactions: { borrow: { cbor: '84a4borrow' } } } } },
    }));
    const r = await new LiqwidAdapter().buildBorrowTx({ marketId: 'Ada', amount: 500_000, address: 'a', changeAddress: 'a', otherAddresses: [], utxos: [] });
    expect(r.cbor).toBe('84a4borrow');
    expect(String(calls[0].init?.body)).toContain('borrow');
  });

  it('missing cbor → UPSTREAM_ERROR', async () => {
    installFetchMock(() => ({ body: { data: { liqwid: { transactions: { supply: {} } } } } }));
    await expect(new LiqwidAdapter().buildSupplyTx({})).rejects.toMatchObject({ code: 'UPSTREAM_ERROR' });
  });

  it('submitTransaction posts the mutation with signature+transaction', async () => {
    const calls = installFetchMock(() => ({ body: { data: { submitTransaction: 'ok' } } }));
    const r = await new LiqwidAdapter().submitTransaction('sig', 'txcbor');
    expect(r).toEqual({ data: { submitTransaction: 'ok' } });
    const sent = JSON.parse(String(calls[0].init?.body)) as { query: string; variables: { input: Record<string, string> } };
    expect(sent.query).toContain('mutation SubmitTransaction');
    expect(sent.variables.input).toEqual({ signature: 'sig', transaction: 'txcbor' });
  });

  it('swap() passthrough reaches the built-in aggregator (S3)', async () => {
    const calls = installFetchMock(() => ({ body: { data: { swap: { dexes: { items: [] } } } } }));
    await new LiqwidAdapter().swap('{ dexes { items { id } } }');
    expect(String(calls[0].init?.body)).toContain('swap');
  });

  it('preprod maps to the preview endpoint (Liqwid docs list preview only)', async () => {
    const calls = installFetchMock(() => marketsResponse([]));
    const res = await new LiqwidAdapter({ network: 'preprod' }).markets();
    expect(res.totalCount).toBe(0);
    expect(calls[0].url).toContain('preview.liqwid.dev');
  });
});

describe('OQ-5 discovery fixtures (probed live 2026-12-19)', () => {
  it('LiqwidTransactions exposes supply/withdraw/borrow/modifyBorrow/liquidation', () => {
    const fx = loadFixture('liqwid', 'oq5-LiqwidTransactions');
    const body = fx.response as { body: { data: { __type: { fields: { name: string }[] } } } };
    const names = body.body.data.__type.fields.map((f) => f.name);
    for (const want of ['supply', 'withdraw', 'borrow', 'modifyBorrow', 'liquidation']) {
      expect(names, `missing builder: ${want}`).toContain(want);
    }
  });

  it('swap.dexes lists routed DEXes (Minswap + Sundae present)', () => {
    const fx = loadFixture('liqwid', 'oq5-swap-dexes');
    const body = fx.response as { body: { data: { swap: { dexes: { items: { id: string }[] } } } } };
    const ids = body.body.data.swap.dexes.items.map((d) => d.id);
    expect(ids).toContain('Minswap');
    expect(ids.some((i) => i.startsWith('Sundae'))).toBe(true);
  });
});