/**
 * Policy engine — every write is evaluated BEFORE building and AGAIN before
 * submitting (docs/03 §6, docs/04 §3). Denials are typed + audited; native
 * assets without an explicit cap fail closed.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ADA_DECIMALS, parseToBaseUnits } from '../util/amounts.js';
import { TypedError } from '../util/errors.js';
import type { AuditLogger } from '../audit/logger.js';
import type { ResolvedConfig } from '../util/config.js';
import { DEFAULT_LOVELACE_CAP_BASE } from './defaults.js';

export interface WriteContext {
  adapterId: string;
  /** Network the operation would execute on (pinned against config.network). */
  network?: string;
  /** 'lovelace' or a token id. */
  asset?: string;
  amountBase?: bigint;
  decimals?: number;
  slippageBps?: number;
  priceImpactPct?: number;
}

export interface PolicyDecision {
  allowed: boolean;
  rule?: string;
  reason?: string;
}

const deny = (rule: string, reason: string): PolicyDecision => ({ allowed: false, rule, reason });

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

export class PolicyEngine {
  private consumed = new Map<string, bigint>();
  private stateDate = '';
  private stateFingerprint = '';

  constructor(
    private cfg: ResolvedConfig,
    private dir: string,
    private audit: AuditLogger | null = null,
  ) {
    this.loadState();
  }

  private get statePath(): string {
    return join(this.dir, 'policy-state.json');
  }

  /** Change fingerprint: inode + mtime (inode always changes on temp+rename save — see TriggerStore). */
  private statStateFingerprint(): string {
    try {
      const s = statSync(this.statePath);
      return `${s.ino}:${s.mtimeMs}`;
    } catch {
      return 'missing';
    }
  }

  /** Reload budget state when the file changed since our last read (server + daemon both consume). */
  private maybeReloadState(): void {
    if (this.statStateFingerprint() !== this.stateFingerprint) this.loadState();
  }

  private loadState(): void {
    const d = today();
    this.stateDate = d;
    this.consumed.clear();
    try {
      if (existsSync(this.statePath)) {
        const s = JSON.parse(readFileSync(this.statePath, 'utf8')) as { date?: string; consumed?: Record<string, string> };
        if (s.date === d && s.consumed) {
          for (const [k, v] of Object.entries(s.consumed)) this.consumed.set(k, BigInt(v));
        }
      }
    } catch {
      /* corrupt state → start fresh (fail-open on budget tracking only; write gates still apply) */
    }
    this.stateFingerprint = this.statStateFingerprint();
  }

  private saveState(): void {
    if (!existsSync(this.dir)) mkdirSync(this.dir, { recursive: true });
    const obj: Record<string, string> = {};
    for (const [k, v] of this.consumed) obj[k] = v.toString();
    // Atomic write (temp + rename): budget state is never observed half-written.
    const tmp = `${this.statePath}.tmp-${process.pid}`;
    writeFileSync(tmp, JSON.stringify({ date: this.stateDate, consumed: obj }, null, 2));
    renameSync(tmp, this.statePath);
    this.stateFingerprint = this.statStateFingerprint();
  }

  evaluateWrite(ctx: WriteContext): PolicyDecision {
    if (this.cfg.mode === 'read-only') {
      return deny('mode', 'config mode is "read-only" — set "mode": "gated-writes" in config to enable write tools');
    }
    if (this.cfg.adapters[ctx.adapterId] === 'deny') {
      return deny('adapter-deny', `adapter "${ctx.adapterId}" is denied by config`);
    }
    if (ctx.network && ctx.network !== this.cfg.network) {
      return deny('network', `operation targets network "${ctx.network}" but config pins "${this.cfg.network}"`);
    }
    const r = this.cfg.policy.writeRules;
    if (ctx.slippageBps !== undefined && ctx.slippageBps < r.minSlippageBps) {
      return deny('min-slippage', `slippage ${ctx.slippageBps} bps is below the policy floor of ${r.minSlippageBps} bps`);
    }
    if (ctx.priceImpactPct !== undefined && ctx.priceImpactPct > r.maxPriceImpactPct) {
      return deny('max-price-impact', `price impact ${ctx.priceImpactPct}% exceeds policy max ${r.maxPriceImpactPct}%`);
    }
    if (ctx.asset && ctx.amountBase !== undefined && ctx.amountBase > 0n) {
      const decision = this.evaluateAmount(ctx);
      if (!decision.allowed) return decision;
    }
    return { allowed: true };
  }

  private evaluateAmount(ctx: WriteContext): PolicyDecision {
    this.maybeReloadState();
    const r = this.cfg.policy.writeRules;
    const asset = ctx.asset!;
    const amount = ctx.amountBase!;
    if (asset === 'lovelace') {
      const cap = r.maxAmountPerTx.lovelace !== undefined
        ? parseToBaseUnits(r.maxAmountPerTx.lovelace, ADA_DECIMALS)
        : DEFAULT_LOVELACE_CAP_BASE;
      if (amount > cap) {
        return deny('max-amount-per-tx', `amount ${amount} lovelace exceeds per-tx cap of ${cap} lovelace (${r.maxAmountPerTx.lovelace ?? '10'} ADA default)`);
      }
    } else {
      const capStr = r.maxAmountPerTx[asset];
      if (capStr === undefined) {
        return deny(
          'missing-cap',
          `no cap defined for native asset ${asset} — fail-closed: add policy.writeRules.maxAmountPerTx["${asset}"] (decimal string) to enable`,
        );
      }
      const decimals = ctx.decimals ?? (asset === 'lovelace' ? ADA_DECIMALS : undefined);
      if (decimals === undefined) {
        return deny('missing-decimals', `cannot evaluate cap for ${asset}: pass decimals for this token`);
      }
      const cap = parseToBaseUnits(capStr, decimals);
      if (amount > cap) return deny('max-amount-per-tx', `amount ${amount} exceeds per-tx cap ${capStr} for ${asset}`);
    }
    // daily budget
    const dayCapStr = r.maxAmountPerDay[asset];
    if (dayCapStr !== undefined) {
      const decimals = ctx.decimals ?? (asset === 'lovelace' ? ADA_DECIMALS : 0);
      const dayKey = `${this.stateDate}:${asset}`;
      const used = this.consumed.get(dayKey) ?? 0n;
      const dayCap = parseToBaseUnits(dayCapStr, decimals);
      if (used + amount > dayCap) {
        return deny('max-amount-per-day', `daily cap ${dayCapStr} for ${asset} would be exceeded (used so far today: ${used} base units)`);
      }
    }
    return { allowed: true };
  }

  /** Evaluate + audit + throw on denial. Use before building any transaction. */
  assertWrite(ctx: WriteContext): void {
    const d = this.evaluateWrite(ctx);
    this.audit?.log({
      event: 'policy_write',
      adapter: ctx.adapterId,
      allowed: d.allowed,
      rule: d.rule,
      reason: d.reason,
      ctx: { ...ctx, amountBase: ctx.amountBase?.toString(), network: ctx.network },
    });
    if (!d.allowed) {
      throw new TypedError('POLICY_DENIED', d.reason ?? 'policy denied the write', { rule: d.rule, adapter: ctx.adapterId });
    }
  }

  /** Record consumption after a build (so daily budgets accumulate). */
  recordConsumption(ctx: WriteContext): void {
    if (!ctx.asset || ctx.amountBase === undefined || ctx.amountBase <= 0n) return;
    this.maybeReloadState();
    const key = `${this.stateDate}:${ctx.asset}`;
    this.consumed.set(key, (this.consumed.get(key) ?? 0n) + ctx.amountBase);
    this.saveState();
  }

  evaluateTrigger(concurrentArmed: number): PolicyDecision {
    const r = this.cfg.policy.triggerRules;
    if (concurrentArmed >= r.maxConcurrent) {
      return deny('max-concurrent-triggers', `${concurrentArmed} armed triggers ≥ policy max ${r.maxConcurrent}`);
    }
    return { allowed: true };
  }

  snapshot(): Record<string, unknown> {
    return { mode: this.cfg.mode, network: this.cfg.network, policy: this.cfg.policy, adapters: this.cfg.adapters };
  }
}