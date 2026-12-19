#!/usr/bin/env node
/**
 * cardano-defi-mcp — stdio entrypoint.
 * The agent proposes, you sign: this server builds unsigned transactions and
 * never holds keys in the default (handoff) mode.
 */
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio';
import { createApp } from './app.js';
import { createServer, SERVER_NAME, SERVER_VERSION } from './server/server.js';

function usage(): string {
  return `${SERVER_NAME} v${SERVER_VERSION}

Usage:
  cardano-defi-mcp            start the MCP server on stdio (default for MCP clients)
  cardano-defi-mcp --daemon   run the trigger daemon (price conditions → pending actions)
  cardano-defi-mcp --daemon --once   run a single daemon tick and exit
  cardano-defi-mcp --help     this text
  cardano-defi-mcp --version  version

Config: ~/.cardano-defi-mcp/config.json (see README). Secrets: secrets.env (0600).
Env overrides: CARDANO_DEFI_MCP_DIR, CARDANO_DEFI_MCP_CONFIG.
`;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args.includes('--help') || args.includes('-h')) {
    process.stdout.write(usage());
    return;
  }
  if (args.includes('--version') || args.includes('-v')) {
    process.stdout.write(`${SERVER_VERSION}\n`);
    return;
  }
  if (args.includes('--daemon')) {
    // Trigger daemon entry (docs/03 §7): resident tick loop, or single tick with --once.
    const { runDaemon } = await import('./daemon.js');
    await runDaemon();
    return;
  }
  const deps = createApp();
  const server = createServer(deps);
  const transport = new StdioServerTransport();
  await server.connect(transport);
  // stdout is reserved for JSON-RPC — diagnostics go to stderr only.
  process.stderr.write(
    `${SERVER_NAME} v${SERVER_VERSION} ready — network=${deps.cfg.network} mode=${deps.cfg.mode} dir=${deps.loaded.dir}\n`,
  );
}

main().catch((e: unknown) => {
  process.stderr.write(`fatal: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}\n`);
  process.exit(1);
});