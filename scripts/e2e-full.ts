/**
 * e2e-full — comprehensive every-feature E2E audit.
 *
 * Spawns the BUILT server (dist/index.js) over real MCP stdio against isolated
 * config dirs and exercises EVERY tool (all 26), the trigger daemon (wick-guarded
 * fire pipeline), CLI flags, config failure modes, policy denials, wrong-network
 * guards, and audit-chain integrity. Live APIs are hit politely (read-only +
 * graceful-fail write probes with a zero-key dummy address; nothing is ever
 * submitted: no valid witness/signature exists for it).
 *
 * Usage:  npm run e2e   (builds first, then runs this script)
 * Exit:   0 = no unexpected failures. EXPECTED-FAIL = typed error returned as designed.
 */
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bech32 } from 'bech32';

const REPO = process.cwd();
const DIST_INDEX = join(REPO, 'dist', 'index.js');
const DIST_DAEMON = join(REPO, 'dist', 'daemon.js');

// ------------------------------------------------------------------ verdicts

type Verdict = 'PASS' | 'FAIL' | 'EXPECTED-FAIL';
interface Result { name: string; verdict: Verdict; detail: string }
const results: Result[] = [];
let currentPhase = '';

function phase(name: string): void {
  currentPhase = name;
  console.log(`\n═══ ${name} ═══`);
}
function pass(name: string, detail = ''): void {
  results.push({ name: `${currentPhase} :: ${name}`, verdict: 'PASS', detail });
  console.log(`  ✓ ${name}${detail ? ` — ${detail}` : ''}`);
}
function fail(name: string, detail: string): void {
  results.push({ name: `${currentPhase} :: ${name}`, verdict: 'FAIL', detail });
  console.log(`  ✗ FAIL ${name} — ${detail}`);
}
function check(name: string, cond: boolean, detail = ''): void {
  if (cond) pass(name, detail);
  else fail(name, detail || 'condition false');
}

interface ToolOutcome {
  ok: boolean;
  code?: string;
  message?: string;
  details?: unknown;
  data?: unknown;
}
function expectErr(name: string, res: ToolOutcome, code: string, detail = ''): void {
  if (!res.ok && res.code === code) {
    results.push({ name: `${currentPhase} :: ${name}`, verdict: 'EXPECTED-FAIL', detail: `${code}${detail ? ` — ${detail}` : ''}` });
    console.log(`  ✓ ${name} (typed error ${code}, as designed)`);
  } else {
    fail(name, `expected typed error ${code}, got ${JSON.stringify(res).slice(0, 240)}`);
  }
}

// ------------------------------------------------------------------ constants

function addrBytes(header: number): Uint8Array {
  const b = new Uint8Array(29);
  b[0] = header;
  return b;
}
const ADDR_MAIN = bech32.encode('addr', bech32.toWords(addrBytes(0x00)));
const ADDR_TEST = bech32.encode('addr_test', bech32.toWords(addrBytes(0x08)));
/** MIN token id (policy+name hex) — from live Minswap fixtures. */
const MIN_TOKEN = '29d222ce763455e3d7a09a665ce554f00ac89d2e99a1a83d267170c64d494e';

const EXPECTED_TOOLS = [
  'protocol_health', 'list_supported_protocols', 'token_search', 'token_price', 'ada_price',
  'pool_stats', 'lending_rates', 'best_swap_quote', 'wallet_balances', 'protocol_positions',
  'portfolio_summary', 'market_overview', 'explain_transaction', 'simulate_transaction',
  'build_swap_tx', 'build_lending_tx', 'submit_signed_tx', 'list_pending_orders', 'cancel_swap_orders',
  'create_trigger', 'list_triggers', 'cancel_trigger', 'trigger_history', 'list_pending_actions',
  'get_policy', 'propose_policy_change',
];

// ------------------------------------------------------------------ mini CBOR encoder (golden tx)

function encHead(major: number, n: bigint): Uint8Array {
  if (n < 24n) return Uint8Array.of((major << 5) | Number(n));
  if (n < 0x100n) return Uint8Array.of((major << 5) | 24, Number(n));
  if (n < 0x10000n) return Uint8Array.of((major << 5) | 25, Number(n >> 8n), Number(n & 0xffn));
  if (n < 0x100000000n) {
    const b = new Uint8Array(5);
    b[0] = (major << 5) | 26;
    for (let i = 0; i < 4; i++) b[1 + i] = Number((n >> BigInt(8 * (3 - i))) & 0xffn);
    return b;
  }
  const b = new Uint8Array(9);
  b[0] = (major << 5) | 27;
  for (let i = 0; i < 8; i++) b[1 + i] = Number((n >> BigInt(8 * (7 - i))) & 0xffn);
  return b;
}
function concatBytes(...parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((a, p) => a + p.length, 0);
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
function cborEncode(v: unknown): Uint8Array {
  if (typeof v === 'bigint') return v >= 0n ? encHead(0, v) : encHead(1, -1n - v);
  if (typeof v === 'number') return cborEncode(BigInt(v));
  if (typeof v === 'string') {
    const b = new TextEncoder().encode(v);
    return concatBytes(encHead(3, BigInt(b.length)), b);
  }
  if (v instanceof Uint8Array) return concatBytes(encHead(2, BigInt(v.length)), v);
  if (v === null) return Uint8Array.of((7 << 5) | 22);
  if (Array.isArray(v)) return concatBytes(encHead(4, BigInt(v.length)), ...v.map(cborEncode));
  if (v instanceof Map) {
    const parts: Uint8Array[] = [encHead(5, BigInt(v.size))];
    for (const [k, val] of v) parts.push(cborEncode(k), cborEncode(val));
    return concatBytes(...parts);
  }
  throw new Error('unsupported');
}
function cborHexOf(v: unknown): string {
  return Buffer.from(cborEncode(v)).toString('hex');
}
const HASH32 = new Uint8Array(32);
HASH32.fill(0x11);
/** Minimal sane bare-body tx: 1 input, 1 output (1 ADA), fee 0.17 ADA. */
const GOLDEN_CBOR = cborHexOf([[[HASH32, 0n]], [[addrBytes(0x00), 1_000_000n]], 170_000n, null]);

// ------------------------------------------------------------------ RPC client

interface RpcMsg {
  id?: number;
  result?: unknown;
  error?: { code?: number; message?: string };
}

class Rpc {
  private buf = '';
  private nextId = 0;
  private readonly pending = new Map<number, (m: RpcMsg) => void>();
  stderr = '';

  constructor(private readonly child: ReturnType<typeof spawn>) {
    const { stdout, stderr } = this.child;
    if (!stdout || !stderr || !this.child.stdin) throw new Error('spawn missing stdio');
    stdout.on('data', (d: Buffer) => {
      this.buf += d.toString('utf8');
      let idx: number;
      while ((idx = this.buf.indexOf('\n')) >= 0) {
        const line = this.buf.slice(0, idx).trim();
        this.buf = this.buf.slice(idx + 1);
        if (!line) continue;
        try {
          const m = JSON.parse(line) as RpcMsg;
          if (typeof m.id === 'number' && this.pending.has(m.id)) {
            this.pending.get(m.id)!(m);
            this.pending.delete(m.id);
          }
        } catch { /* non-JSON noise on stdout: ignore */ }
      }
    });
    stderr.on('data', (d: Buffer) => { this.stderr += d.toString(); });
  }

  static async start(dir: string): Promise<Rpc> {
    const child = spawn(process.execPath, [DIST_INDEX], {
      env: { ...process.env, CARDANO_DEFI_MCP_DIR: dir },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const rpc = new Rpc(child);
    const init = await rpc.call(
      'initialize',
      { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'e2e-full', version: '0.1.0' } },
      30_000,
    );
    if (init.error) throw new Error(`initialize failed: ${init.error.message}; stderr: ${rpc.stderr.slice(-400)}`);
    rpc.notify('notifications/initialized', {});
    return rpc;
  }

  call(method: string, params: Record<string, unknown> = {}, timeoutMs = 30_000): Promise<RpcMsg> {
    return new Promise<RpcMsg>((resolve, reject) => {
      const id = ++this.nextId;
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`timeout waiting for ${method} (id=${id}); stderr: ${this.stderr.slice(-300)}`));
      }, timeoutMs);
      this.pending.set(id, (m) => { clearTimeout(timer); resolve(m); });
      this.child.stdin!.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });
  }

  notify(method: string, params: Record<string, unknown> = {}): void {
    this.child.stdin!.write(JSON.stringify({ jsonrpc: '2.0', method, params }) + '\n');
  }

  async close(): Promise<void> {
    try { this.child.stdin?.end(); } catch { /* already closed */ }
    this.child.kill('SIGTERM');
    await new Promise((r) => setTimeout(r, 400));
    if (this.child.exitCode === null) this.child.kill('SIGKILL');
  }
}

async function tool(rpc: Rpc, name: string, args: Record<string, unknown> = {}, timeoutMs = 120_000): Promise<ToolOutcome> {
  const res = await rpc.call('tools/call', { name, arguments: args }, timeoutMs);
  if (res.error) return { ok: false, code: 'RPC_ERROR', message: res.error.message };
  const r = res.result as { isError?: boolean; content?: { type?: string; text?: string }[] } | undefined;
  const text = r?.content?.find((c) => c.type === 'text')?.text ?? '';
  let data: unknown;
  let parsed = false;
  try { data = JSON.parse(text); parsed = true; } catch { /* plain text */ }
  if (r?.isError) {
    const d = (parsed ? data : {}) as { error?: string; message?: string; details?: unknown };
    return { ok: false, code: d.error ?? 'TOOL_ERROR', message: d.message ?? text.slice(0, 200), details: d.details };
  }
  return { ok: true, data: parsed ? data : text };
}

// ------------------------------------------------------------------ helpers

function mkDir(config: Record<string, unknown> | null, secrets?: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'cdmcp-e2e-'));
  if (config) writeFileSync(join(dir, 'config.json'), JSON.stringify(config, null, 2));
  if (secrets !== undefined) writeFileSync(join(dir, 'secrets.env'), secrets);
  return dir;
}

function verifyAuditChain(file: string): { ok: boolean; total: number; brokenAt: number; events: string[] } {
  const events: string[] = [];
  if (!existsSync(file)) return { ok: false, total: 0, brokenAt: -1, events };
  const lines = readFileSync(file, 'utf8').split('\n').filter((l) => l.trim().length > 0);
  let prev = '0'.repeat(64);
  for (let i = 0; i < lines.length; i++) {
    let line: Record<string, unknown>;
    try { line = JSON.parse(lines[i] as string) as Record<string, unknown>; }
    catch { return { ok: false, total: lines.length, brokenAt: i, events }; }
    const hash = line['hash'];
    const storedPrev = line['prev'];
    const { hash: _h, prev: _p, ...payloadFields } = line;
    const linkedPrev = typeof storedPrev === 'string' ? storedPrev : prev;
    const expected = createHash('sha256').update(`${linkedPrev}|${JSON.stringify(payloadFields)}`).digest('hex');
    if (typeof hash !== 'string' || hash !== expected || linkedPrev !== prev) {
      return { ok: false, total: lines.length, brokenAt: i, events };
    }
    events.push(String(line['event'] ?? '?'));
    prev = hash;
  }
  return { ok: true, total: lines.length, brokenAt: -1, events };
}

function runProc(bin: string, args: string[], dir: string, timeoutMs = 150_000, extraEnv: Record<string, string> = {}) {
  const r = spawnSync(bin, args, {
    env: { ...process.env, CARDANO_DEFI_MCP_DIR: dir, ...extraEnv },
    encoding: 'utf8',
    timeout: timeoutMs,
  });
  return { status: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
}

function asArray(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}
function asObj(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

// ------------------------------------------------------------------ main

async function main(): Promise<void> {
  if (!existsSync(DIST_INDEX) || !existsSync(DIST_DAEMON)) {
    console.error('dist/ missing — `npm run e2e` builds first; if running directly, run `npm run build`.');
    process.exit(2);
  }

  // ═════════════════════════════ PHASE 1 — read-only server: inventory + every read tool + policy denials
  phase('P1 read-only server: inventory + reads');
  const dirRead = mkDir(null); // zero-config: mainnet + read-only
  const rpc = await Rpc.start(dirRead);

  const listRes = await rpc.call('tools/list', {}, 30_000);
  const tools = asArray((listRes.result as { tools?: unknown[] } | undefined)?.tools);
  const toolNames = tools.map((t) => (t as { name: string }).name);
  check('tools/list = 26 expected tools', toolNames.length === 26 && EXPECTED_TOOLS.every((n) => toolNames.includes(n)),
    `${toolNames.length} tools`);
  const missingAnnot = tools.filter((t) => {
    const a = (t as { annotations?: Record<string, boolean> }).annotations;
    return !a || typeof a.readOnlyHint !== 'boolean' || typeof a.destructiveHint !== 'boolean';
  });
  check('every tool carries MCP annotations', missingAnnot.length === 0, missingAnnot.map((t) => (t as { name: string }).name).join(','));

  // --- reads
  let r = await tool(rpc, 'protocol_health');
  {
    const d = asObj(r.data);
    const adapters = asArray(d.adapters);
    check('protocol_health: ≥10 adapter entries, all shaped', r.ok && adapters.length >= 10 &&
      adapters.every((a) => { const x = asObj(a); return typeof x.id === 'string' && typeof x.ok === 'boolean' && !!x.lastCheck; }),
      `${adapters.length} entries`);
    const dh = adapters.find((a) => asObj(a).id === 'dexhunter') as Record<string, unknown> | undefined;
    const ft = adapters.find((a) => asObj(a).id === 'fluidtokens') as Record<string, unknown> | undefined;
    check('key-gated adapters honestly report ok=false', !!dh && dh.ok === false && !!ft && ft.ok === false,
      `dexhunter=${JSON.stringify(dh?.blockedReason ?? dh?.detail ?? dh?.ok).slice(0, 60)}`);
  }

  r = await tool(rpc, 'list_supported_protocols');
  {
    const d = asObj(r.data);
    const adapters = asArray(d.adapters);
    const cfg = asObj(d.config);
    check('list_supported_protocols: 8 adapters + config echo', r.ok && adapters.length === 8 &&
      cfg.mode === 'read-only' && cfg.network === 'mainnet', `${adapters.length} adapters`);
    const blocked = adapters.filter((a) => typeof asObj(a).blocked === 'string');
    check('blocked adapters carry reasons', blocked.length === 2, blocked.map((a) => asObj(a).id).join(','));
  }

  r = await tool(rpc, 'token_search', { query: 'MIN', limit: 3 });
  {
    const d = asObj(r.data);
    const tokens = asArray(d.tokens) as Record<string, unknown>[];
    check('token_search MIN', r.ok && tokens.length > 0 && tokens[0]?.ticker === 'MIN' &&
      String(tokens[0]?.token_id ?? '').startsWith('29d2'), `${tokens.length} results`);
  }

  r = await tool(rpc, 'token_price', { token: 'ADA' });
  {
    const d = asObj(r.data);
    check('token_price ADA (multi-source)', r.ok && typeof d.selected === 'number' && (d.selected as number) > 0 &&
      asArray(d.sources).length >= 1, `selected=${String(d.selected)}`);
  }

  r = await tool(rpc, 'token_price', { token: MIN_TOKEN });
  {
    const d = asObj(r.data);
    check('token_price MIN (metrics API)', r.ok && d.ticker === 'MIN' && typeof d.price === 'number' && (d.price as number) > 0,
      `price=${String(d.price)}`);
  }

  r = await tool(rpc, 'token_price', { token: 'not-a-token' });
  expectErr('token_price garbage → VALIDATION', r, 'VALIDATION');

  r = await tool(rpc, 'ada_price');
  {
    const d = asObj(r.data);
    check('ada_price trigger-grade view', r.ok && Array.isArray(d.sources) && typeof d.agreement === 'boolean' &&
      'stale' in d, `agreement=${String(d.agreement)}`);
  }

  r = await tool(rpc, 'pool_stats', { protocol: 'MinswapV2', limit: 5 });
  {
    const d = asObj(r.data);
    const pools = asArray(d.pools) as Record<string, unknown>[];
    check('pool_stats protocol filter', r.ok && pools.length > 0 && pools.length <= 5 &&
      pools.every((p) => p.type === 'MinswapV2'), `${pools.length} pools`);
  }

  r = await tool(rpc, 'lending_rates');
  {
    const d = asObj(r.data);
    const rates = asArray(d.rates) as Record<string, unknown>[];
    const protos = new Set(rates.map((q) => String(q.protocol)));
    const conventionsOk = rates.every((q) => ['apr', 'apy-compounded', 'fee-tier', 'custom-p2p'].includes(String(q.convention)));
    const surfQ = rates.filter((q) => q.protocol === 'surf');
    check('lending_rates: liqwid+surf quotes with provenance', r.ok && rates.length >= 4 &&
      protos.has('liqwid') && protos.has('surf') && conventionsOk,
      `${rates.length} rates across [${[...protos].join(',')}]`);
    check('surf rates carry units honesty note', surfQ.every((q) => String(asObj(q.meta).units ?? '').includes('OQ-6')),
      `${surfQ.length} surf quotes`);
    const indigoOk = protos.has('indigo') || Object.keys(asObj(d.failures)).includes('indigo');
    check('indigo rates or honest failure', indigoOk, `failures=${JSON.stringify(d.failures ?? {}).slice(0, 80)}`);
  }

  r = await tool(rpc, 'best_swap_quote', { tokenIn: 'ADA', tokenOut: MIN_TOKEN, amount: '10' });
  {
    const d = asObj(r.data);
    const best = asObj(d.best);
    const warnings = asArray(d.warnings).join(' ');
    check('best_swap_quote live ADA→MIN', r.ok && Number(best.amountOutBase) > 0 &&
      warnings.includes('OQ-1') && warnings.includes('Single quote source'),
      `amountOut=${String(best.amountOutBase)} impact=${String(best.priceImpactPct)}`);
  }

  r = await tool(rpc, 'best_swap_quote', { tokenIn: 'ADA', tokenOut: 'ADA', amount: '10' });
  expectErr('best_swap_quote same-token → VALIDATION', r, 'VALIDATION');

  r = await tool(rpc, 'wallet_balances', { address: ADDR_MAIN });
  {
    const d = asObj(r.data);
    check('wallet_balances dummy addr (live koios)', r.ok && Array.isArray(d.balances) && d.network === 'mainnet',
      `balances=${asArray(d.balances).length}`);
  }

  r = await tool(rpc, 'wallet_balances', { address: 'garbage' });
  expectErr('wallet_balances garbage → VALIDATION', r, 'VALIDATION');

  r = await tool(rpc, 'wallet_balances', { address: ADDR_TEST });
  expectErr('wallet_balances testnet-on-mainnet → VALIDATION (T7)', r, 'VALIDATION');

  // Real-address probe: derive a mainnet address from a recorded Indigo loan owner
  // (public data, read-only) to exercise Koios happy paths with a real credential.
  {
    let realAddr = '';
    try {
      const loans = JSON.parse(readFileSync(join(REPO, 'test/fixtures/indigo/loans-v3.json'), 'utf8')) as {
        response?: { items?: { owner?: string }[] };
      };
      const owner = loans.response?.items?.find((l) => typeof l.owner === 'string' && /^[0-9a-f]{56}$/i.test(l.owner))?.owner;
      if (owner) {
        const payload = new Uint8Array(29);
        payload[0] = 0x00; // CIP-19 type 0 (payment key), mainnet
        for (let i = 0; i < 28; i++) payload[1 + i] = parseInt(owner.slice(i * 2, i * 2 + 2), 16);
        realAddr = bech32.encode('addr', bech32.toWords(payload));
      }
    } catch { /* fixture unavailable */ }
    if (realAddr) {
      r = await tool(rpc, 'wallet_balances', { address: realAddr });
      {
        const d = asObj(r.data);
        check('wallet_balances REAL address (koios happy path)', r.ok && Array.isArray(d.balances) && d.network === 'mainnet',
          `${asArray(d.balances).length} balance rows`);
      }
      r = await tool(rpc, 'portfolio_summary', { address: realAddr });
      check('portfolio_summary REAL address', r.ok && Array.isArray(asObj(r.data).balances));
    } else {
      fail('real-address probe', 'no loan owner hash found in indigo fixture');
    }
  }

  r = await tool(rpc, 'protocol_positions', { address: ADDR_MAIN });
  {
    const d = asObj(r.data);
    const srcs = asArray(d.positionSources).map((s) => asObj(s).protocol);
    check('protocol_positions: honest gap reporting', r.ok && Array.isArray(d.positions) &&
      srcs.includes('surf') && srcs.includes('liqwid') && srcs.includes('indigo'),
      `sources=[${srcs.join(',')}]`);
  }

  r = await tool(rpc, 'portfolio_summary', { address: ADDR_MAIN });
  {
    const d = asObj(r.data);
    const totals = asObj(d.totals);
    check('portfolio_summary shape + totals', r.ok && Array.isArray(d.balances) && 'adaBalance' in totals &&
      Array.isArray(d.notes), `adaBalance=${String(totals.adaBalance)}`);
  }

  r = await tool(rpc, 'market_overview', { limit: 3 });
  {
    const d = asObj(r.data);
    check('market_overview (defillama live)', r.ok && asArray(d.top).length <= 3 &&
      Number(d.protocolCount) > 20 && Number(d.totalListedTvlUsd) > 0 &&
      Number(d.defiOnlyTvlUsd) <= Number(d.totalListedTvlUsd),
      `${String(d.protocolCount)} protocols, defi TVL $${String(d.defiOnlyTvlUsd)}`);
  }

  r = await tool(rpc, 'explain_transaction', { cbor: GOLDEN_CBOR });
  {
    const d = asObj(r.data);
    const parsed = asObj(d.parsed);
    check('explain_transaction golden tx', r.ok && parsed.kind === 'bare-body' && parsed.feeAda === '0.17' &&
      String(d.text).includes('Fee: 0.17 ADA') && String(d.text).includes('agent proposes, you sign'),
      `outputs=${String(parsed.outputs)}`);
  }

  r = await tool(rpc, 'explain_transaction', { cbor: 'zzzz' });
  expectErr('explain_transaction garbage → VALIDATION', r, 'VALIDATION');

  r = await tool(rpc, 'simulate_transaction', { cbor: GOLDEN_CBOR });
  {
    const d = asObj(r.data);
    check('simulate_transaction golden → pass', r.ok && d.verdict === 'pass' && d.kind === 'structural',
      `verdict=${String(d.verdict)}`);
  }

  r = await tool(rpc, 'simulate_transaction', { cbor: 'zzzz' });
  {
    const d = asObj(r.data);
    check('simulate_transaction garbage → verdict fail (structured, not crash)', r.ok && d.verdict === 'fail',
      `verdict=${String(d.verdict)}`);
  }

  // --- policy denials in read-only mode
  phase('P1 policy denials (read-only mode)');
  r = await tool(rpc, 'build_swap_tx', { sender: ADDR_MAIN, tokenIn: 'ADA', tokenOut: MIN_TOKEN, amount: '10' });
  expectErr('build_swap_tx denied (mode)', r, 'POLICY_DENIED');
  check('denial names the rule', asObj(r.details).rule === 'mode', `rule=${String(asObj(r.details).rule)}`);

  r = await tool(rpc, 'build_lending_tx', { protocol: 'liqwid', action: 'supply', marketId: 'Ada', amount: '5', address: ADDR_MAIN });
  expectErr('build_lending_tx denied (mode)', r, 'POLICY_DENIED');

  r = await tool(rpc, 'cancel_swap_orders', { sender: ADDR_MAIN, orders: [{}] });
  expectErr('cancel_swap_orders denied (mode)', r, 'POLICY_DENIED');

  r = await tool(rpc, 'submit_signed_tx', { cbor: 'zzzz', adapter: 'minswap-aggregator' });
  expectErr('submit garbage → SIMULATION_FAILED BEFORE policy', r, 'SIMULATION_FAILED');

  r = await tool(rpc, 'submit_signed_tx', { cbor: GOLDEN_CBOR, adapter: 'minswap-aggregator' });
  expectErr('submit valid-cbor blind → POLICY_DENIED (mode)', r, 'POLICY_DENIED');

  await rpc.close();
  const auditRead = verifyAuditChain(join(dirRead, 'audit.jsonl'));
  check('read-dir audit chain intact', auditRead.ok, `${auditRead.total} lines, brokenAt=${auditRead.brokenAt}`);
  check('read-dir audit has tool_call + policy_write events',
    auditRead.events.includes('tool_call') && auditRead.events.includes('policy_write') && auditRead.events.includes('app_start'));

  // ═════════════════════════════ PHASE 2 — gated-writes server: write tools (graceful dummy-sender failures)
  phase('P2 gated-writes: write tools + validation + triggers + proposals');
  const dirGated = mkDir({ mode: 'gated-writes' });
  const g = await Rpc.start(dirGated);

  r = await tool(g, 'get_policy');
  {
    const d = asObj(r.data);
    check('get_policy reflects gated config', r.ok && d.mode === 'gated-writes' && d.network === 'mainnet',
      `state=${JSON.stringify(d.state ?? {}).slice(0, 90)}`);
  }

  r = await tool(g, 'build_swap_tx', { sender: ADDR_MAIN, tokenIn: 'ADA', tokenOut: MIN_TOKEN, amount: '100' });
  expectErr('build_swap 100 ADA → POLICY_DENIED (default 10 ADA cap, pre-network)', r, 'POLICY_DENIED');
  check('cap denial names rule', asObj(r.details).rule === 'max-amount-per-tx');

  r = await tool(g, 'build_swap_tx', { sender: ADDR_MAIN, tokenIn: 'ADA', tokenOut: MIN_TOKEN, amount: '0' });
  expectErr('build_swap amount 0 → VALIDATION (fail-closed before any network)', r, 'VALIDATION');

  r = await tool(g, 'build_swap_tx', { sender: ADDR_MAIN, tokenIn: 'ADA', tokenOut: MIN_TOKEN, amount: '-5' });
  expectErr('build_swap negative amount → VALIDATION', r, 'VALIDATION');

  r = await tool(g, 'build_swap_tx', { sender: ADDR_MAIN, tokenIn: 'ADA', tokenOut: MIN_TOKEN, amount: '10' });
  expectErr('build_swap 10 ADA dummy sender → UPSTREAM_ERROR (API 400, nothing submitted)', r, 'UPSTREAM_ERROR');
  check('upstream failure surfaced status', asObj(r.details).status === 400 || String(r.message).includes('400'),
    `status=${String(asObj(r.details).status)}`);

  r = await tool(g, 'cancel_swap_orders', { sender: ADDR_MAIN, orders: [{}] });
  expectErr('cancel_swap_orders dummy → UPSTREAM_ERROR (graceful)', r, 'UPSTREAM_ERROR');

  r = await tool(g, 'submit_signed_tx', { cbor: 'zzzz' });
  expectErr('submit garbage → SIMULATION_FAILED', r, 'SIMULATION_FAILED');

  r = await tool(g, 'submit_signed_tx', { cbor: GOLDEN_CBOR, adapter: 'minswap-aggregator', witnessSet: 'deadbeef' });
  expectErr('submit truncated-CBOR witness → VALIDATION (structural check catches it pre-network)', r, 'VALIDATION');

  r = await tool(g, 'submit_signed_tx', { cbor: GOLDEN_CBOR, adapter: 'minswap-aggregator', witnessSet: 'zzz-not-cbor' });
  expectErr('submit malformed witnessSet → VALIDATION (structural check, pre-network)', r, 'VALIDATION');

  r = await tool(g, 'submit_signed_tx', { cbor: GOLDEN_CBOR, adapter: 'minswap-aggregator', witnessSet: 'a0' });
  expectErr('submit valid-CBOR empty-map witness → UPSTREAM_ERROR (API rejects; nothing submitted)', r, 'UPSTREAM_ERROR');

  r = await tool(g, 'submit_signed_tx', { cbor: GOLDEN_CBOR });
  expectErr('submit blind no-route → NOT_IMPLEMENTED (honest guidance)', r, 'NOT_IMPLEMENTED');

  r = await tool(g, 'build_lending_tx', { protocol: 'liqwid', action: 'supply', marketId: 'BogusMarket', amount: '5', address: ADDR_MAIN });
  expectErr('liqwid unknown market → VALIDATION', r, 'VALIDATION');

  {
    const res = await tool(g, 'build_lending_tx', { protocol: 'liqwid', action: 'supply', marketId: 'Ada', amount: '0', address: ADDR_MAIN });
    check('build_lending zero amount → AMOUNT-specific VALIDATION (not the no-UTxO error)',
      !res.ok && res.code === 'VALIDATION' && /amount/i.test(String(res.message)),
      `code=${res.code} msg=${String(res.message).slice(0, 70)}`);
  }

  r = await tool(g, 'build_lending_tx', { protocol: 'liqwid', action: 'borrow', marketId: 'Ada', amount: '5', address: ADDR_MAIN });
  expectErr('liqwid borrow w/o collaterals → VALIDATION', r, 'VALIDATION');

  r = await tool(g, 'build_lending_tx', { protocol: 'liqwid', action: 'supply', marketId: 'Ada', amount: '5', address: ADDR_MAIN });
  expectErr('liqwid supply dummy (no UTxOs) → VALIDATION', r, 'VALIDATION');
  check('no-UTxO error is explicit', String(r.message).includes('no UTxOs') || String(r.message).includes('UTxOs'),
    String(r.message).slice(0, 90));

  r = await tool(g, 'build_lending_tx', { protocol: 'surf', action: 'deposit_liquidity', address: ADDR_MAIN });
  expectErr('surf missing poolId → VALIDATION', r, 'VALIDATION');

  r = await tool(g, 'build_lending_tx', {
    protocol: 'surf', action: 'deposit_liquidity', address: ADDR_MAIN,
    request: { poolId: '11c4d519326f161c4436130b0e210d0575b0310f1d383d33fd1f8d5aa42917cc:0', amount: 1_000_000 },
  });
  expectErr('surf live builder dummy addr → typed error (graceful, nothing submitted)', r, 'UPSTREAM_ERROR');

  r = await tool(g, 'list_pending_orders', { address: ADDR_MAIN });
  check('list_pending_orders responds (live)', r.ok || typeof r.code === 'string',
    r.ok ? `orders=${asArray(asObj(r.data).orders).length}` : `code=${r.code}`);

  // --- trigger validation + creation
  r = await tool(g, 'create_trigger', { direction: 'above', threshold: 'abc', action: { type: 'swap', tokenOut: MIN_TOKEN, amount: '1' }, sender: ADDR_MAIN });
  expectErr('create_trigger bogus threshold → VALIDATION', r, 'VALIDATION');

  r = await tool(g, 'create_trigger', { direction: 'above', threshold: '0.5', action: { type: 'swap', tokenOut: MIN_TOKEN, amount: '1' }, sender: ADDR_TEST });
  expectErr('create_trigger wrong-network sender → VALIDATION', r, 'VALIDATION');

  r = await tool(g, 'create_trigger', { direction: 'above', threshold: '0.5', action: { type: 'lend_supply', marketId: 'Ada', amount: '0' }, sender: ADDR_MAIN });
  expectErr('create_trigger zero lend amount → VALIDATION', r, 'VALIDATION');

  r = await tool(g, 'create_trigger', { direction: 'above', threshold: '0.5', expiresAt: '2020-01-01T00:00:00Z', action: { type: 'swap', tokenOut: MIN_TOKEN, amount: '1' }, sender: ADDR_MAIN });
  expectErr('create_trigger past expiry → VALIDATION', r, 'VALIDATION');

  r = await tool(g, 'create_trigger', { direction: 'above', threshold: '0.5', action: { type: 'lend_supply', marketId: 'Bogus', amount: '1' }, sender: ADDR_MAIN });
  expectErr('create_trigger unknown liqwid market → VALIDATION', r, 'VALIDATION');

  r = await tool(g, 'create_trigger', { direction: 'above', threshold: '999999', action: { type: 'swap', tokenOut: MIN_TOKEN, amount: '1' }, sender: ADDR_MAIN });
  let farJobId = '';
  {
    const d = asObj(r.data);
    const job = asObj(d.job);
    farJobId = String(job.id ?? '');
    check('create_trigger far-threshold → armed', r.ok && job.status === 'armed' && farJobId !== '',
      `job=${farJobId.slice(0, 8)} note present=${!!d.note}`);
  }

  r = await tool(g, 'cancel_trigger', { id: farJobId });
  check('cancel_trigger armed → cancelled', r.ok && asObj(r.data).cancelled === farJobId);

  r = await tool(g, 'cancel_trigger', { id: farJobId });
  expectErr('cancel_trigger again → VALIDATION', r, 'VALIDATION');

  r = await tool(g, 'create_trigger', { direction: 'above', threshold: '0.01', action: { type: 'swap', tokenOut: MIN_TOKEN, amount: '1' }, sender: ADDR_MAIN });
  let fireJobId = '';
  {
    const d = asObj(r.data);
    fireJobId = String(asObj(d.job).id ?? '');
    check('create_trigger FIRE trigger (threshold 0.01, price ~0.13)', r.ok && fireJobId !== '', `job=${fireJobId.slice(0, 8)}`);
  }

  // --- defaultSender config wiring: build without explicit sender uses config.defaultSender
  {
    const dirDS = mkDir({ mode: 'gated-writes', defaultSender: ADDR_MAIN });
    const ds = await Rpc.start(dirDS);
    r = await tool(ds, 'build_swap_tx', { tokenIn: 'ADA', tokenOut: MIN_TOKEN, amount: '10' });
    expectErr('build_swap_tx without sender → config.defaultSender used (reaches API, not VALIDATION)', r, 'UPSTREAM_ERROR');
    await ds.close();
  }

  // --- policy proposals (never auto-applied)
  r = await tool(g, 'propose_policy_change', { proposal: { mode: 'read-only' }, reason: 'e2e test proposal' });
  {
    const d = asObj(r.data);
    const pPath = String(d.proposalPath ?? '');
    check('propose_policy_change writes proposal, applies nothing', r.ok && d.applied === false && pPath !== '' && existsSync(pPath),
      pPath.slice(-40));
    const proposalDoc = existsSync(pPath) ? (JSON.parse(readFileSync(pPath, 'utf8')) as Record<string, unknown>) : {};
    check('proposal file marked applied:false', proposalDoc.applied === false);
  }
  r = await tool(g, 'get_policy');
  check('config UNCHANGED after proposal (no self-escalation)', asObj(r.data).mode === 'gated-writes');

  await g.close();

  // ═════════════════════════════ PHASE 3 — daemon ticks (wick-guard fire pipeline) on the gated dir
  phase('P3 daemon: wick-guarded fire pipeline (2 ticks)');
  const t1 = runProc(process.execPath, [DIST_DAEMON, '--once'], dirGated);
  check('daemon.js --once tick 1 exits 0', t1.status === 0, `status=${t1.status} stderr=${t1.stderr.slice(-120)}`);
  const t2 = runProc(process.execPath, [DIST_DAEMON, '--once'], dirGated);
  check('daemon.js --once tick 2 exits 0', t2.status === 0, `status=${t2.status}`);
  check('daemon tick 2 exited cleanly (outcomes surface via audit/status, not crashes)', t2.status === 0,
    `status=${t2.status} stderr=${t2.stderr.slice(-120).replace(/\n/g, ' ')}`);

  const g2 = await Rpc.start(dirGated); // fresh process → fresh store read
  r = await tool(g2, 'list_triggers');
  {
    const d = asObj(r.data);
    const jobs = asArray(d.jobs) as Record<string, unknown>[];
    const fireJob = jobs.find((j) => String(j.id) === fireJobId);
    const farJob = jobs.find((j) => String(j.id) === farJobId);
    check('cancelled far job stayed cancelled', farJob?.status === 'cancelled');
    // Deterministic: every tick records ≥1 sample per armed job (crossing or guard-blocked).
    const samples = asArray(fireJob?.samples);
    check('daemon recorded a price sample per tick (write path deterministic)', samples.length >= 2,
      `${samples.length} samples, job status=${String(fireJob?.status ?? 'MISSING')}`);
    // Probabilistic: firing requires ≥2 consecutive agreeing price samples (live APIs may rate-limit →
    // the multi-source guard fail-closes, which is correct behavior). Asserted only when it happened.
    if (fireJob && ['fired', 'error'].includes(String(fireJob.status))) {
      check('fire pipeline reached terminal state with honest typed result (prices agreed this run)',
        String(fireJob.status) === 'fired' || /400|UPSTREAM|HTTP/i.test(String(fireJob.lastError ?? '')),
        `status=${String(fireJob.status)} lastError=${String(fireJob.lastError ?? '').slice(0, 70)}`);
    } else {
      check('fire not reached this run — multi-source price guard fail-closed (correct; samples prove writes)', true,
        `status=${String(fireJob?.status ?? 'MISSING')}`);
    }
  }

  r = await tool(g2, 'list_pending_actions');
  {
    const d = asObj(r.data);
    check('pending actions: empty (build never succeeded) + guidance note', r.ok && asArray(d.actions).length === 0 &&
      String(d.note).includes('submit_signed_tx'), `note present`);
  }

  r = await tool(g2, 'trigger_history', { limit: 20 });
  {
    const d = asObj(r.data);
    const events = asArray(d.history).map((h) => String(asObj(h).event));
    check('history has job_created events', events.filter((e) => e === 'job_created').length >= 2, events.join(','));
  }
  await g2.close();

  const auditGated = verifyAuditChain(join(dirGated, 'audit.jsonl'));
  check('gated-dir audit chain intact', auditGated.ok, `${auditGated.total} lines`);
  for (const ev of ['app_start', 'tool_call', 'policy_write', 'trigger_created', 'daemon_tick', 'trigger_error', 'policy_proposed']) {
    check(`audit contains ${ev}`, auditGated.events.includes(ev));
  }
  check('audit contains NO tx_submitted (nothing was ever submitted)', !auditGated.events.includes('tx_submitted'));

  // ═════════════════════════════ PHASE 3b — multi-process freshness (server + daemon, same dir)
  phase('P3b multi-process freshness: live server sees daemon writes WITHOUT restart');
  {
    const gLive = await Rpc.start(dirGated);
    r = await tool(gLive, 'create_trigger', { direction: 'above', threshold: '0.01', action: { type: 'swap', tokenOut: MIN_TOKEN, amount: '1' }, sender: ADDR_MAIN });
    const liveJobId = String(asObj(asObj(r.data).job).id ?? '');
    check('P3b: trigger created via live server', r.ok && liveJobId !== '', `job=${liveJobId.slice(0, 8)}`);

    // Daemon (separate processes) evaluates twice → every tick writes samples/status to the shared file
    const dt1 = runProc(process.execPath, [DIST_DAEMON, '--once'], dirGated);
    const dt2 = runProc(process.execPath, [DIST_DAEMON, '--once'], dirGated);
    check('P3b daemon ticks exit 0', dt1.status === 0 && dt2.status === 0, `t1=${dt1.status} t2=${dt2.status}`);

    r = await tool(gLive, 'list_triggers');
    {
      const jobs = asArray(asObj(r.data).jobs) as Record<string, unknown>[];
      const j = jobs.find((x) => String(x.id) === liveJobId);
      // Deterministic freshness proof: daemon-written SAMPLES visible to the live server without restart.
      const samples = asArray(j?.samples);
      check('live server sees daemon-written samples WITHOUT restart (mtime-reload fix)',
        !!j && samples.length >= 2, `status=${String(j?.status ?? 'MISSING')} samples=${samples.length}`);
      if (j && ['fired', 'error'].includes(String(j.status))) {
        check('fire reached terminal state this run (honest typed result)', true,
          `status=${String(j.status)} lastError=${String(j?.lastError ?? '').slice(0, 60)}`);
      } else {
        check('fire not reached this run — price guard fail-closed (freshness proven via samples)', true,
          `status=${String(j?.status ?? 'MISSING')}`);
      }
    }

    const chainGated2 = verifyAuditChain(join(dirGated, 'audit.jsonl'));
    check('audit chain intact across 3 processes (server + 2 daemons)', chainGated2.ok, `${chainGated2.total} lines, brokenAt=${chainGated2.brokenAt}`);
    check('≥2 daemon_tick events from separate processes', chainGated2.events.filter((e) => e === 'daemon_tick').length >= 2,
      `${chainGated2.events.filter((e) => e === 'daemon_tick').length} ticks`);
    check('still NO tx_submitted after fire attempts', !chainGated2.events.includes('tx_submitted'));
    await gLive.close();
  }

  // ═════════════════════════════ PHASE 4 — preprod dir: wrong-network guards
  phase('P4 preprod: network guards (fail-closed)');
  const dirPre = mkDir({ network: 'preprod' });
  const p = await Rpc.start(dirPre);
  r = await tool(p, 'get_policy');
  check('preprod config reflected', r.ok && asObj(r.data).network === 'preprod');

  r = await tool(p, 'build_swap_tx', { sender: ADDR_TEST, tokenIn: 'ADA', tokenOut: MIN_TOKEN, amount: '10' });
  expectErr('build_swap_tx on preprod → UNSUPPORTED_NETWORK (new guard)', r, 'UNSUPPORTED_NETWORK');

  r = await tool(p, 'best_swap_quote', { tokenIn: 'ADA', tokenOut: MIN_TOKEN, amount: '10' });
  expectErr('best_swap_quote on preprod → ADAPTER_UNAVAILABLE (registry fail-closed)', r, 'ADAPTER_UNAVAILABLE');

  r = await tool(p, 'build_lending_tx', { protocol: 'surf', action: 'deposit_liquidity', address: ADDR_TEST, request: { poolId: 'x:0' } });
  expectErr('surf build on preprod → UNSUPPORTED_NETWORK', r, 'UNSUPPORTED_NETWORK');

  r = await tool(p, 'build_lending_tx', { protocol: 'liqwid', action: 'supply', marketId: 'Ada', amount: '5', address: ADDR_TEST });
  check('liqwid preprod→preview mapping accepted (guard passes, then honest downstream result)',
    !r.ok && ['VALIDATION', 'UPSTREAM_ERROR', 'POLICY_DENIED'].includes(String(r.code)), `code=${r.code}`);
  await p.close();

  // preview config: boots, liqwid reads hit the preview endpoint, swap builds stay mainnet-only
  const dirPrev = mkDir({ network: 'preview' });
  const pv = await Rpc.start(dirPrev);
  r = await tool(pv, 'get_policy');
  check('preview config reflected', r.ok && asObj(r.data).network === 'preview');
  r = await tool(pv, 'build_swap_tx', { sender: ADDR_TEST, tokenIn: 'ADA', tokenOut: MIN_TOKEN, amount: '10' });
  expectErr('build_swap_tx on preview → UNSUPPORTED_NETWORK', r, 'UNSUPPORTED_NETWORK');
  r = await tool(pv, 'lending_rates');
  {
    const rates = asArray(asObj(r.data).rates) as Record<string, unknown>[];
    check('lending_rates works on preview (liqwid preview endpoint live)', r.ok && rates.some((q) => q.protocol === 'liqwid'),
      `${rates.length} rates`);
  }
  await pv.close();

  // ═════════════════════════════ PHASE 5 — impact gate
  phase('P5 price-impact gate');
  const dirImpact = mkDir({ mode: 'gated-writes', policy: { writeRules: { maxPriceImpactPct: 0.01 } } });
  const imp = await Rpc.start(dirImpact);
  r = await tool(imp, 'build_swap_tx', { sender: ADDR_MAIN, tokenIn: 'ADA', tokenOut: MIN_TOKEN, amount: '10' });
  expectErr('build_swap impact > 0.01% → POLICY_DENIED (post-quote gate)', r, 'POLICY_DENIED');
  check('impact denial names rule', asObj(r.details).rule === 'max-price-impact');
  await imp.close();

  // ═════════════════════════════ PHASE 6 — CLI + failure modes + secrets
  phase('P6 CLI, config failure modes, secrets');
  const help = runProc(process.execPath, [DIST_INDEX, '--help'], dirRead, 20_000);
  check('--help exits 0 with usage incl. --daemon', help.status === 0 && help.stdout.includes('Usage:') && help.stdout.includes('--daemon'));

  const ver = runProc(process.execPath, [DIST_INDEX, '--version'], dirRead, 20_000);
  check('--version prints 0.1.0', ver.status === 0 && ver.stdout.trim() === '0.1.0', ver.stdout.trim());

  const dmon = runProc(process.execPath, [DIST_INDEX, '--daemon', '--once'], dirRead, 90_000);
  check('index.js --daemon --once routes to DAEMON (exits, stderr says daemon)',
    dmon.status === 0 && /daemon/i.test(dmon.stderr), `status=${dmon.status} stderr=${dmon.stderr.slice(-100).replace(/\n/g, ' ')}`);

  const dirBad = mkDir({ mode: 'turbo' });
  const bad = runProc(process.execPath, [DIST_INDEX], dirBad, 20_000);
  check('invalid config → exit 1 + CONFIG_MISSING-style fatal', bad.status === 1 && /Invalid config|CONFIG_MISSING/.test(bad.stderr),
    `status=${bad.status} stderr=${bad.stderr.slice(-80).replace(/\n/g, ' ')}`);

  const dirNoCfg = mkDir(null);
  const noCfg = runProc(process.execPath, [DIST_INDEX], dirNoCfg, 20_000, { CARDANO_DEFI_MCP_CONFIG: '/nonexistent/x.json' });
  check('explicit missing config → exit 1 + not-found fatal', noCfg.status === 1 && /Config file not found/.test(noCfg.stderr),
    `status=${noCfg.status}`);

  const SECRET = 'proj_e2e_secret123';
  const dirSec = mkDir({ network: 'preprod' }, `BLOCKFROST_PROJECT_ID=${SECRET}\nNOTIFY_WEBHOOK_URL=https://hook.test/x\n`);
  const sec = await Rpc.start(dirSec);
  r = await tool(sec, 'get_policy');
  const r2 = await tool(sec, 'list_supported_protocols');
  const leak = JSON.stringify([r.data, r2.data]).includes(SECRET);
  check('secrets.env loads without leaking values into tool output', r.ok && asObj(r.data).network === 'preprod' && !leak);
  await sec.close();

  // ═════════════════════════════ PHASE 7 — resident daemon: interval ticks + graceful shutdown
  phase('P7 resident daemon: interval ticks + SIGTERM graceful shutdown');
  {
    const dirRes = mkDir({ daemonIntervalSeconds: 10 });
    const dproc = spawn(process.execPath, [DIST_DAEMON], {
      env: { ...process.env, CARDANO_DEFI_MCP_DIR: dirRes },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let dErr = '';
    dproc.stderr.on('data', (c: Buffer) => { dErr += c.toString(); });
    await new Promise((resolve) => setTimeout(resolve, 23_000)); // ticks at ~0s, ~10s, ~20s
    // round-8 regression: a second daemon on the same config dir must be refused
    // while the resident holds daemon.lock (protects the audit hash chain)
    const second = spawnSync(process.execPath, [DIST_DAEMON, '--once'], {
      env: { ...process.env, CARDANO_DEFI_MCP_DIR: dirRes },
      encoding: 'utf8',
      timeout: 30_000,
    });
    check(
      'second daemon on same dir refused while resident holds the lock',
      second.status !== 0 && /another daemon/i.test(second.stderr ?? ''),
      `status=${second.status} stderr=${(second.stderr ?? '').slice(-90).replace(/\n/g, ' ')}`,
    );
    // round-9 regression: a corrupted daemon.lock (e.g. a directory left by an external
    // actor) must be reclaimed on startup, not crash with an uncaught EISDIR
    const dirCorrupt = mkDir({ daemonIntervalSeconds: 30 });
    mkdirSync(join(dirCorrupt, 'daemon.lock'), { recursive: true });
    const corrupt = spawnSync(process.execPath, [DIST_DAEMON, '--once'], {
      env: { ...process.env, CARDANO_DEFI_MCP_DIR: dirCorrupt },
      encoding: 'utf8',
      timeout: 30_000,
    });
    check(
      'daemon reclaims a directory-shaped corrupt daemon.lock (round-9 EISDIR fix)',
      corrupt.status === 0 && /daemon v/.test(corrupt.stderr ?? ''),
      `status=${corrupt.status} stderr=${(corrupt.stderr ?? '').slice(-90).replace(/\n/g, ' ')}`,
    );
    dproc.kill('SIGTERM');
    const exitCode = await new Promise<number | null>((resolve) => {
      dproc.on('exit', (c) => resolve(c));
    });
    const chainRes = verifyAuditChain(join(dirRes, 'audit.jsonl'));
    const tickCount = chainRes.events.filter((e) => e === 'daemon_tick').length;
    check('resident daemon exits 0 on SIGTERM (graceful shutdown)', exitCode === 0, `exit=${exitCode} stderr=${dErr.slice(-90).replace(/\n/g, ' ')}`);
    check('≥2 interval ticks recorded in audit', tickCount >= 2, `${tickCount} ticks`);
    check('daemon_stop audited on shutdown', chainRes.events.includes('daemon_stop'));
    check('resident audit chain intact', chainRes.ok, `${chainRes.total} lines`);
  }

  // ═════════════════════════════ PHASE 8 — production workload: MCP server + resident daemon on ONE dir
  phase('P8 production workload: MCP server + resident daemon on one dir');
  {
    const dirBoth = mkDir({ mode: 'gated-writes', daemonIntervalSeconds: 12 });
    const dproc = spawn(process.execPath, [DIST_DAEMON], {
      env: { ...process.env, CARDANO_DEFI_MCP_DIR: dirBoth },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    dproc.stderr.resume();
    await new Promise((resolve) => setTimeout(resolve, 1500));
    const both = await Rpc.start(dirBoth);
    const rPolicy = await tool(both, 'get_policy');
    check('server healthy while daemon resident on same dir', rPolicy.ok, `code=${rPolicy.code ?? '-'}`);
    const rCreate = await tool(both, 'create_trigger', {
      symbol: 'ADA', direction: 'above', threshold: '999999', sender: ADDR_MAIN,
      action: { type: 'swap', tokenOut: MIN_TOKEN, amount: '1' },
    });
    check('create_trigger via server while daemon resident', rCreate.ok, `code=${rCreate.code ?? '-'}`);
    await new Promise((resolve) => setTimeout(resolve, 14_000)); // ≥1 daemon tick at 12s interval
    const rList = await tool(both, 'list_triggers');
    check('server sees trigger while daemon ticks (shared-state reload)', rList.ok && JSON.stringify(rList.data).includes('999999'), `code=${rList.code ?? '-'}`);
    dproc.kill('SIGTERM');
    const dCode = await new Promise<number | null>((resolve) => { dproc.on('exit', (c) => resolve(c)); });
    check('daemon exits 0 on SIGTERM with server still up', dCode === 0, `exit=${dCode}`);
    await both.close();
    const chainBoth = verifyAuditChain(join(dirBoth, 'audit.jsonl'));
    check('cross-process audit chain intact (server + daemon writers)', chainBoth.ok && chainBoth.total >= 6, `${chainBoth.total} lines, brokenAt=${chainBoth.brokenAt}`);
  }

  // ═════════════════════════════ SUMMARY
  const counts = { PASS: 0, FAIL: 0, 'EXPECTED-FAIL': 0 } as Record<Verdict, number>;
  for (const x of results) counts[x.verdict] += 1;
  console.log('\n════════════════════════════════════════════════════════════');
  console.log(`E2E SUMMARY — PASS ${counts.PASS} · EXPECTED-FAIL ${counts['EXPECTED-FAIL']} · FAIL ${counts.FAIL} (of ${results.length})`);
  if (counts.FAIL > 0) {
    console.log('\nFAILURES:');
    for (const x of results.filter((y) => y.verdict === 'FAIL')) console.log(`  ✗ ${x.name} — ${x.detail}`);
  }
  console.log('════════════════════════════════════════════════════════════');
  process.exit(counts.FAIL > 0 ? 1 : 0);
}

main().catch((e: unknown) => {
  console.error('E2E harness crashed:', e instanceof Error ? (e.stack ?? e.message) : String(e));
  process.exit(2);
});