import { describe, expect, it } from 'vitest';
import { ChainAdapter } from '../../src/adapters/chain.js';
import { TypedError } from '../../src/util/errors.js';

// A real mainnet base address with a stake credential (from a live block, public on-chain
// data) — 103 chars, exceeding bech32's 90-char default limit. Regression: validateAddress
// used the default limit and rejected most real wallets (round 13 live-feature finding).
const REAL_BASE = 'addr1q93su7and78v4w5m26dwc5egrl94mmdey34anjrr3xkqlt2a6yxtx4gh79ja2fxk2uacvdqcl9lrvsnl5hfhr98kgkvqp7l4z5';
// Generated with bech32.encode('addr', toWords(29 zero bytes)) — hardcoding it
// by hand once produced a bad checksum; generate instead.
const { bech32 } = await import('bech32');
const DUMMY = bech32.encode('addr', bech32.toWords(new Uint8Array(29)));

describe('ChainAdapter.validateAddress', () => {
  const mainnet = new ChainAdapter({ network: 'mainnet' });
  const preprod = new ChainAdapter({ network: 'preprod' });

  it('accepts a real 103-char base address on mainnet', () => {
    expect(REAL_BASE.length).toBe(103);
    expect(mainnet.validateAddress(REAL_BASE)).toEqual({ ok: true });
  });

  it('rejects the same address on preprod (wrong-network is a hard error)', () => {
    expect(mainnet.validateAddress(REAL_BASE, 'preprod').ok).toBe(false);
    expect(preprod.validateAddress(REAL_BASE).ok).toBe(false);
  });

  it('still accepts the short dummy address', () => {
    expect(mainnet.validateAddress(DUMMY).ok).toBe(true);
  });

  it('rejects garbage and absurdly long strings', () => {
    expect(mainnet.validateAddress('not-an-address').ok).toBe(false);
    expect(mainnet.validateAddress('addr1' + 'q'.repeat(200)).ok).toBe(false);
  });

  it('assertAddress throws TypedError VALIDATION on wrong network', () => {
    expect(() => preprod.assertAddress(REAL_BASE)).toThrow(TypedError);
    try {
      preprod.assertAddress(REAL_BASE);
    } catch (e) {
      expect((e as TypedError).code).toBe('VALIDATION');
    }
  });
});
