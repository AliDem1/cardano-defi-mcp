/**
 * Fixture recorder — captures live API responses into test/fixtures/<adapter>/<name>.json
 * with provenance metadata (recordedAt, method, url, request). Also captures ERROR shapes
 * (equally valuable for adapter error-mapping tests) and runs the OQ-5 discovery probes
 * (Liqwid transactions builders + swap.dexes).
 *
 * Usage: npm run record-fixtures
 * Safety: read-only or non-creating calls only (no tx submission, no fund movement).
 * Dummy addresses are syntactically valid bech32 with zero key material.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { bech32 } from 'bech32';
import { MinswapMetricsAdapter } from '../src/adapters/minswap-metrics.js';
import { MinswapAggregatorAdapter } from '../src/adapters/minswap-aggregator.js';
import { LiqwidAdapter } from '../src/adapters/liqwid.js';
import { SurfAdapter } from '../src/adapters/surf.js';
import { IndigoAdapter } from '../src/adapters/indigo.js';
import { DefiLlamaAdapter } from '../src/adapters/defillama.js';
import { ChainAdapter } from '../src/adapters/chain.js';
import { PriceService } from '../src/adapters/prices.js';

const FIXTURES = join(process.cwd(), 'test', 'fixtures');
const CAP = 25; // max array items recorded per fixture

/** Deterministic dummy address: valid bech32, zero payment key — owns nothing. */
function dummyAddress(): string {
  const words = bech32.toWords(new Uint8Array(28));
  return bech32.encode('addr', words);
}

interface FixtureMeta {
  recordedAt?: string; // set by record()
  source: 'live';
  method: string;
  url: string;
  request?: unknown;
  note?: string;
}

function truncate(value: unknown): unknown {
  if (Array.isArray(value)) {
    const out = { __truncated: value.length > CAP, totalItems: value.length, items: value.slice(0, CAP) };
    return out;
  }
  return value;
}

async function record(adapter: string, name: string, meta: FixtureMeta, fn: () => Promise<unknown>): Promise<string> {
  const dir = join(FIXTURES, adapter);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${name}.json`);
  const doc: Record<string, unknown> = { ...meta, recordedAt: new Date().toISOString() };
  try {
    const result = await fn();
    doc.response = truncate(result);
    doc.status = 'ok';
  } catch (e) {
    const err = e as Error & { details?: unknown; code?: string };
    doc.status = 'error';
    doc.error = { code: err.code ?? 'UNKNOWN', message: err.message, details: truncate(err.details ?? null) };
  }
  writeFileSync(file, JSON.stringify(doc, (_k, v) => (typeof v === 'bigint' ? `${v}n` : v), 1));
  console.log(`${doc.status === 'ok' ? 'OK ' : 'ERR'} ${adapter}/${name}`);
  return file;
}

async function gql(url: string, query: string, variables?: Record<string, unknown>): Promise<unknown> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-App-Source': 'cardano-defi-mcp-fixture-recorder' },
    body: JSON.stringify({ query, variables }),
  });
  const text = await res.text();
  return { httpStatus: res.status, body: JSON.parse(text) };
}

async function main(): Promise<void> {
  const dummy = dummyAddress();
  console.log(`dummy address: ${dummy}\n`);

  // ---------------------------------------------------- Minswap metrics
  const mm = new MinswapMetricsAdapter({ cacheTtlMs: 0 });
  await record('minswap-metrics', 'assets', { source: 'live', method: 'GET', url: '/v1/assets', request: { limit: 5 } }, () =>
    mm.listAssets({ limit: 5, only_verified: true }),
  );
  await record('minswap-metrics', 'assets-metrics', { source: 'live', method: 'POST', url: '/v1/assets/metrics', request: { limit: 2 } }, () =>
    mm.assetsMetrics({ limit: 2 }),
  );
  // pick a real asset id for id-endpoints
  const assetsRes = (await mm.listAssets({ limit: 20, only_verified: true })) as { assets?: { currency_symbol?: string; token_name?: string; metadata?: { ticker?: string } }[] };
  const assetRow = (assetsRes.assets ?? []).find((a) => a.currency_symbol);
  const assetId = assetRow ? assetRow.currency_symbol + (assetRow.token_name ?? '') : '';
  console.log(`picked asset: ${assetRow?.metadata?.ticker ?? '?'} ${assetId.slice(0, 16)}…`);
  if (assetId) {
    await record('minswap-metrics', 'asset-metrics', { source: 'live', method: 'GET', url: `/v1/assets/${assetId}/metrics`, request: { assetId } }, () =>
      mm.assetMetrics(assetId, 'usd'),
    );
    await record('minswap-metrics', 'asset-candlestick', { source: 'live', method: 'GET', url: `/v1/assets/${assetId}/price/candlestick`, request: { assetId, interval: '1h', limit: 2 } }, () =>
      mm.assetCandlestick(assetId, { interval: '1h', limit: 2 }),
    );
    await record('minswap-metrics', 'asset-timeseries', { source: 'live', method: 'GET', url: `/v1/assets/${assetId}/price/timeseries`, request: { assetId, period: '1d' } }, () =>
      mm.assetTimeseries(assetId, '1d'),
    );
  }
  await record('minswap-metrics', 'pools-metrics', { source: 'live', method: 'POST', url: '/v1/pools/metrics', request: { limit: 5 } }, () =>
    mm.poolsMetrics({ limit: 5, sort_field: 'liquidity', sort_direction: 'desc' }),
  );
  const poolsRes = (await mm.poolsMetrics({ limit: 5, sort_field: 'liquidity', sort_direction: 'desc' })) as { pool_metrics?: { lp_asset?: { currency_symbol?: string; token_name?: string }; type?: string }[] };
  const poolRow = (poolsRes.pool_metrics ?? [])[0];
  const poolId = poolRow?.lp_asset ? poolRow.lp_asset.currency_symbol + (poolRow.lp_asset.token_name ?? '') : '';
  console.log(`picked pool: ${poolRow?.type ?? '?'} ${poolId.slice(0, 16)}…`);
  if (poolId) {
    await record('minswap-metrics', 'pool-metrics', { source: 'live', method: 'GET', url: `/v1/pools/${poolId}/metrics`, request: { poolId } }, () => mm.poolMetrics(poolId, 'usd'));
    for (const kind of ['price', 'volume', 'tvl', 'fees'] as const) {
      await record('minswap-metrics', `pool-${kind}-timeseries`, { source: 'live', method: 'GET', url: `/v1/pools/${poolId}/${kind}/timeseries`, request: { poolId, period: '1d' } }, () =>
        mm.poolSeries(poolId, kind, '1d'),
      );
    }
  }

  // ---------------------------------------------------- Minswap aggregator
  const agg = new MinswapAggregatorAdapter({ network: 'mainnet' });
  await record('minswap-aggregator', 'ada-price', { source: 'live', method: 'GET', url: '/ada-price?currency=usd' }, () => agg.adaPrice('usd'));
  const tokensRes = (await agg.tokens('MIN')) as { tokens?: { token_id?: string }[] };
  await record('minswap-aggregator', 'tokens-min', { source: 'live', method: 'POST', url: '/tokens', request: { query: 'MIN' } }, () => agg.tokens('MIN'));
  const minTokenId = tokensRes.tokens?.[0]?.token_id ?? '';
  if (minTokenId) {
    const quoteReq = { tokenIn: 'lovelace', tokenOut: minTokenId, amountBase: 1_500_000n, slippageBps: 50, allowMultiHops: false };
    const quote = await agg.quote(quoteReq);
    await record('minswap-aggregator', 'estimate-ada-min', { source: 'live', method: 'POST', url: '/estimate', request: quoteReq }, async () => quote);
    // build-tx happy attempt with dummy sender (owns no UTxOs) — expect graceful error; record shape
    await record('minswap-aggregator', 'build-tx-dummy-sender', {
      source: 'live', method: 'POST', url: '/build-tx', request: { sender: dummy, note: 'error-path probe: dummy sender owns no UTxOs; NOTHING is submitted' },
      note: 'expect graceful failure — recording error shape for adapter error-mapping',
    }, () => agg.buildTx({ sender: dummy, minAmountOut: quote.minAmountOutBase, estimateBody: (quote.raw as { body: never }).body }));
  }
  await record('minswap-aggregator', 'wallet-dummy', { source: 'live', method: 'GET', url: `/wallet?address=${dummy}`, request: { address: dummy } }, () => agg.wallet(dummy));
  await record('minswap-aggregator', 'pending-orders-dummy', { source: 'live', method: 'GET', url: `/pending-orders?address=${dummy}`, request: { address: dummy } }, () => agg.pendingOrders(dummy));

  // ---------------------------------------------------- Liqwid (mainnet + preview + OQ-5 discovery)
  const lw = new LiqwidAdapter({ network: 'mainnet' });
  await record('liqwid', 'meta', { source: 'live', method: 'POST', url: 'graphql', request: '{ meta { apiVersion network } }' }, () => lw.health());
  await record('liqwid', 'markets-page0', { source: 'live', method: 'POST', url: 'graphql', request: { page: 0, perPage: 5 } }, () => lw.markets(0, 5));
  await record('liqwid', 'rates-normalized', { source: 'live', method: 'POST', url: 'graphql', request: 'adapter.rates()' }, () => lw.rates());
  // OQ-5 discovery (RESOLVED 2026-12-19 via error-driven probing — type names below were revealed by bogus-field errors)
  const LW = 'https://v2.api.liqwid.finance/graphql';
  const txProbe = await gql(LW, '{ liqwid { transactions { bogusField } } }');
  await record('liqwid', 'oq5-transactions-type-probe', { source: 'live', method: 'POST', url: 'graphql', request: '{ liqwid { transactions { bogusField } } }', note: 'error reveals type LiqwidTransactions' }, async () => txProbe);
  for (const tn of ['LiqwidTransactions']) {
    await record('liqwid', `oq5-${tn}`, { source: 'live', method: 'POST', url: 'graphql', request: `__type(${tn}) fields`, note: 'builders: supply/withdraw/borrow/modifyBorrow/liquidation/mintPreviewTokens' }, async () =>
      gql(LW, `{ __type(name: "${tn}") { fields { name args { name } } } }`),
    );
  }
  for (const tn of ['SupplyTransactionInput', 'WithdrawTransactionInput', 'BorrowTransactionInput', 'ModifyBorrowTransactionInput', 'LiquidationTransactionInput']) {
    await record('liqwid', `oq5-${tn}`, { source: 'live', method: 'POST', url: 'graphql', request: `__type(${tn}) inputFields` }, async () =>
      gql(LW, `{ __type(name: "${tn}") { inputFields { name } } }`),
    );
  }
  // Liqwid's own swap aggregator: dex list + estimate probe
  await record('liqwid', 'oq5-swap-dexes', { source: 'live', method: 'POST', url: 'graphql', request: '{ swap { dexes { items { id name type logoUrl } } } }' }, async () =>
    gql(LW, '{ swap { dexes { items { id name type logoUrl } } } }'),
  );
  await record('liqwid', 'oq5-swap-estimate-probe', { source: 'live', method: 'POST', url: 'graphql', request: '{ swap { estimate { __typename } } }' }, async () =>
    gql(LW, '{ swap { estimate { __typename } } }'),
  );
  // preview env health
  const lwPreview = new LiqwidAdapter({ network: 'preview' });
  await record('liqwid-preview', 'health', { source: 'live', method: 'POST', url: 'https://v2.api.preview.liqwid.dev/graphql', request: 'meta' }, () => lwPreview.health());
  await record('liqwid-preview', 'markets-page0', { source: 'live', method: 'POST', url: 'https://v2.api.preview.liqwid.dev/graphql', request: { page: 0, perPage: 3 } }, () => lwPreview.markets(0, 3));

  // ---------------------------------------------------- Surf
  const surf = new SurfAdapter({ cacheTtlMs: 0 });
  await record('surf', 'pool-ids', { source: 'live', method: 'GET', url: '/api/getPoolIds' }, () => surf.getPoolIds());
  const poolIds = await surf.getPoolIds().catch(() => [] as string[]);
  await record('surf', 'all-pool-infos', { source: 'live', method: 'GET', url: '/api/getAllPoolInfos', note: 'rate fields: supplyApy/borrowApr (LOG K1)' }, () => surf.getAllPoolInfos());
  if (poolIds.length > 0) {
    await record('surf', 'orders-first-pool', { source: 'live', method: 'GET', url: `/api/getOrders?poolId=${poolIds[0]}`, request: { poolId: poolIds[0] } }, () => surf.getOrders(poolIds[0]!));
    // builder error shapes (nothing creatable with empty/dummy payloads — no fund movement possible)
    await record('surf', 'builder-empty-body-error', { source: 'live', method: 'POST', url: '/api/depositLiquidity', request: {}, note: 'LOG L3 quirk: 500 not 400 on invalid input' }, async () => {
      const res = await fetch('https://surflending.org/api/depositLiquidity', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      return { httpStatus: res.status, body: await res.json().catch(() => null) };
    });
    await record('surf', 'builder-dummy-address-error', { source: 'live', method: 'POST', url: '/api/depositLiquidity', request: { request: { poolId: poolIds[0], address: dummy } }, note: 'dummy address owns no UTxOs — expect validation/coin-selection error; nothing submitted' }, async () => {
      const res = await fetch('https://surflending.org/api/depositLiquidity', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ request: { poolId: poolIds[0], address: dummy } }),
      });
      return { httpStatus: res.status, body: await res.json().catch(() => null) };
    });
    // Payload discovery (validation-driven, 2026-12-19): depositLiquidity requires {poolId, address, amount(base units)};
    // borrow requires {poolId, address, amount, collateralAmount} + business rule "Borrowed value must be at least 20 ADA".
    // Dummy addresses are REJECTED by their address parser (AddressStructure.FromBech32) — real address needed for golden path.
    await record('surf', 'builder-discovery-deposit-with-amount', { source: 'live', method: 'POST', url: '/api/depositLiquidity', request: { request: { poolId: poolIds[0], address: dummy, amount: 1000000 } }, note: 'proves amount is required; dummy address rejected by parser' }, async () => {
      const res = await fetch('https://surflending.org/api/depositLiquidity', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ request: { poolId: poolIds[0], address: dummy, amount: 1000000 } }),
      });
      return { httpStatus: res.status, body: await res.json().catch(() => null) };
    });
    await record('surf', 'builder-discovery-borrow-min', { source: 'live', method: 'POST', url: '/api/borrow', request: { request: { poolId: poolIds[0], address: dummy, amount: 1000000, collateralAmount: 1000000 } }, note: 'business rule surfaced: min 20 ADA borrow; amount in base units' }, async () => {
      const res = await fetch('https://surflending.org/api/borrow', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ request: { poolId: poolIds[0], address: dummy, amount: 1000000, collateralAmount: 1000000 } }),
      });
      return { httpStatus: res.status, body: await res.json().catch(() => null) };
    });
  }

  // ---------------------------------------------------- Indigo
  const indigo = new IndigoAdapter({ cacheTtlMs: 0 });
  await record('indigo', 'assets', { source: 'live', method: 'GET', url: '/assets' }, () => indigo.assets());
  await record('indigo', 'asset-iusd', { source: 'live', method: 'GET', url: '/v3/assets/iUSD', note: 'interest.rate live field (LOG K2)' }, () => indigo.asset('iUSD'));
  await record('indigo', 'loans-v3', { source: 'live', method: 'GET', url: '/v3/loans' }, () => indigo.loans());
  await record('indigo', 'liquidations-v3', { source: 'live', method: 'GET', url: '/v3/liquidations' }, () => indigo.liquidations());
  await record('indigo', 'analytics-tvl-v3', { source: 'live', method: 'GET', url: '/v3/analytics/tvl' }, () => indigo.analyticsTvl());

  // ---------------------------------------------------- DefiLlama
  const dl = new DefiLlamaAdapter({ cacheTtlMs: 0 });
  await record('defillama', 'cardano-protocols', { source: 'live', method: 'GET', url: '/protocols', note: 'filtered client-side to Cardano rows' }, () => dl.cardanoProtocols());
  await record('defillama', 'tvl-minswap', { source: 'live', method: 'GET', url: '/tvl/minswap' }, () => dl.tvl('minswap'));

  // ---------------------------------------------------- Prices
  const prices = new PriceService('https://agg-api.minswap.org/aggregator', { cacheTtlMs: 0 });
  await record('prices', 'ada-reading', { source: 'live', method: 'GET', url: 'coingecko + minswap agg', request: 'PriceService.read("ADA")' }, () => prices.read('ADA'));

  // ---------------------------------------------------- Chain (Koios)
  const chain = new ChainAdapter({ network: 'mainnet' });
  await record('chain-koios', 'tip', { source: 'live', method: 'GET', url: '/api/v1/tip' }, () => chain.tip());
  await record('chain-koios', 'address-info-dummy', { source: 'live', method: 'POST', url: '/api/v1/address_info', request: { address: dummy } }, () => chain.addressInfo(dummy));
  await record('chain-koios', 'address-assets-dummy', { source: 'live', method: 'POST', url: '/api/v1/address_assets', request: { address: dummy } }, () => chain.addressAssets(dummy));
  await record('chain-koios', 'address-utxos-dummy', { source: 'live', method: 'POST', url: '/api/v1/address_utxos', request: { address: dummy } }, () => chain.addressUtxos(dummy));
  await record('chain-koios', 'balances-dummy', { source: 'live', method: 'POST', url: '/api/v1/address_assets + address_info', request: { address: dummy } }, () => chain.balances(dummy));

  // ---------------------------------------------------- CoinGecko direct
  await record('prices', 'coingecko-ada', { source: 'live', method: 'GET', url: '/api/v3/simple/price?ids=cardano&vs_currencies=usd' }, async () => {
    const res = await fetch('https://api.coingecko.com/api/v3/simple/price?ids=cardano&vs_currencies=usd');
    return { httpStatus: res.status, body: await res.json().catch(() => null) };
  });

  console.log('\nfixture recording complete →', FIXTURES);
}

main().catch((e) => {
  console.error('recorder failed:', e);
  process.exit(1);
});