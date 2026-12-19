/**
 * TriggerEngine unit tests — the tick loop, multi-source guards, wick guard,
 * fire paths (swap + lend_supply), error containment, expiry, policy gates.
 * Real TriggerStore/BuildStore/PolicyEngine/AuditLogger/Notifier on tmpdirs;
 * adapters are fakes (no network, deterministic).
 */
import { afterEach, describe, expect, it } from 'vitest';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadConfig, type ResolvedConfig } from '../../src/util/config.js';
import { TriggerEngine } from '../../src/triggers/engine.js';
import { TriggerStore, type TriggerAction } from '../../src/triggers/store.js';
import { BuildStore } from '../../src/signing/handoff.js';
import { AuditLogger } from '../../src/audit/logger.js';
import { Notifier } from '../../src/triggers/notifier.js';
import { PolicyEngine } from '../../src/policy/engine.js';
import { TypedError } from '../../src/util/errors.js';
import type { ChainAdapter } from '../../src/adapters/chain.js';
import type { LiqwidAdapter } from '../../src/adapters/liqwid.js';
import type { MinswapAggregatorAdapter } from '../../src/adapters/minswap-aggregator.js';
import type { PriceReading, PriceService } from '../../src/adapters/prices.js';
import { cleanupTmpDirs, tmpDir } from '../helpers.js';

afterEach(cleanupTmpDirs);

const TOKEN_OUT = '29d222ce763455e3d7a09a665ce554f00ac89d2e99a1a83d267170c64d494e';
const SENDER = 'addr1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqfx49jf';

function reading(price: number | null, sourceCount = 1): PriceReading {
  const now = new Date().toISOString();
  return {
    symbol: 'ADA',
    sources: Array.from({ length: sourceCount }, (_, i) => ({ source: `src${i}`, price: price ?? 0, asOf: now, stale: false })),
    selected: price,
    agreement: price !== null,
    stale: false,
    asOf: now,
  };
}

interface EngineOpts {
  price?: number | null;
  priceThrows?: boolean;
  sourceCount?: number;
  utxos?: string[];
  buildFails?: boolean;
  supplyFails?: boolean;
  cfgOver?: Record<string, unknown>;
}

function setup(opts: EngineOpts = {}) {
  const dir = tmpDir('cdmcp-engine-');
  writeFileSync(
    join(dir, 'config.json'),
    JSON.stringify({
      network: 'mainnet',
      mode: 'gated-writes',
      policy: {
        writeRules: { maxAmountPerTx: { lovelace: '100' } },
        triggerRules: { minPriceSources: 1, consecutiveSamplesRequired: 2, freshnessSeconds: 120, maxSourceDisagreementPct: 2, maxConcurrent: 5 },
        ...(typeof opts.cfgOver === 'object' && opts.cfgOver !== null ? opts.cfgOver : {}),
      },
    }),
  );
  const cfg: ResolvedConfig = loadConfig({ dir }).config;
  const store = new TriggerStore(dir);
  const buildStore = new BuildStore(dir);
  const audit = new AuditLogger(dir);
  const notifier = new Notifier(undefined, audit);
  const policy = new PolicyEngine(cfg, dir, audit);

  const prices = {
    read: async (): Promise<PriceReading> => {
      if (opts.priceThrows) throw new TypedError('NETWORK_DOW', 'price sources down');
      return reading(opts.price ?? null, opts.sourceCount ?? 1);
    },
  } as unknown as PriceService;

  const chain = {
    assertAddress: (a: string): string => {
      if (!a.startsWith('addr1')) throw new TypedError('VALIDATION', `Invalid address for network mainnet: ${a}`);
      return a;
    },
    utxoRefs: async (): Promise<{ refs: string[]; raw: unknown[] }> => ({ refs: opts.utxos ?? [], raw: [] }),
  } as unknown as ChainAdapter;

  const liqwid = {
    allMarkets: async (): Promise<unknown[]> => [
      { id: 'Ada', displayName: 'ADA', supplyAPY: 0.5, borrowAPY: 0.7, asset: { decimals: 6, currencySymbol: '' } },
    ],
    buildSupplyTx: async (): Promise<{ cbor: string }> => {
      if (opts.supplyFails) throw new TypedError('UPSTREAM_ERROR', 'liqwid builder rejected');
      return { cbor: '84a4liqwid' };
    },
  } as unknown as LiqwidAdapter;

  const agg = {
    quote: async (): Promise<Record<string, unknown>> => ({
      adapterId: 'minswap-aggregator', tokenIn: 'lovelace', tokenOut: TOKEN_OUT,
      amountInBase: '10000000', amountOutBase: '500000000', minAmountOutBase: '490000000',
      fees: {}, feeUnitsVerified: false, priceImpactPct: 0.1, routes: [], asOf: new Date().toISOString(),
      raw: { body: { amount: '10', token_in: 'lovelace', token_out: TOKEN_OUT, slippage: 1 } },
    }),
    buildTx: async (): Promise<Record<string, unknown>> => {
      if (opts.buildFails) throw new TypedError('UPSTREAM_ERROR', 'minswap-aggregator: HTTP 400 on POST build-tx');
      return { id: 'b1', adapterId: 'minswap-aggregator', cbor: '84a4swap', explain: 'swap 10 ADA', structured: {}, createdAt: new Date().toISOString() };
    },
  } as unknown as MinswapAggregatorAdapter;

  const engine = new TriggerEngine({ cfg, store, prices, chain, liqwid, agg, policy, audit, notifier, buildStore });
  return { dir, cfg, store, buildStore, audit, engine };
}

function jobInput(over: Record<string, unknown> = {}) {
  return {
    kind: 'price' as const,
    symbol: 'ADA',
    direction: 'above' as const,
    threshold: '0.1', // price 0.5 crosses 'above 0.1'
    action: { type: 'swap' as const, tokenOut: TOKEN_OUT, amount: '10' } as TriggerAction,
    sender: SENDER,
    createdBy: 'test',
    ...over,
  };
}

describe('TriggerEngine.tick — guards & wick guard', () => {
  it('no armed jobs → nothing checked, nothing fired', async () => {
    const { engine } = setup({ price: 0.5 });
    const r = await engine.tick();
    expect(r).toMatchObject({ checked: 0, fired: [] });
    expect(r.errors).toEqual([]);
  });

  it('wick guard: single crossing records a sample but does NOT fire; second consecutive crossing fires', async () => {
    const { engine, store } = setup({ price: 0.5 });
    const job = store.createJob(jobInput());
    const t1 = await engine.tick();
    expect(t1.fired).toEqual([]);
    const afterT1 = store.getJob(job.id);
    expect(afterT1?.status).toBe('armed');
    expect(afterT1?.samples).toHaveLength(1);
    expect(afterT1?.samples[0]).toMatchObject({ crosses: true });

    const t2 = await engine.tick();
    expect(t2.fired).toEqual([job.id]);
    const afterT2 = store.getJob(job.id);
    expect(afterT2?.status).toBe('fired');
    expect(afterT2?.firedAt).toBeTruthy();
    const pending = store.listPendingActions('awaiting_approval');
    expect(pending).toHaveLength(1);
    expect(pending[0]).toMatchObject({ adapterId: 'minswap-aggregator', cbor: '84a4swap', triggerId: job.id });
  });

  it('sources disagreeing (selected null) → guard blocks, sample recorded with note', async () => {
    const { engine, store } = setup({ price: null });
    const job = store.createJob(jobInput());
    const r = await engine.tick();
    expect(r.fired).toEqual([]);
    const j = store.getJob(job.id);
    expect(j?.status).toBe('armed');
    expect(j?.samples).toHaveLength(1);
    expect(j?.samples[0]).toMatchObject({ crosses: false });
    expect(String(j?.samples[0]?.note)).toContain('disagree');
  });

  it('minPriceSources=2 blocks single-source readings (fail-closed)', async () => {
    const { engine, store } = setup({ price: 0.5, sourceCount: 1, cfgOver: { triggerRules: { minPriceSources: 2, consecutiveSamplesRequired: 1 } } });
    const job = store.createJob(jobInput());
    await engine.tick();
    const j = store.getJob(job.id);
    expect(j?.status).toBe('armed');
    expect(String(j?.samples[0]?.note)).toContain('price source');
  });

  it('price sources down → error recorded, job stays armed, no crash', async () => {
    const { engine, store } = setup({ priceThrows: true });
    const job = store.createJob(jobInput());
    const r = await engine.tick();
    expect(r.errors.join(' ')).toContain('price ADA');
    const j = store.getJob(job.id);
    expect(j?.status).toBe('armed');
    expect(j?.samples).toHaveLength(1);
    expect(j?.samples[0]).toMatchObject({ crosses: false });
  });

  it('direction below fires when price < threshold', async () => {
    const { engine, store } = setup({ price: 0.5 });
    const job = store.createJob(jobInput({ direction: 'below', threshold: '0.7' }));
    await engine.tick();
    const r2 = await engine.tick();
    expect(r2.fired).toEqual([job.id]);
    expect(store.getJob(job.id)?.status).toBe('fired');
  });

  it('expired job flips to expired on tick (expireStale)', async () => {
    const { engine, store } = setup({ price: 0.5 });
    const job = store.createJob(jobInput({ expiresAt: new Date(Date.now() - 60_000).toISOString() }));
    const r = await engine.tick();
    expect(r.checked).toBe(0);
    expect(store.getJob(job.id)?.status).toBe('expired');
  });
});

describe('TriggerEngine.fire — error containment & gates', () => {
  it('build failure → job status error with typed message; no pending action; audit trigger_error', async () => {
    const { engine, store, audit } = setup({ price: 0.5, buildFails: true });
    const job = store.createJob(jobInput());
    await engine.tick();
    const r2 = await engine.tick();
    expect(r2.errors.join(' ')).toMatch(/400|HTTP/);
    const j = store.getJob(job.id);
    expect(j?.status).toBe('error');
    expect(String(j?.lastError)).toMatch(/400|HTTP/);
    expect(store.listPendingActions()).toHaveLength(0);
    expect(audit.recent(50).map((e) => String(e.event))).toContain('trigger_error');
  });

  it('invalid sender at fire time → fail-closed error status', async () => {
    const { engine, store } = setup({ price: 0.5 });
    const job = store.createJob(jobInput({ sender: 'garbage' }));
    await engine.tick();
    await engine.tick();
    const j = store.getJob(job.id);
    expect(j?.status).toBe('error');
    expect(String(j?.lastError)).toMatch(/address|VALIDATION|Invalid/i);
    expect(store.listPendingActions()).toHaveLength(0);
  });

  it('policy cap denial at fire → error status naming the cap', async () => {
    const { engine, store } = setup({ price: 0.5, cfgOver: { writeRules: { maxAmountPerTx: { lovelace: '1' } } } });
    const job = store.createJob(jobInput()); // amount '10' > 1 ADA cap
    await engine.tick();
    await engine.tick();
    const j = store.getJob(job.id);
    expect(j?.status).toBe('error');
    expect(String(j?.lastError)).toMatch(/cap|exceeds/i);
  });
});

describe('TriggerEngine.fire — lend_supply path', () => {
  it('builds via liqwid with utxos and queues a pending action', async () => {
    const { engine, store, buildStore } = setup({ price: 0.5, utxos: ['txhash#0'] });
    const job = store.createJob(jobInput({ action: { type: 'lend_supply', marketId: 'Ada', amount: '10' } as TriggerAction }));
    await engine.tick();
    await engine.tick();
    const j = store.getJob(job.id);
    expect(j?.status).toBe('fired');
    const pending = store.listPendingActions('awaiting_approval');
    expect(pending).toHaveLength(1);
    expect(pending[0]).toMatchObject({ adapterId: 'liqwid', cbor: '84a4liqwid' });
    expect(buildStore.list().some((b) => b.cbor === '84a4liqwid')).toBe(true);
  });

  it('no utxos at sender → error status (cannot supply)', async () => {
    const { engine, store } = setup({ price: 0.5, utxos: [] });
    const job = store.createJob(jobInput({ action: { type: 'lend_supply', marketId: 'Ada', amount: '10' } as TriggerAction }));
    await engine.tick();
    await engine.tick();
    const j = store.getJob(job.id);
    expect(j?.status).toBe('error');
    expect(String(j?.lastError)).toMatch(/UTxO/i);
  });

  it('liqwid builder failure → error status, contained', async () => {
    const { engine, store } = setup({ price: 0.5, utxos: ['tx#0'], supplyFails: true });
    const job = store.createJob(jobInput({ action: { type: 'lend_supply', marketId: 'Ada', amount: '10' } as TriggerAction }));
    await engine.tick();
    await engine.tick();
    expect(store.getJob(job.id)?.status).toBe('error');
    expect(store.listPendingActions()).toHaveLength(0);
  });
});