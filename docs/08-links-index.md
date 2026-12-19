# 08 — Links Index

> Master index of every external resource referenced by this project.
> Status marks (checked 2026-12-19): ✅ live-verified by direct call today · 📦 npm/GitHub registry ·
> 📄 official docs/page (read via extractor, not fetched raw) · ⚠️ stale / unreachable / unverified.
> Local artifacts live under `research/` (see [LOG.md](../research/LOG.md) §artifacts).

## 1. Minswap

| Resource | URL | Status |
|----------|-----|--------|
| Aggregator API docs | https://docs.minswap.org/developer/aggregator-api | 📄 |
| Aggregator API base | https://agg-api.minswap.org/aggregator | ✅ (`/estimate`, `/ada-price`, `/tokens`) |
| Aggregator OpenAPI source | https://raw.githubusercontent.com/minswap/docs/refs/heads/master/openapi/api.yaml | ✅ saved → `research/api-specs/minswap-aggregator-openapi.yaml` |
| Metrics API docs | https://docs.minswap.org/developer/minswap-apis | 📄 |
| Metrics API base | https://api-mainnet-prod.minswap.org | ✅ (`/v1/assets`) |
| TS SDK repo | https://github.com/minswap/sdk | 📦 (push 2026-03-22, 61★) |
| SDK npm | https://www.npmjs.com/package/@minswap/sdk | 📦 0.5.0 (2026-03-21) |
| App | https://minswap.org/ | 📄 |

## 2. Liqwid

| Resource | URL | Status |
|----------|-----|--------|
| API docs (v2) | https://docs.liqwid.finance/docs/v2/developers/api-documentation | 📄 |
| GraphQL mainnet | https://v2.api.liqwid.finance/graphql | ✅ (introspection + markets) |
| GraphQL preview (testnet) | https://v2.api.preview.liqwid.dev/graphql | 📄 |
| App | https://app.liqwid.finance/ | 📄 |
| Discord (integration tickets) | https://discord.gg/PZ3GUWamY8 | 📄 |

## 3. Surf / Flow Lending

| Resource | URL | Status |
|----------|-----|--------|
| Developers page (V2) | https://v2.surflending.org/developers | 📄 |
| API docs UI | https://surflending.org/api-docs | 📄 |
| OpenAPI JSON | https://surflending.org/api/openapi | ✅ saved → `research/api-specs/surf-openapi.json` |
| API base (reads) | https://surflending.org/api/getPoolIds | ✅ (200) |
| Protocol docs | https://docs.surflending.org/ | 📄 |
| Contracts repo | https://github.com/flow-lending/flow-lending-smart-contracts | ⚠️ linked from Surf's dev page but **404/private as of 2026-12-19 check**; `flow-lending` org shows only `minswap-tokens` + `incidents` public — request access via Discord (OQ-6) |
| App (V2) | https://v2.surflending.org/app | 📄 |

## 4. FluidTokens

| Resource | URL | Status |
|----------|-----|--------|
| Provider API docs (OAS 3.1) | https://api.fluidtokens.com/docs | 📄 |
| API base | https://api.fluidtokens.com | ✅ (401 without key = alive) |
| User docs | https://docs.fluidtokens.com/ | 📄 |
| Lending docs (V3 pools) | https://docs.fluidtokens.com/cardano/lending | 📄 |
| App | https://app.fluidtokens.com/ | 📄 |
| Access request | fluidtokens@gmail.com | — |

## 5. Indigo

| Resource | URL | Status |
|----------|-----|--------|
| Official MCP (69 tools) | https://github.com/IndigoProtocol/indigo-mcp · npm `@indigoprotocol/indigo-mcp` | 📦 0.5.1 (2026-11-30; repo push 2026-12-14) |
| Wallet MCP (6 tools) | https://github.com/IndigoProtocol/cardano-mcp · npm `@indigoprotocol/cardano-mcp` | 📦 1.0.12 (2026-11-29; push 2026-12-15) |
| Live REST base | https://analytics.indigoprotocol.io/api | ✅ (`/api/assets`, `/api/v3/loans|liquidations|assets|analytics/tvl`) |
| Published OpenAPI (**stale** — v1 retired) | https://analytics.indigoprotocol.io/api/docs/v1 | ⚠️ saved → `research/api-specs/indigo-openapi.json` |
| On-chain config | https://config.indigoprotocol.io/mainnet/mainnet-system-params-v3-0-1.json | 📄 (referenced by their SDK config) |
| Hosted MCP (Fronteir) | https://fronteir.ai/mcp/indigoprotocol-indigo-mcp | 📄 |
| x402 payment proxy (their optional paid tools) | https://mcp.openmm.io | 📄 |
| Source artifacts | `research/raw/indigo-mcp-indexer-client.ts`, `indigo-mcp-sdk-config.ts`, `indigo-mcp-.env.example` | ✅ saved |
| Site | https://indigoprotocol.io/ | 📄 |

## 6. Dano (Danogo)

| Resource | URL | Status |
|----------|-----|--------|
| CLMM SDK repo | https://github.com/dano-finance/clmm-sdk | 📦 (push 2026-09-10, 0★, branch `init-sdk`) |
| SDK npm | https://www.npmjs.com/package/danogo-clmm | 📦 0.1.6 (2026-04-13) |
| Site | https://dano.finance/ | 📄 |
| X | https://x.com/DanoFinance | 📄 |
| DefiLlama page | https://defillama.com/protocol/dano-finance | 📄 |

## 7. Sundae / Blaze / WingRiders / OWS / CAB / other DEXs

| Resource | URL | Status |
|----------|-----|--------|
| Sundae SDK repo | https://github.com/SundaeSwap-finance/sundae-sdk | 📦 (push 2026-12-12) |
| Sundae SDK docs | https://sundaeswap-finance.github.io/sundae-sdk | 📄 |
| Sundae SDK npm | `@sundaeswap/core` 3.8.0 (2026-12-12), `@sundaeswap/yield-farming` 4.0.0, `@sundaeswap/gummiworm` 2.0.16 | 📦 |
| Blaze repo | https://github.com/butaneprotocol/blaze-cardano | 📦 (push 2026-12-17) |
| Blaze npm | `@blaze-cardano/sdk` 0.3.3, `@blaze-cardano/data` 0.6.11 (2026-10-14) | 📦 |
| Sundae app / site | https://app.sundae.fi/ · https://sundae.fi/ | 📄 |
| WingRiders org | https://github.com/wingriders | 📦 (no public DEX SDK) |
| WingRiders app | https://wingriders.com/ | 📄 |
| CAB (WingRiders app library) | https://github.com/wingriders/cab · npm `@wingriders/cab` 2.1.7 | 📦 |
| **OWS** (Open Wallet Standard) | https://github.com/open-wallet-standard/core · npm `@open-wallet-standard/core` 1.4.5 · PyPI `open-wallet-standard` · docs https://docs.openwallet.sh · install `curl -fsSL https://docs.openwallet.sh/install.sh \| bash` | 📦 (Cardano CIP-1852 supported) |
| MuesliSwap docs | https://docs.muesliswap.com/muesli-api | 📄 |
| MuesliSwap API | https://api.muesliswap.com | ⚠️ unreachable at test time (HTTP 000) |
| Splash | https://splash.trade/ | 📄 |
| CSWAP | https://cswap.fi/ | 📄 |
| VyFinance | https://vyfi.io/ | 📄 |

## 8. DexHunter (aggregator #2)

| Resource | URL | Status |
|----------|-----|--------|
| Docs | https://docs.dexhunter.io/ | 📄 |
| API reference | https://dexhunter.gitbook.io/dexhunter-partners/api-reference/api | 📄 |
| Partner program | https://dexhunter.gitbook.io/dexhunter-partners/partners/partners | 📄 |
| Partner signup | https://app.dexhunter.io/partners | 📄 |
| Main API | https://api-us.dexhunterv3.app | 📄 (needs `X-Partner-Id`) |
| Charts API | https://charts.dhapi.io | 📄 |
| Support | support@dexhunter.io · https://discord.gg/sCrG7zVn | — |

## 9. Nexus (GeroWallet) — optional paid stack

| Resource | URL | Status |
|----------|-----|--------|
| Home / Cardano API | https://nexus.gerowallet.io/cardano | 📄 |
| Pricing & add-ons | https://nexus.gerowallet.io/pricing | 📄 |
| Docs | https://nexus.gerowallet.io/docs | 📄 |
| OpenAPI 3.1 | https://nexus.gerowallet.io/v3/api-docs | 📄 |
| Status page | https://nexus.gerowallet.io/status | 📄 |
| TS SDK | npm `@adlabs/nexus` 0.2.0 (2026-07-29) | 📦 |
| Market frontend | https://market.gerowallet.io/ | 📄 |

## 10. Data, events, oracles

| Resource | URL | Status |
|----------|-----|--------|
| DefiLlama free API | https://api.llama.fi/protocols · /chains | ✅ |
| DefiLlama API docs | https://api-docs.defillama.com/ · llms.txt: https://api-docs.defillama.com/llms.txt | 📄 |
| DefiLlama MCP (paid plan) | https://defillama.com/mcp · https://defillama.com/subscription | 📄 |
| **AlphaGrowth MCP** (free, 37 tools) | endpoint https://alphagrowth.io/mcp · docs https://alphagrowth.io/mcp-server · repo https://github.com/alphagrowth/alphagrowth-mcp | 📄 (endpoint per README) |
| **cardano.delivery** | site https://cardano.delivery/ · docs https://cardano.delivery/docs/ · API https://cardano.delivery/docs/api/ · app https://cardano.delivery/app/ · llms.txt https://cardano.delivery/llms.txt · **MCP endpoint https://cardano.delivery/mcp** | ✅ (llms.txt fetched) |
| Yaci Store (self-host indexer+MCP) | https://store.yaci.xyz/ · MCP docs https://store.yaci.xyz/docs/v3/analytics/mcp-server · repo https://github.com/bloxbean/yaci-store | 📄 |
| ODATANO MCPs | https://odatano.dev/docs/mcp · npm `@odatano/core-mcp` 0.9.0 · `@odatano/defi` 0.6.0 (datum decoders) | 📦 |
| CoinGecko free API | https://api.coingecko.com/api/v3/simple/price · https://docs.coingecko.com | ✅ (ADA $0.133234) |
| Pyth Pro (Cardano consumer) | https://docs.pyth.network/price-feeds/pro/integrate-as-consumer/cardano | 📄 |
| Charli3 oracle | https://developers.cardano.org/tools/charli3/ | 📄 |
| Orcfax oracle | https://developers.cardano.org/tools/orcfax/ | 📄 |
| Blockfrost | https://blockfrost.io/ | 📄 |
| Koios (community REST indexer) | https://koios.rest/ · API: https://api.koios.rest/ (mainnet) · https://preprod.koios.rest/ · https://preview.koios.rest/ · GitHub: https://github.com/cardano-community/koios-artifacts | ✅ (site + `/api/v1/tip` live-checked 2026-12-19; note: domain is **koios.rest**, not koios.id) |
| Maestro | https://gomaestro.org/ | 📄 |
| Webhook test helper | https://webhook.site | 📄 |

## 11. MCP protocol & SDK stack

| Resource | URL | Status |
|----------|-----|--------|
| MCP spec (latest = **2026-07-28**) | https://modelcontextprotocol.io/specification/latest | 📄 |
| MCP docs | https://modelcontextprotocol.io/docs | 📄 |
| TypeScript SDK repo (main = v2) | https://github.com/modelcontextprotocol/typescript-sdk | 📦 (push 2026-12-19, 13.9k★) |
| SDK v2 npm | `@modelcontextprotocol/server` 2.6.0 · `@modelcontextprotocol/client` 2.6.0 (2026-12-17) | 📦 |
| SDK v1 npm (legacy) | `@modelcontextprotocol/sdk` 1.32.3 (2026-12-17) | 📦 |
| SDK v2 docs | https://ts.sdk.modelcontextprotocol.io/v2/ | 📄 |
| Standard Schema (tool input schemas) | https://standardschema.dev | 📄 |
| **Evolution SDK** (IOG; ex-Lucid) | https://github.com/IntersectMBO/evolution-sdk · npm `@evolution-sdk/evolution` 0.8.0 (2026-10-28) | 📦 (`lucid-evolution` npm = 404/renamed) |
| Mesh SDK | https://meshjs.dev/ · https://meshjs.dev/apis · https://github.com/MeshJS/mesh · npm `@meshsdk/core` 2.0.1 (2026-12-06) | 📦 |
| Scalus emulator | npm `scalus` 1.5.0 (2026-11-04) | 📦 |

## 12. Cardano standards, portals & distribution

| Resource | URL | Status |
|----------|-----|--------|
| CIP-30 (wallet bridge; `signTx` semantics) | https://cips.cardano.org/cips/cip30 | 📄 |
| CIP-1852 (Cardano key derivation; OWS) | https://cips.cardano.org/cips/cip1852 | 📄 |
| Portal: AI agents on Cardano ("agent proposes, you sign") | https://developers.cardano.org/docs/developers/curriculum/dapps/ai-agents/mcp | 📄 (updated 2026-09-22) |
| Portal: Connect a wallet (CIP-30 patterns) | https://developers.cardano.org/docs/developers/curriculum/dapps/connect-a-wallet | 📄 |
| Portal: agentic tools directory | https://developers.cardano.org/tools?tags=agentic | 📄 |
| Portal: agentic commerce / x402 | https://developers.cardano.org/x402/ | 📄 |
| Cardano app list (submission target) | https://cardano.org/apps/ · components doc https://cardano.org/docs/get-involved/components/app-list | 📄 |
| Explorer (E2E verification) | https://cexplorer.io/ | 📄 |
| Smithery (MCP distribution) | https://smithery.ai/ | 📄 |

## 13. Local artifacts (saved research material)

| Path | What |
|------|------|
| `research/LOG.md` | dated verification log — every live test + result |
| `research/api-specs/minswap-aggregator-openapi.yaml` | Minswap Aggregator OpenAPI 3.0 (43 KB, 8 endpoints) |
| `research/api-specs/minswap-agg*.json` | per-endpoint operation details (ada-price, wallet, tokens, estimate, build-tx, finalize, pending-orders, cancel-tx) |
| `research/api-specs/surf-openapi.json` | Surf/Flow Lending OpenAPI (reads + 8 CBOR builders) |
| `research/api-specs/liqwid-schema-introspection.json` | Liqwid root schema (9 query roots, 2 mutations) |
| `research/api-specs/liqwid-probe-output.txt` | Liqwid full route map (error-driven probing) |
| `research/api-specs/liqwid-full-schema.json` | (error payload — deep introspection blocked; kept as evidence) |
| `research/api-specs/indigo-openapi.json` | Indigo published OpenAPI — **stale v1**, reference only |
| `research/raw/indigo-mcp-indexer-client.ts` | Indigo MCP source — real API base + v1-retirement notes |
| `research/raw/indigo-mcp-sdk-config.ts` | Indigo on-chain config URL |
| `research/raw/indigo-mcp-.env.example` | Indigo MCP env (INDEXER_URL, Blockfrost, x402/openmm) |
| `research/raw/minswap-aggregator-api.html` | Minswap agg docs page HTML (spec extraction source) |
| `research/raw/indigo-openapi-raw.txt` | Indigo OpenAPI raw response |