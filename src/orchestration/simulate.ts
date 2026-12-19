/**
 * simulate_transaction — STRUCTURAL validation (decode + sanity checks).
 * Honest labeling per docs/03 §4.1: this is NOT ledger-level simulation;
 * Scalus/Evolution emulation is the Phase-2 upgrade (decision D16). It catches
 * the common catastrophic mistakes (undecodable tx, empty outputs, absurd fees,
 * expired TTL, negative quantities) before a signing prompt.
 */
import { parseCardanoTx } from '../util/cbor.js';
import { TypedError } from '../util/errors.js';

export interface SimCheck {
  name: string;
  ok: boolean;
  detail?: string;
}

export interface SimResult {
  verdict: 'pass' | 'warn' | 'fail';
  kind: 'structural';
  checks: SimCheck[];
  warnings: string[];
  note: string;
}

const MAX_SANITY_FEE_ADA = 100n * 1_000_000n; // structural upper bound, not a policy cap
const MAX_QUANTITY = 10n ** 30n;              // beyond any real asset supply → suspicious

export interface SimulateOpts {
  /** Current slot (if the caller knows it) — enables TTL expiry check. */
  currentSlot?: bigint;
}

export function structuralSimulate(txHex: string, opts: SimulateOpts = {}): SimResult {
  const checks: SimCheck[] = [];
  const warnings: string[] = [];

  let parsed;
  try {
    parsed = parseCardanoTx(txHex);
    checks.push({ name: 'cbor-decodes-as-tx', ok: true, detail: parsed.kind });
  } catch (e) {
    return {
      verdict: 'fail',
      kind: 'structural',
      checks: [{ name: 'cbor-decodes-as-tx', ok: false, detail: (e as Error).message }],
      warnings,
      note: NOTE,
    };
  }

  checks.push({
    name: 'has-outputs',
    ok: parsed.outputs.length > 0,
    detail: `${parsed.outputs.length} output(s)`,
  });
  checks.push({
    name: 'has-inputs',
    ok: parsed.inputs.length > 0,
    detail: `${parsed.inputs.length} input(s)`,
  });

  if (parsed.fee !== null) {
    const feeOk = parsed.fee > 0n && parsed.fee < MAX_SANITY_FEE_ADA;
    checks.push({
      name: 'fee-sane',
      ok: feeOk,
      detail: feeOk ? `${parsed.fee} lovelace` : `fee ${parsed.fee} lovelace outside (0, ${MAX_SANITY_FEE_ADA})`,
    });
  } else {
    checks.push({ name: 'fee-present', ok: false, detail: 'no fee field found' });
  }

  if (parsed.ttl !== null) {
    if (opts.currentSlot !== undefined) {
      const expired = parsed.ttl <= opts.currentSlot;
      checks.push({
        name: 'ttl-not-expired',
        ok: !expired,
        detail: expired ? `ttl slot ${parsed.ttl} ≤ current slot ${opts.currentSlot}` : `ttl slot ${parsed.ttl}`,
      });
    } else {
      warnings.push('TTL expiry not evaluated (no current slot provided)');
    }
  }

  // quantity sanity
  let qtyOk = true;
  const badQty: string[] = [];
  for (const o of parsed.outputs) {
    for (const a of o.assets) {
      if (a.quantity <= 0n || a.quantity > MAX_QUANTITY) { qtyOk = false; badQty.push(a.unit.slice(0, 16)); }
    }
    if (o.lovelace !== null && o.lovelace < 0n) { qtyOk = false; badQty.push('negative-lovelace'); }
  }
  if (parsed.mint) {
    for (const m of parsed.mint) {
      if (m.quantity === 0n || m.quantity > MAX_QUANTITY) { qtyOk = false; badQty.push(m.unit.slice(0, 16)); }
    }
  }
  checks.push({ name: 'quantities-sane', ok: qtyOk, detail: qtyOk ? undefined : `suspicious: ${badQty.slice(0, 5).join(', ')}` });

  if (parsed.outputs.length > 200) {
    warnings.push('unusually many outputs (>200)');
  }

  const failed = checks.filter((c) => !c.ok);
  const verdict: SimResult['verdict'] = failed.length > 0 ? 'fail' : warnings.length > 0 ? 'warn' : 'pass';

  return {
    verdict,
    kind: 'structural',
    checks,
    warnings,
    note: NOTE,
  };
}

const NOTE =
  'STRUCTURAL simulation only (decode + sanity). Ledger-level validation via Scalus/Evolution is a planned upgrade (docs/03 D16). A structural pass does NOT guarantee the ledger will accept the tx — always review the explanation and sign deliberately.';

export function assertSimulationPassed(result: SimResult): void {
  if (result.verdict === 'fail') {
    throw new TypedError('SIMULATION_FAILED', 'Structural simulation failed', {
      checks: result.checks.filter((c) => !c.ok),
      note: result.note,
    });
  }
}