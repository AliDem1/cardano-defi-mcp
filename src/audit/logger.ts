/**
 * Append-only, hash-chained JSONL audit log (docs/04 §4.3, T12).
 * Every tool call, policy decision, build and trigger event lands here.
 * Each line: { ts, prev, ...event, hash } where hash = sha256(prev|payload).
 */
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const GENESIS = '0'.repeat(64);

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
    const prev = this.lastHash();
    const payload = canonical({ ts: new Date().toISOString(), ...event });
    const hash = hashLine(prev, payload);
    appendFileSync(this.path, `${JSON.stringify({ ...JSON.parse(payload), prev, hash })}\n`);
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