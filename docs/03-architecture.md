# 03 — Architecture

> Design target: a **local-first MCP server** that orchestrates Cardano DeFi safely. Every design decision
> below is traced to verified ecosystem facts (see [01-ecosystem-research.md](01-ecosystem-research.md) and
> [research/LOG.md](../research/LOG.md)).

## 1. Technology choices

| Concern | Choice | Why (verified) |
|---------|--------|----------------|
| Language/runtime | **TypeScript, Node.js ≥ 20** | All first-party SDKs are TS (Evolution, Mesh, Blaze, Sundae, MCP SDK); MCP SDK runs Node/Bun/Deno |
| MCP implementation | **`@modelcontextprotocol/server` v2.6.0** (spec **2026-07-28**) + `@modelcontextprotocol/client` where we consume other MCPs | v2 is the stable line implementing current spec; v1 (`@modelcontextprotocol/sdk`) is legacy [REG 2026-12-17] |
| Schemas | **Zod v4** via Standard Schema (`registerTool` inputSchema) | MCP SDK v2 recommendation |
| Transport | **stdio** (default) · optional Streamable HTTP (auth-required) later | Local-first = keys/trust stay on user machine; spec supports both |
| Tx types/utilities | **`@evolution-sdk/evolution` 0.8.x** (IOG) as primary; Mesh `TxParser`/types as fallback | IOG-maintained, CIP-30 native, provider-agnostic |
| Simulation | **`scalus` 1.5.x** emulator (via Evolution/Mesh provider wiring) | Offline Plutus V1–V3 validation before any signing prompt |
| Storage | **JSONL audit + SQLite jobs/cache** (better-sqlite3) | KISS; SQLite ships with Node 22+ (`node:sqlite`) or better-sqlite3 |
| HTTP | `undici`/native fetch + shared retry/backoff/cache middleware | All adapters speak HTTP/GraphQL |
| Packaging | npm package, `npx cardano-defi-mcp` (stdio), Docker for daemon/remote | Matches Indigo MCP distribution precedent |
| License | Apache-2.0 (proposed; OQ-14) | Matches MCP SDK; patent grant |

## 2. System layers

```
┌────────────────────────────────────────────────────────────────────┐
│ MCP client (Claude / Cursor / agent framework)                     │
└──────────────┬─────────────────────────────────────────────────────┘
               │ stdio (JSON-RPC, spec 2026-07-28)
┌──────────────▼─────────────────────────────────────────────────────┐
│ ① TOOL LAYER — ~30 intent-level tools (read/write/trigger groups)  │
│    annotations: readOnlyHint / destructiveHint / idempotentHint    │
├────────────────────────────────────────────────────────────────────┤
│ ② POLICY ENGINE — every write passes: adapter allowlist, amount    │
│    caps, slippage floor, expiry, simulation gate, confirm gate     │
├────────────────────────────────────────────────────────────────────┤
│ ③ ORCHESTRATION — intents → adapter calls → normalization →        │
│    quote comparison (router-of-routers) → tx assembly/explain      │
├──────────────┬──────────────────────────────┬──────────────────────┤
│ ④ ADAPTERS   │ ⑤ SIGNING                     │ ⑥ TRIGGERS          │
│  minswap-agg │  handoff (default)            │  daemon + job store │
│  minswap-met │  cip30-bridge (opt-in)        │  conditions: price/ │
│  dexhunter   │  ows (opt-in, policy-gated)   │  event/time         │
│  liqwid      │  hotkey (opt-in, capped)      │  notifier           │
│  surf        │                                │  (cardano.delivery,│
│  fluidtokens │                                │   CoinGecko, Minswap│
│  indigo(read)│                                │   price APIs)       │
│  defillama / │                                │                     │
│  alphagrowth/│                                │                     │
│  prices/     │                                │                     │
│  delivery/   │                                │                     │
│  chain(provider)                               │                     │
├──────────────┴──────────────────────────────┴──────────────────────┤
│ ⑦ CROSS-CUTTING: audit JSONL (append-only) · cache (TTL) ·         │
│    rate-limit/backoff · typed errors · config · health              │
└────────────────────────────────────────────────────────────────────┘
```

## 3. Tool catalog (v1 proposal — ≤ 35 tools)

Annotations: **R** = readOnlyHint:true · **W** = destructiveHint:true · **T** = openWorldHint (network).

### Reads
| Tool | Description | Backing |
|------|-------------|---------|
| `protocol_health` | adapter status/versions/last-check | all adapters |
| `token_search` | find token ids by name/ticker | minswap-agg `/tokens`, dexhunter |
| `token_price` | spot price + 24h change (multi-source, staleness-tagged) | minswap metrics/agg, liqwid, coingecko |
| `ada_price` | ADA/USD (trigger-grade) | agg `/ada-price`, coingecko |
| `pool_stats` | pool/liquidity/fee-APR metrics | minswap metrics, liqwid markets, surf pool infos |
| `lending_rates` | supply/borrow APYs across lending protocols | liqwid markets, surf, fluidtokens, (+alphagrowth) |
| `best_swap_quote` | compare routes across aggregators → best + alternatives | minswap-agg `/estimate`, dexhunter `/swap/estimate`, (liqwid `swap.estimate`) |
| `wallet_balances` | ADA + native tokens for an address | chain provider |
| `protocol_positions` | user's positions (lending supplies/loans, Indigo CDPs, DEX LP where cheap) | surf reads, liqwid data.*, indigo `/api/v3/loans` |
| `portfolio_summary` | normalized multi-protocol portfolio + USD valuation | positions + prices + defillama |
| `market_overview` | chain TVL, protocol TVLs, volumes, trending | defillama, alphagrowth, minswap metrics |
| `explain_transaction` | decode CBOR → human-readable actions (tokens in/out, contracts, fees) | evolution/mesh parser |
| `simulate_transaction` | offline ledger validation (Scalus) → pass/fail + reasons | scalus emulator |
| `list_supported_protocols` | adapter registry + capabilities + versions | registry |

### Writes (all policy-gated, all return unsigned CBOR unless noted)
| Tool | Description | Backing |
|------|-------------|---------|
| `build_swap_tx` | best-route swap → unsigned CBOR + explanation | minswap-agg `/build-tx` (or dexhunter `/swap/build`) |
| `build_lending_tx` | supply/withdraw/borrow/repay → unsigned CBOR | liqwid `transactions.*`, surf builders, fluidtokens pools |
| `submit_signed_tx` | submit user-signed CBOR (witness-merged) | protocol endpoint (agg finalize / liqwid submit) or chain provider |
| `cancel_swap_orders` | build cancel-order tx for pending DexHunter/agg orders | agg `/cancel-tx`, dexhunter `/swap/cancel` |
| `list_pending_orders` | open limit/DCA orders | agg `/pending-orders`, dexhunter orders |
| `create_dca_order` / `create_limit_order` | DCA/limit schedules (DexHunter-only feature) | dexhunter `/dca/create`, `/swap/limit/build` |

### Triggers
| Tool | Description | Backing |
|------|-------------|---------|
| `create_trigger` | price_above/below, event, or time condition → guarded job (returns trigger id + policy summary) | daemon job store |
| `list_triggers` / `cancel_trigger` / `trigger_history` | manage & audit triggers | job store |
| `approve_pending_action` | sign-off queue for daemon-built txs awaiting human approval | signing handoff |

### Policy (meta)
| Tool | Description |
|------|-------------|
| `get_policy` / `propose_policy_change` | inspect current rules; changes require out-of-band human confirmation (never self-service by the model) |

Context-budget discipline: descriptions ≤ 2 lines; heavy payloads via MCP **resources** (e.g.,
`position://liqwid/{address}`, `quote://latest/{hash}`) instead of bloating tool output.

## 4. Adapter interface

```ts
// src/adapters/types.ts (sketch)
export interface AdapterHealth { id: string; ok: boolean; version?: string; lastCheck: string; detail?: string }

export interface QuoteRequest {
  tokenIn: string;            // 'lovelace' | '<policyId><tokenName>'
  tokenOut: string;
  amount: bigint;             // base units
  slippageBps: number;
  maxHops?: boolean;          // default false (atomic only) in v1
}
export interface Quote {
  adapterId: string;
  amountOut: bigint; minAmountOut: bigint;
  fees: { lp: bigint; dex: bigint; aggregator?: bigint };   // units per adapter — normalized in orchestration
  priceImpactPct: number;
  routes: Route[];            // per-hop detail
  expiresAt?: string;
  raw: unknown;               // verbatim API response (audit)
}
export interface BuiltTx { cbor: string; explain: HumanExplanation; estimateRef?: string }

export interface DeFiAdapter {
  id: string;                                  // 'minswap-aggregator' | 'liqwid' | ...
  networkSupport: ('mainnet' | 'preprod' | 'preview')[];
  health(): Promise<AdapterHealth>;
  // capabilities (optional per adapter):
  quote?(r: QuoteRequest): Promise<Quote>;
  buildTx?(req: BuildRequest, sender: string): Promise<BuiltTx>;
  positions?(owner: string): Promise<Position[]>;
  rates?(): Promise<LendingRate[]>;
  submitSigned?(signedCbor: string): Promise<{ txHash: string }>;
  parseError?(err: unknown): TypedError;        // map API errors → our error model
}
```

Registry: adapters register with capabilities; `best_swap_quote` fans out to all quote-capable adapters
(parallel, with per-adapter timeout), normalizes fees/amounts, ranks by `amountOut − fees`, and records
**why** each alternative lost (audit + user trust). Adapter health is cached (TTL 5 min) and surfaced via
`protocol_health`.

Shared HTTP middleware: retry w/ exponential backoff on 429/5xx (Minswap agg: 100 req/s; Liqwid has
server-side response caching), ETag/TTL caching for reads, `X-App-Source`-style identification headers per
provider ToS, request logging (redacted) for audit.

### 4.1 Data provenance & derived metrics (APY, rates, yields)

Users will ask *"what's the APY for lending this token to this pool?"* — and not every protocol API
exposes every rate field. Live probes (2026-12-19, [research/LOG.md](../research/LOG.md) §K) show the big
protocols **do** expose rates natively (Liqwid `supplyAPY/borrowAPY`, Surf `supplyApy/borrowApr/historicalApy`,
Indigo `interest.rate`, Dano CLMM fee-APR via Minswap metrics) — but narrow gaps remain (Dano *lending*
APR, FluidTokens fields until keyed, Indigo v3 historical-rate route naming).

**Rule: every number we surface carries provenance.**

```ts
interface RateQuote {
  protocol: string;
  poolId?: string;
  asset: string;
  type: 'supply' | 'borrow' | 'lp-fee';
  value: number;                                            // decimal rate
  convention: 'apr' | 'apy-compounded' | 'fee-tier' | 'custom-p2p'; // semantics stated, never assumed
  source: 'protocol-api' | 'aggregator' | 'third-party-indexer' | 'derived-onchain';
  asOf: string;                                             // freshness timestamp
  formulaRef?: string;                                      // for derived: link to documented model
}
```

**Fallback ladder (strict order):**

1. **Protocol-native API** — authoritative; matches the protocol's own UI. Always preferred.
2. **Ask the team** — missing field → request via existing integration channels (Surf/Liqwid/Indigo welcome
   tickets; DexHunter partner support; Dano GitHub). Tracked as OQs; never blocks a release — lower rungs
   cover the gap meanwhile, clearly labeled.
3. **Third-party indexers** — AlphaGrowth MCP (free, hourly Cardano DEX/lending APYs incl. Minswap/Liqwid/
   Indigo), DefiLlama (yields now paid), DexHunter `/stats/*`, Nexus market-data add-on. Labeled
   `third-party-indexer`; cross-checked against protocol numbers where both exist.
4. **On-chain derivation (last resort)** — read ledger state via the chain adapter (Koios/Blockfrost/Ogmios)
   + datum decoding (`@odatano/defi` or protocol decoders), computed from the protocol's *published*
   interest model. Only for confirmed, demanded gaps. Must be labeled `derived-onchain`, formula-documented,
   golden-vector tested, and presented as an estimate. If the protocol later exposes a native number and the
   two disagree → that is a bug to fix, not a nuance to hide.

**Fail honestly:** when no rung can source a number (dead protocol, unverifiable model), return
`DATA_UNAVAILABLE{reason, pointers}`. Financial numbers fail closed — a wrong APY is worse than no APY.

**Why derivation is last resort, not "just index the chain":** hand-rolled per-protocol datum parsers are a
permanent maintenance tax — datum schemas change with every protocol upgrade (Minswap V1→V2→LBE, Liqwid
v1→v2, Sundae V2→V3→V4, Danogo CLMM v1). The pitch "if it breaks it's the SDK's fault" doesn't survive
contact with users: they blame *us* for wrong numbers. If derivation demand grows, the scalable path is a
self-hosted indexer (Yaci Store SQL analytics) or persuading the team to expose the field — not more parsers.

**Coverage audit is a Phase 1 build task:** the protocol × rate-field matrix lives in
[docs/02 §14](02-integration-specs.md); gaps become OQ feature requests or documented derivation stubs.

## 5. Signing architecture (the safety core)

Doctrine: **"the agent proposes and you sign"** (Cardano developer portal, 2026-09-22). CIP-30
`signTx` returns a witness set only; merge via `Transaction.addVKeyWitnessesHex`.

| Mode | Flow | Default? | Trust story |
|------|------|----------|-------------|
| **M1 handoff** | server returns `{cbor, explain, txIntent}` → client/user signs anywhere (host wallet, external signer, another machine) → returns signed CBOR → `submit_signed_tx` | ✅ default | zero key exposure; works with any CIP-30 wallet |
| **M2 cip30-bridge** | opt-in: local ephemeral page (random port, origin-locked, one-shot token) → user's browser wallet extension signs → witness posted back to localhost | opt-in | real wallet UX + hardware-wallet support via extension; browser required |
| **M3 OWS custody** | opt-in: `@open-wallet-standard/core` (v1.4.5, Cardano CIP-1852) local encrypted keystore; **pre-signing policy engine** gates every signature (allowlists, expiry); keys wiped after use | opt-in (daemon/pre-authorized mode) | policy-gated local custody; standard, MIT, multi-chain |
| **M4 hotkey** | dedicated low-balance wallet, mnemonic in OS keychain (never plain env); hard caps + allowlist enforced by policy engine | ⚠️ discouraged | simplest for bots; key-exposure risk — last resort only |

Rules:
- **No write tool ever sees a key in M1/M2.** In M3/M4 keys exist locally but every signature passes the
  policy engine first (chain/contract allowlist, amount cap, expiry, per-day budget).
- SEED_PHRASE-in-env (Indigo cardano-mcp pattern) is **rejected**; if a user insists on M4, we require a
  dedicated wallet + explicit config flag + caps, and the audit log records the mode on every tx.
- `submit_signed_tx` verifies: witness set corresponds to `cbor` + sender address; policy re-check at submit
  time (caps/expiry); then submits via the building adapter's endpoint when available (Minswap agg
  `/finalize-and-submit-tx`, Liqwid `submitTransaction`) else chain provider.

## 6. Policy engine

```ts
interface Policy {
  network: 'mainnet' | 'preprod' | 'preview';
  mode: 'read-only' | 'gated-writes' | 'pre-authorized';   // default: read-only
  adapters: { [id: string]: 'allow' | 'deny' };             // per-adapter override; 'deny' blocks WRITES via that adapter (v1 semantics)
  writeRules: {
    maxAmountPerTx?: { [asset: string]: string };            // e.g. { lovelace: '50000000' }
    maxAmountPerDay?: { [asset: string]: string };
    contractAllowlist?: string[];                             // policy ids / script addresses
    minSlippageBps?: number;                                  // floor
    maxPriceImpactPct?: number;
    txExpirySeconds?: number;                                 // default 900
    requireSimulation?: boolean;                              // default true
    requireConfirmation?: boolean;                            // default true unless pre-authorized
  };
  triggers: { maxConcurrent: number; maxAmountPerTrigger?: {...}; requireReauthOnFire?: boolean };
}
```

- Policy lives in `~/.cardano-defi-mcp/config.json` (or `--config`), **human-edited**, versioned; the model
  can only `propose_policy_change` (writes a pending proposal; a human applies it out-of-band).
- Every write tool call evaluates policy **before** building and **again before** submitting; denials are
  typed errors (`POLICY_DENIED{rule}`) and audited.
- `adapters: {deny}` gates **write** paths in v1 (`assertWrite`); read tools remain available —
  per-adapter read gating is backlog. `get_policy` exposes the map so agents can see it.
- `pre-authorized` mode (the "Jarvis" mode) requires: M3/M4 signing mode + per-trigger caps + expiry +
  contract allowlist + `requireReauthOnFire:false` explicitly set. Everything else defaults to human-in-loop.

## 7. Triggers & daemon

MCP is request/response — "when ADA hits $0.5…" needs a resident component. Design:

- **Same codebase, second entrypoint**: `cardano-defi-mcp --daemon` runs the trigger engine alongside (or
  instead of) the stdio server; when an MCP client is connected, results stream as MCP notifications /
  `approve_pending_action` queue items; otherwise notifier (webhook/Telegram/email — user-configured).
- **Job store** (SQLite): `{id, kind: price|event|time, condition, action (intent DSL), policySnapshot,
  status, createdBy, expiresAt, auditRef}`.
- **Condition evaluators**:
  - price: CoinGecko + Minswap `/ada-price` (+ Liqwid asset.price) — require 2-source agreement & freshness
    (< 120 s), guard against wicks (consecutive N samples or threshold+duration).
  - event: cardano.delivery — daemon uses **ephemeral webhook inbox-poll mode** (no public endpoint, no
    account; 5/hr per IP budget) or permanent webhooks → HMAC-verify → dedupe by `id`.
  - time: cron-like scheduler.
- **On fire**: re-evaluate policy snapshot → build the action tx(s) via adapters (e.g., Minswap agg
  estimate+build-tx; Liqwid transactions.supply) → queue for approval (default) or auto-sign within
  pre-authorized caps (M3/M4) → submit → notify with tx hash + audit ref.
- **Staleness guards**: Indigo Pyth-priced writes have a **280 s submission deadline** — daemon rebuilds
  (never replays) price-dependent txs; all built txs carry expiry.
- **MCP Tasks extension** (spec 2026-07-28): adopt when stable for in-session long-running ops
  (polling, durable handles) — candidate for `create_trigger` UX inside a client session.

## 8. Key flows (sequences)

### 8.1 Best-route swap (M1 handoff)
```
client → best_swap_quote(500 ADA → MIN)
server → fan-out: minswap-agg /estimate ∥ dexhunter /swap/estimate ∥ liqwid swap.estimate
       → normalize fees/amounts → rank → Quote[] (+ why others lost)
client → build_swap_tx(bestQuoteRef, sender, minAmountOut)
server → policy check → POST /build-tx{sender, min_amount_out, estimate:cached}
       → simulate (Scalus) → explain → {cbor, explain, quoteRef, expiry}
user → signs in wallet (CIP-30 / hardware)
client → submit_signed_tx(signedCbor)
server → verify witness↔cbor↔sender → policy re-check → POST /finalize-and-submit-tx → txHash → audit
```

### 8.2 Lending supply (Liqwid)
```
client → lending_rates('ADA') → liqwid markets (APYs, flags: batching/private/delisting)
client → build_lending_tx(adapter:'liqwid', marketId:'Ada', amount:'1000', address, utxos…)
server → policy → transactions.supply(input) → {cbor} → simulate → explain
user → signTx → submit via mutation submitTransaction{signature, transaction} → audit
```

### 8.3 "Sell 25% on Minswap & lend rest on Liqwid when ADA hits $0.5"
```
client → create_trigger(price_above(ADA,0.5), action: compound-intent[swap(25%→best DEX), supply(rest→liqwid)], caps, expiry)
daemon → price source agreement → policy re-check → build swap tx → build supply tx (needs post-swap balance:
         build sequentially at fire time, or supply from existing ADA + swap remainder)
       → queue approval (default) → user approves+signs both → submit both → notify(txHashes) + audit
```
Note: chained intents are **built at fire time** (balances/prices move); trigger stores the *intent DSL*,
not pre-built txs (except when user pre-authorizes capped amounts under M3).

### 8.4 Portfolio read
```
client → portfolio_summary(address)
server → wallet_balances (provider) ∥ protocol_positions (surf getAllPositions, liqwid data.supply/borrow/loans,
         indigo /api/v3/loans owner-filtered, dex LP via pool metrics where cheap)
       → price via token_price cache → USD valuation → normalized Portfolio (+ per-position source links)
```

## 9. Error model

Typed errors (JSON-structured in tool results, stable codes for agents to branch on):
`RATE_LIMITED{retryAfter}` · `NETWORK_DOW{adapter}` · `QUOTE_STALE{ageMs}` · `PRICE_SOURCE_DISAGREEMENT{values}`
· `POLICY_DENIED{rule, limit, actual}` · `SIMULATION_FAILED{reasons}` · `USER_DECLINED` · `STALE_TX{expiry}`
· `ADAPTER_UNAVAILABLE{adapter, health}` · `CONFIG_MISSING{key}` · `UNSUPPORTED_NETWORK` · `UPSTREAM_ERROR{status, body?}`.
Every error carries: what happened, which adapter/rule, suggested next action, audit ref.

## 10. Config & secrets

```
~/.cardano-defi-mcp/
├── config.json          # network, mode, policy, adapter toggles, notifier, cache TTLs
├── secrets.env          # 0600: BLOCKFROST_PROJECT_ID, DEXHUNTER_PARTNER_ID, FLUIDTOKENS_API_KEY, NEXUS_API_KEY, NOTIFY_WEBHOOK_URL
├── audit.jsonl          # append-only hash-chained JSONL (tool calls, policy decisions, builds, triggers)
├── builds.json          # BuildStore: unsigned CBOR records + expiry + policyCtx (max 100)
├── triggers.json        # TriggerStore: jobs, pending actions, history
├── policy-state.json    # daily-budget consumption counters (date-scoped)
└── proposals/           # policy-change proposals — human-applied, NEVER auto-applied
```
- Secrets only via `secrets.env` (0600) or environment; **never** in config.json, logs, or tool output;
  redaction middleware scrubs known secret shapes from logs/audit.
- No Cardano private keys in any config for M1/M2. M3 delegates custody to OWS (its own encrypted vault).

## 11. Repository layout

```
cardano-defi-mcp/
├── src/
│   ├── index.ts                 # stdio entry (McpServer + StdioServerTransport)
│   ├── daemon.ts                # --daemon entry (trigger engine + notifier)
│   ├── server/                  # tool registration, resources, prompts, annotations
│   ├── tools/                   # read.ts · write.ts · trigger.ts · policy.ts (one file per group)
│   ├── adapters/
│   │   ├── types.ts · registry.ts · http.ts (retry/backoff/cache/redaction)
│   │   ├── minswap-aggregator.ts · minswap-metrics.ts · dexhunter.ts
│   │   ├── liqwid.ts · surf.ts · fluidtokens.ts · indigo.ts
│   │   ├── defillama.ts · alphagrowth.ts · prices.ts · cardano-delivery.ts · chain.ts (provider)
│   ├── policy/                  # engine.ts · rules.ts · defaults.ts
│   ├── signing/                 # handoff.ts · cip30-bridge.ts · ows.ts · hotkey.ts · verify.ts
│   ├── triggers/                # engine.ts · jobs.ts · conditions/ (price|event|time) · notifier.ts
│   ├── orchestration/           # quote-compare.ts · intent-dsl.ts · portfolio.ts · explain.ts · simulate.ts
│   ├── audit/                   # logger.ts (JSONL, daily rotation)
│   └── util/                    # errors.ts · config.ts · amounts.ts · time.ts
├── test/
│   ├── unit/ · fixtures/ (recorded API responses)
│   ├── adapter-contract/        # same suite run against every adapter (preprod where possible)
│   ├── integration-preprod/ · security/ (policy denial + injection fixtures)
├── docs/ · research/            # this suite
└── .github/workflows/ci.yml
```

## 12. Decisions log

| # | Decision | Rationale | Alternatives rejected |
|---|----------|-----------|----------------------|
| D1 | Local-first stdio MCP | trust, key locality, zero-infra start; optional remote later | hosted-first (custody questions, cost) |
| D2 | MCP TS SDK **v2** (`@modelcontextprotocol/server` 2.6.0, spec 2026-07-28) | current stable line; v1 legacy | v1 sdk (legacy), Python sdk (ecosystem is TS) |
| D3 | Swaps via **Minswap Aggregator API** primary | open (no auth), 19 protocols, full lifecycle incl. cancel, unsigned CBOR [LIVE] | DexHunter primary (key + partnership gate), per-DEX SDKs (maintenance) |
| D4 | DexHunter secondary | limit orders + DCA + revenue share; unique features | skipping it (loses DCA/limits) |
| D5 | Lending: Liqwid + Surf primary, FluidTokens gated-second | both have CBOR-builder APIs; Liqwid has preview | building our own Plutus integrations |
| D6 | Indigo: **compose** official indigo-mcp + REST reads | 69 maintained tools; unsigned-CBOR pattern already correct | rebuilding their tools (duplication, drift) |
| D7 | Signing default = **M1 handoff**; M2/M3/M4 opt-in | portal doctrine; zero custodial surface by default | seed-in-env (Indigo cardano-mcp pattern) — rejected |
| D8 | OWS as opt-in daemon signing backend | policy-gated local custody, Cardano CIP-1852, MIT, agent-focused [REG] | custom keystore (reinventing), unguarded hotkey |
| D9 | Read data: DefiLlama + AlphaGrowth + protocol-native | all free; APY gap covered post-DefiLlama-yield-sunset | DefiLlama Pro ($300/mo), Nexus (paid) as defaults |
| D10 | Nexus optional paid adapter | only multi-network (preprod/preview) data + FIFO P&L; BYO key | requiring it (cost, single-vendor) |
| D11 | Triggers = companion daemon + SQLite jobs + cardano.delivery events | MCP is request/response; free agent webhooks exist | in-session polling only (dies with client) |
| D12 | Policy engine central to every write (build AND submit) | defense in depth vs prompt injection; auditable | per-tool ad-hoc checks |
| D13 | Simulation gate (Scalus) before signing prompts | eUTXO mistakes are irreversible; emulator is mature | submit-first-validate (unacceptable) |
| D14 | ≤ ~35 tools, resources for heavy payloads | MCP context budget; agent reliability | 100+ tool sprawl (Indigo-mcp style) as our primary surface |
| D15 | Atomic-only routes in v1 (`allow_non_atomic_multi_hops:false`) | callback_paths chaining adds orchestration complexity | supporting non-atomic hops day 1 |