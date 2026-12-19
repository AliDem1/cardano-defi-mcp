import { afterEach, describe, expect, it } from 'vitest';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { BuildStore, newBuildId, verifyForSubmit } from '../../src/signing/handoff.js';
import type { BuiltTx } from '../../src/adapters/types.js';
import { TypedError } from '../../src/util/errors.js';
import { addressBytes, cborHex, cleanupTmpDirs, hash32, tmpDir } from '../helpers.js';

afterEach(cleanupTmpDirs);

const ADDR = addressBytes(0x00);
const VALID_CBOR = cborHex([[[hash32(0x11), 0n]], [[ADDR, 1_000_000n]], 170_000n, null]);

function built(cbor = VALID_CBOR): BuiltTx {
  return {
    id: newBuildId(),
    adapterId: 'minswap-aggregator',
    cbor,
    explain: 'Swap 1.5 ADA → MIN (unsigned; user must sign)',
    structured: {},
    createdAt: new Date().toISOString(),
  };
}

const future = (): string => new Date(Date.now() + 900_000).toISOString();
const past = (): string => new Date(Date.now() - 1000).toISOString();

describe('BuildStore', () => {
  it('saves, gets, finds by cbor, and persists across instances', () => {
    const dir = tmpDir('cdmcp-build-');
    const store = new BuildStore(dir);
    const b = built();
    const rec = store.save(b, { network: 'mainnet', expiresAt: future(), sender: 'addr1x' });
    expect(rec.id).toBe(b.id);
    expect(rec.network).toBe('mainnet');
    expect(store.get(b.id)?.sender).toBe('addr1x');
    expect(store.findByCbor(b.cbor)?.id).toBe(b.id);
    expect(store.get('missing')).toBeUndefined();

    const store2 = new BuildStore(dir); // reload from disk
    expect(store2.get(b.id)?.network).toBe('mainnet');
  });

  it('survives a corrupt store file (fresh start; audit remains truth)', () => {
    const dir = tmpDir('cdmcp-build-');
    const store = new BuildStore(dir);
    const b = built();
    store.save(b, { network: 'mainnet', expiresAt: future() });
    writeFileSync(join(dir, 'builds.json'), '{{{not json');
    const store2 = new BuildStore(dir);
    expect(store2.get(b.id)).toBeUndefined();
    // and it still works afterwards
    const b2 = built();
    store2.save(b2, { network: 'mainnet', expiresAt: future() });
    expect(store2.get(b2.id)).toBeDefined();
  });
});

describe('verifyForSubmit (submit-time gate: expiry + structural simulation)', () => {
  it('passes for a sane built tx with a valid record', () => {
    const store = new BuildStore(tmpDir('cdmcp-build-'));
    const b = built();
    const rec = store.save(b, { network: 'mainnet', expiresAt: future() });
    const r = verifyForSubmit(b.cbor, rec);
    expect(r.record?.id).toBe(b.id);
    expect(r.warnings).toEqual([]);
  });

  it('warns about blind submission when no record exists', () => {
    const r = verifyForSubmit(VALID_CBOR, null);
    expect(r.warnings.join(' ')).toContain('blind');
  });

  it('throws STALE_TX for expired records (rebuild, never replay)', () => {
    const store = new BuildStore(tmpDir('cdmcp-build-'));
    const b = built();
    const rec = store.save(b, { network: 'mainnet', expiresAt: past() });
    try {
      verifyForSubmit(b.cbor, rec);
      expect.unreachable('should throw STALE_TX');
    } catch (e) {
      expect(e).toBeInstanceOf(TypedError);
      expect((e as TypedError).code).toBe('STALE_TX');
    }
  });

  it('throws SIMULATION_FAILED for structurally broken cbor', () => {
    const store = new BuildStore(tmpDir('cdmcp-build-'));
    const b = built('not-valid-cbor');
    const rec = store.save(b, { network: 'mainnet', expiresAt: future() });
    try {
      verifyForSubmit(b.cbor, rec);
      expect.unreachable('should throw SIMULATION_FAILED');
    } catch (e) {
      expect((e as TypedError).code).toBe('SIMULATION_FAILED');
    }
  });
});

describe('BuildStore.markSubmitted', () => {
  it('stamps txHash + submittedAt and persists across instances', () => {
    const dir = tmpDir('cdmcp-build-');
    const store = new BuildStore(dir);
    const b = built();
    const rec = store.save(b, { network: 'mainnet', expiresAt: future() });
    store.markSubmitted(rec.id, 'txhash123');

    const reloaded = new BuildStore(dir).get(rec.id) as
      | (typeof rec & { txHash?: string; submittedAt?: string })
      | undefined;
    expect(reloaded?.txHash).toBe('txhash123');
    expect(typeof reloaded?.submittedAt).toBe('string');
  });

  it('is a no-op for unknown ids', () => {
    const store = new BuildStore(tmpDir('cdmcp-build-'));
    expect(() => store.markSubmitted('nope', 'h')).not.toThrow();
  });

  it('findByCbor sees records written by another instance (freshness)', () => {
    const dir = tmpDir('cdmcp-build-');
    const a = new BuildStore(dir);
    const b = built();
    a.save(b, { network: 'mainnet', expiresAt: future() });
    const other = new BuildStore(dir); // simulates the daemon process having written
    expect(other.findByCbor(b.cbor)?.id).toBe(b.id);
  });
});