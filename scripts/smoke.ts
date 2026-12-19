/**
 * Smoke test — speaks raw JSON-RPC over stdio to the built server (dist/index.js):
 * initialize → initialized → tools/list → tools/call(get_policy) → tools/call(protocol_health? no — network-free only).
 * Network-free calls only, so this is deterministic in CI: get_policy + list_supported_protocols.
 *
 * Usage: npm run build && npm run smoke
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

interface RpcResponse { id?: number; result?: unknown; error?: { code?: number; message?: string } }

function rpc(id: number, method: string, params: Record<string, unknown>): string {
  return JSON.stringify({ jsonrpc: '2.0', id, method, params });
}
function notification(method: string, params: Record<string, unknown>): string {
  return JSON.stringify({ jsonrpc: '2.0', method, params });
}

async function main(): Promise<void> {
  // isolated config dir with a gated-writes config so get_policy shows non-default state
  const dir = mkdtempSync(join(tmpdir(), 'cdmcp-smoke-'));
  writeFileSync(join(dir, 'config.json'), JSON.stringify({ network: 'mainnet', mode: 'gated-writes' }));

  const child = spawn(process.execPath, ['dist/index.js'], {
    env: { ...process.env, CARDANO_DEFI_MCP_DIR: dir },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let stderr = '';
  child.stderr.on('data', (d) => { stderr += String(d); });

  const pending = new Map<number, (r: RpcResponse) => void>();
  let buffer = '';
  child.stdout.on('data', (d) => {
    buffer += String(d);
    let idx: number;
    while ((idx = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, idx).trim();
      buffer = buffer.slice(idx + 1);
      if (!line) continue;
      try {
        const msg = JSON.parse(line) as RpcResponse;
        if (msg.id !== undefined && pending.has(msg.id)) {
          pending.get(msg.id)!(msg);
          pending.delete(msg.id);
        }
      } catch {
        /* ignore non-JSON lines */
      }
    }
  });

  const send = (line: string): void => { child.stdin.write(line + '\n'); };
  const call = (id: number, method: string, params: Record<string, unknown>, timeoutMs = 20_000): Promise<RpcResponse> =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`timeout waiting for ${method} (id=${id}); stderr: ${stderr.slice(-400)}`)), timeoutMs);
      pending.set(id, (r) => { clearTimeout(timer); resolve(r); });
      send(rpc(id, method, params));
    });

  const fail = (msg: string): never => {
    console.error(`SMOKE FAIL: ${msg}\nstderr: ${stderr.slice(-800)}`);
    child.kill();
    process.exit(1);
  };

  try {
    // initialize (try current spec version, fall back to legacy)
    let init = await call(1, 'initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'smoke', version: '0.0.1' },
    });
    if (init.error) {
      init = await call(2, 'initialize', {
        protocolVersion: '2026-07-28',
        capabilities: {},
        clientInfo: { name: 'smoke', version: '0.0.1' },
      });
    }
    if (init.error || !init.result) fail(`initialize failed: ${JSON.stringify(init.error ?? init)}`);
    const serverInfo = (init.result as { serverInfo?: { name?: string; version?: string }; protocolVersion?: string });
    console.log(`initialize OK — server=${serverInfo.serverInfo?.name} v${serverInfo.serverInfo?.version}, protocol=${serverInfo.protocolVersion}`);
    send(notification('notifications/initialized', {}));

    // tools/list
    const list = await call(3, 'tools/list', {});
    if (list.error || !list.result) fail(`tools/list failed: ${JSON.stringify(list.error)}`);
    const tools = (list.result as { tools?: { name: string; annotations?: Record<string, boolean> }[] }).tools ?? [];
    const names = tools.map((t) => t.name);
    console.log(`tools/list OK — ${tools.length} tools`);
    const expected = [
      'protocol_health', 'list_supported_protocols', 'token_search', 'token_price', 'ada_price',
      'pool_stats', 'lending_rates', 'best_swap_quote', 'wallet_balances', 'protocol_positions',
      'portfolio_summary', 'market_overview', 'explain_transaction', 'simulate_transaction',
      'build_swap_tx', 'build_lending_tx', 'submit_signed_tx', 'list_pending_orders', 'cancel_swap_orders',
      'create_trigger', 'list_triggers', 'cancel_trigger', 'trigger_history', 'list_pending_actions',
      'get_policy', 'propose_policy_change',
    ];
    const missing = expected.filter((n) => !names.includes(n));
    if (missing.length > 0) fail(`missing tools: ${missing.join(', ')}`);
    const unannotated = tools.filter((t) => !t.annotations || typeof t.annotations.readOnlyHint !== 'boolean').map((t) => t.name);
    if (unannotated.length > 0) fail(`tools without proper annotations: ${unannotated.join(', ')}`);

    // network-free tool calls
    const policy = await call(4, 'tools/call', { name: 'get_policy', arguments: {} });
    if (policy.error) fail(`get_policy error: ${JSON.stringify(policy.error)}`);
    const policyText = JSON.stringify((policy.result as { content?: { text?: string }[] })?.content?.[0]?.text ?? '');
    if (!policyText.includes('gated-writes')) fail(`get_policy did not reflect config (mode missing): ${policyText.slice(0, 200)}`);
    console.log('get_policy OK — reflects isolated config (gated-writes)');

    const supported = await call(5, 'tools/call', { name: 'list_supported_protocols', arguments: {} });
    if (supported.error) fail(`list_supported_protocols error: ${JSON.stringify(supported.error)}`);
    const supportedText = JSON.stringify((supported.result as { content?: { text?: string }[] })?.content?.[0]?.text ?? '');
    for (const id of ['minswap-aggregator', 'liqwid', 'surf', 'indigo', 'chain', 'dexhunter', 'fluidtokens']) {
      if (!supportedText.includes(id)) fail(`list_supported_protocols missing adapter ${id}`);
    }
    console.log('list_supported_protocols OK — all adapters listed');

    // error shape: invalid tool call must return structured isError, not crash
    const bad = await call(6, 'tools/call', { name: 'explain_transaction', arguments: { cbor: 'zzzz-not-hex' } });
    const badResult = bad.result as { isError?: boolean; content?: { text?: string }[] } | undefined;
    if (!badResult?.isError) fail('invalid input did not produce isError result');
    if (!JSON.stringify(badResult).includes('VALIDATION')) fail('error result lacks VALIDATION code');
    console.log('error-shape OK — invalid input → structured isError + VALIDATION code');

    console.log('\nSMOKE PASS');
    child.kill();
    process.exit(0);
  } catch (e) {
    fail(String(e));
  }
}

main();