/**
 * Trigger job store + pending-action queue (JSON file, KISS for v1).
 * Jobs hold the *intent*, never pre-built txs (balances/prices move — built at fire time,
 * docs/03 §8.3). Pending actions hold built unsigned CBOR awaiting human approval.
 *
 * Multi-process (server + daemon share one dir): reads reload when the file changes
 * (inode+mtime fingerprint — see statFingerprint); writes are atomic (temp+rename)
 * and last-writer-wins. True file locking is a Phase-5 item (README → Known limitations).
 */
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

export interface TriggerAction {
  type: 'swap' | 'lend_supply';
  /** swap: output token id */
  tokenOut?: string;
  /** decimal amount of the INPUT side (ADA for swap; market asset for lend_supply) */
  amount?: string;
  decimals?: number;
  slippageBps?: number;
  /** lend_supply: liqwid market id */
  marketId?: string;
}

export interface PriceSample {
  asOf: string;
  price: number;
  crosses: boolean;
  note?: string;
}

export interface TriggerJob {
  id: string;
  kind: 'price';
  symbol: string;
  direction: 'above' | 'below';
  threshold: string;
  action: TriggerAction;
  sender: string;
  status: 'armed' | 'fired' | 'cancelled' | 'expired' | 'error';
  createdAt: string;
  createdBy: string;
  expiresAt?: string;
  samples: PriceSample[];
  firedAt?: string;
  pendingActionId?: string;
  lastError?: string;
}

export interface PendingAction {
  id: string;
  triggerId: string;
  adapterId: string;
  cbor: string;
  explain: string;
  status: 'awaiting_approval' | 'submitted' | 'expired' | 'cancelled' | 'failed';
  createdAt: string;
  expiresAt: string;
  txHash?: string;
  error?: string;
}

interface StoreShape {
  jobs: TriggerJob[];
  actions: PendingAction[];
  history: { asOf: string; event: string; data: Record<string, unknown> }[];
}

const MAX_HISTORY = 500;
const MAX_SAMPLES = 10;

export class TriggerStore {
  private data: StoreShape = { jobs: [], actions: [], history: [] };
  private loaded = false;
  private lastFingerprint = '';

  constructor(private dir: string) {}

  private get path(): string {
    return join(this.dir, 'triggers.json');
  }

  /**
   * Change fingerprint: inode + mtime. Every persist is a temp+rename, so the inode
   * ALWAYS changes on POSIX — mtime alone can miss same-millisecond writes (round-12
   * CI failure: two instances writing within one mtime tick). On non-POSIX filesystems
   * ino is 0 and the mtime half carries the signal.
   */
  private statFingerprint(): string {
    try {
      const s = statSync(this.path);
      return `${s.ino}:${s.mtimeMs}`;
    } catch {
      return 'missing';
    }
  }

  /** Reload from disk when the file changed since our last read (server + daemon share one dir). */
  private maybeReload(): void {
    if (!this.loaded || this.statFingerprint() !== this.lastFingerprint) this.load();
  }

  private load(): void {
    this.loaded = true;
    try {
      if (existsSync(this.path)) {
        const parsed = JSON.parse(readFileSync(this.path, 'utf8')) as Partial<StoreShape>;
        this.data = {
          jobs: parsed.jobs ?? [],
          actions: parsed.actions ?? [],
          history: parsed.history ?? [],
        };
      }
    } catch {
      /* corrupt → fresh; audit log remains source of truth */
    }
    this.lastFingerprint = this.statFingerprint();
  }

  private persist(): void {
    if (!existsSync(this.dir)) mkdirSync(this.dir, { recursive: true });
    if (this.data.history.length > MAX_HISTORY) this.data.history = this.data.history.slice(-MAX_HISTORY);
    // Atomic write (temp + rename): concurrent readers never observe a partial file.
    const tmp = `${this.path}.tmp-${process.pid}`;
    writeFileSync(tmp, JSON.stringify(this.data, null, 1));
    renameSync(tmp, this.path);
    this.lastFingerprint = this.statFingerprint();
  }

  createJob(input: Omit<TriggerJob, 'id' | 'createdAt' | 'status' | 'samples'>): TriggerJob {
    this.maybeReload();
    const job: TriggerJob = {
      ...input,
      id: randomUUID(),
      createdAt: new Date().toISOString(),
      status: 'armed',
      samples: [],
    };
    this.data.jobs.push(job);
    this.persist();
    this.pushHistory('job_created', { jobId: job.id });
    return job;
  }

  listJobs(status?: TriggerJob['status']): TriggerJob[] {
    this.maybeReload();
    const jobs = status ? this.data.jobs.filter((j) => j.status === status) : [...this.data.jobs];
    return jobs.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  getJob(id: string): TriggerJob | undefined {
    this.maybeReload();
    return this.data.jobs.find((j) => j.id === id);
  }

  updateJob(id: string, patch: Partial<TriggerJob>): TriggerJob | undefined {
    this.maybeReload();
    const job = this.data.jobs.find((j) => j.id === id);
    if (!job) return undefined;
    Object.assign(job, patch);
    if (job.samples.length > MAX_SAMPLES) job.samples = job.samples.slice(-MAX_SAMPLES);
    this.persist();
    return job;
  }

  createPendingAction(input: Omit<PendingAction, 'id' | 'createdAt' | 'status'>): PendingAction {
    this.maybeReload();
    const action: PendingAction = {
      ...input,
      id: randomUUID(),
      createdAt: new Date().toISOString(),
      status: 'awaiting_approval',
    };
    this.data.actions.push(action);
    this.persist();
    this.pushHistory('pending_action_created', { actionId: action.id, triggerId: action.triggerId, adapterId: action.adapterId });
    return action;
  }

  listPendingActions(status?: PendingAction['status']): PendingAction[] {
    this.maybeReload();
    const acts = status ? this.data.actions.filter((a) => a.status === status) : [...this.data.actions];
    return acts.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  getPendingAction(id: string): PendingAction | undefined {
    this.maybeReload();
    return this.data.actions.find((a) => a.id === id);
  }

  findPendingActionByCbor(cbor: string): PendingAction | undefined {
    this.maybeReload();
    return this.data.actions.find((a) => a.cbor === cbor && a.status === 'awaiting_approval');
  }

  updatePendingAction(id: string, patch: Partial<PendingAction>): PendingAction | undefined {
    this.maybeReload();
    const action = this.data.actions.find((a) => a.id === id);
    if (!action) return undefined;
    Object.assign(action, patch);
    this.persist();
    return action;
  }

  /** Flip armed jobs / awaiting actions past their expiry. Returns counts changed. */
  expireStale(now = new Date()): { jobs: number; actions: number } {
    this.maybeReload();
    let jobs = 0;
    let actions = 0;
    for (const j of this.data.jobs) {
      if (j.status === 'armed' && j.expiresAt && Date.parse(j.expiresAt) < now.getTime()) {
        j.status = 'expired';
        jobs++;
      }
    }
    for (const a of this.data.actions) {
      if (a.status === 'awaiting_approval' && Date.parse(a.expiresAt) < now.getTime()) {
        a.status = 'expired';
        actions++;
      }
    }
    if (jobs || actions) this.persist();
    return { jobs, actions };
  }

  pushHistory(event: string, data: Record<string, unknown>): void {
    this.maybeReload();
    this.data.history.push({ asOf: new Date().toISOString(), event, data });
    this.persist();
  }

  history(limit = 50): StoreShape['history'] {
    this.maybeReload();
    return this.data.history.slice(-limit);
  }
}