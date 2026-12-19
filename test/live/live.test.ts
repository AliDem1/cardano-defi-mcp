/**
 * LIVE adapter smoke — opt-in (hits real public APIs, politely, read-only).
 * Run:  RUN_LIVE_TESTS=1 npm test
 * One call per adapter; no keys; no writes; nothing submitted.
 */
import { describe, expect, it } from 'vitest';
import { ChainAdapter } from '../../src/adapters/chain.js';
import { DefiLlamaAdapter } from '../../src/adapters/defillama.js';
import { IndigoAdapter } from '../../src/adapters/indigo.js';
import { LiqwidAdapter } from '../../src/adapters/liqwid.js';
import { MinswapAggregatorAdapter } from '../../src/adapters/minswap-aggregator.js';
import { MinswapMetricsAdapter } from '../../src/adapters/minswap-metrics.js';
import { PriceService } from '../../src/adapters/prices.js';
import { SurfAdapter } from '../../src/adapters/surf.js';

const LIVE = process.env.RUN_LIVE_TESTS === '1';

describe.skipIf(!LIVE)('live adapter smoke (read-only, one call each)', () => {
  it('minswap aggregator: ada price > 0', async () => {
    const p = await new MinswapAggregatorAdapter().adaPrice();
    expect(p.price).toBeGreaterThan(0);
  }, 30_000);

  it('minswap metrics: health ok', async () => {
    expect((await new MinswapMetricsAdapter().health()).ok).toBe(true);
  }, 30_000);

  it('liqwid mainnet: meta health ok', async () => {
    const h = await new LiqwidAdapter().health();
    expect(h.ok).toBe(true);
    expect(h.version).toBeTruthy();
  }, 30_000);

  it('liqwid preview: health ok (testnet env alive)', async () => {
    const h = await new LiqwidAdapter({ network: 'preview' }).health();
    expect(h.ok).toBe(true);
  }, 30_000);

  it('surf: pool ids present', async () => {
    const ids = await new SurfAdapter().getPoolIds();
    expect(ids.length).toBeGreaterThan(0);
  }, 30_000);

  it('indigo: health ok', async () => {
    expect((await new IndigoAdapter().health()).ok).toBe(true);
  }, 30_000);

  it('defillama: >20 cardano protocols', async () => {
    const rows = await new DefiLlamaAdapter().cardanoProtocols();
    expect(rows.length).toBeGreaterThan(20);
  }, 60_000);

  it('koios: chain tip epoch > 600', async () => {
    const t = await new ChainAdapter().tip();
    expect(Number(t.epoch_no)).toBeGreaterThan(600);
  }, 30_000);

  it('prices: ADA reading has a selection', async () => {
    const r = await new PriceService('https://agg-api.minswap.org/aggregator').read('ADA');
    expect(r.selected).not.toBeNull();
    expect(r.selected!).toBeGreaterThan(0);
  }, 30_000);
});