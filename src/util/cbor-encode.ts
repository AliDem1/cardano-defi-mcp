/**
 * Minimal CBOR encoder — only what UTxO construction needs (uint, bytes, text,
 * array, map, null). Used to turn Koios `address_utxos` records into the hex
 * TransactionUnspentOutput strings that `walletApi.getUtxos()` returns and that
 * Liqwid's builders expect (round 13: `utxos` must be hex CBOR, not "txHash#index").
 *
 * TransactionUnspentOutput = [ TransactionInput, TransactionOutput ]
 *   TransactionInput  = [ tx_hash bytes, tx_index ]
 *   TransactionOutput = [ address bytes, Value, DatumOption, ScriptRefOption ]
 * Value (PlutusData form): bare uint for lovelace-only; otherwise an
 * integer-keyed map { 0: coin, 1: { policy_id_bytes: { asset_name_bytes: qty } } }.
 * DatumOption: None → 0xf6 · DatumHash → [1, hash] · InlineDatum → [2, datum].
 * ScriptRefOption: None → 0xf6 · ScriptRef → [hash, index].
 */
export type CborEnc = Uint8Array;

export function encUint(n: bigint | number): CborEnc {
  const v = BigInt(n);
  if (v < 0n) throw new RangeError('encUint: negative value');
  if (v < 24n) return new Uint8Array([Number(v)]);
  if (v < 256n) return new Uint8Array([0x18, Number(v)]);
  if (v < 65536n) { const b = new Uint8Array(3); b[0] = 0x19; b[1] = Number(v >> 8n); b[2] = Number(v & 0xffn); return b; }
  if (v < 4294967296n) { const b = new Uint8Array(5); b[0] = 0x1a; b[1] = Number(v >> 24n); b[2] = Number((v >> 16n) & 0xffn); b[3] = Number((v >> 8n) & 0xffn); b[4] = Number(v & 0xffn); return b; }
  const b = new Uint8Array(9); b[0] = 0x1b;
  let t = v;
  for (let i = 8; i >= 1; i--) { b[i] = Number(t & 0xffn); t >>= 8n; }
  return b;
}

export function encBytes(buf: Uint8Array): CborEnc {
  const len = buf.length;
  if (len < 24) return concat(new Uint8Array([0x40 + len]), buf);
  if (len < 256) return concat(new Uint8Array([0x58, len]), buf);
  const h = new Uint8Array(3); h[0] = 0x59; h[1] = (len >> 8) & 0xff; h[2] = len & 0xff;
  return concat(h, buf);
}

export function encText(str: string): CborEnc {
  const buf = new TextEncoder().encode(str);
  const len = buf.length;
  if (len < 24) return concat(new Uint8Array([0x60 + len]), buf);
  if (len < 256) return concat(new Uint8Array([0x78, len]), buf);
  const h = new Uint8Array(3); h[0] = 0x79; h[1] = (len >> 8) & 0xff; h[2] = len & 0xff;
  return concat(h, buf);
}

export function encArray(items: CborEnc[]): CborEnc {
  const len = items.length;
  const head = len < 24 ? new Uint8Array([0x80 + len]) : new Uint8Array([0x98, len]);
  return concat(head, ...items);
}

export function encMap(entries: Array<[CborEnc, CborEnc]>): CborEnc {
  const len = entries.length;
  const head = len < 24 ? new Uint8Array([0xa0 + len]) : new Uint8Array([0xb8, len]);
  const parts: CborEnc[] = [];
  for (const [k, v] of entries) parts.push(k, v);
  return concat(head, ...parts);
}

export const CBOR_NULL: CborEnc = new Uint8Array([0xf6]);

function concat(...bufs: Uint8Array[]): Uint8Array {
  const total = bufs.reduce((a, b) => a + b.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const b of bufs) { out.set(b, off); off += b.length; }
  return out;
}

const hexToBytes = (hex: string): Uint8Array => {
  if (hex.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(hex)) throw new Error(`invalid hex: ${hex.slice(0, 20)}`);
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
};

/** Subset of Koios `address_utxos` records used for UTxO encoding. */
export interface KoiosUtxoLike {
  tx_hash: string;
  tx_index: number;
  address: string;
  value: string | number;
  datum_hash?: string | null;
  inline_datum?: string | null;
  reference_script?: { hash?: string; script_hash?: string; index?: number } | string | null;
  asset_list?: Array<{ policy_id: string; asset_name: string; quantity: string | number }> | null;
}

/** Encode one Koios UTxO record as hex TransactionUnspentOutput CBOR. */
export function koiosUtxoToCborHex(utxo: KoiosUtxoLike, addressBytes: Uint8Array): string {
  const native = utxo.asset_list ?? [];
  let value: CborEnc;
  if (native.length === 0) {
    value = encUint(BigInt(utxo.value));
  } else {
    const byPolicy = new Map<string, Map<string, bigint>>();
    for (const a of native) {
      if (!byPolicy.has(a.policy_id)) byPolicy.set(a.policy_id, new Map());
      byPolicy.get(a.policy_id)!.set(a.asset_name, BigInt(a.quantity));
    }
    const multiasset = encMap(
      [...byPolicy.entries()].map(([pid, inner]) => [
        encBytes(hexToBytes(pid)),
        encMap([...inner.entries()].map(([name, qty]) => [encBytes(hexToBytes(name)), encUint(qty)])),
      ]),
    );
    value = encMap([[encUint(0), encUint(BigInt(utxo.value))], [encUint(1), multiasset]]);
  }

  let datum: CborEnc;
  if (utxo.inline_datum) datum = encArray([encUint(2), encBytes(hexToBytes(utxo.inline_datum))]);
  else if (utxo.datum_hash) datum = encArray([encUint(1), encBytes(hexToBytes(utxo.datum_hash))]);
  else datum = CBOR_NULL;

  let scriptRef: CborEnc = CBOR_NULL;
  const rs = utxo.reference_script;
  if (typeof rs === 'string' && rs.length > 0) {
    scriptRef = encArray([encBytes(hexToBytes(rs)), encUint(0)]);
  } else if (rs && typeof rs === 'object') {
    const hash = rs.hash ?? rs.script_hash ?? '';
    if (hash) scriptRef = encArray([encBytes(hexToBytes(hash)), encUint(rs.index ?? 0)]);
  }

  const input = encArray([encBytes(hexToBytes(utxo.tx_hash)), encUint(utxo.tx_index)]);
  const output = encArray([encBytes(addressBytes), value, datum, scriptRef]);
  return Buffer.from(encArray([input, output])).toString('hex');
}
