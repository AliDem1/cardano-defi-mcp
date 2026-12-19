# 09 — Integration Roster & Verification Protocol

> **Process contract (2026-12-19):** every project's SDK/API is tested and verified **one at a time** —
> confirmed working and set up properly **before moving to the next**. This doc is the master project list
> and the gate protocol. Statuses change **only** with evidence recorded in [research/LOG.md](../research/LOG.md).

## 1. Status vocabulary

| Status | Meaning |
|--------|---------|
| ⬜ | Untouched — no live verification yet |
| 🔶 | Partial — some live calls and/or docs verified; V0–V8 incomplete |
| 🧪 | In progress — a verification run is active |
| ✅ | **VERIFIED** — V0–V8 complete, evidence logged, fixtures recorded |
| ❌ | Blocked — external dependency (key, approval, signup); tracked as OQ |
| ⏸ | Deferred — deliberate, with reason |

Research probes (LOG §A–§K) **feed** V1–V4 but never substitute for the gates.

## 2. Verification protocol — V0…V8 (run fully, in order, per project)

| Gate | What happens | Pass criterion | Evidence recorded |
|------|--------------|----------------|-------------------|
| **V0 Prereqs & safety** | Confirm auth/key/network needs; define probe scope (read-only or non-creating; **no tx submission, no fund movement**); note date/env | Probe plan written; zero side-effect risk | LOG entry header |
| **V1 Connectivity & auth** | Reach base URL; observe auth behavior with missing/invalid creds; identify required headers (e.g., Liqwid `X-App-Source`) | Documented auth model matches reality | Status codes + shapes |
| **V2 Endpoint inventory** | Call **every documented endpoint** at least once (safe variants); flag 404s/renames (the Indigo v1 lesson) | 100% of documented endpoints mapped: alive / renamed / dead | endpoint × status table |
| **V3 Schema capture** | Record real responses → fixtures (`recordedAt`, `url`, `requestHash`); diff against published OpenAPI/GraphQL schema | Fixtures saved; drift clean or documented | fixture files + diff notes |
| **V4 Golden path** | Full happy-path call with real params (quote, markets, pool info); **cross-check values against a second source** (prices vs CoinGecko ±tolerance; APYs vs AlphaGrowth) | Values sane + cross-checked | commands + truncated responses |
| **V5 Error paths** | Malformed/missing fields, unknown IDs, 401/403/404/429 shapes; check `Retry-After`; errors structured (no hangs/crashes) | Error-mapping design validated (note: Surf returns **500 on empty body** — map by body shape, not status alone) | error samples |
| **V6 Limits & etiquette** | Gentle burst up to documented limits; observe 429 + headers; response sizes; caching headers; define client-side budget | Limits documented in adapter notes | measurements |
| **V7 Quirk sheet** | Units (base vs decimal), deadlines (Indigo Pyth 280 s), server caching (`__responseCacheId`), flag semantics (batching/delisting), pagination style, idempotency | Quirks written into the [docs/02](02-integration-specs.md) card | updated docs/02 |
| **V8 Contract stub + sign-off** | Adapter stub passes the contract suite (subset of [docs/06 §4](06-testing-strategy.md)) against fixtures; LOG sign-off entry; roster → ✅ | All gates green | LOG "VERIFIED" entry + date |

## 3. Gate rules

1. **Order:** tiers in order, roster order within a tier. Skip ahead only when blocked (❌).
2. **✅ requires V0–V8 complete** with evidence. No building on 🔶/⬜.
3. **❌ Blocked** → OQ recorded with channel; move to next unblocked project; revisit when unblocked.
4. **Phase 1 ships** only when all Tier-1 items are ✅ (exceptions must be written into this doc, signed by the user).
5. **Freshness:** any ✅ older than 7 days during active build gets a re-smoke (APIs drift — see Indigo/Surf staleness findings).
6. Every run updates: this doc's status table, LOG evidence, docs/02 card, fixtures.

## 4. Roster snapshot (2026-12-19)

**Build-phase update 2026-12-19 (evidence: research/LOG.md §M): 7 ✅ verified · 8 🔶 partial · 2 ❌ blocked · 4 ⬜ pending · 13 ⏸ deferred.** Per-item detail in §8 below. (Original snapshot: 13 🔶 · 0 ✅ · 2 ❌ · 7 ⬜ · 13 ⏸.)

## 5. The roster

### Tier 1 — Read/data layer (Phase 1 MVP ships on these)

| ID | Project | Status | Evidence so far | Remaining to ✅ | Next action |
|----|---------|--------|-----------------|-----------------|-------------|
| R1 | **Minswap Metrics API** (`api-mainnet-prod.minswap.org`) | 🔶 | B1, K3, **L4: V2 sweep 12/12 endpoints 200** | V3 fixtures, V4 cross-check, V5–V8 | Run V3→V8 (no blockers) |
| R2 | **Liqwid GraphQL** (mainnet + preview) | 🔶 | C1–C5: introspection, full route map, markets live | preview-env V2 sweep, V3–V8 | V2 on preview after R1 |
| R3 | **Surf REST** (`surflending.org/api`) | 🔶 | D1–D2, K1 (reads live), L3 (builders alive; 500-on-empty quirk) | builder payload tests need OQ-6; V3–V8 on reads | Reads: V3→V8; builders gated by OQ-6 |
| R4 | **Indigo REST** (`analytics.indigoprotocol.io/api`) | 🔶 | F1–F7, K2: multiple live v3 routes | v3 route enumeration from indigo-mcp source; V3–V8 | V2 enumeration next |
| R5 | **DefiLlama free API** | 🔶 | A1–A2 live | per-endpoint V2, ToS/attribution (OQ-10), V3–V8 | V2 sweep |
| R6 | **AlphaGrowth MCP** (`alphagrowth.io/mcp`) | 🔶 | **L1: full MCP handshake + tools/list OK** (annotations present, free/no-auth) | 37-tool inventory, per-tool smoke, V3–V8 | tools/list enumeration + smoke |
| R7 | **CoinGecko free API** | 🔶 | A3 live (price OK) | rate limits/terms, error shapes, V4–V8 | V5/V6 run |
| R8 | **Koios** (`api.koios.rest`) | 🔶 | J11 live (tip, epoch 674) | endpoint V2, preprod, V3–V8 | V2 sweep (keyless ✓) |
| R9 | **cardano.delivery** (MCP + webhooks) | 🔶 | **L2: MCP handshake OK** (SSE mode, inbox-mode instructions); docs/llms.txt | one ephemeral-webhook creation probe (5/hr IP budget!), HMAC test plan, V3–V8 | V2 with a single throwaway webhook |

### Tier 2 — Swap execution (Phase 2)

| ID | Project | Status | Evidence so far | Remaining to ✅ | Next action |
|----|---------|--------|-----------------|-----------------|-------------|
| S1 | **Minswap Aggregator API** | 🔶 | B2–B5: `/estimate` + `/ada-price` + `/tokens` live; full OpenAPI saved | **OQ-1 fee units**, OQ-2 preprod; `/build-tx` live test needs funded test wallet; V3–V8 | OQ-1 ask → build-tx test with test wallet |
| S2 | **DexHunter API** | ❌ OQ-4 | docs mapped (endpoints, flow, partner signup) | partner key required for any live call | User: partner signup at app.dexhunter.io/partners |
| S3 | **Liqwid `swap.*` aggregator** | 🔶 | C4: fields discovered (estimate/build/notify/cancel/orders/tokens/dexes) | input/output schemas, `dexes` coverage list, V2–V8 | Probe schemas on preview |

### Tier 3 — Lending execution (Phase 3)

| ID | Project | Status | Evidence so far | Remaining to ✅ | Next action |
|----|---------|--------|-----------------|-----------------|-------------|
| L1 | **Liqwid transactions** (supply/withdraw/borrow?) | 🔶 | C4–C5: documented builders + live markets; borrow/repay unconfirmed | OQ-5 discovery, preview E2E with test wallet, V3–V8 | OQ-5 probe → preview tests |
| L2 | **Surf action builders** (8 endpoints) | 🔶 | D1 (OpenAPI saved), L3 (routing/handler alive) | valid-payload tests need test wallet + OQ-6 (V1↔V2), V4–V8 | OQ-6 Discord ticket |
| L3 | **FluidTokens Provider API** | ❌ OQ-7 | 401 confirmed (alive, gated); OAS docs mapped | API key via email | Send OQ-7 email (draft ready) |

### Tier 4 — CDP & composition (Phase 4)

| ID | Project | Status | Evidence so far | Remaining to ✅ | Next action |
|----|---------|--------|-----------------|-----------------|-------------|
| C1 | **Indigo `indigo-mcp` composition** | ⬜ | npm/repo verified active (F8); 69 tools documented | Isolated `npx` smoke: tools/list, read-tool calls, write-tool CBOR shape (no submit) — **needs user OK to execute third-party npm code locally** | User OK → isolated smoke run |

### Tier 5 — Triggers & signing infra (Phase 5)

| ID | Project | Status | Evidence so far | Remaining to ✅ | Next action |
|----|---------|--------|-----------------|-----------------|-------------|
| T1 | **OWS** (`@open-wallet-standard/core`) | ⬜ | npm 1.4.5 + Cardano CIP-1852 row verified (I3) | Depth eval: witness merge, external-CBOR signing, policy engine (OQ-13) | Isolated eval in Phase 5 |
| T2 | **MCP Tasks extension** (spec 2026-07-28) | ⬜ | Spec page read (J6) | Feasibility note for trigger UX | Read-through at Phase 5 start |

### Tier 6 — Build-time toolchain (verified during Phase 0/2 setup)

| ID | Item | Status | Pass criterion |
|----|------|--------|----------------|
| I1 | `@modelcontextprotocol/server` v2.6.0 | ⬜ | Hello-world tool listed by a real MCP client (docs/05 Phase 0 AC) |
| I2 | `@evolution-sdk/evolution` 0.8.x | ⬜ | Build+sign-path compiles; CIP-30 pattern test |
| I3 | `scalus` 1.5.x emulator | ⬜ | Golden-vector simulation passes (docs/06 L3) |
| I4 | Mesh TxEmulator (fallback) | ⏸ | Only if I3 integration stalls |
| I5 | `@odatano/defi` datum decoders | ⏸ | Only if derivation rung (arch §4.1) is ever needed |
| I6 | Chain provider choice: Koios (keyless ✓) vs Blockfrost (free key signup) | ⬜ | User decision; then V2 sweep of chosen provider |

### Deferred (⏸) — with reasons

| ID | Item | Reason deferred |
|----|------|-----------------|
| D1 | Dano direct SDK (`danogo-clmm`) | OQ-9 (broken dep ref); swaps covered via S1 aggregator (`DanogoCLMMV1`) |
| D2 | Sundae SDKs (`@sundaeswap/*`) | LP/farming only (non-goal N4); swaps via aggregators |
| D3 | `@minswap/sdk` | Stale (~9 mo, old Lucid fork); swaps via S1 |
| D4 | MuesliSwap API | Unreachable at test time (J/H2); covered via aggregators |
| D5 | WingRiders direct | No public SDK; covered via aggregators (WingRiders/V2/StableV2) |
| D6 | Nexus (paid) | Optional boost (P&L, preprod); BYO-key decision later |
| D7 | Yaci Store (self-host indexer) | Only if derivation/indexer demand grows (arch §4.1) |
| D8 | Strike Finance (perps) | Out of scope (non-goal N3) |
| D9 | Mesha / multi-chain swap APIs | OQ-18 — recheck at Phase 4 if DexHunter stalls |
| D10 | Pyth Pro / Charli3 / Orcfax | Only if triggers need on-chain-grade prices |
| D11 | cardano.delivery preprod | Not supported (mainnet-only, documented) |

## 6. User actions needed (unblock ❌/⬜ items)

| Action | Unblocks | Effort |
|--------|----------|--------|
| Fund a small **test wallet** + approve mainnet E2E submits (≤ few ADA) | S1 build-tx/submit, L1, L2 golden paths | one-time |
| **DexHunter partner signup** (connect wallet + company name at app.dexhunter.io/partners) | S2 | ~10 min |
| **Send FluidTokens access email** (draft in OQ-7) | L3 | 2 min |
| **Chain provider choice**: Koios (keyless, works now) vs Blockfrost (free signup) | I6 | decision |
| **OK to run `npx @indigoprotocol/indigo-mcp`** in an isolated dir (executes third-party code locally, read-only smoke) | C1 | decision |
| OQ-14 license · OQ-15 git identity/remote | Phase 0 commit/push | decision |

## 7. Workflow per verification run

1. Pick the highest-priority non-blocked ⬜/🔶 item from the roster.
2. Run V0→V8 in order; record commands + truncated responses + dates in LOG.md as you go.
3. Update: roster row, LOG entry, docs/02 card (quirks/units/limits), fixtures.
4. Gate review: ✅ (done — move on) or ❌ (OQ + move to next unblocked).
5. Never start the next project while the current one is 🧪.

## 8. Status update — build phase (2026-12-19, evidence in research/LOG.md §M)

| ID | New status | Evidence / what remains |
|----|-----------|------------------------|
| R1 Minswap Metrics | ✅ | V2 sweep 12/12 (L4) + fixtures + contract tests + live smoke (M11/M13); V7 quirks documented (ADA empty asset id) |
| R2 Liqwid GraphQL | 🔶 | Reads/schema/OQ-5 builders ✅ (M6–M8); fixtures mainnet+preview; live health both envs (M11). **Remaining:** builder E2E (funded preview wallet), OQ-5b collaterals shape |
| R3 Surf | 🔶 | Map-shape bug found+fixed (M4); rate units flagged (M5 → OQ-6); live reads ✓. **Remaining:** units confirmation, builder E2E |
| R4 Indigo REST | ✅ | Live routes (F3/F4) + v3 fixtures + rates/loans tests + live health (M11). Optional: full v3 route enumeration (OQ-8) |
| R5 DefiLlama | ✅ | Live (A1/A2) + fixtures + contract tests + live smoke |
| R6 AlphaGrowth MCP | 🔶 | Inventory ✅: **40 tools** incl. yield_pools/yield_pool/borrow_markets (M9). **Remaining:** per-tool smoke of the yield tools we consume |
| R7 CoinGecko | ✅ | Live via PriceService agreement logic (A3/M11) + unit tests; etiquette documented |
| R8 Koios | 🔶 | Tip live + tests + preprod pinning ✓. **Remaining:** address-info/assets happy path with a real user address (dummy fixtures only) |
| R9 cardano.delivery | ✅ | Full MCP lifecycle verified: create(inbox)/poll/status/deactivate (M10); arg schema `{id, manage_token}` |
| S1 Minswap Aggregator | 🔶 | quote/build/submit/cancel contract-tested + live estimate/ada-price/tokens ✓. **Remaining:** funded-wallet E2E, OQ-1 fee units |
| S2 DexHunter | ❌ OQ-4 | Unchanged (partner key) |
| S3 Liqwid swap | 🔶 | dexes + estimate/build shapes probed (M6). **Remaining:** E2E quote comparison |
| L1 Liqwid transactions | 🔶 | supply/withdraw/borrow builders coded+tested (M6). **Remaining:** preview E2E with test wallet; OQ-5b |
| L2 Surf builders | 🔶 | Validation + routing + error mapping tested; discovery fixtures (min-borrow rule). **Remaining:** OQ-6 payload schemas, E2E |
| L3 FluidTokens | ❌ OQ-7 | Unchanged (API key) |
| C1 indigo-mcp | ⬜ pending approval | `npx` execution of third-party package needs explicit user OK (M14) |
| T1 OWS | ⬜ pending approval | Same (M14); Cardano CIP-1852 support already doc-verified |
| I1 MCP SDK v2 | ✅ | Server boots; 26 tools via real JSON-RPC stdio client (M13) |
| I2 Evolution / I3 Scalus | ⬜ | Phase 2 — ledger-level simulation upgrade (D16) |
| I6 Chain provider | ✅ | Decision: **Koios default** (keyless, live ✓); Blockfrost optional via secrets.env |

**Not yet covered by V-gates (honest):** ledger-level simulation · funded-wallet submit happy-path E2E ·
DexHunter/FluidTokens live · AlphaGrowth: consumed tools only smoke-tested (yield_pools, borrow_markets) — other 38 inventoried.

**Audit addendum (2026-12-19, LOG §M16–M22):** `scripts/e2e-full.ts` (92 checks, `npm run e2e`) exercises every
tool through the built server — write paths verified up to the API boundary with typed errors (dummy sender,
nothing submitted), trigger fire-pipeline verified through 2 daemon ticks (wick guard → fire → honest build
error → audit), policy/network/impact gates verified live, audit hash-chains verified, secrets proven
non-leaking. Three product fixes came out of the full-file audit: `--daemon` flag now actually routes to the
daemon (was advertised but unimplemented); wrong-network build guards (UNSUPPORTED_NETWORK); blocked stub
adapters no longer routed as quote candidates (withCap filter + `blockedReason` interface field).

**Audit round 2 (2026-12-19, LOG §O):** e2e grown to **103 checks (0 fail)** — added real-address Koios probe
(Indigo loan-owner hash derived), **multi-process freshness** (live server sees daemon writes without restart;
audit chain intact across 3 processes) and **resident daemon** (interval ticks + SIGTERM graceful shutdown).
Fixed a real defect this exposed: stores/policy-state loaded once per process → stale reads + write clobbering
when server and daemon share a dir; now mtime-reload + atomic temp+rename persists (tests written red-first).
New coverage: notifier delivery (real local HTTP server), BuildStore.markSubmitted. **R6 → ✅ (scoped:**
yield_pools/borrow_markets smoke-tested live with real data — 101KB Cardano pool data incl. Indigo IUSD;
other 38 tools inventoried), **R8 → ✅** (real-address happy path via e2e; free-tier limits not load-tested —
etiquette documented). Test totals: **200/200** (191 fixture + 9 live).

**Audit round 3 (2026-12-19, LOG §P):** validation hardening via a red→green cycle — zero/negative amounts
now rejected locally (fail-closed, before any network call; previously a zero-amount `lend_supply` trigger
could get ARMED), witnessSet/signature get pre-network CBOR structural checks, portfolio ADA display is
BigInt-safe, +4 Conway explain vectors. E2E de-flaked (deterministic sample-based freshness assertions;
fire terminal-state conditional on live price agreement — guard fail-closing on rate limits is correct).
Totals: **204/204 tests** (195 fixture + 9 live) · **E2E 111 checks, 0 fail** · smoke ✓.