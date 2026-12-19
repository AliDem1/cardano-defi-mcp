/**
 * App dependency factory — wires config, audit, policy, adapters, stores and the
 * trigger engine. Shared by the MCP server entry, the daemon entry and scripts.
 */
import { AuditLogger } from './audit/logger.js';
import { ChainAdapter } from './adapters/chain.js';
import { DefiLlamaAdapter } from './adapters/defillama.js';
import { DexHunterAdapter } from './adapters/dexhunter.js';
import { FluidTokensAdapter } from './adapters/fluidtokens.js';
import { IndigoAdapter } from './adapters/indigo.js';
import { LiqwidAdapter } from './adapters/liqwid.js';
import { MinswapAggregatorAdapter } from './adapters/minswap-aggregator.js';
import { MinswapMetricsAdapter } from './adapters/minswap-metrics.js';
import { PriceService } from './adapters/prices.js';
import { SurfAdapter } from './adapters/surf.js';
import { AdapterRegistry } from './adapters/registry.js';
import { BuildStore } from './signing/handoff.js';
import { PolicyEngine } from './policy/engine.js';
import { Notifier } from './triggers/notifier.js';
import { TriggerEngine } from './triggers/engine.js';
import { TriggerStore } from './triggers/store.js';
import { ensureConfigDir, loadConfig, secretValues, type LoadedConfig, type ResolvedConfig } from './util/config.js';

export interface AppDeps {
  loaded: LoadedConfig;
  cfg: ResolvedConfig;
  audit: AuditLogger;
  policy: PolicyEngine;
  registry: AdapterRegistry;
  metrics: MinswapMetricsAdapter;
  agg: MinswapAggregatorAdapter;
  liqwid: LiqwidAdapter;
  surf: SurfAdapter;
  indigo: IndigoAdapter;
  defillama: DefiLlamaAdapter;
  prices: PriceService;
  chain: ChainAdapter;
  dexhunter: DexHunterAdapter;
  fluidtokens: FluidTokensAdapter;
  buildStore: BuildStore;
  triggerStore: TriggerStore;
  triggerEngine: TriggerEngine;
  notifier: Notifier;
}

const MIN_SWAP_AGG_BASE = 'https://agg-api.minswap.org/aggregator';

export function createApp(opts: { dir?: string } = {}): AppDeps {
  const loaded = loadConfig(opts);
  ensureConfigDir(loaded.dir);
  const cfg = loaded.config;
  const audit = new AuditLogger(loaded.dir);
  const policy = new PolicyEngine(cfg, loaded.dir, audit);
  const secrets = secretValues(loaded.secrets);
  const cacheTtlMs = cfg.cacheTtlSeconds * 1000;
  // Liqwid has no preprod endpoint — map preprod → preview (docs/02 §4).
  const liqwidNetwork = cfg.network === 'preprod' ? 'preview' : cfg.network;

  const metrics = new MinswapMetricsAdapter({ cacheTtlMs, secrets });
  const agg = new MinswapAggregatorAdapter({ network: cfg.network === 'preprod' ? 'mainnet' : cfg.network, cacheTtlMs, secrets });
  const liqwid = new LiqwidAdapter({ network: liqwidNetwork, secrets });
  const surf = new SurfAdapter({ cacheTtlMs, secrets });
  const indigo = new IndigoAdapter({ cacheTtlMs, secrets });
  const defillama = new DefiLlamaAdapter({ cacheTtlMs, secrets });
  const prices = new PriceService(MIN_SWAP_AGG_BASE, { secrets, cacheTtlMs: Math.min(cacheTtlMs, 30_000) });
  const chain = new ChainAdapter({ network: cfg.network, secrets });
  const dexhunter = new DexHunterAdapter(loaded.secrets.DEXHUNTER_PARTNER_ID);
  const fluidtokens = new FluidTokensAdapter(loaded.secrets.FLUIDTOKENS_API_KEY);

  const buildStore = new BuildStore(loaded.dir);
  const triggerStore = new TriggerStore(loaded.dir);
  const notifier = new Notifier(cfg.notifier.webhookUrl, audit);
  const triggerEngine = new TriggerEngine({
    cfg, store: triggerStore, prices, chain, liqwid, agg, policy, audit, notifier, buildStore,
  });

  const registry = new AdapterRegistry();
  for (const a of [metrics, agg, liqwid, surf, indigo, chain, dexhunter, fluidtokens]) {
    registry.register(a);
  }

  audit.log({
    event: 'app_start',
    network: cfg.network,
    mode: cfg.mode,
    configPath: loaded.path,
    dir: loaded.dir,
    adapters: registry.list().map((a) => a.id),
  });

  return {
    loaded, cfg, audit, policy, registry,
    metrics, agg, liqwid, surf, indigo, defillama, prices, chain,
    dexhunter, fluidtokens,
    buildStore, triggerStore, triggerEngine, notifier,
  };
}