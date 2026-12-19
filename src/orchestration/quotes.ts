/**
 * best_swap_quote orchestration — fan out to every quote-capable adapter,
 * normalize, rank, and report WHY alternatives lost (docs/03 §4).
 * v1 reality: only minswap-aggregator is verified (dexhunter blocked on OQ-4,
 * liqwid swap schemas pending OQ-5) — the fan-out makes adding them trivial.
 */
import { TypedError } from '../util/errors.js';
import type { AdapterRegistry } from '../adapters/registry.js';
import type { Network, Quote, QuoteRequest } from '../adapters/types.js';
import { nowIso } from '../adapters/types.js';

export interface RankedQuote extends Quote {
  rank: number;
  lostBecause?: string;
}

export interface QuoteComparison {
  quotes: RankedQuote[];
  best: RankedQuote | null;
  warnings: string[];
  asOf: string;
}

export async function compareSwapQuotes(
  registry: AdapterRegistry,
  req: QuoteRequest,
  network: Network,
  extra: { includeProtocols?: string[]; excludeProtocols?: string[] } = {},
): Promise<QuoteComparison> {
  const candidates = registry.withCap('quote', network);
  if (candidates.length === 0) {
    throw new TypedError('ADAPTER_UNAVAILABLE', 'No quote-capable adapters available for this network', {
      network,
      known: registry.list().map((a) => ({ id: a.id, networks: a.networkSupport })),
    });
  }

  const warnings: string[] = [];
  const results = await Promise.allSettled(
    candidates.map(async (a) => {
      if (a.id === 'minswap-aggregator') {
        const m = a as unknown as { quote(r: QuoteRequest, extra?: unknown): Promise<Quote> };
        return m.quote(req, extra);
      }
      return a.quote!(req);
    }),
  );

  const quotes: Quote[] = [];
  results.forEach((r, i) => {
    const a = candidates[i]!;
    if (r.status === 'fulfilled') quotes.push(r.value);
    else {
      const reason = r.reason instanceof TypedError ? r.reason.toJSON() : { message: String(r.reason) };
      warnings.push(`adapter "${a.id}" failed: ${(r.reason as Error)?.message ?? 'unknown'}`);
      void reason;
    }
  });

  // Ranking: amountOut desc. Fees are NOT used for ranking while fee semantics
  // are unverified (OQ-1) — surfaced raw with a warning instead.
  quotes.sort((x, y) => {
    const bx = BigInt(x.amountOutBase);
    const by = BigInt(y.amountOutBase);
    return bx === by ? 0 : bx > by ? -1 : 1;
  });

  const ranked: RankedQuote[] = quotes.map((q, i) => ({
    ...q,
    rank: i + 1,
    lostBecause: i === 0 ? undefined : `lower amountOut than rank-1 (${quotes[0]!.adapterId})`,
  }));

  if (quotes.length > 0 && quotes.every((q) => !q.feeUnitsVerified)) {
    warnings.push(
      'Fee fields are reported raw and NOT used for ranking — Minswap aggregator fee-unit semantics unverified (OQ-1). Ranking is by amountOut only.',
    );
  }
  if (candidates.length === 1) {
    warnings.push('Single quote source available in v1 (dexhunter blocked on partner key — OQ-4; liqwid swap schemas — OQ-5). Comparison improves as adapters unblock.');
  }

  return { quotes: ranked, best: ranked[0] ?? null, warnings, asOf: nowIso() };
}