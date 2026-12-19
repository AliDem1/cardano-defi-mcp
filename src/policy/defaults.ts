/**
 * Policy schemas + defaults (docs/03 §6). Defaults are deliberately conservative:
 * read-only mode, 10 ADA per-tx lovelace cap, fail-closed for uncapped native assets.
 */
import { z } from 'zod';

export const WriteRulesSchema = z.object({
  /** asset ('lovelace' or token id) → decimal-string cap per transaction. Lovelace cap defaults to 10 ADA. */
  maxAmountPerTx: z.record(z.string(), z.string()).default({}),
  /** asset → decimal-string cap per day (persisted in policy-state.json). */
  maxAmountPerDay: z.record(z.string(), z.string()).default({}),
  /** Minimum slippage the caller may request, in basis points (floor). */
  minSlippageBps: z.number().int().min(0).max(10_000).default(0),
  /** Reject quotes whose price impact exceeds this percent. */
  maxPriceImpactPct: z.number().min(0).max(100).default(5),
  /** Built transactions are considered stale after this many seconds. */
  txExpirySeconds: z.number().int().min(30).max(86_400).default(900),
  requireSimulation: z.boolean().default(true),
  requireConfirmation: z.boolean().default(true),
});

export const TriggerRulesSchema = z.object({
  maxConcurrent: z.number().int().min(1).max(20).default(5),
  /** Price conditions require agreement between at least this many sources. */
  minPriceSources: z.number().int().min(1).max(3).default(2),
  maxSourceDisagreementPct: z.number().min(0).max(10).default(2),
  freshnessSeconds: z.number().int().min(10).max(600).default(120),
  /** Wick guard: condition must hold for this many consecutive samples. */
  consecutiveSamplesRequired: z.number().int().min(1).max(10).default(2),
});

export const PolicySchema = z.object({
  writeRules: WriteRulesSchema.prefault({}),
  triggerRules: TriggerRulesSchema.prefault({}),
});

export type Policy = z.output<typeof PolicySchema>;
export type WriteRules = z.output<typeof WriteRulesSchema>;
export type TriggerRules = z.output<typeof TriggerRulesSchema>;

export const DEFAULT_POLICY: Policy = PolicySchema.parse({});

/** Default per-tx lovelace cap when the user hasn't set one: 10 ADA in base units. */
export const DEFAULT_LOVELACE_CAP_BASE = 10n * 1_000_000n;