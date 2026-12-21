/**
 * Trigger engine — price conditions with multi-source agreement, freshness and
 * wick guards (docs/03 §7, docs/04 §7). On fire: policy re-check → build the
 * action tx (swap via Minswap aggregator, lend via Liqwid) → queue a PENDING
 * ACTION for human approval. v1 never auto-signs (pre-authorized mode is a
 * Phase-5+, red-team-gated feature — docs/04 §3.2).
 */
import { randomUUID } from 'node:crypto';
import type { ResolvedConfig } from '../util/config.js';
import { parseToBaseUnits } from '../util/amounts.js';
import { TypedError } from '../util/errors.js';
import type { AuditLogger } from '../audit/logger.js';
import type { PriceReading, PriceService } from '../adapters/prices.js';
import type { ChainAdapter } from '../adapters/chain.js';
import type { LiqwidAdapter } from '../adapters/liqwid.js';
import type { MinswapAggregatorAdapter } from '../adapters/minswap-aggregator.js';
import type { PolicyEngine } from '../policy/engine.js';
import type { BuildStore } from '../signing/handoff.js';
import type { Notifier } from './notifier.js';
import type { PendingAction, TriggerJob, TriggerStore } from './store.js';
import { nowIso } from '../adapters/types.js';

export interface EngineDeps {
  cfg: ResolvedConfig;
  store: TriggerStore;
  prices: PriceService;
  chain: ChainAdapter;
  liqwid: LiqwidAdapter;
  agg: MinswapAggregatorAdapter;
  policy: PolicyEngine;
  audit: AuditLogger;
  notifier: Notifier;
  buildStore: BuildStore;
}

export interface TickResult {
  checked: number;
  fired: string[];
  errors: string[];
}

export class TriggerEngine {
  constructor(private deps: EngineDeps) {}

  async tick(): Promise<TickResult> {
    const { store, cfg } = this.deps;
    store.expireStale();
    const armed = store
      .listJobs('armed')
      .filter((j) => !j.expiresAt || Date.parse(j.expiresAt) > Date.now());

    const fired: string[] = [];
    const errors: string[] = [];

    // Price readings (dedup per symbol)
    const symbols = [...new Set(armed.map((j) => j.symbol.toUpperCase()))];
    const readings = new Map<string, PriceReading | null>();
    for (const s of symbols) {
      try {
        readings.set(s, await this.deps.prices.read(s));
      } catch (e) {
        readings.set(s, null);
        errors.push(`price ${s}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }

    for (const job of armed) {
      try {
        const reading = readings.get(job.symbol.toUpperCase()) ?? null;
        const guard = this.evaluateGuard(job, reading, cfg);
        if (!guard.ok) {
          this.recordSample(job, reading, false, guard.reason);
          continue;
        }
        const threshold = Number(job.threshold);
        const price = reading!.selected!;
        const crosses = job.direction === 'above' ? price > threshold : price < threshold;
        this.recordSample(job, reading, crosses, undefined);

        const fresh = store.getJob(job.id)!;
        const n = cfg.policy.triggerRules.consecutiveSamplesRequired;
        const recent = fresh.samples.slice(-n);
        if (recent.length >= n && recent.every((s) => s.crosses)) {
          const action = await this.fire(fresh, price);
          fired.push(fresh.id);
          this.deps.audit.log({ event: 'trigger_fired', jobId: fresh.id, price, pendingActionId: action.id, adapterId: action.adapterId });
        }
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        errors.push(`job ${job.id}: ${msg}`);
        store.updateJob(job.id, { status: 'error', lastError: msg });
        this.deps.audit.log({ event: 'trigger_error', jobId: job.id, error: msg });
      }
    }
    return { checked: armed.length, fired, errors };
  }

  /** Freshness + agreement + (samples handled separately) guards. */
  private evaluateGuard(job: TriggerJob, reading: PriceReading | null, cfg: ResolvedConfig): { ok: boolean; reason?: string } {
    const rules = cfg.policy.triggerRules;
    if (!reading) return { ok: false, reason: 'no price reading' };
    if (reading.stale) return { ok: false, reason: `stale (>${rules.freshnessSeconds}s)` };
    if (reading.selected === null) return { ok: false, reason: 'sources disagree beyond tolerance' };
    if (reading.sources.length < Math.min(rules.minPriceSources, 2)) {
      // Single-source is allowed only if policy explicitly allows minPriceSources=1
      if (rules.minPriceSources > 1) return { ok: false, reason: `only ${reading.sources.length} price source(s), policy requires ${rules.minPriceSources}` };
    }
    void job;
    return { ok: true };
  }

  private recordSample(job: TriggerJob, reading: PriceReading | null, crosses: boolean, note?: string): void {
    const sample = {
      asOf: nowIso(),
      price: reading?.selected ?? NaN,
      crosses,
      ...(note ? { note } : {}),
    };
    const samples = [...job.samples, sample].slice(-10);
    this.deps.store.updateJob(job.id, { samples });
  }

  /** Build the action tx and queue it for approval. Throws on policy/build failure. */
  private async fire(job: TriggerJob, price: number): Promise<PendingAction> {
    const { cfg, policy, store, chain, agg, liqwid, buildStore } = this.deps;

    const armedCount = store.listJobs('armed').length;
    const pd = policy.evaluateTrigger(armedCount);
    if (!pd.allowed) throw new TypedError('POLICY_DENIED', `trigger policy: ${pd.reason}`, { rule: pd.rule });

    const sender = job.sender || cfg.defaultSender;
    if (!sender) throw new TypedError('VALIDATION', 'trigger has no sender and config.defaultSender is unset');
    chain.assertAddress(sender);

    const expiryMs = cfg.policy.writeRules.txExpirySeconds * 1000;
    const expiresAt = new Date(Date.now() + expiryMs).toISOString();

    if (job.action.type === 'swap') {
      return this.fireSwap(job, sender, price, expiresAt);
    }
    if (job.action.type === 'lend_supply') {
      return this.fireLendSupply(job, sender, price, expiresAt);
    }
    throw new TypedError('VALIDATION', `unknown trigger action type: ${String(job.action.type)}`);
  }

  private async fireSwap(job: TriggerJob, sender: string, price: number, expiresAt: string): Promise<PendingAction> {
    const { cfg, policy, store, agg, buildStore } = this.deps;
    const a = job.action;
    if (!a.tokenOut || !a.amount) throw new TypedError('VALIDATION', 'swap action requires tokenOut and amount');
    const decimals = a.decimals ?? 6;
    const amountBase = parseToBaseUnits(a.amount, decimals);

    policy.assertWrite({
      adapterId: 'minswap-aggregator',
      network: cfg.network,
      asset: 'lovelace',
      amountBase,
      decimals: 6,
      slippageBps: a.slippageBps,
    });

    const quote = await agg.quote({
      tokenIn: 'lovelace',
      tokenOut: a.tokenOut,
      amountBase,
      slippageBps: a.slippageBps ?? 100,
      allowMultiHops: false,
    });
    const built = await agg.buildTx({
      sender,
      minAmountOut: quote.minAmountOutBase,
      estimateBody: (quote.raw as { body: unknown }).body as never,
    });
    const rec = buildStore.save(built, {
      sender,
      network: cfg.network,
      expiresAt,
      policyCtx: { adapterId: 'minswap-aggregator', asset: 'lovelace', amountBase: amountBase.toString(), decimals: 6, slippageBps: a.slippageBps ?? 100 },
    });
    policy.recordConsumption({ adapterId: 'minswap-aggregator', asset: 'lovelace', amountBase });

    const action = store.createPendingAction({
      triggerId: job.id,
      adapterId: 'minswap-aggregator',
      cbor: rec.cbor,
      explain: `${built.explain} | trigger ${job.id}: ADA crossed ${job.direction} ${job.threshold} (fired at $${price.toFixed(4)})`,
      expiresAt,
    });
    store.updateJob(job.id, { status: 'fired', firedAt: nowIso(), pendingActionId: action.id });
    await this.deps.notifier.notify('trigger_fired', {
      jobId: job.id,
      actionType: 'swap',
      price,
      pendingActionId: action.id,
      buildId: rec.id,
      explain: built.explain,
      expiresAt,
    });
    return action;
  }

  private async fireLendSupply(job: TriggerJob, sender: string, price: number, expiresAt: string): Promise<PendingAction> {
    const { cfg, policy, store, chain, liqwid, buildStore } = this.deps;
    const a = job.action;
    if (!a.marketId || !a.amount) throw new TypedError('VALIDATION', 'lend_supply action requires marketId and amount');

    const markets = await liqwid.allMarkets();
    const market = markets.find((m) => m.id.toLowerCase() === a.marketId!.toLowerCase());
    if (!market) {
      throw new TypedError('VALIDATION', `unknown Liqwid market "${a.marketId}"`, {
        sampleIds: markets.slice(0, 20).map((m) => m.id),
      });
    }
    const decimals = market.asset?.decimals ?? 6;
    const amountBase = parseToBaseUnits(a.amount, decimals);
    const assetKey = market.asset?.currencySymbol && /^[0-9a-f]{56}$/i.test(market.asset.currencySymbol)
      ? market.asset.currencySymbol
      : 'lovelace';

    policy.assertWrite({
      adapterId: 'liqwid',
      network: cfg.network === 'preprod' ? 'preview' : cfg.network,
      asset: assetKey,
      amountBase,
      decimals,
    });

    const utxos = await chain.utxoCborHex(sender); // hex CBOR (walletApi.getUtxos format)
    if (utxos.length === 0) {
      throw new TypedError('VALIDATION', `no UTxOs at sender ${sender.slice(0, 16)}… — cannot supply`);
    }
    const { cbor } = await liqwid.buildSupplyTx({
      marketId: market.id,
      amount: Number(amountBase),
      address: sender,
      changeAddress: sender,
      otherAddresses: [sender],
      utxos,
    });
    const built = {
      id: randomUUID(),
      adapterId: 'liqwid',
      cbor,
      explain: `Liqwid supply ${a.amount} ${market.displayName} for ${sender.slice(0, 16)}… — trigger ${job.id} fired at $${price.toFixed(4)}; unsigned; user must sign`,
      structured: { marketId: market.id, amount: a.amount, decimals, sender },
      createdAt: nowIso(),
    };
    const rec = buildStore.save(built, {
      sender,
      network: cfg.network,
      expiresAt,
      policyCtx: { adapterId: 'liqwid', asset: assetKey, amountBase: amountBase.toString(), decimals },
    });
    policy.recordConsumption({ adapterId: 'liqwid', asset: assetKey, amountBase });

    const action = store.createPendingAction({
      triggerId: job.id,
      adapterId: 'liqwid',
      cbor: rec.cbor,
      explain: built.explain,
      expiresAt,
    });
    store.updateJob(job.id, { status: 'fired', firedAt: nowIso(), pendingActionId: action.id });
    await this.deps.notifier.notify('trigger_fired', {
      jobId: job.id,
      actionType: 'lend_supply',
      price,
      pendingActionId: action.id,
      buildId: rec.id,
      explain: built.explain,
      expiresAt,
    });
    return action;
  }
}