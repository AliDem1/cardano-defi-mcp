import { describe, expect, it } from 'vitest';
import { bech32 } from 'bech32';
import { koiosUtxoToCborHex, type KoiosUtxoLike } from '../../src/util/cbor-encode.js';
import { decodeCborHex, type CborValue } from '../../src/util/cbor.js';

const REAL = 'addr1q93su7and78v4w5m26dwc5egrl94mmdey34anjrr3xkqlt2a6yxtx4gh79ja2fxk2uacvdqcl9lrvsnl5hfhr98kgkvqp7l4z5';
const ADDR_BYTES = Buffer.from(bech32.fromWords(bech32.decode(REAL, 120).words));
const TX_HASH = 'a6aced9163b0eda8cf94a1c66a5474075d5a650b8a5c688acf22ca1c415d605b';
const POLICY = '0691b2fecca1ac4f53cb6dfb00b7013e561d1f34403b957cbb5af1fa';
const NAME_HEX = '4e49474854'; // "MIN"

function baseUtxo(overrides: Partial<KoiosUtxoLike> = {}): KoiosUtxoLike {
  return {
    tx_hash: TX_HASH,
    tx_index: 2,
    address: REAL,
    value: '1202490',
    datum_hash: null,
    inline_datum: null,
    reference_script: null,
    asset_list: null,
    ...overrides,
  };
}

function asArray(v: CborValue): CborValue[] {
  expect(Array.isArray(v)).toBe(true);
  return v as CborValue[];
}
function asMap(v: CborValue): Map<CborValue, CborValue> {
  expect(v).toBeInstanceOf(Map);
  return v as Map<CborValue, CborValue>;
}
const bytesToHex = (v: CborValue): string => Buffer.from(v as Uint8Array).toString('hex');
const findByBytes = (m: Map<CborValue, CborValue>, hex: string): CborValue | undefined =>
  [...m.entries()].find(([k]) => k instanceof Uint8Array && Buffer.from(k).toString('hex') === hex)?.[1];

describe('koiosUtxoToCborHex', () => {
  it('encodes a lovelace-only UTxO as [input, [address, coin, null, null]]', () => {
    const hex = koiosUtxoToCborHex(baseUtxo(), ADDR_BYTES);
    const [input, output] = asArray(decodeCborHex(hex));
    const [hash, index] = asArray(input);
    expect(bytesToHex(hash)).toBe(TX_HASH);
    expect(index).toBe(2n);
    const [addr, value, datum, scriptRef] = asArray(output);
    expect(bytesToHex(addr)).toBe(Buffer.from(ADDR_BYTES).toString('hex'));
    expect(value).toBe(1202490n);
    expect(datum).toBeNull();
    expect(scriptRef).toBeNull();
  });

  it('encodes native assets in the integer-keyed {0: coin, 1: multiasset} Value form', () => {
    const hex = koiosUtxoToCborHex(baseUtxo({
      asset_list: [{ policy_id: POLICY, asset_name: NAME_HEX, quantity: '2866410178' }],
    }), ADDR_BYTES);
    const [, output] = asArray(decodeCborHex(hex));
    const value = asMap(asArray(output)[1]);
    expect(value.get(0n)).toBe(1202490n); // coin
    const multiasset = asMap(value.get(1n)!);
    const inner = asMap(findByBytes(multiasset, POLICY)!);
    expect(inner.get(Buffer.from(NAME_HEX, 'hex')) ?? findByBytes(inner, NAME_HEX)).toBe(2866410178n);
  });

  it('encodes datum_hash as [1, hash] and inline_datum as [2, bytes]', () => {
    const hash = koiosUtxoToCborHex(baseUtxo({ datum_hash: '04ca6c7c69a6612d0bbd472f0ffb2a71b2973b161a6fe85dbac249ad7d16fc75' }), ADDR_BYTES);
    const [, out1] = asArray(decodeCborHex(hash));
    const datum1 = asArray(asArray(out1)[2]);
    expect(datum1[0]).toBe(1n);
    expect(bytesToHex(datum1[1])).toBe('04ca6c7c69a6612d0bbd472f0ffb2a71b2973b161a6fe85dbac249ad7d16fc75');

    const inline = koiosUtxoToCborHex(baseUtxo({ inline_datum: 'a1' }), ADDR_BYTES);
    const [, out2] = asArray(decodeCborHex(inline));
    const datum2 = asArray(asArray(out2)[2]);
    expect(datum2[0]).toBe(2n);
    expect(bytesToHex(datum2[1])).toBe('a1');
  });

  it('encodes a reference script as [hash, index]', () => {
    const hex = koiosUtxoToCborHex(baseUtxo({
      reference_script: { hash: '11'.repeat(32), index: 3 },
    }), ADDR_BYTES);
    const [, out] = asArray(decodeCborHex(hex));
    const scriptRef = asArray(asArray(out)[3]);
    expect(bytesToHex(scriptRef[0])).toBe('11'.repeat(32));
    expect(scriptRef[1]).toBe(3n);
  });

  it('decoder: uint32 >= 2^31 and uint64 with high low-word decode unsigned', () => {
    // 0x1a + 4-byte big-endian 2866410178 (0xAAD9F2C2) — previously decoded as negative
    expect(decodeCborHex('1aaad9f2c2')).toBe(2866410178n);
    // 0x1b + 8-byte 0x0000000100000001 (2^32 + 1) — low word 1, high word 1
    expect(decodeCborHex('1b0000000100000001')).toBe(4294967297n);
    // 0x1b + 8-byte 0xFFFFFFFFFFFFFFFF (max uint64)
    expect(decodeCborHex('1bffffffffffffffff')).toBe(18446744073709551615n);
  });

  it('produces even-length lowercase hex', () => {
    const hex = koiosUtxoToCborHex(baseUtxo(), ADDR_BYTES);
    expect(hex).toMatch(/^[0-9a-f]+$/);
    expect(hex.length % 2).toBe(0);
  });
});
