/**
 * Base-unit / decimal-string amount handling.
 * Every adapter convention (Minswap decimal-strings, Liqwid base-units, Surf spec units)
 * funnels through here — amount handling is the #1 class of DeFi bugs (docs/06 §4).
 */
import { TypedError } from './errors.js';

export const ADA_DECIMALS = 6;
export const LOVELACE_PER_ADA = 1_000_000n;

/** Parse a human amount ("1.5", 500, "1500000") into base units for the given decimals. */
export function parseToBaseUnits(input: string | number | bigint, decimals: number): bigint {
  if (typeof input === 'bigint') return input;
  let s: string;
  if (typeof input === 'number') {
    if (!Number.isFinite(input)) throw new TypedError('VALIDATION', `Invalid amount: ${input}`);
    s = input.toFixed(decimals);
  } else {
    s = String(input).trim();
  }
  if (!/^-?\d+(\.\d+)?$/.test(s)) throw new TypedError('VALIDATION', `Invalid decimal amount: "${s}"`);
  const neg = s.startsWith('-');
  const [whole, frac = ''] = (neg ? s.slice(1) : s).split('.');
  if (frac.length > decimals) {
    throw new TypedError('VALIDATION', `Amount "${s}" has more than ${decimals} decimal places`);
  }
  const paddedFrac = frac.padEnd(decimals, '0');
  const value = BigInt(whole === '' ? '0' : whole) * 10n ** BigInt(decimals) + BigInt(paddedFrac === '' ? '0' : paddedFrac);
  return neg ? -value : value;
}

/** Format base units back to a decimal string (trailing zeros trimmed). */
export function formatFromBaseUnits(base: bigint | string, decimals: number): string {
  const v = typeof base === 'string' ? BigInt(base) : base;
  const neg = v < 0n;
  const abs = (neg ? -v : v).toString();
  if (decimals <= 0) return `${neg ? '-' : ''}${abs}`;
  const padded = abs.padStart(decimals + 1, '0');
  const whole = padded.slice(0, padded.length - decimals);
  const frac = padded.slice(padded.length - decimals).replace(/0+$/, '');
  return `${neg ? '-' : ''}${whole}${frac ? `.${frac}` : ''}`;
}

/** 'lovelace' | ADA | '<policyId 56 hex><tokenName hex?>' */
export function isTokenId(s: string): boolean {
  const t = s.trim();
  if (t.toLowerCase() === 'lovelace' || t.toLowerCase() === 'ada') return true;
  return /^[0-9a-f]{56}[0-9a-f]*$/i.test(t);
}

export function normalizeTokenInput(s: string): string {
  const t = s.trim().toLowerCase();
  return t === 'ada' ? 'lovelace' : t;
}

/** Split a token id into policy + name hex parts (name may be empty). */
export function splitTokenId(id: string): { policy: string; nameHex: string } | null {
  const t = id.trim();
  if (!/^[0-9a-f]{56}/i.test(t)) return null;
  return { policy: t.slice(0, 56).toLowerCase(), nameHex: t.slice(56).toLowerCase() };
}

/** Best-effort hex → printable ASCII (token names are usually hex-encoded text). */
export function hexToPrintable(hex: string): string | null {
  if (!hex || hex.length % 2 !== 0) return null;
  let out = '';
  for (let i = 0; i < hex.length; i += 2) {
    const code = parseInt(hex.slice(i, i + 2), 16);
    if (code < 32 || code > 126) return null;
    out += String.fromCharCode(code);
  }
  return out || null;
}

export function hexToBytes(hex: string): Uint8Array {
  const clean = hex.startsWith('0x') ? hex.slice(2) : hex;
  if (clean.length % 2 !== 0 || /[^0-9a-fA-F]/.test(clean)) {
    throw new TypedError('VALIDATION', 'Invalid hex string');
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export function bytesToHex(b: Uint8Array): string {
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
}