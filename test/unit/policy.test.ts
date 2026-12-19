import { afterEach, describe, expect, it } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadConfig } from '../../src/util/config.js';
import { PolicyEngine } from '../../src/policy/engine.js';
import { AuditLogger } from '../../src/audit/logger.js';
import { TypedError } from '../../src/util/errors.js';
import { cleanupTmpDirs, tmpDir, TOKEN_UNIT } from '../helpers.js';

afterEach(cleanupTmpDirs);

const ADA = 1_000_000n;

function mkEngine(
  cfgObj: Record<string, unknown>,
  opts: { audit?: boolean } = {},
): { engine: PolicyEngine; dir: string; audit: AuditLogger | null } {
  const dir = tmpDir('cdmcp-policy-');
  writeFileSync(join(dir, 'config.json'), JSON.stringify(cfgObj));
  const { config } = loadConfig({ dir });
  const audit = opts.audit ? new AuditLogger(dir) : null;
  return { engine: new PolicyEngine(config, dir, audit), dir, audit };
}

describe('evaluateWrite — mode & adapter & network gates', () => {
  it('denies everything in read-only mode (the default)', () => {
    const { engine } = mkEngine({});
    expect(engine.evaluateWrite({ adapterId: 'minswap-aggregator', asset: 'lovelace', amountBase: ADA })).toMatchObject({
      allowed: false,
      rule: 'mode',
    });
  });

  it('allows small writes in gated-writes mode', () => {
    const { engine } = mkEngine({ mode: 'gated-writes' });
    expect(engine.evaluateWrite({ adapterId: 'x' }).allowed).toBe(true);
  });

  it('denies adapters set to deny in config', () => {
    const { engine } = mkEngine({ mode: 'gated-writes', adapters: { surf: 'deny' } });
    expect(engine.evaluateWrite({ adapterId: 'surf' })).toMatchObject({ allowed: false, rule: 'adapter-deny' });
  });

  it('denies network mismatch (docs/04 T7 wrong-network)', () => {
    const { engine } = mkEngine({ mode: 'gated-writes', network: 'mainnet' });
    expect(engine.evaluateWrite({ adapterId: 'x', network: 'preview' })).toMatchObject({
      allowed: false,
      rule: 'network',
    });
  });
});

describe('evaluateWrite — amount caps', () => {
  it('enforces the default 10 ADA lovelace cap', () => {
    const { engine } = mkEngine({ mode: 'gated-writes' });
    expect(engine.evaluateWrite({ adapterId: 'x', asset: 'lovelace', amountBase: 10n * ADA }).allowed).toBe(true);
    expect(
      engine.evaluateWrite({ adapterId: 'x', asset: 'lovelace', amountBase: 10n * ADA + 1n }),
    ).toMatchObject({ allowed: false, rule: 'max-amount-per-tx' });
  });

  it('honours a custom lovelace cap', () => {
    const { engine } = mkEngine({
      mode: 'gated-writes',
      policy: { writeRules: { maxAmountPerTx: { lovelace: '50' } } },
    });
    expect(engine.evaluateWrite({ adapterId: 'x', asset: 'lovelace', amountBase: 50n * ADA }).allowed).toBe(true);
    expect(engine.evaluateWrite({ adapterId: 'x', asset: 'lovelace', amountBase: 51n * ADA }).allowed).toBe(false);
  });

  it('fails closed on native assets without an explicit cap', () => {
    const { engine } = mkEngine({ mode: 'gated-writes' });
    expect(
      engine.evaluateWrite({ adapterId: 'x', asset: TOKEN_UNIT, amountBase: 5n, decimals: 6 }),
    ).toMatchObject({ allowed: false, rule: 'missing-cap' });
  });

  it('checks native caps with decimals; missing decimals → deny', () => {
    const { engine } = mkEngine({
      mode: 'gated-writes',
      policy: { writeRules: { maxAmountPerTx: { [TOKEN_UNIT]: '100' } } },
    });
    // cap "100" at 6 decimals = 100_000_000 base units (100 whole tokens)
    expect(engine.evaluateWrite({ adapterId: 'x', asset: TOKEN_UNIT, amountBase: 100n * ADA, decimals: 6 }).allowed).toBe(true);
    expect(
      engine.evaluateWrite({ adapterId: 'x', asset: TOKEN_UNIT, amountBase: 101n * ADA, decimals: 6 }),
    ).toMatchObject({ allowed: false, rule: 'max-amount-per-tx' });
    expect(engine.evaluateWrite({ adapterId: 'x', asset: TOKEN_UNIT, amountBase: 1n })).toMatchObject({
      allowed: false,
      rule: 'missing-decimals',
    });
  });

  it('skips amount rules for zero amounts', () => {
    const { engine } = mkEngine({ mode: 'gated-writes' });
    expect(engine.evaluateWrite({ adapterId: 'x', asset: TOKEN_UNIT, amountBase: 0n }).allowed).toBe(true);
  });
});

describe('evaluateWrite — slippage & impact floors', () => {
  it('enforces minSlippageBps and maxPriceImpactPct', () => {
    const { engine } = mkEngine({
      mode: 'gated-writes',
      policy: { writeRules: { minSlippageBps: 10, maxPriceImpactPct: 3 } },
    });
    expect(engine.evaluateWrite({ adapterId: 'x', slippageBps: 5 })).toMatchObject({ allowed: false, rule: 'min-slippage' });
    expect(engine.evaluateWrite({ adapterId: 'x', slippageBps: 50, priceImpactPct: 10 })).toMatchObject({
      allowed: false,
      rule: 'max-price-impact',
    });
    expect(engine.evaluateWrite({ adapterId: 'x', slippageBps: 50, priceImpactPct: 1 }).allowed).toBe(true);
  });
});

describe('daily budgets', () => {
  it('accumulates consumption and persists across engine instances', () => {
    const dir = tmpDir('cdmcp-daily-');
    writeFileSync(
      join(dir, 'config.json'),
      JSON.stringify({
        mode: 'gated-writes',
        policy: { writeRules: { maxAmountPerTx: { lovelace: '100' }, maxAmountPerDay: { lovelace: '20' } } },
      }),
    );
    const { config } = loadConfig({ dir });
    const e1 = new PolicyEngine(config, dir);
    expect(e1.evaluateWrite({ adapterId: 'x', asset: 'lovelace', amountBase: 15n * ADA }).allowed).toBe(true);
    e1.recordConsumption({ adapterId: 'x', asset: 'lovelace', amountBase: 15n * ADA });

    const e2 = new PolicyEngine(loadConfig({ dir }).config, dir); // reload from disk
    expect(e2.evaluateWrite({ adapterId: 'x', asset: 'lovelace', amountBase: 6n * ADA })).toMatchObject({
      allowed: false,
      rule: 'max-amount-per-day',
    });
    expect(e2.evaluateWrite({ adapterId: 'x', asset: 'lovelace', amountBase: 5n * ADA }).allowed).toBe(true);
  });
});

describe('assertWrite + audit integration', () => {
  it('throws POLICY_DENIED with the rule and logs a policy_write event', () => {
    const { engine, dir, audit } = mkEngine({}, { audit: true });
    expect(() => engine.assertWrite({ adapterId: 'x' })).toThrow(TypedError);
    try {
      engine.assertWrite({ adapterId: 'x' });
    } catch (e) {
      const te = e as TypedError;
      expect(te.code).toBe('POLICY_DENIED');
      expect(te.details?.rule).toBe('mode');
    }
    const text = readFileSync(join(dir, 'audit.jsonl'), 'utf8');
    expect(text).toContain('policy_write');
    expect(text).toContain('"allowed":false');
    expect(audit?.verify().ok).toBe(true);
  });

  it('does not throw when allowed', () => {
    const { engine } = mkEngine({ mode: 'gated-writes' });
    expect(() => engine.assertWrite({ adapterId: 'x' })).not.toThrow();
  });
});

describe('evaluateTrigger + snapshot', () => {
  it('caps concurrent armed triggers (default 5)', () => {
    const { engine } = mkEngine({});
    expect(engine.evaluateTrigger(4).allowed).toBe(true);
    expect(engine.evaluateTrigger(5)).toMatchObject({ allowed: false, rule: 'max-concurrent-triggers' });
  });

  it('snapshot exposes mode/network/policy', () => {
    const { engine } = mkEngine({ mode: 'gated-writes', network: 'preprod' });
    const s = engine.snapshot() as { mode: string; network: string };
    expect(s.mode).toBe('gated-writes');
    expect(s.network).toBe('preprod');
  });
});