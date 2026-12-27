import type { CfoMasterAnalyticsResult } from './cfoExtensions.ts';
import {
  addDaysISO,
  computeContractSummary,
  computeEntityCurrentCash,
  computeExpenseMetrics,
  computeInternalTransferGroups,
  formatDateVN,
  formatVND,
  getLastDayOfMonth,
  isActiveRecord,
  isDateLocked,
  isDateWithinActiveUnlockWindow,
  isExcludedUnverifiedInternalInflow,
  resolveTransactionFlowGroup,
} from './engine.ts';
import {
  IDLE_CASH_DECISION_DISCLAIMER,
  IDLE_CASH_INELIGIBLE_MESSAGE,
} from './idleCashEngine.ts';
import type { LiquidityMetricCard } from './liquidityMetrics.ts';
import { buildAssetClassLabel } from './quickEntryParser.ts';
import type {
  ApprovedReceivableReduction,
  BankAccountRecord,
  ContractRecord,
  ExpenseRecord,
  InvestmentAssetClass,
  InvestmentCashflowEvent,
  InvestmentRecord,
  LegalEntity,
  ReceiptAllocationAnalysis,
  ReconciliationAllocationOverride,
  TransactionRecord,
  WorkspaceConfig,
} from './types.ts';

// ============================================================================
// MONTHLY ENTRY CYCLE & EXECUTIVE MANAGEMENT REPORT ENGINE (MONTH / QUARTER / YEAR)
// Pure shared domain module — single source of truth, zero hardcoded numbers.
// ============================================================================

export type ReportGranularity = 'month' | 'quarter' | 'year';

export interface ReportPeriodSpec {
  granularity: ReportGranularity;
  year: number;
  month?: number; // 1..12 when granularity === 'month'
  quarter?: 1 | 2 | 3 | 4; // 1..4 when granularity === 'quarter'
}

export interface PeriodWindow {
  granularity: ReportGranularity;
  periodKey: string; // YYYY-MM | YYYY-Q# | YYYY
  label: string; // "Tháng 12/2026" | "Quý 4/2026" | "Năm 2026"
  shortLabel: string; // "T12/2026" | "Q4/2026" | "2026"
  year: number;
  month?: number;
  quarter?: 1 | 2 | 3 | 4;
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  comparison: {
    periodKey: string;
    label: string;
    shortLabel: string;
    startDate: string;
    endDate: string;
  };
}

export interface RecurringCarryOverItem {
  signature: string;
  entityId: string;
  entityShortName: string;
  vendor: string;
  category: string;
  description: string;
  recurrenceCycle: string;
  costBehavior: 'fixed' | 'variable';
  planType: 'planned' | 'unplanned';
  referenceAmount: number;
  lastMonthKey: string;
  enteredInCurrentMonth: boolean;
  matchedCurrentExpenseId?: string;
  matchedCurrentCode?: string;
  matchedCurrentAmount?: number;
  suggestedChatCommand: string;
}

export interface MonthlyEntryCycleStatus {
  monthKey: string; // YYYY-MM
  label: string; // "Tháng 12/2026"
  shortLabel: string; // "T12/2026"
  startDate: string;
  endDate: string;
  isClosed: boolean;
  closedThroughDate: string;
  previousMonthKey: string;
  nextOpenMonthKey: string;
  expenseCount: number;
  expenseTotalPlanned: number;
  expenseTotalActualPaid: number;
  recurringExpenseCount: number;
  investmentCount: number;
  investmentTotalPrincipal: number;
  recurringChecklist: RecurringCarryOverItem[];
  recurringTotalCount: number;
  recurringCompletedCount: number;
  recurringPendingCount: number;
  recurringCompletionPct: number | null;
}

export interface KpiDeltaMetric {
  current: number | null;
  previous: number | null;
  deltaAmount: number | null;
  deltaPct: number | null;
  hasPreviousData: boolean;
}

export interface CashflowTrendPoint {
  key: string;
  label: string;
  startDate: string;
  endDate: string;
  inflow: number;
  outflow: number;
  net: number;
}

export interface CategoryExpenseRow {
  category: string;
  itemCount: number;
  plannedAmount: number;
  incurredAmount: number;
  actualPaidAmount: number;
  remainingAmount: number;
  varianceAmount: number; // incurred/effective - planned
  sharePct: number;
  previousPeriodAmount: number | null;
  deltaPct: number | null;
  recurringCount: number;
  unplannedCount: number;
}

export interface TopVendorExpenseRow {
  vendor: string;
  category: string;
  entityShortName: string;
  count: number;
  plannedAmount: number;
  actualPaidAmount: number;
  remainingAmount: number;
  recurringCount: number;
}

export interface InvestmentAssetClassRow {
  assetClass: InvestmentAssetClass;
  label: string;
  count: number;
  principalAmount: number;
  currentValue: number;
  unrealizedGain: number;
  realizedIncome: number;
  weightedYieldPct: number | null;
  sharePct: number;
}

export interface EntityManagementMatrixRow {
  entityId: string;
  entityCode: string;
  entityShortName: string;
  actualInflow: number;
  actualOutflow: number;
  netCashflow: number;
  expensePlanned: number;
  expenseActualPaid: number;
  bookCashBalance: number | null;
  verifiedAvailableCash: number | null;
  potentialInvestableCash: number | null;
  idleCashEligible: boolean;
  bankReconciledLabel: string;
  investmentCurrentValue: number;
  arRemaining: number;
  apRemaining: number;
}

export interface ExecutiveNarrativeItem {
  id: string;
  severity: 'positive' | 'neutral' | 'warning' | 'critical';
  section: string;
  title: string;
  detail: string;
}

export interface ExecutiveManagementReport {
  period: PeriodWindow;
  entityFilter: string;
  scopeLabel: string;
  generatedAtISO: string;
  cutoffDateISO: string;
  periodCloseStatus: 'closed' | 'partially_closed' | 'open_provisional';
  periodCloseLabel: string;
  dataVerification: {
    bankAccountsTotal: number;
    bankAccountsReconciled: number;
    reconciliationCoveragePct: number | null;
    unconfirmedTxCount: number;
    unmatchedTransferCount: number;
    highSeverityAlertCount: number;
    verificationBadgeLabel: string;
    verificationTone: 'verified' | 'partial' | 'unverified';
  };
  kpis: {
    actualInflow: KpiDeltaMetric;
    actualOutflow: KpiDeltaMetric;
    netCashflow: KpiDeltaMetric;
    operatingInflow: number;
    operatingOutflow: number;
    otherFinanceInflow: number;
    otherFinanceOutflow: number;
    internalTransferVolume: number;
    transactionCountInPeriod: number;
    bookCashBalance: number | null;
    reconciledCashBalance: number | null;
    verifiedAvailableCash: number | null;
    estimatedAvailableCash: number | null;
    potentialInvestableCash: number | null;
    idleCashEligible: boolean;
    idleCashBlockedMessage: string | null;
    idleCashDisclaimer: string;
    investmentTotalPrincipal: number;
    investmentCurrentValue: number;
    investmentUnrealizedGain: number;
    investmentWeightedYieldPct: number | null;
    investmentRealizedIncome: number;
    activeInvestmentCount: number;
  };
  executiveBrief: {
    summaryParagraph: string;
    highlights: ExecutiveNarrativeItem[];
    riskAlerts: ExecutiveNarrativeItem[];
    recommendations: string[];
  };
  cashflowTrend: CashflowTrendPoint[];
  annualMonthlyTrend: CashflowTrendPoint[];
  categoryBreakdown: CategoryExpenseRow[];
  expenseStructure: {
    totalCount: number;
    totalPlanned: number;
    totalIncurred: number;
    totalActualPaid: number;
    totalRemaining: number;
    recurringAmount: number;
    oneOffAmount: number;
    fixedAmount: number;
    variableAmount: number;
    plannedAmount: number;
    unplannedAmount: number;
    unplannedCount: number;
  };
  recurringExpenses: {
    topVendors: TopVendorExpenseRow[];
    periodExpenses: ExpenseRecord[];
    monthlyCycleStatus: MonthlyEntryCycleStatus | null;
  };
  investmentsReport: {
    byAssetClass: InvestmentAssetClassRow[];
    newInvestmentsInPeriod: InvestmentRecord[];
    maturingInPeriodOrSoon: InvestmentRecord[];
    activeInvestments: InvestmentRecord[];
    cashflowEventsInPeriod: InvestmentCashflowEvent[];
  };
  liquidityAndRisk: {
    liquidityMetrics: LiquidityMetricCard[];
    arTotalRemaining: number;
    arOverdueAmount: number;
    arOverdueCount: number;
    arOnTimePct: number | null;
    apTotalRemaining: number;
    apOverdueAmount: number;
    apOverdueCount: number;
    apConfirmedUnpaidAmount: number;
  };
  entityMatrix: EntityManagementMatrixRow[];
}

// ============================================================================
// DATE & PERIOD HELPERS
// ============================================================================

function pad2(n: number): string {
  return String(Math.max(0, Math.floor(n))).padStart(2, '0');
}

export function getMonthKeyFromISO(isoDate?: string | null): string {
  if (!isoDate || !/^\d{4}-\d{2}/.test(isoDate)) return '';
  return isoDate.slice(0, 7);
}

export function shiftMonthKey(monthKey: string, deltaMonths: number): string {
  const m = monthKey.match(/^(\d{4})-(\d{2})$/);
  if (!m) return monthKey;
  const year = Number(m[1]);
  const month1 = Number(m[2]);
  const totalMonths = year * 12 + (month1 - 1) + deltaMonths;
  const nextYear = Math.floor(totalMonths / 12);
  const nextMonth1 = ((totalMonths % 12) + 12) % 12 + 1;
  return `${nextYear}-${pad2(nextMonth1)}`;
}

export function getMonthDateRange(monthKey: string): {
  monthKey: string;
  year: number;
  month: number;
  startDate: string;
  endDate: string;
  label: string;
  shortLabel: string;
} {
  const m = monthKey.match(/^(\d{4})-(\d{2})$/);
  const year = m ? Number(m[1]) : 2026;
  const month = m ? Math.min(12, Math.max(1, Number(m[2]))) : 1;
  const lastDay = getLastDayOfMonth(year, month);
  const normalizedKey = `${year}-${pad2(month)}`;
  return {
    monthKey: normalizedKey,
    year,
    month,
    startDate: `${normalizedKey}-01`,
    endDate: `${normalizedKey}-${pad2(lastDay)}`,
    label: `Tháng ${pad2(month)}/${year}`,
    shortLabel: `T${pad2(month)}/${year}`,
  };
}

export function isMonthPeriodClosed(monthKey: string, closedThroughDate?: string): boolean {
  if (!closedThroughDate || !/^\d{4}-\d{2}-\d{2}$/.test(closedThroughDate)) return false;
  const { endDate } = getMonthDateRange(monthKey);
  return endDate <= closedThroughDate;
}

export function getDefaultActiveEntryMonthKey(
  closedThroughDate: string | undefined,
  referenceDateISO: string,
): string {
  const refMonth = getMonthKeyFromISO(referenceDateISO) || '2026-12';
  if (!closedThroughDate || !/^\d{4}-\d{2}-\d{2}$/.test(closedThroughDate)) {
    return refMonth;
  }
  const closedMonth = getMonthKeyFromISO(closedThroughDate);
  if (!closedMonth) return refMonth;
  const closedRange = getMonthDateRange(closedMonth);
  const firstOpenMonth =
    closedThroughDate >= closedRange.endDate ? shiftMonthKey(closedMonth, 1) : closedMonth;
  return firstOpenMonth > refMonth ? firstOpenMonth : refMonth;
}

export function isDateBlockedByPeriodClose(
  dateISO: string,
  workspace: WorkspaceConfig,
  currentUserUid: string,
): { blocked: boolean; reason: string | null } {
  if (!dateISO || !/^\d{4}-\d{2}-\d{2}$/.test(dateISO)) {
    return { blocked: false, reason: null };
  }
  const closedThrough = workspace.closedThroughDate || '';
  if (!closedThrough || !isDateLocked(dateISO, closedThrough)) {
    return { blocked: false, reason: null };
  }
  if (isDateWithinActiveUnlockWindow(dateISO, workspace, currentUserUid)) {
    return { blocked: false, reason: null };
  }
  return {
    blocked: true,
    reason: `Ngày ${formatDateVN(dateISO)} thuộc kỳ đã chốt sổ (đã khóa đến ${formatDateVN(
      closedThrough,
    )}). Hãy chuyển ngày chứng từ sang kỳ đang mở hoặc yêu cầu Quản trị viên mở khóa kỳ có kiểm toán.`,
  };
}

export function resolveReportPeriodWindow(spec: ReportPeriodSpec): PeriodWindow {
  const year = Math.max(2020, Math.min(2040, Math.round(spec.year)));

  if (spec.granularity === 'month') {
    const month = Math.min(12, Math.max(1, Math.round(spec.month ?? 1)));
    const curKey = `${year}-${pad2(month)}`;
    const cur = getMonthDateRange(curKey);
    const prevKey = shiftMonthKey(curKey, -1);
    const prev = getMonthDateRange(prevKey);
    return {
      granularity: 'month',
      periodKey: cur.monthKey,
      label: cur.label,
      shortLabel: cur.shortLabel,
      year,
      month,
      startDate: cur.startDate,
      endDate: cur.endDate,
      comparison: {
        periodKey: prev.monthKey,
        label: prev.label,
        shortLabel: prev.shortLabel,
        startDate: prev.startDate,
        endDate: prev.endDate,
      },
    };
  }

  if (spec.granularity === 'quarter') {
    const quarter = (
      spec.quarter && spec.quarter >= 1 && spec.quarter <= 4 ? spec.quarter : 1
    ) as 1 | 2 | 3 | 4;
    const startMonth = (quarter - 1) * 3 + 1;
    const endMonth = startMonth + 2;
    const endDay = getLastDayOfMonth(year, endMonth);

    const prevQuarter = (quarter === 1 ? 4 : quarter - 1) as 1 | 2 | 3 | 4;
    const prevYear = quarter === 1 ? year - 1 : year;
    const prevStartMonth = (prevQuarter - 1) * 3 + 1;
    const prevEndMonth = prevStartMonth + 2;
    const prevEndDay = getLastDayOfMonth(prevYear, prevEndMonth);

    return {
      granularity: 'quarter',
      periodKey: `${year}-Q${quarter}`,
      label: `Quý ${quarter}/${year}`,
      shortLabel: `Q${quarter}/${year}`,
      year,
      quarter,
      startDate: `${year}-${pad2(startMonth)}-01`,
      endDate: `${year}-${pad2(endMonth)}-${pad2(endDay)}`,
      comparison: {
        periodKey: `${prevYear}-Q${prevQuarter}`,
        label: `Quý ${prevQuarter}/${prevYear}`,
        shortLabel: `Q${prevQuarter}/${prevYear}`,
        startDate: `${prevYear}-${pad2(prevStartMonth)}-01`,
        endDate: `${prevYear}-${pad2(prevEndMonth)}-${pad2(prevEndDay)}`,
      },
    };
  }

  const prevYear = year - 1;
  return {
    granularity: 'year',
    periodKey: String(year),
    label: `Năm ${year}`,
    shortLabel: `Năm ${year}`,
    year,
    startDate: `${year}-01-01`,
    endDate: `${year}-12-31`,
    comparison: {
      periodKey: String(prevYear),
      label: `Năm ${prevYear}`,
      shortLabel: `Năm ${prevYear}`,
      startDate: `${prevYear}-01-01`,
      endDate: `${prevYear}-12-31`,
    },
  };
}

// ============================================================================
// MONTHLY ENTRY CYCLE COMPUTATION (RECURRING CARRY-OVER + CLOSE STATUS)
// ============================================================================

function normalizeSignatureText(raw?: string): string {
  return (raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function getExpenseEffectiveDate(exp: ExpenseRecord): string {
  return exp.incurredDate || exp.latestPaymentDate || exp.dueDate || '';
}

function buildRecurringSignature(exp: ExpenseRecord): string {
  if (exp.recurringGroupCode?.trim()) {
    return `${exp.entityId}::grp::${normalizeSignatureText(exp.recurringGroupCode)}`;
  }
  const vendorNorm = normalizeSignatureText(exp.vendor || exp.description);
  const categoryNorm = normalizeSignatureText(exp.category);
  return `${exp.entityId}::vc::${vendorNorm}::${categoryNorm}`;
}

function formatCompactChatAmount(amount: number): string {
  if (amount >= 1_000_000_000) {
    const ty = Math.round((amount / 1_000_000_000) * 100) / 100;
    return `${ty}ty`;
  }
  if (amount >= 1_000_000) {
    const tr = Math.round((amount / 1_000_000) * 100) / 100;
    return `${tr}tr`;
  }
  if (amount >= 1_000) {
    return `${Math.round(amount / 1_000)}k`;
  }
  return String(Math.round(amount));
}

export function computeMonthlyEntryCycleStatus(params: {
  monthKey: string;
  expenses: ExpenseRecord[];
  investments: InvestmentRecord[];
  entities: LegalEntity[];
  entityFilter: string;
  workspace: WorkspaceConfig;
}): MonthlyEntryCycleStatus {
  const { monthKey, expenses, investments, entities, entityFilter, workspace } = params;
  const range = getMonthDateRange(monthKey);
  const closedThrough = workspace.closedThroughDate || '';
  const isClosed = isMonthPeriodClosed(range.monthKey, closedThrough);
  const previousMonthKey = shiftMonthKey(range.monthKey, -1);
  const nextOpenMonthKey = shiftMonthKey(range.monthKey, 1);

  const entityMap = new Map(entities.map((e) => [e.id, e]));
  const matchesEntity = (entityId: string) =>
    entityFilter === 'ALL' || !entityFilter || entityId === entityFilter;

  const activeExpenses = expenses.filter(
    (e) => isActiveRecord(e) && e.status !== 'rejected' && matchesEntity(e.entityId),
  );
  const activeInvestments = investments.filter(
    (i) => isActiveRecord(i) && matchesEntity(i.entityId),
  );

  const currentMonthExpenses = activeExpenses.filter((e) => {
    const d = getExpenseEffectiveDate(e);
    return d >= range.startDate && d <= range.endDate;
  });

  const currentMonthInvestments = activeInvestments.filter(
    (i) => i.startDate >= range.startDate && i.startDate <= range.endDate,
  );

  // Build map of current month's recurring signatures
  const currentSignatureMap = new Map<string, ExpenseRecord>();
  for (const exp of currentMonthExpenses) {
    const sig = buildRecurringSignature(exp);
    if (!currentSignatureMap.has(sig)) {
      currentSignatureMap.set(sig, exp);
    }
  }

  // Look back up to 6 prior months for recurring expenses to remind user in the new period
  const lookbackStartMonth = shiftMonthKey(range.monthKey, -6);
  const lookbackStartDate = getMonthDateRange(lookbackStartMonth).startDate;

  const recurringCatalog = new Map<
    string,
    { exp: ExpenseRecord; monthKey: string; refAmount: number }
  >();

  for (const exp of activeExpenses) {
    if (exp.recurrenceType !== 'recurring') continue;
    const d = getExpenseEffectiveDate(exp);
    if (!d || d < lookbackStartDate || d > range.endDate) continue;
    const expMonth = getMonthKeyFromISO(d);
    if (!expMonth) continue;

    // Exclude quarterly/annual items from monthly reminder unless they occurred in previous month or exact cycle
    const cycleLower = normalizeSignatureText(exp.recurrenceCycle);
    if (
      expMonth < range.monthKey &&
      (cycleLower.includes('nam') || cycleLower.includes('year')) &&
      Number(expMonth.slice(5, 7)) !== range.month
    ) {
      continue;
    }

    const sig = buildRecurringSignature(exp);
    const refAmount =
      exp.actualPaidAmount > 0
        ? exp.actualPaidAmount
        : exp.incurredAmount && exp.incurredAmount > 0
          ? exp.incurredAmount
          : exp.plannedAmount;

    const existing = recurringCatalog.get(sig);
    if (!existing || expMonth > existing.monthKey) {
      recurringCatalog.set(sig, { exp, monthKey: expMonth, refAmount });
    }
  }

  const recurringChecklist: RecurringCarryOverItem[] = [];
  for (const [sig, item] of recurringCatalog.entries()) {
    const matchedCurrent = currentSignatureMap.get(sig);
    const entity = entityMap.get(item.exp.entityId);
    const entityShortName = entity?.shortName || item.exp.entityId;
    const cleanEntityToken = entityShortName.replace(/^KNA\s+/i, '').trim() || entityShortName;
    const amtToken = formatCompactChatAmount(Math.max(1000, item.refAmount));
    const descToken = (item.exp.vendor || item.exp.description || item.exp.category).slice(0, 48);

    recurringChecklist.push({
      signature: sig,
      entityId: item.exp.entityId,
      entityShortName,
      vendor: item.exp.vendor || item.exp.description,
      category: item.exp.category || 'Chi phí vận hành thường xuyên',
      description: item.exp.description || item.exp.vendor,
      recurrenceCycle: item.exp.recurrenceCycle || 'Hàng tháng',
      costBehavior: item.exp.costBehavior || 'fixed',
      planType: item.exp.planType || 'planned',
      referenceAmount: item.refAmount,
      lastMonthKey: item.monthKey,
      enteredInCurrentMonth: Boolean(matchedCurrent),
      matchedCurrentExpenseId: matchedCurrent?.id,
      matchedCurrentCode: matchedCurrent?.code,
      matchedCurrentAmount: matchedCurrent
        ? matchedCurrent.actualPaidAmount > 0
          ? matchedCurrent.actualPaidAmount
          : matchedCurrent.plannedAmount
        : undefined,
      suggestedChatCommand: `chi ${amtToken} ${descToken} ${cleanEntityToken} định kỳ`,
    });
  }

  // Sort: Pending items first (largest amount first), then completed items
  recurringChecklist.sort((a, b) => {
    if (a.enteredInCurrentMonth !== b.enteredInCurrentMonth) {
      return a.enteredInCurrentMonth ? 1 : -1;
    }
    return b.referenceAmount - a.referenceAmount;
  });

  const recurringTotalCount = recurringChecklist.length;
  const recurringCompletedCount = recurringChecklist.filter((r) => r.enteredInCurrentMonth).length;
  const recurringPendingCount = recurringTotalCount - recurringCompletedCount;
  const recurringCompletionPct =
    recurringTotalCount > 0
      ? Math.round((recurringCompletedCount / recurringTotalCount) * 100)
      : null;

  return {
    monthKey: range.monthKey,
    label: range.label,
    shortLabel: range.shortLabel,
    startDate: range.startDate,
    endDate: range.endDate,
    isClosed,
    closedThroughDate: closedThrough,
    previousMonthKey,
    nextOpenMonthKey,
    expenseCount: currentMonthExpenses.length,
    expenseTotalPlanned: currentMonthExpenses.reduce((s, e) => s + (e.plannedAmount || 0), 0),
    expenseTotalActualPaid: currentMonthExpenses.reduce((s, e) => s + (e.actualPaidAmount || 0), 0),
    recurringExpenseCount: currentMonthExpenses.filter((e) => e.recurrenceType === 'recurring')
      .length,
    investmentCount: currentMonthInvestments.length,
    investmentTotalPrincipal: currentMonthInvestments.reduce(
      (s, i) => s + (i.principalAmount || 0),
      0,
    ),
    recurringChecklist,
    recurringTotalCount,
    recurringCompletedCount,
    recurringPendingCount,
    recurringCompletionPct,
  };
}

// ============================================================================
// EXECUTIVE MANAGEMENT REPORT COMPUTATION (MONTH / QUARTER / YEAR)
// ============================================================================

function computeKpiDelta(
  current: number,
  previous: number,
  hasPreviousData: boolean,
): KpiDeltaMetric {
  if (!hasPreviousData) {
    return {
      current,
      previous: null,
      deltaAmount: null,
      deltaPct: null,
      hasPreviousData: false,
    };
  }
  const deltaAmount = current - previous;
  const deltaPct =
    previous !== 0 ? Math.round((deltaAmount / Math.abs(previous)) * 1000) / 10 : null;
  return {
    current,
    previous,
    deltaAmount,
    deltaPct,
    hasPreviousData: true,
  };
}

function summarizeCashflowForRange(
  txs: TransactionRecord[],
  startDate: string,
  endDate: string,
): {
  operatingIn: number;
  operatingOut: number;
  otherIn: number;
  otherOut: number;
  internalIn: number;
  internalOut: number;
  totalInflow: number;
  totalOutflow: number;
  netCashflow: number;
  txCount: number;
  unconfirmedCount: number;
} {
  let operatingIn = 0;
  let operatingOut = 0;
  let otherIn = 0;
  let otherOut = 0;
  let internalIn = 0;
  let internalOut = 0;
  let txCount = 0;
  let unconfirmedCount = 0;

  for (const tx of txs) {
    if (!isActiveRecord(tx)) continue;
    if (tx.date < startDate || tx.date > endDate) continue;
    txCount += 1;
    if (!tx.confirmedByAccounting) unconfirmedCount += 1;
    if (isExcludedUnverifiedInternalInflow(tx)) continue;

    const group = resolveTransactionFlowGroup(tx);
    if (group === 'internal_transfer') {
      if (tx.direction === 'inflow') internalIn += tx.amount;
      else internalOut += tx.amount;
    } else if (group === 'other_finance') {
      if (tx.direction === 'inflow') otherIn += tx.amount;
      else otherOut += tx.amount;
    } else {
      if (tx.direction === 'inflow') operatingIn += tx.amount;
      else operatingOut += tx.amount;
    }
  }

  // External / economic inflows & outflows exclude internal transfers to avoid double-counting
  const totalInflow = operatingIn + otherIn;
  const totalOutflow = operatingOut + otherOut;
  return {
    operatingIn,
    operatingOut,
    otherIn,
    otherOut,
    internalIn,
    internalOut,
    totalInflow,
    totalOutflow,
    netCashflow: totalInflow - totalOutflow,
    txCount,
    unconfirmedCount,
  };
}

function buildTrendBuckets(
  period: PeriodWindow,
  txs: TransactionRecord[],
): { mainTrend: CashflowTrendPoint[]; annualMonthlyTrend: CashflowTrendPoint[] } {
  const mainTrend: CashflowTrendPoint[] = [];
  const annualMonthlyTrend: CashflowTrendPoint[] = [];

  if (period.granularity === 'month') {
    // 4-5 weekly buckets inside the month
    let cursor = period.startDate;
    let weekNo = 1;
    while (cursor <= period.endDate) {
      const candidateEnd = addDaysISO(cursor, 6);
      const bucketEnd = candidateEnd > period.endDate ? period.endDate : candidateEnd;
      const s = summarizeCashflowForRange(txs, cursor, bucketEnd);
      mainTrend.push({
        key: `${period.periodKey}-W${weekNo}`,
        label: `Tuần ${weekNo} (${cursor.slice(8, 10)}–${bucketEnd.slice(8, 10)}/${period.periodKey.slice(5, 7)})`,
        startDate: cursor,
        endDate: bucketEnd,
        inflow: s.totalInflow,
        outflow: s.totalOutflow,
        net: s.netCashflow,
      });
      cursor = addDaysISO(bucketEnd, 1);
      weekNo += 1;
    }
    return { mainTrend, annualMonthlyTrend };
  }

  if (period.granularity === 'quarter') {
    const startMonth = ((period.quarter ?? 1) - 1) * 3 + 1;
    for (let m = startMonth; m < startMonth + 3; m += 1) {
      const mRange = getMonthDateRange(`${period.year}-${pad2(m)}`);
      const s = summarizeCashflowForRange(txs, mRange.startDate, mRange.endDate);
      mainTrend.push({
        key: mRange.monthKey,
        label: mRange.shortLabel,
        startDate: mRange.startDate,
        endDate: mRange.endDate,
        inflow: s.totalInflow,
        outflow: s.totalOutflow,
        net: s.netCashflow,
      });
    }
    return { mainTrend, annualMonthlyTrend };
  }

  // Annual: mainTrend = 4 quarters, annualMonthlyTrend = 12 months
  for (let q = 1; q <= 4; q += 1) {
    const qWin = resolveReportPeriodWindow({
      granularity: 'quarter',
      year: period.year,
      quarter: q as 1 | 2 | 3 | 4,
    });
    const s = summarizeCashflowForRange(txs, qWin.startDate, qWin.endDate);
    mainTrend.push({
      key: qWin.periodKey,
      label: qWin.shortLabel,
      startDate: qWin.startDate,
      endDate: qWin.endDate,
      inflow: s.totalInflow,
      outflow: s.totalOutflow,
      net: s.netCashflow,
    });
  }

  for (let m = 1; m <= 12; m += 1) {
    const mRange = getMonthDateRange(`${period.year}-${pad2(m)}`);
    const s = summarizeCashflowForRange(txs, mRange.startDate, mRange.endDate);
    annualMonthlyTrend.push({
      key: mRange.monthKey,
      label: `T${pad2(m)}`,
      startDate: mRange.startDate,
      endDate: mRange.endDate,
      inflow: s.totalInflow,
      outflow: s.totalOutflow,
      net: s.netCashflow,
    });
  }

  return { mainTrend, annualMonthlyTrend };
}

export function computeExecutiveManagementReport(params: {
  spec: ReportPeriodSpec;
  entityFilter: string;
  cutoffDateISO: string;
  workspace: WorkspaceConfig;
  contracts: ContractRecord[];
  expenses: ExpenseRecord[];
  bankAccounts: BankAccountRecord[];
  transactions: TransactionRecord[];
  investments: InvestmentRecord[];
  investmentCashflows: InvestmentCashflowEvent[];
  allocationAnalysis: ReceiptAllocationAnalysis;
  cfoAnalytics: CfoMasterAnalyticsResult;
  reconciliationOverrides?: ReconciliationAllocationOverride[];
  approvedReductions?: ApprovedReceivableReduction[];
}): ExecutiveManagementReport {
  const {
    spec,
    entityFilter,
    cutoffDateISO,
    workspace,
    contracts,
    expenses,
    bankAccounts,
    transactions,
    investments,
    investmentCashflows,
    allocationAnalysis,
    cfoAnalytics,
    reconciliationOverrides,
    approvedReductions,
  } = params;

  const period = resolveReportPeriodWindow(spec);
  const entities = workspace.entities;
  const entityMap = new Map(entities.map((e) => [e.id, e]));
  const matchesEntity = (entityId: string) =>
    entityFilter === 'ALL' || !entityFilter || entityId === entityFilter;

  const scopeLabel =
    entityFilter === 'ALL'
      ? 'Hợp nhất toàn KNA Group'
      : entityMap.get(entityFilter)?.name || entityFilter;

  const scopedTxs = transactions.filter((t) => isActiveRecord(t) && matchesEntity(t.entityId));
  const scopedExpenses = expenses.filter(
    (e) => isActiveRecord(e) && e.status !== 'rejected' && matchesEntity(e.entityId),
  );
  const scopedContracts = contracts.filter((c) => isActiveRecord(c) && matchesEntity(c.entityId));
  const scopedInvestments = investments.filter(
    (i) => isActiveRecord(i) && matchesEntity(i.entityId),
  );
  const scopedInvCashflows = investmentCashflows.filter(
    (cf) => cf.status !== 'cancelled' && matchesEntity(cf.entityId),
  );

  // Period close status
  const closedThrough = workspace.closedThroughDate || '';
  let periodCloseStatus: 'closed' | 'partially_closed' | 'open_provisional' = 'open_provisional';
  let periodCloseLabel = 'Kỳ đang mở — số liệu tạm tính';
  if (closedThrough && /^\d{4}-\d{2}-\d{2}$/.test(closedThrough)) {
    if (closedThrough >= period.endDate) {
      periodCloseStatus = 'closed';
      periodCloseLabel = `Đã chốt sổ kỳ (khóa đến ${formatDateVN(closedThrough)})`;
    } else if (closedThrough >= period.startDate) {
      periodCloseStatus = 'partially_closed';
      periodCloseLabel = `Đã chốt một phần đến ${formatDateVN(closedThrough)}`;
    }
  }

  // 1) Cashflow KPIs (current vs comparison period)
  const curCash = summarizeCashflowForRange(scopedTxs, period.startDate, period.endDate);
  const prevCash = summarizeCashflowForRange(
    scopedTxs,
    period.comparison.startDate,
    period.comparison.endDate,
  );
  const hasPrevCash = prevCash.txCount > 0;

  const actualInflow = computeKpiDelta(curCash.totalInflow, prevCash.totalInflow, hasPrevCash);
  const actualOutflow = computeKpiDelta(curCash.totalOutflow, prevCash.totalOutflow, hasPrevCash);
  const netCashflow = computeKpiDelta(curCash.netCashflow, prevCash.netCashflow, hasPrevCash);

  // Internal transfers check inside period
  const periodTxs = scopedTxs.filter(
    (t) => t.date >= period.startDate && t.date <= period.endDate,
  );
  const transferGroups = computeInternalTransferGroups(periodTxs);
  const unmatchedTransferCount = transferGroups.filter((g) => !g.isMatched).length;

  // 2) Liquidity A1 & Idle Cash A2 (strictly from shared cfoAnalytics)
  const standardizedLiq = cfoAnalytics.liquidity.standardized;
  const idleAssessment = cfoAnalytics.forecastComparison.idleCashAssessment;

  const bankAccountsTotal = standardizedLiq.bankAccountsTotal;
  const bankAccountsReconciled = standardizedLiq.bankAccountsReconciled;
  const reconciliationCoveragePct = standardizedLiq.bankReconciliationCoveragePct;
  const highSeverityAlertCount = cfoAnalytics.reconciliation.highSeverityCount;

  const verificationTone: 'verified' | 'partial' | 'unverified' =
    bankAccountsTotal > 0 && bankAccountsReconciled === bankAccountsTotal && highSeverityAlertCount === 0
      ? 'verified'
      : bankAccountsReconciled > 0
        ? 'partial'
        : 'unverified';

  const verificationBadgeLabel =
    verificationTone === 'verified'
      ? `Đã đối chiếu đủ ${bankAccountsReconciled}/${bankAccountsTotal} TK sao kê`
      : verificationTone === 'partial'
        ? `Mới đối chiếu ${bankAccountsReconciled}/${bankAccountsTotal} TK sao kê`
        : bankAccountsTotal === 0
          ? 'Chưa có danh mục tài khoản ngân hàng'
          : `Chưa đối chiếu sao kê (0/${bankAccountsTotal} TK)`;

  // 3) Trend buckets
  const { mainTrend: cashflowTrend, annualMonthlyTrend } = buildTrendBuckets(period, scopedTxs);

  // 4) Expense Category & Structure Breakdown in Period
  const periodExpenses = scopedExpenses.filter((e) => {
    const d = getExpenseEffectiveDate(e);
    return d >= period.startDate && d <= period.endDate;
  });
  const prevPeriodExpenses = scopedExpenses.filter((e) => {
    const d = getExpenseEffectiveDate(e);
    return d >= period.comparison.startDate && d <= period.comparison.endDate;
  });

  const prevByCat = new Map<string, number>();
  for (const e of prevPeriodExpenses) {
    const cat = e.category?.trim() || 'Chi phí khác';
    const amt = e.actualPaidAmount > 0 ? e.actualPaidAmount : e.incurredAmount || e.plannedAmount;
    prevByCat.set(cat, (prevByCat.get(cat) || 0) + amt);
  }
  const hasPrevExpenses = prevPeriodExpenses.length > 0;

  const catAgg = new Map<
    string,
    {
      itemCount: number;
      plannedAmount: number;
      incurredAmount: number;
      actualPaidAmount: number;
      remainingAmount: number;
      recurringCount: number;
      unplannedCount: number;
    }
  >();

  let expTotalPlanned = 0;
  let expTotalIncurred = 0;
  let expTotalActualPaid = 0;
  let expTotalRemaining = 0;
  let recurringAmount = 0;
  let oneOffAmount = 0;
  let fixedAmount = 0;
  let variableAmount = 0;
  let plannedTypeAmount = 0;
  let unplannedTypeAmount = 0;
  let unplannedCount = 0;

  const vendorAgg = new Map<
    string,
    {
      vendor: string;
      category: string;
      entityShortName: string;
      count: number;
      plannedAmount: number;
      actualPaidAmount: number;
      remainingAmount: number;
      recurringCount: number;
    }
  >();

  for (const e of periodExpenses) {
    const m = computeExpenseMetrics(e, cutoffDateISO);
    const cat = e.category?.trim() || 'Chi phí khác';
    const cur = catAgg.get(cat) || {
      itemCount: 0,
      plannedAmount: 0,
      incurredAmount: 0,
      actualPaidAmount: 0,
      remainingAmount: 0,
      recurringCount: 0,
      unplannedCount: 0,
    };
    cur.itemCount += 1;
    cur.plannedAmount += e.plannedAmount || 0;
    cur.incurredAmount += m.effectiveObligation;
    cur.actualPaidAmount += e.actualPaidAmount || 0;
    cur.remainingAmount += m.remainingExpected;
    if (e.recurrenceType === 'recurring') cur.recurringCount += 1;
    if (e.planType === 'unplanned') cur.unplannedCount += 1;
    catAgg.set(cat, cur);

    expTotalPlanned += e.plannedAmount || 0;
    expTotalIncurred += m.effectiveObligation;
    expTotalActualPaid += e.actualPaidAmount || 0;
    expTotalRemaining += m.remainingExpected;

    const basisAmt = e.actualPaidAmount > 0 ? e.actualPaidAmount : m.effectiveObligation;
    if (e.recurrenceType === 'recurring') recurringAmount += basisAmt;
    else oneOffAmount += basisAmt;

    if (e.costBehavior === 'variable') variableAmount += basisAmt;
    else fixedAmount += basisAmt;

    if (e.planType === 'unplanned') {
      unplannedTypeAmount += basisAmt;
      unplannedCount += 1;
    } else {
      plannedTypeAmount += basisAmt;
    }

    const vendorName = e.vendor?.trim() || e.description?.trim() || 'Chưa rõ NCC';
    const entityShort = entityMap.get(e.entityId)?.shortName || e.entityId;
    const vKey = `${e.entityId}::${normalizeSignatureText(vendorName)}`;
    const vCur = vendorAgg.get(vKey) || {
      vendor: vendorName,
      category: cat,
      entityShortName: entityShort,
      count: 0,
      plannedAmount: 0,
      actualPaidAmount: 0,
      remainingAmount: 0,
      recurringCount: 0,
    };
    vCur.count += 1;
    vCur.plannedAmount += e.plannedAmount || 0;
    vCur.actualPaidAmount += e.actualPaidAmount || 0;
    vCur.remainingAmount += m.remainingExpected;
    if (e.recurrenceType === 'recurring') vCur.recurringCount += 1;
    vendorAgg.set(vKey, vCur);
  }

  const totalCatDenominator = Math.max(1, expTotalIncurred > 0 ? expTotalIncurred : expTotalActualPaid);
  const categoryBreakdown: CategoryExpenseRow[] = Array.from(catAgg.entries())
    .map(([category, v]) => {
      const curAmt = v.actualPaidAmount > 0 ? v.actualPaidAmount : v.incurredAmount;
      const prevAmt = hasPrevExpenses ? prevByCat.get(category) ?? 0 : null;
      const deltaPct =
        prevAmt !== null && prevAmt > 0
          ? Math.round(((curAmt - prevAmt) / prevAmt) * 1000) / 10
          : null;
      return {
        category,
        itemCount: v.itemCount,
        plannedAmount: v.plannedAmount,
        incurredAmount: v.incurredAmount,
        actualPaidAmount: v.actualPaidAmount,
        remainingAmount: v.remainingAmount,
        varianceAmount: v.incurredAmount - v.plannedAmount,
        sharePct:
          expTotalIncurred > 0 || expTotalActualPaid > 0
            ? Math.round((v.incurredAmount / totalCatDenominator) * 1000) / 10
            : 0,
        previousPeriodAmount: prevAmt,
        deltaPct,
        recurringCount: v.recurringCount,
        unplannedCount: v.unplannedCount,
      };
    })
    .sort((a, b) => b.incurredAmount - a.incurredAmount);

  const topVendors = Array.from(vendorAgg.values())
    .sort((a, b) => b.actualPaidAmount + b.remainingAmount - (a.actualPaidAmount + a.remainingAmount))
    .slice(0, 12);

  // Monthly cycle status (when viewing monthly report)
  const monthlyCycleStatus =
    period.granularity === 'month'
      ? computeMonthlyEntryCycleStatus({
          monthKey: period.periodKey,
          expenses,
          investments,
          entities,
          entityFilter,
          workspace,
        })
      : null;

  // 5) K Capital Investment Portfolio Report
  const activeInvestments = scopedInvestments.filter((i) => i.status === 'active');
  const investmentTotalPrincipal = activeInvestments.reduce(
    (s, i) => s + (i.principalAmount || 0),
    0,
  );
  const investmentCurrentValue = activeInvestments.reduce(
    (s, i) => s + (i.currentValue || i.principalAmount || 0),
    0,
  );
  const investmentUnrealizedGain = investmentCurrentValue - investmentTotalPrincipal;
  const investmentRealizedIncome = scopedInvestments.reduce(
    (s, i) => s + (i.realizedIncome || 0),
    0,
  );
  const investmentWeightedYieldPct =
    investmentTotalPrincipal > 0
      ? Math.round(
          (activeInvestments.reduce(
            (s, i) => s + (i.principalAmount || 0) * (i.expectedYieldPct || 0),
            0,
          ) /
            investmentTotalPrincipal) *
            100,
        ) / 100
      : null;

  const assetClassesOrder: InvestmentAssetClass[] = [
    'term_deposit',
    'bond',
    'equity_fund',
    'capital_project',
  ];
  const byAssetClass: InvestmentAssetClassRow[] = assetClassesOrder
    .map((ac) => {
      const items = activeInvestments.filter((i) => i.assetClass === ac);
      const principal = items.reduce((s, i) => s + (i.principalAmount || 0), 0);
      const nav = items.reduce((s, i) => s + (i.currentValue || i.principalAmount || 0), 0);
      const realized = scopedInvestments
        .filter((i) => i.assetClass === ac)
        .reduce((s, i) => s + (i.realizedIncome || 0), 0);
      const weightedYield =
        principal > 0
          ? Math.round(
              (items.reduce((s, i) => s + (i.principalAmount || 0) * (i.expectedYieldPct || 0), 0) /
                principal) *
                100,
            ) / 100
          : null;
      return {
        assetClass: ac,
        label: buildAssetClassLabel(ac),
        count: items.length,
        principalAmount: principal,
        currentValue: nav,
        unrealizedGain: nav - principal,
        realizedIncome: realized,
        weightedYieldPct: weightedYield,
        sharePct:
          investmentCurrentValue > 0
            ? Math.round((nav / investmentCurrentValue) * 1000) / 10
            : 0,
      };
    })
    .filter((row) => row.count > 0 || row.realizedIncome > 0);

  const newInvestmentsInPeriod = scopedInvestments
    .filter((i) => i.startDate >= period.startDate && i.startDate <= period.endDate)
    .sort((a, b) => b.startDate.localeCompare(a.startDate));

  const maturityHorizonEnd = addDaysISO(period.endDate, 60);
  const maturingInPeriodOrSoon = activeInvestments
    .filter((i) => i.maturityDate && i.maturityDate >= period.startDate && i.maturityDate <= maturityHorizonEnd)
    .sort((a, b) => a.maturityDate.localeCompare(b.maturityDate));

  const cashflowEventsInPeriod = scopedInvCashflows
    .filter((cf) => cf.scheduledDate >= period.startDate && cf.scheduledDate <= period.endDate)
    .sort((a, b) => a.scheduledDate.localeCompare(b.scheduledDate));

  // 6) AR & AP Summary
  let arTotalRemaining = 0;
  let arOverdueAmount = 0;
  let arOverdueCount = 0;
  for (const contract of scopedContracts) {
    const summary = computeContractSummary(
      contract,
      scopedTxs,
      cutoffDateISO,
      undefined,
      allocationAnalysis,
      { reconciliationOverrides, approvedReductions },
    );
    arTotalRemaining += summary.totalRemaining;
    for (const inst of summary.installmentStates) {
      if (inst.isOverdue && inst.remaining > 0) {
        arOverdueAmount += inst.remaining;
        arOverdueCount += 1;
      }
    }
  }

  let apTotalRemaining = 0;
  let apOverdueAmount = 0;
  let apOverdueCount = 0;
  let apConfirmedUnpaidAmount = 0;
  for (const exp of scopedExpenses) {
    const m = computeExpenseMetrics(exp, cutoffDateISO);
    apTotalRemaining += m.remainingExpected;
    if (m.isOverdue && m.remainingExpected > 0) {
      apOverdueAmount += m.remainingExpected;
      apOverdueCount += 1;
    }
    if (exp.confirmedUnpaid && m.remainingExpected > 0) {
      apConfirmedUnpaidAmount += m.remainingExpected;
    }
  }

  // 7) Per-Entity Matrix (independent per legal entity, NO cross-entity cash netting)
  const targetEntities =
    entityFilter === 'ALL'
      ? entities
      : entities.filter((e) => e.id === entityFilter);

  const entityMatrix: EntityManagementMatrixRow[] = targetEntities.map((ent) => {
    const entTxs = transactions.filter((t) => isActiveRecord(t) && t.entityId === ent.id);
    const entCash = summarizeCashflowForRange(entTxs, period.startDate, period.endDate);
    const entPeriodExp = expenses.filter((e) => {
      if (!isActiveRecord(e) || e.status === 'rejected' || e.entityId !== ent.id) return false;
      const d = getExpenseEffectiveDate(e);
      return d >= period.startDate && d <= period.endDate;
    });
    const entAllExp = expenses.filter(
      (e) => isActiveRecord(e) && e.status !== 'rejected' && e.entityId === ent.id,
    );
    const entContracts = contracts.filter((c) => isActiveRecord(c) && c.entityId === ent.id);
    const entActiveInv = investments.filter(
      (i) => isActiveRecord(i) && i.status === 'active' && i.entityId === ent.id,
    );

    const idleRow = idleAssessment.entityEvaluations.find((r) => r.entityId === ent.id);
    const entBookCash = computeEntityCurrentCash({
      entityId: ent.id,
      bankAccounts,
      transactions,
      referenceDateISO: cutoffDateISO,
      fallbackOpeningDate: workspace.openingBalanceDate,
    });

    const entArRemaining = entContracts.reduce((sum, c) => {
      return (
        sum +
        computeContractSummary(c, entTxs, cutoffDateISO, undefined, allocationAnalysis, {
          reconciliationOverrides,
          approvedReductions,
        }).totalRemaining
      );
    }, 0);
    const entApRemaining = entAllExp.reduce(
      (sum, e) => sum + computeExpenseMetrics(e, cutoffDateISO).remainingExpected,
      0,
    );

    const verifiedAvailable =
      idleRow && idleRow.isBankFullyReconciled && idleRow.openingVerifiedOrBookCash !== null
        ? Math.max(0, idleRow.openingVerifiedOrBookCash - (idleRow.restrictedCash ?? 0))
        : null;

    return {
      entityId: ent.id,
      entityCode: ent.code,
      entityShortName: ent.shortName,
      actualInflow: entCash.totalInflow,
      actualOutflow: entCash.totalOutflow,
      netCashflow: entCash.netCashflow,
      expensePlanned: entPeriodExp.reduce((s, e) => s + (e.plannedAmount || 0), 0),
      expenseActualPaid: entPeriodExp.reduce((s, e) => s + (e.actualPaidAmount || 0), 0),
      bookCashBalance: entBookCash,
      verifiedAvailableCash: verifiedAvailable,
      potentialInvestableCash: idleRow?.isEligible ? idleRow.potentialInvestableCash : null,
      idleCashEligible: Boolean(idleRow?.isEligible),
      bankReconciledLabel: idleRow
        ? `${idleRow.bankAccountsReconciled}/${idleRow.bankAccountsTotal} TK`
        : 'Chưa có TK',
      investmentCurrentValue: entActiveInv.reduce(
        (s, i) => s + (i.currentValue || i.principalAmount || 0),
        0,
      ),
      arRemaining: entArRemaining,
      apRemaining: entApRemaining,
    };
  });

  // 8) Deterministic Fact-Grounded Executive Narrative & Risk Alerts (zero hallucinated numbers)
  const highlights: ExecutiveNarrativeItem[] = [];
  const riskAlerts: ExecutiveNarrativeItem[] = [];
  const recommendations: string[] = [];

  if (curCash.txCount === 0) {
    highlights.push({
      id: 'no-tx-in-period',
      severity: 'neutral',
      section: 'Thu – Chi',
      title: `Chưa ghi nhận giao dịch thu chi trong ${period.label}`,
      detail: `Không có giao dịch sổ cái nào phát sinh từ ${formatDateVN(period.startDate)} đến ${formatDateVN(period.endDate)} cho phạm vi ${scopeLabel}.`,
    });
  } else {
    const netPositive = curCash.netCashflow >= 0;
    const momNote =
      netCashflow.hasPreviousData && netCashflow.deltaAmount !== null
        ? ` (${netCashflow.deltaAmount >= 0 ? 'tăng' : 'giảm'} ${formatVND(
            Math.abs(netCashflow.deltaAmount),
            true,
          )} so với ${period.comparison.shortLabel})`
        : '';
    highlights.push({
      id: 'cashflow-net',
      severity: netPositive ? 'positive' : 'warning',
      section: 'Dòng tiền ròng',
      title: netPositive
        ? `Dòng tiền ròng dương ${formatVND(curCash.netCashflow, true)} trong ${period.shortLabel}`
        : `Dòng tiền ròng âm ${formatVND(curCash.netCashflow, true)} trong ${period.shortLabel}`,
      detail: `Thực thu đạt ${formatVND(curCash.totalInflow)} và thực chi ${formatVND(
        curCash.totalOutflow,
      )}${momNote}.`,
    });
  }

  if (categoryBreakdown.length > 0) {
    const topCat = categoryBreakdown[0];
    highlights.push({
      id: 'top-expense-cat',
      severity: topCat.varianceAmount > 0 ? 'warning' : 'neutral',
      section: 'Cơ cấu chi phí',
      title: `Nhóm chi lớn nhất: ${topCat.category} (${topCat.sharePct}% tổng chi)`,
      detail: `Tổng phát sinh ${formatVND(topCat.incurredAmount)} (đã thanh toán ${formatVND(
        topCat.actualPaidAmount,
      )}${
        topCat.varianceAmount > 0
          ? `, vượt kế hoạch ${formatVND(topCat.varianceAmount)}`
          : topCat.varianceAmount < 0
            ? `, tiết kiệm ${formatVND(Math.abs(topCat.varianceAmount))} so với dự toán`
            : ', khớp sát dự toán'
      }).`,
    });
  }

  if (activeInvestments.length > 0) {
    highlights.push({
      id: 'investment-portfolio',
      severity: 'positive',
      section: 'Đầu tư K Capital',
      title: `Danh mục đầu tư tiền nhàn rỗi đạt ${formatVND(investmentCurrentValue, true)}`,
      detail: `${activeInvestments.length} khoản đang hiệu lực (giá vốn ${formatVND(
        investmentTotalPrincipal,
      )}, lợi suất bình quân dự kiến ${
        investmentWeightedYieldPct !== null ? `${investmentWeightedYieldPct}%/năm` : 'chưa đủ dữ liệu'
      }${
        investmentUnrealizedGain !== 0
          ? `, chênh lệch định giá ${investmentUnrealizedGain >= 0 ? '+' : ''}${formatVND(
              investmentUnrealizedGain,
            )}`
          : ''
      }).`,
    });
  }

  // Risk alerts strictly grounded in actual metrics
  if (verificationTone !== 'verified') {
    riskAlerts.push({
      id: 'risk-bank-recon',
      severity: 'critical',
      section: 'Xác minh sao kê',
      title: `Thanh khoản chưa được xác minh đủ 100% (${bankAccountsReconciled}/${bankAccountsTotal} tài khoản)`,
      detail:
        'Số dư sổ sách chưa được đối chiếu đầy đủ với sao kê ngân hàng; hệ thống tự động khóa hạn mức đầu tư tiền nhàn rỗi (A2) để đảm bảo an toàn.',
    });
    recommendations.push(
      `Hoàn tất nhập mốc sao kê ngân hàng cho ${Math.max(
        0,
        bankAccountsTotal - bankAccountsReconciled,
      )} tài khoản còn lại để mở khóa chỉ tiêu Tiền khả dụng xác minh (A1) và Hạn mức đầu tư (A2).`,
    );
  }

  if (unplannedCount > 0) {
    riskAlerts.push({
      id: 'risk-unplanned-expense',
      severity: 'warning',
      section: 'Kỷ luật chi phí',
      title: `Phát sinh ${unplannedCount} khoản chi ngoài kế hoạch (${formatVND(unplannedTypeAmount, true)})`,
      detail: `Chiếm ${
        expTotalIncurred > 0 ? Math.round((unplannedTypeAmount / expTotalIncurred) * 100) : 0
      }% tổng phát sinh chi phí trong ${period.shortLabel}; cần rà soát nguyên nhân và cập nhật định mức kỳ sau.`,
    });
  }

  if (arOverdueAmount > 0) {
    riskAlerts.push({
      id: 'risk-ar-overdue',
      severity: 'critical',
      section: 'Công nợ phải thu',
      title: `Công nợ quá hạn cần đôn đốc: ${formatVND(arOverdueAmount, true)} (${arOverdueCount} đợt thu)`,
      detail: `Tổng công nợ phải thu còn lại là ${formatVND(
        arTotalRemaining,
      )}, trong đó tỷ lệ quá hạn chiếm ${
        arTotalRemaining > 0 ? Math.round((arOverdueAmount / arTotalRemaining) * 100) : 0
      }%.`,
    });
    recommendations.push(
      `Ưu tiên thu hồi ${arOverdueCount} đợt công nợ quá hạn (${formatVND(
        arOverdueAmount,
        true,
      )}) và cập nhật ngày thu dự kiến thực tế trên lịch dự báo 13 tuần.`,
    );
  }

  if (monthlyCycleStatus && monthlyCycleStatus.recurringPendingCount > 0) {
    riskAlerts.push({
      id: 'risk-recurring-pending',
      severity: 'warning',
      section: 'Hoàn tất kỳ nhập',
      title: `Còn ${monthlyCycleStatus.recurringPendingCount}/${monthlyCycleStatus.recurringTotalCount} khoản chi định kỳ chưa nhập trong ${period.shortLabel}`,
      detail:
        'Các khoản định kỳ từ kỳ trước chưa xuất hiện đầy đủ trong tháng này; nên hoàn tất nhập liệu trước khi chốt sổ tháng.',
    });
    recommendations.push(
      `Mở Nhập nhanh để kiểm tra và bổ sung ${monthlyCycleStatus.recurringPendingCount} khoản chi định kỳ còn thiếu trước khi chốt kỳ ${period.shortLabel}.`,
    );
  }

  if (unmatchedTransferCount > 0) {
    riskAlerts.push({
      id: 'risk-internal-transfer',
      severity: 'warning',
      section: 'Luân chuyển nội bộ',
      title: `${unmatchedTransferCount} cụm chuyển tiền nội bộ chưa khớp đủ 2 vế trong kỳ`,
      detail: 'Cần đối chiếu vế đi và vế đến để tránh lệch số dư giữa các pháp nhân.',
    });
  }

  if (maturingInPeriodOrSoon.length > 0) {
    const maturingTotal = maturingInPeriodOrSoon.reduce((s, i) => s + i.principalAmount, 0);
    recommendations.push(
      `Chuẩn bị phương án tái tục hoặc rút vốn về thanh khoản cho ${maturingInPeriodOrSoon.length} khoản đầu tư đáo hạn trong 60 ngày tới (tổng gốc ${formatVND(
        maturingTotal,
        true,
      )}).`,
    );
  }

  if (idleAssessment.isEligible && (idleAssessment.potentialInvestableCash ?? 0) > 0) {
    recommendations.push(
      `Hạn mức tiền nhàn rỗi đủ điều kiện xem xét phân bổ đạt ${formatVND(
        idleAssessment.potentialInvestableCash ?? 0,
        true,
      )} (sau đệm an toàn từng tuần). ${IDLE_CASH_DECISION_DISCLAIMER}`,
    );
  } else if (!idleAssessment.isEligible) {
    recommendations.push(idleAssessment.blockedMessage || IDLE_CASH_INELIGIBLE_MESSAGE);
  }

  if (recommendations.length === 0) {
    recommendations.push(
      `Duy trì lịch đối chiếu sao kê định kỳ và chốt kỳ ${period.shortLabel} đúng hạn để bảo đảm dữ liệu quản trị xuyên suốt.`,
    );
  }

  const summaryParts: string[] = [
    `Trong ${period.label} (${scopeLabel}), hệ thống ghi nhận thực thu ${formatVND(
      curCash.totalInflow,
    )} và thực chi ${formatVND(curCash.totalOutflow)}, tạo dòng tiền ròng ${
      curCash.netCashflow >= 0 ? '+' : ''
    }${formatVND(curCash.netCashflow)}.`,
    `Tổng chi phí phát sinh trong kỳ đạt ${formatVND(expTotalIncurred)} (${
      periodExpenses.length
    } khoản, trong đó đã chi ${formatVND(expTotalActualPaid)} và còn phải trả ${formatVND(
      expTotalRemaining,
    )}).`,
    standardizedLiq.verifiedAvailableCash !== null
      ? `Thanh khoản khả dụng đã xác minh sao kê đạt ${formatVND(
          standardizedLiq.verifiedAvailableCash,
        )}${
          idleAssessment.isEligible && idleAssessment.potentialInvestableCash !== null
            ? `, hạn mức đầu tư tiền nhàn rỗi ước tính ${formatVND(
                idleAssessment.potentialInvestableCash,
              )}.`
            : '.'
        }`
      : `Hiện mới đối chiếu sao kê ${bankAccountsReconciled}/${bankAccountsTotal} tài khoản nên chỉ tiêu Thanh khoản khả dụng xác minh và Hạn mức đầu tư tiền nhàn rỗi đang ở trạng thái Chưa đủ dữ liệu.`,
  ];

  return {
    period,
    entityFilter,
    scopeLabel,
    generatedAtISO: new Date().toISOString(),
    cutoffDateISO,
    periodCloseStatus,
    periodCloseLabel,
    dataVerification: {
      bankAccountsTotal,
      bankAccountsReconciled,
      reconciliationCoveragePct,
      unconfirmedTxCount: curCash.unconfirmedCount,
      unmatchedTransferCount,
      highSeverityAlertCount,
      verificationBadgeLabel,
      verificationTone,
    },
    kpis: {
      actualInflow,
      actualOutflow,
      netCashflow,
      operatingInflow: curCash.operatingIn,
      operatingOutflow: curCash.operatingOut,
      otherFinanceInflow: curCash.otherIn,
      otherFinanceOutflow: curCash.otherOut,
      internalTransferVolume: Math.max(curCash.internalIn, curCash.internalOut),
      transactionCountInPeriod: curCash.txCount,
      bookCashBalance: standardizedLiq.bookCashBalance,
      reconciledCashBalance: standardizedLiq.reconciledCashBalance,
      verifiedAvailableCash: standardizedLiq.verifiedAvailableCash,
      estimatedAvailableCash: standardizedLiq.estimatedAvailableCash,
      potentialInvestableCash: idleAssessment.isEligible
        ? idleAssessment.potentialInvestableCash
        : null,
      idleCashEligible: idleAssessment.isEligible,
      idleCashBlockedMessage: idleAssessment.isEligible
        ? null
        : idleAssessment.blockedMessage || IDLE_CASH_INELIGIBLE_MESSAGE,
      idleCashDisclaimer: idleAssessment.disclaimer || IDLE_CASH_DECISION_DISCLAIMER,
      investmentTotalPrincipal,
      investmentCurrentValue,
      investmentUnrealizedGain,
      investmentWeightedYieldPct,
      investmentRealizedIncome,
      activeInvestmentCount: activeInvestments.length,
    },
    executiveBrief: {
      summaryParagraph: summaryParts.join(' '),
      highlights,
      riskAlerts,
      recommendations,
    },
    cashflowTrend,
    annualMonthlyTrend,
    categoryBreakdown,
    expenseStructure: {
      totalCount: periodExpenses.length,
      totalPlanned: expTotalPlanned,
      totalIncurred: expTotalIncurred,
      totalActualPaid: expTotalActualPaid,
      totalRemaining: expTotalRemaining,
      recurringAmount,
      oneOffAmount,
      fixedAmount,
      variableAmount,
      plannedAmount: plannedTypeAmount,
      unplannedAmount: unplannedTypeAmount,
      unplannedCount,
    },
    recurringExpenses: {
      topVendors,
      periodExpenses: [...periodExpenses].sort((a, b) =>
        getExpenseEffectiveDate(b).localeCompare(getExpenseEffectiveDate(a)),
      ),
      monthlyCycleStatus,
    },
    investmentsReport: {
      byAssetClass,
      newInvestmentsInPeriod,
      maturingInPeriodOrSoon,
      activeInvestments,
      cashflowEventsInPeriod,
    },
    liquidityAndRisk: {
      liquidityMetrics: standardizedLiq.metrics,
      arTotalRemaining,
      arOverdueAmount,
      arOverdueCount,
      arOnTimePct:
        cfoAnalytics.contracts.onTimeOrEarlyVsLockedPct > 0
          ? cfoAnalytics.contracts.onTimeOrEarlyVsLockedPct
          : null,
      apTotalRemaining,
      apOverdueAmount,
      apOverdueCount,
      apConfirmedUnpaidAmount,
    },
    entityMatrix,
  };
}

// ============================================================================
// UTF-8 BOM CSV / EXCEL EXPORT (MULTI-SECTION EXECUTIVE PACK)
// ============================================================================

function escapeCsvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  const str = String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function csvRow(cells: Array<string | number | null | undefined>): string {
  return cells.map(escapeCsvCell).join(',');
}

function fmtCsvNullableNumber(v: number | null): string {
  return v === null ? 'Chưa đủ dữ liệu' : String(Math.round(v));
}

export function exportManagementReportToCsv(
  report: ExecutiveManagementReport,
  entities: LegalEntity[],
  dataMode: 'demo' | 'live' = 'live',
): string {
  const entityMap = new Map(entities.map((e) => [e.id, e.shortName]));
  const lines: string[] = [];

  // Section 1: Metadata & Core KPIs
  lines.push(
    csvRow([
      dataMode === 'demo'
        ? 'BÁO CÁO QUẢN TRỊ TÀI CHÍNH — KNA GROUP (DỮ LIỆU MẪU MINH HỌA)'
        : 'BÁO CÁO QUẢN TRỊ TÀI CHÍNH — KNA GROUP & K CAPITAL',
    ]),
  );
  lines.push(
    csvRow([
      'Nguồn dữ liệu',
      dataMode === 'demo'
        ? 'Dữ liệu mẫu (không phải số liệu thực của KNA Group)'
        : 'Dữ liệu thực KNA Group',
      'Kỳ báo cáo',
      report.period.label,
    ]),
  );
  lines.push(csvRow(['Từ ngày', report.period.startDate, 'Đến ngày', report.period.endDate]));
  lines.push(csvRow(['Phạm vi pháp nhân', report.scopeLabel, 'Trạng thái kỳ', report.periodCloseLabel]));
  lines.push(csvRow(['Xác minh sao kê', report.dataVerification.verificationBadgeLabel, 'Ngày chốt số liệu', report.cutoffDateISO]));
  lines.push('');

  lines.push(csvRow(['1. CHỈ SỐ ĐIỀU HÀNH CỐT LÕI (VND)']));
  lines.push(csvRow(['Chỉ tiêu', 'Kỳ này', `Kỳ trước (${report.period.comparison.shortLabel})`, 'Biến động (%)', 'Ghi chú']));
  lines.push(
    csvRow([
      'Thực thu trong kỳ',
      fmtCsvNullableNumber(report.kpis.actualInflow.current),
      fmtCsvNullableNumber(report.kpis.actualInflow.previous),
      report.kpis.actualInflow.deltaPct !== null ? `${report.kpis.actualInflow.deltaPct}%` : 'Chưa đủ dữ liệu',
      'Đã loại trừ luân chuyển nội bộ khớp 2 vế',
    ]),
  );
  lines.push(
    csvRow([
      'Thực chi trong kỳ',
      fmtCsvNullableNumber(report.kpis.actualOutflow.current),
      fmtCsvNullableNumber(report.kpis.actualOutflow.previous),
      report.kpis.actualOutflow.deltaPct !== null ? `${report.kpis.actualOutflow.deltaPct}%` : 'Chưa đủ dữ liệu',
      'Chi vận hành + tài chính khác',
    ]),
  );
  lines.push(
    csvRow([
      'Dòng tiền ròng',
      fmtCsvNullableNumber(report.kpis.netCashflow.current),
      fmtCsvNullableNumber(report.kpis.netCashflow.previous),
      report.kpis.netCashflow.deltaPct !== null ? `${report.kpis.netCashflow.deltaPct}%` : 'Chưa đủ dữ liệu',
      'Thực thu trừ Thực chi',
    ]),
  );
  lines.push(
    csvRow([
      'Số dư tiền theo sổ (A1)',
      fmtCsvNullableNumber(report.kpis.bookCashBalance),
      '',
      '',
      'Tính đến ngày chốt',
    ]),
  );
  lines.push(
    csvRow([
      'Thanh khoản khả dụng xác minh (A1)',
      fmtCsvNullableNumber(report.kpis.verifiedAvailableCash),
      '',
      '',
      report.dataVerification.verificationBadgeLabel,
    ]),
  );
  lines.push(
    csvRow([
      'Hạn mức đầu tư tiền nhàn rỗi (A2)',
      fmtCsvNullableNumber(report.kpis.potentialInvestableCash),
      '',
      '',
      report.kpis.idleCashEligible ? report.kpis.idleCashDisclaimer : report.kpis.idleCashBlockedMessage || '',
    ]),
  );
  lines.push(
    csvRow([
      'Tổng giá trị danh mục đầu tư (NAV)',
      Math.round(report.kpis.investmentCurrentValue),
      '',
      '',
      `Giá vốn: ${Math.round(report.kpis.investmentTotalPrincipal)} | Lợi suất BQ: ${
        report.kpis.investmentWeightedYieldPct !== null ? `${report.kpis.investmentWeightedYieldPct}%` : 'Chưa đủ dữ liệu'
      }`,
    ]),
  );
  lines.push('');

  // Section 2: Executive Narrative
  lines.push(csvRow(['2. NHẬN XÉT ĐIỀU HÀNH TỰ ĐỘNG']));
  lines.push(csvRow(['Tóm tắt chung', report.executiveBrief.summaryParagraph]));
  for (const h of report.executiveBrief.highlights) {
    lines.push(csvRow([`Điểm nhấn - ${h.section}`, h.title, h.detail]));
  }
  for (const r of report.executiveBrief.riskAlerts) {
    lines.push(csvRow([`Cảnh báo - ${r.section}`, r.title, r.detail]));
  }
  lines.push('');

  // Section 3: Expense Category Breakdown
  lines.push(csvRow(['3. PHÂN TÍCH CHI PHÍ THEO HẠNG MỤC (VND)']));
  lines.push(
    csvRow([
      'Hạng mục chi phí',
      'Số khoản',
      'Kế hoạch dự kiến',
      'Phát sinh hiệu lực',
      'Đã thanh toán',
      'Còn phải chi',
      'Chênh lệch vs KH',
      'Tỷ trọng (%)',
      `Kỳ trước (${report.period.comparison.shortLabel})`,
      'Số khoản định kỳ',
      'Số khoản ngoài KH',
    ]),
  );
  for (const row of report.categoryBreakdown) {
    lines.push(
      csvRow([
        row.category,
        row.itemCount,
        Math.round(row.plannedAmount),
        Math.round(row.incurredAmount),
        Math.round(row.actualPaidAmount),
        Math.round(row.remainingAmount),
        Math.round(row.varianceAmount),
        `${row.sharePct}%`,
        fmtCsvNullableNumber(row.previousPeriodAmount),
        row.recurringCount,
        row.unplannedCount,
      ]),
    );
  }
  lines.push('');

  // Section 4: Detailed Expenses in Period
  lines.push(csvRow(['4. BẢNG KÊ CHI TIẾT CHI PHÍ TRONG KỲ']));
  lines.push(
    csvRow([
      'Mã khoản chi',
      'Pháp nhân',
      'Ngày phát sinh',
      'Nhà cung cấp',
      'Hạng mục',
      'Nội dung',
      'Định kỳ / Một lần',
      'Kế hoạch / Ngoài KH',
      'Dự kiến (VND)',
      'Đã chi (VND)',
      'Trạng thái',
    ]),
  );
  for (const e of report.recurringExpenses.periodExpenses) {
    lines.push(
      csvRow([
        e.code,
        entityMap.get(e.entityId) || e.entityId,
        e.incurredDate || e.dueDate,
        e.vendor,
        e.category,
        e.description,
        e.recurrenceType === 'recurring' ? `Định kỳ (${e.recurrenceCycle || 'Hàng tháng'})` : 'Một lần',
        e.planType === 'unplanned' ? 'Ngoài kế hoạch' : 'Theo kế hoạch',
        Math.round(e.plannedAmount || 0),
        Math.round(e.actualPaidAmount || 0),
        e.status,
      ]),
    );
  }
  lines.push('');

  // Section 5: Investment Portfolio
  lines.push(csvRow(['5. DANH MỤC ĐẦU TƯ TIỀN NHÀN RỖI (K CAPITAL)']));
  lines.push(
    csvRow([
      'Mã đầu tư',
      'Pháp nhân',
      'Loại tài sản',
      'Tên khoản đầu tư',
      'Tổ chức phát hành',
      'Ngày bắt đầu',
      'Ngày đáo hạn',
      'Vốn gốc (VND)',
      'Giá trị hiện tại (VND)',
      'Lợi suất dự kiến (%/năm)',
      'Thu nhập thực nhận (VND)',
      'Trạng thái',
    ]),
  );
  for (const inv of report.investmentsReport.activeInvestments) {
    lines.push(
      csvRow([
        inv.code,
        entityMap.get(inv.entityId) || inv.entityId,
        buildAssetClassLabel(inv.assetClass),
        inv.name,
        inv.institution,
        inv.startDate,
        inv.maturityDate || 'Không kỳ hạn',
        Math.round(inv.principalAmount || 0),
        Math.round(inv.currentValue || inv.principalAmount || 0),
        inv.expectedYieldPct || 0,
        Math.round(inv.realizedIncome || 0),
        inv.status,
      ]),
    );
  }
  lines.push('');

  // Section 6: Entity Matrix
  lines.push(csvRow(['6. TỔNG HỢP THEO TỪNG PHÁP NHÂN (KHÔNG GỘP NGANG TIỀN MẶT)']));
  lines.push(
    csvRow([
      'Pháp nhân',
      'Thực thu kỳ',
      'Thực chi kỳ',
      'Dòng tiền ròng',
      'Chi phí thực chi',
      'Số dư sổ sách',
      'Thanh khoản xác minh (A1)',
      'Hạn mức đầu tư (A2)',
      'Đối chiếu sao kê',
      'Danh mục đầu tư (NAV)',
      'Phải thu còn lại',
      'Phải trả còn lại',
    ]),
  );
  for (const ent of report.entityMatrix) {
    lines.push(
      csvRow([
        ent.entityShortName,
        Math.round(ent.actualInflow),
        Math.round(ent.actualOutflow),
        Math.round(ent.netCashflow),
        Math.round(ent.expenseActualPaid),
        fmtCsvNullableNumber(ent.bookCashBalance),
        fmtCsvNullableNumber(ent.verifiedAvailableCash),
        fmtCsvNullableNumber(ent.potentialInvestableCash),
        ent.bankReconciledLabel,
        Math.round(ent.investmentCurrentValue),
        Math.round(ent.arRemaining),
        Math.round(ent.apRemaining),
      ]),
    );
  }

  return `\uFEFF${lines.join('\r\n')}`;
}
