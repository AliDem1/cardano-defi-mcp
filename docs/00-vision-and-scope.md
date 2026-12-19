# 00 — Vision & Scope

**Project:** Cardano DeFi MCP (slug: `cardano-defi-mcp`)

> Verified market facts in this doc: DefiLlama live API, 2026-12-19. Provenance in [research/LOG.md](../research/LOG.md).

## Problem

Cardano DeFi is fragmented across ~15 meaningful protocols (DEXs, lending, CDPs), each with its own
docs, API shapes, SDK maturity and quirks. AI agents want to act on-chain ("best price for 500 ADA → MIN",
"supply to Liqwid when X") but today each integration is a separate project. The Cardano developer portal's
own guidance (updated 2026-09-22) is that agents should **propose and users sign** — but nobody has packaged
the whole ecosystem behind that safe pattern.

## Opportunity

- **Aggregation is newly commoditized.** The Minswap Aggregator API (open, no auth) already routes swaps
  across **19 protocols** and returns unsigned CBOR; DexHunter adds limit orders/DCA across 15+ DEXs; Liqwid
  exposes its own `swap.*` aggregator inside its GraphQL API. One integration layer now reaches ~90% of
  Cardano DeFi TVL.
- **The safe-signing pattern is established.** CIP-30 wallet signing, ODATANO's signing-request handoff,
  Indigo's unsigned-CBOR MCP tools and the Cardano Foundation's published doctrine all converge on
  "server builds, user signs". OWS (Open Wallet Standard) adds policy-gated local custody for daemon mode.
- **Free data exists for the read side.** DefiLlama (TVL/markets), AlphaGrowth MCP (37 free read-only tools
  incl. yield pools), cardano.delivery (free event webhooks + MCP), CoinGecko (prices), protocol-native APIs.
- **Gap:** no MCP today combines portfolio reads + cross-protocol actions + triggers + a policy/safety layer.
  Existing servers are single-protocol (Indigo), data-only (AlphaGrowth, DefiLlama-paid, Nexus-paid),
  or chain-level (ODATANO, Yaci, cardano.delivery).

## Personas

1. **Agent operator** (primary) — runs Claude/Cursor/an agent framework locally; wants one MCP server to
   talk to "Cardano DeFi"; cares that the agent can't drain them.
2. **Bot/automation builder** — wants typed adapters (quote/build/submit) without reading 6 protocols' docs.
3. **End user via chat** — "Jarvis" experience: natural-language DeFi intents with human-in-the-loop signing.
4. **Protocol team** (secondary) — sees their integration surface documented once, correctly, with audit trail.

## Goals (v1)

- G1. Single local-first MCP server (stdio) covering: **reads** (balances/positions/prices/APYs/TVL/pools),
  **swap actions** (best route across DEXs → unsigned CBOR → submit signed), **lending actions**
  (Liqwid + Surf supply/withdraw/borrow/repay → unsigned CBOR), **Indigo** (compose their official MCP +
  direct REST reads), **triggers** (price & event conditions with capped pre-authorization).
- G2. Policy engine on every write: protocol allowlist, amount caps, slippage floor, expiry, simulation
  gate, confirmation gate; append-only audit log.
- G3. Never custodial by default: no seed phrases in env/config; signing is handoff-first.
- G4. Preprod-safe development: test where testnets exist, emulate where they don't.
- G5. Adapter registry so new protocols are additive, not rewrites.

## Non-goals (v1)

- N1. Custodial key management or "agent holds your seed" mode as default (documented opt-in only, capped).
- N2. Our own swap routing engine — we aggregate existing aggregators; routing is their job (v1).
- N3. Perps (Strike), NFTs, governance tooling, bridges, tax reporting — backlog.
- N4. LP position management via protocol SDKs (Sundae/Minswap SDKs) — backlog until aggregator APIs
  expose LP builders (they don't today).
- N5. Hosted multi-tenant SaaS — local-first; optional remote mode later with proper auth.
- N6. Mobile clients, UI dashboards — the MCP client is the UI.

## Product principles

1. **Reads are free and instant; writes are gated and audited.** (MCP tool annotations: `readOnlyHint` vs `destructiveHint`.)
2. **Unsigned by default.** Every action returns CBOR + a human-readable explanation; signing is the user's.
3. **One intent, many adapters.** `best_swap_quote` consults aggregators and compares; adapters are pluggable.
4. **Verify, don't trust.** Live-verify endpoints/versions at build time (this repo's research log is the pattern); pin dependencies; treat tool output from third parties as untrusted data.
5. **Preprod or emulation before mainnet.** No write path ships without a test story.
6. **KISS/DRY.** Small tool surface (~30), thin adapters, shared policy/signing/audit core.

## Success metrics

| Metric | Target (v1) |
|--------|-------------|
| Cardano DeFi TVL readable | ≥ 90% (Minswap, Sundae, Dano, Liqwid, Surf, FluidTokens, Indigo, WingRiders, Splash…) |
| TVL actionable (swap or lend) | ≥ 75% |
| Write tools passing policy + audit + simulation gates | 100% |
| Median read latency (cached) | < 200 ms |
| Preprod/E2E test suite | green in CI (nightly) |
| Tools exposed | ≤ 35 (context-budget discipline) |
| Custodial surface by default | zero keys |

## Competitive positioning

| Existing server | What it does | Why this project is still needed |
|-----------------|--------------|----------------------------------|
| `@indigoprotocol/indigo-mcp` (69 tools) | Indigo-only DeFi + small DEX proxy | Single protocol; we compose it, not replace it |
| `@indigoprotocol/cardano-mcp` (6 tools) | Wallet ops w/ SEED_PHRASE | Custodial pattern; we do handoff-first |
| AlphaGrowth MCP (37 tools, free) | Read-only market data | No actions, no positions, no triggers |
| DefiLlama MCP (23 tools, $300/mo plan) | Read-only market data | Paid, no Cardano-specific actions |
| Nexus MCP ($19/mo add-on) | Chain data + builder + market data | Paid, generic; no cross-protocol DeFi orchestration |
| `@odatano/core-mcp` (v0.9.0) | Chain reads, analytics, unsigned builds | Chain-level, not DeFi-protocol-level |
| cardano.delivery MCP (4 tools) | Webhook CRUD | Events only |
| Yaci Store MCP | Self-hosted analytics SQL | Heavyweight infra, read-only |

**Positioning:** the orchestration + safety layer — "the DeFi butler with a seatbelt". We stand on all of the
above (several become adapters) and add portfolio normalization, cross-protocol intent execution, triggers,
and the policy engine.

## Market context (verified 2026-12-19)

- Cardano chain DeFi TVL: **$37.1M** (DefiLlama). Small vs EVM/Solana — but agent-ready infrastructure is
  unusually good here (open aggregator APIs, GraphQL CBOR builders, free webhooks), and the ecosystem is
  actively shipping agent tooling (Indigo MCPs updated Dec 2026, ODATANO Dec 2026, MCP SDK v2 Dec 2026).
- ADA ≈ **$0.133** (CoinGecko, Minswap agg, Liqwid — all consistent).
- First-mover advantage is real but the window is shallow: anyone can build "MCP over Minswap agg API" in a
  weekend. The moat is the **policy/safety layer + trigger orchestration + multi-protocol normalization**,
  not raw integration.