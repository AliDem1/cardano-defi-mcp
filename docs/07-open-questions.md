# 07 — Open Questions

> Numbered OQs referenced across the suite. Each has: what we don't know, why it matters, the channel to
> resolve it, the phase it blocks, and a drafted outreach message where applicable.
> Status legend: 🔴 blocks a phase · 🟡 workaround exists · 🟢 housekeeping.

---

### OQ-1 🔴 Minswap Aggregator: fee-field units & `partner` field semantics
**Unknown:** In the live test quote (1.5 ADA → MIN), `total_dex_fee: "1900000"` (1.9 ADA) exceeded the input
amount, and `aggregator_fee: "850000"` — units/meaning unverified. Also: what does the optional `partner`
field in `/estimate` do (attribution? fee share? registration required)?
**Why:** fee normalization is core to `best_swap_quote` ranking; wrong units = wrong routing decisions.
**Blocks:** Phase 2 (swap actions).
**Channel:** Minswap Discord / docs.minswap.org feedback; quote: https://docs.minswap.org/developer/aggregator-api
**Draft:** "Integrating the Aggregator API (agg-api.minswap.org) into an open-source MCP server. Two questions:
(1) In `/estimate` responses, what units are `total_dex_fee`, `total_lp_fee`, `aggregator_fee` in — lovelace
for ADA routes? Our 1.5 ADA test quote returned total_dex_fee 1900000 which exceeds the input; is that
expected for illiquid pairs or a units surprise? (2) What is the `partner` field for, and do third-party
integrations need to register?"

### OQ-2 🔴 Minswap Aggregator: preprod availability & LP roadmap
**Unknown:** Spec lists only the production server. Is there a preprod deployment? Any planned LP endpoints?
**Why:** write-path automation needs a test net (currently: build+simulate on mainnet only).
**Blocks:** Phase 2 test strategy (L5).
**Channel:** same as OQ-1.

### OQ-3 🟡 Minswap Aggregator: usage policy for third-party open-source servers
**Unknown:** No auth today; is open usage sanctioned long-term, attribution required, rate-limit fair-use
terms? Risk of future keying/paywall.
**Blocks:** launch posture (P6), not development.
**Channel:** Minswap Discord.
**Mitigation:** DexHunter + Liqwid swap roots as fallback quote sources; adapter pattern isolates the change.

### OQ-4 🔴 DexHunter: partner approval, limits, preprod, terms
**Unknown:** Is partnerCode issuance instant or approval-gated? Rate limits? SLA? Preprod support?
Revenue-share mechanics (does the partner fee come out of user's swap or DexHunter's margin)? Terms for
an open-source MCP server?
**Blocks:** Phase 4 (DexHunter adapter, DCA/limit orders).
**Channel:** https://app.dexhunter.io/partners (self-serve signup) → support@dexhunter.io · https://discord.gg/sCrG7zVn
**Draft:** "Building an open-source Cardano DeFi MCP server (agent tooling). Want to join the partner program
for API access (swap build/estimate, limit orders, DCA). Questions: approval process/timeline, rate limits,
preprod availability, how partner fee share works, and terms for redistribution in an open-source project."

### OQ-5 ✅ RESOLVED (2026-12-19, self-service probing — LOG M6)
**Found:** `LiqwidTransactions` exposes **supply, withdraw, borrow, modifyBorrow, liquidation,
mintPreviewTokens** (fixtures `liqwid/oq5-*`; bogus-field probing per LOG C3 since the server blocks deep
introspection). Built-in swap aggregator confirmed: `swap.dexes` lists routed DEXes (Minswap, MinswapV2,
SundaeSwap, …); estimate/build/notify/cancel/orders/tokens fields probed.
**Follow-up OQ-5b:** borrow `collaterals` sub-shape unconfirmed — validate on preview before mainnet E2E.
`agora` / `realfi` roots remain undocumented — probe before any use.
**Channel (if needed):** Liqwid Discord https://discord.gg/PZ3GUWamY8 (custom-fee process also lives there).

### OQ-6 🔴 Surf: V1↔V2 compatibility + **RATE UNITS** + builder payload schemas
**Unknown:**
1. Saved OpenAPI is "Flow Lending **V1** API v1.1.0" while the app is V2 (Aiken contracts, open-sourcing
   pending). Do `/api/*` builders produce valid V2 transactions? Is there a V2 API?
2. **Units of `supplyApy`/`borrowApr`/`historicalApy`** — OpenAPI documents none. Live ADA pool:
   0.0498 / 0.2808 / 0.3719 (LOG M5). We assume PERCENT (decimal would imply implausible 28–37% ADA borrow)
   and label every rate accordingly — please confirm.
3. Full builder request schemas (spec omits action fields; probing revealed `poolId`/`address`/`amount` +
   a min-20-ADA borrow business rule).
4. Rate limits?
**Why:** units affect trust in every displayed rate; V1↔V2 affects whether builders work on current pools.
**Blocks:** Phase 3 (Surf as primary lending).
**Channel:** Discord ticket — the team explicitly invites integrations (https://v2.surflending.org/developers).
**Draft:** "Integrating Surf into an open-source Cardano DeFi MCP server (agent tooling; unsigned-CBOR handoff —
we never hold keys). Questions: (1) Do the V1 API builders (depositLiquidity, borrow, …) target current V2 pools,
or is a V2 API coming? (2) Units of supplyApy/borrowApr/historicalApy — percent or decimal? The ADA pool currently
returns 0.0498/0.2808/0.3719. (3) Full request schemas per builder? (We discovered poolId/address/amount and a
min-20-ADA borrow rule via probing.) (4) Rate-limit guidance? We identify our app in requests and credit Surf in
our docs."

### OQ-7 🔴 FluidTokens: third-party access to the Provider API
**Unknown:** Is `api.fluidtokens.com` (x-api-key) open to third-party tools/agents or scoped to their own
providers/app? Approval timeline? Test environment? Does "positions" include NFT-bond lenders?
**Blocks:** FluidTokens adapter (secondary — Liqwid+Surf carry Phase 3).
**Channel:** fluidtokens@gmail.com (per https://api.fluidtokens.com/docs).
**Draft:** "Requesting Provider API access for an open-source Cardano DeFi MCP server (read: positions/pools
for users who supply their own key; write: pool lifecycle builders). Use case: agent-driven lending with
user-held keys and unsigned-CBOR handoff. What's the approval process, key scoping, and is there a test env?"

### OQ-8 🟡 Indigo: v3 route map, MCP wrapping terms, preprod, cardano-mcp future
**Unknown:** Published OpenAPI (`/api/docs/v1`) is stale (v1 retired). Full live route map under
`https://analytics.indigoprotocol.io/api` (v3 versioned + unversioned mix)? License/ToS for wrapping
indigo-mcp tools in another server? Preprod for testing? Is `cardano-mcp` (SEED_PHRASE pattern) planned
for change (we'd recommend CIP-30 handoff)?
**Blocks:** Phase 4 optional wrapping; reads already work (P1).
**Channel:** https://github.com/IndigoProtocol/indigo-mcp issues (repo is active — pushed 2026-12-14).
**Mitigation:** enumerate routes from their source (`research/raw/indigo-mcp-*.ts`); side-by-side install
needs no permission.

### OQ-9 🟡 Dano: `danogo-clmm` dependency mismatch & maturity
**Unknown:** README requires `@evolution-sdk/evolution@0.32.2` — **no such version exists** (latest 0.8.0,
63 versions checked 2026-12-19). Which evolution version actually works? npm release cadence? Production
readiness (0★, 1 open issue, branch `init-sdk`, last push 2026-09-10)?
**Blocks:** nothing critical — Dano swaps route via Minswap Aggregator (`DanogoCLMMV1`).
**Channel:** GitHub issue https://github.com/dano-finance/clmm-sdk/issues.
**Draft:** "README lists @evolution-sdk/evolution 0.32.2 as a prerequisite but npm latest is 0.8.0 (and
lucid-evolution was renamed). Which version does danogo-clmm 0.1.6 build against? Any plans for a stable
release + preprod test vectors? We'd like to integrate CLMM swaps (directly and via Minswap's aggregator enum)."

### OQ-10 🟡 DefiLlama: free-tier terms & the APY gap
**Unknown:** Attribution/commercial-use terms for the free API in an open-source server; rate limits;
post-sunset (2026-11-13) recommended free sources for yields/APYs.
**Blocks:** Phase 1 (minor — AlphaGrowth + protocol-native APIs already cover APYs).
**Channel:** https://api-docs.defillama.com · https://defillama.com/subscription.

### OQ-11 🟢 Nexus: adapter terms for paid add-ons
**Unknown:** Any restriction on building third-party tooling (our MCP) on top of their paid API; contract
terms; trial availability for dev/testing.
**Blocks:** nothing (optional adapter).
**Channel:** https://nexus.gerowallet.io (support email on pricing page).

### OQ-12 🟡 cardano.delivery: preprod timeline & longevity
**Unknown:** Preprod/preview support ("may come later"); inbox-mode rate limits beyond 5/hr per IP;
funding/longevity of a free service; max webhook lifetime/conditions for trigger durability.
**Blocks:** Phase 5 event triggers (price triggers unaffected).
**Channel:** https://cardano.delivery/docs/ · site contact.
**Mitigation:** price+time triggers don't need it; event triggers can fall back to provider-based polling
(Blockfrost/Koios address monitoring) at higher cost.

### OQ-13 🔴 OWS: Cardano depth & maturity for M3 mode
**Unknown:** Beyond CIP-1852 derivation (verified in README): does OWS handle witness merging, signing
arbitrary CBOR from external APIs (our adapters' outputs), policy-executable integration, audits?
Version cadence/ stability (1.4.5, Nov 2026)?
**Blocks:** Phase 5 pre-authorized daemon mode (M1 handoff path unaffected).
**Channel:** https://github.com/open-wallet-standard/core · https://docs.openwallet.sh.
**Note:** WingRiders org mirror `ows-core` pushed 2026-12-03 — active.

### OQ-14 ✅ Project license — RESOLVED by default (2026-12-19)
**Decision:** **Apache-2.0** (matches MCP SDK; patent grant). LICENSE file in place (fetched from apache.org,
verified 11,358 bytes), package.json declares it. User may object anytime — relicensing before first external
release is trivial; after npm publish it is not.
**Blocks:** nothing.

### OQ-15 🔴 Git identity & remote
**Decision needed (user):** git user.name/email for commits (none configured globally on this machine);
GitHub remote? org or personal? repo visibility (public implied)?
**Blocks:** Phase 0 first commit/push.

### OQ-16 ✅ Project name — RESOLVED (2026-12-19, user decision)
**Decision:** **"Cardano DeFi MCP"** is the project name. Folder stays `cardano-defi-mcp`
(lowercase kebab-case = npm/git convention; a spaced/Title-Case folder would break tooling for zero benefit).
npm package publishes as `cardano-defi-mcp` — **availability verified 2026-12-19**: registry 404 (unclaimed).
(For reference: `defi-mcp` is taken; `cardano-defi` unclaimed — an org scope like `@cardano-defi/*` would
become possible if we ever register that scope.)
**Remaining sub-decision (Phase 6):** unscoped npm name vs org scope (e.g., `@cardano-defi/mcp`) + registry
listings (Smithery, official MCP registry, cardano.org apps).
**Blocks:** nothing.

### OQ-17 🟢 Hosting posture
**Decision needed (user):** local-only (proposed v1) vs optional hosted remote mode later (auth story
required — MCP spec authorization).
**Blocks:** Phase 6 option.

### OQ-18 🟢 Multi-chain swap APIs (Mesha etc.) on Cardano
**Unknown:** Whether Mesha or similar cross-chain swap APIs support Cardano (searches inconclusive as of
2026-12-19). Only relevant if DexHunter onboarding stalls.
**Blocks:** nothing. Re-check at Phase 4.

---

### OQ-19 🔴 Rate-data gaps — team asks (folds into OQ-7/8/9 channels)
**Unknown/missing (probed 2026-12-19; matrix in [docs/02 §14](02-integration-specs.md), evidence in LOG §K):**
- **Dano lending/borrow APR** — no public API found; CLMM *fee* APR is available via Minswap metrics, but the
  lending side is undocumented.
- **FluidTokens rate fields** — what `token-pairs-info` / pool stats actually expose (APR conventions for
  P2P vs pools) — pending API key; fold into the OQ-7 email.
- **Indigo historical interest-rate route in v3** — the v1-era `/analytics/assets/{asset}/interest-rates` is
  404; current `interest.rate` IS live in `/api/v3/assets/{iUSD}`. Fold into the OQ-8 question to Indigo.
**Why:** "what's the APY for lending X to pool Y" is a core agent question; every rate we serve must be
sourced or explicitly labeled derived (architecture §4.1 ladder — protocol API → ask team → indexer →
derived, fail honestly otherwise).
**Action:** add rate-field asks to the existing outreach drafts (Dano → OQ-9 issue, FluidTokens → OQ-7 email,
Indigo → OQ-8 issue). Only if a team declines AND demand is proven: build a labeled `derived-onchain` rate
stub (formula-documented, golden-vector tested).
**Blocks:** nothing (rung 2 is non-blocking); full rate coverage expected by Phase 3.

## Outreach tracker

| OQ | Channel | Sent? | Response | Notes |
|----|---------|-------|----------|-------|
| OQ-1/2/3 | Minswap Discord | ☐ | | drafts above |
| OQ-4 | DexHunter signup + email | ☐ | | |
| OQ-5 | self-probing ✅ DONE (LOG M6) | ✅ | builders discovered | OQ-5b collaterals shape still open |
| OQ-6 | Surf Discord ticket | ☐ | | extended: + rate UNITS question (LOG M5) |
| OQ-7 | fluidtokens@gmail.com | ☐ | | lead time — send week 1 |
| OQ-8 | Indigo GitHub issue | ☐ | | |
| OQ-9 | Dano GitHub issue | ☐ | | |
| OQ-10/11/12 | docs/email as needed | ☐ | | |
| OQ-13 | OWS repo/docs | ☐ | | probe SDK behavior first |
| OQ-19 | folds into OQ-7/8/9 channels | ☐ | | rate-field asks ride along with existing outreach — no new contacts |