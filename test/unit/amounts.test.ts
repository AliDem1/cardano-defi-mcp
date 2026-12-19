import { describe, expect, it } from 'vitest';
import {
  ADA_DECIMALS,
  bytesToHex,
  formatFromBaseUnits,
  hexToBytes,
  hexToPrintable,
  isTokenId,
  normalizeTokenInput,
  parseToBaseUnits,
  splitTokenId,
} from '../../src/util/amounts.js';
import { TypedError } from '../../src/util/errors.js';
import { TOKEN_UNIT, UNIT_HEX_56 } from '../helpers.js';

describe('parseToBaseUnits', () => {
  it('parses decimal strings', () => {
    expect(parseToBaseUnits('1.5', 6)).toBe(1_500_000n);
    expect(parseToBaseUnits('0.000001', 6)).toBe(1n);
    expect(parseToBaseUnits('500', 6)).toBe(500_000_000n);
    expect(parseToBaseUnits('-1.5', 6)).toBe(-1_500_000n);
    expect(parseToBaseUnits('0.1', 1)).toBe(1n);
  });

  it('parses numbers and bigints', () => {
    expect(parseToBaseUnits(1.5, 6)).toBe(1_500_000n);
    expect(parseToBaseUnits(42n, 6)).toBe(42n);
  });

  it('rejects malformed amounts (VALIDATION)', () => {
    for (const bad of ['1e5', 'abc', '', '1.2.3', '1,5', ' 1.5x', NaN]) {
      expect(() => parseToBaseUnits(bad as string, 6), String(bad)).toThrow(TypedError);
    }
  });

  it('rejects more decimal places than the asset allows', () => {
    expect(() => parseToBaseUnits('1.5555555', 6)).toThrow(/more than 6 decimal places/);
    expect(() => parseToBaseUnits('0.5', 0)).toThrow(TypedError);
  });
});

describe('formatFromBaseUnits', () => {
  it('formats with trailing-zero trimming', () => {
    expect(formatFromBaseUnits(1_500_000n, 6)).toBe('1.5');
    expect(formatFromBaseUnits(1_000_000n, 6)).toBe('1');
    expect(formatFromBaseUnits(0n, 6)).toBe('0');
    expect(formatFromBaseUnits(123_456_789n, 6)).toBe('123.456789');
    expect(formatFromBaseUnits(1n, 6)).toBe('0.000001');
    expect(formatFromBaseUnits(-1_500_000n, 6)).toBe('-1.5');
  });

  it('accepts string input and zero-decimal assets', () => {
    expect(formatFromBaseUnits('1500000', 6)).toBe('1.5');
    expect(formatFromBaseUnits(42n, 0)).toBe('42');
  });

  it('round-trips parse(format(x)) for common amounts', () => {
    for (const s of ['0', '1', '1.5', '10', '123.456789', '0.000001', '999999.999999']) {
      const base = parseToBaseUnits(s, ADA_DECIMALS);
      expect(formatFromBaseUnits(base, ADA_DECIMALS)).toBe(s);
      expect(parseToBaseUnits(formatFromBaseUnits(base, ADA_DECIMALS), ADA_DECIMALS)).toBe(base);
    }
  });
});

describe('token id helpers', () => {
  it('isTokenId recognizes lovelace/ada and hex units', () => {
    expect(isTokenId('lovelace')).toBe(true);
    expect(isTokenId('ADA')).toBe(true);
    expect(isTokenId(UNIT_HEX_56)).toBe(true);
    expect(isTokenId(TOKEN_UNIT)).toBe(true);
    expect(isTokenId('addr1abc')).toBe(false);
    expect(isTokenId('')).toBe(false);
    expect(isTokenId('a'.repeat(55))).toBe(false);
  });

  it('normalizeTokenInput maps ADA → lovelace', () => {
    expect(normalizeTokenInput('ADA')).toBe('lovelace');
    expect(normalizeTokenInput(' ada ')).toBe('lovelace');
    expect(normalizeTokenInput(TOKEN_UNIT)).toBe(TOKEN_UNIT);
  });

  it('splitTokenId splits policy/name hex', () => {
    expect(splitTokenId(TOKEN_UNIT)).toEqual({ policy: UNIT_HEX_56, nameHex: '4d494e' });
    expect(splitTokenId(UNIT_HEX_56)).toEqual({ policy: UNIT_HEX_56, nameHex: '' });
    expect(splitTokenId(TOKEN_UNIT.toUpperCase())).toEqual({ policy: UNIT_HEX_56, nameHex: '4d494e' });
    expect(splitTokenId('zz')).toBeNull();
  });

  it('hexToPrintable decodes readable names only', () => {
    expect(hexToPrintable('4d494e')).toBe('MIN');
    expect(hexToPrintable('4D494E')).toBe('MIN');
    expect(hexToPrintable('')).toBeNull();
    expect(hexToPrintable('4d4')).toBeNull(); // odd length
    expect(hexToPrintable('00')).toBeNull(); // control char
  });
});

describe('hex/bytes', () => {
  it('round-trips', () => {
    const b = hexToBytes('4d494e');
    expect(bytesToHex(b)).toBe('4d494e');
    expect(bytesToHex(hexToBytes('0x4d494e'))).toBe('4d494e');
  });

  it('rejects invalid hex', () => {
    expect(() => hexToBytes('zz')).toThrow(TypedError);
    expect(() => hexToBytes('4d4')).toThrow(/Invalid hex/);
  });
});