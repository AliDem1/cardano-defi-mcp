# 02 — Integration Specs

> Per-target technical specifications. Every endpoint/field listed was either live-verified **[LIVE]** on
> 2026-12-19 or taken from official specs/docs **[DOC]**. Saved artifacts referenced by path.
> Effort scale: **S** ≈ <1 dev-day · **M** ≈ 1–3 dev-days · **L** > 3 dev-days (each incl. tests).
> Open questions referenced as OQ-n → [docs/07-open-questions.md](07-open-questions.md).

---

## 1. Minswap Aggregator API — PRIMARY SWAP LAYER

| | |
|---|---|
| Base URL | `https://agg-api.minswap.org/aggregator` [LIVE] |
| Auth | **None** (OpenAPI has no securitySchemes) [LIVE] |
| Rate limit | 100 req/s per client IP; 429 on excess [DOC] |
| Networks | Production (mainnet) server only in spec [DOC] — preprod unknown (OQ-2) |
| Docs | https://docs.minswap.org/developer/aggregator-api |
| Spec artifact | `research/api-specs/minswap-aggregator-openapi.yaml` (43 KB) + `minswap-agg*.json` per-endpoint |
| Protocol coverage (19) | MinswapV2, Minswap, MinswapStable, MuesliSwap, Splash, SundaeSwapV3, SundaeSwap, SundaeSwapStable, SundaeSwapV4, VyFinance, CswapV1, WingRidersV2, WingRiders, WingRidersStableV2, Spectrum, SplashStable, ChakraBondingCurve, OpenDjedV1, DanogoCLMMV1 [DOC] |

### Endpoints

| Method | Path | Purpose | Key fields |
|--------|------|---------|------------|
| GET | `/ada-price` | ADA/USD spot | query param `currency` (required — missing → 400 [LIVE]); returns `{currency, value:{price, change_24h}}` [LIVE] |
| GET | `/wallet` | balances + token info for an address | [DOC — schema saved] |
| POST | `/tokens` | token search/filter | req: `query`, `only_verified`; opt: `assets`, `search_after`; returns `token_id`, `ticker`, `price_by_ada`, `price_by_usd`, `decimals`, `project_name`, `logo` [LIVE] |
| POST | `/estimate` | optimal cross-DEX route + pricing | req: `amount` (decimal string or base units per `amount_in_decimal`), `token_in` (`lovelace` for ADA, else `<policyId><tokenName>`), `token_out`, `slippage` (%); opt: `include_protocols`, `exclude_protocols`, `allow_multi_hops`, `allow_non_atomic_multi_hops`, `partner`, `amount_in_decimal`; returns `amount_out`, `min_amount_out`, `total_lp_fee`, `total_dex_fee`, `deposits`, `avg_price_impact`, `paths[][]` (per-hop `pool_id`, `pool_out_ref`, `protocol`), `aggregator_fee`, `callback_paths` (non-atomic hops) [LIVE+DOC] |
| POST | `/build-tx` | **unsigned swap tx** | req: `sender` (address: pays fees, provides inputs, receives outputs), `min_amount_out`, `estimate` (must exactly match a prior `/estimate`); opt: `amount_in_decimal`, `extra_output`, `inputs_to_choose`; returns `{cbor}` [DOC — schema saved] |
| POST | `/finalize-and-submit-tx` | submit signed tx | req: `cbor`, `witness_set` [DOC] |
| GET | `/pending-orders` | pending swap orders for wallet | [DOC] |
| POST | `/cancel-tx` | build cancel-order tx | req: `sender`, `orders` [DOC] |

### Canonical flow (adapter `minswap-aggregator.ts`)

```
quote   = POST /estimate {amount, token_in, token_out, slippage, allow_multi_hops:false}
tx      = POST /build-tx {sender, min_amount_out: quote.min_amount_out, estimate: <same body>}
explain = decode tx.cbor → human-readable (tool: explain_transaction)
sign    = user wallet (CIP-30) / OWS / handoff
submit  = POST /finalize-and-submit-tx {cbor, witness_set}   OR any provider submit
```

### Quirks & risks
- ⚠️ **Fee semantics**: tiny test quote (1.5 ADA→MIN) returned `total_dex_fee: "1900000"` (1.9 ADA) > input
  and `aggregator_fee: "850000"` — units/meaning unverified. **Must confirm with Minswap before prod** (OQ-1).
- `estimate` object must match `/build-tx` exactly — cache the estimate body verbatim; re-estimates change
  `min_amount_out` validity (build re-estimates route internally and fails if worse than `min_amount_out`).
- Non-atomic multi-hops (`callback_paths`) chain orders across txs — **v1: atomic routes only**
  (`allow_non_atomic_multi_hops:false`).
- No LP endpoints → LP management stays out of v1 (non-goal N4).
- `partner` field in `/estimate` — investigate whether partner attribution/fees apply to us (OQ-1).

**Effort: S–M** (8 endpoints, one auth-less JSON API; main risk is fee semantics + preprod absence).

---

## 2. Minswap Metrics API — prices/pools/analytics

| | |
|---|---|
| Base URL | `https://api-mainnet-prod.minswap.org` [LIVE ✓] |
| Auth | None; 429 + exponential backoff recommended [DOC] |
| Docs | https://docs.minswap.org/developer/minswap-apis |

| Method | Path | Notes |
|--------|------|-------|
| GET | `/v1/assets` | paginated (`search_after`), `term`, `limit≤100`, `only_verified` [LIVE] |
| POST | `/v1/assets/metrics` | price/volume/liquidity/mcap/supply; sort fields incl. `volume_24h`, `liquidity`; `currency: ada\|usd` |
| GET | `/v1/assets/:id/metrics` | `:id` = `{policyId}{tokenName}` hex |
| GET | `/v1/assets/:id/price/candlestick` | OHLCV; `interval` 1m…1M; `start_time`/`end_time` ms |
| GET | `/v1/assets/:id/price/timeseries` | `period` 1d…all |
| POST | `/v1/pools/metrics` | pool list w/ `liquidity_a/b`, `trading_fee_apr`, volumes |
| GET | `/v1/pools/:id/metrics` (+ `/price/candlestick`, `/price/timeseries`, `/volume/timeseries`, `/tvl/timeseries`, `/fees/timeseries`) | `:id` = LP asset id |

Types note: pool `type: Protocol` enum includes CswapV1, VyFinance, MuesliSwap, DanogoCLMMV1 — metrics may
span protocols beyond Minswap pools (verify during build).

**Effort: S** (read-only REST; feeds `pool_stats`, `token_price`, chart tools).

---

## 3. DexHunter API — SECONDARY SWAP LAYER (limit orders + DCA)

| | |
|---|---|
| Base URLs | `https://api-us.dexhunterv3.app` (main), `https://charts.dhapi.io` (charts) [DOC] |
| Auth | `X-Partner-Id: <partnerCode>` header on every request [DOC] |
| Key acquisition | Self-serve: https://app.dexhunter.io/partners → connect wallet → company name + fee % → `partnerName` (widget) + `partnerCode` (API) [DOC] |
| Business model | **Revenue share** — partner earns on swaps through the integration [DOC] |
| Docs | https://docs.dexhunter.io · https://dexhunter.gitbook.io/dexhunter-partners/api-reference/api |
| Support | support@dexhunter.io · https://discord.gg/sCrG7zVn |
| DEX coverage (14) | Minswap V1/V2, SundaeSwap V1/V3, WingRiders, WingRiders V2, Splash, VyFinance, CSWAP, MuesliSwap, ChadSwap, SnekFun, Chakra, Shadow Book (limit/DCA on subsets) [DOC] |

### Endpoints [DOC]

| Group | Endpoints |
|-------|-----------|
| Trading | `POST /swap/build`, `/swap/estimate`, `/swap/limit/build`, `/swap/limit/estimate`, `/dca/create` |
| Orders | `POST /swap/orders/{addr}`, `/swap/ordersByPair`, `/swap/cancel`, `/swap/bulkcancel` |
| Data | `GET /swap/adaValue`, `/swap/averagePrice/ADA/{id}`, `/stats/pools/ADA/{id}`, `/stats/pairs/{id}`, `/stats/daily_stats/ADA/{id}`, `/swap/tokens`, `/swap/token/{id}`; `POST /charts`, `/trending` |

### Canonical flow [DOC]

```
build   → POST /swap/build          → { cbor }
sign    → wallet.signTx(cbor, true) → signatures
witness → POST /swap/sign {txCbor, signatures} → signed cbor
submit  → wallet.submitTx(signed)   → tx hash
```

Note: their flow signs client-side then posts witnesses to `/swap/sign` for merging — our adapter should
support both this and generic witness merge (`Transaction.addVKeyWitnessesHex` / CIP-30 semantics).

### Unknowns (OQ-4)
Rate limits, preprod support, SLA, partner terms (fees/revenue-split mechanics), whether `X-Partner-Id`
requires an approved application vs instant issuance.

**Why secondary:** needs a key + partnership; unique value = **limit orders & DCA** (Minswap agg has
neither) + revenue share. Use for: DCA schedules, limit orders, quote-comparison backup.

**Effort: M** (after key obtained; more endpoints, partner onboarding step).

---

## 4. Liqwid GraphQL — PRIMARY LENDING (+ their swap aggregator)

| | |
|---|---|
| Endpoints | mainnet `https://v2.api.liqwid.finance/graphql` · preview `https://v2.api.preview.liqwid.dev/graphql` [DOC] |
| Auth | None; identify via header `X-App-Source: <app-name>` [DOC] |
| Testnet | **preview ✓** |
| Docs | https://docs.liqwid.finance/docs/v2/developers/api-documentation |
| Artifacts | `research/api-specs/liqwid-schema-introspection.json`, `liqwid-probe-output.txt` (full route map) |
| Support | Discord ticket for custom fees / complex integrations: https://discord.gg/PZ3GUWamY8 |

### Route map (error-driven probing, [LIVE] — server blocks deep introspection, OQ-5)

```
query {
  currencyExchangeRate { source target value timestamp }
  analytics  { overview(startDate,endDate) markets(...) marketParamsHistory(...) marketHistory(...) fees(...) }
  meta       { apiVersion network }
  liqwid {
    data { proofOfStakeApy asset(input) assets(input) market(input) markets(input)
           loans(input) supply(input) borrow(input) liquidity(input) interpolatedDeposits(input) }
    transactions { supply(input) withdraw(input) … }   # documented; borrow/repay/claim unconfirmed
    calculations { … }
  }
  swap { estimate(estimateInput) build(buildInput) notify(input) cancel(input)
         orders(input) tokens(input) tokensMetadata(input) dexes(type) }   # their aggregator!
  agora   { data transactions }        # undocumented — probe before use
  realfi  { data transactions }        # undocumented (RWA?) — probe before use
  historical { transactions(input) yieldEarned(input) transactionMarketState(input)
               transactionMarketParams(input) transactionOracle(input) }
  lq { totalSupply circulatingSupply treasury staked price(input) currencySymbol }
}
mutation { submitTransaction(input:{signature, transaction}) mergeWitnessesAndSubmitTx(...) }
```

### Documented lending flow [DOC + LIVE markets query]

```
1. markets:  liqwid.data.markets(input:{perPage,page}) → id, displayName, supplyAPY, borrowAPY,
             batching/private/delisting flags, exchangeRate, receiptAsset(qToken policyId), asset.price/decimals
2. build:    liqwid.transactions.supply(input:{marketId, amount(base units!), address, changeAddress,
             otherAddresses[], utxos[]}) → { cbor }        (withdraw analogous; amount in asset base units,
             convert qTokens via exchangeRate × 10^decimals)
3. sign:     CIP-30 wallet.signTx(cbor) → signature
4. submit:   mutation submitTransaction(input:{signature, transaction: <unsigned cbor>})
             OR submit via wallet/provider
```

Live sample [LIVE]: 35 markets; ADA supplyAPY 0.578%, borrowAPY 0.723%, price 0.13334 USD; responses carry
`__responseCacheId` (server-side caching — cache politely).

### Quirks & rules
- Amounts in **base units** (no decimals); pretty amounts × 10^decimals.
- `batching:true` → market frozen; `delisting:true` → repay/withdraw only; `private:true` → skip.
- qToken (receipt) vs underlying conversion via `exchangeRate`.
- `utxos` + `otherAddresses` come from the wallet (CIP-30 `getUtxos`/`getUsedAddresses`) — our handoff mode
  must collect these from the client or a provider read.
- Introspection blocked → maintain a **recorded schema fixture** in tests; re-probe with the documented
  bogus-field method when upgrading.
- **Build-phase updates (LOG M6–M8):**
  - `LiqwidTransactions` exposes **supply, withdraw, borrow, modifyBorrow, liquidation, mintPreviewTokens**
    (fixtures `liqwid/oq5-*`) — OQ-5 resolved; borrow `collaterals` sub-shape still unconfirmed (OQ-5b).
  - Built-in swap aggregator confirmed: `swap.dexes` lists routed DEXes (Minswap, MinswapV2, SundaeSwap, …);
    estimate/build/notify/cancel/orders/tokens fields probed.
  - **APY units quirk:** docs claim "decimal form (×100)" but live ADA `supplyAPY: 0.578` is clearly PERCENT —
    adapters normalize /100 (0.578 → 0.00578).
  - `preprod` config maps to the preview endpoint (docs list preview only).

**Adapter capabilities:** `lending_rates`, `positions` (data.supply/borrow/loans), `build_lending_tx`
(supply/withdraw now; borrow/repay pending OQ-5), `swap` root as an alternate quote source.

**Effort: M** (rich schema, CBOR flow well-documented, preview env for tests; probe work for undocumented roots).

---

## 5. Surf (Flow Lending) REST — PRIMARY LENDING

| | |
|---|---|
| Base URL | `https://surflending.org/api` [LIVE ✓ getPoolIds] |
| Auth | None documented [DOC] |
| Spec | https://surflending.org/api/openapi (saved: `research/api-specs/surf-openapi.json`, "Flow Lending V1 API" v1.1.0) · UI: https://surflending.org/api-docs |
| V2 site | https://v2.surflending.org · app: https://v2.surflending.org/app · docs: https://docs.surflending.org |
| Contracts | https://github.com/flow-lending/flow-lending-smart-contracts — ⚠️ linked from their dev page but currently 404/private (checked 2026-12-19); org shows only `minswap-tokens` + `incidents` public. Ask for repo access via Discord ticket (OQ-6) |
| Integration support | Team explicitly invites wallets/aggregators/bots — Discord ticket (link on developers page) |

### Endpoints (from saved OpenAPI [LIVE])

| Type | Endpoints |
|------|-----------|
| Reads (GET) | `/getPoolIds` ✓LIVE · `/getAllPoolInfos` · `/getPositions` · `/getAllPositions` · `/getOrders` · `/getOrderInfo?outRef=` |
| Builders (POST → `CborResponse`) | `/borrow` · `/repay` · `/depositLiquidity` · `/withdrawLiquidity` · `/addCollateral` · `/cancelOrder` · `/repayWithCollateral` · `/oneClickBorrowLeverage` |

Request/response schemas are in the saved OpenAPI (incl. `BaseRequest`, per-action payloads, `OutRef`,
`PoolInfo`, `LeverageMetrics`, `ErrorResponse`) — adapter implements directly from spec.

### Quirks & risks
- ⚠️ Spec is titled **V1** while the app is **V2** — confirm builders work against current V2 pools (OQ-6).
- Position model: pool positions + orders + collateral; `oneClickBorrowLeverage` = leverage product (guard
  with policy caps; destructive-level risk).
- No documented rate limits — be polite (cache reads, ≤1 req/s).
- **Build-phase updates (LOG M4–M5):**
  - `getAllPoolInfos` live shape is `{ poolInfos: { [poolId]: PoolInfo }, unavailablePools, stalePools,
    complete, generatedAt }` — a **map, not an array** (OpenAPI `AllPoolInfosResponse` confirms). Adapter
    normalizes to `PoolInfo[]` with `poolId` injected; symbol from `asset.ticker`.
  - **Rate units undocumented** (OpenAPI: just `number`): live ADA pool `supplyApy 0.0498 / borrowApr 0.2808 /
    historicalApy 0.3719`. Decimal reading ⇒ implausible 28–37% ADA borrow; percent reading ⇒ Liqwid-consistent
    0.05–0.4%. **Percent assumed**; every RateQuote carries a `meta.units` honesty note; confirmation requested (OQ-6).
  - Builders take `{ request: { poolId, address, amount, … } }`; live discovery probes surfaced business rules
    (e.g. **min 20 ADA borrow**); invalid input returns 500/400 `{error}` — adapters map by body shape with
    `retry5xx: false`.

**Effort: M** (spec-complete REST; 14 endpoints; V1/V2 question is the main risk).

---

## 6. FluidTokens Provider API — SECONDARY LENDING (gated)

| | |
|---|---|
| Base URL | `https://api.fluidtokens.com` (401 without key [LIVE]) |
| Auth | `x-api-key`; access request → fluidtokens@gmail.com [DOC] |
| Docs | OAS 3.1: https://api.fluidtokens.com/docs · user docs: https://docs.fluidtokens.com/cardano/lending |

| Type | Endpoints |
|------|-----------|
| Market data | `GET /providers/token-pairs-info` |
| Positions | `GET /providers/positions-summary` · `/providers/liquidity/pools/lender/{address}` · `/providers/liquidity/loans/lender/{address}` |
| Stats | `GET /providers/liquidity/pools/stats` · `/providers/liquidity/units/{unit}/stats` |
| Pool lifecycle | `POST /providers/pools/new` · `/pools/borrow` · `/pools/cancel` · `/pools/modify` |

Quirks: "Provider API" naming suggests it may be scoped to their app/providers — **confirm third-party
agent use is sanctioned** (OQ-7). V3 model: lender pools + P2P loans; lender position = NFT bond (position
tracking must resolve NFTs; chain reads needed).

**Effort: S after key** (clean OAS; gated on approval + key issuance).

---

## 7. Indigo — COMPOSE OFFICIAL MCP + DIRECT REST READS

| | |
|---|---|
| Official MCPs | `@indigoprotocol/indigo-mcp` 0.5.1 (69 tools) · `@indigoprotocol/cardano-mcp` 1.0.12 (6 wallet tools) [REG; repos pushed 2026-12-14/15] |
| REST base | `https://analytics.indigoprotocol.io/api` [LIVE] — versioned paths: `/api/v3/loans` ✓, `/api/v3/liquidations` ✓, `/api/v3/assets` ✓, `/api/v3/analytics/tvl` ✓; unversioned: `/api/assets` ✓ |
| Published OpenAPI | https://analytics.indigoprotocol.io/api/docs/v1 — **stale** (declares retired `/api/v1`); saved for reference: `research/api-specs/indigo-openapi.json` |
| Living reference | indigo-mcp source: `research/raw/indigo-mcp-indexer-client.ts` (base-URL normalization + v1-retirement notes), `indigo-mcp-sdk-config.ts`, `indigo-mcp-.env.example` |
| Config | `https://config.indigoprotocol.io/mainnet/mainnet-system-params-v3-0-1.json` [LIVE] |
| Env (theirs) | `INDEXER_URL`, Blockfrost key; optional x402 payments via `https://mcp.openmm.io` (EVM payer key, USDC-on-Base — unrelated to Cardano keys) |

### What indigo-mcp already provides (69 tools — do not rebuild)
iAsset prices (iUSD/iBTC/iETH/iSOL/iEUR/iJPY/iADA), INDY price, CDP browse/filter, **owner lookups by
address/key-hash**, CDP health analysis (collateral ratio, liquidation risk), stability pool state, INDY
staking, protocol analytics (TVL/APR/DEX yields), governance polls, redemption order book, **DEX proxy
(Steelswap swaps, Iris pools)**, and write tools returning **unsigned CBOR**: `open_cdp`, `deposit_cdp`,
`withdraw_cdp`, `close_cdp`, `mint_cdp`, `burn_cdp`, `liquidate_cdp`, `redeem_cdp`, `freeze_cdp`,
`merge_cdps`, `leverage_cdp`, `redeem_rob`, oracle interest feeding, staking rewards, collector UTXOs/IPFS.

### Integration plan
1. **v1**: document side-by-side install (`claude mcp add indigo npx @indigoprotocol/indigo-mcp` + our server);
   our portfolio tool reads Indigo positions via direct REST (`/api/v3/loans`, owner-filtered) — no key needed.
2. **v1.5 (optional)**: our server can *proxy/wrap* selected indigo-mcp tools (subprocess MCP client) so
   users get one server; requires handling their env (Blockfrost key) and tool-name namespacing (OQ-8).
3. **Never** adopt their `cardano-mcp` SEED_PHRASE pattern.

### Quirks
- **Pyth 280-second deadline**: price-dependent write tools embed a Pyth price; tx must be submitted within
  280s of the price update or it's rejected at build — our trigger/daemon flows must account for this
  (rebuild, don't submit stale).
- Write tools need address + (for edits) `cdpTxHash`/`cdpOutputIndex` — position enumeration first.

**Effort: S** (compose + read adapter) / **M** (if wrapping their MCP as subprocess).

---

## 8. Dano (Danogo CLMM) — via aggregator; SDK optional later

| | |
|---|---|
| SDK | npm `danogo-clmm` 0.1.6 (2026-04-13) · repo https://github.com/dano-finance/clmm-sdk (push 2026-09-10, 0★, 1 open issue, branch `init-sdk`) |
| API surface | `new DanogoClmm()`; `calculateSwapOut(client, {pools:[{poolOutRef, deltaAmount, stakingOutRef?}]})`; `submitSwap(client, {pools:[{poolOutRef, deltaAmount, minOutChangeAmount, stakingOutRef?}], protocolConfigOutRef})` — multi-pool routing built in |
| Requirements | `@evolution-sdk/evolution` (README cites **0.32.2 — nonexistent**; latest 0.8.0 ⚠️ OQ-9), Kupo + Ogmios provider, preprod & mainnet |
| Patterns | examples inject mnemonic (`withSeed`) — ⚠️ must refactor to unsigned-CBOR handoff for our safety model |
| Quirk | ADA-pool first-swap-per-epoch requires `stakingOutRef` (epoch staking credential UTxO) |
| Aggregator path | `DanogoCLMMV1` is in the Minswap Aggregator enum → **v1 uses aggregator, not SDK** |
| Platform | DEX + lending ("all-in-one", cross-pool collateral per cardano.org); TVL $4.2M, 30d volume $7.4M, 30d fees $22.9K [LIVE DefiLlama] |

**Effort: S via aggregator** (already covered) · **M** for direct SDK later (after OQ-9 resolves + refactor).

---

## 9. SundaeSwap — via aggregator; SDK for LP/farming later

- SDKs [REG]: `@sundaeswap/core` 3.8.0 (**2026-12-12 — fresh**), `@sundaeswap/yield-farming` 4.0.0,
  `@sundaeswap/gummiworm` 2.0.16 (their L2/V4 tech) — on `@blaze-cardano/sdk` 0.3.3 / `data` 0.6.11.
- Repo https://github.com/SundaeSwap-finance/sundae-sdk (push 2026-12-12) · docs https://sundaeswap-finance.github.io/sundae-sdk · app https://app.sundae.fi
- Blaze: https://github.com/butaneprotocol/blaze-cardano (push 2026-12-17) — active, modern TS tx library.
- Aggregator enums: SundaeSwap, SundaeSwapV3, SundaeSwapStable, SundaeSwapV4 (Minswap agg); SundaeSwap V1/V3 (DexHunter).
- **v1: aggregator only.** SDK revisit for LP/farming (non-goal N4) — SDK is healthy if we get there.

**Effort: S via aggregator.**

---

## 10. WingRiders / MuesliSwap / Splash / CSWAP / VyFinance / others — aggregator-covered

| Protocol | Direct dev surface | v1 approach |
|----------|--------------------|-------------|
| WingRiders | No public DEX SDK (org repos: `dex-serializer`, `dex-blockfrost-adapter` (2023), `dex-v2-contracts` Haskell; also maintains **OWS** + **CAB**) | Minswap agg: WingRiders, WingRidersV2, WingRidersStableV2 · DexHunter: both ✓ |
| MuesliSwap | Read API `https://api.muesliswap.com` (`/list`, `/price`, `/trades`, `/orderbook`, `/liquidity/pools`) — docs say "incomplete, subject to change"; **unreachable at test time [X]** | Minswap agg: MuesliSwap · DexHunter ✓ |
| Splash | splash.trade; no API found | Minswap agg: Splash, SplashStable · DexHunter ✓ · Nexus ✓ |
| CSWAP | cswap.fi | Minswap agg: CswapV1 · DexHunter ✓ |
| VyFinance | vyfi.io | Minswap agg: VyFinance · DexHunter ✓ |
| Spectrum / Chakra / SnekFun / Shadow Book / ChadSwap / SaturnSwap / TeddySwap / GeniusYield / OpenDjed | none found | Minswap agg enum (Spectrum, ChakraBondingCurve, OpenDjedV1) / DexHunter / Nexus (TeddySwap, GeniusYield orderbooks; SaturnSwap routing) |

No direct integrations in v1 — **effort: 0** (aggregator coverage). Revisit if an aggregator drops one.

---

## 11. Read/data adapters

### 11.1 DefiLlama (free) [LIVE]
- `GET https://api.llama.fi/protocols` (all protocols; `chainTvls.Cardano`), `/chains`, `/protocol/{slug}`
  (historical TVL + breakdowns), `/tvl/{protocol}`, `/v2/historicalChainTvl/Cardano`.
- ⚠️ Free yield endpoints (`/pools`, `/chart/{pool}`) **shut down 2026-11-13** → yields via AlphaGrowth/protocol APIs.
- Pro (`pro-api.llama.fi`, $300/mo, `x-api-key`) + official MCP (defillama.com/mcp, 23 tools) — optional.
- Docs: https://api-docs.defillama.com · llms.txt: https://api-docs.defillama.com/llms.txt
- **Effort: S.**

### 11.2 AlphaGrowth MCP (free, remote) [DOC/REG]
- Endpoint `https://alphagrowth.io/mcp` (Streamable HTTP, no auth) · **37 read-only tools** (TVL, fees,
  revenue, DEX volumes, **DeFi yield pools/APYs**, unlocks, treasuries; source-citation blocks) · registry `io.alphagrowth/data` · repo https://github.com/alphagrowth/alphagrowth-mcp
- Usage options: (a) recommend users add it alongside our server; (b) we call it as an MCP client internally
  for APY data in `lending_rates`/`portfolio_summary` (b adds a client dependency — decide at build, prefer (a) first).
- **Effort: S.**

### 11.3 Protocol-native reads (no keys)
- Liqwid `analytics`/`markets`/`historical.yieldEarned` [LIVE] · Surf `getAllPoolInfos`/`getAllPositions` [DOC] ·
  Indigo `/api/v3/*` [LIVE] · Minswap metrics API [LIVE] — these feed `lending_rates`, `positions`, `pool_stats`
  with protocol-accurate numbers (not aggregator estimates).
- **Effort: S–M** (normalization layer).

### 11.4 Prices for triggers
- CoinGecko `simple/price` (free, no key [LIVE]; rate limits/terms: https://docs.coingecko.com) ·
  Minswap agg `/ada-price` [LIVE] · Liqwid `asset.price` [LIVE] · (paid: Nexus currency-rate; on-chain-grade: Pyth Pro).
- Trigger design uses ≥2 sources with staleness checks (see architecture §7).
- **Effort: S.**

### 11.5 Chain reads / submission (provider-agnostic)
- Options: Blockfrost (free tier, https://blockfrost.io), Koios (community, https://koios.rest — mainnet `api.koios.rest`, plus preprod/preview subdomains), Maestro,
  Ogmios+Kupo (self-host), Nexus (paid; preprod/preview ✓). Mesh & Evolution both support these providers.
- v1: Blockfrost or Koios (free) with env-var key optional; submission via provider OR protocol endpoints
  (Minswap agg finalize, Liqwid submitTransaction) — adapter decides.
- **Effort: M** (provider abstraction; reuse Mesh/Evolution types rather than reinventing).

### 11.6 cardano.delivery (events/triggers) [DOC]
- MCP endpoint `https://cardano.delivery/mcp` (Streamable HTTP, no auth; tools `create_webhook`,
  `poll_events`, `get_webhook_status`, `deactivate_webhook`) · docs https://cardano.delivery/docs/ ·
  API https://cardano.delivery/docs/api/ · llms.txt https://cardano.delivery/llms.txt
- Ephemeral agent webhooks: unauthenticated POST, self-expiring ≤24h, **inbox-poll mode** (no public endpoint
  needed — daemon polls), limits 5/hr per IP, ≤5 conditions, confirmations 1–10.
- Permanent: free account, 5 webhooks, API keys. 12 event types (transaction, block, delegation, epoch,
  proposal, vote, pool, withdrawal, mint, script, drep, account).
- Deliveries: JSON POST `{id, webhook_id, created, api_version, type, payload}`; header
  `Delivery-Signature: t=<unix>,v1=<HMAC-SHA256(secret, "${t}.${body}") hex>`; 10s timeout; dedupe by `id`;
  `User-Agent: cardano-delivery`; public http(s) targets only.
- **Mainnet only** (preprod "may come later") — trigger tests on mainnet with harmless conditions.
- **Effort: S–M** (webhook verify + inbox poller).

---

## 12. Optional paid boost — Nexus (GeroWallet)

- https://nexus.gerowallet.io · OpenAPI `/v3/api-docs` · SDK `@adlabs/nexus` 0.2.0 · status `/status`
- Networks: **mainnet, preprod, preview** (only multi-network data provider found — valuable for testing)
- Add-ons/mo: Market Data $19 (11 DEXes: Minswap, SundaeSwap, WingRiders, VyFi, Splash, TeddySwap,
  MuesliSwap, CSwap + orderbooks incl. GeniusYield; prices/candles/pools/RSI/sparklines), Wallet Analytics
  $15 (holdings, history, **FIFO P&L**), Transaction Builder $19 (unsigned CBOR: transfers/staking/governance,
  non-custodial), MCP Server $19 (25+ tools), Tax $49, IPFS $5 · Bundles: Data $19, Build+AI $19, Complete $29
- Base tiers: $9 / $29 / $79 / $199 / $499 (requests-per-month based); auth `X-Api-Key: nxs_…`
- DEX aggregator: Minswap, WingRiders, Splash, SaturnSwap ("you sign every swap")
- **Decision:** optional BYO-key adapter; not required for v1; strongest use = portfolio P&L + preprod tests.
- **Effort: S** (single REST client) — deferred unless user wants paid features.

---

## 13. Summary matrix

| Target | v1 role | Auth | Test env | Effort | Blocking OQs |
|--------|---------|------|----------|--------|--------------|
| Minswap Aggregator | **swaps (primary)** | none | ? (prod-only spec) | S–M | OQ-1, OQ-2 |
| Minswap Metrics | prices/pools | none | — | S | — |
| DexHunter | swaps secondary + **limit/DCA** | partner key | ? | M | OQ-4 |
| Liqwid GraphQL | **lending (primary)** + swap alt | none (header) | **preview ✓** | M | OQ-5 |
| Surf REST | **lending (primary)** | none | ? | M | OQ-6 |
| FluidTokens | lending secondary | x-api-key (email) | ? | S (gated) | OQ-7 |
| Indigo MCP + REST | CDP/synthetics | none (reads) | ? | S | OQ-8 |
| Dano | via aggregator | — | preprod (SDK) | S | OQ-9 (SDK only) |
| Sundae/WingRiders/others | via aggregator | — | — | S | — |
| DefiLlama + AlphaGrowth | market/yield reads | none | — | S | — |
| CoinGecko/Minswap price | trigger prices | none | — | S | — |
| cardano.delivery | event triggers | none/free | mainnet only | S–M | — |
| Blockfrost/Koios | chain reads/submission | free key opt | preprod ✓ | M | — |
| Nexus (optional) | P&L + preprod boost | paid key | preprod/preview ✓ | S | — |
| OWS (optional) | opt-in daemon signing | local | — | M | OQ-13 |

---

## 14. Data coverage matrix — rates/APY (probed live 2026-12-19)

Answers the user question *"what's the APY for lending this token to this pool?"* Provenance rules and the
four-rung fallback ladder: [03-architecture.md §4.1](03-architecture.md). Probe commands/results:
[research/LOG.md](../research/LOG.md) §K.

| Protocol | Supply/lend APY | Borrow/debt rate | LP fee APR | Verified source |
|----------|-----------------|------------------|------------|-----------------|
| Liqwid | ✅ `supplyAPY` (markets) | ✅ `borrowAPY` (markets) | — | native GraphQL [LIVE] |
| Surf | ✅ `supplyApy` + `historicalApy` + `supplyApyAdjustment` | ✅ `borrowApr` | — | native REST `getAllPoolInfos` [LIVE probe] |
| Indigo | — (CDP: `debtMintingFeePercent` 0.1%) | ✅ `interest.rate` (7.5% on iUSD probe) + `interest.unitaryInterest` | — | native `/api/v3/assets/{asset}` [LIVE probe]; historical-rate route naming in v3 TBD (OQ-8) |
| Dano (Danogo CLMM) | — | ⚠️ **GAP** — lending APR not found; no public Dano lending API | ✅ `trading_fee_apr` via Minswap metrics (16 Danogo pools in top-100, e.g. USDC→USDCx @ 1.56%) | Minswap metrics API [LIVE probe]; gap → OQ-19 |
| Minswap pools | — | — | ✅ `trading_fee_apr` | native metrics API [DOC+LIVE] |
| FluidTokens | ❓ P2P = lender-set custom APR; pool metrics unverified | ❓ | — | gated API (OQ-7); gap → OQ-19 |
| WingRiders / Sundae (V2–V4) / Splash / CSWAP / VyFinance / MuesliSwap | — | — | ✅ via Minswap metrics `type` enum (all appeared in top-100 probe) | Minswap metrics API [LIVE probe] |
| Cross-protocol yields (any) | ✅ AlphaGrowth MCP — hourly DEX/lending APYs incl. Minswap, Liqwid, Indigo | ✅ | ✅ | free remote MCP [DOC] — `third-party-indexer` rung |

**Findings:**
1. Rates for the big four (Liqwid, Surf, Indigo, Dano-CLMM-fees) are **natively available — no chain indexing needed**.
2. Real gaps are narrow: Dano *lending* APR, FluidTokens fields (pending key), Indigo v3 historical-rate route naming.
3. Every gap follows the ladder: team ask (OQ-19, rides existing outreach) → third-party indexer → labeled on-chain derivation only if demand is proven.
4. Minswap metrics API proven to be a genuine cross-protocol data source (top-100 pools span 13 protocol types) — useful beyond Minswap.