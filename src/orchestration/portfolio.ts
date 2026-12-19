/**
 * portfolio_summary / protocol_positions orchestration — normalized multi-protocol
 * views with HONEST gap reporting (docs/03 §4.1: sourced numbers or DATA_UNAVAILABLE notes).
 */
import type { ChainAdapter } from '../adapters/chain.js';
import type { SurfAdapter } from '../adapters/surf.js';
import type { PriceService } from '../adapters/prices.js';
import type { Position } from '../adapters/types.js';
import { formatFromBaseUnits } from '../util/amounts.js';
import { nowIso } from '../adapters/types.js';

export interface PortfolioSummary {
  address: string;
  network: string;
  asOf: string;
  balances: { unit: string; quantity: string; ada?: string; usdValue?: number }[];
  adaUsd: number | null;
  positions: Position[];
  positionSources: { protocol: string; status: 'ok' | 'unavailable'; note?: string }[];
  totals: { adaBalance: string | null; adaUsdValue: number | null; positionCount: number };
  notes: string[];
}

export async function portfolioSummary(deps: {
  chain: ChainAdapter;
  surf: SurfAdapter;
  prices: PriceService;
}, address: string, network: string): Promise<PortfolioSummary> {
  const notes: string[] = [];
  const chain = deps.chain;
  chain.assertAddress(address);

  // Balances (Koios)
  let balances: { unit: string; quantity: string }[] = [];
  try {
    balances = await chain.balances(address);
  } catch (e) {
    notes.push(`chain balances unavailable: ${(e as Error).message}`);
  }

  // ADA price for valuation
  let adaUsd: number | null = null;
  try {
    const reading = await deps.prices.read('ADA');
    adaUsd = reading.selected;
    if (adaUsd === null) notes.push('ADA price sources disagree — USD valuation omitted');
  } catch (e) {
    notes.push(`price service unavailable: ${(e as Error).message}`);
  }

  const withValues = balances.map((b) => {
    const out: { unit: string; quantity: string; ada?: string; usdValue?: number } = { ...b };
    if (b.unit === 'lovelace') {
      out.ada = formatFromBaseUnits(b.quantity, 6); // BigInt-safe: no float precision loss on large balances
      if (adaUsd !== null) out.usdValue = Number((Number(b.quantity) / 1_000_000) * adaUsd);
    }
    return out;
  });

  // Positions — Surf today; Liqwid/Indigo owner-filtered positions pending OQ-5/OQ-8 probes.
  const positions: Position[] = [];
  const positionSources: PortfolioSummary['positionSources'] = [];
  try {
    const surfPositions = await deps.surf.positions(address);
    positions.push(...surfPositions);
    positionSources.push({ protocol: 'surf', status: 'ok' });
  } catch (e) {
    positionSources.push({ protocol: 'surf', status: 'unavailable', note: (e as Error).message });
    notes.push(`Surf positions unavailable: ${(e as Error).message}`);
  }
  positionSources.push({ protocol: 'liqwid', status: 'unavailable', note: 'owner position queries pending schema discovery (OQ-5); use liqwid markets + your wallet qTokens meanwhile' });
  positionSources.push({ protocol: 'indigo', status: 'unavailable', note: 'owner-filtered CDP query pending v3 route confirmation (OQ-8); indigo-mcp provides get_cdps_by_address' });

  const lovelace = balances.find((b) => b.unit === 'lovelace')?.quantity;

  return {
    address,
    network,
    asOf: nowIso(),
    balances: withValues,
    adaUsd,
    positions,
    positionSources,
    totals: {
      adaBalance: lovelace !== undefined ? formatFromBaseUnits(lovelace, 6) : null,
      adaUsdValue: lovelace !== undefined && adaUsd !== null ? Number(((Number(lovelace) / 1_000_000) * adaUsd).toFixed(2)) : null,
      positionCount: positions.length,
    },
    notes,
  };
}