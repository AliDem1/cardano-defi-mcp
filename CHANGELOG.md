# Changelog

All notable changes to this project are documented here.
Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versioning follows [SemVer](https://semver.org/).

## [Unreleased]

### Fixed

- **Audit-chain concurrency race** (found by adversarial two-daemon stress on one config dir):
  two processes could read the same chain tip and fork `audit.jsonl`. Two guards, both verified
  red→green: `AuditLogger.log()` now serializes read-prev→append behind an atomic `mkdir(2)`
  lock (`audit.jsonl.lock`, 10s stale reclaim, 5s degrade deadline), and the trigger daemon
  refuses to start a second instance on the same config dir (`daemon.lock` with live-pid check,
  stale-lock takeover, released on exit).

### Changed

- Dependencies: vitest 3.2.7→**5.1.2**, @types/node 22→**26.6.12**, typescript 5.9.3→**7.0.2**
  (typecheck, build and full suite green on all three; `npm audit` now reports **0 vulnerabilities**,
  previously 2 critical + 1 moderate via the vitest dev chain).
- CI: `actions/checkout` v4→**v7**, `actions/setup-node` v4→**v7**, explicit
  `permissions: contents: read` (least privilege) on both jobs.

### Tests

- +1 unit: 100 serialized appends keep the chain verifiable and release the lock dir.
- +1 E2E (P7): a second daemon on a live config dir is refused while the resident holds the lock.
- Suite now 222 fixture/integration + 9 live = **231**; E2E harness **116 checks**.

### Fixed (round 9)

- **Daemon-lock EISDIR hardening**: a corrupted `daemon.lock` (directory-shaped or garbage
  content) is now reclaimed on startup instead of crashing with an uncaught `ERR_FS_EISDIR`;
  regression-covered in e2e P7 (117 checks). Adversarial suite also verified: SIGKILL stale-lock
  takeover, concurrent `--once` runs, file-shaped audit lock degrading at the 5s deadline and
  self-healing after the stale threshold.
- **Shared-state concurrency claim verified empirically**: 4 writers + reader hammer on
  `triggers.json` → 177,298 parses, **0 corruption** (atomic temp+rename holds); the documented
  last-writer-wins limitation is now listed in README → Known limitations.

### Added (round 10)

- **E2E phase P8 — production workload**: MCP server + resident daemon live on one config dir
  (official-client-SDK-proven scenario made permanent): server healthy, `create_trigger` through
  the policy-gated write path while the daemon ticks, shared-state reload visible both ways,
  daemon SIGTERM exit 0, cross-process audit chain intact. Harness now **122 checks**.

### Fixed (round 11)

- **Config JSON syntax errors now surface as typed `CONFIG_MISSING`** instead of a raw
  `SyntaxError` stack — the most common hand-written-config failure gets the same friendly,
  path-naming error as schema violations. Regression-tested.
- Dependencies: typescript 7.0.2 → **7.1.2** (typecheck, build, full suite green; `npm audit` 0).
- Repo hygiene sweeps: tracked-file secret scan clean · 46 internal doc links, 0 broken ·
  trigger engine + http layer + config loader fresh-eyes reviewed (no further findings).

### Fixed (round 12)

- **Notifier: non-2xx webhook responses are now audited as `notify_failed`** instead of passing
  silently (connection release added). Red→green: regression test with a real local HTTP server
  returning 500. Handoff/build-store, app wiring and the multi-source price service were
  fresh-eyes reviewed this round — clean.
- **60s soak under production-shaped load**: resident daemon + 15 sequential MCP server lifecycles
  (reads + `create_trigger` writes) on one dir → audit chain intact at 67 lines, 6 daemon ticks,
  both locks released, zero temp leaks.
- **Shared-store change detection: mtime-only → inode+mtime fingerprint** (found by a real CI
  failure): writes landing in the same clock tick were invisible to other instances' reloads.
  All three stores (triggers, builds, policy budget) now fingerprint `ino:mtimeMs` — the inode
  changes on every temp+rename persist, so cross-instance visibility is deterministic on POSIX.
  +1 regression test (200-iteration tight-loop visibility).

## [0.1.0] — 2026-12-20

First production release. A universal, policy-gated MCP server for Cardano DeFi: reads, best-route swaps, lending actions — all as **unsigned transactions** ("the agent proposes, you sign").

### Added

- **MCP server** (spec 2026-07-28, `@modelcontextprotocol/server` v2, stdio): **26 tools** —
  reads (portfolio, positions, prices, pools, lending rates, market overview, `explain_transaction`, `simulate_transaction`),
  policy-gated writes (`build_swap_tx`, `build_lending_tx`, `submit_signed_tx`, order listing/cancel),
  triggers (`create_trigger`, list/cancel/history, `list_pending_actions` approval queue), and policy introspection.
- **Adapters**: Minswap Aggregator (19 protocols, quote→build→submit lifecycle), Minswap Metrics,
  Liqwid GraphQL (markets/rates + supply/withdraw/borrow CBOR builders + submit + built-in swap aggregator),
  Surf/Flow Lending (reads + 8 CBOR builders), Indigo (reads + CDP-debt rates), Chain/Koios
  (balances/UTxOs/address validation), DefiLlama, multi-source PriceService (CoinGecko + Minswap,
  agreement + staleness guards). DexHunter & FluidTokens present but key-gated (pending partner API access).
- **Safety core**: read-only default mode; fail-closed policy engine (adapter allowlist, per-asset caps,
  slippage floor, price-impact max, tx expiry, pre-network structural simulation gate, positive-amount
  validation); unsigned-CBOR handoff signing (no key custody by default; OWS/CIP-30-bridge opt-ins documented);
  wrong-network guards; pre-network CBOR structural checks on witnesses/signatures; append-only hash-chained
  audit log (tamper-evident, regression-tested); secret redaction; rate-limit etiquette; multi-process-safe
  stores (mtime reload + atomic persists).
- **Trigger daemon**: resident `--daemon` mode (single + interval ticks), wick-guarded multi-source price
  conditions, honest error containment (jobs → `error` with typed messages), graceful SIGTERM shutdown,
  notifier webhooks (delivery-tested), expiry handling.
- **Verification suite**: **230 tests** (221 fixture/integration — incl. official MCP client-SDK integration
  and isolated trigger-engine/portfolio suites — plus 9 live-adapter smoke tests), **115-check full-feature
  E2E** (`npm run e2e`), `npm run verify` (repo-integrity gate + typecheck + build + tests + smoke),
  `npm run pack-test` (published-artifact proof), `npm run clone-test` (fresh-clone standalone proof),
  `npm run smoke` (MCP stdio E2E). 53 recorded live API fixtures.
- **Docs & governance**: planning/research suite `docs/00–09` (vision, ecosystem research, per-protocol
  integration specs, architecture, security threat model, roadmap, testing strategy, 19 tracked open
  questions, links index, integration roster with V0–V8 verification gates) + full verification log
  `research/LOG.md` §A–§T (every live test, command, and result, dated). SECURITY.md disclosure policy,
  CONTRIBUTING.md, CHANGELOG, issue/PR templates, dependabot.
- **Packaging**: Apache-2.0, npm bin `cardano-defi-mcp` (bin-shim proven), GitHub Actions CI (verify gate
  per push + nightly live smoke, advisory), repo topics, tags/releases.

### Known limitations (documented, not hidden)

- `simulate_transaction` is structural (decode + sanity), not ledger-level — Scalus/Evolution emulation is the Phase-2 upgrade.
- Funded-wallet submit happy-path E2E pending (everything up to the API boundary is verified with typed errors).
- Surf rate units assumed percent (upstream spec silent; labeled in every rate's provenance; confirmation requested).
- Minswap aggregator fee-field units unverified (OQ-1) — ranking uses amountOut only, fees surfaced raw.
- DexHunter/FluidTokens inert until keys; trigger fire-with-real-builds needs a funded sender.

[0.1.0]: https://github.com/AliDem1/cardano-defi-mcp/releases/tag/v0.1.0