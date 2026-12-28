import {
  diffDaysISO, isActiveRecord, isExcludedUnverifiedInternalInflow, isValidCalendarDate, resolveTransactionFlowGroup,
} from '../../domain/engine.ts';
import type { ComputedContractSummary, TransactionAllocationSummary, TransactionRecord } from '../../domain/types.ts';
import type { StockHoldingPosition } from '../../domain/stockPortfolioEngine.ts';

export function overdueConcentration(
  summaries: readonly ComputedContractSummary[], cutoff: string, expected: number,
) {
  const customers = new Map<string, { label: string; code: string; withoutCode: boolean; amount: number; count: number }>();
  for (const { contract, installmentStates } of summaries) {
    const code = contract.customerCode?.trim();
    // Never merge two similarly named clients without a common customer code.
    const key = code ? 'code:' + code : 'contract:' + contract.id;
    const label = [contract.counterparty, code || contract.code].filter(Boolean).join(' · ');
    for (const item of installmentStates) {
      if (!(item.remaining > 0 && item.dueDate && (diffDaysISO(cutoff, item.dueDate) ?? 0) > 0)) continue;
      const client = customers.get(key) ?? { label, code: code || contract.code, withoutCode: !code, amount: 0, count: 0 };
      client.amount += item.remaining;
      client.count++;
      customers.set(key, client);
    }
  }
  const sorted = Array.from(customers.values()).sort((a, b) => b.amount - a.amount);
  const total = sorted.reduce((s, d) => s + d.amount, 0);
  if (!Number.isFinite(total) || Math.round(total) !== Math.round(expected)) return null;
  let sum = 0;
  return sorted.map((d, i) => {
    sum += d.amount;
    return { ...d, rank: i + 1, share: d.amount / total * 100, cumulative: sum / total * 100 };
  });
}

type Valuation = Pick<StockHoldingPosition,
  'ticker' | 'marketValue' | 'missingPrice' | 'unrealizedPnLPct' | 'priceDate' | 'sector'>;

export function pricedHoldings(holdings: readonly Valuation[]) {
  const priced = holdings.filter(h => !h.missingPrice && h.marketValue !== null && Number.isFinite(h.marketValue) && h.marketValue > 0);
  const total = priced.reduce((s, h) => s + h.marketValue!, 0);
  return priced.map(h => ({
    name: h.ticker, size: h.marketValue!, percent: h.unrealizedPnLPct,
    weight: h.marketValue! / total * 100, date: h.priceDate, sector: h.sector,
  }));
}

export type CashDay = { date: string; in: number; out: number; net: number; count: number };
export type CashMonth = { days: Map<string, CashDay>; groups: Map<string, number>; hasNegative: boolean };

// Follow the CEO report's scope for operating cash. Allocate each bank receipt at most once.
export function operatingHistory(
  keys: readonly string[], transactions: readonly TransactionRecord[],
  allocations: readonly TransactionAllocationSummary[], entity: string,
) {
  const months = new Map<string, CashMonth>();
  for (const key of keys) months.set(key, { days: new Map(), groups: new Map(), hasNegative: false });
  const byTx = new Map(allocations.map(a => [a.transaction.id, a]));
  for (const tx of transactions) {
    if ((entity !== 'ALL' && tx.entityId !== entity) || !isActiveRecord(tx)
      || !isValidCalendarDate(tx.date) || !Number.isFinite(tx.amount)
      || resolveTransactionFlowGroup(tx) !== 'operating' || isExcludedUnverifiedInternalInflow(tx)) continue;
    const month = months.get(tx.date.slice(0, 7));
    if (!month) continue;
    const day = month.days.get(tx.date) ?? { date: tx.date, in: 0, out: 0, net: 0, count: 0 };
    if (tx.direction === 'inflow') day.in += tx.amount;
    else day.out += tx.amount;
    day.net = day.in - day.out;
    day.count++;
    month.days.set(tx.date, day);
    if (tx.direction !== 'inflow') continue;
    if (tx.amount < 0) { month.hasNegative = true; continue; }
    const summary = byTx.get(tx.id);
    const add = (label: string, amount: number) => month.groups.set(label, (month.groups.get(label) ?? 0) + amount);
    if (!summary || summary.transaction.entityId !== tx.entityId || summary.isOverAllocated) {
      add(summary?.isOverAllocated ? 'Chờ đối soát' : 'Chưa ghép', tx.amount);
      continue;
    }
    const linked = summary.allocations.filter(a => a.isApplied && a.appliedAmount > 0
      && a.matchedContract && a.matchedContract.entityId === tx.entityId);
    const applied = linked.reduce((s, a) => s + a.appliedAmount, 0);
    if (applied > tx.amount) { add('Chờ đối soát', tx.amount); continue; }
    for (const a of linked) add(a.matchedContract!.serviceGroup?.trim() || 'Chưa phân nhóm', a.appliedAmount);
    if (tx.amount > applied) add('Chưa ghép', tx.amount - applied);
  }
  return months;
}

export function calendarLayout(monthKey: string) {
  const [year, month] = monthKey.split('-').map(Number);
  const offset = (new Date(Date.UTC(year, month - 1, 1)).getUTCDay() + 6) % 7;
  const length = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return Array.from({ length }, (_, i) => ({
    date: monthKey + '-' + String(i + 1).padStart(2, '0'),
    day: i + 1, column: (offset + i) % 7 + 1,
  }));
}

export function overdueDays(reference: string, due?: string) {
  const days = due && diffDaysISO(reference, due);
  return typeof days === 'number' ? Math.max(0, days) : null;
}
