/**
 * Append-only, hash-chained JSONL audit log (docs/04 §4.3, T12).
 * Every tool call, policy decision, build and trigger event lands here.
 * Each line: { ts, prev, ...event, hash } where hash = sha256(prev|payload).
 */
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';

const GENESIS = '0'.repeat(64);

// Concurrency guards for the read-prev → append critical section (round-8 audit race fix).
// mkdir(2) is atomic across processes, so a lock *directory* is the only portable
// cross-process mutex available without native deps.
const LOCK_STALE_MS = 10_000; // holder presumed crashed after this
const LOCK_DEADLINE_MS = 5_000; // never block the caller longer than this

function sleepMs(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function canonical(payload: Record<string, unknown>): string {
  return JSON.stringify(payload);
}

function hashLine(prev: string, payload: string): string {
  return createHash('sha256').update(`${prev}|${payload}`).digest('hex');
}

export class AuditLogger {
  constructor(private dir: string, private fileName = 'audit.jsonl') {}

  private get path(): string {
    return join(this.dir, this.fileName);
  }

  private lastHash(): string {
    try {
      if (!existsSync(this.path)) return GENESIS;
      const text = readFileSync(this.path, 'utf8');
      const lines = text.split('\n').filter((l) => l.trim());
      if (lines.length === 0) return GENESIS;
      const last = JSON.parse(lines[lines.length - 1]!) as { hash?: string };
      return last.hash ?? GENESIS;
    } catch {
      return GENESIS;
    }
  }

  log(event: Record<string, unknown>): void {
    if (!existsSync(this.dir)) mkdirSync(this.dir, { recursive: true });
    const payload = canonical({ ts: new Date().toISOString(), ...event });
    // Serialize read-prev + append across processes: two concurrent writers would
    // otherwise read the same prev and fork the chain (round-8 finding).
    this.withAppendLock(() => {
      const prev = this.lastHash();
      const hash = hashLine(prev, payload);
      appendFileSync(this.path, `${JSON.stringify({ ...JSON.parse(payload), prev, hash })}\n`);
    });
  }

  /**
   * mkdir-based spin lock around the append critical section. Stale locks (holder
   * crashed) are reclaimed after LOCK_STALE_MS. If the lock cannot be claimed within
   * LOCK_DEADLINE_MS the append degrades to unlocked rather than blocking forever —
   * availability over strict serialization in a pathological wedge.
   */
  private withAppendLock(fn: () => void): void {
    const lockPath = `${this.path}.lock`;
    const deadline = Date.now() + LOCK_DEADLINE_MS;
    for (;;) {
      try {
        mkdirSync(lockPath);
        break;
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
        try {
          if (Date.now() - statSync(lockPath).mtimeMs > LOCK_STALE_MS) rmSync(lockPath, { recursive: true, force: true });
        } catch {
          /* lock vanished between check and stat — retry */
        }
        if (Date.now() > deadline) {
          fn(); // degraded, unlocked append
          return;
        }
        sleepMs(5);
      }
    }
    try {
      fn();
    } finally {
      // recursive: the lock is a directory — rmSync without recursive throws EISDIR
      try { rmSync(lockPath, { recursive: true, force: true }); } catch { /* best effort */ }
    }
  }

  /** Recompute the chain; returns the first broken line index (or 0 if intact). */
  verify(): { ok: boolean; brokenAt: number; total: number } {
    if (!existsSync(this.path)) return { ok: true, brokenAt: 0, total: 0 };
    const lines = readFileSync(this.path, 'utf8').split('\n').filter((l) => l.trim());
    let prev = GENESIS;
    for (let i = 0; i < lines.length; i++) {
      let line: Record<string, unknown>;
      try {
        line = JSON.parse(lines[i]!) as Record<string, unknown>;
      } catch {
        return { ok: false, brokenAt: i, total: lines.length };
      }
      // Strict verification: recompute the hash over the payload fields (all keys except
      // `prev`/`hash`, in file order — JSON round-trip preserves insertion order) and
      // require BOTH hash match and prev-link continuity. Any payload tampering is
      // detected (docs/04 T12).
      const { hash, prev: storedPrev, ...payloadFields } = line as Record<string, unknown>;
      const linkedPrev = typeof storedPrev === 'string' ? storedPrev : prev;
      const expectedHash = hashLine(linkedPrev, canonical(payloadFields));
      if (typeof hash !== 'string' || hash !== expectedHash || linkedPrev !== prev) {
        return { ok: false, brokenAt: i, total: lines.length };
      }
      prev = hash;
    }
    return { ok: true, brokenAt: -1, total: lines.length };
  }

  recent(n = 20): Record<string, unknown>[] {
    if (!existsSync(this.path)) return [];
    const lines = readFileSync(this.path, 'utf8').split('\n').filter((l) => l.trim());
    return lines.slice(-n).map((l) => {
      try { return JSON.parse(l) as Record<string, unknown>; } catch { return { unparsable: true }; }
    });
  }
}