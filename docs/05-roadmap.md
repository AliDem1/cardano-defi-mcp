# 05 — Roadmap

> Phases are dependency-ordered; each has acceptance criteria (AC) so "done" is checkable, not vibes.
> Effort: **S** <1 dev-day · **M** 1–3 dev-days · **L** >3 dev-days. Estimates assume one competent
> TypeScript dev familiar with Cardano basics; adapter unknowns (OQs) can inflate M→L.
> OQ references → [07-open-questions.md](07-open-questions.md).
> **Process contract:** integrations are processed one at a time per [09-integration-roster.md](09-integration-roster.md)
> (V0–V8 verification gates + evidence in research/LOG.md). Nothing is built on a project that hasn't passed its gates.
>
> **Status (2026-12-20):** Phase 0 ✓ · Phase 1 ✓ (all read tools live-verified) · Phase 2 ✓ up to the API boundary (funded-wallet submit E2E pending) · Phase 3 ✓ builders coded+tested (preview E2E pending) · Phase 4 partial (DexHunter/FluidTokens pending keys) · Phase 5 partial (engine unit-tested + daemon soak-verified; funded-fire E2E pending) · Phase 6 pending (publish). Evidence: research/LOG.md §M–§R + bin-shim/soak results in §S.

## Phase 0 — Foundations (S)

**Goal:** runnable skeleton, quality gates, decisions locked.

- [ ] `npm init` TypeScript (Node ≥20), ESM, strict tsconfig; ESLint + Prettier; Vitest
- [ ] `@modelcontextprotocol/server@2.6.0` + Zod v4; `McpServer` + `StdioServerTransport`; `protocol_health` stub tool
- [ ] Config loader (`~/.cardano-defi-mcp/config.json`, `secrets.env` 0600), typed errors module, audit JSONL logger (hash-chained)
- [ ] Adapter registry + HTTP middleware (retry/backoff on 429/5xx, TTL cache, redaction)
- [ ] CI: lint + typecheck + unit + `npm audit` gate; Dependabot/renovate
- [ ] LICENSE (Apache-2.0 pending OQ-14), CONTRIBUTING.md, SECURITY.md stub, issue/PR templates
- [ ] Decision: git identity + remote (GitHub org?) — **blocked on user input** (OQ-15)

**AC:** `npx .` in an MCP client lists `protocol_health`; audit log writes hash-chained entries; CI green;
config/secrets loading covered by tests.

## Phase 1 — Read-only MVP (M)

**Goal:** genuinely useful portfolio/market reads; zero write surface. Policy default `read-only`.

Adapters (in order):
- [ ] `minswap-metrics` (prices, pools, candlesticks) [S]
- [ ] `prices` (CoinGecko + Minswap `/ada-price`; 2-source agreement + staleness tags) [S]
- [ ] `defillama` (`/protocols`, `/protocol/{slug}`, `/tvl`) [S]
- [ ] `liqwid` reads (markets, analytics, historical.yieldEarned) [M]
- [ ] `surf` reads (getAllPoolInfos, getPositions, getAllPositions) [M — OQ-6]
- [ ] `indigo` reads (`/api/assets`, `/api/v3/loans|liquidations|analytics/tvl`) [S]
- [ ] `chain` provider (Blockfrost or Koios; balances; address/network validation) [M]
- [ ] `alphagrowth` integration decision (recommend-alongside vs internal MCP client) [S — D9]

Tools: `token_search`, `token_price`, `ada_price`, `pool_stats`, `lending_rates`, `wallet_balances`,
`protocol_positions`, `portfolio_summary`, `market_overview`, `protocol_health`, `list_supported_protocols`
+ MCP resources for heavy payloads.

**AC:** `portfolio_summary` returns normalized positions across Liqwid/Surf/Indigo + wallet balances with
USD values; every read has cache + audit entry; rate-limit etiquette verified (no 429s in a 100-call burst
test); README quickstart works in Claude Desktop/Cursor; fixture-based tests for all adapters.

## Phase 2 — Swap actions (M)

**Goal:** the headline flow — best-route quote → unsigned tx → user signs → submit.

- [ ] `minswap-aggregator` adapter: all 8 endpoints; estimate caching (verbatim body for build-tx match);
      fee-normalization layer (**resolve OQ-1 units first**); atomic-only routes (D15)
- [ ] `best_swap_quote` fan-out (agg primary; compare logic; "why alternatives lost" output)
- [ ] `explain_transaction` (CBOR decode → human-readable: tokens in/out, contracts, fees, expiry)
- [ ] `simulate_transaction` (Scalus via Evolution provider wiring)
- [ ] Signing M1 handoff (canonical) + `submit_signed_tx` (verify witness↔cbor↔sender; policy re-check;
      submit via `/finalize-and-submit-tx` or provider)
- [ ] `list_pending_orders` + `cancel_swap_orders`
- [ ] Policy engine v1: caps, allowlist, slippage floor, expiry, simulation gate, confirmation gate
- [ ] E2E test: mainnet **read-only + build-only** automated; full submit cycle once manually with a
      capped test wallet (documented procedure, small amounts)

**AC:** quote→build→explain→simulate→(manual sign)→submit works end-to-end for ADA→MIN and ADA→iUSD-class
pairs; every write denial path has a test; `POLICY_DENIED`/`QUOTE_STALE`/`SIMULATION_FAILED` typed errors
verified; audit chain complete for a full cycle.

## Phase 3 — Lending actions (M)

**Goal:** supply/withdraw (+borrow/repay if confirmed) on Liqwid + Surf.

- [ ] Liqwid `transactions.supply/withdraw` + `submitTransaction` mutation; position reads via
      `data.supply/borrow/loans`; market-flag handling (batching/private/delisting); qToken math tests
- [ ] Liqwid borrow/repay/claim discovery — run documented probe method (LOG C3); if present, add builders
      (**OQ-5**); probe `swap.dexes` coverage; decide on Liqwid-swap as quote source
- [ ] `surf` action builders (8 endpoints) from saved OpenAPI; V1/V2 validation (**OQ-6** — Discord ticket)
- [ ] `build_lending_tx` unified tool (adapter param); policy caps per protocol
- [ ] FluidTokens: request API access (email, **OQ-7**); implement adapter when key granted [S]
- [ ] Outreach: Liqwid Discord (X-App-Source registration, custom-fee question), Surf Discord ticket

**AC:** supply+withdraw E2E on Liqwid **preview** (automated build; manual sign+submit on preview); Surf
builder tests against live OpenAPI schemas + at least one manual mainnet verification with test wallet;
positions show supplied balances correctly after submit.

## Phase 4 — Indigo composition + adapter registry polish (S–M)

- [ ] Indigo side-by-side install docs (their indigo-mcp + ours); portfolio integration already from P1
- [ ] Optional: subprocess-wrapped indigo-mcp relay (vetted schemas, namespaced tool names, our policy on
      outputs) — only if user demand justifies (**OQ-8**)
- [ ] `dexhunter` adapter (after partner key, **OQ-4**): quote compare source + `create_dca_order` /
      `create_limit_order` + witness-merge flow via `/swap/sign`
- [ ] Adapter conformance suite hardening (contract tests run per adapter, preprod where available)
- [ ] Dano direct SDK evaluation (only if aggregator coverage proves insufficient; **OQ-9**)

**AC:** DCA order build→sign→submit verified on DexHunter mainnet with test amounts; quote comparison
shows ≥3 sources; Indigo CDP read positions merge into `portfolio_summary` (already P1) and docs tell users
how to add indigo-mcp for CDP writes.

## Phase 5 — Triggers & daemon (L)

**Goal:** "when ADA hits $0.5, sell 25% on the best DEX and lend the rest on Liqwid" — safely.

- [ ] `--daemon` entrypoint; SQLite job store; intent DSL (sequential/compound intents built at fire time)
- [ ] Price conditions (2-source agreement, freshness, wick guard) + time conditions
- [ ] Event conditions via cardano.delivery (ephemeral inbox-poll mode; HMAC verify; dedupe; on-chain
      re-validation before acting; 5/hr budget metering)
- [ ] Notifier (webhook/Telegram/email per user config) + `approve_pending_action` queue + MCP notifications
      when client connected
- [ ] Pre-authorized mode (M3 OWS signing; caps+expiry+allowlist; policy-snapshot revalidation; re-auth
      expiry) — **gated behind security review + manual red-team**
- [ ] `create_trigger` / `list_triggers` / `cancel_trigger` / `trigger_history` tools
- [ ] MCP Tasks extension evaluation (spec 2026-07-28) for in-session async UX

**AC:** price-trigger fires in controlled test (threshold near market price, capped amounts, M1 approval
flow) → both txs built, explained, queued, approved, signed manually, submitted, hashes notified, audit
complete; spoofed webhook test rejected; wick test skipped-with-audit; policy-change-mid-flight test pauses job.

## Phase 6 — Hardening & launch (M)

- [ ] Security review pass (docs/04 §8 checklist) + red-team on write path
- [ ] Docs site (or docs/ polish): quickstart per client (Claude Desktop, Cursor, Claude Code, generic),
      security model explainer, adapter guide for contributors
- [ ] npm publish (provenance, signed tag), Smithery + official MCP registry listings, cardano.org app
      submission (they list agent tools), AlphaGrowth-style llms.txt for our own server
- [ ] Demo video/script: portfolio → swap → lend → trigger
- [ ] Metrics/feedback loop: anonymous error taxonomy (opt-in), GitHub discussions
- [ ] Backlog grooming: LP actions (Sundae/Minswap SDKs), Strike perps, hosted remote mode, more chains?

**AC:** public npm install → works in <5 min following README; ≥1 external user completes a mainnet swap
through it; registry listings live; security checklist signed off.

## Week-1 checklist (Phase 0+1 start, concrete)

1. Answer OQ-15 (git identity/remote) + OQ-14 (license) — OQ-16 (name) ✅ resolved: **Cardano DeFi MCP**
2. `npm init` + tooling + CI skeleton (Phase 0 tasks)
3. Send outreach emails/tickets that have lead time: FluidTokens access (OQ-7), DexHunter partner
   (OQ-4), Surf V1/V2 question (OQ-6), Liqwid transactions/swap probe help (OQ-5), Minswap fee-units
   question (OQ-1) — all drafted in docs/07
4. Build `minswap-metrics` + `prices` adapters (fastest wins, no keys needed)
5. Record first API fixtures (Minswap metrics, Liqwid markets, Surf pool infos, Indigo /api/v3/loans)

## Dependencies between phases

```
P0 ──► P1 (reads) ──► P2 (swaps) ──► P4 (dexhunter/indigo polish)
              │              │
              └────► P3 (lending) ──► P5 (triggers, needs P2+P3 actions) ──► P6 (launch)
```
P5 requires both swap and lending action paths (compound intents). External key approvals (DexHunter,
FluidTokens) gate only their adapters, not the phase.

## Risk register (top 5)

| Risk | Likelihood | Impact | Mitigation |
|------|-----------|--------|------------|
| Minswap agg fee semantics/preprod unclear (OQ-1/2) | Med | High (prod swap layer) | verify early via Discord/docs; build-only mode until confirmed; DexHunter fallback |
| Surf V1 API stale vs V2 pools (OQ-6) | Med | Med | Discord ticket week 1; Liqwid covers lending meanwhile |
| Ecosystem drift (SDK/API changes) | High | Med | adapter contract tests + nightly live smoke; version pins; research-log re-verification ritual |
| Trigger daemon abused/misconfigured | Low-Med | Critical | pre-authorized mode gated behind red-team; caps+expiry default; audit + notify on every fire |
| Small TVL → low user demand | High | Med | ship fast, target bot-builder persona first; aggregator coverage keeps cost-per-protocol low |