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

describe('TriggerStore — multi-process freshness (server + daemon share one dir)', () => {
  it('a second instance sees jobs updated by the first WITHOUT restart', () => {
    const dir = tmpDir('cdmcp-trig-');
    const a = new TriggerStore(dir);
    const job = a.createJob(jobInput);

    // simulate the daemon process updating the job on disk
    const b = new TriggerStore(dir);
    b.updateJob(job.id, { status: 'fired', firedAt: new Date().toISOString() });

    // instance a must reflect b's write on its next read (mtime-based reload)
    expect(a.getJob(job.id)?.status).toBe('fired');
    expect(a.listJobs('fired').map((j) => j.id)).toContain(job.id);
  });

  it('detects every external write even in a tight same-millisecond loop (round-12 inode fix)', () => {
    // mtime-only change detection misses writes landing in the same millisecond tick
    // (the round-12 CI failure). The inode fingerprint changes on every temp+rename
    // persist, so visibility is deterministic on POSIX (CI + local targets).
    const dir = tmpDir('cdmcp-trig-');
    const a = new TriggerStore(dir);
    const job = a.createJob(jobInput);
    const b = new TriggerStore(dir);
    let seen = 0;
    for (let i = 0; i < 200; i++) {
      b.updateJob(job.id, { status: i % 2 ? 'fired' : 'armed', lastError: `iter-${i}` });
      if (a.getJob(job.id)?.lastError === `iter-${i}`) seen++;
    }
    expect(seen).toBe(200);
  });

  it('writes from one instance do not clobber the other instance\u0027s updates', () => {
    const dir = tmpDir('cdmcp-trig-');
    const a = new TriggerStore(dir);
    const job = a.createJob(jobInput);
    const b = new TriggerStore(dir);
    b.updateJob(job.id, { status: 'fired' });

    // a creates another job — must reload first so b's update survives a's persist
    a.createJob({ ...jobInput, threshold: '0.6' });

    const c = new TriggerStore(dir);
    const all = c.listJobs();
    expect(all).toHaveLength(2);
    expect(all.find((j) => j.id === job.id)?.status).toBe('fired');
  });

  it('pending actions written by another instance are visible + found by cbor', () => {
    const dir = tmpDir('cdmcp-trig-');
    const a = new TriggerStore(dir);
    const job = a.createJob(jobInput);
    const b = new TriggerStore(dir);
    b.createPendingAction({ triggerId: job.id, adapterId: 'minswap-aggregator', cbor: '84a4x', explain: 'e', expiresAt: future() });

    expect(a.findPendingActionByCbor('84a4x')?.status).toBe('awaiting_approval');
    expect(a.listPendingActions('awaiting_approval')).toHaveLength(1);
  });
});