import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { analyzeReceiptAllocations, computeContractSummary } from '../../domain/engine.ts';
import { DEMO_CONTRACTS, DEMO_TRANSACTIONS, DEMO_RECEIPT_ALLOCATIONS, DEMO_REFERENCE_DATE } from '../../domain/demoData.ts';
import type { TransactionRecord } from '../../domain/types.ts';
import { calendarLayout, operatingHistory, overdueConcentration, overdueDays, pricedHoldings } from './chartData.ts';
import { Sparkline } from './ChartKit.tsx';
import { ForecastChart } from './ForecastChart.tsx';
import { CashBridge } from './CashBridgeAndReceivables.tsx';

const cutoff = DEMO_REFERENCE_DATE;
const allocations = analyzeReceiptAllocations({
  transactions: DEMO_TRANSACTIONS, allocations: DEMO_RECEIPT_ALLOCATIONS,
  contracts: DEMO_CONTRACTS, asOfDateISO: cutoff,
});
const summaries = DEMO_CONTRACTS.map(c =>
  computeContractSummary(c, DEMO_TRANSACTIONS, cutoff, DEMO_RECEIPT_ALLOCATIONS, allocations));
const statement = (fields: Partial<TransactionRecord>) => ({
  ...DEMO_TRANSACTIONS[0], date: '2026-12-03', amount: 110, entityId: 'A', flowGroup: 'operating',
  direction: 'inflow', ...fields,
} as TransactionRecord);

describe('KNA charts · operating receipts', () => {
  it('counts a statement once, keeps unassigned cash, and excludes other scopes', () => {
    const tx = statement({ id: 'tx' });
    const parts = ['Tax', 'Legal'].map((serviceGroup, i) => ({
      ...allocations.appliedAllocations[0], matchedTransaction: tx, isApplied: true, appliedAmount: 30 + 10 * i,
      matchedContract: { ...DEMO_CONTRACTS[0], entityId: 'A', serviceGroup },
    }));
    const month = operatingHistory(['2026-12'], [
      tx, statement({ direction: 'outflow', amount: 9, id: 'cost' }),
      statement({ flowGroup: 'internal_transfer' }), statement({ entityId: 'B' }),
      statement({ syncStatus: 'source_removed' }), statement({ date: '2026-11-30' }),
      statement({ date: '2026-12-32' }),
    ], [{ ...allocations.transactionSummaries[0], transaction: tx, allocations: parts, isOverAllocated: false }], 'A').get('2026-12')!;
    expect(month.days.size).toBe(1);
    expect(month.days.get(tx.date)).toMatchObject({ in: 110, out: 9, net: 101, count: 2 });
    expect(Object.fromEntries(month.groups)).toEqual({ Tax: 30, Legal: 40, 'Chưa ghép': 40 });
  });

  it('does not display an excess allocation as a service receipt', () => {
    const tx = statement({ amount: 70 });
    const month = operatingHistory(['2026-12'], [tx], [
      { ...allocations.transactionSummaries[0], transaction: tx, isOverAllocated: true },
    ], 'ALL').get('2026-12')!;
    expect([...month.groups.entries()]).toEqual([['Chờ đối soát', 70]]);
  });

  it('distinguishes a zero net day, an empty date and a refund', () => {
    const month = operatingHistory(['2026-12'], [
      statement({}), statement({ direction: 'outflow' }), statement({ amount: -1, date: '2026-12-04' }),
    ], [], 'A').get('2026-12')!;
    expect(month.days.get('2026-12-03')!.net).toBe(0);
    expect(month.days.has('2026-12-05')).toBe(false);
    expect(month.hasNegative).toBe(true);
  });

  it('uses Monday as the first day, including leap years and Sunday starts', () => {
    expect(calendarLayout('2024-02').at(-1)).toEqual({ day: 29, column: 4, date: '2024-02-29' });
    expect(calendarLayout('2026-02')[0].column).toBe(7);
    expect(calendarLayout('2026-02')[1].column).toBe(1);
  });
});

describe('KNA charts · exposure', () => {
  it('uses original due dates, positive outstanding balances and a complete denominator', () => {
    const rows = overdueConcentration(summaries, cutoff, 240_000_000)!;
    expect(rows.map(p => p.cumulative)).toEqual([75, 100]);
    expect(rows[0].amount).toBe(180_000_000);
    expect(overdueConcentration(summaries, cutoff, 180_000_000)).toBeNull();
    expect(overdueConcentration([], cutoff, 0)).toEqual([]);
  });

  it('merges by customer code only, never by a similar name', () => {
    const rows = [undefined, undefined, 'A', 'A'].map((customerCode, i) => ({
      ...summaries[0],
      contract: { ...summaries[0].contract, id: String(i), customerCode },
      installmentStates: [{ ...summaries[0].installmentStates[0], dueDate: '2026-11-01',
        pendingDueDate: '2027-01-01', remaining: 10 }],
    }));
    const clients = overdueConcentration(rows, cutoff, 40)!;
    expect(clients.map(c => c.amount)).toEqual([20, 10, 10]);
    expect(clients[0].count).toBe(2);
  });

  it('excludes missing project dates rather than assigning zero overdue days', () => {
    expect(overdueDays(cutoff, '')).toBeNull();
    expect(overdueDays(cutoff, '2026-02-31')).toBeNull();
    expect(overdueDays(cutoff, '2026-12-12')).toBe(0);
    expect(overdueDays(cutoff, '2026-12-04')).toBe(7);
  });

  it('does not size unpriced stock tiles using cost basis', () => {
    const holdings = [
      { ticker: 'AA', marketValue: 60, unrealizedPnLPct: -3 },
      { ticker: 'BB', marketValue: 40, unrealizedPnLPct: null },
      { ticker: 'CC', marketValue: null, costBasis: 999, missingPrice: true },
    ].map(p => ({ priceDate: '2026-12-11', sector: 'X', missingPrice: false, unrealizedPnLPct: null, ...p }));
    const tiles = pricedHoldings(holdings);
    expect(tiles.map(p => p.weight)).toEqual([60, 40]);
    expect(tiles.map(p => p.percent)).toEqual([-3, null]);
    expect(pricedHoldings(holdings.slice(2))).toEqual([]);
  });
});

describe('KNA charts · rendering', () => {
  it('hides trend lines with fewer than three valid observations', () => {
    const draw = (values: number[]) => renderToStaticMarkup(<Sparkline values={values} label="Trend" />);
    expect(draw([10, 0])).toBe('');
    expect(draw([1, NaN, 4])).toBe('');
    expect(draw([0, 0, 0])).toContain('<svg');
  });

  it('retains click targets and flags only weeks below the reserve', () => {
    const data = [100, -10, 150].map((closingBalance, i) => ({
      weekIndex: i + 1, label: 'T' + (i + 1), fullLabel: 'Week ' + (i + 1), inflow: 0, outflow: 5,
      closingBalance, isLowest: i === 1,
    }));
    const html = renderToStaticMarkup(<ForecastChart data={data} reserve={100} money={String}
      axis={String} onSelect={() => {}} />);
    expect(html).toContain('1 tuần dưới ngưỡng');
    expect(html.match(/aria-label="Week /g)).toHaveLength(3);
    expect(html).not.toMatch(/NaN|Infinity/);
  });

  it('does not create a zero bridge without opening data', () => {
    expect(renderToStaticMarkup(<CashBridge steps={[]} money={String} />)).not.toContain('<svg');
  });
});
