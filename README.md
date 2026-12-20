# Cardano DeFi MCP

[![CI](https://github.com/AliDem1/cardano-defi-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/AliDem1/cardano-defi-mcp/actions/workflows/ci.yml)
[![License: Apache-2.0](https://img.shields.io/badge/License-Apache_2.0-blue.svg)](LICENSE)
[![Tests](https://img.shields.io/badge/tests-234%2F234-brightgreen)](CHANGELOG.md)

**A universal, policy-gated MCP server for Cardano DeFi** — gives AI agents (Claude, Cursor, any MCP client) safe access to Cardano's top DEXs, aggregators, lending platforms and Indigo: portfolio reads, best-route quotes, unsigned transaction building, and price/event triggers.

> **Project name:** Cardano DeFi MCP · **Folder / npm slug:** `cardano-defi-mcp` (lowercase kebab-case — the npm & git convention).
> **Repository:** https://github.com/AliDem1/cardano-defi-mcp (public · Apache-2.0) · CI: GitHub Actions runs the full `verify` gate + nightly live smoke.
>
> Status: **v0.1.1 — implemented & audited (12 rounds).** 234/234 tests passing (225 fixture/integration + 9 live adapters), 122-check full-feature E2E green, MCP stdio smoke green (26 tools); repo-integrity, pack-test and fresh-clone gates included. Full evidence: [research/LOG.md](research/LOG.md).

## What it does

```
"Show my Cardano DeFi portfolio"
"Best price for 500 ADA → MIN right now? Build the swap."
"Supply 1000 ADA to Liqwid and 500 to Surf — show me both transactions to sign"
"Alert me when ADA hits $0.50, then sell 25% on the best DEX and lend the rest on Liqwid"
```

- **Reads**: balances, positions, prices, APYs, TVL, pool stats — across protocols, normalized, with provenance
- **Actions**: cross-DEX best-route swaps (19 protocols via the Minswap Aggregator), lending (Liqwid, Surf), Indigo reads — all as **unsigned CBOR** you sign in your own wallet
- **Triggers**: price & event conditions via a companion daemon + free webhooks (engine implemented; E2E firing verification is Phase 5)
- **Guards**: policy engine on every write (allowlists, caps, slippage floor, expiry, simulation gate) + append-only hash-chained audit log

## Safety model (the point of this server)

1. **The agent proposes, you sign.** Every write returns unsigned CBOR + a human-readable explanation; nothing is submitted without your witness. No seed phrases in config/env, ever (default mode).
2. **Read-only by default.** Writes require explicit config (`mode: "gated-writes"`) and pass the policy engine **at build AND at submit time**.
3. **Fail closed.** Unknown errors, stale prices, missing caps, ambiguous states → typed errors, never guesses.
4. **Provenance on every number** (`source`/`convention`/`asOf`; derived values labeled). Full threat model: [docs/04-security.md](docs/04-security.md).

## What ships in v0.1.0 (26 tools)

| Group | Tools |
|-------|-------|
| Reads (14) | `protocol_health` `list_supported_protocols` `token_search` `token_price` `ada_price` `pool_stats` `lending_rates` `best_swap_quote` `wallet_balances` `protocol_positions` `portfolio_summary` `market_overview` `explain_transaction` `simulate_transaction` |
| Writes (5, policy-gated) | `build_swap_tx` `build_lending_tx` `submit_signed_tx` `list_pending_orders` `cancel_swap_orders` |
| Triggers (5) | `create_trigger` `list_triggers` `cancel_trigger` `trigger_history` `list_pending_actions` |
| Policy (2) | `get_policy` `propose_policy_change` (human-applied, never self-service) |

**Adapters**: Minswap Aggregator (19 protocols) · Minswap Metrics · Liqwid (markets/rates + supply/withdraw/borrow CBOR builders + submit + built-in swap aggregator) · Surf (reads + 8 CBOR builders) · Indigo (reads + CDP-debt rates) · Chain/Koios (balances, UTxOs, address validation) · DefiLlama · Prices (CoinGecko + Minswap, multi-source agreement) · DexHunter & FluidTokens (present, **inert until keys** — OQ-4/OQ-7).

## Quickstart

**Requires Node 22+.** This repo *is* the distribution — clone, install, build:

```bash
git clone https://github.com/AliDem1/cardano-defi-mcp.git
cd cardano-defi-mcp
npm ci               # reproducible install from the lockfile
npm run build        # or the full gate: npm run verify
```

Optional config (zero-config boots **read-only on mainnet**):

```bash
mkdir -p ~/.cardano-defi-mcp
cat > ~/.cardano-defi-mcp/config.json <<'JSON'
{
  "network": "mainnet",
  "mode": "read-only",
  "policy": { "writeRules": { "maxAmountPerTx": { "lovelace": "10" } } }
}
JSON
```

Add to your MCP client (Claude Desktop / Cursor / Claude Code) — replace `/ABSOLUTE/PATH/TO/cardano-defi-mcp` with the folder you just cloned:

```json
{
  "mcpServers": {
    "cardano-defi": {
      "command": "node",
      "args": ["/ABSOLUTE/PATH/TO/cardano-defi-mcp/dist/index.js"]
    }
  }
}
```

Then ask: *"What's the ADA supply APY on Liqwid vs Surf?"* → *"Best route for 10 ADA → MIN? Build it."* → review the explanation → sign in your wallet → *"Submit it."*
Trigger daemon: `node dist/index.js --daemon` (or `npm run daemon`).

## Testing & verification

| Command | What it proves |
|---------|----------------|
| `npm run verify` | typecheck + build + tests + MCP stdio smoke — **the gate** |
| `npm test` | 225 unit/contract/integration tests (fixtures, trigger engine, portfolio, official MCP client SDK) |
| `RUN_LIVE_TESTS=1 npm test` | + 9 polite live adapter smoke tests (read-only, one call each) — **234 total** |
| `npm run smoke` | MCP stdio E2E: handshake, 26 tools, annotations, config reflection, error shapes |
| `npm run e2e` | **Full-feature audit (122 checks, deterministic):** every tool through real MCP stdio + daemon ticks (single + resident, double-start refusal, corrupt-lock reclaim) + **production workload: server + resident daemon on one dir** + multi-process freshness + policy/network guards + audit-chain verification |
| `npm run pack-test` | **Publishable-artifact proof:** `npm pack` → isolated install with fresh deps → installed server boots + handshakes (26 tools) |
| `npm run fixtures:record` | re-record fixtures from live APIs (drift check) |

Every integration follows the **V0–V8 verification gates** (one project at a time, evidence logged): [docs/09-integration-roster.md](docs/09-integration-roster.md) · [research/LOG.md](research/LOG.md).

## Known limitations (honest list)

- `simulate_transaction` is **structural** (decode + sanity checks), not ledger-level — Scalus/Evolution emulation is the Phase-2 upgrade (decision D16).
- **Surf rate units assumed percent** (their spec is silent) — labeled in every rate's provenance; confirmation requested (OQ-6).
- **Minswap aggregator fee-field units unverified** (OQ-1) — quote ranking uses `amountOut` only; fees surfaced raw with a warning.
- DexHunter / FluidTokens adapters inert until partner key / API access (OQ-4/OQ-7).
- Trigger firing E2E and funded-wallet submit E2E pending (Phase 5 / test-wallet decision).
- **Shared state is last-writer-wins across processes** (server + daemon write `triggers.json`, budget and build files): writes are atomic (temp+rename — 0 corruption under a 4-writer / 177k-parse hammer), but concurrent *mutators* can drop each other's updates; true file locking is a Phase-5 item. Daemon double-start is refused via a single-instance lock, which removes the worst overlap.

## Document map

| Doc | Contents |
|-----|----------|
| [docs/00-vision-and-scope.md](docs/00-vision-and-scope.md) | Problem, personas, goals/non-goals, principles, success metrics |
| [docs/01-ecosystem-research.md](docs/01-ecosystem-research.md) | Market snapshot, protocol inventory, aggregator & MCP landscape, SDK stack, signing patterns |
| [docs/02-integration-specs.md](docs/02-integration-specs.md) | Per-protocol technical specs: endpoints, auth, flows, quirks, effort, risks |
| [docs/03-architecture.md](docs/03-architecture.md) | Server design, tool catalog, adapter interface, signing modes, triggers, decisions log |
| [docs/04-security.md](docs/04-security.md) | Threat model, guardrails, key-management matrix, disclosure |
| [docs/05-roadmap.md](docs/05-roadmap.md) | Phases 0–6 with acceptance criteria and effort estimates |
| [docs/06-testing-strategy.md](docs/06-testing-strategy.md) | 8-layer test pyramid, network matrix, CI gates |
| [docs/07-open-questions.md](docs/07-open-questions.md) | Unknowns with owner/channel (OQ-5 resolved; OQ-6 extended with units) |
| [docs/08-links-index.md](docs/08-links-index.md) | Every URL, its status, and what it's for |
| [docs/09-integration-roster.md](docs/09-integration-roster.md) | **Project roster + V0–V8 verification gates** + build-phase status update |
| [research/LOG.md](research/LOG.md) | Dated verification log — every live test, command and result (§A–§M) |
| [research/api-specs/](research/api-specs/) | Saved OpenAPI specs & schema dumps |
| [research/raw/](research/raw/) | Raw source artifacts (Indigo MCP source files, docs HTML) |

## Repository layout

```
cardano-defi-mcp/
├── src/
│   ├── index.ts / daemon.ts     # stdio MCP entry / trigger daemon entry
│   ├── app.ts                    # dependency wiring
│   ├── server/                   # McpServer factory + 26 tool registrations
│   ├── adapters/                 # one module per protocol + registry + shared HTTP
│   ├── policy/                   # policy engine + defaults (fail-closed)
│   ├── signing/                  # BuildStore + submit-time verification (handoff model)
│   ├── triggers/                 # job store, engine, notifier
│   ├── orchestration/            # quote comparison, explain, portfolio, structural simulate
│   ├── audit/                    # hash-chained JSONL audit log
│   └── util/                     # errors, amounts, config, cbor parser, http
├── test/                         # unit + contract (fixture-driven) + live-gated + helpers/setup
├── scripts/                      # smoke (MCP stdio E2E), fixture recorder
├── docs/ · research/             # planning suite + verification evidence
└── .github/workflows/ci.yml      # verify gate + nightly live smoke
```

## License

**Apache-2.0** — see [LICENSE](LICENSE) (package.json declares it; OQ-14 closed by default — object anytime).