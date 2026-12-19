import { afterEach, describe, expect, it, vi } from 'vitest';
import { SurfAdapter } from '../../src/adapters/surf.js';
import { TypedError } from '../../src/util/errors.js';
import { dummyAddress, installFetchMock, loadFixture, responseBody, untruncate } from '../helpers.js';

afterEach(() => vi.unstubAllGlobals());

describe('builders — validation BEFORE any network call', () => {
  it('requires poolId', async () => {
    const calls = installFetchMock(() => ({ body: {} }));
    await expect(new SurfAdapter().depositLiquidity({})).rejects.toMatchObject({ code: 'VALIDATION' });
    expect(calls.length).toBe(0);
  });

  it('requires address', async () => {
    installFetchMock(() => ({ body: {} }));
    await expect(new SurfAdapter().depositLiquidity({ poolId: 'p:0' })).rejects.toMatchObject({ code: 'VALIDATION' });
  });

  it('posts the {request:{…}} wrapper (discovered payload shape) and returns BuiltTx', async () => {
    const calls = installFetchMock(() => ({ body: { cbor: '84a4surfb' } }));
    const req = { poolId: 'p:0', address: dummyAddress(), amount: 1_000_000 };
    const built = await new SurfAdapter().depositLiquidity(req);
    expect(built.cbor).toBe('84a4surfb');
    expect(built.adapterId).toBe('surf');
    expect(built.explain).toContain('deposit liquidity');
    expect(built.explain).toContain('unsigned');
    expect(calls[0].url).toContain('/depositLiquidity');
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({ request: req });
  });

  it('500 with {error} → UPSTREAM_ERROR after ONE call (retry5xx:false — Surf quirk, LOG L3)', async () => {
    const calls = installFetchMock(() => ({ status: 500, body: { error: 'Cannot read properties of undefined' } }));
    await expect(
      new SurfAdapter().depositLiquidity({ poolId: 'p:0', address: dummyAddress() }),
    ).rejects.toMatchObject({ code: 'UPSTREAM_ERROR' });
    expect(calls.length).toBe(1);
  });

  it('400 business-rule error surfaces with body (min-borrow discovery fixture)', async () => {
    const fx = loadFixture('surf', 'builder-discovery-borrow-min');
    const errBody = responseBody(fx);
    expect(fx.note).toMatch(/min/i); // recorded discovery: minimum borrow rule
    installFetchMock(() => ({ status: 400, body: errBody }));
    try {
      await new SurfAdapter().borrow({ poolId: 'p:0', address: dummyAddress(), amount: 1 });
      expect.unreachable('should throw');
    } catch (e) {
      expect(e).toBeInstanceOf(TypedError);
      const te = e as TypedError;
      expect(te.code).toBe('UPSTREAM_ERROR');
      expect((te.details as { status: number }).status).toBe(400);
      expect(String((te.details as { body: string }).body).length).toBeGreaterThan(0);
    }
  });

  it('all eight documented builders route to their endpoints', async () => {
    const calls = installFetchMock(() => ({ body: { cbor: '84a4' } }));
    const a = new SurfAdapter();
    const req = { poolId: 'p:0', address: dummyAddress(), amount: 1 };
    await a.depositLiquidity(req);
    await a.withdrawLiquidity(req);
    await a.borrow(req);
    await a.repay(req);
    await a.addCollateral(req);
    await a.cancelOrder(req);
    await a.repayWithCollateral(req);
    await a.oneClickBorrowLeverage(req);
    const paths = calls.map((c) => c.url.split('/api/')[1]);
    expect(paths).toEqual([
      'depositLiquidity', 'withdrawLiquidity', 'borrow', 'repay',
      'addCollateral', 'cancelOrder', 'repayWithCollateral', 'oneClickBorrowLeverage',
    ]);
    expect(calls[7].url).toContain('oneClickBorrowLeverage');
  });
});

describe('reads', () => {
  it('getPoolIds unwraps {poolIds:[…]}', async () => {
    installFetchMock(() => ({ body: { poolIds: ['a:0', 'b:1'] } }));
    expect(await new SurfAdapter().getPoolIds()).toEqual(['a:0', 'b:1']);
  });

  it('fixture pool-ids has real live pool count (V2 evidence)', () => {
    const ids = untruncate<string>(loadFixture('surf', 'pool-ids').response);
    expect(ids.length).toBeGreaterThan(10);
    expect(ids[0]).toMatch(/^[0-9a-f]{64}:\d+$/);
  });

  it('getAllPoolInfos tolerates non-array, non-poolInfos responses', async () => {
    installFetchMock(() => ({ body: { nope: true } }));
    expect(await new SurfAdapter().getAllPoolInfos()).toEqual([]);
  });

  it('getAllPoolInfos unwraps the LIVE map shape {poolInfos:{poolId:…}} (bug found by fixture re-record, LOG M)', async () => {
    installFetchMock(() => ({
      body: {
        poolInfos: {
          'p:0': { asset: { ticker: 'ADA' }, supplyApy: 0.05, borrowApr: 0.28 },
          'p:1': { asset: { ticker: 'MIN' }, supplyApy: 1.2 },
        },
        unavailablePools: [],
        stalePools: [],
        complete: true,
        generatedAt: 1797702722118,
      },
    }));
    const pools = await new SurfAdapter().getAllPoolInfos();
    expect(pools).toHaveLength(2);
    expect(pools[0]).toMatchObject({ poolId: 'p:0', supplyApy: 0.05 });
    expect(pools[1].poolId).toBe('p:1');
  });
});

describe('rates() — supplyApy/borrowApr normalization (LOG K1 fields; units flagged OQ-6)', () => {
  it('normalizes both directions with provenance + units honesty note', async () => {
    installFetchMock(() => ({
      body: {
        poolInfos: {
          'p:0': { asset: { ticker: 'ADA' }, supplyApy: 5.2, borrowApr: 7.1, historicalApy: 4.4, supplyApyAdjustment: 0 },
        },
        complete: true,
      },
    }));
    const quotes = await new SurfAdapter().rates();
    expect(quotes).toHaveLength(2);
    const supply = quotes.find((q) => q.type === 'supply');
    const borrow = quotes.find((q) => q.type === 'borrow');
    expect(supply?.value).toBeCloseTo(0.052, 10);
    expect(borrow?.value).toBeCloseTo(0.071, 10);
    expect(supply?.convention).toBe('apr');
    expect(supply?.source).toBe('protocol-api');
    expect(supply?.assetSymbol).toBe('ADA'); // symbol resolved from asset.ticker (live shape)
    expect(supply?.meta).toMatchObject({ field: 'supplyApy', historicalApy: 4.4 });
    expect(String(supply?.meta?.units)).toContain('OQ-6'); // units honesty
    expect(borrow?.meta).toMatchObject({ field: 'borrowApr' });
  });

  it('fixture all-pool-infos carries live pool data with rate fields (re-recorded post-fix)', () => {
    const fx = loadFixture('surf', 'all-pool-infos');
    const items = untruncate<Record<string, unknown>>(fx.response);
    expect(items.length).toBeGreaterThan(10);
    const withApy = items.filter((p) => typeof p.supplyApy === 'number');
    expect(withApy.length).toBeGreaterThan(5);
    expect(withApy[0]).toHaveProperty('poolId');
    expect(withApy[0]).toHaveProperty('asset');
  });
});

describe('positions() — PoolPosition → Position mapping', () => {
  const policy = 'b'.repeat(56);

  it('maps supply and borrow kinds with amounts + apy', async () => {
    installFetchMock(() => ({
      body: [
        { principalAsset: { policyId: policy, assetName: '414441' }, principal: 1_000_000, interestRate: 5.2, poolId: 'p:0', collateral: 2_000_000, ltv: 0.5, borrowId: null, outRef: 'x#0' },
        { principalAsset: { policyId: policy, assetName: '' }, principal: 500_000, interestRate: 0, poolId: 'p:1', collateral: 0, ltv: 0, borrowId: { id: 'b1' }, outRef: 'y#0' },
      ],
    }));
    const pos = await new SurfAdapter().positions(dummyAddress());
    expect(pos).toHaveLength(2);
    expect(pos[0]).toMatchObject({ protocol: 'surf', kind: 'lending-supply', amountBase: '1000000' });
    expect(pos[0].apy).toBeCloseTo(0.052, 10); // 5.2% → 0.052 (float-safe)
    expect(pos[0].asset).toBe(policy + '414441');
    expect(pos[0].source).toBe('protocol-api');
    expect(pos[1].kind).toBe('lending-borrow');
    expect(pos[1].asset).toBe(policy);
  });
});