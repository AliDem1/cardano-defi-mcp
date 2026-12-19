/**
 * Notifier — audit-first, webhook best-effort (docs/03 §7).
 * The audit log is the durable record; the webhook (if configured) is a convenience.
 */
import type { AuditLogger } from '../audit/logger.js';
import { nowIso } from '../adapters/types.js';

export class Notifier {
  constructor(
    private webhookUrl?: string,
    private audit?: AuditLogger | null,
  ) {}

  async notify(kind: string, payload: Record<string, unknown>): Promise<void> {
    // Always audit (never contains the webhook URL itself).
    this.audit?.log({ event: 'notify', kind, ...payload });
    if (!this.webhookUrl) return;
    try {
      await fetch(this.webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind, asOf: nowIso(), ...payload }),
        signal: AbortSignal.timeout(5_000),
      });
    } catch (e) {
      // Notification failure must never break the trigger pipeline.
      this.audit?.log({ event: 'notify_failed', kind, error: e instanceof Error ? e.message : String(e) });
    }
  }
}