/**
 * Build records + submit verification (docs/03 §5, §9).
 * Builds are recorded so submit_signed_tx can: re-check expiry, re-check policy
 * context, route submission to the right adapter endpoint, and audit the cycle.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { TypedError } from '../util/errors.js';
import { explainTx } from '../orchestration/explain.js';
import { structuralSimulate } from '../orchestration/simulate.js';
import type { BuiltTx, Network } from '../adapters/types.js';
import { nowIso } from '../adapters/types.js';

export interface BuildRecord extends BuiltTx {
  sender?: string;
  network: Network;
  /** Policy context for re-check at submit time. */
  policyCtx?: { adapterId: string; asset?: string; amountBase?: string; decimals?: number; slippageBps?: number };
  expiresAt: string;
}

const MAX_RECORDS = 100;

export class BuildStore {
  private records = new Map<string, BuildRecord>();
  private loaded = false;
  private lastFingerprint = '';

  constructor(private dir: string) {}

  private get path(): string {
    return join(this.dir, 'builds.json');
  }

  /** Change fingerprint: inode + mtime (inode always changes on temp+rename persist — see TriggerStore). */
  private statFingerprint(): string {
    try {
      const s = statSync(this.path);
      return `${s.ino}:${s.mtimeMs}`;
    } catch {
      return 'missing';
    }
  }

  /** Reload from disk when the file changed since our last read (server + daemon can both save builds). */
  private maybeReload(): void {
    if (!this.loaded || this.statFingerprint() !== this.lastFingerprint) this.load();
  }

  private load(): void {
    this.loaded = true;
    this.records.clear(); // reload = authoritative replace (multi-process safety)
    try {
      if (existsSync(this.path)) {
        const arr = JSON.parse(readFileSync(this.path, 'utf8')) as BuildRecord[];
        for (const r of arr) this.records.set(r.id, r);
      }
    } catch {
      /* corrupt store → start fresh; audit log remains the source of truth */
    }
    this.lastFingerprint = this.statFingerprint();
  }

  private persist(): void {
    if (!existsSync(this.dir)) mkdirSync(this.dir, { recursive: true });
    const arr = [...this.records.values()].slice(-MAX_RECORDS);
    // Atomic write (temp + rename): concurrent readers never observe a partial file.
    const tmp = `${this.path}.tmp-${process.pid}`;
    writeFileSync(tmp, JSON.stringify(arr, null, 1));
    renameSync(tmp, this.path);
    this.lastFingerprint = this.statFingerprint();
  }

  save(built: BuiltTx, extra: Omit<Partial<BuildRecord>, 'id'> & { network: Network; expiresAt: string }): BuildRecord {
    this.maybeReload();
    const rec: BuildRecord = { ...built, ...extra } as BuildRecord;
    this.records.set(rec.id, rec);
    if (this.records.size > MAX_RECORDS) {
      const oldest = [...this.records.keys()].slice(0, this.records.size - MAX_RECORDS);
      for (const k of oldest) this.records.delete(k);
    }
    this.persist();
    return rec;
  }

  get(id: string): BuildRecord | undefined {
    this.maybeReload();
    return this.records.get(id);
  }

  findByCbor(cbor: string): BuildRecord | undefined {
    this.maybeReload();
    for (const r of this.records.values()) if (r.cbor === cbor) return r;
    return undefined;
  }

  list(): BuildRecord[] {
    this.maybeReload();
    return [...this.records.values()];
  }

  markSubmitted(id: string, txHash: string): void {
    this.maybeReload();
    const rec = this.records.get(id);
    if (rec) {
      (rec as BuildRecord & { submittedAt?: string; txHash?: string }).submittedAt = nowIso();
      (rec as BuildRecord & { submittedAt?: string; txHash?: string }).txHash = txHash;
      this.persist();
    }
  }
}

export interface SubmitVerification {
  record: BuildRecord | null;
  warnings: string[];
}

/**
 * Verify a tx before submission: known record not expired; parses; structurally sane.
 * Throws STALE_TX / SIMULATION_FAILED / VALIDATION as appropriate.
 */
export function verifyForSubmit(
  cbor: string,
  record: BuildRecord | null,
  expirySecondsDefault = 900,
): SubmitVerification {
  const warnings: string[] = [];
  if (!record) {
    warnings.push('No build record for this cbor — submitting blind. Ensure you built it through this server or verified it elsewhere.');
  } else {
    const expires = Date.parse(record.expiresAt);
    if (Number.isFinite(expires) && expires < Date.now()) {
      throw new TypedError('STALE_TX', `Build expired at ${record.expiresAt} — rebuild the transaction (prices/routes move)`, {
        buildId: record.id,
        hint: 're-quote and re-build; never submit stale txs',
      });
    }
  }
  const sim = structuralSimulate(cbor);
  if (sim.verdict === 'fail') {
    throw new TypedError('SIMULATION_FAILED', 'Structural simulation failed at submit time', {
      checks: sim.checks.filter((c) => !c.ok),
    });
  }
  if (sim.verdict === 'warn') warnings.push(...sim.warnings);
  // Explanation is always available (best-effort) — attach for the audit trail.
  try {
    explainTx(cbor);
  } catch {
    warnings.push('cbor could not be structurally decoded for explanation');
  }
  return { record, warnings };
}

export function newBuildId(): string {
  return randomUUID();
}