import { afterEach, describe, expect, it, vi } from 'vitest';
import { ChainAdapter } from '../../src/adapters/chain.js';
import { TypedError } from '../../src/util/errors.js';
import type { CborValue } from '../../src/util/cbor.js';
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

describe('utxoRefs() — display refs only (builders use utxoCborHex)', () => {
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

describe('utxoCborHex() — hex TransactionUnspentOutput (Liqwid builder format)', () => {
  it('encodes a real Koios address_utxos record', async () => {
    const { decodeCborHex } = await import('../../src/util/cbor.js');
    const utxo = {
      tx_hash: 'a6aced9163b0eda8cf94a1c66a5474075d5a650b8a5c688acf22ca1c415d605b',
      tx_index: 2, address: dummyAddress(), value: '110355448',
      datum_hash: null, inline_datum: null, reference_script: null, asset_list: null,
    };
    installFetchMock((url) => url.includes('address_utxos') ? { body: [utxo] } : { body: [] });
    const hexes = await new ChainAdapter().utxoCborHex(dummyAddress());
    expect(hexes).toHaveLength(1);
    const decoded = decodeCborHex(hexes[0]!) as CborValue[];
    const [input, output] = decoded;
    expect((input as CborValue[])[1]).toBe(2n);
    expect((output as CborValue[])[1]).toBe(110355448n); // lovelace-only → bare uint
  });
});

describe('balances() — real Koios shapes (round 13)', () => {
  it('merges native assets (policy_id+asset_name) with lovelace from address_info.balance', async () => {
    const policy = 'c'.repeat(56);
    installFetchMock((url) => {
      if (url.includes('address_assets')) return { body: [{ policy_id: policy, asset_name: '4e49474854', quantity: '5000' }] };
      if (url.includes('address_info')) return { body: [{ balance: '5000000' }] };
      return { body: [] };
    });
    const b = await new ChainAdapter().balances(dummyAddress());
    expect(b).toContainEqual({ unit: 'lovelace', quantity: '5000000' });
    expect(b).toContainEqual({ unit: policy + '4e49474854', quantity: '5000' });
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