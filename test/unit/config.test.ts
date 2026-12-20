import { afterEach, describe, expect, it } from 'vitest';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadConfig, secretValues } from '../../src/util/config.js';
import { TypedError } from '../../src/util/errors.js';
import { cleanupTmpDirs, tmpDir } from '../helpers.js';

afterEach(() => {
  cleanupTmpDirs();
  delete process.env.CARDANO_DEFI_MCP_CONFIG;
  delete process.env.BLOCKFROST_PROJECT_ID;
  delete process.env.NOTIFY_WEBHOOK_URL;
});

describe('loadConfig — defaults are safe (docs/04 §3)', () => {
  it('zero-config boot: mainnet + read-only + conservative policy', () => {
    const { config, path } = loadConfig({ dir: tmpDir('cdmcp-cfg-') });
    expect(path).toBeNull();
    expect(config.network).toBe('mainnet');
    expect(config.mode).toBe('read-only');
    expect(config.cacheTtlSeconds).toBe(60);
    expect(config.adapters).toEqual({});
    expect(config.policy.writeRules.txExpirySeconds).toBe(900);
    expect(config.policy.writeRules.maxPriceImpactPct).toBe(5);
    expect(config.policy.writeRules.minSlippageBps).toBe(0);
    expect(config.policy.writeRules.requireSimulation).toBe(true);
    expect(config.policy.triggerRules.minPriceSources).toBe(2);
    expect(config.policy.triggerRules.consecutiveSamplesRequired).toBe(2);
  });

  it('parses config.json and still prefaults policy fields', () => {
    const dir = tmpDir('cdmcp-cfg-');
    writeFileSync(
      join(dir, 'config.json'),
      JSON.stringify({ network: 'preprod', mode: 'gated-writes', defaultSender: 'addr1x', cacheTtlSeconds: 5 }),
    );
    const { config, path } = loadConfig({ dir });
    expect(path).toBe(join(dir, 'config.json'));
    expect(config.network).toBe('preprod');
    expect(config.mode).toBe('gated-writes');
    expect(config.defaultSender).toBe('addr1x');
    expect(config.cacheTtlSeconds).toBe(5);
    expect(config.policy.writeRules.txExpirySeconds).toBe(900); // prefault still applied
  });

  it('invalid config → CONFIG_MISSING', () => {
    const dir = tmpDir('cdmcp-cfg-');
    writeFileSync(join(dir, 'config.json'), JSON.stringify({ mode: 'turbo' }));
    try {
      loadConfig({ dir });
      expect.unreachable('invalid config should throw');
    } catch (e) {
      expect(e).toBeInstanceOf(TypedError);
      expect((e as TypedError).code).toBe('CONFIG_MISSING');
    }
  });

  it('JSON syntax error in config.json → CONFIG_MISSING (typed, not raw SyntaxError)', () => {
    const dir = tmpDir('cdmcp-cfg-');
    writeFileSync(join(dir, 'config.json'), '{invalid json');
    try {
      loadConfig({ dir });
      expect.unreachable('syntax-error config should throw');
    } catch (e) {
      expect(e).toBeInstanceOf(TypedError);
      expect((e as TypedError).code).toBe('CONFIG_MISSING');
      expect((e as TypedError).message).toContain('Invalid config');
    }
  });

  it('explicit missing config path → CONFIG_MISSING', () => {
    process.env.CARDANO_DEFI_MCP_CONFIG = join(tmpDir('cdmcp-cfg-'), 'nope.json');
    expect(() => loadConfig()).toThrow(/Config file not found/);
  });
});

describe('loadConfig — secrets', () => {
  it('reads secrets.env, applies env overrides, wires notifier webhook', () => {
    const dir = tmpDir('cdmcp-cfg-');
    writeFileSync(
      join(dir, 'secrets.env'),
      '# comment line\nDEXHUNTER_PARTNER_ID="dh-123"\nFLUIDTOKENS_API_KEY=fk456\nSHORT=ab\n',
    );
    process.env.BLOCKFROST_PROJECT_ID = 'envkey';
    process.env.NOTIFY_WEBHOOK_URL = 'https://hook.test/x';
    const { config, secrets } = loadConfig({ dir });
    expect(secrets.DEXHUNTER_PARTNER_ID).toBe('dh-123'); // quotes stripped
    expect(secrets.FLUIDTOKENS_API_KEY).toBe('fk456');
    expect(secrets.BLOCKFROST_PROJECT_ID).toBe('envkey'); // env wins
    expect(config.notifier.webhookUrl).toBe('https://hook.test/x');
    const vals = secretValues(secrets);
    expect(vals).toContain('dh-123');
    expect(vals).not.toContain('ab'); // ≤3 chars filtered out of redaction list
  });
});