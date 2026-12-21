/**
 * Tool registrations — the full v1 catalog (docs/03 §3).
 * Conventions:
 *  - every handler is wrapped: TypedError → structured isError result; every call audited
 *  - writes go through PolicyEngine.assertWrite BEFORE building and AGAIN at submit
 *  - annotations follow MCP semantics (readOnlyHint / destructiveHint / openWorldHint)
 *  - registerTool is invoked via a cast: the v2 SDK's generic overloads are ergonomic-
 *    hostile to dynamic registration; behavior is verified by the smoke test.
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import type { AppDeps } from '../app.js';
import { formatFromBaseUnits, isTokenId, normalizeTokenInput, parseToBaseUnits } from '../util/amounts.js';
import { decodeCborHex } from '../util/cbor.js';
import { TypedError, typedError } from '../util/errors.js';
import { redact } from '../util/http.js';
import { secretValues } from '../util/config.js';
import { nowIso } from '../adapters/types.js';
import { compareSwapQuotes } from '../orchestration/quotes.js';
import { explainTx } from '../orchestration/explain.js';
import { structuralSimulate } from '../orchestration/simulate.js';
import { portfolioSummary } from '../orchestration/portfolio.js';
import { newBuildId, verifyForSubmit } from '../signing/handoff.js';
import type { TriggerAction } from '../triggers/store.js';

// ---------------------------------------------------------------- annotations

const READ_LOCAL = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const READ_NET = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true };
const WRITE = { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true };
const TRIGGER_MGMT = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };
const POLICY_LOCAL = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };

// ---------------------------------------------------------------- helpers

interface ToolResult {
  content: { type: 'text'; text: string }[];
  isError?: boolean;
}

function jsonResult(data: unknown): ToolResult {
  const text = typeof data === 'string' ? data : JSON.stringify(data, null, 2);
  return { content: [{ type: 'text', text }] };
}

function errorResult(te: TypedError): ToolResult {
  return { content: [{ type: 'text', text: JSON.stringify(te.toJSON(), null, 2) }], isError: true };
}

function summarizeArgs(args: unknown, deps: AppDeps): string {
  const secrets = secretValues(deps.loaded.secrets);
  let s: string;
  try {
    s = JSON.stringify(args ?? {});
  } catch {
    s = '[unserializable args]';
  }
  s = redact(s, secrets);
  return s.length > 1500 ? `${s.slice(0, 1500)}…` : s;
}

type Reg = (
  name: string,
  description: string,
  annotations: Record<string, boolean>,
  schema: z.ZodTypeAny,
  fn: (args: never) => Promise<unknown>,
) => void;

function makeReg(server: McpServer, deps: AppDeps): Reg {
  const register = server.registerTool.bind(server) as unknown as (
    name: string,
    config: Record<string, unknown>,
    cb: (args: unknown) => Promise<ToolResult>,
  ) => void;
  return (name, description, annotations, schema, fn) => {
    register(
      name,
      { description, inputSchema: schema, annotations },
      async (args: unknown) => {
        const started = Date.now();
        try {
          const data = await fn(args as never);
          deps.audit.log({ event: 'tool_call', tool: name, ok: true, ms: Date.now() - started, args: summarizeArgs(args, deps) });
          return jsonResult(data);
        } catch (e) {
          const te = typedError(e);
          deps.audit.log({ event: 'tool_call', tool: name, ok: false, code: te.code, ms: Date.now() - started });
          return errorResult(te);
        }
      },
    );
  };
}

function requireSender(args: { sender?: string }, deps: AppDeps): string {
  const sender = args.sender ?? deps.cfg.defaultSender;
  if (!sender) {
    throw new TypedError('VALIDATION', 'sender is required — pass sender or set config.defaultSender');
  }
  deps.chain.assertAddress(sender);
  return sender;
}

function parseAmount(args: { amount?: string; decimals?: number }, tokenIn: string): { base: bigint; decimals: number } {
  if (args.amount === undefined || args.amount === null || String(args.amount).trim() === '') {
    throw new TypedError('VALIDATION', 'amount is required (decimal string, e.g. "500" for 500 ADA)');
  }
  let decimals = args.decimals;
  if (decimals === undefined) {
    if (normalizeTokenInput(tokenIn) === 'lovelace') decimals = 6;
    else {
      throw new TypedError('VALIDATION', `decimals is required for native token ${tokenIn} — find it via token_search or token_price`, { token: tokenIn });
    }
  }
  const base = parseToBaseUnits(String(args.amount), decimals);
  if (base <= 0n) {
    throw new TypedError(
      'VALIDATION',
      `amount must be positive — got "${args.amount}" (zero/negative rejected fail-closed, before any network call)`,
      { amount: args.amount },
    );
  }
  return { base, decimals };
}

function expiresFromPolicy(deps: AppDeps): string {
  return new Date(Date.now() + deps.cfg.policy.writeRules.txExpirySeconds * 1000).toISOString();
}

const SURF_METHODS: Record<string, string> = {
  supply: 'depositLiquidity',
  withdraw: 'withdrawLiquidity',
  borrow: 'borrow',
  repay: 'repay',
  deposit_liquidity: 'depositLiquidity',
  withdraw_liquidity: 'withdrawLiquidity',
  add_collateral: 'addCollateral',
  cancel_order: 'cancelOrder',
  repay_with_collateral: 'repayWithCollateral',
  one_click_borrow_leverage: 'oneClickBorrowLeverage',
};

// ---------------------------------------------------------------- registration

export function registerAllTools(server: McpServer, deps: AppDeps): void {
  const reg = makeReg(server, deps);

  // ============================== READS ==============================

  reg(
    'protocol_health',
    'Live health of every adapter (probes each API). Use first when something looks broken.',
    READ_NET,
    z.object({}),
    async () => {
      const adapters = await Promise.all(
        deps.registry.list().map((a) =>
          a.health().catch((e: unknown) => ({ id: a.id, ok: false, lastCheck: nowIso(), detail: String(e) })),
        ),
      );
      const prices = await deps.prices.health().catch((e: unknown) => ({ id: 'prices', ok: false, lastCheck: nowIso(), detail: String(e) }));
      const defillama = await deps.defillama.health().catch((e: unknown) => ({ id: 'defillama', ok: false, lastCheck: nowIso(), detail: String(e) }));
      return { asOf: nowIso(), adapters: [...adapters, prices, defillama] };
    },
  );

  reg(
    'list_supported_protocols',
    'Registered adapters, their capabilities, networks and blocked reasons.',
    READ_LOCAL,
    z.object({}),
    async () => {
      const caps = ['quote', 'rates', 'positions', 'buildTx', 'submitSigned'] as const;
      const blocked: Record<string, string> = {
        dexhunter: 'partner API key required — self-serve signup at app.dexhunter.io/partners (OQ-4)',
        fluidtokens: 'API key required — request via fluidtokens@gmail.com (OQ-7)',
      };
      return {
        asOf: nowIso(),
        config: { network: deps.cfg.network, mode: deps.cfg.mode },
        adapters: deps.registry.list().map((a) => ({
          id: a.id,
          displayName: a.displayName,
          networks: a.networkSupport,
          capabilities: blocked[a.id] ? [] : caps.filter((c) => typeof (a as unknown as Record<string, unknown>)[c] === 'function'),
          blocked: blocked[a.id],
        })),
        notes: [
          'Liqwid network mapping: preprod config → preview endpoint (no preprod exists)',
          'Indigo CDP WRITES: compose the official @indigoprotocol/indigo-mcp alongside this server (docs/02 §7)',
        ],
      };
    },
  );

  reg(
    'token_search',
    'Search tokens by name/ticker — returns token ids (policyId+name hex), decimals, prices.',
    READ_NET,
    z.object({
      query: z.string().min(1),
      limit: z.number().int().min(1).max(50).default(10),
      onlyVerified: z.boolean().default(true),
    }),
    async (args: { query: string; limit: number; onlyVerified: boolean }) => {
      const res = (await deps.agg.tokens(args.query, { only_verified: args.onlyVerified })) as { tokens?: unknown[] };
      const tokens = (res.tokens ?? []).slice(0, args.limit);
      return { query: args.query, count: tokens.length, tokens, source: 'minswap-aggregator /tokens', asOf: nowIso() };
    },
  );

  reg(
    'token_price',
    'Price for ADA (multi-source, agreement-checked) or a native token id (Minswap metrics).',
    READ_NET,
    z.object({ token: z.string().min(1), currency: z.enum(['usd', 'ada']).optional() }),
    async (args: { token: string; currency?: 'usd' | 'ada' }) => {
      const t = normalizeTokenInput(args.token);
      if (t === 'lovelace') {
        const reading = await deps.prices.read('ADA');
        return { token: 'ADA', ...reading };
      }
      if (!isTokenId(t)) {
        throw new TypedError('VALIDATION', `"${args.token}" is not 'ADA' and not a token id (56-hex policyId + optional name hex)`);
      }
      const m = (await deps.metrics.assetMetrics(t, args.currency ?? 'usd')) as Record<string, Record<string, unknown> | undefined> & { price?: number };
      if (!m || !m.asset) {
        throw new TypedError('DATA_UNAVAILABLE', `no metrics for ${t}`, { hint: 'verify the id via token_search' });
      }
      const meta = m.asset as { metadata?: { ticker?: string; name?: string } };
      return {
        token: t,
        ticker: meta?.metadata?.ticker,
        name: meta?.metadata?.name,
        price: m.price,
        priceChange24h: (m as Record<string, unknown>).price_change_24h,
        liquidity: (m as Record<string, unknown>).liquidity,
        volume24h: (m as Record<string, unknown>).volume_24h,
        currency: args.currency ?? 'usd',
        source: 'minswap-metrics',
        asOf: nowIso(),
      };
    },
  );

  reg(
    'ada_price',
    'ADA/USD with per-source readings, agreement and staleness — the trigger-grade price view.',
    READ_NET,
    z.object({}),
    async () => deps.prices.read('ADA'),
  );

  reg(
    'pool_stats',
    'DEX pool metrics (liquidity, fee APR, volume) across all protocols Minswap indexes.',
    READ_NET,
    z.object({
      term: z.string().optional(),
      protocol: z.string().optional(),
      limit: z.number().int().min(1).max(100).default(20),
      currency: z.enum(['ada', 'usd']).optional(),
    }),
    async (args: { term?: string; protocol?: string; limit: number; currency?: 'ada' | 'usd' }) => {
      const res = (await deps.metrics.poolsMetrics({
        term: args.term ?? '',
        limit: 100,
        sort_field: 'liquidity',
        sort_direction: 'desc',
        ...(args.currency ? { currency: args.currency } : {}),
      })) as { pool_metrics?: Record<string, unknown>[] };
      let pools = res.pool_metrics ?? [];
      if (args.protocol) pools = pools.filter((p) => String(p.type).toLowerCase() === args.protocol!.toLowerCase());
      return {
        asOf: nowIso(),
        count: Math.min(pools.length, args.limit),
        pools: pools.slice(0, args.limit).map((p) => {
          const a = p.asset_a as { metadata?: { ticker?: string } } | undefined;
          const b = p.asset_b as { metadata?: { ticker?: string } } | undefined;
          const lp = p.lp_asset as { currency_symbol?: string; token_name?: string } | undefined;
          return {
            type: p.type,
            pair: `${a?.metadata?.ticker ?? '?'}/${b?.metadata?.ticker ?? '?'}`,
            lpAssetId: (lp?.currency_symbol ?? '') + (lp?.token_name ?? ''),
            liquidity: p.liquidity_currency,
            feeAprPct: p.trading_fee_apr,
            volume24h: p.volume_24h,
            feeTier: p.trading_fee_tier,
          };
        }),
        source: 'minswap-metrics /v1/pools/metrics (cross-protocol)',
      };
    },
  );

  reg(
    'lending_rates',
    'Supply/borrow rates across lending protocols. Values are DECIMALS (0.0058 = 0.58%); each quote states its convention + provenance.',
    READ_NET,
    z.object({}),
    async () => {
      const [lw, sf, ind] = await Promise.allSettled([deps.liqwid.rates(), deps.surf.rates(), deps.indigo.rates()]);
      const rates = [
        ...(lw.status === 'fulfilled' ? lw.value : []),
        ...(sf.status === 'fulfilled' ? sf.value : []),
        ...(ind.status === 'fulfilled' ? ind.value : []),
      ];
      const failures: Record<string, string> = {};
      if (lw.status === 'rejected') failures.liqwid = String((lw.reason as Error)?.message ?? lw.reason);
      if (sf.status === 'rejected') failures.surf = String((sf.reason as Error)?.message ?? sf.reason);
      if (ind.status === 'rejected') failures.indigo = String((ind.reason as Error)?.message ?? ind.reason);
      return {
        asOf: nowIso(),
        rates,
        failures,
        notes: [
          'convention field: apr | apy-compounded | fee-tier — never assume; state it when quoting users',
          'FluidTokens rates pending API key (OQ-7); Dano lending APR pending team ask (OQ-19)',
        ],
      };
    },
  );

  reg(
    'best_swap_quote',
    'Cross-DEX best-route quote, ranked by amountOut (fees surfaced raw — units unverified per OQ-1). READ-ONLY; use build_swap_tx to create the unsigned tx.',
    READ_NET,
    z.object({
      tokenIn: z.string().min(1),
      tokenOut: z.string().min(1),
      amount: z.string().min(1),
      decimals: z.number().int().min(0).max(18).optional(),
      slippageBps: z.number().int().min(0).max(10000).default(100),
      includeProtocols: z.array(z.string()).optional(),
      excludeProtocols: z.array(z.string()).optional(),
    }),
    async (args: {
      tokenIn: string; tokenOut: string; amount: string; decimals?: number; slippageBps: number;
      includeProtocols?: string[]; excludeProtocols?: string[];
    }) => {
      const tokenIn = normalizeTokenInput(args.tokenIn);
      const tokenOut = normalizeTokenInput(args.tokenOut);
      if (!isTokenId(tokenIn) || !isTokenId(tokenOut)) {
        throw new TypedError('VALIDATION', 'tokenIn/tokenOut must be "ADA"/"lovelace" or token ids');
      }
      if (tokenIn === tokenOut) throw new TypedError('VALIDATION', 'tokenIn and tokenOut must differ');
      const { base } = parseAmount(args, tokenIn);
      const comparison = await compareSwapQuotes(
        deps.registry,
        { tokenIn, tokenOut, amountBase: base, slippageBps: args.slippageBps, allowMultiHops: false },
        deps.cfg.network,
        { includeProtocols: args.includeProtocols, excludeProtocols: args.excludeProtocols },
      );
      // trim raw payloads (build_swap_tx re-quotes internally; keeps context small)
      const quotes = comparison.quotes.map(({ raw: _raw, ...rest }) => rest);
      return { requested: { tokenIn, tokenOut, amountBase: base.toString(), slippageBps: args.slippageBps }, ...comparison, quotes };
    },
  );

  reg(
    'wallet_balances',
    'ADA + native token balances for an address (Koios, keyless).',
    READ_NET,
    z.object({ address: z.string().min(1), usd: z.boolean().default(true) }),
    async (args: { address: string; usd: boolean }) => {
      deps.chain.assertAddress(args.address);
      const balances = await deps.chain.balances(args.address);
      let adaUsd: number | null = null;
      if (args.usd) {
        try {
          adaUsd = (await deps.prices.read('ADA')).selected;
        } catch {
          /* valuation is best-effort */
        }
      }
      const enriched = balances.map((b) =>
        b.unit === 'lovelace'
          ? { ...b, ada: formatFromBaseUnits(b.quantity, 6), usdValue: adaUsd !== null ? Number(((Number(b.quantity) / 1e6) * adaUsd).toFixed(2)) : undefined }
          : { ...b },
      );
      return { address: args.address, network: deps.cfg.network, balances: enriched, adaUsd, asOf: nowIso(), source: 'koios' };
    },
  );

  reg(
    'protocol_positions',
    'User positions where owner-filtered reads exist today (Surf). Liqwid/Indigo owner queries pending probes — gaps are reported honestly.',
    READ_NET,
    z.object({ address: z.string().min(1) }),
    async (args: { address: string }) => {
      const summary = await portfolioSummary({ chain: deps.chain, surf: deps.surf, prices: deps.prices }, args.address, deps.cfg.network);
      return { address: args.address, positions: summary.positions, positionSources: summary.positionSources, notes: summary.notes, asOf: summary.asOf };
    },
  );

  reg(
    'portfolio_summary',
    'Normalized multi-protocol portfolio: balances + positions + USD valuation, with honest gap notes.',
    READ_NET,
    z.object({ address: z.string().min(1) }),
    async (args: { address: string }) =>
      portfolioSummary({ chain: deps.chain, surf: deps.surf, prices: deps.prices }, args.address, deps.cfg.network),
  );

  reg(
    'market_overview',
    'Cardano DeFi market overview: protocol TVLs and totals (DefiLlama free API).',
    READ_NET,
    z.object({ limit: z.number().int().min(1).max(50).default(20) }),
    async (args: { limit: number }) => {
      const rows = await deps.defillama.cardanoProtocols();
      const total = rows.reduce((a, r) => a + r.tvlCardano, 0);
      const defiOnly = rows.filter((r) => !['CEX', 'Bridge'].includes(r.category ?? ''));
      return {
        asOf: nowIso(),
        chain: 'Cardano',
        totalListedTvlUsd: Math.round(total),
        defiOnlyTvlUsd: Math.round(defiOnly.reduce((a, r) => a + r.tvlCardano, 0)),
        protocolCount: rows.length,
        top: rows.slice(0, args.limit),
        notes: [
          'rows include CEX/Bridge entries where DefiLlama lists them — filter by category',
          'yields/APYs: use lending_rates (DefiLlama free yield endpoints sunset 2026-11-13)',
          'source: api.llama.fi/protocols (free tier, attribution per DefiLlama terms)',
        ],
      };
    },
  );

  reg(
    'explain_transaction',
    'Decode tx CBOR into a human-readable explanation (addresses, ADA, tokens, fee, TTL). ALWAYS review before signing.',
    READ_LOCAL,
    z.object({ cbor: z.string().min(2) }),
    async (args: { cbor: string }) => explainTx(args.cbor),
  );

  reg(
    'simulate_transaction',
    'STRUCTURAL validation of tx CBOR (decode + sanity checks: outputs, fee, TTL, quantities). Not ledger-level emulation (D16) — a pass is necessary, not sufficient.',
    READ_LOCAL,
    z.object({ cbor: z.string().min(2), currentSlot: z.string().optional() }),
    async (args: { cbor: string; currentSlot?: string }) => {
      const currentSlot = args.currentSlot !== undefined ? BigInt(args.currentSlot) : undefined;
      return structuralSimulate(args.cbor, { currentSlot });
    },
  );

  // ============================== WRITES ==============================

  reg(
    'build_swap_tx',
    'Build an UNSIGNED cross-DEX swap tx (Minswap aggregator, 19 protocols). Policy-gated (mode, caps, slippage, impact). Returns CBOR — the user signs; this server never holds keys.',
    WRITE,
    z.object({
      sender: z.string().optional(),
      tokenIn: z.string().min(1),
      tokenOut: z.string().min(1),
      amount: z.string().min(1),
      decimals: z.number().int().min(0).max(18).optional(),
      slippageBps: z.number().int().min(0).max(10000).default(100),
      includeProtocols: z.array(z.string()).optional(),
      excludeProtocols: z.array(z.string()).optional(),
    }),
    async (args: {
      sender?: string; tokenIn: string; tokenOut: string; amount: string; decimals?: number; slippageBps: number;
      includeProtocols?: string[]; excludeProtocols?: string[];
    }) => {
      // Wrong-network guard (docs/04 T7): the aggregator is mainnet-only (OQ-2) —
      // refuse builds on any other configured network instead of silently building mainnet txs.
      if (!deps.agg.networkSupport.includes(deps.cfg.network)) {
        throw new TypedError(
          'UNSUPPORTED_NETWORK',
          `Minswap Aggregator has no ${deps.cfg.network} endpoint (OQ-2) — swap builds are mainnet-only`,
          { network: deps.cfg.network, supported: [...deps.agg.networkSupport] },
        );
      }
      const sender = requireSender(args, deps);
      const tokenIn = normalizeTokenInput(args.tokenIn);
      const tokenOut = normalizeTokenInput(args.tokenOut);
      if (!isTokenId(tokenIn) || !isTokenId(tokenOut)) {
        throw new TypedError('VALIDATION', 'tokenIn/tokenOut must be "ADA"/"lovelace" or token ids');
      }
      if (tokenIn === tokenOut) throw new TypedError('VALIDATION', 'tokenIn and tokenOut must differ');
      const { base, decimals } = parseAmount(args, tokenIn);

      const baseCtx = { adapterId: 'minswap-aggregator', network: deps.cfg.network, asset: tokenIn, amountBase: base, decimals, slippageBps: args.slippageBps };
      deps.policy.assertWrite(baseCtx);

      const quote = await deps.agg.quote(
        { tokenIn, tokenOut, amountBase: base, slippageBps: args.slippageBps, allowMultiHops: false },
        { includeProtocols: args.includeProtocols, excludeProtocols: args.excludeProtocols },
      );
      if (typeof quote.priceImpactPct === 'number') {
        deps.policy.assertWrite({ ...baseCtx, priceImpactPct: quote.priceImpactPct });
      }
      const built = await deps.agg.buildTx({
        sender,
        minAmountOut: quote.minAmountOutBase,
        estimateBody: (quote.raw as { body: never }).body,
      });
      deps.policy.recordConsumption(baseCtx);
      const expiresAt = expiresFromPolicy(deps);
      const rec = deps.buildStore.save(built, {
        sender,
        network: deps.cfg.network,
        expiresAt,
        policyCtx: { adapterId: 'minswap-aggregator', asset: tokenIn, amountBase: base.toString(), decimals, slippageBps: args.slippageBps },
      });
      return {
        buildId: rec.id,
        adapterId: rec.adapterId,
        cbor: rec.cbor,
        explain: built.explain,
        expiresAt,
        quote: {
          amountOutBase: quote.amountOutBase,
          minAmountOutBase: quote.minAmountOutBase,
          fees: quote.fees,
          feeUnitsVerified: quote.feeUnitsVerified,
          priceImpactPct: quote.priceImpactPct,
          hops: quote.routes.map((r) => r.length),
        },
        warnings: [
          'fee fields reported raw — units unverified (OQ-1); ranking is amountOut-based',
          'structural checks only — run explain_transaction + simulate_transaction, then sign deliberately',
        ],
        nextSteps: '1) explain_transaction(cbor)  2) simulate_transaction(cbor)  3) user signs in wallet  4) submit_signed_tx{buildId, witnessSet}',
      };
    },
  );

  reg(
    'build_lending_tx',
    'Build an UNSIGNED lending tx. Liqwid: supply/withdraw (marketId + decimal amount; UTxOs fetched from chain as hex CBOR if not given — pass utxos as hex strings in walletApi.getUtxos() format). Surf: passthrough request{poolId,address,...} for all 8 builders. Policy-gated; user signs.',
    WRITE,
    z.object({
      protocol: z.enum(['liqwid', 'surf']),
      action: z.enum([
        'supply', 'withdraw', 'borrow', 'repay',
        'deposit_liquidity', 'withdraw_liquidity', 'add_collateral', 'cancel_order',
        'repay_with_collateral', 'one_click_borrow_leverage',
      ]),
      marketId: z.string().optional(),
      amount: z.string().optional(),
      decimals: z.number().int().min(0).max(18).optional(),
      address: z.string().optional(),
      utxos: z.array(z.string()).optional(),
      collaterals: z.array(z.record(z.string(), z.any())).optional(),
      request: z.record(z.string(), z.any()).optional(),
    }),
    async (args: {
      protocol: 'liqwid' | 'surf'; action: string; marketId?: string; amount?: string; decimals?: number;
      address?: string; utxos?: string[]; collaterals?: Record<string, unknown>[]; request?: Record<string, unknown>;
    }) => {
      const address = args.address ?? deps.cfg.defaultSender;
      if (!address) throw new TypedError('VALIDATION', 'address is required — pass address or set config.defaultSender');
      deps.chain.assertAddress(address);
      const network = deps.cfg.network;
      const warnings: string[] = [];

      if (args.protocol === 'liqwid') {
        // Liqwid has no preprod endpoint — config preprod maps to preview (documented in app.ts).
        const effNet = network === 'preprod' ? 'preview' : network;
        if (!deps.liqwid.networkSupport.includes(effNet)) {
          throw new TypedError('UNSUPPORTED_NETWORK', `Liqwid has no ${network} endpoint`, { network });
        }
        if (!['supply', 'withdraw', 'borrow'].includes(args.action)) {
          throw new TypedError('NOT_IMPLEMENTED', `Liqwid action "${args.action}" is not wired — verified builders (OQ-5, probed 2026-12-19): supply, withdraw, borrow, modifyBorrow, liquidation (last two via rawTransactions passthrough). Surf covers borrow/repay-style actions today.`, {
            probeMethod: 'research/LOG.md C3 + M-section discovery',
          });
        }
        if (args.action === 'borrow' && (!args.collaterals || args.collaterals.length === 0)) {
          throw new TypedError('VALIDATION', 'liqwid borrow requires collaterals (non-empty array) — BorrowTransactionInput.collaterals; sub-shape undocumented upstream, verify on preview first (OQ-5 follow-up)');
        }
        if (!args.marketId || !args.amount) throw new TypedError('VALIDATION', 'liqwid requires marketId + amount (decimal string)');
        const markets = await deps.liqwid.allMarkets();
        const market = markets.find((m) => m.id.toLowerCase() === args.marketId!.toLowerCase());
        if (!market) {
          throw new TypedError('VALIDATION', `unknown Liqwid market "${args.marketId}"`, { available: markets.slice(0, 30).map((m) => m.id) });
        }
        if (market.batching) warnings.push(`market ${market.id} is BATCHING (frozen) — the builder may reject`);
        if (market.delisting) warnings.push(`market ${market.id} is DELISTING — withdraw/repay only`);
        const decimals = market.asset?.decimals ?? args.decimals ?? 6;
        const amountBase = parseToBaseUnits(args.amount, decimals);
        if (amountBase <= 0n) {
          throw new TypedError('VALIDATION', `amount must be positive — got "${args.amount}" (fail-closed)`, { amount: args.amount });
        }
        const assetKey =
          market.asset?.currencySymbol && /^[0-9a-f]{56}$/i.test(market.asset.currencySymbol)
            ? market.asset.currencySymbol
            : 'lovelace';
        deps.policy.assertWrite({
          adapterId: 'liqwid',
          network: network === 'preprod' ? 'preview' : network,
          asset: assetKey,
          amountBase,
          decimals,
        });
        let utxos = args.utxos;
        if (!utxos || utxos.length === 0) {
          utxos = await deps.chain.utxoCborHex(address); // hex CBOR (walletApi.getUtxos format)
        }
        if (utxos.length === 0) {
          throw new TypedError('VALIDATION', `no UTxOs at ${address.slice(0, 16)}… on ${network} — nothing to ${args.action}`);
        }
        const input = {
          marketId: market.id,
          amount: Number(amountBase),
          address,
          changeAddress: address,
          otherAddresses: [address],
          utxos,
        };
        const borrowInput = args.action === 'borrow'
          ? { ...input, collaterals: args.collaterals }
          : input;
        const raw = args.action === 'supply'
          ? await deps.liqwid.buildSupplyTx(borrowInput)
          : args.action === 'withdraw'
            ? await deps.liqwid.buildWithdrawTx(borrowInput)
            : await deps.liqwid.buildBorrowTx(borrowInput);
        const built = {
          id: newBuildId(),
          adapterId: 'liqwid',
          cbor: raw.cbor,
          explain: `Liqwid ${args.action} ${args.amount} ${market.displayName} (supplyAPY ${(market.supplyAPY ?? 0).toFixed(2)}%) for ${address.slice(0, 16)}…${args.action === 'borrow' ? ` with ${args.collaterals!.length} collateral input(s) — liquidation risk applies` : ''} — unsigned; user must sign`,
          structured: { marketId: market.id, action: args.action, amount: args.amount, decimals, utxoCount: utxos.length, collateralCount: args.collaterals?.length ?? 0 },
          createdAt: nowIso(),
        };
        deps.policy.recordConsumption({ adapterId: 'liqwid', asset: assetKey, amountBase, decimals });
        const expiresAt = expiresFromPolicy(deps);
        const rec = deps.buildStore.save(built, {
          sender: address,
          network,
          expiresAt,
          policyCtx: { adapterId: 'liqwid', asset: assetKey, amountBase: amountBase.toString(), decimals },
        });
        return { buildId: rec.id, adapterId: 'liqwid', cbor: rec.cbor, explain: built.explain, expiresAt, warnings, nextSteps: '1) explain_transaction  2) simulate_transaction  3) user signs  4) submit_signed_tx{buildId, signature}' };
      }

      // ---- Surf ----
      if (!(deps.surf.networkSupport as readonly string[]).includes(network)) {
        throw new TypedError('UNSUPPORTED_NETWORK', `Surf has no ${network} endpoint — lending builds are mainnet-only`, { network });
      }
      const method = SURF_METHODS[args.action];
      if (!method) throw new TypedError('VALIDATION', `unsupported surf action "${args.action}"`);
      const req: Record<string, unknown> = { ...(args.request ?? {}) };
      if (typeof req.poolId !== 'string' || !req.poolId) {
        throw new TypedError('VALIDATION', 'surf requires request.poolId — list via GET https://surflending.org/api/getPoolIds', { hint: 'pool ids look like "<txHash>:<index>"' });
      }
      req.address = req.address ?? address;
      deps.policy.assertWrite({ adapterId: 'surf', network });
      warnings.push('Surf amount caps are NOT enforceable until payload fields are confirmed (OQ-6) — mode gate + confirmation + audit still apply');
      if (args.action === 'one_click_borrow_leverage') {
        warnings.push('one_click_borrow_leverage is a HIGH-RISK leverage product — review the explanation carefully');
      }
      const surfAdapter = deps.surf as unknown as Record<string, (r: Record<string, unknown>) => Promise<{ id: string; adapterId: string; cbor: string; explain: string; structured: Record<string, unknown>; createdAt: string }>>;
      const built = await surfAdapter[method]!(req);
      const expiresAt = expiresFromPolicy(deps);
      const rec = deps.buildStore.save(built, { sender: String(req.address), network, expiresAt, policyCtx: { adapterId: 'surf' } });
      return { buildId: rec.id, adapterId: 'surf', cbor: rec.cbor, explain: built.explain, expiresAt, warnings, nextSteps: '1) explain_transaction  2) simulate_transaction  3) user signs  4) submit via wallet (Surf API has no submit endpoint) and report the hash for audit' };
    },
  );

  reg(
    'submit_signed_tx',
    'Submit a USER-SIGNED tx. Verifies the build record (expiry), re-runs structural checks, re-checks policy, then routes: minswap-aggregator → /finalize-and-submit-tx (needs witnessSet); liqwid → submitTransaction mutation (needs signature); surf → no submit endpoint (sign+submit via wallet).',
    WRITE,
    z.object({
      cbor: z.string().min(2),
      buildId: z.string().optional(),
      witnessSet: z.string().optional(),
      signature: z.string().optional(),
      adapter: z.string().optional(),
    }),
    async (args: { cbor: string; buildId?: string; witnessSet?: string; signature?: string; adapter?: string }) => {
      const record = args.buildId
        ? (deps.buildStore.get(args.buildId) ?? null)
        : (deps.buildStore.findByCbor(args.cbor) ?? null);
      const verify = verifyForSubmit(args.cbor, record, deps.cfg.policy.writeRules.txExpirySeconds);

      if (record?.policyCtx) {
        const pc = record.policyCtx;
        deps.policy.assertWrite({
          adapterId: pc.adapterId,
          network: record.network,
          asset: pc.asset,
          amountBase: pc.amountBase !== undefined ? BigInt(pc.amountBase) : undefined,
          decimals: pc.decimals,
          slippageBps: pc.slippageBps,
        });
      } else {
        // No record: still enforce mode + adapter gates (blind submits carry warnings).
        deps.policy.assertWrite({ adapterId: args.adapter ?? 'unknown', network: deps.cfg.network });
      }

      const adapterId = record?.adapterId ?? args.adapter;
      let txHash: string;
      let raw: unknown;
      if (adapterId === 'minswap-aggregator') {
        if (!deps.agg.networkSupport.includes(deps.cfg.network)) {
          throw new TypedError('UNSUPPORTED_NETWORK', `Minswap Aggregator has no ${deps.cfg.network} endpoint — cannot submit`, { network: deps.cfg.network });
        }
        if (!args.witnessSet) {
          throw new TypedError('VALIDATION', 'minswap-aggregator submission requires witnessSet (CIP-30 signTx output)', { hint: 'wallet.signTx(cbor) → witness set, merged or passed as-is' });
        }
        try {
          decodeCborHex(args.witnessSet); // structural check BEFORE hitting the network (fail-closed)
        } catch {
          throw new TypedError('VALIDATION', 'witnessSet is not valid CBOR hex — pass the wallet signTx() output unchanged', {});
        }
        raw = await deps.agg.submitSigned({ cbor: args.cbor, witnessSet: args.witnessSet });
        txHash = (raw as { txHash: string }).txHash;
      } else if (adapterId === 'liqwid') {
        if (!args.signature) {
          throw new TypedError('VALIDATION', 'liqwid submission requires signature (CIP-30 signTx output) — their mutation takes {signature, transaction: <unsigned cbor>}');
        }
        try {
          decodeCborHex(args.signature); // structural check BEFORE hitting the network (fail-closed)
        } catch {
          throw new TypedError('VALIDATION', 'signature is not valid CBOR hex — pass the wallet signTx() output unchanged', {});
        }
        raw = await deps.liqwid.submitTransaction(args.signature, args.cbor);
        txHash = JSON.stringify(raw).slice(0, 160);
      } else if (adapterId === 'surf') {
        throw new TypedError('NOT_IMPLEMENTED', "Surf's published API has no submit endpoint — submit the signed tx via your wallet (CIP-30) or a provider, then report the hash back so it can be audited", { docs: 'https://surflending.org/api-docs' });
      } else {
        throw new TypedError('NOT_IMPLEMENTED', 'no submission route for this tx — build it via build_swap_tx/build_lending_tx, or submit via your wallet and report the hash', { adapterHint: adapterId ?? null });
      }

      if (record) deps.buildStore.markSubmitted(record.id, txHash);
      const pending = deps.triggerStore.findPendingActionByCbor(args.cbor);
      if (pending) {
        deps.triggerStore.updatePendingAction(pending.id, { status: 'submitted', txHash });
        deps.triggerStore.pushHistory('action_submitted', { actionId: pending.id, txHash });
      }
      deps.audit.log({ event: 'tx_submitted', adapterId, txHash, buildId: record?.id ?? null, pendingActionId: pending?.id ?? null, blind: record === null });
      return {
        txHash,
        adapterId,
        buildId: record?.id ?? null,
        pendingActionId: pending?.id ?? null,
        submitResponse: raw,
        warnings: verify.warnings,
        nextSteps: `verify on https://cexplorer.io/tx/${txHash.slice(0, 80)}`,
      };
    },
  );

  reg(
    'list_pending_orders',
    'Pending swap orders for an address (Minswap aggregator order flow).',
    READ_NET,
    z.object({ address: z.string().min(1) }),
    async (args: { address: string }) => {
      const res = (await deps.agg.pendingOrders(args.address)) as { orders?: unknown[] };
      return {
        address: args.address,
        orders: Array.isArray(res?.orders) ? res.orders : [],
        asOf: nowIso(),
        source: 'minswap-aggregator /pending-orders',
      };
    },
  );

  reg(
    'cancel_swap_orders',
    'Build an UNSIGNED tx cancelling pending swap orders. Policy-gated; user signs.',
    WRITE,
    z.object({ sender: z.string().optional(), orders: z.array(z.any()).min(1) }),
    async (args: { sender?: string; orders: unknown[] }) => {
      if (!deps.agg.networkSupport.includes(deps.cfg.network)) {
        throw new TypedError('UNSUPPORTED_NETWORK', `Minswap Aggregator has no ${deps.cfg.network} endpoint — cancel builds are mainnet-only`, { network: deps.cfg.network });
      }
      const sender = requireSender(args, deps);
      deps.policy.assertWrite({ adapterId: 'minswap-aggregator', network: deps.cfg.network });
      const built = await deps.agg.cancelTx({ sender, orders: args.orders });
      const expiresAt = expiresFromPolicy(deps);
      const rec = deps.buildStore.save(built, { sender, network: deps.cfg.network, expiresAt, policyCtx: { adapterId: 'minswap-aggregator' } });
      return { buildId: rec.id, cbor: rec.cbor, explain: built.explain, expiresAt, nextSteps: 'sign + submit_signed_tx{buildId, witnessSet}' };
    },
  );

  // ============================== TRIGGERS ==============================

  reg(
    'create_trigger',
    'Arm a price trigger (e.g. ADA above $0.50 → swap/lend). When it fires — multi-source confirmed, wick-guarded — the daemon BUILDS the action tx and queues it for YOUR approval. v1 never auto-signs.',
    TRIGGER_MGMT,
    z.object({
      symbol: z.string().default('ADA'),
      direction: z.enum(['above', 'below']),
      threshold: z.string().min(1),
      action: z.discriminatedUnion('type', [
        z.object({
          type: z.literal('swap'),
          tokenOut: z.string().min(1),
          amount: z.string().min(1),
          decimals: z.number().int().min(0).max(18).optional(),
          slippageBps: z.number().int().min(0).max(10000).optional(),
        }),
        z.object({
          type: z.literal('lend_supply'),
          marketId: z.string().min(1),
          amount: z.string().min(1),
          decimals: z.number().int().min(0).max(18).optional(),
        }),
      ]),
      sender: z.string().optional(),
      expiresAt: z.string().optional(),
    }),
    async (args: {
      symbol: string; direction: 'above' | 'below'; threshold: string;
      action: TriggerAction & { type: string }; sender?: string; expiresAt?: string;
    }) => {
      const threshold = Number(args.threshold);
      if (!Number.isFinite(threshold) || threshold <= 0) {
        throw new TypedError('VALIDATION', 'threshold must be a positive number (USD)');
      }
      const sender = requireSender(args, deps);
      if (args.action.type === 'swap') {
        const tokenOut = normalizeTokenInput(args.action.tokenOut ?? '');
        if (!isTokenId(tokenOut)) throw new TypedError('VALIDATION', 'swap action requires a valid tokenOut id');
        parseAmount({ amount: args.action.amount, decimals: args.action.decimals }, 'lovelace');
      }
      if (args.action.type === 'lend_supply') {
        if (!args.action.marketId || !args.action.amount) throw new TypedError('VALIDATION', 'lend_supply requires marketId + amount');
        if (parseToBaseUnits(args.action.amount, args.action.decimals ?? 6) <= 0n) {
          throw new TypedError('VALIDATION', `trigger amount must be positive — got "${args.action.amount}" (fail-closed)`, { amount: args.action.amount });
        }
        const markets = await deps.liqwid.allMarkets();
        if (!markets.find((m) => m.id.toLowerCase() === args.action.marketId!.toLowerCase())) {
          throw new TypedError('VALIDATION', `unknown Liqwid market "${args.action.marketId}"`, { available: markets.slice(0, 30).map((m) => m.id) });
        }
      }
      const armedCount = deps.triggerStore
        .listJobs('armed')
        .filter((j) => !j.expiresAt || Date.parse(j.expiresAt) > Date.now()).length;
      const pd = deps.policy.evaluateTrigger(armedCount);
      if (!pd.allowed) {
        throw new TypedError('POLICY_DENIED', pd.reason ?? 'trigger policy denied', { rule: pd.rule });
      }
      if (args.expiresAt && Date.parse(args.expiresAt) <= Date.now()) {
        throw new TypedError('VALIDATION', 'expiresAt must be in the future');
      }
      const job = deps.triggerStore.createJob({
        kind: 'price',
        symbol: args.symbol.toUpperCase(),
        direction: args.direction,
        threshold: String(threshold),
        action: args.action as TriggerAction,
        sender,
        createdBy: 'mcp',
        ...(args.expiresAt ? { expiresAt: args.expiresAt } : {}),
      });
      deps.audit.log({ event: 'trigger_created', jobId: job.id, symbol: job.symbol, direction: job.direction, threshold: job.threshold, action: job.action, sender: sender.slice(0, 20) + '…' });
      const rules = deps.cfg.policy.triggerRules;
      return {
        job,
        note: `daemon evaluates every ${deps.cfg.daemonIntervalSeconds}s; firing requires ${rules.consecutiveSamplesRequired} consecutive crossing samples from ≥2 agreeing sources (freshness <${rules.freshnessSeconds}s). On fire: tx is BUILT and queued via list_pending_actions for your approval.`,
      };
    },
  );

  reg(
    'list_triggers',
    'List trigger jobs and pending actions.',
    READ_LOCAL,
    z.object({ status: z.enum(['armed', 'fired', 'cancelled', 'expired', 'error']).optional() }),
    async (args: { status?: 'armed' | 'fired' | 'cancelled' | 'expired' | 'error' }) => ({
      jobs: deps.triggerStore.listJobs(args.status),
      pendingActions: deps.triggerStore.listPendingActions(),
      asOf: nowIso(),
    }),
  );

  reg(
    'cancel_trigger',
    'Cancel an armed trigger.',
    TRIGGER_MGMT,
    z.object({ id: z.string().min(1) }),
    async (args: { id: string }) => {
      const job = deps.triggerStore.getJob(args.id);
      if (!job) throw new TypedError('VALIDATION', `no trigger with id ${args.id}`);
      if (job.status !== 'armed') throw new TypedError('VALIDATION', `trigger status is "${job.status}" — cannot cancel`);
      deps.triggerStore.updateJob(args.id, { status: 'cancelled' });
      deps.audit.log({ event: 'trigger_cancelled', jobId: args.id });
      return { cancelled: args.id };
    },
  );

  reg(
    'trigger_history',
    'Recent trigger events, job outcomes and pending-action history.',
    READ_LOCAL,
    z.object({ limit: z.number().int().min(1).max(200).default(50) }),
    async (args: { limit: number }) => ({
      history: deps.triggerStore.history(args.limit),
      jobs: deps.triggerStore.listJobs().slice(0, args.limit),
      actions: deps.triggerStore.listPendingActions().slice(0, args.limit),
    }),
  );

  reg(
    'list_pending_actions',
    'Transactions built by fired triggers, awaiting YOUR approval (full CBOR included for signing).',
    READ_LOCAL,
    z.object({ status: z.enum(['awaiting_approval', 'submitted', 'expired', 'cancelled', 'failed']).optional() }),
    async (args: { status?: 'awaiting_approval' | 'submitted' | 'expired' | 'cancelled' | 'failed' }) => ({
      actions: deps.triggerStore.listPendingActions(args.status ?? 'awaiting_approval'),
      asOf: nowIso(),
      note: 'sign each cbor in your wallet, then submit_signed_tx{cbor, witnessSet|signature} — expired actions must be rebuilt',
    }),
  );

  // ============================== POLICY ==============================

  reg(
    'get_policy',
    'Current policy snapshot (mode, network, caps) + state counters.',
    READ_LOCAL,
    z.object({}),
    async () => ({
      ...deps.policy.snapshot(),
      configPath: deps.loaded.path,
      dir: deps.loaded.dir,
      state: {
        buildsTracked: deps.buildStore.list().length,
        triggersArmed: deps.triggerStore.listJobs('armed').length,
        pendingActions: deps.triggerStore.listPendingActions('awaiting_approval').length,
      },
    }),
  );

  reg(
    'propose_policy_change',
    'Write a policy-change PROPOSAL file. NEVER applied automatically — a human must review and edit config.json (the model cannot self-escalate its own limits).',
    POLICY_LOCAL,
    z.object({ proposal: z.record(z.string(), z.any()), reason: z.string().min(1) }),
    async (args: { proposal: Record<string, unknown>; reason: string }) => {
      const dir = join(deps.loaded.dir, 'proposals');
      if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
      const p = join(dir, `pending-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
      writeFileSync(p, JSON.stringify({ proposedAt: nowIso(), reason: args.reason, proposal: args.proposal, applied: false }, null, 2));
      deps.audit.log({ event: 'policy_proposed', path: p, reason: args.reason });
      return {
        proposalPath: p,
        applied: false,
        note: 'A human must review and apply this to config.json manually. Proposals never take effect on their own.',
      };
    },
  );
}