# Security Policy

## Posture (summary — full threat model in [docs/04-security.md](docs/04-security.md))

- **Non-custodial by default.** The server never holds keys in default mode: every write returns **unsigned CBOR**
  plus a human-readable explanation for the user's wallet to sign ("the agent proposes, you sign" — Cardano
  developer portal doctrine). No seed phrases in config or env, ever.
- **Read-only by default.** Config `mode: "read-only"` ships as the default. Writes require explicit opt-in
  (`gated-writes`) and pass the policy engine **at build AND at submit time**: adapter allowlist, per-asset caps
  (10 ADA default lovelace cap), slippage floor, price-impact max, tx expiry, structural-simulation gate.
- **Tamper-evident audit.** Append-only, hash-chained JSONL (`~/.cardano-defi-mcp/audit.jsonl`) records every tool
  call, policy decision, build, and trigger event. Strict hash verification detects payload tampering
  (regression-tested — LOG M3).
- **Secret hygiene.** Redaction middleware masks configured secret values in errors and audit output;
  `secrets.env` is 0600-recommended and never logged.
- **Fail closed.** Unknown errors, stale prices, missing caps, wrong-network addresses, and ambiguous states
  abort the write path with typed errors — never guesses. Financial numbers carry provenance
  (`source`/`convention`/`asOf`); unverified units are labeled (e.g., Surf rates → OQ-6).
- **Wrong-network guard.** Bech32 prefix validation against the pinned config network; mismatch is a hard error.

## Reporting a vulnerability

Open a **private** security advisory on this repository (or email the maintainer via the git history).
Please do not file public issues for security bugs. Acknowledgement target: 72h. Disclosure window: 90 days.

## Scope notes

- A compromised server alone **cannot move funds** in default mode — submission requires a witness the user
  produced in their own wallet.
- Opt-in signing modes (localhost CIP-30 bridge, OWS custody, hotkey) change the threat surface — read
  docs/04-security.md §4 before enabling any of them.
- Third-party MCP servers composed alongside this one (e.g., Indigo's official MCP) are governed by their own
  security postures; this server applies its own validation to anything it consumes from them.
- Live-data honesty: rate units and fee semantics that upstreams leave undocumented are flagged in every
  response's provenance metadata rather than silently assumed.