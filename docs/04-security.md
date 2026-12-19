# 04 — Security

> Threat model and guardrails for a server that can *build* transactions moving real funds.
> Guiding doctrine (Cardano developer portal, 2026-09-22): **"The agent proposes and you sign."**
> Any server that can move funds without approval is a custodial service — we refuse that class by default.

## 1. Threat model

| # | Threat | Vector | Severity | Mitigation (ref §) |
|---|--------|--------|----------|--------------------|
| T1 | **Prompt injection → malicious action** | hostile text in token names, pool metadata, web pages, API responses steers the agent into a bad tx | Critical | writes are intent-DSL + policy-gated; `explain_transaction` mandatory pre-sign; caps/allowlists; simulation gate (§3) |
| T2 | **Key exposure** | seed/mnemonic in env/config/logs; MCP client exfiltration | Critical | M1 handoff default (no keys server-side); secrets.env 0600 + redaction; M3 keys live in OWS encrypted vault, wiped after use; never log key material (§4) |
| T3 | **Tool poisoning / rug update** | a dependency or "adapter" update changes behavior; malicious npm package | High | pinned deps + lockfile; `npm audit` + Dependabot in CI; adapter registry ships in-repo (no dynamic installs); provenance checks on publish (§5) |
| T4 | **MCP tool-description poisoning** | third-party MCP servers (e.g., wrapped Indigo MCP) describe tools maliciously; annotations untrusted per spec | High | we treat all third-party tool output/descriptions as **untrusted data**; wrap with our own schemas; policy engine independent of annotations (§3.4) |
| T5 | **Sandwich / slippage theft** | stale quote, high slippage tolerance, public mempool | High | slippage floor in policy; `min_amount_out` enforced by build APIs; quote expiry; tx expiry (900 s default); rebuild-not-replay for stale (§6) |
| T6 | **Stale-price exploitation** | Indigo Pyth 280 s deadline; trigger fires on wick | High | freshness checks (2-source agreement, <120 s); rebuild at fire time; wick guards (N samples/duration) (§7) |
| T7 | **Wrong-network disaster** | mainnet tx built while user thinks preprod (or vice versa) | High | `network` pinned in config; addresses validated per network (bech32 prefix + provider check); tool results always carry network tag; preprod-first CI (§6) |
| T8 | **Webhook spoofing (triggers)** | fake cardano.delivery events fire actions | High | HMAC-SHA256 `Delivery-Signature` verification (t + body); dedupe by event `id`; actions re-check on-chain state before building (§7) |
| T9 | **Policy escalation by the model** | agent tricks user into loosening caps, or self-modifies policy | High | `propose_policy_change` only writes a *proposal file*; human applies out-of-band; policy file is human-edited config, versioned; denials audited (§3.2) |
| T10 | **DoS / rate-limit ban** | aggressive polling gets IP-banned (Minswap 100 req/s; delivery 5/hr ephemeral) | Medium | client-side rate limiter + backoff per adapter; cache TTLs; budget accounting for ephemeral webhooks (§5) |
| T11 | **Supply-chain: recorded fixtures lie** | fixtures diverge from live APIs → adapter ships broken | Medium | nightly live-contract smoke tests (preprod where available); fixture regeneration script w/ diff review (§8) |
| T12 | **Audit log tampering** | logs rewritten to hide an action | Medium | append-only JSONL, daily rotation, hash-chained entries (prev-hash); optional external ship (user's own endpoint) (§4.3) |
| T13 | **Custodial creep** | pressure to add "auto-trade with your seed" for UX | Critical | product principle N3/G3: no default custody; M4 hotkey requires dedicated wallet + hard caps + explicit flag; documented in README (§4.2) |

## 2. Security principles

1. **Default deny on writes.** `mode: 'read-only'` ships as default; every write mode is an explicit config change.
2. **The model never signs; the user does (by default).** Signing modes M2–M4 are opt-in and themselves policy-gated.
3. **Two-phase enforcement:** policy evaluated at *build* time and again at *submit* time (state may change between).
4. **Everything is explainable:** no tx is presented for signing without a machine-generated human explanation (inputs/outputs/contracts/fees decoded).
5. **Untrusted-input discipline:** all third-party responses (APIs, other MCPs, webhook payloads, token metadata) are data, never instructions; we re-derive amounts/addresses from our own config + chain reads, not from model-provided strings alone.
6. **Fail closed:** adapter errors, stale data, or ambiguous states abort the write path with typed errors.

## 3. Guardrail architecture

### 3.1 Policy engine (see [03-architecture.md §6](03-architecture.md))
Allowlisted adapters · per-asset per-tx/per-day caps · contract allowlist (policy IDs / script addresses) ·
slippage floor · max price impact · tx expiry · simulation required · confirmation required.
`pre-authorized` (daemon auto-exec) mode requires *all* of: M3/M4 signing, per-trigger caps, expiry,
allowlist, and an explicit human-set flag.

### 3.2 Confirmation gate
- Default: every write returns a **pending-approval object** (id, explain, caps used) — client shows it,
  user confirms, then `submit_signed_tx` proceeds. With MCP **elicitation** (spec 2026-07-28 client feature)
  where supported, the server can request confirmation interactively; otherwise the host app surfaces it.
- Policy proposals are never auto-applied.

### 3.3 Simulation gate
Before any signing prompt: run the built tx through the **Scalus emulator** (Plutus V1–V3, ledger rules,
cost models) via Evolution/Mesh provider wiring. Failures block with reasons. On preprod, additionally
optionally dry-run against the live network.

### 3.4 Untrusted-MCP wrapping
If we wrap/relay another MCP server's tools (e.g., Indigo), we: re-declare inputs with our own Zod schemas,
strip/replace their descriptions with vetted ones, apply our policy engine to their outputs before use, and
never let their annotations relax ours (spec: annotations are untrusted unless from a trusted server).

## 4. Key management

### 4.1 Modes matrix

| Mode | Key location | Who signs | Daemon-capable | Default |
|------|--------------|-----------|----------------|---------|
| M1 handoff | user's wallet (never server) | user wallet | ✗ (human in loop) | ✅ |
| M2 cip30-bridge | browser wallet extension | user, in wallet UI | ✗ | opt-in |
| M3 OWS vault | OWS encrypted-at-rest vault, wiped after use | OWS policy engine | ✅ | opt-in |
| M4 hotkey | OS keychain (not plain env), dedicated wallet | server (capped) | ✅ (capped) | discouraged |

### 4.2 M4 hard rules (if ever used)
Dedicated wallet funded with only the intended amount · hard caps from policy · contract allowlist ·
key never in logs/audit/tool output · per-day budget · auto-expiry of the mode in config after N days
(re-auth prompt) · README + tool description state the risk.

### 4.3 Secrets hygiene
`secrets.env` (0600) or process env only · redaction middleware scrubs known secret shapes (bech32 secrets
patterns, hex keys ≥ 32 bytes, API key prefixes like `nxs_`, `project*.key`) from logs/audit/errors ·
audit entries are hash-chained (each line includes `prevHash`) for tamper evidence · no telemetry by
default; if added later, opt-in and secret-free.

## 5. Supply chain & dependencies

- Pinned exact versions + lockfile; Dependabot/renovate PRs reviewed manually; `npm audit` gate in CI.
- Adapter code lives **in this repo** — no runtime plugin downloads. New adapters = PRs with review + tests.
- Publish hygiene: npm provenance (`--provenance`), signed tags, SBOM generation, license check (no GPL
  contamination; deps are MIT/Apache — verified per package in [01 §7](01-ecosystem-research.md)).
- Third-party MCP wrapping (Indigo) is optional and version-pinned; our policy layer sits outside it.

## 6. Transaction safety rails

- Amounts: integer base units internally; decimal strings only at API edges (per each API's convention —
  Minswap agg `amount_in_decimal`, Liqwid base-units, Surf spec units); conversion unit-tested per adapter.
- `min_amount_out` always set from quote; build APIs re-verify (Minswap agg fails if route degraded).
- Tx expiry default 900 s; Indigo Pyth writes: 280 s window enforced with auto-rebuild.
- Network pinning: config `network` + bech32 prefix validation + provider network check; mismatch = hard error.
- Address validation: sender/change addresses parsed and cross-checked against the connected wallet's
  reported address (CIP-30) or user-confirmed string; never taken from untrusted model output alone.

## 7. Trigger security

- Event webhooks: verify HMAC (`t` within ±300 s; constant-time compare), dedupe by `id`, re-fetch
  on-chain state before acting (webhook payload is a hint, not truth).
- Price conditions: ≥2 independent sources, freshness <120 s, wick guard (N consecutive samples or
  threshold + duration), disagreement → skip + audit.
- Daemon jobs carry a **policy snapshot** (hash) — if policy changes, fired jobs re-validate or pause.
- Ephemeral webhook budget (5/hr per IP) metered client-side to avoid bans.
- Every fired action produces: audit entry + user notification with tx hash or denial reason.

## 8. Verification & testing security posture

- Security test fixtures: prompt-injection samples (hostile token metadata), policy-denial suite (every rule),
  webhook-spoofing suite, stale-price suite, wrong-network suite.
- Nightly live smoke tests where networks allow (preprod: Liqwid preview, Nexus preprod, Dano preprod SDK;
  mainnet-only sources tested read-only).
- Pre-release: manual red-team pass on the write path (injection → build → submit attempts must all fail closed).

## 9. Responsible disclosure & ecosystem conduct

- Security contact + `SECURITY.md` at publish time; 90-day disclosure window.
- We identify ourselves to protocols (`X-App-Source: cardano-defi-mcp`, DexHunter partner code, Surf/Liqwid
  Discord tickets) — no scraping, no spoofing, rate-limit etiquette honored (their docs' explicit guidance).
- Attribution: DefiLlama/AlphaGrowth source-citation requirements respected in any displayed data.

## 10. References

- MCP spec — Security & Trust/Safety principles (annotations untrusted; explicit consent): https://modelcontextprotocol.io/specification/latest
- Cardano portal — AI agents on Cardano ("agent proposes, you sign"; custodial warning): https://developers.cardano.org/docs/developers/curriculum/dapps/ai-agents/mcp
- CIP-30 (`signTx` witness-set semantics): https://cips.cardano.org/cips/cip30
- CIP-1852 (Cardano key derivation, used by OWS): https://cips.cardano.org/cips/cip1852
- OWS policy-gated signing design: https://docs.openwallet.sh
- cardano.delivery HMAC delivery signature: https://cardano.delivery/docs/
- Indigo MCP unsigned-CBOR write tools + Pyth deadline: https://github.com/IndigoProtocol/indigo-mcp