/**
 * Repo-integrity gate — FAILS if any source-eligible file is silently ignored
 * by .gitignore. (Round-5 bug class: a bare `audit/` pattern excluded
 * src/audit/logger.ts, so the committed repo could not build from a fresh
 * clone while every local test passed — the working tree hid the gap.)
 *
 * Part of `npm run verify`. Skips gracefully outside a git repo.
 */
import { spawnSync } from 'node:child_process';

const r = spawnSync('git', ['ls-files', '--others', '--ignored', '--exclude-standard'], { encoding: 'utf8' });
if (r.status !== 0) {
  console.log('integrity-check: git unavailable or not a repo — skipping');
  process.exit(0);
}

const legitimatelyIgnored = [/^node_modules\//, /^dist\//, /^\.DS_Store$/, /\.log$/, /^\.env$/];
const bad = (r.stdout || '')
  .split('\n')
  .map((s) => s.trim())
  .filter(Boolean)
  .filter((p) => !legitimatelyIgnored.some((re) => re.test(p)));

if (bad.length > 0) {
  console.error('REPO INTEGRITY FAIL — files silently ignored by .gitignore (fresh clones would break):');
  for (const b of bad) console.error('  ' + b);
  console.error('Fix: adjust .gitignore so source files are trackable, then `git add` them.');
  process.exit(1);
}
console.log('repo integrity OK — no source-eligible files ignored');