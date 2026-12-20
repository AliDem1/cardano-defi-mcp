/**
 * Configuration: ~/.cardano-defi-mcp/config.json + secrets.env (0600 recommended).
 * Zero-config boot uses safe defaults: mainnet, read-only mode (docs/04 §3).
 * Override dir with CARDANO_DEFI_MCP_DIR (used by tests), explicit file with
 * CARDANO_DEFI_MCP_CONFIG.
 */
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import { PolicySchema } from '../policy/defaults.js';
import { TypedError } from './errors.js';

export const AppConfigSchema = z.object({
  network: z.enum(['mainnet', 'preprod', 'preview']).default('mainnet'),
  mode: z.enum(['read-only', 'gated-writes']).default('read-only'),
  /** Default sender address for builds/triggers (bech32). Tools may override per call. */
  defaultSender: z.string().optional(),
  policy: PolicySchema.prefault({}),
  /** Per-adapter override: 'allow' | 'deny' | 'auto' (auto = follow mode). */
  adapters: z.record(z.string(), z.enum(['allow', 'deny', 'auto'])).default({}),
  cacheTtlSeconds: z.number().int().min(0).max(3600).default(60),
  daemonIntervalSeconds: z.number().int().min(10).max(3600).default(60),
  notifier: z
    .object({
      /** Optional webhook (POST JSON) for trigger-fired / pending-action notifications. */
      webhookUrl: z.string().optional(),
    })
    .default({}),
});

export type AppConfig = z.input<typeof AppConfigSchema>;
export type ResolvedConfig = z.output<typeof AppConfigSchema>;

export interface LoadedConfig {
  config: ResolvedConfig;
  secrets: Record<string, string>;
  dir: string;
  path: string | null;
}

export function resolveConfigDir(): string {
  return process.env.CARDANO_DEFI_MCP_DIR ?? join(homedir(), '.cardano-defi-mcp');
}

export function ensureConfigDir(dir: string): string {
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  return dir;
}

function parseEnvFile(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split('\n')) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const i = t.indexOf('=');
    if (i <= 0) continue;
    const k = t.slice(0, i).trim();
    let v = t.slice(i + 1).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    if (v) out[k] = v;
  }
  return out;
}

const SECRET_KEYS = [
  'DEXHUNTER_PARTNER_ID',
  'FLUIDTOKENS_API_KEY',
  'NEXUS_API_KEY',
  'BLOCKFROST_PROJECT_ID',
  'NOTIFY_WEBHOOK_URL',
] as const;

/** Read + parse a config file; JSON syntax errors get the same typed, friendly error as schema errors. */
function readJsonConfig(path: string): Record<string, unknown> {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
  } catch (e) {
    throw new TypedError('CONFIG_MISSING', `Invalid config (${path}): ${(e as Error).message}`);
  }
}

export function loadConfig(opts: { dir?: string } = {}): LoadedConfig {
  const dir = opts.dir ?? resolveConfigDir();
  const explicitPath = process.env.CARDANO_DEFI_MCP_CONFIG;
  const defaultPath = join(dir, 'config.json');

  let raw: Record<string, unknown> = {};
  let usedPath: string | null = null;
  if (explicitPath) {
    if (!existsSync(explicitPath)) {
      throw new TypedError('CONFIG_MISSING', `Config file not found: ${explicitPath}`);
    }
    usedPath = explicitPath;
    raw = readJsonConfig(explicitPath);
  } else if (existsSync(defaultPath)) {
    usedPath = defaultPath;
    raw = readJsonConfig(defaultPath);
  }

  let config: ResolvedConfig;
  try {
    config = AppConfigSchema.parse(raw);
  } catch (e) {
    throw new TypedError('CONFIG_MISSING', `Invalid config${usedPath ? ` (${usedPath})` : ''}: ${(e as Error).message}`);
  }

  const secrets: Record<string, string> = {};
  const secretsPath = join(dir, 'secrets.env');
  if (existsSync(secretsPath)) Object.assign(secrets, parseEnvFile(readFileSync(secretsPath, 'utf8')));
  for (const k of SECRET_KEYS) {
    if (process.env[k]) secrets[k] = process.env[k] as string;
  }
  if (secrets.NOTIFY_WEBHOOK_URL && !config.notifier.webhookUrl) {
    config = { ...config, notifier: { ...config.notifier, webhookUrl: secrets.NOTIFY_WEBHOOK_URL } };
  }

  return { config, secrets, dir, path: usedPath };
}

/** Secret values to hand to the HTTP redactor. */
export function secretValues(secrets: Record<string, string>): string[] {
  return Object.values(secrets).filter((v) => v && v.length > 3);
}