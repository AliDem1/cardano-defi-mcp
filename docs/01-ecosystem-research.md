# 01 — Ecosystem Research

> All live checks performed 2026-12-19; markers: **[LIVE]** verified by call today · **[DOC]** official docs · **[REG]** npm/GitHub registry. Full commands in [research/LOG.md](../research/LOG.md).

## 1. Market snapshot (DefiLlama, [LIVE])

Cardano chain TVL **$37,102,740**; 85 protocols list Cardano. Top DeFi protocols by Cardano TVL (CEX/bridge rows excluded):

| Protocol | TVL | Category | Dev surface |
|----------|-----|----------|-------------|
| Minswap | $10.4M | DEX | ✅ Metrics REST API + **Aggregator API** (19 protocols) + TS SDK (stale) |
| SundaeSwap (V2/V3/V4) | $6.3M | DEX | ✅ Official TS SDK on Blaze (fresh: Dec 2026) |
| Dano Finance (Danogo) | $4.2M | DEX + lending | ⚠️ `danogo-clmm` SDK 0.1.6 (early; broken dep ref); covered via aggregators |
| Djed | $2.7M | Stablecoin | On-chain mechanism; no SDK (routable: `OpenDjedV1` in agg enum) |
| Indigo | $2.7M | CDP/synthetics | ✅ Official MCPs (69+6 tools) + REST API (`/api`, `/api/v3/*`) |
| Surf Lending | $2.4M | Lending | ✅ REST API: 6 reads + 8 CBOR action builders |
| FluidTokens | $2.1M | Lending | ✅ Provider API (x-api-key, email-gated) |
| Strike Finance | $1.5M | Perpetuals | Out of scope v1 |
| Liqwid | $1.3M | Lending | ✅ GraphQL: markets/positions + CBOR builders + **own swap aggregator** |
| Splash | $1.3M | DEX | Via aggregators only |
| WingRiders | $0.64M | DEX | No public SDK; via aggregators; org maintains OWS + CAB |
| CSWAP / VyFinance / Atrium | ~$1M | DEX/farm | Via aggregators only |

Aggregator protocol enums (coverage proof):
- **Minswap Aggregator** (19): MinswapV2, Minswap, MinswapStable, MuesliSwap, Splash, SundaeSwapV3, SundaeSwap, SundaeSwapStable, SundaeSwapV4, VyFinance, CswapV1, WingRidersV2, WingRiders, WingRidersStableV2, Spectrum, SplashStable, ChakraBondingCurve, OpenDjedV1, DanogoCLMMV1
- **DexHunter** (14 listed): Minswap V1/V2, SundaeSwap V1/V3, WingRiders, WingRiders V2, Splash, VyFinance, CSWAP, MuesliSwap, ChadSwap, SnekFun, Chakra, Shadow Book
- **Nexus DEX aggregator** (4): Minswap, WingRiders, Splash, SaturnSwap

**Implication:** swaps for essentially every meaningful DEX are one API call away via Minswap Aggregator —
no per-DEX SDK work needed for v1.

## 2. Aggregator landscape (detail)

### 2.1 Minswap Aggregator API — PRIMARY swap layer [LIVE]
- Base `https://agg-api.minswap.org/aggregator` · **no auth** · 100 req/s per IP · production server only in spec
- Spec: `research/api-specs/minswap-aggregator-openapi.yaml` (from `raw.githubusercontent.com/minswap/docs/.../openapi/api.yaml`) · Docs: https://docs.minswap.org/developer/aggregator-api
- Lifecycle: `POST /estimate` (route+fees+impact, multi-hop, protocol include/exclude) → `POST /build-tx`
  (`sender`, `min_amount_out`, exact-match `estimate`) → **unsigned CBOR** → user signs → `POST /finalize-and-submit-tx`
  (`cbor` + `witness_set`). Plus `GET /pending-orders`, `POST /cancel-tx`, `GET /wallet`, `POST /tokens`, `GET /ada-price`.
- Non-atomic multi-hops returned via `callback_paths` (chained orders across txs) — needs care in v1 (start with atomic-only).
- ⚠️ Open: fee-field units looked inconsistent on a tiny test quote (LOG B2) — verify with Minswap before prod.

### 2.2 DexHunter API — SECONDARY (limit orders + DCA) [DOC]
- "Leading DEX aggregator on Cardano, 15+ DEXes" · Docs https://docs.dexhunter.io · API ref: https://dexhunter.gitbook.io/dexhunter-partners/api-reference/api
- Base `https://api-us.dexhunterv3.app`, charts `https://charts.dhapi.io` · Auth `X-Partner-Id` (partnerCode)
- Self-serve partner setup: https://app.dexhunter.io/partners → connect wallet → company name + fee % → credentials. **Revenue share** on integrated swaps.
- Trading: `POST /swap/build|estimate`, `/swap/limit/build|estimate`, `/dca/create`; orders `/swap/orders/{addr}`, `/swap/ordersByPair`, `/swap/cancel`, `/swap/bulkcancel`; flow build → `wallet.signTx` → `POST /swap/sign` (witness merge) → `wallet.submitTx`
- Data: `/swap/adaValue`, `/swap/tokens`, `/swap/token/{id}`, `/stats/pools|pairs|daily_stats`, `POST /charts`, `POST /trending`
- Unique vs Minswap agg: **limit orders & DCA schedules**; revenue-share upside. Unknowns: rate limits, preprod, SLA (OQ-4).
- Support: support@dexhunter.io · https://discord.gg/sCrG7zVn

### 2.3 Liqwid built-in swap aggregator [LIVE-discovered]
- GraphQL root `swap` → `SwapAggregatorRequests`: `estimate(estimateInput)`, `build(buildInput)`, `notify(input)`, `cancel(input)`, `orders(input)`, `tokens(input)`, `tokensMetadata(input)`, `dexes(type)`
- Same API as lending → "swap then supply" can be composed server-side. Coverage of `dexes` unknown (OQ-5).

### 2.4 Nexus DEX aggregator [DOC]
- Best-price routing across Minswap, WingRiders, Splash, SaturnSwap; "you sign every swap"; paid add-on. Not primary.

### 2.5 Standalone Cardano DEX aggregators — none others found
- Searches for Cardano DEX aggregator APIs surfaced only DexHunter (+ the protocol-native ones above). Historical (Lenfi) is defunct. **We are not competing with an aggregator; we consume them.**

## 3. Lending platforms (detail)

### 3.1 Liqwid — PRIMARY [LIVE]
- GraphQL mainnet `https://v2.api.liqwid.finance/graphql` · preview `https://v2.api.preview.liqwid.dev/graphql` · header `X-App-Source: <app>`
- Docs: https://docs.liqwid.finance/docs/v2/developers/api-documentation
- Route map (probed, LOG C4): `liqwid.data` { markets, market, asset(s), loans, supply, borrow, liquidity, interpolatedDeposits, proofOfStakeApy } · `liqwid.transactions` { supply, withdraw } (documented CBOR builders; borrow/repay unconfirmed — OQ-5) · `liqwid.calculations` · `historical` { transactions, yieldEarned, … } · `analytics` { overview, markets, fees, … } · `lq` (token) · `agora`, `realfi` (undocumented — probe before use) · mutations `submitTransaction(signature, transaction)`, `mergeWitnessesAndSubmitTx`
- Flow: markets query → `transactions.supply/withdraw` (inputs: marketId, amount **in base units**, address, changeAddress, otherAddresses, utxos) → CBOR → CIP-30 sign → `submitTransaction` mutation or wallet submit
- Live sample: 35 markets; ADA supplyAPY 0.578% / borrowAPY 0.723% / price $0.13334
- Market flags: `batching` (frozen), `private`, `delisting` (repay/withdraw only); qToken `exchangeRate` math; custom integration fees via Discord ticket https://discord.gg/PZ3GUWamY8
- Introspection quirk: server blocks deep `__Type` introspection & hides suggestions — use error-driven probing (method documented, LOG C3).

### 3.2 Surf (Flow Lending) — PRIMARY [LIVE]
- OpenAPI: https://surflending.org/api/openapi (saved: `research/api-specs/surf-openapi.json`, "Flow Lending V1 API" v1.1.0) · Devs: https://v2.surflending.org/developers · Docs: https://docs.surflending.org · Contracts: https://github.com/flow-lending/flow-lending-smart-contracts (⚠️ currently 404/private as of 2026-12-19 — OQ-6)
- Reads (GET): `/api/getPoolIds` [LIVE ✓], `/getAllPoolInfos`, `/getPositions`, `/getAllPositions`, `/getOrders`, `/getOrderInfo`
- Action builders (POST → `CborResponse`): `/api/borrow`, `/repay`, `/depositLiquidity`, `/withdrawLiquidity`, `/addCollateral`, `/cancelOrder`, `/repayWithCollateral`, `/oneClickBorrowLeverage`
- Team explicitly invites wallet/aggregator/bot integrations (Discord ticket) — good outreach target
- ⚠️ V1 API vs V2 app/pools compatibility unconfirmed (OQ-6)

### 3.3 FluidTokens — SECONDARY (gated) [LIVE 401 / DOC]
- Provider API `https://api.fluidtokens.com` (OAS 3.1: https://api.fluidtokens.com/docs) · user docs https://docs.fluidtokens.com/cardano/lending
- `x-api-key` auth — access request: fluidtokens@gmail.com (401 confirmed without key)
- Endpoints: `GET /providers/token-pairs-info`, `/positions-summary`, `/liquidity/pools/lender/{address}`, `/liquidity/loans/lender/{address}`, `/liquidity/pools/stats`, `/liquidity/units/{unit}/stats`; `POST /providers/pools/new|borrow|cancel|modify`
- V3 model: lender liquidity pools + P2P loans; lender position = **NFT bond** (position tracking must handle NFTs) (OQ-7)

### 3.4 Out of scope v1
- Strike Finance (perps, $1.5M) — no dev docs found; Dano-lending features — via Danogo CLMM/aggregator; Mandala/Splendoo — not on current TVL leaderboard.

## 4. Indigo (CDP / synthetics) — COMPOSE, DON'T REBUILD

- **Official MCPs** [REG, active]:
  - `@indigoprotocol/indigo-mcp` v0.5.1 (npm 2026-11-30; repo push 2026-12-14) — **69 tools**: iAsset prices, CDP open/deposit/withdraw/close/mint/burn (**write tools return unsigned CBOR** ✓), liquidate/redeem/freeze/merge, ROB, stability pool, staking, governance, analytics, DEX proxy (Steelswap swaps, Iris pools). Hosted option (Fronteir AI). Optional x402 paid tools via `https://mcp.openmm.io` (USDC-on-Base payer; separate from Cardano keys).
  - `@indigoprotocol/cardano-mcp` v1.0.12 (npm 2026-11-29; push 2026-12-15) — 6 wallet tools; `submit_transaction` signs+submits from a local wallet configured via `SEED_PHRASE` env — **custodial anti-pattern; do not copy** (libsodium used for local encryption).
- **REST API** [LIVE]: base `https://analytics.indigoprotocol.io/api` — `/api/assets` ✓, `/api/v3/loans` ✓, `/api/v3/liquidations` ✓, `/api/v3/assets` ✓, `/api/v3/analytics/tvl` ✓. Published OpenAPI (`/api/docs/v1`) is **stale** (v1 retired; tool paths carry own versions). Living reference = indigo-mcp source (`research/raw/indigo-mcp-*.ts`).
- **Quirks**: Pyth-priced iAssets have a **280-second submission deadline** on price-dependent writes (indigo-mcp docs); on-chain config at `https://config.indigoprotocol.io/mainnet/mainnet-system-params-v3-0-1.json`; iAssets: iUSD, iBTC, iETH, iSOL, iEUR, iJPY, iADA.
- **Integration decision**: v1 = document side-by-side install + thin read adapter on `/api/v3/*` for portfolio; wrapping their MCP as a subprocess = optional enhancement (OQ-8).

## 5. Data & events layer

| Source | Access | Covers | Verified |
|--------|--------|--------|----------|
| DefiLlama free API (`api.llama.fi`) | no key | `/protocols`, `/protocol/{slug}`, `/tvl/{p}`, `/v2/historicalChainTvl/{chain}` — TVL, market context. **Yield endpoints shut down 2026-11-13** (now paid) | [LIVE] |
| DefiLlama Pro / MCP | $300/mo | 100+ endpoints; official MCP (23 tools) | [DOC] |
| **AlphaGrowth MCP** | free, no auth, remote | `https://alphagrowth.io/mcp` (Streamable HTTP) — **37 read-only tools**: TVL, fees, revenue, DEX volumes, **DeFi yield pools/APYs**, unlocks, treasuries; citation blocks; registry `io.alphagrowth/data` | [DOC/REG] |
| Minswap metrics API | no key | prices, candlesticks, timeseries, pool metrics, TVL/volume/fee history (`api-mainnet-prod.minswap.org`) | [LIVE] |
| Liqwid analytics/markets | no key | APYs, prices, market history, yield-earned | [LIVE] |
| Indigo `/api/v3/*` | no key | iAsset data, loans, liquidations, TVL history | [LIVE] |
| CoinGecko free | no key (rate-limited) | simple price for triggers/fallback (ADA $0.133234 today) | [LIVE] |
| **cardano.delivery** | free | Webhooks + MCP `https://cardano.delivery/mcp` (tools: create_webhook, poll_events, get_webhook_status, deactivate_webhook); 12 event types; ephemeral agent webhooks (no account, ≤24h, inbox-poll, 5/hr/IP); HMAC-SHA256 signed deliveries; mainnet only | [DOC] |
| Nexus (GeroWallet) | paid add-ons | Market Data $19 (11 DEXes, candles, orderbooks), Wallet Analytics $15 (holdings, **FIFO P&L**), Tx Builder $19 (unsigned CBOR), MCP $19 (25+ tools), Tax $49; mainnet/preprod/preview; OpenAPI `/v3/api-docs`; SDK `@adlabs/nexus` 0.2.0 | [DOC] |
| Yaci Store MCP | self-host (free) | Java indexer v3-beta: analytics SQL (DuckDB, read-only), Cardano utilities; preprod/preview/devnet; `/mcp` unauthenticated → localhost only | [DOC] |
| Blockfrost / Koios / Maestro / Ogmios / Kupo | free tier / self-host | chain reads + submission; Mesh & Evolution speak all of them | [DOC] |
| Pyth Pro | access model TBD | signed price updates; `pyth-lazer-cardano` Aiken lib + websocket (Indigo's oracle) — https://docs.pyth.network/price-feeds/pro/integrate-as-consumer/cardano | [DOC] |
| Charli3 / Orcfax | portal-listed | on-chain oracles — https://developers.cardano.org/tools/?tags=oracles | [DOC] |

**Read-layer decision:** DefiLlama + AlphaGrowth + protocol-native APIs cover everything free; Nexus is an
optional paid boost (P&L, preprod testing). APY/yield source = protocol APIs + AlphaGrowth (since DefiLlama
free yields died Nov 2026).

## 6. Existing MCP servers (landscape & gap analysis)

| Server | Version/date | Scope | Signing model | Notes |
|--------|--------------|-------|---------------|-------|
| `@indigoprotocol/indigo-mcp` | 0.5.1 · 2026-11-30 | Indigo DeFi (69 tools) | unsigned CBOR ✓ | x402 paid tools; hosted option |
| `@indigoprotocol/cardano-mcp` | 1.0.12 · 2026-11-29 | wallet ops (6 tools) | SEED_PHRASE env ⚠️ | local signing via Evolution |
| `@odatano/core-mcp` | 0.9.0 · 2026-12-06 | chain reads, analytics, unsigned builds, signing-request handoff | handoff ✓ ("no operator rights") | `@odatano/defi` 0.6.0 = datum decoder lib (candidate dependency) |
| AlphaGrowth | free remote | read-only data (37) | n/a | fills APY gap |
| cardano.delivery | free remote | webhook CRUD (4) | n/a | agent inbox mode |
| Nexus MCP | $19/mo | chain+market+builder (25+) | unsigned CBOR | paid |
| DefiLlama MCP | $300/mo plan | market data (23) | n/a | paid |
| Yaci Store MCP | self-host | analytics SQL | n/a | heavyweight |
| Rust cardano-node | — | node ops | n/a | portal-listed |
| Masumi | — | agent payments/escrow (x402) | n/a | adjacent (agent economy) |

**Gap:** nobody offers cross-protocol DeFi orchestration (portfolio + best-route + lending actions + triggers)
under one policy engine. That's this project.

## 7. SDK / transaction stack

| Package | Version (date) | Role | Health |
|---------|----------------|------|--------|
| `@modelcontextprotocol/server` + `/client` | **2.6.0** (2026-12-17) | MCP server/client, spec **2026-07-28**; `registerTool`, Standard Schema (Zod v4), stdio + Streamable HTTP; middleware pkgs | ✅ active (repo push 2026-12-19, 13.9k★) — **use v2**; v1 `@modelcontextprotocol/sdk` 1.32.3 legacy |
| `@evolution-sdk/evolution` | 0.8.0 (2026-10-28) | tx build/sign; **IOG official** (IntersectMBO/evolution-sdk); `lucid-evolution` renamed (npm 404); CIP-30: `Client.make(mainnet).withCip30(walletApi)` | ✅ |
| `@meshsdk/core` | 2.0.1 (2026-12-06) | TxBuilder, wallets, providers, **TxEmulator** (offline sim), multi-tx plans | ✅ (push 2026-12-15, 272★) |
| `scalus` | 1.5.0 (2026-11-04) | Plutus V1–V3 emulator; ledger rules; provider for Mesh/Evolution | ✅ |
| `@blaze-cardano/sdk` + `/data` | 0.3.3 / 0.6.11 (2026-10-14) | TS tx library (Sundae's base) | ✅ (repo push 2026-12-17) |
| `@sundaeswap/core` | 3.8.0 (2026-12-12) | Sundae protocol ops | ✅ fresh |
| `@minswap/sdk` | 0.5.0 (2026-03-21) | Minswap orders/LP via old Lucid fork (`@spacebudz/lucid`) | ⚠️ stale ~9 months; only if LP needed |
| `danogo-clmm` | 0.1.6 (2026-04-13) | Dano CLMM swaps; Kupo/Ogmios; examples use mnemonic ⚠️; README cites nonexistent `@evolution-sdk/evolution@0.32.2` ⚠️ | early (0★, branch `init-sdk`) |
| `@wingriders/cab` | 2.1.7 | "Cardano Application Backend": wallets, CIP-30 connector, Plutus V1/V2 tx planning | alternative SDK |
| **OWS** `@open-wallet-standard/core` | 1.4.5 (2026-11-12) | **policy-gated local signing**, multi-chain incl. **Cardano (CIP-1852, `m/1852'/1815'/0'/0/0`)**; encrypted-at-rest keys, wipe-after-use; CLI+SDK+Python; MIT | ✅ candidate for daemon/opt-in mode |
| `@adlabs/nexus` | 0.2.0 (2026-07-29) | Nexus API SDK | paid service |
| `@odatano/defi` | 0.6.0 (2026-12-08) | protocol constants + datum decoders | candidate dependency |

## 8. Signing patterns (researched)

Doctrine (Cardano developer portal, 2026-09-22): **"The agent proposes and you sign"** — a well-designed
server returns unsigned transactions for CIP-30 review; keys never reach the model/server; treat any
fund-moving server as custodial. (https://developers.cardano.org/docs/developers/curriculum/dapps/ai-agents/mcp)

| Pattern | How | Pros | Cons | Verdict |
|---------|-----|------|------|---------|
| **CBOR handoff (default)** | server returns unsigned CBOR + human-readable explain; client/user signs (host wallet, external tool) | zero key exposure; works with any CIP-30 wallet; doctrine-aligned | needs a signing venue (host app or bridge) | ✅ default |
| **CIP-30 localhost bridge** | tiny local page → browser wallet extension signs → posts witness back to localhost | real wallet UX, HW support via extension | browser dependency; localhost CORS/origin care | ✅ opt-in |
| **OWS policy-gated custody** | local encrypted keystore, pre-signing policy engine (allowlists/expiry), CIP-1852 | daemon-friendly ("Jarvis mode"), auditable, multi-chain standard | young (v1.4.x); trust in implementation | ✅ opt-in for triggers/daemon |
| Signing-request handoff (ODATANO-style) | `create_signing_request` → human verifies → `submit_signed_transaction` | clean async UX | client must support | pattern to emulate |
| Hotkey in env/config | mnemonic in env (Indigo cardano-mcp, Dano examples, Mesh `MeshWallet`) | simplest | **key exposure = theft risk**; prompt-injection target | ⚠️ only as dedicated capped wallet, never default |
| Hardware CLI (cardano-hw-cli) | Ledger/Trezor/Keystone via CLI | strong custody | clunky UX | note for power users |

CIP-30 mechanics: `signTx(tx, partialSign?)` returns **witness set only**; merge with
`Transaction.addVKeyWitnessesHex`; user approves in wallet (https://cips.cardano.org/cips/cip30).

## 9. Triggers / events / oracles

- **On-chain events:** cardano.delivery webhooks (12 types; ephemeral agent webhooks with inbox-poll mode —
  no account, no public endpoint needed; HMAC-verified; mainnet only).
- **Prices:** CoinGecko free [LIVE], Minswap agg `/ada-price` [LIVE], Liqwid `asset.price` [LIVE], Nexus
  currency-rate (paid), Pyth Pro websocket (on-chain-grade; access TBD), Charli3/Orcfax (portal-listed).
- **In-session async:** MCP **Tasks extension** (spec 2026-07-28: polling, mid-flight input, durable handles)
  — candidate for long-running trigger registration within a session.
- **Resident daemon:** MCP is request/response → "when ADA hits $0.5" needs a companion process (our
  `--daemon` mode) + job store + notifier; execution always re-enters the policy engine and signing handoff.

## 10. Key findings → implications

1. **Swaps are solved by one open API** (Minswap agg) → v1 swap layer is thin; differentiation = comparison, safety, triggers.
2. **Lending has real CBOR-builder APIs** (Liqwid, Surf; FluidTokens gated) → lending actions are feasible now, with Liqwid preview for testing.
3. **Indigo already shipped the pattern we advocate** (unsigned CBOR MCP tools) → compose, partner, don't compete.
4. **Free read data is abundant** (DefiLlama, AlphaGrowth, protocol APIs) but **APY data moved behind payment at DefiLlama** (Nov 2026) → use AlphaGrowth + protocol-native for yields.
5. **Signing is the crux**: handoff default, OWS opt-in, never seed-in-env. This is also the marketing message.
6. **Two aggregator APIs + Liqwid's internal one** give us quote-comparison without building routing.
7. **Ecosystem timing is right**: MCP SDK v2 (Dec 2026), Indigo MCPs (Dec 2026), ODATANO (Dec 2026), portal doctrine (Sep 2026) — everyone is converging; ship the orchestration layer while it's empty.