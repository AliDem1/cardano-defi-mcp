/**
 * MCP client-SDK integration — proves a STANDARD MCP client library
 * (@modelcontextprotocol/client, the same family Claude/Cursor use) can
 * handshake with our server, list the catalog, call tools, and survive
 * tool-level errors. Skipped automatically when dist/ isn't built.
 */
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { addressBytes, cborHex, hash32 } from '../helpers.js';

const DIST = join(process.cwd(), 'dist', 'index.js');
const hasDist = existsSync(DIST);

describe.skipIf(!hasDist)('MCP client SDK integration (@modelcontextprotocol/client v2)', () => {
  let client: Client | undefined;
  const dir = mkdtempSync(join(tmpdir(), 'cdmcp-client-'));

  beforeAll(async () => {
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [DIST],
      env: { CARDANO_DEFI_MCP_DIR: dir },
    });
    client = new Client({ name: 'client-sdk-integration-test', version: '0.1.0' });
    await client.connect(transport);
  }, 60_000);

  afterAll(async () => {
    await client?.close().catch(() => undefined);
  });

  it('handshake succeeds and exposes the 26-tool catalog', async () => {
    const res = await client!.listTools();
    expect(res.tools.length).toBe(26);
    const names = res.tools.map((t) => t.name);
    for (const n of ['get_policy', 'best_swap_quote', 'build_swap_tx', 'explain_transaction', 'create_trigger']) {
      expect(names, `missing tool ${n}`).toContain(n);
    }
  }, 30_000);

  it('calls get_policy and reads the zero-config defaults', async () => {
    const res = await client!.callTool({ name: 'get_policy', arguments: {} });
    expect(res.isError ?? false).toBe(false);
    const text = JSON.stringify(res.content);
    expect(text).toContain('read-only');
    expect(text).toContain('mainnet');
  }, 30_000);

  it('calls explain_transaction on a golden tx (BigInt amounts intact)', async () => {
    const hex = cborHex([[[hash32(0x11), 0n]], [[addressBytes(0x00), 1_000_000n]], 170_000n, null]);
    const res = await client!.callTool({ name: 'explain_transaction', arguments: { cbor: hex } });
    expect(res.isError ?? false).toBe(false);
    const text = JSON.stringify(res.content);
    expect(text).toContain('0.17'); // fee 170000 lovelace → 0.17 ADA
    expect(text).toContain('bare-body');
  }, 30_000);

  it('tool-level errors return isError results WITHOUT breaking the protocol', async () => {
    const bad = await client!.callTool({ name: 'explain_transaction', arguments: { cbor: 'zzzz' } });
    expect(bad.isError).toBe(true);
    expect(JSON.stringify(bad.content)).toContain('VALIDATION');
    // server still healthy:
    const good = await client!.callTool({ name: 'get_policy', arguments: {} });
    expect(good.isError ?? false).toBe(false);
  }, 30_000);

  it('write tools are policy-denied under read-only config (protocol stays healthy)', async () => {
    const res = await client!.callTool({
      name: 'build_swap_tx',
      arguments: { tokenIn: 'ADA', tokenOut: '29d222ce763455e3d7a09a665ce554f00ac89d2e99a1a83d267170c64d494e', amount: '10', sender: 'addr1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqfx49jf' },
    });
    expect(res.isError).toBe(true);
    expect(JSON.stringify(res.content)).toContain('POLICY_DENIED');
  }, 30_000);
});