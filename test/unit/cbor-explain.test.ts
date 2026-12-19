import { describe, expect, it } from 'vitest';
import { bech32 } from 'bech32';
import { decodeCborHex, parseCardanoTx } from '../../src/util/cbor.js';
import { explainTx } from '../../src/orchestration/explain.js';
import { TypedError } from '../../src/util/errors.js';
import { addrBech32, addressBytes, cborHex, hash32, TOKEN_UNIT, unitBytes } from '../helpers.js';

const ADDR = addressBytes(0x00);
const ADDR_STR = addrBech32(ADDR, 'addr');

/** Minimal positional Babbage/Conway body: [inputs, outputs, fee, ttl(, …, mint@9)]. */
function bareBody(
  over: {
    inputs?: unknown;
    outs?: unknown[];
    fee?: bigint;
    ttl?: bigint;
    mint?: Map<unknown, unknown>;
  } = {},
): unknown[] {
  const body: unknown[] = [
    over.inputs ?? [[hash32(0x11), 0n]],
    over.outs ?? [[ADDR, 1_000_000n]],
    over.fee ?? 170_000n,
    over.ttl ?? null,
  ];
  if (over.mint !== undefined) body.push(null, null, null, null, null, over.mint); // mint lands at index 9
  return body;
}

describe('decodeCborHex primitives', () => {
  it('round-trips ints, strings, bytes, arrays, maps', () => {
    expect(decodeCborHex(cborHex(42n))).toBe(42n);
    expect(decodeCborHex(cborHex(-7n))).toBe(-7n);
    expect(decodeCborHex(cborHex('MIN'))).toBe('MIN');
    expect(decodeCborHex(cborHex([1n, 2n, 3n]))).toEqual([1n, 2n, 3n]);
    const m = new Map<unknown, unknown>([[0n, 5n]]);
    const decoded = decodeCborHex(cborHex(m));
    expect(decoded).toBeInstanceOf(Map);
    expect((decoded as Map<unknown, unknown>).get(0n)).toBe(5n);
  });
});

describe('parseCardanoTx — bare body', () => {
  it('parses inputs/outputs/fee', () => {
    const p = parseCardanoTx(cborHex(bareBody()));
    expect(p.kind).toBe('bare-body');
    expect(p.inputs).toHaveLength(1);
    expect(p.inputs[0]).toEqual({ txHashHex: '11'.repeat(32), index: 0 });
    expect(p.outputs).toHaveLength(1);
    expect(p.outputs[0].lovelace).toBe(1_000_000n);
    expect(p.outputs[0].address).toBe(ADDR_STR);
    expect(p.outputs[0].address.startsWith('addr1')).toBe(true);
    expect(p.fee).toBe(170_000n);
    expect(p.ttl).toBeNull();
  });

  it('parses ttl when present', () => {
    const p = parseCardanoTx(cborHex(bareBody({ ttl: 55_555n })));
    expect(p.ttl).toBe(55_555n);
  });

  it('falls back to hex for short addresses (<29 bytes)', () => {
    const short = new Uint8Array(28);
    short.fill(2);
    const p = parseCardanoTx(cborHex(bareBody({ outs: [[short, 1n]] })));
    expect(p.outputs[0].address).toBe('02'.repeat(28));
  });
});

describe('parseCardanoTx — multiasset encodings (regression: byte-string unit keys)', () => {
  it('flat map with BYTE-STRING unit keys (real Conway encoding)', () => {
    const value = new Map<unknown, unknown>([[0n, 2_000_000n], [unitBytes(), 500n]]);
    const p = parseCardanoTx(cborHex(bareBody({ outs: [[ADDR, value]] })));
    expect(p.outputs[0].lovelace).toBe(2_000_000n);
    expect(p.outputs[0].assets).toHaveLength(1);
    expect(p.outputs[0].assets[0]).toMatchObject({ unit: TOKEN_UNIT, quantity: 500n, name: 'MIN' });
  });

  it('NESTED multiasset map (Conway value = {0: coin, 1: {unit: qty}})', () => {
    const value = new Map<unknown, unknown>([
      [0n, 1_000_000n],
      [1n, new Map<unknown, unknown>([[unitBytes(), 7n]])],
    ]);
    const p = parseCardanoTx(cborHex(bareBody({ outs: [[ADDR, value]] })));
    expect(p.outputs[0].assets).toHaveLength(1);
    expect(p.outputs[0].assets[0]).toMatchObject({ unit: TOKEN_UNIT, quantity: 7n });
  });

  it('flat map with HEX-TEXT unit keys (legacy tolerance)', () => {
    const value = new Map<unknown, unknown>([[0n, 1_000_000n], [TOKEN_UNIT, 3n]]);
    const p = parseCardanoTx(cborHex(bareBody({ outs: [[ADDR, value]] })));
    expect(p.outputs[0].assets[0]).toMatchObject({ unit: TOKEN_UNIT, quantity: 3n });
  });

  it('legacy array value [lovelace, [unit, qty]]', () => {
    const p = parseCardanoTx(cborHex(bareBody({ outs: [[ADDR, [3_000_000n, [unitBytes(), 9n]]]] })));
    expect(p.outputs[0].lovelace).toBe(3_000_000n);
    expect(p.outputs[0].assets[0]).toMatchObject({ unit: TOKEN_UNIT, quantity: 9n });
  });

  it('mint with byte-string keys, negative quantity = burn', () => {
    const p = parseCardanoTx(cborHex(bareBody({ mint: new Map<unknown, unknown>([[unitBytes(), -5n]]) })));
    expect(p.mint).toEqual([{ unit: TOKEN_UNIT, quantity: -5n }]);
  });
});

describe('parseCardanoTx — full tx + errors', () => {
  it('detects full-tx layout with witness set', () => {
    const full = [bareBody(), new Map<unknown, unknown>([[0n, new Uint8Array(64)]])];
    const p = parseCardanoTx(cborHex(full));
    expect(p.kind).toBe('full-tx');
    expect(p.witnessInfo).toBe('map witness set (1 entries)');
    expect(p.inputs).toHaveLength(1);
  });

  it('rejects non-hex input', () => {
    expect(() => parseCardanoTx('zzzz-not-hex')).toThrow(TypedError);
  });

  it('rejects non-tx CBOR structure', () => {
    expect(() => parseCardanoTx(cborHex([1n, 2n]))).toThrow(/not recognizable|not a Cardano transaction/);
  });

  it('rejects empty transactions', () => {
    expect(() => parseCardanoTx(cborHex(bareBody({ inputs: [], outs: [] })))).toThrow(/no inputs or outputs/);
  });
});

describe('explainTx — human-readable output (the pre-signing safety net)', () => {
  it('explains a basic tx', () => {
    const out = explainTx(cborHex(bareBody()));
    expect(out.parsed.kind).toBe('bare-body');
    expect(out.parsed.feeAda).toBe('0.17');
    expect(out.parsed.inputs).toBe(1);
    expect(out.parsed.outputs).toBe(1);
    expect(out.text).toContain('Fee: 0.17 ADA');
    expect(out.text).toContain('Total out: 1 ADA');
    expect(out.text).toContain(ADDR_STR.slice(0, 12));
    expect(out.text).toContain('agent proposes, you sign');
    expect(out.parsed.outputsDetailed[0].ada).toBe('1');
  });

  it('shows token tickers for multiasset outputs', () => {
    const value = new Map<unknown, unknown>([[0n, 2_000_000n], [unitBytes(), 500n]]);
    const out = explainTx(cborHex(bareBody({ outs: [[ADDR, value]] })));
    const tokens = out.parsed.outputsDetailed[0].tokens;
    expect(tokens).toHaveLength(1);
    expect(tokens[0]).toMatchObject({ unit: TOKEN_UNIT, ticker: 'MIN', quantity: '500' });
    expect(out.text).toContain('MIN');
  });

  it('mentions mints', () => {
    const out = explainTx(cborHex(bareBody({ mint: new Map<unknown, unknown>([[unitBytes(), -5n]]) })));
    expect(out.text).toContain('Mint:');
    expect(out.parsed.mint).toHaveLength(1);
  });

  it('wraps decode failures as VALIDATION with a hint', () => {
    try {
      explainTx('zzzz');
      expect.unreachable('should throw');
    } catch (e) {
      expect(e).toBeInstanceOf(TypedError);
      expect((e as TypedError).code).toBe('VALIDATION');
      expect((e as TypedError).details?.hint).toBeTruthy();
    }
  });
});

// keep bech32 import used (helpers re-export covers usage; this guards API shape)
expect(bech32.decode(ADDR_STR).prefix).toBe('addr');

describe('parseCardanoTx — richer Conway shapes (audit round 3)', () => {
  it('positional body: validity start + reference inputs at documented indices', () => {
    const refHash = new Uint8Array(32);
    refHash.fill(0x22);
    const body: unknown[] = [
      [[hash32(0x11), 0n]],       // 0 inputs
      [[ADDR, 1_000_000n]],        // 1 outputs
      170_000n,                    // 2 fee
      null,                        // 3 ttl
      null, null, null, null,      // 4-7 certs/withdrawals/update/adhash
      555_000n,                    // 8 validity start
      null,                        // 9 mint
      null, null,                  // 10-11
      [[refHash, 1n]],             // 12 reference inputs (parser contract)
    ];
    const p = parseCardanoTx(cborHex(body));
    expect(p.validityStart).toBe(555_000n);
    expect(p.referenceInputs).toHaveLength(1);
    expect(p.referenceInputs[0]).toMatchObject({ index: 1 });
  });

  it('map-bodied tx (Conway ledger encoding) + byte-key mint burn', () => {
    const body = new Map<unknown, unknown>([
      [0n, [[hash32(0x11), 0n]]],
      [1n, [[ADDR, 2_000_000n]]],
      [2n, 200_000n],
      [3n, 999n],
      [8n, 500n],
      [9n, new Map([[unitBytes(), -3n]])],
    ]);
    const p = parseCardanoTx(cborHex([body, new Map([[0n, new Uint8Array(64)]])]));
    expect(p.kind).toBe('full-tx');
    expect(p.fee).toBe(200_000n);
    expect(p.ttl).toBe(999n);
    expect(p.validityStart).toBe(500n);
    expect(p.mint).toEqual([{ unit: TOKEN_UNIT, quantity: -3n }]);
    expect(p.outputs[0]?.lovelace).toBe(2_000_000n);
    expect(p.extraFields).toHaveLength(0);
  });

  it('multi-unit output: two byte-string units with printable tickers', () => {
    const unitAdaName = unitBytes('b'.repeat(56), '414441');
    const value = new Map<unknown, unknown>([
      [0n, 1_000_000n],
      [unitBytes(), 500n],        // MIN
      [unitAdaName, 7n],          // token named "ADA"
    ]);
    const hex = cborHex(bareBody({ outs: [[ADDR, value]] }));
    const p = parseCardanoTx(hex);
    const assets = p.outputs[0]?.assets ?? [];
    expect(assets).toHaveLength(2);
    expect(assets[0]).toMatchObject({ unit: TOKEN_UNIT, quantity: 500n, name: 'MIN' });
    expect(assets[1].name).toBe('ADA');
    const out = explainTx(hex);
    expect(out.parsed.outputsDetailed[0]?.tokens).toHaveLength(2);
  });

  it('explain surfaces validity start and reference inputs', () => {
    const refHash = new Uint8Array(32);
    refHash.fill(0x33);
    const body: unknown[] = [
      [[hash32(0x11), 0n]], [[ADDR, 1_000_000n]], 170_000n, null,
      null, null, null, null, 555_000n, null, null, null, [[refHash, 0n]],
    ];
    const out = explainTx(cborHex(body));
    expect(out.text).toContain('Validity start: slot 555000');
    expect(out.text).toContain('Reference inputs: 1');
    expect(out.parsed.validityStartSlot).toBe('555000');
  });
});