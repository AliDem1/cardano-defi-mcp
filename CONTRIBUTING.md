# Contributing

## Dev setup

Node ≥ 20. `npm install`. Everything runs keyless against public APIs in the default read-only mode.

## The gate

```bash
npm run verify   # typecheck + build + tests + MCP stdio smoke — must be green before commit/push
```

## Tests

| Command | Scope |
|---------|-------|
| `npm test` | Unit + contract tests against recorded live fixtures (`test/fixtures/`) |
| `RUN_LIVE_TESTS=1 npm test` | Adds 9 polite live adapter smoke tests (one read-only call each) |
| `npm run smoke` | MCP stdio E2E: handshake, tool list, annotations, config reflection, error shapes |
| `npm run fixtures:record` | Re-record fixtures from live APIs — **review diffs**; fixtures must never contain secrets |

Test isolation is global (`test/setup.ts`): the HTTP cache and fetch stubs reset after every test. If you add
an adapter, add its contract tests against recorded fixtures in the same PR.

## Adding an integration

Follow the **V0–V8 verification protocol** in [docs/09-integration-roster.md](docs/09-integration-roster.md) —
one project at a time, evidence in [research/LOG.md](research/LOG.md). Concretely:

1. Add the roster row (or update status) with links + V-gate plan.
2. Probe live: connectivity/auth → full endpoint inventory → schema capture. Record anything surprising
   (units, deadlines, error shapes) in the docs/02 card **the same day**.
3. Implement `DeFiAdapter` ([src/adapters/types.ts](src/adapters/types.ts)); register in [src/app.ts](src/app.ts).
4. Record fixtures; write contract tests (normalization, error mapping, provenance fields).
5. Every number you surface carries provenance (`source`/`convention`/`asOf`) — docs/03 §4.1. Unverified
   semantics get an honesty note in `meta` + an OQ, never a silent assumption.
6. Update docs/02 (card), docs/08 (links), roster status; append LOG evidence.

## Conventions

- TypeScript strict, ESM, `.js` import extensions (NodeNext).
- Typed errors only ([src/util/errors.ts](src/util/errors.ts)); fail closed; no silent catches on write paths.
- Amounts: integer base units internally; adapter-specific edge conventions isolated + unit-tested.
- Writes go through `PolicyEngine.assertWrite` before building **and** before submitting.
- Conventional commits: `feat:` `fix:` `docs:` `test:` `refactor:` `chore:`.

## License

By contributing you agree your contributions are licensed under **Apache-2.0** ([LICENSE](LICENSE)).