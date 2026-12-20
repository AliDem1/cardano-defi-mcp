## What & why

<!-- One-paragraph summary + link to any issue. -->

## Production checklist

- [ ] `npm run verify` green (repo-integrity gate + typecheck + build + tests + smoke)
- [ ] `npm run e2e` green (115 checks) if tools/adapters/policy changed
- [ ] `RUN_LIVE_TESTS=1 npm test` green if adapter code changed
- [ ] `npm run clone-test` green if `.gitignore`/packaging/deps changed (repo-integrity class)
- [ ] Evidence appended to `research/LOG.md` for new/changed integrations (V0–V8 gates, docs/09)
- [ ] Docs updated where applicable: integration card (docs/02), links index (docs/08), CHANGELOG
- [ ] No secrets in code/fixtures/logs (redaction tests must stay green)

## Safety review (writes/triggers/policy only)

- [ ] Fail-closed behavior preserved (denials audited, typed errors)
- [ ] No new key custody introduced (default stays handoff/unsigned-CBOR)
- [ ] Provenance (`source`/`convention`/`asOf`) attached to any new surfaced number