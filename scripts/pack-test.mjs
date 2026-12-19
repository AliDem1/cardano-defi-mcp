/**
 * pack-test — proves the PUBLISHABLE artifact works standalone:
 *   npm pack (contents audit) → install the tarball into a temp dir with
 *   fresh dependencies → run the installed bin → full MCP handshake.
 *
 * Usage: npm run pack-test
 * Exit 0 = the packaged project installs and runs end-to-end.
 * (Plain JS on purpose — run directly by node, no build step.)
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const REPO = process.cwd();

/**
 * npm writes its pack listing / install logs to STDERR — capture BOTH streams
 * (execFileSync returns stdout only, which silently emptied the audit string).
 */
function sh(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { cwd: REPO, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 300_000, ...opts });
  if (r.status !== 0) {
    throw new Error(`${cmd} ${args.join(' ')} failed (${r.status}): ${String(r.stderr || r.error || '').slice(-400)}`);
  }
  return `${r.stdout ?? ''}\n${r.stderr ?? ''}`;
}

let workDir = '';

function fail(msg) {
  console.error(`PACK-TEST FAIL: ${msg}`);
  if (workDir) rmSync(workDir, { recursive: true, force: true });
  process.exit(1);
}

console.log('=== 1. npm pack --dry-run (contents audit) ===');
const dry = sh('npm', ['pack', '--dry-run']);
console.log(dry.split('\n').filter((l) => l.includes('npm notice')).slice(-40).join('\n'));
for (const required of ['dist/index.js', 'dist/daemon.js', 'README.md', 'LICENSE', 'package.json']) {
  if (!dry.includes(required)) fail(`package is missing ${required}`);
}
console.log('contents OK: dist (server+daemon), README, LICENSE, package.json all present');

console.log('\n=== 2. npm pack → tarball ===');
workDir = mkdtempSync(join(tmpdir(), 'cdmcp-pack-'));
sh('npm', ['pack', '--pack-destination', workDir]);
const tgz = readdirSync(workDir).find((f) => f.endsWith('.tgz')) ?? '';
if (!tgz) fail('no tarball produced');
const tarball = join(workDir, tgz);
console.log('tarball:', tarball);

console.log('\n=== 3. npm install <tarball> (fresh deps, isolated) ===');
const inst = join(workDir, 'inst');
mkdirSync(inst, { recursive: true });
sh('npm', ['install', tarball, '--no-audit', '--no-fund', '--loglevel=error'], { cwd: inst, timeout: 300_000 });
const bin = join(inst, 'node_modules', 'cardano-defi-mcp', 'dist', 'index.js');
if (!existsSync(bin)) fail(`installed bin missing: ${bin}`);
console.log('installed OK →', bin.replace(inst, '<tmp>/inst'));

console.log('\n=== 4. MCP handshake against the INSTALLED package ===');
const dir = mkdtempSync(join(tmpdir(), 'cdmcp-packdir-'));
const child = spawn(process.execPath, [bin], {
  env: { ...process.env, CARDANO_DEFI_MCP_DIR: dir },
  stdio: ['pipe', 'pipe', 'pipe'],
});
let buf = '';
let stderr = '';
let nextId = 0;
const pending = new Map();
child.stdout.on('data', (d) => {
  buf += d.toString();
  let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i).trim();
    buf = buf.slice(i + 1);
    if (!line) continue;
    try {
      const m = JSON.parse(line);
      if (typeof m.id === 'number' && pending.has(m.id)) {
        pending.get(m.id)(m);
        pending.delete(m.id);
      }
    } catch { /* noise */ }
  }
});
child.stderr.on('data', (d) => { stderr += d.toString(); });

function call(method, params = {}, timeoutMs = 30_000) {
  return new Promise((resolve, reject) => {
    const id = ++nextId;
    const t = setTimeout(() => { pending.delete(id); reject(new Error(`timeout ${method}; stderr: ${stderr.slice(-200)}`)); }, timeoutMs);
    pending.set(id, (m) => { clearTimeout(t); resolve(m); });
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  });
}

try {
  const init = await call('initialize', {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 'pack-test', version: '0.0.1' },
  });
  if (init.error) fail(`initialize: ${init.error.message}`);
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized', params: {} }) + '\n');

  const list = await call('tools/list');
  const tools = (list.result && list.result.tools) || [];
  if (tools.length !== 26) fail(`expected 26 tools, got ${tools.length}`);
  console.log(`installed server: initialize OK, ${tools.length} tools listed`);

  const policy = await call('tools/call', { name: 'get_policy', arguments: {} });
  const ptext = JSON.stringify(policy.result);
  if (policy.error || !ptext.includes('read-only')) fail(`get_policy unexpected: ${ptext.slice(0, 200)}`);
  console.log('installed server: get_policy OK (read-only default)');

  console.log('\nPACK-TEST PASS — the published artifact installs and runs standalone.');
  child.kill('SIGTERM');
  rmSync(workDir, { recursive: true, force: true });
  process.exit(0);
} catch (e) {
  child.kill('SIGKILL');
  fail(String(e && e.message ? e.message : e));
}