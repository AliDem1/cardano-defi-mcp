# Research Log — Verification Record

All verification performed **2026-12-19** (Asia/Dubai) against live endpoints, npm registry, and GitHub.
Provenance markers: **[LIVE]** = successful live call/registry fetch today · **[DOC]** = official documentation · **[X]** = failed/dead/unreachable.

Commands are reproducible with `curl`; artifacts saved under `research/`.

## A. Market data

| # | Target | Method | Result | Artifact |
|---|--------|--------|--------|----------|
| A1 | DefiLlama chain TVL | `GET https://api.llama.fi/chains` **[LIVE]** | Cardano chain TVL **$37,102,740** | — |
| A2 | DefiLlama protocols | `GET https://api.llama.fi/protocols` **[LIVE]** | 85 protocols with Cardano TVL. Top DeFi (ex-CEX/bridge): Minswap $10.4M, SundaeSwap V2+V3+V4 $6.3M, Dano $4.2M, Djed $2.7M, Indigo $2.7M, Surf $2.4M, FluidTokens $2.1M, Strike $1.5M, Liqwid $1.3M, Splash $1.3M, WingRiders $0.64M | — |
| A3 | CoinGecko free price | `GET https://api.coingecko.com/api/v3/simple/price?ids=cardano&vs_currencies=usd` **[LIVE]** | `{"cardano":{"usd":0.133234}}` — no key required | — |

## B. Minswap

| # | Target | Method | Result | Artifact |
|---|--------|--------|--------|----------|
| B1 | Metrics API | `GET https://api-mainnet-prod.minswap.org/v1/assets?limit=1` **[LIVE]** | 200, no auth | — |
| B2 | Aggregator `/estimate` | `POST https://agg-api.minswap.org/aggregator/estimate` (1.5 ADA→MIN, slippage 0.5, multi-hop) **[LIVE]** | 200. Routed via VyFinance pool; returned `amount_out`, `min_amount_out`, `paths[]`, `aggregator_fee`. ⚠️ Fee fields for tiny quote look inconsistent (`total_dex_fee` > input) — verify units with Minswap (OQ-1) | — |
| B3 | Aggregator `/ada-price` | `GET .../ada-price?currency=usd` **[LIVE]** | `{"currency":"usd","value":{"change_24h":4.87,"price":0.133}}` — `currency` param required | — |
| B4 | Aggregator `/tokens` | `POST .../tokens {"query":"MIN","only_verified":true}` **[LIVE]** | 200, token list with `token_id`, prices, decimals | — |
| B5 | Aggregator OpenAPI | `GET https://raw.githubusercontent.com/minswap/docs/refs/heads/master/openapi/api.yaml` **[LIVE]** | 43,207 bytes. 8 endpoints. **No securitySchemes** (open). Rate limit 100 req/s per IP. Server: production only | `research/api-specs/minswap-aggregator-openapi.yaml` + `minswap-agg*.json` (per-endpoint) |
| B6 | SDK freshness | npm + GitHub API **[LIVE/REG]** | `@minswap/sdk` 0.5.0 published 2026-03-21; repo last push 2026-03-22; 61★; deps include stale `@spacebudz/lucid` fork | — |

## C. Liqwid

| # | Target | Method | Result | Artifact |
|---|--------|--------|--------|----------|
| C1 | Root introspection | `POST https://v2.api.liqwid.finance/graphql` `__schema` query **[LIVE]** | Query roots: `currencyExchangeRate, analytics, meta, liqwid, agora, realfi, historical, lq, swap`. Mutations: `submitTransaction`, `mergeWitnessesAndSubmitTx` | `research/api-specs/liqwid-schema-introspection.json` |
| C2 | Deep introspection | full `__Type`/fragment query **[X]** | Server rejects nested type introspection ("Cannot query field type on __Type") and hides suggestions | `research/api-specs/liqwid-full-schema.json` (error payload) |
| C3 | Error-driven probing | bogus-field queries + regex type extraction **[LIVE]** | Full route map (see C4) | `research/api-specs/liqwid-probe-output.txt` |
| C4 | Route map | via C3 **[LIVE]** | `liqwid.data`: proofOfStakeApy, asset, assets, market, markets, loans, supply, borrow, liquidity, interpolatedDeposits · `liqwid.transactions`: supply, withdraw (documented; CBOR builders) · `liqwid.calculations` · **`swap` (SwapAggregatorRequests): estimate, build, notify, cancel, orders, tokens, tokensMetadata, dexes** · `agora`: data, transactions (undocumented) · `realfi`: data, transactions (undocumented) · `historical`: transactions, yieldEarned, transactionMarketState, transactionMarketParams, transactionOracle · `lq`: totalSupply, circulatingSupply, treasury, staked, price, currencySymbol · `analytics`: overview, markets, marketParamsHistory, marketHistory, fees · `meta`: apiVersion, network · `currencyExchangeRate`: source, target, value, timestamp | — |
| C5 | Live markets query | documented `GetBasicMarket` (perPage 2) **[LIVE]** | 35 markets; ADA supplyAPY 0.578%, borrowAPY 0.723%, price $0.13334; response includes `__responseCacheId` | — |
| C6 | Preview env | docs **[DOC]** | `https://v2.api.preview.liqwid.dev/graphql` (testnet) ✓ | — |

## D. Surf (Flow Lending)

| # | Target | Method | Result | Artifact |
|---|--------|--------|--------|----------|
| D1 | OpenAPI | `GET https://surflending.org/api/openapi` **[LIVE]** | "Flow Lending V1 API" v1.1.0. 6 read endpoints + 8 action builders (all return CBOR) | `research/api-specs/surf-openapi.json` |
| D2 | Live read | `GET https://surflending.org/api/getPoolIds` **[LIVE]** | 200, pool outRefs returned | — |
| D3 | V2 status | `https://v2.surflending.org/developers` **[DOC]** | V2 contracts in Aiken (open-sourcing pending); team explicitly invites aggregator/bot integrations via Discord ticket | — |

## E. FluidTokens

| # | Target | Method | Result | Artifact |
|---|--------|--------|--------|----------|
| E1 | Auth check | `GET https://api.fluidtokens.com/providers/token-pairs-info` (no key) **[LIVE]** | **401** — `x-api-key` required, as documented | — |
| E2 | API surface | `https://api.fluidtokens.com/docs` (OAS 3.1) **[DOC]** | Market data, positions-summary, liquidity by lender address, pool lifecycle (new/borrow/cancel/modify). Access by email: fluidtokens@gmail.com | — |

## F. Indigo

| # | Target | Method | Result | Artifact |
|---|--------|--------|--------|----------|
| F1 | Published OpenAPI | `GET https://analytics.indigoprotocol.io/api/docs/v1` **[LIVE]** | Spec exists (19 paths) but declares server `/api/v1` — **stale** | `research/api-specs/indigo-openapi.json`, `research/raw/indigo-openapi-raw.txt` |
| F2 | `/api/v1/assets` | **[X]** | 404 "route not found" — v1 retired | — |
| F3 | `/api/assets` | **[LIVE]** | 200 — on-chain iAsset data (hash, slot, version v3, mcr, oracle NFTs…) | — |
| F4 | `/api/v3/{loans,liquidations,assets,analytics/tvl}` | **[LIVE]** | All 200 — versioned paths are the live API | — |
| F5 | `/api/aprs`, `/api/liquidations` (unversioned) | **[X]** | 404 — versioned paths required for these | — |
| F6 | indigo-mcp source | raw GitHub fetch **[LIVE]** | `indexer-client.ts`: base `https://analytics.indigoprotocol.io/api`, `normalizeIndexerUrl()` strips trailing version, documents v1 retirement; `.env.example`: `INDEXER_URL`, Blockfrost key, optional **x402 payments via `https://mcp.openmm.io`** (USDC on Base, EVM payer key — Cardano keys never involved); deps: libsodium (local encryption), undici | `research/raw/indigo-mcp-indexer-client.ts`, `indigo-mcp-sdk-config.ts`, `indigo-mcp-.env.example` |
| F7 | SDK config | **[LIVE]** | `https://config.indigoprotocol.io/mainnet/mainnet-system-params-v3-0-1.json` | — |
| F8 | Official MCPs | npm + GitHub **[REG]** | `@indigoprotocol/indigo-mcp` 0.5.1 (2026-11-30, repo push 2026-12-14, 69 tools, write tools return unsigned CBOR, Pyth 280s deadline quirk); `@indigoprotocol/cardano-mcp` 1.0.12 (2026-11-29, push 2026-12-15, 6 wallet tools, `SEED_PHRASE` env — anti-pattern) | — |

## G. Dano (Danogo CLMM)

| # | Target | Method | Result | Artifact |
|---|--------|--------|--------|----------|
| G1 | SDK | npm `danogo-clmm` 0.1.6 (2026-04-13); repo push 2026-09-10, 0★, 1 open issue, branch `init-sdk` **[REG]** | `calculateSwapOut` / `submitSwap`, multi-pool routing, `stakingOutRef` needed for first ADA-pool swap per epoch; Kupo+Ogmios provider; examples use mnemonic (⚠️); preprod+mainnet | — |
| G2 | Dependency mismatch | npm registry **[LIVE]** | README requires `@evolution-sdk/evolution@0.32.2` — **version does not exist** (latest 0.8.0; 63 versions checked) ⚠️ (OQ-9) | — |
| G3 | Aggregator coverage | Minswap agg enum **[DOC]** | `DanogoCLMMV1` routable via Minswap Aggregator API | — |

## H. Other DEXes / aggregators

| # | Target | Method | Result | Artifact |
|---|--------|--------|--------|----------|
| H1 | DexHunter docs | docs.dexhunter.io + partner gitbook **[DOC]** | 15+ DEXes; `X-Partner-Id` auth; self-serve partner signup (app.dexhunter.io/partners → wallet connect → fee % → `partnerCode`); revenue share; build→signTx→`/swap/sign`→submitTx flow; limit orders + DCA; base `https://api-us.dexhunterv3.app` | — |
| H2 | MuesliSwap API | `GET https://api.muesliswap.com/list` **[X]** | HTTP 000 — unreachable at test time. Docs exist ("incomplete list, subject to change"). Covered via aggregators anyway | — |
| H3 | WingRiders SDK | GitHub org `wingriders` repo list **[LIVE]** | **No public DEX SDK.** Infra repos: `cab` (@wingriders/cab v2.1.7 app library), `ows-core` (OWS mirror), `dex-serializer`, `dex-blockfrost-adapter` (2023), `dex-v2-contracts` (Haskell). WingRiders/V2/StableV2 all covered by aggregators | — |
| H4 | Sundae SDK | npm + GitHub **[REG]** | `@sundaeswap/core` 3.8.0 (**2026-12-12, fresh**), `@sundaeswap/yield-farming` 4.0.0, `@sundaeswap/gummiworm` 2.0.16; on `@blaze-cardano/sdk` 0.3.3 + `data` 0.6.11 (2026-10-14); repo push 2026-12-12; Blaze repo push 2026-12-17 | — |
| H5 | Nexus (GeroWallet) | docs + pricing pages **[DOC]** | Add-ons: Market Data $19 (11 DEXes), Wallet Analytics $15 (FIFO P&L), Transaction Builder $19 (unsigned CBOR, non-custodial), MCP $19 (25+ tools), Tax $49; bundles $19/$19/$29; base $9–$499/mo; networks mainnet/preprod/preview; DEX aggregator: Minswap, WingRiders, Splash, SaturnSwap; OpenAPI `/v3/api-docs`; SDK `@adlabs/nexus` 0.2.0 | — |

## I. Signing / wallet / agent patterns

| # | Target | Method | Result | Artifact |
|---|--------|--------|--------|----------|
| I1 | Cardano portal doctrine | developers.cardano.org AI-agents curriculum (updated 2026-09-22) **[DOC]** | "The agent proposes and you sign" — unsigned tx + CIP-30 review boundary; treat any fund-moving server as custodial | — |
| I2 | CIP-30 | cips.cardano.org/cips/cip30 **[DOC]** | `signTx(tx, partialSign?)` → witness set only; keys never leave device; merge via `Transaction.addVKeyWitnessesHex` | — |
| I3 | OWS (Open Wallet Standard) | npm + README **[LIVE]** | `@open-wallet-standard/core` 1.4.5 (2026-11-12); **Cardano supported**: Ed25519-BIP32/CIP-1852, `addr1…`, payment `m/1852'/1815'/0'/0/0`, stake `…/0'/2/0`; local encrypted key custody, wipe-after-use; **pre-signing policy engine** (chain allowlists, expiry, custom executables); SDK+CLI+Python; MIT; docs.openwallet.sh | — |
| I4 | CAB | wingriders/cab README **[LIVE]** | @wingriders/cab v2.1.7 — "Cardano Application Backend": wallet mgmt, CIP-30 connector, Plutus V1/V2 tx planning, UTxO selection; browser+Node | — |
| I5 | ODATANO pattern | odatano.dev/docs/mcp + npm **[DOC/REG]** | `@odatano/core-mcp` 0.9.0 (2026-12-06): builds return `{id, unsignedTxCbor, fee}`; signing-request handoff → human/CIP-30 signs → verify → submit; "no operator rights"; `@odatano/defi` 0.6.0 = protocol constants + datum decoders (useful lib) | — |
| I6 | Indigo cardano-mcp signing | README **[DOC]** | `SEED_PHRASE` env + local Lucid Evolution signing — works but custodial pattern; **do not copy**; libsodium used for local encryption | — |

## J. Data / events / oracles

| # | Target | Method | Result | Artifact |
|---|--------|--------|--------|----------|
| J1 | DefiLlama API docs | api-docs.defillama.com + llms.txt **[DOC]** | Free (no key): `/protocols`, `/protocol/{slug}`, `/tvl/{p}`, `/v2/historicalChainTvl/{chain}`. **Free yield endpoints `/pools`, `/chart/{pool}` shut down 2026-11-13** → paid `/yields/v1/*`. Pro $300/mo. Official MCP: defillama.com/mcp, 23 tools, requires API plan | — |
| J2 | AlphaGrowth MCP | repo README **[LIVE]** | Endpoint `https://alphagrowth.io/mcp` (Streamable HTTP, **no auth, free**); **37 read-only tools** (TVL, fees, revenue, DEX volumes, **DeFi yield pools/APYs**, unlocks, treasuries); registry id `io.alphagrowth/data` | — |
| J3 | cardano.delivery | docs + llms.txt **[LIVE/DOC]** | Free mainnet webhooks. **MCP endpoint `https://cardano.delivery/mcp`** (Streamable HTTP, no auth; tools: create_webhook, poll_events, get_webhook_status, deactivate_webhook). Ephemeral agent webhooks: no account, ≤24h expiry, inbox-poll mode, 5/hr per IP. Permanent: free account, 5 webhooks, API keys. 12 event types (transaction, block, delegation, epoch, proposal, vote, pool, withdrawal, mint, script, drep, account). HMAC-SHA256 `Delivery-Signature: t=…,v1=HMAC(secret,"${t}.${body}")`; 10s timeout; dedupe by `id`. Mainnet only | — |
| J4 | Yaci Store MCP | store.yaci.xyz docs **[DOC]** | Self-hosted Java indexer v3-beta `mcp-server` module (off by default, unauthenticated `/mcp` — localhost only); analytics SQL (read-only DuckDB) + Cardano utilities; mainnet/preprod/preview/devnet; MIT | — |
| J5 | Pyth Pro (Cardano) | docs.pyth.network **[DOC]** | Consumer integration: `pyth-lazer-cardano` Aiken lib + Pyth websocket subscription + zero-withdrawal from Pyth withdraw script (on-chain consumption; Indigo uses it) | — |
| J6 | MCP spec latest | modelcontextprotocol.io/specification/latest **[DOC]** | **Revision 2026-07-28**. JSON-RPC 2.0, stateless, capability negotiation. Server primitives: tools/resources/prompts; client: roots/sampling/elicitation. Extensions: **Tasks** (async long-running ops), Skills, MCP Apps. Security: annotations untrusted unless trusted server; explicit user consent required before tool invocation | — |
| J7 | MCP TypeScript SDK | GitHub + npm **[REG]** | **v2 line**: `@modelcontextprotocol/server` + `@modelcontextprotocol/client` **2.6.0** (2026-12-17), implements 2026-07-28 spec; `McpServer` + `server.registerTool(name, {description, inputSchema}, handler)`; Standard Schema (Zod v4/Valibot/ArkType); stdio + Streamable HTTP; middleware pkgs (node/express/fastify/hono); Node/Bun/Deno; Apache-2.0. v1 `@modelcontextprotocol/sdk` 1.32.3 legacy (fixes ≥6 months post-v2) | — |
| J8 | Evolution SDK | npm + GitHub **[REG]** | `@evolution-sdk/evolution` 0.8.0 (2026-10-28), repo **IntersectMBO/evolution-sdk** (IOG official). `lucid-evolution` npm = 404 (renamed). CIP-30 pattern: `Client.make(mainnet).withCip30(walletApi)` | — |
| J9 | Mesh SDK | npm + GitHub **[REG]** | `@meshsdk/core` 2.0.1 (2026-12-06); MeshJS/mesh push 2026-12-15, 272★; TxBuilder, BrowserWallet/MeshWallet, providers (Blockfrost/Koios/Maestro/Nexus/Ogmios/UTxO-RPC), **TxEmulator** (Scalus-based offline sim), multi-tx plans | — |
| J10 | Scalus | npm **[REG]** | `scalus` 1.5.0 (2026-11-04) — Plutus V1–V3 emulator, ledger rules + cost models; provider for MeshJS & Evolution | — |
| J11 | Koios REST | `GET https://api.koios.rest/api/v1/tip` **[LIVE]** | 200 — chain tip returned (epoch 674, Conway era). Official domain is **koios.rest** (mainnet `api.koios.rest`, preprod/preview subdomains); `koios.id` unreachable. Full link-sweep of all 124 doc URLs run same day: 103×200, rest bot-blocked (403) or API-root 404s with working subpaths; 2 real fixes applied (Koios domain, Surf contracts repo private) | — |

## K. Data-gap probes (rates/APY coverage) — 2026-12-19 [LIVE]

| # | Target | Method | Result |
|---|--------|--------|--------|
| K1 | Surf rate fields | `GET https://surflending.org/api/getAllPoolInfos` + key scan | Exposes `supplyApy`, `borrowApr`, `supplyApyAdjustment`, `historicalApy`, `totalUnpaidInterest`, `generatedAt` — lending rates are native, no indexing needed |
| K2 | Indigo rate fields | `GET https://analytics.indigoprotocol.io/api/v3/assets/iUSD` | Exposes `interest.rate` (7.5), `interest.unitaryInterest`, fee percents, `latestUsdPrice`, pyth config; `/api/v3/analytics/assets/iUSD` → 200 (`totalInterestInAsset`); v1-era `/interest-rates` route 404 under v3 (naming TBD, OQ-8/19) |
| K3 | Dano CLMM APR via Minswap | `POST https://api-mainnet-prod.minswap.org/v1/pools/metrics` (top-100 by liquidity) | 16 `DanogoCLMMV1` pools present with `trading_fee_apr` (e.g. USDC→USDCx @ 1.56); metrics API also spans SundaeSwapV3/V4, WingRidersV2, VyFinance, CswapV1, Splash, MinswapStable — genuine cross-protocol source |
| K4 | Conclusion | — | Rates for Liqwid/Surf/Indigo/Dano-fees are native; real gaps: Dano *lending* APR, FluidTokens fields (key-gated), Indigo v3 historical-rate route → OQ-19 + ladder in architecture §4.1 |

## L. Roster verification probes (process-contract run) — 2026-12-19 [LIVE]

| # | Target | Method | Result |
|---|--------|--------|--------|
| L1 | AlphaGrowth MCP | `POST https://alphagrowth.io/mcp` — MCP `initialize` + `tools/list` (Streamable HTTP) | ✅ Full handshake: protocolVersion 2025-06-18, session-id issued, server instructions + tool schemas with annotations returned (e.g. `find_projects`, `destructiveHint:false`). Free/no-auth confirmed working |
| L2 | cardano.delivery MCP | `POST https://cardano.delivery/mcp` — MCP `initialize` | ✅ SSE-mode response: serverInfo `cardano-delivery` 1.0.0, protocolVersion 2025-06-18; instructions confirm inbox mode + one-time `manage_token` flow; no session header (stateless) |
| L3 | Surf builder liveness | `POST https://surflending.org/api/depositLiquidity` with `{}` (invalid body — nothing creatable) | ⚠️ HTTP **500** `{"error":"Cannot read properties of undefined (reading 'poolId')"}` — routing+handler alive, but validation is sloppy (500 not 400). Adapter rule: map Surf errors by **body shape**, not status alone; don't blind-retry 5xx |
| L4 | **R1 Minswap Metrics API — V2 endpoint sweep** | All 12 documented endpoints called (GET/POST, minimal safe params; real asset id `0691b2…` + real pool id `f5808c…` picked from live data) | ✅ **12/12 responded 200**: `/v1/assets`, `/v1/assets/metrics`, `/v1/assets/:id/metrics`, `…/price/candlestick`, `…/price/timeseries`, `/v1/pools/metrics`, `/v1/pools/:id/metrics`, `…/price/candlestick`, `…/price/timeseries`, `…/volume/timeseries`, `…/tvl/timeseries`, `…/fees/timeseries`. R1 → V2 complete |
| L5 | Sweep-script bug (process note) | First sweep run reported 0/3 | ⚠️ Script bug (curl `-w` status-code parsing inverted) — fixed and re-run (L4). Lesson recorded: verification tooling itself gets verified; never trust a red/green result without sanity-checking the harness |

## M. Build phase — test suite, bug fixes, verification runs (2026-12-19) [LIVE]

| # | Item | Detail | Result |
|---|------|--------|--------|
| M1 | **Test suite built** | 21 files: `test/helpers.ts` + `test/setup.ts` (global isolation) + 12 unit + 7 contract + 1 live-gated | **190/190 passing** (incl. 9 live adapter tests via `RUN_LIVE_TESTS=1`) |
| M2 | **Bug fix: cbor.ts multiasset parsing** | `parseValue`/`parseMint` only accepted hex-TEXT unit keys; real Conway txs encode units as BYTE-STRING keys (+ nested `{0: coin, 1: {unit: qty}}` maps) → token amounts silently missed in `explain_transaction` (safety-critical) | Fixed (`unitFromKey` helper + nested-map handling); regression tests added; 17 cbor/explain tests green |
| M3 | **Bug fix: audit/logger.ts verify()** | Old verify never actually checked hashes (candidate-matching logic always fell through to prev-link check) → payload tampering undetected (T12 weakened) | Strict recompute: hash over payload fields + prev-link continuity; tamper regression tests green |
| M4 | **Bug found by fixture re-record: Surf `getAllPoolInfos`** | Live API returns `{poolInfos: {poolId: PoolInfo}, …}` (map, confirmed by OpenAPI `AllPoolInfosResponse`) — adapter's `Array.isArray` check silently returned `[]` (fixture recorded empty twice) | Adapter unwraps map → array with `poolId` injected; symbol resolved from `asset.ticker`; fixture now records 38 pools with rate fields |
| M5 | **Surf rate UNITS ambiguity (new)** | OpenAPI documents NO units for `supplyApy`/`borrowApr`. Live ADA pool: supplyApy 0.0498, borrowApr 0.2808, historicalApy 0.3719. Decimal reading ⇒ 28–37% borrow on ADA (implausible); percent reading ⇒ 0.05–0.4% (Liqwid-consistent) | Percent assumed + `meta.units` honesty note in every RateQuote + **OQ-6 extended** (ask Surf team); per docs/03 §4.1 fail-honest rule |
| M6 | **OQ-5 RESOLVED (Liqwid schema)** | Fixtures `liqwid/oq5-*` (probed live 16:23–16:29 UTC): `LiqwidTransactions` exposes **supply, withdraw, borrow, modifyBorrow, liquidation, mintPreviewTokens**; `swap.dexes` lists routed DEXes (Minswap, MinswapV2, SundaeSwap, …); `swap.estimate/build` input shapes probed | Adapter has `buildBorrowTx` + `rawTransactions`/`swap` passthrough; tests assert discovered builders; follow-up: borrow `collaterals` sub-shape unconfirmed (OQ-5b) |
| M7 | **Liqwid APY units quirk** | Docs say "decimal form, multiply by 100" but live ADA `supplyAPY: 0.578` is clearly PERCENT (×100 ⇒ 57.8% — absurd); adapter normalizes /100 correctly | Documented in docs/02 §4; test asserts 0.578→0.00578 |
| M8 | **Liqwid preprod→preview mapping** | Adapter maps `preprod` → preview endpoint (docs list preview only) — test corrected to assert the mapping, not an error | Confirmed by code + test |
| M9 | **R6 AlphaGrowth MCP inventory** | `tools/list` via MCP handshake: **40 tools** (README says 37 — grew): find_projects, project_metrics, tvl_history, chains, chain_metrics, fees, volumes, token_prices, **yield_pools, yield_pool, borrow_markets**, perp_markets, stablecoins, unlocks, dao_treasuries… | Free APY/yield rung confirmed available; per-tool smoke pending (roster R6 🔶) |
| M10 | **R9 cardano.delivery FULL lifecycle verified** | MCP `initialize` → `create_webhook {type:block}` (inbox mode: id + `manage_token`, 1h expiry, events_url) → `poll_events {id, manage_token}` → `[]` → `get_webhook_status` (enabled) → `deactivate_webhook` → `{deactivated:true}`. Arg schema: tools take `id` (not `webhook_id`) — validation errors revealed it | Roster R9 → ✅. Budget note: 1 ephemeral webhook used of 5/hr |
| M11 | **Live verification run** | `RUN_LIVE_TESTS=1 npm test`: 9/9 live adapter tests pass (minswap agg+metrics, liqwid mainnet+preview, surf, indigo, defillama, koios, prices) — one polite call each, read-only | Adapters work against production APIs today |
| M12 | **Fixture re-record (drift check)** | `npm run record-fixtures`: all 55 fixtures re-recorded OK; surf all-pool-infos fixed (M4); no drift failures in contract tests afterward | Suite green post-re-record |
| M13 | **Build + smoke** | `npm run build` ✓; `npm run smoke`: MCP stdio handshake, **26 tools** listed with annotations, get_policy reflects config, structured error shape | SMOKE PASS |
| M14 | **C1/T1 probes — BLOCKED on user approval** | `npx -y @indigoprotocol/indigo-mcp` + `npx @open-wallet-standard/core` execute third-party packages; command was not approved in session | Roster marked "pending user approval"; everything else complete |
| M15 | **First red suite — process lesson** | 12 initial failures: 5 = module-level HTTP cache leaking across tests (fixed via `test/setup.ts` global isolation), 7 = test-authoring errors (fixture name "Minswap DEX", 25-item truncation cap, float equality 5.2/100, wrong assertions) — all fixed, none masked | `npm run verify` = typecheck+build+test+smoke now the standard gate |

## N. Full-audit phase — every file, every feature (2026-12-19)

| # | Item | Detail | Result |
|---|------|--------|--------|
| N1 | **Complete file audit** | Every src/ + scripts/ file read entirely (tools.ts 930 lines, engine, store, handoff, notifier, portfolio, quotes, explain, simulate, cbor, all 11 adapters, config, errors, amounts, http, policy, audit, index, daemon, server, record-fixtures) | Found 2 real bugs + 1 product flaw (N2–N4); everything else verified consistent with docs |
| N2 | **Bug fix: `--daemon` unimplemented** | index.ts usage advertised `--daemon [--once]` but main() never handled it — would have silently started an MCP server instead of the daemon (README quickstart was wrong) | Fixed: daemon.ts exports `runDaemon()` with direct-execution guard; index.ts routes `--daemon` via dynamic import. E2E-verified (`index.js --daemon --once` exits 0, stderr says daemon) |
| N3 | **Bug fix: missing wrong-network build guards** | With `network: preprod` config, `build_swap_tx`/`cancel_swap_orders`/agg submit could build/submit MAINNET txs (app maps preprod→mainnet for the aggregator; quote path fail-closed via registry, build path bypassed it) | Fixed: `UNSUPPORTED_NETWORK` guards on build_swap_tx, cancel_swap_orders, submit agg route, build_lending (liqwid effective-net + surf). E2E-verified on preprod dir |
| N4 | **Product flaw: blocked stubs routed as quote candidates** | DexHunter/FluidTokens stubs expose capability methods (throwing) → `withCap('quote')` counted them → best_swap_quote emitted 2 noise warnings per call and never fired its single-source warning | Fixed: `blockedReason` added to DeFiAdapter interface; stubs expose it publicly; `withCap` skips blocked adapters (they stay in `list()` for honest health). Registry unit test added |
| N5 | **Docs accuracy fixes** | SECURITY.md said `audit/` dir; actual layout is `audit.jsonl` + `builds.json` + `triggers.json` + `policy-state.json` + `proposals/` | docs/03 §10 + SECURITY.md corrected to match code |
| N6 | **New: scripts/e2e-full.ts** | 92-check full-feature E2E through the REAL MCP stdio protocol: all 26 tools (live APIs, isolated config dirs), policy-denial matrix, cap/impact gates, wrong-network guards, trigger create/validate/cancel + wick-guard fire pipeline via 2 daemon ticks, CLI flags, invalid/missing config exits, secrets non-leak, audit hash-chain verification, asserts **zero tx_submitted events** | **63 PASS · 29 EXPECTED-FAIL · 0 FAIL**. Added `npm run e2e` |
| N7 | **Suite totals post-audit** | typecheck ✓ · build ✓ · 182 unit/contract + 9 live = **191/191** ✓ · smoke ✓ (26 tools) · e2e 92 checks ✓ | `npm run verify` green |
| N8 | **Honest coverage boundaries (unchanged)** | Funded-wallet happy-path (build→sign→submit), DexHunter/FluidTokens live (keys), indigo-mcp composition (C1 — needs user approval for npx), ledger-level simulation (Phase 2), trigger auto-fire with real builds (needs funded sender) | Documented in README limitations + roster §8 |

## O. Second full-audit round — deeper paths, multi-process (2026-12-19)

| # | Item | Detail | Result |
|---|------|--------|--------|
| O1 | **Completeness reads** | Remaining partially-seen files read in full (portfolio.ts head, surf.ts head, indigo.ts middle, liqwid.ts middle, handoff.ts tail, record-fixtures.ts middle) | Every src/ + scripts/ file now fully read; all consistent with docs |
| O2 | **Defect found + fixed: multi-process staleness/clobbering** | TriggerStore + BuildStore + PolicyEngine state loaded ONCE per process → server and daemon sharing a dir: stale reads (server showed pre-fire trigger states) AND write clobbering (each persist rewrote the whole file from stale memory). Unit tests written FIRST (3 red) → fix → green | Fix: mtime-based `maybeReload()` on every public store method + **atomic temp+rename persists** (store.ts, handoff.ts, engine.ts policy-state). E2E P3b proves it: live server sees daemon-written status without restart; audit chain intact across 3 processes (59 lines) |
| O3 | **New unit tests** | Notifier delivery via REAL local HTTP server (POST shape {kind,asOf,…}, failure never throws → notify_failed audited, no-op without URL); BuildStore.markSubmitted (stamp+persist, unknown-id no-op, cross-instance findByCbor) | +9 tests → **200/200** (191 fixture + 9 live) |
| O4 | **E2E grown 92 → 103 checks** | P1 real-address probe (mainnet address derived from recorded Indigo loan-owner hash → koios balances/portfolio happy paths with real credential); P3b multi-process freshness; P7 resident daemon (interval 10s → 3 ticks in 23s, SIGTERM → exit 0, daemon_stop audited) | **74 PASS · 29 EXPECTED-FAIL · 0 FAIL** |
| O5 | **R6 AlphaGrowth per-tool smoke (closes roster gap)** | 40 tools enumerated; `yield_pools(chain:Cardano, amount_usd:1000)` → 101KB real data (Indigo IUSD pool et al., as_of timestamps, APY fields); `borrow_markets` → real earn-side data. Schemas discovered via validation errors (tools take chain/token/amount_usd/min_apy/…) | R6 → ✅ (scoped: consumed tools verified live; other 38 inventoried) |
| O6 | **Fixture drift re-check** | `record-fixtures` re-run: 49 files re-recorded clean, error-probe shapes stable | Suite green post-re-record |
| O7 | **Honest boundaries unchanged** | Funded-wallet submit happy path, DexHunter/FluidTokens live (keys), C1/T1 (user approval), ledger-level simulation (Phase 2), file locking (Phase 5 — mtime+atomic covers realistic server+daemon sharing; true locking when contention appears) | Documented in README + roster §8 |

## P. Third audit round — validation edges, red→green fix cycle (2026-12-19)

| # | Item | Detail | Result |
|---|------|--------|--------|
| P1 | **Round focus** | Behavioral edges the first two rounds couldn't see: input-validation (zero/negative amounts), submission-input integrity (witness/signature), display precision (BigInt), Conway parser shapes | 6 new E2E checks + 4 unit vectors written FIRST |
| P2 | **RED run recorded (proof the tests bite)** | 5 failures: amount `0`/`-5` reached the live API (400 InvalidOrderAmountError instead of local VALIDATION); malformed witnessSet `zzz-not-cbor` reached `/finalize-and-submit-tx`; zero-amount lending fell through to the no-UTxO error; **worst: zero-amount `lend_supply` trigger got ARMED** (would sit and fire at amount 0) | 74 PASS · 30 EXPECTED-FAIL · **5 FAIL** (as designed for the red run) |
| P3 | **Fixes applied** | (1) positive-amount validation: `parseAmount` (→ best_swap_quote/build_swap_tx/create_trigger-swap), build_lending liqwid branch, create_trigger lend_supply; (2) pre-network CBOR structural check on witnessSet/signature → VALIDATION; (3) portfolio BigInt-safe ADA display (`formatFromBaseUnits`, no float precision loss >2^53 lovelace); (4) retry-idempotency comments on submit paths (same signed CBOR = same hash; network deduplicates) | tools.ts, portfolio.ts, minswap-aggregator.ts, liqwid.ts |
| P4 | **GREEN re-run + bonus finding** | All 5 flipped. Bonus: `'deadbeef'` is *truncated CBOR* — the new structural check catches it locally (better than the old API round-trip). Tests updated to cover both layers: malformed → local VALIDATION; valid-CBOR-but-nonsense (`a0` empty map) → API rejection | E2E green |
| P5 | **+4 Conway explain unit vectors** | positional validity-start + reference-inputs at documented indices; map-bodied tx (Conway ledger encoding) + byte-key mint burn; multi-unit byte-string outputs with tickers; explain text surfaces | **204/204 tests** (195 fixture + 9 live) |
| P6 | **E2E de-flaked (deterministic)** | P3/P3b fire-path assertions made deterministic: samples-per-tick = guaranteed write path (guard-blocked ticks still record samples); fire terminal-state asserted only when live prices agreed (multi-source guard fail-closing on rate-limits is CORRECT behavior, documented in-check). This run: prices agreed → fire reached `error` with honest typed message (`HTTP 400 … build-tx`) | **E2E 111 checks: 76 PASS · 35 EXPECTED-FAIL · 0 FAIL** |
| P7 | **Docs accuracy** | docs/03 §6: `adapters:{deny}` semantics clarified (v1 gates WRITES; reads stay available; per-adapter read gating = backlog) | updated |
| P8 | **Final gate** | typecheck ✓ · build ✓ · 204/204 tests ✓ · smoke ✓ (26 tools) · e2e 111 checks 0 FAIL ✓ | committed |

## Q. Fourth audit round — client-SDK proof, packaging proof, convergence (2026-12-19)

| # | Item | Detail | Result |
|---|------|--------|--------|
| Q1 | **Official MCP client-SDK integration test** | `test/integration/client-sdk.test.ts` — the same client library family Claude/Cursor use (`@modelcontextprotocol/client` v2.6.0 + `StdioClientTransport`) handshakes with the built server: 26-tool catalog, get_policy, explain golden tx, isError-resilience (protocol stays healthy after tool errors), read-only policy denial through a real client | **5/5 green** |
| Q2 | **Packaging proof** | `scripts/pack-test.mjs` (`npm run pack-test`): `npm pack` contents audit (dist server+daemon, README, LICENSE) → tarball → **isolated `npm install` with fresh deps** → installed bin boots → MCP handshake → 26 tools → get_policy. Found & fixed my own script bug: npm writes the pack listing to **stderr**; `execFileSync` returns stdout only → switched to `spawnSync` with merged streams | **PACK-TEST PASS** — the publishable artifact works standalone |
| Q3 | **E2E preview-config phase** (+3 → 114 checks) | preview config boots; `build_swap_tx` → UNSUPPORTED_NETWORK (guard); `lending_rates` live against Liqwid **preview** (135 rates) | green |
| Q4 | **Real-mainnet-tx probe (cardano.delivery)** | Captured `create_webhook` schema (conditions are structured `{type: recipient\|policyId\|poolId\|jsonPath, operator, value}` — feeds the future trigger adapter); created unconditional ephemeral transaction webhook (inbox mode); polled 150s → **no events arrived → inconclusive** for real-CBOR explainer verification (remains gated on a Blockfrost key `/tx/{hash}/cbor` or funded-wallet builds). Webhook deactivated (budget hygiene) | schema recorded; real-CBOR test = pending item |
| Q5 | **Convergence signal** | Round-4 product-defect count: **zero** (rounds: R1=3 bugs, R2=1, R3=5 validation gaps, R4=0 product bugs — only the pack script itself). E2E run twice consecutively: identical 114-check result, 0 FAIL | audit converged |
| Q6 | **Final gate totals** | typecheck ✓ · build ✓ · **209/209 tests** (200 fixture/integration + 9 live) ✓ · smoke ✓ (26 tools) · **e2e 114 checks × 2 runs, 0 FAIL** ✓ · pack-test ✓ | committed |

## R. Fifth audit round — engine/portfolio unit coverage, fresh-clone standalone proof (2026-12-20)

| # | Item | Detail | Result |
|---|------|--------|--------|
| R1 | **TriggerEngine unit suite (13 tests)** | First isolated coverage of the engine: tick loop, multi-source guards (disagreement, minPriceSources), wick guard (2 consecutive crossings), direction below, expiry flip, build-failure containment (job → `error` + typed lastError + audit `trigger_error`, no pending action), invalid-sender fail-closed, policy-cap denial at fire, lend_supply fire (success / no-UTxOs / builder failure), price-sources-down containment | **13/13 green first run — zero engine bugs found** |
| R2 | **portfolioSummary unit suite (8 tests)** | BigInt-exact ADA display (round-3 regression proven at unit level: `12345678901234567890` lovelace → exact `12345678901234.56789`, float path provably differs), fail-closed address rejection before any fetch, honest notes on chain/price/surf failures, position passthrough | **8/8 green** |
| R3 | **E2E defaultSender wiring check** (+1 → 115) | build_swap_tx without sender uses `config.defaultSender` (reaches API → typed UPSTREAM_ERROR, not VALIDATION) | green |
| R4 | **Fixture parity** | 53 fixtures on disk = 53 in git; none ignored/untracked | confirmed |
| R5 | **Fresh-clone standalone proof → REPO-INTEGRITY BUG FOUND & FIXED** | First clone attempt: verify failed with `TS2307 Cannot find module './audit/logger.js'` (×8 files). Root cause proven: `.gitignore` line `audit/` (bare pattern) matched **`src/audit/`** → `src/audit/logger.ts` was never committed (117 files on disk vs 116 tracked — the only delta). Every local test passed because the working tree hid the gap; `npm pack`/pack-test also passed (packs the working tree, not git). **Fix:** .gitignore pattern anchored to `/audit.jsonl`; logger.ts committed; **new gate:** `scripts/integrity-check.mjs` (fails verify if any source-eligible file is git-ignored) wired into `npm run verify`. Lesson: runtime tests cannot catch repo-completeness bugs — only a clone/publish-side test can | **clone re-run GREEN**: integrity OK · 221+9 tests · smoke · e2e 115×0 FAIL from the fresh clone; proof institutionalized as `npm run clone-test` |
| R6 | **Totals** | typecheck ✓ · **230/230 tests** (221 fixture/integration + 9 live) ✓ · smoke ✓ · **e2e 115 checks 0 FAIL** ✓ | committed |
| R7 | **Convergence** | Runtime product defects: **zero** this round (R1=3, R2=1, R3=5, R4=0). Repo-integrity defect: **1** (gitignore excluded a source file — R5; caught only by the clone test; permanent gate added). Runtime audit converged; clone-side testing proved its worth | converged + gated |

## S. Sixth audit round — bin-shim proof, daemon soak, CI alignment (2026-12-20)

| # | Item | Detail | Result |
|---|------|--------|--------|
| S1 | **Bin-shim proof (the `npx cardano-defi-mcp` path)** | Shebangs present in built dist/index.js + dist/daemon.js; npm pack → isolated install → `node_modules/.bin/cardano-defi-mcp` symlink → `--version` (0.1.0), `--help` (usage), and a full MCP handshake **through the bin**: initialize OK, 26 tools, get_policy OK. (Prior pack-tests ran `node dist/index.js` directly — the bin entry is now proven too.) | PASS |
| S2 | **Resident daemon soak (70 s @ 15 s interval, armed trigger)** | 5 ticks recorded (app_start, daemon_start, daemon_tick ×5, daemon_stop); trigger samples recorded per tick (5 samples, crosses=false on unreachable threshold — correct); **zero crashes** (fatal/uncaught scan clean); **exit 0 on SIGTERM**; audit hash-chain independently recomputed and intact (8 lines). Note: first attempt had a harness bug (CARDANO_DEFI_MCP_DIR not exported → ran against the home dir); redone correctly. Side effect: 3 legitimate audit entries in `~/.cardano-defi-mcp/audit.jsonl` — kept, audit logs are never tampered with. | PASS |
| S3 | **CI alignment** | `.github/workflows/ci.yml` verify job now runs `npm run verify` (integrity gate + typecheck + build + tests + smoke) — CI matches the local gate exactly; nightly live job unchanged (advisory). | updated |
| S4 | **Roadmap status** | docs/05 gains a phase-status line (P0✓ P1✓ P2✓-to-boundary P3✓-to-boundary P4 partial P5 partial P6 pending) with evidence pointers. | updated |
| S5 | **Final five-gate gauntlet** | verify ✓ (integrity OK + 221 tests + 9 skipped + smoke) · live **230/230** ✓ · e2e **115 checks · 0 FAIL** ✓ · pack-test **PASS** ✓ · clone-test **PASS** ✓ | all green |
| S6 | **Convergence ledger** | Product defects by round: R1=3 · R2=1 · R3=5 · R4=0 · R5=0 runtime (+1 repo-integrity, gated) · **R6=0** (the two probe hiccups this round were test-harness bugs, not product). Six rounds; every dimension now has a permanent gate: verify (integrity+types+tests+smoke), e2e (115), live (9), pack-test, clone-test, soak. | converged |

## T. Git remote setup (2026-12-20)

| # | Item | Detail | Result |
|---|------|--------|--------|
| T1 | **State audit** | Local repo healthy (branch main, 9 commits, 162 tracked files, clean tree) but **no remote ever configured**; identity mismatch: commits authored `[redacted: machine noreply email]` while the authenticated GitHub account is **AliDem1** (id 240368666) — commits unlinked | documented |
| T2 | **GitHub repository** | Created via GitHub MCP: `https://github.com/AliDem1/cardano-defi-mcp` — **public** (matches the project's Apache-2.0/open-source plan; content audited secret-free across rounds 1–6; flip to private anytime via repo settings) | created |
| T3 | **Identity fix + history rewrite** | Repo-local identity → `AliDem1 <240368666+AliDem1@users.noreply.github.com>`; all 9 commits rewritten via filter-branch (safe: repo never pushed, no collaborators); verified: count 9, **tree byte-identical** (0-line diff vs old HEAD), single identity in log, old-identity objects purged (refs/original deleted, reflog expired, gc) | verified |
| T4 | **Push** | gh CLI authed (initially scopes gist/read:org/repo — **missing `workflow`** → server rejects pushes containing `.github/workflows/ci.yml`; no SSH keys on machine). The scope became effective afterwards (backgrounded `gh auth refresh` errored non-interactively but the grant landed); direct push succeeded. **Verified:** remote `main` == local HEAD `261cf37` (11 commits), branch tracking set, repo PUBLIC, default branch `main`, topics set | ✅ pushed |
| T5 | **Discoverability** | Repo topics + README repository line added | done |
| T6 | **First CI run on GitHub** | `verify` gate (integrity + typecheck + build + 230 tests + smoke) triggered by the push, ran on a fresh ubuntu-latest runner | **success in 26 s** — the repo is green on GitHub's infrastructure, independent of this machine |

## U. Round 7 — production-standard repo & git (2026-12-20)

| # | Item | Detail | Result |
|---|------|--------|--------|
| U1 | **Production-readiness audit** | Missing: CHANGELOG, dependabot, issue/PR templates, tags, branch protection. Present: LICENSE/README/SECURITY/CONTRIBUTING/ci.yml/topics | documented |
| U2 | **Artifacts added** | CHANGELOG.md (Keep-a-Changelog, v0.1.0 entry incl. honest limitations), .github/dependabot.yml (npm + actions, weekly, grouped minor/patch), ISSUE_TEMPLATE (bug_report + feature_request), pull_request_template.md (gates-linked checklist), README badges (CI / Apache-2.0 / tests 230/230) | committed `f702d63` |
| U3 | **Production gauntlet (6/6)** | verify ✓ (integrity + 221+9 tests + smoke) · live **230/230** ✓ · e2e **115 × 0 FAIL** ✓ · pack-test ✓ · clone-test ✓ · JSON sweep **57 files, 0 invalid** ✓ · project-internal link sweep **15 md files, 0 broken** ✓ (first sweep's 71 "breaks" were all node_modules READMEs — scoping bug in the sweep, not the repo) | all green |
| U4 | **Release** | Annotated tag **v0.1.0** pushed; GitHub Release published: github.com/AliDem1/cardano-defi-mcp/releases/tag/v0.1.0 | done |
| U5 | **Branch protection (main)** | Required status check: `Verify gate (repo integrity + typecheck + build + tests + smoke)` · force-pushes blocked · deletions blocked · `enforce_admins: false` (solo maintainer never locked out) · no PR-review requirement (direct-push workflow) | set + API-verified |
| U6 | **GitHub-side verification** | CI `Verify gate`: **success** on pushed commits · Dependabot: active (2 success runs on the artifacts push) · nightly live job: correctly skipped (schedule-only) | green |

## V. Round 8 — audit-chain race found & fixed, dependency security refresh (2026-12-20)

| # | Item | Detail | Result |
|---|------|--------|--------|
| V1 | **Adversarial finding: audit-chain race (CONFIRMED, red)** | Two resident daemons on one config dir: no crashes, triggers.json valid, but `audit.jsonl` hash chain BROKEN at line 1 — both processes read the same `prev` and appended, forking the chain. Repro: tmpdir config + armed unreachable-threshold job + 2 daemons + 25s + SIGTERM + chain recompute | repro'd |
| V2 | **Fix 1 — daemon single-instance lock** | `runDaemon()` claims `<dir>/daemon.lock` atomically (`writeFileSync` `'wx'`); live-pid check via `process.kill(pid,0)` (EPERM=alive) → second daemon exits 1 with `fatal: another daemon (pid N)…`; stale locks reclaimed; released on exit (own-pid guard). Verified: refuse ✓, release-on-SIGTERM ✓, stale (dead pid 99999999) takeover ✓ | fixed + verified |
| V3 | **Fix 2 — audit append lock** | `AuditLogger.log()` serializes read-prev→append behind mkdir(2) spin lock (`audit.jsonl.lock`; 10s stale reclaim; 5s degrade deadline so audit never blocks a caller forever). Reads stay lock-free (single small appends are atomic). Verified: 2-writer 300 lines and 3-writer 300 lines both `verify() ok, total 300` | fixed + verified |
| V4 | **Bug caught by own test during fix (red→green)** | First cut used `rmSync(lock, {force:true})` — `force` only ignores ENOENT, so removing the lock *directory* threw EISDIR silently → every append after the first spun to the 5s deadline (100 logs ≈ 450s; found via iteration-trace: 4.5s/log). Fix: `recursive:true`. After fix: 100 logs in **17ms**, lock dir released | fixed + verified |
| V5 | **Dependency security refresh** | `npm audit` before: **2 critical + 1 moderate** (tinypool RCE prototype-pollution, @vitest/mocker path-traversal/code-injection, vitest itself — all dev-chain). Upgrades: vitest 3.2.7→**5.1.2**, @types/node 22→**26.6.12**, typescript 5.9.3→**7.0.2**. All verified: typecheck ✓, build ✓, 222+9 tests ✓, `npm audit` → **0 vulnerabilities** | 0 vulns |
| V6 | **CI hardening** | `actions/checkout` v4→v7 + `actions/setup-node` v4→v7 (both jobs; v7 tags confirmed against upstream) + explicit `permissions: contents: read` (least privilege); required-check job name kept byte-identical (branch protection depends on it) | done |
| V7 | **New regression tests** | +1 unit (100 serialized appends → chain ok + lock released) · +1 E2E P7 (second daemon on live dir refused while resident holds lock) | added |
| V8 | **Full gauntlet after fixes** | verify ✓ (integrity+typecheck+build+222 tests+smoke) · live **231/231** ✓ · e2e **116 checks × 0 FAIL** (79 PASS / 37 EXPECTED-FAIL) ✓ · pack-test ✓ · clone-test ✓ (115 checks on committed HEAD, 0 FAIL) · `npm audit` **0** ✓ · `git fsck --full` clean (only the popped-stash dangling commit) ✓ | all green |
| V9 | **Repo hygiene** | Dependabot PRs #1–#5 (setup-node v7, checkout v7, @types/node, vitest, typescript) closed as superseded by the verified manual updates · vulnerability alerts confirmed enabled · README/CHANGELOG refreshed (231/231, 116 checks, 8 rounds) | done |

## W. Round 9 — full re-verification, lock-hardening, shared-state proof (2026-12-20)

| # | Item | Detail | Result |
|---|------|--------|--------|
| W1 | **Fresh full gauntlet (pre-changes)** | verify ✓ · live 231/231 ✓ · e2e 116×0 FAIL ✓ · pack ✓ · clone ✓ · audit 0 ✓ · CI green on `879a002` ✓ | all green |
| W2 | **Write-path inventory (fresh eyes)** | All 6 disk-writing files reviewed: audit (locked), daemon lock, policy budget + handoff + triggers store (atomic temp+rename, mtime reload, documented LWW), tools.ts proposal files (unique names — no RMW race) | no new races beyond documented LWW |
| W3 | **Finding: daemon.lock EISDIR crash (CONFIRMED, red)** | A directory-shaped `daemon.lock` (external corruption) → uncaught `ERR_FS_EISDIR` in the reclaim path → daemon permanently unable to start. Same bug class as V4 | repro'd |
| W4 | **Fix: reclaim with `recursive:true`** | `claimDaemonLock` reclaim now removes files, garbage and directories alike. Verified: dir-lock → daemon starts, exit 0; garbage-content lock → takeover; **SIGKILL'd resident → stale lock → takeover exit 0**; two concurrent `--once` → both complete, chain intact (6 lines) | fixed + verified |
| W5 | **Audit-lock pathological-input suite** | File-shaped `audit.jsonl.lock`: spins to 5s deadline → degrades to unlocked append, chain stays intact (documented availability trade-off); aged past 10s → reclaimed in 9ms, proper locking resumes | verified |
| W6 | **Shared-state atomicity proof** | 4 concurrent TriggerStore writers (160 createJob) + reader hammer: **177,298 parses, 0 corrupt**; final state valid JSON (37 jobs — LWW losses as documented). Limitation now in README Known limitations; stale `(docs/04)` ref in store.ts header corrected | claim holds |
| W7 | **Regression test** | +1 e2e P7 check: directory-shaped corrupt daemon.lock reclaimed by `--once` daemon (exit 0). Harness now **117 checks** | added |
| W8 | **Post-fix gauntlet** | verify ✓ · live 231/231 ✓ · e2e **117×0 FAIL** ✓ · pack ✓ · clone ✓ · audit 0 ✓ | all green |

## X. Round 10 — production-workload proof (server + daemon live), policy engine review (2026-12-20)

| # | Item | Detail | Result |
|---|------|--------|--------|
| X1 | **State + audit** | local==remote `67b508e`, tree clean, CI green, `npm audit` 0 | ✓ |
| X2 | **Live integration proof (one-off script, official client SDK)** | MCP server + resident daemon on one dir: handshake + reads while daemon resident ✓ · `create_trigger` via gated-writes path ✓ (validation correctly rejected missing sender, invalid tokenOut first — product working as designed) · daemon picks up server-created trigger · **cross-process audit chain intact (12 lines, both writers)** · daemon.lock released · no temp leaks → **8/8 PASS** | ✓ |
| X3 | **Config gate re-confirmed** | `daemonIntervalSeconds: 5` rejected (min 10) with a typed CONFIG_MISSING — server refuses to start on invalid config | ✓ |
| X4 | **`index.js --daemon` main-entry path** | `node dist/index.js --daemon --once` boots via main entry, ticks, exits 0, lock released (second run acquires cleanly) | ✓ |
| X5 | **Policy engine fresh-eyes review** | Full read of `src/policy/engine.ts`: fail-closed missing-cap/decimals, daily-budget BigInt math with day-keyed state, atomic temp+rename saves, audit-then-throw assertWrite — no bugs; LWW caveat is the documented shared-state class | clean |
| X6 | **Gap closed: permanent P8 e2e phase** | The server+daemon-together scenario (the production deployment model, previously only proven by throwaway script) is now harness phase P8: 5 checks, +17s runtime. Harness **122 checks × 0 FAIL** (85 PASS / 37 EXPECTED-FAIL) | added + green |
| X7 | **Post-change gauntlet** | verify ✓ · live 231/231 ✓ · e2e 122×0 FAIL ✓ · pack ✓ · clone ✓ · publish dry-run ✓ | all green |

## Y. Round 11 — engine/http/config review, config-error hardening, hygiene sweeps (2026-12-20)

| # | Item | Detail | Result |
|---|------|--------|--------|
| Y1 | **Baseline** | local==remote `935f40e`, CI green, verify ✓, live 231/231 ✓, audit 0 ✓ | ✓ |
| Y2 | **Trigger engine fresh-eyes review (full read)** | tick: per-symbol price dedup with error containment · wick guard re-fetches fresh job before evaluating · guard-fail samples reset the consecutive count · fire: policy re-check → build → persist → notify ordering, failure → job `error` + audit, never auto-signs. fireLendSupply: case-insensitive market lookup, UTxO precheck, preprod→preview policy mapping. No bugs. Noted (theoretical, no surgical fix): `Number(amountBase)` in the lend path is exact only below 2^53 base units (~9M ADA) — the JSON API boundary has the same limit and policy caps bound it in practice | clean |
| Y3 | **http.ts fresh-eyes review** | timer hygiene (cleared on all paths) · 429/5xx retry semantics incl. retry5xx:false (Surf) · Retry-After honored, capped · redaction · GET-only cache — no bugs | clean |
| Y4 | **Finding: config JSON syntax error → raw SyntaxError (fixed)** | `loadConfig` wrapped only schema errors; a syntax error escaped as an untyped `SyntaxError` (server: `fatal: SyntaxError…`). Fix: `readJsonConfig()` helper → typed `CONFIG_MISSING` naming the path, same treatment as schema errors. Red→green verified (unit test + live repro: `fatal: TypedError: Invalid config (<path>): …`) | fixed + tested |
| Y5 | **typescript 7.0.2 → 7.1.2** | only outdated dep; typecheck + build + suite green, audit 0 | kept |
| Y6 | **Hygiene sweeps** | tracked-file secret scan: clean · internal doc links: 46 checked, 0 broken · git state clean | ✓ |
| Y7 | **Gauntlet** | verify ✓ · live **232/232** ✓ (+1 config regression test) · e2e **122×0 FAIL** ✓ · pack ✓ · clone ✓ | all green |

## Z. Round 12 — notifier hardening, signing-boundary review, 60s soak (2026-12-20)

| # | Item | Detail | Result |
|---|------|--------|--------|
| Z1 | **Baseline** | local==remote `99092a7`, CI green, verify ✓, live 232/232 (no upstream drift), audit 0 | ✓ |
| Z2 | **Finding: notifier ignored non-2xx webhook responses (fixed, red→green)** | A webhook returning 500 passed silently — user assumes delivery, audit says nothing. Fix: `res.ok` check → `notify_failed` audit event (+ `res.body.cancel()` for connection release). Regression test with real local HTTP server (500 route) — failed before fix, passes after | fixed + tested |
| Z3 | **Signing-handoff review (full read)** | BuildStore: atomic temp+rename, MAX_RECORDS=100 eviction, corrupt→fresh (audit is source of truth). verifyForSubmit: STALE_TX on expired record, structural simulation ALWAYS runs at submit, unknown-cbor → explicit blind-submit warning, explanation best-effort. No bugs | clean |
| Z4 | **app.ts + prices.ts review** | DI wiring correct (preprod→preview Liqwid, preprod→mainnet aggregator mapping, cache TTLs, secrets injected once). Price service: allSettled isolation, 2%-spread agreement on median, single-source only when policy allows, stale-window (120s) > cache cap (30s). No bugs | clean |
| Z5 | **60s soak, production-shaped load** | Resident daemon (12s interval) + 15 MCP server lifecycles (get_policy + list_triggers + create_trigger writes) on one dir: **chain intact 67 lines, 6 ticks, daemon exit 0, both locks released, 0 temp leaks, 0 pass errors** | SOAK PASS |
| Z6 | **Gauntlet** | verify ✓ · live **233/233** ✓ (+1 notifier test) · e2e **122×0 FAIL** ✓ · pack ✓ · clone ✓ · audit 0 ✓ | all green |
| Z7 | **CI failure → real latent race found & fixed (post-push)** | First CI run on `2ea594c` FAILED: `triggerstore.test.ts` multi-instance freshness test saw `armed` instead of `fired`. Diagnosis: mtime-only change detection misses writes landing in the same clock tick (CI fs/clock; not reproducible on local ns-resolution APFS — rerun of the SAME commit passed, confirming the timing flake). **Fix (all 3 stores — triggers/builds/policy-state): inode+mtime change fingerprint** — every persist is temp+rename so the inode always changes on POSIX; mtime half covers non-POSIX. +1 regression test (200-iteration tight same-ms loop, 200/200 visible). Verified: red on CI (real failure), green locally ×5 loops + full suite **225/234** + e2e 122×0 + pack + clone | fixed |
| Z8 | **Release v0.1.1** | Rounds 8–12 hardening promoted from [Unreleased]: CHANGELOG reorganised into clean Keep-a-Changelog groups, package/lock bumped 0.1.0→0.1.1, README status refreshed, annotated tag + GitHub Release published; verify gate green on the release commit, CI green ×3 on the fix commits | released |
| Z9 | **Final go-live verification (post-release)** | Full gauntlet re-run from scratch: verify ✓ · live **234/234** ✓ · e2e **122×0 FAIL** ✓ · pack ✓ · clone (fresh-clone user simulation) ✓ · audit 0 ✓ · PII re-scan (working tree + history, both identifiers) clean · external-link sweep: 135 URLs checked — all 403/404 flags resolved as bot-blocking, bare API roots, or already-annotated 404s (flow-lending; `mcp.openmm.io` confirmed alive at `/mcp`, 200). **Found & fixed: `SERVER_VERSION` still hardcoded `0.1.0`** while package.json/tag/CHANGELOG said 0.1.1 (`--version`/`--help` lied) — bumped server + e2e assertions, README heading neutralised. GitHub-side: protection, security, 19 topics, releases verified. Git: 31 commits, single identity, clean tree, tags pushed | go-live verified |

## AA. Round 13 — every feature, live against every protocol (2026-12-21)

Live-feature verification, not just unit tests: 65-check harness over all 26 MCP tools against
live mainnet with a real 42-UTxO address, plus a daemon fire test end-to-end. **7 defects found
and fixed (red→green each):**

| # | Item | Detail | Result |
|---|------|--------|--------|
| AA1 | **bech32 90-char limit rejects real wallets (fixed)** | `ChainAdapter.validateAddress` used `bech32.decode`'s default 90-char cap; real base addresses are 103 chars → every real address was rejected. Tests only used a 59-char dummy. Fix: explicit 120-char ceiling + regression test with a real address | fixed + tested |
| AA2 | **ChainAdapter.balances() always returned [] (fixed)** | Read wrong Koios field names: `asset`/`total_balance` don't exist — Koios returns `policy_id`+`asset_name` and `balance`. All native tokens + lovelace were dropped (e2e asserted only `Array.isArray`). Fix: real field names + fallbacks + contract tests rewritten to real Koios shapes | fixed + tested |
| AA3 | **Liqwid builders always failed (fixed)** | Passed `txHash#index` strings where Liqwid expects hex-encoded `TransactionUnspentOutput` CBOR (walletApi.getUtxos format). New `src/util/cbor-encode.ts` (Koios UTxo → CBOR hex: `[input, [address, Value, datum, script_ref]]`, PlutusData integer-keyed Value), `ChainAdapter.utxoCborHex()`, both call sites (tool + trigger fire) switched. Verified live: supply 100 ADA → real CBOR (1508 chars) | fixed + live-proven |
| AA4 | **CBOR decoder int overflow (fixed)** | `readHead` used signed `<< 24` for uint32/uint64 → values ≥ 2³¹ decoded negative; hi-word shifts also wrong; float branches dead (ai conflated with arg). Refactor: separate `ai`/`arg`, pure-BigInt 64-bit path, floats read from `pos+1`. Tests: uint32/uint64 boundaries, float32/64 | fixed + tested |
| AA5 | **bech32.encode 90-char limit (fixed)** | `addressFromBytes` fell back to hex for real addresses — explain_transaction showed hex instead of bech32. Same 120 ceiling | fixed + tested |
| AA6 | **parseOutput missed Conway map-form outputs (fixed)** | Real Liqwid CBOR outputs are `{0: address, 1: value, ...}` maps, not arrays → parsed as 0 outputs → simulate false-fail. Added map-form handling + real-CBOR fixture regression test | fixed + live-proven |
| AA7 | **list_pending_orders nested shape (fixed)** | Returned the raw upstream `{orders, amount_in_decimal}` object as `orders`; now unwraps to the array | fixed |
| AA8 | **Live feature results (65/65 harness)** | Reads: health (10 adapters), prices (2-source agreement), token/pool stats, lending_rates (Liqwid 70 / Surf 75 / Indigo 18, no failures; Liqwid ADA supply confirmed DECIMAL 0.00578), quotes, balances (238.75 ADA), portfolio, overview (66 protocols). Writes: swap build 990-char CBOR + explain/simulate round-trip, Liqwid supply/withdraw/borrow error paths, Surf 10 actions (2 CBOR, 8 typed errors — Surf spec omits action fields, OQ-6), submit error paths, trigger lifecycle + policy caps, propose_policy_change. **Daemon fire test: threshold crossed → real pending action built (3 inputs/3 outputs), explain/simulate ok, audit chain intact** | 65/65 + fire PASS |
| AA9 | **Gauntlet** | verify ✓ · live **249/249** ✓ · e2e **122×0 FAIL** ✓ · pack ✓ · clone ✓ · audit 0 ✓ | all green |

## AB. Round 14 — Surf builders, preview/preprod, policy caps, lend_supply fire (2026-12-21)

Verification-only round (no product code changed). 15/15 preview/policy/fire checks + 19/19
Direct/edge checks, both against live mainnet/preview APIs.

| # | Item | Detail | Result |
|---|------|--------|--------|
| AB1 | **Surf builders (all 10 action names)** | Spec-correct requests: depositLiquidity → CBOR (1514 chars); borrow/withdraw → correct business errors (min 20 ADA, insufficient collateral funds); repay/addCollateral/cancelOrder → accept valid outRef shape, server-side lookup errors; oneClickBorrowLeverage → integer `aggregatorFee` accepted, min-value rule enforced. Passthrough design sound; action-specific fields are the caller's (OQ-6) | verified |
| AB2 | **Preview/preprod network** | `network: preprod`: Koios preprod + Liqwid **preview** markets (42 rates) + Surf all healthy; `build_swap_tx` → UNSUPPORTED_NETWORK (aggregator mainnet-only) | verified |
| AB3 | **Policy caps enforced** | per-tx cap, daily cap (recordConsumption persistence), slippage floor, maxConcurrent triggers — all → POLICY_DENIED as designed | verified |
| AB4 | **Lend_supply daemon fire** | Trigger (Ada, 100 ADA, threshold 0.01) fired → real Liqwid supply pending action (2 outputs), explain + simulate ok, audit chain intact | FIRE PASS |
| AB5 | **Direct adapter probes** | metrics assetMetrics/poolsMetrics/poolMetrics/candlestick/poolSeries ✓; agg wallet + quote ✓; Liqwid swap passthrough + analytics (raw forwarders, not tool-exposed) ✓; Indigo rates 18 ✓; DefiLlama 66 protocols ✓; DexHunter/FluidTokens: graceful health + typed `ADAPTER_UNAVAILABLE` without keys ✓ | verified |
| AB6 | **Config edge cases** | read-only: writes → POLICY_DENIED, reads work ✓; adapter deny (liqwid) → POLICY_DENIED ✓; expired build → STALE_TX ✓ | verified |
| AB7 | **Gauntlet** | verify ✓ · live **249/249** ✓ · e2e **122×0 FAIL** ✓ · pack ✓ · clone ✓ · audit 0 ✓ | all green |

## AC. Round 15 — per-project verification (working checklist used, then retired)

Went project by project with a tracking document (`research/round-15-checklist.md`, deleted
at round end — findings below). **1 defect found & fixed** (plus a cosmetic dead-ternary cleanup):

| # | Project | Verification | Result |
|---|---------|--------------|--------|
| AC1 | **Surf — `getAllPositions` shape (fixed)** | Live shape is `{positions: [{poolId, positions: [...]}]}` grouped by pool; the adapter only handled bare arrays → **always returned []**, so Surf positions were invisible in `protocol_positions`/`portfolio_summary`. Fix: flatten grouped form. Verified live with a real holder (6 positions surface, normalized correctly: kind/asset/apy/LTV/outRef) | fixed + live-proven |
| AC2 | Minswap Aggregator | quote (ADA→MIN, reverse, include/exclude), estimate, tokens (verified/unverified), wallet, pendingOrders, adaPrice, health | ✓ |
| AC3 | Minswap Metrics | assetMetrics (ADA/MIN/DJED), poolsMetrics, poolMetrics, assetCandlestick, assetTimeseries (periods `1d`/`1w`/`1y`/`all`), poolSeries (price/volume/tvl/fees), poolCandlestick, listAssets, assetsMetrics; `trading_fee_apr` confirmed percent (28.68 → 0.2868 decimal) | ✓ |
| AC4 | Liqwid | markets pagination, rates (percent → decimal, ADA 0.578%), supply/withdraw/borrow builders live, swap passthrough + analytics (raw forwarders, not tool-exposed) | ✓ |
| AC5 | Surf | getPoolIds (38), getAllPoolInfos, rates, all 10 builders (CBOR or correct business errors), getPositions/getOrders/getAllPositions, health | ✓ |
| AC6 | Indigo | assets/asset/loans/liquidations/analyticsTvl live; `interest.rate` confirmed percent (raw 5 → 0.05); rates → lending_rates ✓; writes deliberately delegated to official indigo-mcp | ✓ |
| AC7 | Chain/Koios | mainnet/preprod/preview tip + health; balances, utxoCborHex, wrong-network rejection ✓ | ✓ |
| AC8 | DefiLlama | cardanoProtocols (66), protocol, tvl, historicalChainTvl, health ✓ | ✓ |
| AC9 | Prices | ADA 2-source agreement; native token via metrics ✓ | ✓ |
| AC10 | DexHunter / FluidTokens | inert by design: health `ok:false` + blockedReason; all methods typed `ADAPTER_UNAVAILABLE` (no crash). Cosmetic: removed dead ternary in DexHunter docsUrl | ✓ |
| AC11 | Triggers / handoff / audit / config | swap + lend_supply fires ✓ (R13/R14); BuildStore persists across restart, markSubmitted, findByCbor ✓; audit tamper detection + recent() ✓; invalid network → CONFIG_MISSING; secrets.env + env override precedence ✓ | ✓ |
| AC12 | **Gauntlet** | verify ✓ · live **249/249** ✓ · e2e **122×0 FAIL** ✓ · pack ✓ · clone ✓ · audit 0 ✓ | all green |

## Saved artifacts index

```
research/api-specs/surf-openapi.json                     # Surf/Flow Lending OpenAPI (live fetch)
research/api-specs/liqwid-schema-introspection.json      # Liqwid root schema (live)
research/api-specs/liqwid-full-schema.json               # (error payload — deep introspection blocked)
research/api-specs/liqwid-root-types.json                # (partial — superseded by probe output)
research/api-specs/liqwid-probe-output.txt               # Liqwid full route map (error-driven probing)
research/api-specs/minswap-aggregator-openapi.yaml       # Minswap Aggregator OpenAPI 3.0 (43 KB)
research/api-specs/minswap-agg*.json                      # per-endpoint operation details (8 files)
research/api-specs/indigo-openapi.json                    # Indigo published OpenAPI (STALE v1 — reference only)
research/raw/minswap-aggregator-api.html                  # Minswap agg docs page (source HTML)
research/raw/indigo-mcp-indexer-client.ts                 # Indigo MCP indexer client (real API base)
research/raw/indigo-mcp-sdk-config.ts                     # Indigo on-chain config URL
research/raw/indigo-mcp-.env.example                      # Indigo MCP env (INDEXER_URL, x402/openmm)
research/raw/indigo-openapi-raw.txt                       # Indigo OpenAPI raw response
```

## Known gaps (to close during build, see docs/07-open-questions.md)

- Liqwid `transactions` field list beyond supply/withdraw (borrow? repay? claim?) and `swap.dexes` coverage list — probe commands ready in C3 method.
- Liqwid `agora` / `realfi` roots — undocumented; probe before use.
- Minswap agg fee-unit semantics (B2 ⚠️) and preprod availability.
- DexHunter rate limits / preprod / partner terms (docs don't state).
- Surf V1 API ↔ V2 pool compatibility.
- FluidTokens third-party access approval.
- Indigo full v3 route map (enumerate from indigo-mcp source tools at build time).
- MuesliSwap API liveness (was unreachable B-test).