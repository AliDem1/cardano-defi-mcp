import { afterEach, describe, expect, it, vi } from 'vitest';
import { AGG_PROTOCOLS, MinswapAggregatorAdapter } from '../../src/adapters/minswap-aggregator.js';
import { TypedError } from '../../src/util/errors.js';
import { dummyAddress, installFetchMock, loadFixture, TOKEN_UNIT } from '../helpers.js';

afterEach(() => vi.unstubAllGlobals());

const REQ = { tokenIn: 'lovelace', tokenOut: TOKEN_UNIT, amountBase: 1_500_000n, slippageBps: 50 };

describe('estimateBody — pure (API field conventions)', () => {
  it('matches the documented /estimate body (base units, slippage %, atomic-only D15)', () => {
    const body = new MinswapAggregatorAdapter().estimateBody(REQ);
    expect(body).toEqual({
      amount: '1500000',
      token_in: 'lovelace',
      token_out: TOKEN_UNIT,
      slippage: 0.5,
      allow_multi_hops: false,
      allow_non_atomic_multi_hops: false,
      amount_in_decimal: false,
    });
  });

  it('passes protocol filters and partner attribution through', () => {
    const body = new MinswapAggregatorAdapter().estimateBody(REQ, {
      excludeProtocols: ['Splash'],
      includeProtocols: ['DanogoCLMMV1'],
      partner: 'p1',
    });
    expect(body.exclude_protocols).toEqual(['Splash']);
    expect(body.include_protocols).toEqual(['DanogoCLMMV1']);
    expect(body.partner).toBe('p1');
  });
});

describe('quote()', () => {
  const LIVE_SHAPE = {
    token_in: 'lovelace',
    token_out: TOKEN_UNIT,
    amount_in: '1500000',
    amount_out: '81416813',
    min_amount_out: '81011754',
    total_lp_fee: '4500',
    total_dex_fee: '1900000',
    aggregator_fee: '850000',
    deposits: '2000000',
    avg_price_impact: 0.33,
    paths: [[{ protocol: 'VyFinance', pool_id: 'poolx', pool_out_ref: 'outref#0', amount_in: '1500000', amount_out: '81416813' }]],
  };

  it('normalizes a live-shaped estimate response (values from LOG B2 live test)', async () => {
    const calls = installFetchMock((url) => {
      expect(url).toContain('/estimate');
      return { body: LIVE_SHAPE };
    });
    const q = await new MinswapAggregatorAdapter().quote(REQ);
    expect(q.adapterId).toBe('minswap-aggregator');
    expect(q.amountOutBase).toBe('81416813');
    expect(q.minAmountOutBase).toBe('81011754');
    expect(q.fees).toEqual({ lp: '4500', dex: '1900000', aggregator: '850000', deposits: '2000000' });
    expect(q.feeUnitsVerified).toBe(false); // OQ-1: do not trust fee units yet
    expect(q.priceImpactPct).toBe(0.33);
    expect(q.routes[0][0]).toMatchObject({ protocol: 'VyFinance', poolId: 'poolx', poolOutRef: 'outref#0' });
    // raw.body must equal the estimate body EXACTLY (build-tx contract)
    const raw = q.raw as { body: Record<string, unknown> };
    expect(raw.body).toEqual(new MinswapAggregatorAdapter().estimateBody(REQ));
    expect(calls.length).toBe(1);
  });

  it('throws UPSTREAM_ERROR when amount_out is missing', async () => {
    installFetchMock(() => ({ body: { amount_in: '1' } }));
    await expect(new MinswapAggregatorAdapter().quote(REQ)).rejects.toMatchObject({ code: 'UPSTREAM_ERROR' });
  });
});

describe('buildTx()', () => {
  it('posts {sender, min_amount_out, estimate} and returns an unsigned BuiltTx', async () => {
    const calls = installFetchMock(() => ({ body: { cbor: '84a400d9' } }));
    const a = new MinswapAggregatorAdapter();
    const estimateBody = a.estimateBody(REQ);
    const built = await a.buildTx({ sender: dummyAddress(), minAmountOut: '81011754', estimateBody });
    expect(built.cbor).toBe('84a400d9');
    expect(built.adapterId).toBe('minswap-aggregator');
    expect(built.explain).toContain('Swap 1500000 lovelace (ADA)');
    expect(built.explain).toContain('unsigned');
    expect(built.structured).toMatchObject({ minAmountOut: '81011754', slippagePct: 0.5 });
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({
      sender: expect.any(String),
      min_amount_out: '81011754',
      estimate: estimateBody,
    });
  });

  it('maps the recorded dummy-sender 400 (fixture: build-tx-dummy-sender, LOG/S1 V5 evidence)', async () => {
    const fx = loadFixture('minswap-aggregator', 'build-tx-dummy-sender');
    expect(fx.status).toBe('error');
    expect(fx.error?.code).toBe('UPSTREAM_ERROR');
    const recordedBody = String(fx.error?.details?.body ?? '{"error":"InvalidClientInput"}');
    installFetchMock(() => ({ status: 400, text: recordedBody }));
    const a = new MinswapAggregatorAdapter();
    try {
      await a.buildTx({ sender: dummyAddress(), minAmountOut: '1', estimateBody: a.estimateBody(REQ) });
      expect.unreachable('should throw');
    } catch (e) {
      expect(e).toBeInstanceOf(TypedError);
      const te = e as TypedError;
      expect(te.code).toBe('UPSTREAM_ERROR');
      expect((te.details as { status: number }).status).toBe(400);
    }
  });

  it('no cbor in response → UPSTREAM_ERROR', async () => {
    installFetchMock(() => ({ body: {} }));
    const a = new MinswapAggregatorAdapter();
    await expect(
      a.buildTx({ sender: 'x', minAmountOut: '1', estimateBody: a.estimateBody(REQ) }),
    ).rejects.toMatchObject({ code: 'UPSTREAM_ERROR' });
  });
});

describe('submitSigned()', () => {
  it('requires witnessSet — VALIDATION before any network call', async () => {
    const calls = installFetchMock(() => ({ body: {} }));
    await expect(new MinswapAggregatorAdapter().submitSigned({ cbor: '84a4' })).rejects.toMatchObject({
      code: 'VALIDATION',
    });
    expect(calls.length).toBe(0);
  });

  it('posts cbor + witness_set and extracts the tx hash', async () => {
    const calls = installFetchMock(() => ({ body: { txHash: 'abc123' } }));
    const r = await new MinswapAggregatorAdapter().submitSigned({ cbor: '84a4', witnessSet: 'w0' });
    expect(r).toEqual({ txHash: 'abc123' });
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({ cbor: '84a4', witness_set: 'w0' });
    expect(calls[0].url).toContain('/finalize-and-submit-tx');
  });
});

describe('reads & etiquette', () => {
  it('pendingOrders uses the owner_address param (saved OpenAPI detail)', async () => {
    const calls = installFetchMock(() => ({ body: {} }));
    await new MinswapAggregatorAdapter().pendingOrders(dummyAddress());
    expect(calls[0].url).toContain('owner_address=');
  });

  it('adaPrice normalizes the live response shape (LOG B3)', async () => {
    installFetchMock(() => ({ body: { currency: 'usd', value: { price: 0.133, change_24h: 4.87 } } }));
    const p = await new MinswapAggregatorAdapter().adaPrice();
    expect(p.price).toBe(0.133);
    expect(p.change24h).toBe(4.87);
    expect(p.asOf).toBeTruthy();
  });

  it('tokens posts query + only_verified', async () => {
    const calls = installFetchMock(() => ({ body: { tokens: [] } }));
    await new MinswapAggregatorAdapter().tokens('MIN');
    expect(String(calls[0].url)).toContain('/tokens');
    expect(JSON.parse(String(calls[0].init?.body))).toMatchObject({ query: 'MIN', only_verified: true });
  });

  it('cancelTx builds from {sender, orders}', async () => {
    installFetchMock(() => ({ body: { cbor: '84a4cancel' } }));
    const b = await new MinswapAggregatorAdapter().cancelTx({ sender: 'addr1x', orders: [{ id: 1 }] });
    expect(b.cbor).toBe('84a4cancel');
    expect(b.explain).toContain('Cancel 1 pending order');
  });

  it('preprod is unsupported → health degrades with UNSUPPORTED_NETWORK detail (OQ-2)', async () => {
    installFetchMock(() => ({ body: {} }));
    const h = await new MinswapAggregatorAdapter({ network: 'preprod' }).health();
    expect(h.ok).toBe(false);
    expect(h.detail).toContain('preprod');
  });
});

describe('AGG_PROTOCOLS (spec enum, verified 2026-12-19)', () => {
  it('lists the 19 routable protocols', () => {
    expect(AGG_PROTOCOLS).toHaveLength(19);
    for (const p of ['MinswapV2', 'DanogoCLMMV1', 'WingRidersV2', 'SundaeSwapV4', 'OpenDjedV1', 'ChakraBondingCurve', 'MuesliSwap', 'Splash']) {
      expect(AGG_PROTOCOLS, `missing ${p}`).toContain(p);
    }
  });
});