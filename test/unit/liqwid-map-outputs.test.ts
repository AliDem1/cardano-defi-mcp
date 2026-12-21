import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseCardanoTx } from '../../src/util/cbor.js';
import { structuralSimulate } from '../../src/orchestration/simulate.js';
import { explainTx } from '../../src/orchestration/explain.js';

// Real Liqwid supply CBOR built live (round 13) — Conway map-form outputs
// {0: address, 1: value, 2?: datum}. parseOutput previously only handled
// array-form outputs, so this parsed as 0 outputs and failed simulation.
const fixture = readFileSync(join(process.cwd(), 'test/fixtures/liqwid-supply.cbor.txt'), 'utf8').trim();

describe('Conway map-form outputs (real Liqwid supply CBOR)', () => {
  it('parses 2 outputs, fee, and inputs', () => {
    const parsed = parseCardanoTx(fixture);
    expect(parsed.kind).toBe('full-tx');
    expect(parsed.outputs).toHaveLength(2);
    expect(parsed.inputs.length).toBeGreaterThan(0);
    expect(parsed.fee).not.toBeNull();
    expect(parsed.outputs.every((o) => /^(addr|stake)1/.test(o.address))).toBe(true); // incl. script addr1w… qToken output
    expect(parsed.outputs.reduce((a, o) => a + (o.lovelace ?? 0n), 0n)).toBeGreaterThan(0n);
  });

  it('structural simulation does not fail on a genuine protocol-built tx', () => {
    const sim = structuralSimulate(fixture);
    expect(sim.verdict).not.toBe('fail');
    expect(sim.checks.find((c) => c.name === 'has-outputs')?.ok).toBe(true);
  });

  it('explain_transaction renders the outputs', () => {
    const ex = explainTx(fixture);
    expect(ex.parsed.outputs).toBe(2);
    expect(ex.text).toContain('2 output(s)');
  });
});
