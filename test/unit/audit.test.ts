import { afterEach, describe, expect, it } from 'vitest';
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { AuditLogger } from '../../src/audit/logger.js';
import { cleanupTmpDirs, tmpDir } from '../helpers.js';

afterEach(cleanupTmpDirs);

describe('AuditLogger', () => {
  it('appends hash-chained lines and verifies the chain', () => {
    const dir = tmpDir('cdmcp-audit-');
    const log = new AuditLogger(join(dir, 'nested')); // creates missing dirs
    log.log({ event: 'one' });
    log.log({ event: 'two', n: 2 });
    log.log({ event: 'three' });
    expect(log.verify()).toMatchObject({ ok: true, total: 3 });

    const lines = readFileSync(join(dir, 'nested', 'audit.jsonl'), 'utf8')
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l) as Record<string, string>);
    expect(lines[0].prev).toBe('0'.repeat(64)); // genesis
    expect(lines[1].prev).toBe(lines[0].hash);
    expect(lines[2].prev).toBe(lines[1].hash);
    expect(lines[0].event).toBe('one');
  });

  it('detects payload tampering even when prev/hash are left stale (regression: strict verify)', () => {
    const dir = tmpDir('cdmcp-audit-');
    const log = new AuditLogger(dir);
    log.log({ event: 'one' });
    log.log({ event: 'two' });
    log.log({ event: 'three' });

    const path = join(dir, 'audit.jsonl');
    const lines = readFileSync(path, 'utf8').trim().split('\n');
    const mid = JSON.parse(lines[1]) as Record<string, unknown>;
    mid.event = 'TAMPERED';
    lines[1] = JSON.stringify(mid); // stale prev+hash kept on purpose
    writeFileSync(path, lines.join('\n') + '\n');

    const v = log.verify();
    expect(v.ok).toBe(false);
    expect(v.brokenAt).toBe(1);
  });

  it('detects broken prev-links', () => {
    const dir = tmpDir('cdmcp-audit-');
    const log = new AuditLogger(dir);
    log.log({ event: 'one' });
    log.log({ event: 'two' });
    const path = join(dir, 'audit.jsonl');
    const lines = readFileSync(path, 'utf8').trim().split('\n');
    const second = JSON.parse(lines[1]) as Record<string, unknown>;
    second.prev = 'f'.repeat(64); // break the link, keep hash
    lines[1] = JSON.stringify(second);
    writeFileSync(path, lines.join('\n') + '\n');
    expect(log.verify().ok).toBe(false);
  });

  it('detects truncated/unparsable lines', () => {
    const dir = tmpDir('cdmcp-audit-');
    const log = new AuditLogger(dir);
    log.log({ event: 'one' });
    appendFileSync(join(dir, 'audit.jsonl'), '{"broken": ');
    expect(log.verify().ok).toBe(false);
  });

  it('empty/missing file verifies clean', () => {
    const dir = tmpDir('cdmcp-audit-');
    const log = new AuditLogger(dir);
    expect(log.verify()).toMatchObject({ ok: true, total: 0 });
    expect(log.recent()).toEqual([]);
  });

  it('recent returns the tail', () => {
    const dir = tmpDir('cdmcp-audit-');
    const log = new AuditLogger(dir);
    for (let i = 0; i < 5; i++) log.log({ event: `e${i}` });
    const r = log.recent(2) as { event: string }[];
    expect(r).toHaveLength(2);
    expect(r[1].event).toBe('e4');
  });

  it('serializes appends under the cross-process lock and releases it (round-8 race fix)', () => {
    const dir = tmpDir('cdmcp-audit-');
    const log = new AuditLogger(dir);
    for (let i = 0; i < 100; i++) log.log({ event: `e${i}`, i });
    expect(log.verify()).toMatchObject({ ok: true, total: 100 });
    expect(existsSync(join(dir, 'audit.jsonl.lock'))).toBe(false); // lock dir removed
  });
});