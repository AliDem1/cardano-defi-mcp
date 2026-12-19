/**
 * Liqwid GraphQL adapter — PRIMARY lending + their built-in swap aggregator.
 * mainnet: https://v2.api.liqwid.finance/graphql · preview: https://v2.api.preview.liqwid.dev/graphql
 * Header: X-App-Source. Documented flow: markets → transactions.supply/withdraw → CBOR →
 * sign (CIP-30) → mutation submitTransaction{signature, transaction}.
 * Route map verified by probing 2026-12-19 (LOG C1–C5); server blocks deep introspection.
 */
import { httpJson } from '../util/http.js';
import { TypedError } from '../util/errors.js';
import type { AdapterHealth, DeFiAdapter, Network, RateQuote } from './types.js';
import { nowIso } from './types.js';

const URLS: Record<string, string> = {
  mainnet: 'https://v2.api.liqwid.finance/graphql',
  preview: 'https://v2.api.preview.liqwid.dev/graphql',
  preprod: 'https://v2.api.preview.liqwid.dev/graphql', // docs list preview only; treat preprod as preview
};

const APP_SOURCE = 'cardano-defi-mcp';

export interface LiqwidOpts {
  network?: Network;
  secrets?: string[];
}

export interface LiqwidMarket {
  id: string;
  displayName: string;
  supplyAPY: number;
  borrowAPY: number;
  lqSupplyAPY?: number;
  batching?: boolean;
  private?: boolean;
  delisting?: boolean;
  exchangeRate?: number;
  receiptAsset?: { currencySymbol: string };
  asset?: { price?: number; decimals?: number; currencySymbol?: string; hexName?: string };
}

interface MarketsResponse {
  data?: {
    liqwid?: {
      data?: {
        markets?: {
          totalCount?: number;
          results?: LiqwidMarket[];
        };
      };
    };
  };
}

export class LiqwidAdapter implements DeFiAdapter {
  readonly id = 'liqwid';
  readonly displayName = 'Liqwid (GraphQL v2)';
  readonly networkSupport: Network[] = ['mainnet', 'preview'];

  readonly network: Network;

  constructor(opts: LiqwidOpts = {}) {
    this.network = opts.network ?? 'mainnet';
  }

  private get url(): string {
    const u = URLS[this.network];
    if (!u) throw new TypedError('UNSUPPORTED_NETWORK', `Liqwid has no ${this.network} endpoint`, { known: Object.keys(URLS) });
    return u;
  }

  private async gql<T>(query: string, variables?: Record<string, unknown>): Promise<T> {
    return httpJson<T>(
      this.url,
      { method: 'POST', body: JSON.stringify({ query, variables }) },
      { label: `${this.id}[${this.network}]`, headers: { 'X-App-Source': APP_SOURCE }, secrets: this.opts?.secrets },
    );
  }

  private opts: LiqwidOpts = {};

  async health(): Promise<AdapterHealth> {
    try {
      const res = await this.gql<{ data?: { meta?: { apiVersion?: string; network?: string } } }>(
        '{ meta { apiVersion network } }',
      );
      return { id: this.id, ok: true, lastCheck: nowIso(), version: res.data?.meta?.apiVersion, detail: res.data?.meta?.network };
    } catch (e) {
      return { id: this.id, ok: false, lastCheck: nowIso(), detail: (e as Error).message };
    }
  }

  /** Paginated markets (documented query shape). */
  async markets(page = 0, perPage = 50): Promise<{ markets: LiqwidMarket[]; totalCount: number }> {
    const q = `query GetMarkets($input: MarketsInput) {
      liqwid { data { markets(input: $input) { totalCount results {
        id displayName supplyAPY borrowAPY lqSupplyAPY batching private delisting exchangeRate
        receiptAsset { currencySymbol }
        asset { price logo decimals currencySymbol hexName }
      } } } }
    }`;
    const res = await this.gql<MarketsResponse>(q, { input: { page, perPage } });
    const m = res.data?.liqwid?.data?.markets;
    return { markets: m?.results ?? [], totalCount: m?.totalCount ?? 0 };
  }

  async allMarkets(maxPages = 5): Promise<LiqwidMarket[]> {
    const out: LiqwidMarket[] = [];
    for (let page = 0; page < maxPages; page++) {
      const { markets, totalCount } = await this.markets(page, 50);
      out.push(...markets);
      if (out.length >= totalCount || markets.length === 0) break;
    }
    return out;
  }

  /** Supply/borrow APYs → normalized RateQuote[] (source: protocol-api). */
  async rates(): Promise<RateQuote[]> {
    const markets = await this.allMarkets();
    const asOf = nowIso();
    const out: RateQuote[] = [];
    for (const m of markets) {
      const flags = [m.batching && 'batching', m.private && 'private', m.delisting && 'delisting'].filter(Boolean) as string[];
      if (typeof m.supplyAPY === 'number') {
        out.push({
          protocol: 'liqwid', poolId: m.id, asset: m.asset?.currencySymbol ?? m.id,
          assetSymbol: m.displayName, type: 'supply', value: m.supplyAPY / 100,
          convention: 'apr', source: 'protocol-api', asOf, flags,
          meta: { usdPrice: m.asset?.price, exchangeRate: m.exchangeRate, receiptAsset: m.receiptAsset?.currencySymbol },
        });
      }
      if (typeof m.borrowAPY === 'number') {
        out.push({
          protocol: 'liqwid', poolId: m.id, asset: m.asset?.currencySymbol ?? m.id,
          assetSymbol: m.displayName, type: 'borrow', value: m.borrowAPY / 100,
          convention: 'apr', source: 'protocol-api', asOf, flags,
        });
      }
    }
    return out;
  }

  /** Documented CBOR builder: supply. Input: {marketId, amount(base units), address, changeAddress, otherAddresses[], utxos[]}. */
  async buildSupplyTx(input: Record<string, unknown>): Promise<{ cbor: string }> {
    const q = `query GetSupplyTransactionCBOR($input: SupplyTransactionInput!) {
      liqwid { transactions { supply(input: $input) { cbor } } }
    }`;
    const res = await this.gql<{ data?: { liqwid?: { transactions?: { supply?: { cbor?: string } } } } }>(q, { input });
    const cbor = res.data?.liqwid?.transactions?.supply?.cbor;
    if (!cbor) throw new TypedError('UPSTREAM_ERROR', 'Liqwid supply builder returned no cbor', { response: res });
    return { cbor };
  }

  async buildWithdrawTx(input: Record<string, unknown>): Promise<{ cbor: string }> {
    const q = `query GetWithdrawTransactionCBOR($input: WithdrawTransactionInput!) {
      liqwid { transactions { withdraw(input: $input) { cbor } } }
    }`;
    const res = await this.gql<{ data?: { liqwid?: { transactions?: { withdraw?: { cbor?: string } } } } }>(q, { input });
    const cbor = res.data?.liqwid?.transactions?.withdraw?.cbor;
    if (!cbor) throw new TypedError('UPSTREAM_ERROR', 'Liqwid withdraw builder returned no cbor', { response: res });
    return { cbor };
  }

  /**
   * Raw passthrough for undocumented transactions/calculations fields (OQ-5 discovery).
   * `selection` is a GraphQL sub-selection under liqwid.transactions, e.g. "borrow { cbor }".
   */
  async rawTransactions(selection: string, variables?: Record<string, unknown>): Promise<unknown> {
    return this.gql(`query Q($input: JSON) { liqwid { transactions ${selection} } }`, variables);
  }

  /** Their built-in swap aggregator (fields discovered via probing: estimate/build/notify/cancel/orders/tokens/dexes). */
  async swap(selection: string, variables?: Record<string, unknown>): Promise<unknown> {
    return this.gql(`query Q($input: JSON) { swap ${selection} }`, variables);
  }

  /**
   * Borrow builder — BorrowTransactionInput (verified via __type probing 2026-12-19):
   * marketId, address, changeAddress, otherAddresses, amount(base units), collaterals, utxos, principalDestination.
   * collaterals sub-shape not yet documented upstream — passthrough; verify on preview before mainnet E2E (OQ-5 follow-up).
   */
  async buildBorrowTx(input: Record<string, unknown>): Promise<{ cbor: string }> {
    const q = `query GetBorrowTransactionCBOR($input: BorrowTransactionInput!) {
      liqwid { transactions { borrow(input: $input) { cbor } } }
    }`;
    const res = await this.gql<{ data?: { liqwid?: { transactions?: { borrow?: { cbor?: string } } } } }>(q, { input });
    const cbor = res.data?.liqwid?.transactions?.borrow?.cbor;
    if (!cbor) throw new TypedError('UPSTREAM_ERROR', 'Liqwid borrow builder returned no cbor', { response: res });
    return { cbor };
  }

  /** Submission retries are safe: same signature+tx = same tx hash; the network deduplicates. */
  async submitTransaction(signature: string, transaction: string): Promise<unknown> {
    const q = `mutation SubmitTransaction($input: SubmitTransactionInput!) { submitTransaction(input: $input) }`;
    return this.gql(q, { input: { signature, transaction } });
  }

  async analyticsOverview(startDate?: string, endDate?: string): Promise<unknown> {
    return this.gql(
      `query Q { analytics { overview(startDate: "${startDate ?? ''}", endDate: "${endDate ?? ''}") } }`,
    );
  }
}