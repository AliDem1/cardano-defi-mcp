/**
 * Shared test helpers: fixture loading, fetch mocking, mini CBOR encoder,
 * address construction, tmp dirs. Not a test file (vitest include is *.test.ts).
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bech32 } from 'bech32';
import { vi } from 'vitest';
import { bytesToHex } from '../src/util/amounts.js';

// ---------------------------------------------------------------- fixtures

export interface FixtureDoc {
  source: string;
  method: string;
  url: string;
  recordedAt: string;
  status: 'ok' | 'error';
  response?: unknown;
  error?: { code: string; message: string; details?: Record<string, unknown> };
  note?: string;
  request?: unknown;
}

export const FIXTURES_DIR = join(process.cwd(), 'test', 'fixtures');

export function loadFixture(adapter: string, name: string): FixtureDoc {
  return JSON.parse(readFileSync(join(FIXTURES_DIR, adapter, `${name}.json`), 'utf8')) as FixtureDoc;
}

/** Unwrap either fixture response shape: {httpStatus, body} wrapper or the direct payload. */
export function responseBody<T>(doc: FixtureDoc): T {
  const r = doc.response as unknown;
  if (r && typeof r === 'object' && !Array.isArray(r) && 'httpStatus' in r && 'body' in r) {
    return (r as { body: T }).body;
  }
  return doc.response as T;
}

/** Unwrap the recorder's CAP truncation wrapper ({__truncated, totalItems, items}). */
export function untruncate<T>(v: unknown): T[] {
  if (v && typeof v === 'object' && '__truncated' in (v as Record<string, unknown>)) {
    return ((v as { items?: T[] }).items ?? []) as T[];
  }
  return Array.isArray(v) ? (v as T[]) : [];
}

// ---------------------------------------------------------------- addresses

export function addrBech32(
  bytes: Uint8Array,
  hrp: 'addr' | 'addr_test' | 'stake' | 'stake_test' = 'addr',
): string {
  return bech32.encode(hrp, bech32.toWords(bytes));
}

/** 29-byte address payload: CIP-19 header byte + 28-byte credential. */
export function addressBytes(header = 0x00): Uint8Array {
  const b = new Uint8Array(29);
  b[0] = header;
  return b;
}

export function dummyAddress(): string {
  return addrBech32(addressBytes(0x00), 'addr');
}

export function testnetPaymentAddress(): string {
  return addrBech32(addressBytes(0x08), 'addr_test');
}

export function stakeAddress(): string {
  return addrBech32(addressBytes(0xe0), 'stake');
}

// ---------------------------------------------------------------- tmp dirs

const createdDirs: string[] = [];

export function tmpDir(prefix = 'cdmcp-test-'): string {
  const d = mkdtempSync(join(tmpdir(), prefix));
  createdDirs.push(d);
  return d;
}

export function cleanupTmpDirs(): void {
  while (createdDirs.length > 0) {
    const d = createdDirs.pop();
    if (d) rmSync(d, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------- fetch mock

export interface MockReply {
  status?: number;
  body?: unknown;
  text?: string;
  headers?: Record<string, string>;
  delayMs?: number;
}

export interface FetchCall {
  url: string;
  init?: RequestInit;
}

export function installFetchMock(
  responder: (url: string, init?: RequestInit) => MockReply | Promise<MockReply>,
): FetchCall[] {
  const calls: FetchCall[] = [];
  const fn = async (input: unknown, init?: RequestInit): Promise<unknown> => {
    const url = typeof input === 'string' ? input : String((input as { url?: string })?.url ?? input);
    calls.push({ url, init });
    const reply = await responder(url, init);
    const signal = init?.signal;
    if (reply.delayMs && reply.delayMs > 0) {
      await new Promise<void>((resolve, reject) => {
        const t = setTimeout(resolve, reply.delayMs);
        const onAbort = (): void => {
          clearTimeout(t);
          reject(Object.assign(new Error('This operation was aborted'), { name: 'AbortError' }));
        };
        if (signal?.aborted) onAbort();
        else signal?.addEventListener('abort', onAbort, { once: true });
      });
    }
    if (signal?.aborted) throw Object.assign(new Error('This operation was aborted'), { name: 'AbortError' });
    const status = reply.status ?? 200;
    const text = reply.text !== undefined ? reply.text : JSON.stringify(reply.body ?? null);
    const hdrs: Record<string, string> = { 'content-type': 'application/json' };
    for (const [k, val] of Object.entries(reply.headers ?? {})) hdrs[k.toLowerCase()] = val;
    return {
      ok: status >= 200 && status < 300,
      status,
      headers: { get: (n: string) => hdrs[n.toLowerCase()] ?? null },
      text: async () => text,
    };
  };
  vi.stubGlobal('fetch', fn as unknown as typeof fetch);
  return calls;
}

// ---------------------------------------------------------------- mini CBOR encoder (test-side)

function encHead(major: number, n: bigint): Uint8Array {
  if (n < 24n) return Uint8Array.of((major << 5) | Number(n));
  if (n < 0x100n) return Uint8Array.of((major << 5) | 24, Number(n));
  if (n < 0x10000n) return Uint8Array.of((major << 5) | 25, Number(n >> 8n), Number(n & 0xffn));
  if (n < 0x100000000n) {
    const b = new Uint8Array(5);
    b[0] = (major << 5) | 26;
    for (let i = 0; i < 4; i++) b[1 + i] = Number((n >> BigInt(8 * (3 - i))) & 0xffn);
    return b;
  }
  const b = new Uint8Array(9);
  b[0] = (major << 5) | 27;
  for (let i = 0; i < 8; i++) b[1 + i] = Number((n >> BigInt(8 * (7 - i))) & 0xffn);
  return b;
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((a, p) => a + p.length, 0);
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

export function cborEncode(v: unknown): Uint8Array {
  if (typeof v === 'bigint') return v >= 0n ? encHead(0, v) : encHead(1, -1n - v);
  if (typeof v === 'number') {
    if (!Number.isSafeInteger(v)) throw new Error('cborEncode: use bigint for large ints');
    return cborEncode(BigInt(v));
  }
  if (typeof v === 'boolean') return Uint8Array.of((7 << 5) | (v ? 21 : 20));
  if (v === null || v === undefined) return Uint8Array.of((7 << 5) | 22);
  if (typeof v === 'string') {
    const b = new TextEncoder().encode(v);
    return concat(encHead(3, BigInt(b.length)), b);
  }
  if (v instanceof Uint8Array) return concat(encHead(2, BigInt(v.length)), v);
  if (Array.isArray(v)) return concat(encHead(4, BigInt(v.length)), ...v.map(cborEncode));
  if (v instanceof Map) {
    const parts: Uint8Array[] = [encHead(5, BigInt(v.size))];
    for (const [k, val] of v) parts.push(cborEncode(k), cborEncode(val));
    return concat(...parts);
  }
  throw new Error(`cborEncode: unsupported value ${String(v)}`);
}

export function cborHex(v: unknown): string {
  return bytesToHex(cborEncode(v));
}

// ---------------------------------------------------------------- misc constants

export const UNIT_HEX_56 = 'a'.repeat(56);
export const TOKEN_UNIT = UNIT_HEX_56 + '4d494e'; // policy + "MIN"

export function unitBytes(policyHex = UNIT_HEX_56, nameHex = '4d494e'): Uint8Array {
  const full = policyHex + nameHex;
  const bytes = new Uint8Array(full.length / 2);
  for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(full.slice(i * 2, i * 2 + 2), 16);
  return bytes;
}

export function hash32(fill = 0x11): Uint8Array {
  const b = new Uint8Array(32);
  b.fill(fill);
  return b;
}