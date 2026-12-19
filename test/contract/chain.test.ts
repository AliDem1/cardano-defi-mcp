import { afterEach, describe, expect, it, vi } from 'vitest';
import { ChainAdapter } from '../../src/adapters/chain.js';
import { TypedError } from '../../src/util/errors.js';
import {
  dummyAddress,
  installFetchMock,
  loadFixture,
  responseBody,
  stakeAddress,
  testnetPaymentAddress,
} from '../helpers.js';

afterEach(() => vi.unstubAllGlobals());

describe('validateAddress — pure wrong-network guard (docs/04 T7)', () => {
  it('accepts mainnet addresses on mainnet', () => {
    const c = new ChainAdapter({ network: 'mainnet' });
    expect(c.validateAddress(dummyAddress()).ok).toBe(true);
    expect(c.validateAddress(stakeAddress()).ok).toBe(true);
  });

  it('rejects testnet addresses on mainnet with an explanatory reason', () => {
    const v = new ChainAdapter({ network: 'mainnet' }).validateAddress(testnetPaymentAddress());
    expect(v.ok).toBe(false);
    expect(v.reason).toContain('addr_test');
  });

  it('accepts addr_test on preprod and preview', () => {
    expect(new ChainAdapter({ network: 'preprod' }).validateAddress(testnetPaymentAddress()).ok).toBe(true);
    expect(new ChainAdapter({ network: 'preview' }).validateAddress(testnetPaymentAddress()).ok).toBe(true);
  });

  it('rejects garbage', () => {
    const v = new ChainAdapter().validateAddress('hello world');
    expect(v.ok).toBe(false);
    expect(v.reason).toContain('bech32');
  });

  it('assertAddress throws VALIDATION', () => {
    try {
      new ChainAdapter().assertAddress('nope');
      expect.unreachable('should throw');
    } catch (e) {
      expect(e).toBeInstanceOf(TypedError);
      expect((e as TypedError).code).toBe('VALIDATION');
    }
  });
});

describe('tip()', () => {
  it('handles array and object responses; fixture-consistent (epoch 674 recorded)', async () => {
    const fx = responseBody<Record<string, unknown>>(loadFixture('chain-koios', 'tip'));
    expect(Number(fx.epoch_no)).toBeGreaterThan(600);

    installFetchMock(() => ({ body: [fx] }));
    const t1 = await new ChainAdapter().tip();
    expect(t1.epoch_no).toBe(fx.epoch_no);

    installFetchMock(() => ({ body: fx }));
    const t2 = await new ChainAdapter().tip();
    expect(t2.epoch_no).toBe(fx.epoch_no);
  });
});

describe('utxoRefs() — the shape Liqwid builders expect', () => {
  it('maps tx_hash#tx_index (snake_case + camelCase)', async () => {
    installFetchMock((url) => {
      if (url.includes('address_utxos')) {
        return { body: [{ tx_hash: 'aa', tx_index: 0 }, { txHash: 'bb', txIndex: 2 }] };
      }
      return { body: [] };
    });
    const { refs } = await new ChainAdapter().utxoRefs(dummyAddress());
    expect(refs).toEqual(['aa#0', 'bb#2']);
  });
});

describe('balances()', () => {
  it('merges native assets with lovelace from address_info', async () => {
    const token = 'c'.repeat(56);
    installFetchMock((url) => {
      if (url.includes('address_assets')) return { body: [{ asset: token, quantity: '5000' }] };
      if (url.includes('address_info')) return { body: [{ total_balance: '5000000' }] };
      return { body: [] };
    });
    const b = await new ChainAdapter().balances(dummyAddress());
    expect(b).toContainEqual({ unit: 'lovelace', quantity: '5000000' });
    expect(b).toContainEqual({ unit: token, quantity: '5000' });
  });

  it('rejects wrong-network addresses BEFORE any network call', async () => {
    const calls = installFetchMock(() => ({ body: [] }));
    await expect(
      new ChainAdapter({ network: 'mainnet' }).balances(testnetPaymentAddress()),
    ).rejects.toMatchObject({ code: 'VALIDATION' });
    expect(calls.length).toBe(0);
  });
});

describe('network pinning', () => {
  it('uses the preprod subdomain when configured for preprod', async () => {
    const calls = installFetchMock(() => ({ body: [{ epoch_no: 1 }] }));
    await new ChainAdapter({ network: 'preprod' }).tip();
    expect(calls[0].url).toContain('preprod.koios.rest');
  });
});