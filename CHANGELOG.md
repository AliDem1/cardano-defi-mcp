# Changelog

All notable changes to this project are documented here.
Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versioning follows [SemVer](https://semver.org/).

## [Unreleased]

### Fixed (round 15 — per-project verification)

- **Surf positions were invisible**: `getAllPositions` returned `[]` for the live grouped
  shape (`{positions: [{poolId, positions: [...]}]}`). Flattened correctly — real holders'
  positions now surface in `protocol_positions` / `portfolio_summary` (verified live: 6
  positions for a real borrower).

### Verified (round 14 — preview/preprod, policy caps, Surf builders, lend_supply fire)

No code changes. Live-verified: Surf's 10 builders with spec-correct requests (CBOR or correct
business errors), preprod network mapping (Koios preprod + Liqwid preview, aggregator correctly
mainnet-only), every policy cap (per-tx, daily, slippage floor, maxConcurrent), read-only and
adapter-deny gates, stale-build rejection (STALE_TX), and a daemon lend_supply fire building a
real pending action. Full evidence: [research/LOG.md](research/LOG.md) §AB.

### Fixed (round 13 — live feature verification against every protocol)

- **Real wallets were rejected**: `bech32.decode/encode`'s 90-char default rejected all
  103-char base addresses — address validation, UTxO builds, and `explain_transaction`
  (hex fallback) all broke for real users. Cardano-safe 120-char ceiling everywhere.
- **`wallet_balances` / `portfolio_summary` always returned empty**: `ChainAdapter.balances()`
  read Koios field names that don't exist (`asset`, `total_balance`); now reads the real
  `policy_id`/`asset_name` and `balance` shapes.
- **Liqwid supply/withdraw/borrow builders always failed**: they received `txHash#index`
  strings where hex-encoded UTxO CBOR is required. New CBOR encoder + `utxoCborHex()`;
  verified live — supply builds a real unsigned CBOR.
- **CBOR decoder integer overflow**: uint32/uint64 values ≥ 2³¹ decoded as negative;
  float branches were dead code. Reworked head parsing (separate `ai`/`arg`, BigInt path).
- **`simulate_transaction` false-failed on real protocol CBOR**: Conway map-form outputs
  (`{0: address, 1: value, …}`) weren't parsed — now handled (fixture: real Liqwid supply).
- **`list_pending_orders`** returned the raw nested upstream object instead of the orders array.

### Fixed

- **Runtime version drift**: `SERVER_VERSION` was still hardcoded `0.1.0` after the 0.1.1
  release, so `--version`/`--help` and the MCP handshake reported the old version. Now `0.1.1`
  everywhere (e2e assertion updated to match).

## [0.1.1] — 2026-12-20

Hardening release from audit rounds 8–12: two concurrency races closed (one caught by CI),
lock and error paths hardened, dev dependencies refreshed to clear every `npm audit`
advisory. Suite: 225 fixture/integration + 9 live = **234**; E2E harness **122 checks**.
Full evidence: [research/LOG.md](research/LOG.md) §V–§Z.

### Fixed

- **Audit-chain concurrency race** (round 8, adversarial two-daemon stress): two processes could
  read the same chain tip and fork `audit.jsonl`. `AuditLogger.log()` now serializes
  read-prev→append behind an atomic `mkdir(2)` lock (10s stale reclaim, 5s degrade deadline),
  and the daemon refuses a second instance on the same config dir (`daemon.lock`, live-pid
  check, stale takeover, released on exit).
- **Daemon-lock EISDIR hardening** (round 9): a corrupted `daemon.lock` (directory-shaped or
  garbage) is reclaimed on startup instead of crashing with an uncaught `ERR_FS_EISDIR`.
- **Shared-store change detection: mtime-only → inode+mtime fingerprint** (round 12, caught by
  a real CI failure): writes landing in the same clock tick were invisible to other instances'
  reloads. All three stores (triggers, builds, policy budget) fingerprint `ino:mtimeMs` — the
  inode changes on every temp+rename persist, so cross-instance visibility is deterministic
  on POSIX (mtime half covers non-POSIX).
- **Notifier: non-2xx webhook responses are audited as `notify_failed`** (round 12) instead of
  passing silently; connection release added.
- **Config JSON syntax errors surface as typed `CONFIG_MISSING`** (round 11) instead of a raw
  `SyntaxError` stack — same friendly, path-naming error as schema violations.

### Changed

- Dependencies: vitest 3.2.7→**5.1.2**, @types/node 22→**26.6.12**, typescript 5.9.3→**7.1.2**
  (all verified: typecheck, build, full suite; `npm audit` **0 vulnerabilities** — previously
  2 critical + 1 moderate via the vitest dev chain).
- CI: `actions/checkout` + `actions/setup-node` v4→**v7**, explicit
  `permissions: contents: read` (least privilege) on both jobs.
- Shared-state last-writer-wins limitation documented in README → Known limitations, with the
  atomicity claim proven empirically (4-writer hammer: 177,298 parses, 0 corruption).

### Added

- **E2E phase P8 — production workload** (round 10): MCP server + resident daemon live on one
  config dir — server healthy, `create_trigger` through the gated write path while the daemon
  ticks, shared-state reload visible both ways, cross-process audit chain intact.
- Adversarial + soak verification: SIGKILL stale-lock takeover, concurrent `--once` runs,
  file-shaped audit-lock degradation and self-heal, 60s soak (daemon + 15 MCP server
  lifecycles → chain intact at 67 lines, zero leaks).
- Hygiene sweeps: tracked-file secret scan clean · 46 internal doc links, 0 broken ·
  fresh-eyes reviews of trigger engine, http layer, config loader, signing handoff, app
  wiring and the price service.

### Tests

- +3 unit (serialized appends under the lock, 200-iteration same-ms visibility, webhook 500)
- +6 E2E (double-start refusal, corrupt-lock reclaim, P8 phase ×5) — harness 116 → **122**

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

[Unreleased]: https://github.com/AliDem1/cardano-defi-mcp/compare/v0.1.1...HEAD
[0.1.1]: https://github.com/AliDem1/cardano-defi-mcp/releases/tag/v0.1.1
[0.1.0]: https://github.com/AliDem1/cardano-defi-mcp/releases/tag/v0.1.0