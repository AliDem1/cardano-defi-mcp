/**
 * explain_transaction — decode a Cardano tx CBOR into human-readable form
 * (docs/03 §3: "no tx is presented for signing without a human explanation").
 * Best-effort by design; structural limits documented in util/cbor.ts.
 */
import { formatFromBaseUnits, ADA_DECIMALS, hexToPrintable } from '../util/amounts.js';
import { parseCardanoTx, type ParsedTx } from '../util/cbor.js';
import { TypedError } from '../util/errors.js';

export interface ExplainOutput {
  text: string;
  parsed: {
    kind: ParsedTx['kind'];
    inputs: number;
    outputs: number;
    feeAda: string | null;
    ttlSlot: string | null;
    validityStartSlot: string | null;
    outputsDetailed: {
      address: string;
      ada: string | null;
      tokens: { unit: string; ticker: string | null; quantity: string }[];
    }[];
    mint: { unit: string; quantity: string }[] | null;
    witnessInfo: string | null;
  };
  warnings: string[];
}

const MAX_SHOWN_OUTPUTS = 12;
const MAX_SHOWN_INPUTS = 5;

export function explainTx(txHex: string): ExplainOutput {
  let parsed: ParsedTx;
  try {
    parsed = parseCardanoTx(txHex);
  } catch (e) {
    throw new TypedError('VALIDATION', `Cannot explain this transaction: ${(e as Error).message}`, {
      hint: 'cbor must be hex-encoded; structure not recognized',
    });
  }

  const lines: string[] = [];
  lines.push(`Transaction (${parsed.kind}) — ${parsed.inputs.length} input(s), ${parsed.outputs.length} output(s)`);

  if (parsed.fee !== null) {
    lines.push(`Fee: ${formatFromBaseUnits(parsed.fee, ADA_DECIMALS)} ADA`);
  }
  if (parsed.ttl !== null) {
    lines.push(`TTL: expires after slot ${parsed.ttl}`);
  }
  if (parsed.validityStart !== null) {
    lines.push(`Validity start: slot ${parsed.validityStart}`);
  }

  if (parsed.inputs.length > 0) {
    const shown = parsed.inputs.slice(0, MAX_SHOWN_INPUTS);
    lines.push(`Inputs:${shown.map((i) => ` ${i.txHashHex.slice(0, 10)}…#${i.index ?? '?'}`).join(',')}${parsed.inputs.length > shown.length ? ` (+${parsed.inputs.length - shown.length} more)` : ''}`);
  }

  let totalOutAda = 0n;
  const detailed = [];
  for (const o of parsed.outputs) {
    if (o.lovelace !== null) totalOutAda += o.lovelace;
    const tokens = o.assets.map((a) => ({
      unit: a.unit,
      ticker: a.name ?? (a.nameHex ? hexToPrintable(a.nameHex) : null),
      quantity: a.quantity.toString(),
    }));
    detailed.push({
      address: o.address.length > 30 ? `${o.address.slice(0, 20)}…${o.address.slice(-8)}` : o.address,
      ada: o.lovelace !== null ? formatFromBaseUnits(o.lovelace, ADA_DECIMALS) : null,
      tokens,
    });
  }
  lines.push(`Total out: ${formatFromBaseUnits(totalOutAda, ADA_DECIMALS)} ADA`);
  const shownOutputs = parsed.outputs.slice(0, MAX_SHOWN_OUTPUTS);
  for (const d of detailed.slice(0, MAX_SHOWN_OUTPUTS)) {
    const tokStr = d.tokens.length
      ? ` | tokens: ${d.tokens.map((t) => `${t.ticker ?? t.unit.slice(0, 12)}…×${t.quantity}`).join(', ')}`
      : '';
    lines.push(`  → ${d.address}${d.ada !== null ? ` : ${d.ada} ADA` : ''}${tokStr}`);
  }
  if (parsed.outputs.length > MAX_SHOWN_OUTPUTS) {
    lines.push(`  (+${parsed.outputs.length - MAX_SHOWN_OUTPUTS} more outputs)`);
  }

  if (parsed.mint && parsed.mint.length > 0) {
    lines.push(`Mint: ${parsed.mint.map((m) => `${m.unit.slice(0, 16)}… ×${m.quantity}`).join(', ')}`);
  }
  if (parsed.referenceInputs.length > 0) {
    lines.push(`Reference inputs: ${parsed.referenceInputs.length}`);
  }
  if (parsed.witnessInfo) {
    lines.push(`Witness set: ${parsed.witnessInfo}`);
  }
  if (parsed.extraFields.length > 0) {
    lines.push(`Other fields present: ${parsed.extraFields.slice(0, 6).join(', ')}${parsed.extraFields.length > 6 ? '…' : ''}`);
  }
  if (parsed.warnings.length > 0) {
    lines.push(`⚠ Parser warnings: ${parsed.warnings.slice(0, 4).join('; ')}`);
  }
  lines.push('NOTE: structural explanation only — verify addresses/amounts yourself before signing (the agent proposes, you sign).');

  return {
    text: lines.join('\n'),
    parsed: {
      kind: parsed.kind,
      inputs: parsed.inputs.length,
      outputs: parsed.outputs.length,
      feeAda: parsed.fee !== null ? formatFromBaseUnits(parsed.fee, ADA_DECIMALS) : null,
      ttlSlot: parsed.ttl !== null ? parsed.ttl.toString() : null,
      validityStartSlot: parsed.validityStart !== null ? parsed.validityStart.toString() : null,
      outputsDetailed: detailed,
      mint: parsed.mint ? parsed.mint.map((m) => ({ unit: m.unit, quantity: m.quantity.toString() })) : null,
      witnessInfo: parsed.witnessInfo,
    },
    warnings: parsed.warnings,
  };
}