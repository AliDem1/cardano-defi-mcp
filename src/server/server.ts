/** MCP server factory (docs/03 §1–2). */
import { McpServer } from '@modelcontextprotocol/server';
import type { AppDeps } from '../app.js';
import { registerAllTools } from './tools.js';

export const SERVER_NAME = 'cardano-defi-mcp';
export const SERVER_VERSION = '0.1.1';

export function createServer(deps: AppDeps): McpServer {
  const server = new McpServer({ name: SERVER_NAME, version: SERVER_VERSION });
  registerAllTools(server, deps);
  return server;
}