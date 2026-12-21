/**
 * Minimal, defensive CBOR decoder + Cardano transaction parser for `explain_transaction`.
 *
 * Best-effort by design: unexpected structure yields partial results + warnings
 * (the provenance/honesty rule of docs/03 §4.1). This is NOT a full ledger
 * serializer — production signing/simulation upgrades will use Evolution/Mesh
 * (decision D16, docs/03 §12). Handles:
 *  - full tx arrays:  [body, witnessSet, ...extras]
 *  - bare bodies:     [inputs, outputs, fee, ttl, ...]  (positional, Babbage layout)
 *  - map-bodied txs:  {0: inputs, 1: outputs, 2: fee, ...} (field-number maps)
 */
import { bech32 } from 'bech32';
import { TypedError } from './errors.js';
import { bytesToHex, hexToBytes, hexToPrintable, splitTokenId } from './amounts.js';

export type CborValue =
  | number
  | bigint
  | string
  | Uint8Array
  | boolean
  | null
  | CborValue[]
  | Map<CborValue, CborValue>;

const MAX_DEPTH = 24;
const MAX_BYTES = 32 * 1024 * 1024;

// `ai` = additional-info indicator (dispatch); `arg` = the argument value itself
// (length / integer / float bit pattern). Keeping them separate fixes uint64
// precision (>2^53 needs BigInt) and makes float branches reachable (round 13).
function readHead(buf: Uint8Array, pos: number): { major: number; ai: number; arg: number | bigint; next: number; indefinite: boolean } {
  if (pos >= buf.length) throw new TypedError('VALIDATION', 'CBOR: unexpected end of input');
  const ib = buf[pos]!;
  const major = ib >> 5;
  const ai = ib & 0x1f;
  let arg: number | bigint = ai;
  let next = pos + 1;
  let indefinite = false;
  if (ai < 24) arg = ai;
  else if (ai === 24) { arg = buf[next]!; next += 1; }
  else if (ai === 25) { arg = (buf[next]! << 8) | buf[next + 1]!; next += 2; }
  else if (ai === 26) { arg = buf[next]! * 16777216 + (buf[next + 1]! << 16) + (buf[next + 2]! << 8) + buf[next + 3]!; next += 4; } // unsigned: `<< 24` overflows signed for >= 2^31 (round 13)
  else if (ai === 27) {
    arg = (BigInt(buf[next]!) << 56n) | (BigInt(buf[next + 1]!) << 48n) | (BigInt(buf[next + 2]!) << 40n)
      | (BigInt(buf[next + 3]!) << 32n) | (BigInt(buf[next + 4]!) << 24n) | (BigInt(buf[next + 5]!) << 16n)
      | (BigInt(buf[next + 6]!) << 8n) | BigInt(buf[next + 7]!);
    next += 8;
  } else if (ai === 31) { indefinite = true; arg = -1; }
  else throw new TypedError('VALIDATION', `CBOR: unsupported additional info ${ai}`);
  return { major, ai, arg, next, indefinite };
}

function decodeAt(buf: Uint8Array, pos: number, depth: number): { value: CborValue; next: number } {
  if (depth > MAX_DEPTH) throw new TypedError('VALIDATION', 'CBOR: max depth exceeded');
  const { major, ai, arg, next, indefinite } = readHead(buf, pos);
  const len = typeof arg === 'bigint' ? Number(arg) : arg; // lengths/counts are never ai=27 in practice
  switch (major) {
    case 0:
      return { value: typeof arg === 'bigint' ? arg : BigInt(arg), next };
    case 1:
      return { value: -1n - (typeof arg === 'bigint' ? arg : BigInt(arg)), next };
    case 2:
    case 3: {
      if (indefinite) {
        // Same-major chunks until the 0xFF break
        let scan = next;
        const parts: Uint8Array[] = [];
        while (scan < buf.length) {
          if (buf[scan] === 0xff) { scan += 1; break; }
          const head = readHead(buf, scan);
          if (head.major !== major) throw new TypedError('VALIDATION', 'CBOR: mixed chunk types in indefinite string');
          if (head.indefinite) throw new TypedError('VALIDATION', 'CBOR: nested indefinite length not allowed');
          const chunkEnd = head.next + Number(head.arg);
          if (chunkEnd > buf.length) throw new TypedError('VALIDATION', 'CBOR: truncated chunk');
          parts.push(buf.slice(head.next, chunkEnd));
          scan = chunkEnd;
        }
        const total = parts.reduce((a, p) => a + p.length, 0);
        if (total > MAX_BYTES) throw new TypedError('VALIDATION', 'CBOR: string too large');
        const merged = new Uint8Array(total);
        let o = 0;
        for (const p of parts) { merged.set(p, o); o += p.length; }
        if (major === 2) return { value: merged, next: scan };
        return { value: new TextDecoder().decode(merged), next: scan };
      }
      if (len > MAX_BYTES) throw new TypedError('VALIDATION', 'CBOR: length too large');
      if (next + len > buf.length) throw new TypedError('VALIDATION', 'CBOR: truncated');
      if (major === 2) return { value: buf.slice(next, next + len), next: next + len };
      return { value: new TextDecoder().decode(buf.slice(next, next + len)), next: next + len };
    }
    case 4: {
      const arr: CborValue[] = [];
      let p = next;
      if (indefinite) {
        while (buf[p] !== 0xff) { const r = decodeAt(buf, p, depth + 1); arr.push(r.value); p = r.next; }
        return { value: arr, next: p + 1 };
      }
      for (let i = 0; i < len; i++) { const r = decodeAt(buf, p, depth + 1); arr.push(r.value); p = r.next; }
      return { value: arr, next: p };
    }
    case 5: {
      const map = new Map<CborValue, CborValue>();
      let p = next;
      if (indefinite) {
        while (buf[p] !== 0xff) {
          const k = decodeAt(buf, p, depth + 1); p = k.next;
          const v = decodeAt(buf, p, depth + 1); p = v.next;
          map.set(k.value, v.value);
        }
        return { value: map, next: p + 1 };
      }
      for (let i = 0; i < len; i++) {
        const k = decodeAt(buf, p, depth + 1); p = k.next;
        const v = decodeAt(buf, p, depth + 1); p = v.next;
        map.set(k.value, v.value);
      }
      return { value: map, next: p };
    }
    case 6: {
      // tag: skip the tag number, decode content (handles tag-24 CBOR-encoding etc. as raw)
      const inner = decodeAt(buf, next, depth + 1);
      return { value: inner.value, next: inner.next };
    }
    case 7: {
      if (indefinite) {
        // simple-value break — best effort: null, skip the break byte if present
        const nn = buf[next] === 0xff ? next + 1 : next;
        return { value: null, next: nn };
      }
      if (ai === 20) return { value: false, next };
      if (ai === 21) return { value: true, next };
      if (ai === 22 || ai === 23) return { value: null, next }; // null / undefined
      if (ai === 25) {
        // float16 (bits are the argument bytes at pos+1)
        const bits = (buf[pos + 1]! << 8) | buf[pos + 2]!;
        const sign = bits & 0x8000 ? -1 : 1;
        const exp = (bits >> 10) & 0x1f;
        const frac = bits & 0x3ff;
        let val: number;
        if (exp === 0) val = sign * frac * 2 ** -24;
        else if (exp === 0x1f) val = frac !== 0 ? NaN : sign * Infinity;
        else val = sign * (frac + 1024) * 2 ** (exp - 25);
        return { value: val, next };
      }
      if (ai === 26) {
        const dv = new DataView(buf.buffer, buf.byteOffset + pos + 1, 4);
        return { value: dv.getFloat32(0), next };
      }
      if (ai === 27) {
        const dv = new DataView(buf.buffer, buf.byteOffset + pos + 1, 8);
        return { value: dv.getFloat64(0), next };
      }
      return { value: `simple(${ai})`, next };
    }
    default:
      throw new TypedError('VALIDATION', `CBOR: unknown major type ${major}`);
  }
}

/** Decode a CBOR hex string into a value tree. */
export function decodeCborHex(hex: string): CborValue {
  const bytes = hexToBytes(hex.replace(/^0x/, ''));
  return decodeCbor(bytes);
}

export function decodeCbor(bytes: Uint8Array): CborValue {
  const { value } = decodeAt(bytes, 0, 0);
  return value;
}

// ---------------------------------------------------------------------------
// Cardano tx parsing (best effort)
// ---------------------------------------------------------------------------

export interface TxOutput {
  address: string;          // bech32 when decodable, else hex
  addressHex: string;
  lovelace: bigint | null;
  assets: { unit: string; policy: string; nameHex: string; name: string | null; quantity: bigint }[];
}

export interface TxInput { txHashHex: string; index: number | null }

export interface ParsedTx {
  kind: 'full-tx' | 'bare-body';
  inputs: TxInput[];
  outputs: TxOutput[];
  fee: bigint | null;
  ttl: bigint | null;
  validityStart: bigint | null;
  mint: { unit: string; quantity: bigint }[] | null;
  referenceInputs: TxInput[];
  witnessInfo: string | null;
  extraFields: string[];
  warnings: string[];
}

function toBytes(v: CborValue): Uint8Array | null {
  if (v instanceof Uint8Array) return v;
  if (typeof v === 'string' && /^[0-9a-f]+$/i.test(v) && v.length % 2 === 0) {
    try { return hexToBytes(v); } catch { return null; }
  }
  return null;
}

function toBigInt(v: CborValue): bigint | null {
  if (typeof v === 'bigint') return v;
  if (typeof v === 'number' && Number.isSafeInteger(v)) return BigInt(v);
  return null;
}

/** CIP-19: header byte → bech32 hrp. Types: 0/1 payment/script-enterprise, 2/3 base, 4/5 pointer, 6/7 bridge, 14/15 reward. */
function addressFromBytes(b: Uint8Array): string {
  if (b.length < 29) return bytesToHex(b);
  const header = b[0]!;
  const type = header >> 4;
  const testnet = ((header >> 3) & 1) === 1;
  let hrp: string;
  if (type === 14 || type === 15) hrp = testnet ? 'stake_test' : 'stake';
  else if (type >= 0 && type <= 7) hrp = testnet ? 'addr_test' : 'addr';
  else return bytesToHex(b);
  try {
    const words = bech32.toWords(b);
    // bech32's default 90-char limit rejects real base addresses (103 chars) — same
    // round-13 finding as ChainAdapter.validateAddress.
    return bech32.encode(hrp, words, 120);
  } catch {
    return bytesToHex(b);
  }
}

/** Unit key → normalized hex: accepts 56+ hex-char TEXT, or BYTE STRINGS (real Conway encoding). */
function unitFromKey(k: CborValue): string | null {
  if (typeof k === 'string' && /^[0-9a-f]{56}/i.test(k)) return k.toLowerCase();
  if (k instanceof Uint8Array && k.length >= 28) return bytesToHex(k);
  return null;
}

function parseValue(v: CborValue, warnings: string[]): { lovelace: bigint | null; assets: TxOutput['assets'] } {
  let lovelace: bigint | null = null;
  const assets: TxOutput['assets'] = [];
  if (typeof v === 'bigint' || typeof v === 'number') {
    lovelace = toBigInt(v);
  } else if (v instanceof Map) {
    const addUnit = (unit: string, val: CborValue): void => {
      const q = toBigInt(val);
      const parts = splitTokenId(unit);
      if (q !== null && parts) {
        assets.push({ unit, policy: parts.policy, nameHex: parts.nameHex, name: parts.nameHex ? hexToPrintable(parts.nameHex) : null, quantity: q });
      }
    };
    for (const [k, val] of v) {
      if (typeof k === 'bigint' && k === 0n) { lovelace = toBigInt(val); continue; }
      if (typeof k === 'bigint' && k === 1n && val instanceof Map) {
        // nested multiasset map (Conway value = {0: coin, 1: {unit: qty}})
        for (const [k2, v2] of val) {
          const u = unitFromKey(k2);
          if (u) addUnit(u, v2);
        }
        continue;
      }
      const unit = unitFromKey(k);
      if (unit) addUnit(unit, val);
    }
    if (lovelace === null && !v.has(0n)) warnings.push('output value map without lovelace key');
  } else if (Array.isArray(v) && v.length >= 1) {
    // legacy encoding: [lovelace, [unit, qty], ...]
    lovelace = toBigInt(v[0]!);
    for (const item of v.slice(1)) {
      if (Array.isArray(item) && item.length === 2) {
        const unitB = toBytes(item[0] as CborValue);
        const q = toBigInt(item[1] as CborValue);
        if (unitB && q !== null) {
          const unit = bytesToHex(unitB);
          const parts = splitTokenId(unit);
          assets.push({ unit, policy: parts?.policy ?? '', nameHex: parts?.nameHex ?? '', name: parts?.nameHex ? hexToPrintable(parts.nameHex) : null, quantity: q });
        }
      }
    }
  } else {
    warnings.push('unrecognized tx output value shape');
  }
  return { lovelace, assets };
}

function parseOutput(v: CborValue, warnings: string[]): TxOutput | null {
  // Conway map-form output: {0: address, 1: value, 2?: datum, 3?: script_ref} (round 13: Liqwid builders emit this)
  if (v instanceof Map) {
    const addrB = toBytes(v.get(0n) as CborValue) ?? (typeof v.get(0) === 'string' ? hexToBytesSafe(v.get(0) as string) : null);
    if (!addrB) { warnings.push('unrecognized tx output shape (map form, no address)'); return null; }
    const { lovelace, assets } = parseValue(v.get(1n) as CborValue, warnings);
    return { address: addressFromBytes(addrB), addressHex: bytesToHex(addrB), lovelace, assets };
  }
  if (Array.isArray(v) && v.length >= 2) {
    const addrB = toBytes(v[0] as CborValue) ?? (typeof v[0] === 'string' ? hexToBytesSafe(v[0]) : null);
    const { lovelace, assets } = parseValue(v[1] as CborValue, warnings);
    return {
      address: addrB ? addressFromBytes(addrB) : String(v[0]),
      addressHex: addrB ? bytesToHex(addrB) : '',
      lovelace,
      assets,
    };
  }
  warnings.push('unrecognized tx output shape');
  return null;
}

function hexToBytesSafe(hex: string): Uint8Array | null {
  try { return hexToBytes(hex); } catch { return null; }
}

function parseInputSet(v: CborValue, warnings: string[]): TxInput[] {
  const out: TxInput[] = [];
  if (!Array.isArray(v)) { warnings.push('input set is not an array'); return out; }
  for (const item of v) {
    if (Array.isArray(item) && item.length >= 2) {
      const h = toBytes(item[0] as CborValue);
      const idx = toBigInt(item[1] as CborValue);
      out.push({ txHashHex: h ? bytesToHex(h) : String(item[0]), index: idx !== null ? Number(idx) : null });
    } else if (item instanceof Map) {
      const h = toBytes((item.get(0n) ?? item.get(1)) as CborValue);
      const idx = toBigInt((item.get(1n) ?? item.get(0)) as CborValue);
      out.push({ txHashHex: h ? bytesToHex(h) : '?', index: idx !== null ? Number(idx) : null });
    } else {
      warnings.push('unrecognized tx_in shape');
    }
  }
  return out;
}

function mapGet(m: Map<CborValue, CborValue>, key: bigint): CborValue | undefined {
  return m.get(key);
}

/**
 * Parse a Cardano transaction CBOR (hex). Accepts full tx arrays and bare bodies.
 * Throws TypedError('VALIDATION') only when nothing tx-like can be identified.
 */
export function parseCardanoTx(txHex: string): ParsedTx {
  const warnings: string[] = [];
  let top: CborValue;
  try {
    top = decodeCborHex(txHex);
  } catch (e) {
    throw new TypedError('VALIDATION', `Could not decode CBOR: ${(e as Error).message}`);
  }
  if (!Array.isArray(top) && !(top instanceof Map)) {
    throw new TypedError('VALIDATION', 'CBOR root is not an array/map — not a Cardano transaction');
  }

  let body: CborValue;
  let witnessInfo: string | null = null;
  let kind: ParsedTx['kind'] = 'bare-body';

  const looksLikeBody = (v: CborValue): boolean => {
    if (Array.isArray(v)) return v.length >= 3 && Array.isArray(v[0]) && Array.isArray(v[1]);
    if (v instanceof Map) return v.has(0n) && v.has(1n);
    return false;
  };

  if (Array.isArray(top) && top.length >= 2 && looksLikeBody(top[0] as CborValue)) {
    body = top[0] as CborValue;
    kind = 'full-tx';
    const w = top[1];
    if (Array.isArray(w)) witnessInfo = `${w.length} witness item(s)`;
    else if (w instanceof Map) witnessInfo = `map witness set (${w.size} entries)`;
    if (top.length > 2) warnings.push(`${top.length - 2} extra top-level element(s) (aux data?)`);
  } else if (looksLikeBody(top)) {
    body = top;
  } else {
    throw new TypedError('VALIDATION', 'CBOR structure not recognizable as a Cardano transaction (body/witness layout unknown)');
  }

  const parsed: ParsedTx = {
    kind, inputs: [], outputs: [], fee: null, ttl: null, validityStart: null,
    mint: null, referenceInputs: [], witnessInfo, extraFields: [], warnings,
  };

  if (Array.isArray(body)) {
    // Positional Babbage/Conway layout: 0 inputs, 1 outputs, 2 fee, 3 ttl, 4 certs, 5 withdrawals, 6 update, 7 ad_hash, 8 validity_start, 9 mint, ...
    parsed.inputs = parseInputSet((body[0] ?? []) as CborValue, warnings);
    const outs = Array.isArray(body[1]) ? (body[1] as CborValue[]) : [];
    for (const o of outs) { const po = parseOutput(o, warnings); if (po) parsed.outputs.push(po); }
    const fee = toBigInt((body[2] ?? null) as CborValue); if (fee !== null) parsed.fee = fee;
    const ttl = toBigInt((body[3] ?? null) as CborValue); if (ttl !== null) parsed.ttl = ttl;
    const vs = toBigInt((body[8] ?? null) as CborValue); if (vs !== null) parsed.validityStart = vs;
    if (body.length > 9) {
      const mintV = body[9];
      if (mintV instanceof Map || Array.isArray(mintV)) parsed.mint = parseMint(mintV as CborValue, warnings);
      for (let i = 10; i < body.length; i++) parsed.extraFields.push(`body[${i}]`);
      if (body.length >= 13 && Array.isArray(body[12])) parsed.referenceInputs = parseInputSet(body[12] as CborValue, warnings);
    }
  } else if (body instanceof Map) {
    // Field-number map layout (Conway ledger encoding)
    const ins = mapGet(body, 0n); const outs = mapGet(body, 1n); const fee = mapGet(body, 2n);
    const ttl = mapGet(body, 3n); const vs = mapGet(body, 8n); const mint = mapGet(body, 9n);
    const coll = mapGet(body, 16n); const refs = mapGet(body, 17n);
    if (ins !== undefined) parsed.inputs = parseInputSet(ins, warnings);
    if (Array.isArray(outs)) for (const o of outs) { const po = parseOutput(o, warnings); if (po) parsed.outputs.push(po); }
    const fb = toBigInt((fee ?? null) as CborValue); if (fb !== null) parsed.fee = fb;
    const tb = toBigInt((ttl ?? null) as CborValue); if (tb !== null) parsed.ttl = tb;
    const vb = toBigInt((vs ?? null) as CborValue); if (vb !== null) parsed.validityStart = vb;
    if (mint !== undefined) parsed.mint = parseMint(mint, warnings);
    if (Array.isArray(refs)) parsed.referenceInputs = parseInputSet(refs, warnings);
    void coll;
    for (const [k] of body) {
      if (typeof k === 'bigint' && k > 3n && ![8n, 9n, 16n, 17n].includes(k)) parsed.extraFields.push(`field ${k}`);
    }
  }

  if (parsed.outputs.length === 0 && parsed.inputs.length === 0) {
    throw new TypedError('VALIDATION', 'Parsed transaction contains no inputs or outputs');
  }
  return parsed;
}

function parseMint(v: CborValue, warnings: string[]): { unit: string; quantity: bigint }[] | null {
  const out: { unit: string; quantity: bigint }[] = [];
  if (v instanceof Map) {
    for (const [k, val] of v) {
      const q = toBigInt(val);
      const unit = unitFromKey(k);
      if (unit && q !== null) out.push({ unit, quantity: q });
    }
    return out.length ? out : null;
  }
  if (Array.isArray(v)) {
    for (const item of v) {
      if (Array.isArray(item) && item.length === 2) {
        const b = toBytes(item[0] as CborValue); const q = toBigInt(item[1] as CborValue);
        if (b && q !== null) out.push({ unit: bytesToHex(b), quantity: q });
      }
    }
    return out.length ? out : null;
  }
  warnings.push('unrecognized mint shape');
  return null;
}