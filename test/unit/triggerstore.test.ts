import { afterEach, describe, expect, it } from 'vitest';
import { TriggerStore } from '../../src/triggers/store.js';
import { cleanupTmpDirs, dummyAddress, tmpDir, TOKEN_UNIT } from '../helpers.js';

afterEach(cleanupTmpDirs);

const jobInput = {
  kind: 'price' as const,
  symbol: 'ADA',
  direction: 'above' as const,
  threshold: '0.5',
  action: { type: 'swap' as const, tokenOut: TOKEN_UNIT, amount: '10' },
  sender: dummyAddress(),
  createdBy: 'test',
};

const future = (): string => new Date(Date.now() + 900_000).toISOString();
const past = (): string => new Date(Date.now() - 60_000).toISOString();

describe('TriggerStore — jobs', () => {
  it('creates armed jobs with id/createdAt/samples', () => {
    const store = new TriggerStore(tmpDir('cdmcp-trig-'));
    const job = store.createJob(jobInput);
    expect(job.id).toBeTruthy();
    expect(job.status).toBe('armed');
    expect(job.samples).toEqual([]);
    expect(job.createdAt).toBeTruthy();
    expect(store.listJobs('armed')).toHaveLength(1);
    expect(store.getJob(job.id)?.threshold).toBe('0.5');
  });

  it('updates status and filters lists', () => {
    const store = new TriggerStore(tmpDir('cdmcp-trig-'));
    const job = store.createJob(jobInput);
    store.updateJob(job.id, { status: 'cancelled' });
    expect(store.getJob(job.id)?.status).toBe('cancelled');
    expect(store.listJobs('armed')).toHaveLength(0);
    expect(store.listJobs()).toHaveLength(1);
  });

  it('expires stale armed jobs', () => {
    const store = new TriggerStore(tmpDir('cdmcp-trig-'));
    const job = store.createJob({ ...jobInput, expiresAt: past() });
    const res = store.expireStale(new Date());
    expect(res.jobs).toBeGreaterThanOrEqual(1);
    expect(store.getJob(job.id)?.status).toBe('expired');
  });

  it('keeps non-expired armed jobs', () => {
    const store = new TriggerStore(tmpDir('cdmcp-trig-'));
    store.createJob({ ...jobInput, expiresAt: future() });
    store.expireStale(new Date());
    expect(store.listJobs('armed')).toHaveLength(1);
  });

  it('persists across instances', () => {
    const dir = tmpDir('cdmcp-trig-');
    new TriggerStore(dir).createJob(jobInput);
    expect(new TriggerStore(dir).listJobs()).toHaveLength(1);
  });
});

describe('TriggerStore — pending actions (the human approval queue)', () => {
  it('queues, finds by cbor, updates', () => {
    const store = new TriggerStore(tmpDir('cdmcp-trig-'));
    const job = store.createJob(jobInput);
    const action = store.createPendingAction({
      triggerId: job.id,
      adapterId: 'minswap-aggregator',
      cbor: '84a4',
      explain: 'swap 10 ADA → MIN',
      expiresAt: future(),
    });
    expect(action.status).toBe('awaiting_approval');
    expect(store.listPendingActions('awaiting_approval')).toHaveLength(1);
    expect(store.findPendingActionByCbor('84a4')?.id).toBe(action.id);
    store.updatePendingAction(action.id, { status: 'submitted', txHash: 'abc123' });
    expect(store.getPendingAction(action.id)?.txHash).toBe('abc123');
  });

  it('expires stale pending actions', () => {
    const store = new TriggerStore(tmpDir('cdmcp-trig-'));
    const job = store.createJob(jobInput);
    store.createPendingAction({
      triggerId: job.id,
      adapterId: 'x',
      cbor: 'zz',
      explain: 'e',
      expiresAt: past(),
    });
    const res = store.expireStale(new Date());
    expect(res.actions).toBeGreaterThanOrEqual(1);
  });
});

describe('TriggerStore — history', () => {
  it('records events', () => {
    const store = new TriggerStore(tmpDir('cdmcp-trig-'));
    store.createJob(jobInput);
    store.createPendingAction({
      triggerId: 't1',
      adapterId: 'x',
      cbor: 'c1',
      explain: 'e',
      expiresAt: future(),
    });
    const h = store.history(10);
    expect(h.length).toBeGreaterThan(0);
    expect(h.every((e) => typeof e.event === 'string' && e.asOf)).toBe(true);
  });
});