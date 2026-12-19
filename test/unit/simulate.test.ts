import { describe, expect, it } from 'vitest';
import { assertSimulationPassed, structuralSimulate } from '../../src/orchestration/simulate.js';
import { TypedError } from '../../src/util/errors.js';
import { addressBytes, cborHex, hash32, unitBytes } from '../helpers.js';

const ADDR = addressBytes(0x00);

function body(over: { inputs?: unknown; outputs?: unknown[]; fee?: bigint; ttl?: bigint } = {}): unknown[] {
  return [
    over.inputs ?? [[hash32(0x11), 0n]],
    over.outputs ?? [[ADDR, 1_000_000n]],
    over.fee ?? 170_000n,
    over.ttl ?? null,
  ];
}

describe('structuralSimulate', () => {
  it('passes a sane minimal tx and labels itself structural', () => {
    const r = structuralSimulate(cborHex(body()));
    expect(r.verdict).toBe('pass');
    expect(r.kind).toBe('structural');
    expect(r.checks.every((c) => c.ok)).toBe(true);
    expect(r.note).toContain('STRUCTURAL');
    expect(r.note).toContain('Scalus'); // honest about what it is NOT
  });

  it('fails undecodable input', () => {
    const r = structuralSimulate('nothex');
    expect(r.verdict).toBe('fail');
    expect(r.checks[0]).toMatchObject({ name: 'cbor-decodes-as-tx', ok: false });
  });

  it('fails zero fee', () => {
    expect(structuralSimulate(cborHex(body({ fee: 0n }))).verdict).toBe('fail');
  });

  it('fails absurd fee (> 100 ADA sanity bound)', () => {
    expect(structuralSimulate(cborHex(body({ fee: 101n * 1_000_000n }))).verdict).toBe('fail');
  });

  it('warns when TTL cannot be evaluated without a current slot', () => {
    const r = structuralSimulate(cborHex(body({ ttl: 999n })));
    expect(r.verdict).toBe('warn');
    expect(r.warnings.join(' ')).toContain('TTL');
  });

  it('fails expired TTL when current slot is known; passes future TTL', () => {
    const expired = structuralSimulate(cborHex(body({ ttl: 100n })), { currentSlot: 200n });
    expect(expired.checks.find((c) => c.name === 'ttl-not-expired')?.ok).toBe(false);
    expect(expired.verdict).toBe('fail');
    const future = structuralSimulate(cborHex(body({ ttl: 300n })), { currentSlot: 200n });
    expect(future.verdict).toBe('pass');
  });

  it('fails negative asset quantities', () => {
    const outs = [[ADDR, new Map<unknown, unknown>([[0n, 1_000_000n], [unitBytes(), -5n]])]];
    const r = structuralSimulate(cborHex(body({ outputs: outs })));
    expect(r.checks.find((c) => c.name === 'quantities-sane')?.ok).toBe(false);
    expect(r.verdict).toBe('fail');
  });

  it('fails when there are no outputs', () => {
    expect(structuralSimulate(cborHex(body({ outputs: [] }))).verdict).toBe('fail');
  });
});

describe('assertSimulationPassed', () => {
  it('is silent on pass', () => {
    expect(() => assertSimulationPassed(structuralSimulate(cborHex(body())))).not.toThrow();
  });

  it('throws SIMULATION_FAILED on fail', () => {
    try {
      assertSimulationPassed(structuralSimulate('bad'));
      expect.unreachable('should throw');
    } catch (e) {
      expect(e).toBeInstanceOf(TypedError);
      expect((e as TypedError).code).toBe('SIMULATION_FAILED');
    }
  });
});