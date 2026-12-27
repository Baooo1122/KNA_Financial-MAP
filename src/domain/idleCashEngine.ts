import type {
  CfoControlAlert,
  CfoExtensionSyncMeta,
  ForecastHistoryRecord,
  FundHandoverRecord,
  FundPlanRecord,
  RestrictedCashRecord,
} from './cfoExtensions.ts';
import {
  analyzeReceiptAllocations,
  compute13WeekForecast,
  computeCashBalanceBridge,
  computeExpenseMetrics,
  computeMonthlyReconciliation,
  diffDaysISO,
  isActiveRecord,
} from './engine.ts';
import type {
  ApprovedReceivableReduction,
  BankAccountRecord,
  BankStatementCheckpoint,
  ContractRecord,
  ExpenseRecord,
  InvestmentCashflowEvent,
  InvestmentRecord,
  LegalEntity,
  OverdueReceivableAssessment,
  ProjectForecastScheduleInput,
  ReceiptAllocationAnalysis,
  ReceiptAllocationRecord,
  ReconciliationAllocationOverride,
  TransactionRecord,
  WorkspaceConfig,
} from './types.ts';

// ============================================================================
// PHẦN A2 (P0): IDLE CASH & POTENTIAL INVESTABLE CASH ENGINE
// Formula: Potential Investable Cash =
//   MAX(0, MIN_{t=1..H}(Forecast Available Cash_t - Policy Safety Buffer_t))
// Evaluated independently per legal entity (NO cross-entity cash netting).
// ============================================================================

export const IDLE_CASH_INELIGIBLE_MESSAGE =
  'Chưa đủ điều kiện xác định hạn mức đầu tư — cần hoàn thành đối chiếu và xác minh dữ liệu.';

export const IDLE_CASH_DECISION_DISCLAIMER =
  'Cửa sổ tiền nhàn rỗi chỉ là thông tin hỗ trợ quyết định, không phải phê duyệt đầu tư.';

export type InvestmentHorizonWeeks = 4 | 8 | 13;

export type InvestmentAssetLiquidityTier =
  | 'liquid_t0'
  | 'short_term_1m'
  | 'locked_term_3m';

export type DynamicBufferWeeksOption = 2 | 4 | 6 | 8;

export interface IdleCashPolicyConfig {
  horizonWeeks: InvestmentHorizonWeeks;
  assetLiquidityTier: InvestmentAssetLiquidityTier;
  dynamicBufferWeeks: DynamicBufferWeeksOption;
  /** CFO-configured minimum safety buffer in VND (null = chưa thiết lập) */
  cfoSafetyBufferAmount: number | null;
}

export const DEFAULT_IDLE_CASH_POLICY: IdleCashPolicyConfig = {
  horizonWeeks: 8,
  assetLiquidityTier: 'short_term_1m',
  dynamicBufferWeeks: 4,
  cfoSafetyBufferAmount: null,
};

export interface AssetLiquidityTierMeta {
  id: InvestmentAssetLiquidityTier;
  label: string;
  shortLabel: string;
  minHorizonWeeks: InvestmentHorizonWeeks;
  bufferMultiplier: number;
  description: string;
}

export const ASSET_LIQUIDITY_TIER_META: Record<
  InvestmentAssetLiquidityTier,
  AssetLiquidityTierMeta
> = {
  liquid_t0: {
    id: 'liquid_t0',
    label: 'Thanh khoản cao (T+0 / Rút trước hạn)',
    shortLabel: 'Linh hoạt T+0',
    minHorizonWeeks: 4,
    bufferMultiplier: 1.0,
    description: 'Có thể rút nhanh khi cần vốn; giữ nguyên 100% đệm an toàn chuẩn.',
  },
  short_term_1m: {
    id: 'short_term_1m',
    label: 'Kỳ hạn ngắn (1–2 tháng)',
    shortLabel: 'Kỳ hạn 1–2T',
    minHorizonWeeks: 4,
    bufferMultiplier: 1.1,
    description: 'Hạn chế rút trước hạn; cộng thêm 10% hệ số thận trọng lên đệm an toàn từng tuần.',
  },
  locked_term_3m: {
    id: 'locked_term_3m',
    label: 'Khóa kỳ hạn dài (3 tháng)',
    shortLabel: 'Khóa 3 tháng',
    minHorizonWeeks: 13,
    bufferMultiplier: 1.25,
    description:
      'Khóa thanh khoản trọn 13 tuần; bắt buộc kiểm tra đủ 13 tuần và cộng thêm 25% hệ số thận trọng lên đệm.',
  },
};

export interface IdleCashWeeklyPoint {
  weekIndex: number;
  label: string;
  startDate: string;
  endDate: string;
  /** Forecast available cash after all 9 factors (conservative + restricted + AP + non-dup commitments/advances) */
  forecastAvailableCash: number;
  /** Rolling N-week projected outflow buffer before liquidity multiplier */
  rollingOutflowBuffer: number;
  /** Final policy safety buffer for week t = MAX(CFO floor, rolling N-week outflow) * liquidity multiplier */
  weeklySafetyBuffer: number;
  /** Net headroom = forecastAvailableCash - weeklySafetyBuffer (can be negative) */
  netHeadroom: number;
  /** Outflows included in week t (direct AP + non-duplicated shared fund outflow) */
  directApOutflow: number;
  nonDuplicatedFundOutflow: number;
  /** Conservative inflow after late-receipt risk adjustment */
  adjustedConservativeInflow: number;
}

export interface EntityIdleCashEvaluation {
  entityId: string;
  entityName: string;
  entityShortName: string;
  bankAccountsTotal: number;
  bankAccountsReconciled: number;
  isBankFullyReconciled: boolean;
  materialDiscrepancyCount: number;
  materialDiscrepancyReasons: string[];
  hasCompleteInputs: boolean;
  isEligible: boolean;
  blockingReasons: string[];

  // Factor breakdown (all non-duplicated)
  openingVerifiedOrBookCash: number | null;
  restrictedCash: number | null;
  unscheduledApObligation: number;
  nonDuplicatedCommittedFundOutflow: number;
  incrementalUnreimbursedAdvances: number;
  sharedFundReplenishmentNeed: number;
  lateReceiptHaircutPct: number;

  // Bottleneck & A2 result
  effectiveHorizonWeeks: number;
  entityCfoFloorAmount: number | null;
  bottleneckWeekLabel: string;
  bottleneckWeekStartDate: string;
  minForecastAvailableCash: number | null;
  safetyBufferAtBottleneck: number | null;
  minNetHeadroom: number | null;
  /** null when isEligible === false */
  potentialInvestableCash: number | null;
  /** Reference calculation even when locked (for audit diagnostics only, never concluded) */
  rawUnverifiedReferenceAmount: number | null;
  weeklySeries: IdleCashWeeklyPoint[];
}

export type IdleCashGateStatus =
  | 'eligible_available'
  | 'eligible_zero_surplus'
  | 'blocked_unverified_or_discrepancy'
  | 'blocked_missing_policy_buffer';

export interface UnifiedIdleCashAssessment {
  status: IdleCashGateStatus;
  isEligible: boolean;
  /** Verbatim required message when blocked, null when eligible */
  blockedMessage: string | null;
  /** Always present governance disclaimer */
  disclaimer: string;
  blockingReasons: string[];

  // Active policy snapshot
  policy: IdleCashPolicyConfig;
  effectiveHorizonWeeks: number;
  assetTierMeta: AssetLiquidityTierMeta;

  // Gate summary metrics across current scope
  bankAccountsTotal: number;
  bankAccountsReconciled: number;
  isBankFullyReconciled: boolean;
  materialDiscrepancyCount: number;
  materialDiscrepancySummary: string[];

  // Final A2 standardized result (null when ineligible)
  potentialInvestableCash: number | null;
  eligibleEntitiesCount: number;
  totalEntitiesEvaluated: number;
  deficitEntitiesWarning: string | null;

  // Bottleneck summary & weekly series for charts
  bottleneckWeekLabel: string;
  bottleneckWeekStartDate: string;
  minSafetyBufferInHorizon: number | null;
  maxSafetyBufferInHorizon: number | null;
  weeklySeries: IdleCashWeeklyPoint[];

  // Independent per-entity breakdown (NO cross-entity netting)
  entityEvaluations: EntityIdleCashEvaluation[];

  // Deduplication audit notes
  deduplicationNotes: string[];
  recommendation: string;
}

export interface ComputeIdleCashAssessmentParams {
  workspace: WorkspaceConfig;
  contracts: ContractRecord[];
  expenses: ExpenseRecord[];
  bankAccounts: BankAccountRecord[];
  bankStatementCheckpoints: BankStatementCheckpoint[];
  transactions: TransactionRecord[];
  receiptAllocations: ReceiptAllocationRecord[];
  allocationAnalysis?: ReceiptAllocationAnalysis;
  investments: InvestmentRecord[];
  investmentCashflows: InvestmentCashflowEvent[];
  overdueAssessments: OverdueReceivableAssessment[];
  restrictedCashItems: RestrictedCashRecord[];
  fundHandovers: FundHandoverRecord[];
  fundPlans: FundPlanRecord[];
  forecastHistory: ForecastHistoryRecord[];
  controlAlerts: CfoControlAlert[];
  extensionSyncMode: CfoExtensionSyncMeta['mode'];
  fundHandoversTabDetected: boolean;
  entityFilter: string;
  referenceDateISO: string;
  cutoffDateISO: string;
  selectedYear: number;
  sharedFundIncludedInBookCash?: boolean;
  policy: IdleCashPolicyConfig;
  projectCollectionSchedules?: ProjectForecastScheduleInput[];
  reconciliationOverrides?: ReconciliationAllocationOverride[];
  approvedReductions?: ApprovedReceivableReduction[];
}

function normalizeText(raw: string): string {
  return (raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .trim();
}

function isReimbursementText(text: string): boolean {
  const norm = normalizeText(text);
  return (
    norm.includes('hoan ung') ||
    norm.includes('bu ung') ||
    norm.includes('ung ho') ||
    norm.includes('reimburs')
  );
}

function isSharedFundAccount(acc: { accountCode: string; bankName: string }): boolean {
  const combined = normalizeText(`${acc.accountCode} ${acc.bankName}`);
  return (
    combined.includes('quy chi chung') ||
    combined.includes('quy chung') ||
    combined.includes('qcc') ||
    combined.includes('shared fund') ||
    /\bquy\b/.test(combined)
  );
}

const MATERIAL_ALERT_CATEGORIES = new Set<CfoControlAlert['category']>([
  'fund_gross_mismatch',
  'fund_duplicate_voucher',
  'fund_recon_mismatch',
  'expense_over_statement',
  'internal_transfer_mismatch',
  'unapproved_payment',
  'handover_mismatch',
  'refund_unreconciled',
  'overpayment_or_risk',
]);

function resolveEntitiesToEvaluate(params: {
  entityFilter: string;
  workspaceEntities: LegalEntity[];
  bankAccounts: BankAccountRecord[];
  contracts: ContractRecord[];
  expenses: ExpenseRecord[];
}): Array<{ id: string; name: string; shortName: string }> {
  const { entityFilter, workspaceEntities, bankAccounts, contracts, expenses } = params;
  const knownMap = new Map<string, { id: string; name: string; shortName: string }>();

  for (const e of workspaceEntities) {
    knownMap.set(e.id, {
      id: e.id,
      name: e.name || e.shortName || e.id,
      shortName: e.shortName || e.code || e.id,
    });
  }

  for (const id of [
    ...bankAccounts.map((a) => a.entityId),
    ...contracts.map((c) => c.entityId),
    ...expenses.map((e) => e.entityId),
  ]) {
    if (id && id !== 'ALL' && !knownMap.has(id)) {
      knownMap.set(id, { id, name: id, shortName: id });
    }
  }

  if (entityFilter !== 'ALL') {
    const match = knownMap.get(entityFilter) ?? {
      id: entityFilter,
      name: entityFilter,
      shortName: entityFilter,
    };
    return [match];
  }

  if (knownMap.size === 0) {
    return [
      {
        id: 'ALL',
        name: 'Toàn hệ thống KNA Group',
        shortName: 'KNA Group',
      },
    ];
  }

  const allEntities = Array.from(knownMap.values());
  const activeEntities = allEntities.filter(
    (ent) =>
      bankAccounts.some((a) => a.entityId === ent.id) ||
      contracts.some((c) => isActiveRecord(c) && c.entityId === ent.id) ||
      expenses.some((e) => isActiveRecord(e) && e.entityId === ent.id),
  );
  return activeEntities.length > 0 ? activeEntities : allEntities;
}

function evaluateSingleEntity(params: {
  entity: { id: string; name: string; shortName: string };
  isConsolidatedFallback: boolean;
  workspace: WorkspaceConfig;
  contracts: ContractRecord[];
  expenses: ExpenseRecord[];
  bankAccounts: BankAccountRecord[];
  bankStatementCheckpoints: BankStatementCheckpoint[];
  transactions: TransactionRecord[];
  receiptAllocations: ReceiptAllocationRecord[];
  investments: InvestmentRecord[];
  investmentCashflows: InvestmentCashflowEvent[];
  overdueAssessments: OverdueReceivableAssessment[];
  restrictedCashItems: RestrictedCashRecord[];
  fundHandovers: FundHandoverRecord[];
  fundPlans: FundPlanRecord[];
  forecastHistory: ForecastHistoryRecord[];
  controlAlerts: CfoControlAlert[];
  extensionSyncMode: CfoExtensionSyncMeta['mode'];
  fundHandoversTabDetected: boolean;
  referenceDateISO: string;
  cutoffDateISO: string;
  selectedYear: number;
  sharedFundIncludedInBookCash: boolean;
  policy: IdleCashPolicyConfig;
  entityCfoFloorAmount: number | null;
  effectiveHorizonWeeks: number;
  tierMeta: AssetLiquidityTierMeta;
  projectCollectionSchedules?: ProjectForecastScheduleInput[];
  reconciliationOverrides?: ReconciliationAllocationOverride[];
  approvedReductions?: ApprovedReceivableReduction[];
}): EntityIdleCashEvaluation {
  const {
    entity,
    isConsolidatedFallback,
    workspace,
    contracts,
    expenses,
    bankAccounts,
    bankStatementCheckpoints,
    transactions,
    receiptAllocations,
    investments,
    investmentCashflows,
    overdueAssessments,
    restrictedCashItems,
    fundHandovers,
    fundPlans,
    forecastHistory,
    controlAlerts,
    extensionSyncMode,
    fundHandoversTabDetected,
    referenceDateISO,
    cutoffDateISO,
    selectedYear,
    sharedFundIncludedInBookCash,
    policy,
    entityCfoFloorAmount,
    effectiveHorizonWeeks,
    tierMeta,
    projectCollectionSchedules,
    reconciliationOverrides,
    approvedReductions,
  } = params;

  const scopeFilter = isConsolidatedFallback ? 'ALL' : entity.id;
  const inEntity = (eid: string) => isConsolidatedFallback || eid === entity.id;

  const entityBankAccounts = bankAccounts.filter((a) => inEntity(a.entityId));
  const entityCheckpoints = bankStatementCheckpoints.filter((cp) => inEntity(cp.entityId));
  const entityTransactions = transactions.filter(
    (t) => isActiveRecord(t) && inEntity(t.entityId) && t.date <= cutoffDateISO,
  );
  const entityExpenses = expenses.filter((e) => isActiveRecord(e) && inEntity(e.entityId));
  const entityRestricted = restrictedCashItems.filter((r) => inEntity(r.entityId));
  const entityFundHandovers = fundHandovers.filter((f) => inEntity(f.entityId));
  const entityFundPlans = fundPlans.filter((f) => inEntity(f.entityId));
  const entityHistory = forecastHistory.filter((h) => inEntity(h.entityId));

  // Cash bridge for this entity
  const cashBridge = computeCashBalanceBridge({
    openingBalanceAmount: isConsolidatedFallback ? workspace.openingBalanceAmount : 0,
    openingBalanceDate: workspace.openingBalanceDate,
    entityFilter: scopeFilter,
    bankAccounts,
    transactions,
    referenceDateISO: cutoffDateISO,
  });

  const hasBookCashSource =
    entityBankAccounts.length > 0 ||
    entityTransactions.length > 0 ||
    (isConsolidatedFallback && workspace.openingBalanceAmount > 0);

  // Bank statement reconciliation check (100% required)
  const monthlyRecon = computeMonthlyReconciliation({
    transactions: entityTransactions,
    bankAccounts: entityBankAccounts,
    bankStatementCheckpoints: entityCheckpoints,
    year: selectedYear,
    entityFilter: scopeFilter,
  });
  const latestRecon =
    [...monthlyRecon].reverse().find(
      (m) => m.accountsWithCheckpointCount > 0 || m.transactionCount > 0,
    ) ?? monthlyRecon[monthlyRecon.length - 1];

  const bankAccountsTotal = entityBankAccounts.length;
  const reconciledRows = latestRecon
    ? latestRecon.accountReconciliations.filter((a) => a.status === 'reconciled')
    : [];
  const bankAccountsReconciled = reconciledRows.length;
  const isBankFullyReconciled =
    bankAccountsTotal > 0 && bankAccountsReconciled === bankAccountsTotal;

  // Opening verified cash (if 100% reconciled) or book cash (for reference only)
  const openingVerifiedOrBookCash: number | null = !hasBookCashSource
    ? null
    : isBankFullyReconciled
      ? reconciledRows.reduce((s, a) => s + a.ledgerClosingBalance, 0)
      : cashBridge.reconciledForecastOpeningCash;

  // Restricted cash (Factor 1)
  const hasRestrictedSource =
    entityRestricted.length > 0 ||
    (hasBookCashSource && extensionSyncMode !== 'live_not_configured');
  const restrictedCash: number | null = hasRestrictedSource
    ? entityRestricted.reduce((s, r) => s + Math.max(0, r.amount), 0)
    : null;

  // Shared Fund cash & Unreimbursed advances (Factors 4 & 5)
  const hasSharedFundSource = entityFundHandovers.length > 0 || fundHandoversTabDetected;
  let fundIn = 0;
  let fundOut = 0;
  let unreimbursedAdvancesRaw = 0;
  for (const item of entityFundHandovers) {
    if (item.fundMovementType === 'ung_ho') {
      if (!item.reimbursed) unreimbursedAdvancesRaw += Math.max(0, item.amount);
      continue;
    }
    if (
      item.fundMovementType === 'cap_quy' ||
      item.fundMovementType === 'bo_sung' ||
      item.fundMovementType === 'hoan_chi'
    ) {
      fundIn += Math.max(0, item.amount);
    } else if (
      item.fundMovementType === 'chi_quy' ||
      item.fundMovementType === 'bu_ung' ||
      item.fundMovementType === 'hoan_quy'
    ) {
      fundOut += Math.max(0, item.amount);
    }
  }
  const sharedFundActualCash = hasSharedFundSource ? Math.max(0, fundIn - fundOut) : 0;

  // Anti-double-deduction for unreimbursed advances (Factor 4)
  let detectedReimbursementInExpenses = 0;
  const activeUnpaidExpenseLabels = new Set<string>();
  for (const exp of entityExpenses) {
    if (exp.status === 'rejected') continue;
    const m = computeExpenseMetrics(exp, cutoffDateISO);
    if (m.remainingExpected <= 0) continue;
    const combined = `${exp.category} ${exp.description} ${exp.vendor}`;
    activeUnpaidExpenseLabels.add(normalizeText(exp.category));
    activeUnpaidExpenseLabels.add(normalizeText(exp.description));
    if (isReimbursementText(combined)) {
      detectedReimbursementInExpenses += m.remainingExpected;
    }
  }

  // Factor 3 (Committed Spend from Fund Plans) with anti-double-counting against Accounting Expenses
  const nonDuplicatedFundWeekly = Array.from({ length: 13 }, () => 0);
  let nonDuplicatedFundImmediate = 0;
  let detectedReimbursementInFundPlans = 0;
  let nearTermCommittedFund = 0;

  for (const plan of entityFundPlans) {
    if (plan.committedPlanned <= 0) continue;
    const planText = `${plan.category} ${plan.note ?? ''}`;
    if (isReimbursementText(planText)) {
      detectedReimbursementInFundPlans += plan.committedPlanned;
    }
    // Skip fund plan commitment if an identical category/description is already tracked in unpaid Accounting Expenses
    const normCat = normalizeText(plan.category);
    const alreadyInAccountingExpenses =
      normCat.length > 0 && activeUnpaidExpenseLabels.has(normCat);
    if (alreadyInAccountingExpenses) continue;

    if (!plan.expectedSpendDate) {
      nonDuplicatedFundImmediate += plan.committedPlanned;
      nearTermCommittedFund += plan.committedPlanned;
    } else {
      const delta = diffDaysISO(cutoffDateISO, plan.expectedSpendDate);
      if (delta !== null && delta <= 30) {
        nearTermCommittedFund += plan.committedPlanned;
      }
      if (delta !== null && delta < 0) {
        nonDuplicatedFundImmediate += plan.committedPlanned;
      } else if (delta !== null && delta < 91) {
        const wIdx = Math.min(12, Math.floor(delta / 7));
        nonDuplicatedFundWeekly[wIdx] += plan.committedPlanned;
      }
    }
  }

  const totalDetectedReimb =
    detectedReimbursementInExpenses + detectedReimbursementInFundPlans;
  const incrementalUnreimbursedAdvances = Math.max(
    0,
    unreimbursedAdvancesRaw - Math.min(unreimbursedAdvancesRaw, totalDetectedReimb),
  );

  // Factor 5: Shared fund replenishment need (informational internal top-up when fund is inside book cash)
  const sharedFundReplenishmentNeed = Math.max(
    0,
    nearTermCommittedFund + incrementalUnreimbursedAdvances - sharedFundActualCash,
  );
  const externalFundReplenishmentDeduction = sharedFundIncludedInBookCash
    ? 0
    : sharedFundReplenishmentNeed;

  // Material Discrepancies Gate Check (Confirmed Answer #3)
  const materialDiscrepancyReasons: string[] = [];
  const entityHighAlerts = controlAlerts.filter(
    (a) =>
      a.severity === 'high' &&
      MATERIAL_ALERT_CATEGORIES.has(a.category) &&
      (isConsolidatedFallback || a.entityId === entity.id || a.entityId === 'ALL'),
  );
  for (const al of entityHighAlerts) {
    materialDiscrepancyReasons.push(`${al.sourceLabel}: ${al.title}`);
  }

  if (cashBridge.excludedUnverifiedInternalInflow > 0) {
    materialDiscrepancyReasons.push(
      `Có giao dịch thu chuyển nội bộ chưa đối chiếu chứng từ (${Math.round(cashBridge.excludedUnverifiedInternalInflow / 1_000_000)} tr).`,
    );
  }

  const entityAllocAnalysis = analyzeReceiptAllocations({
    contracts,
    transactions,
    allocations: receiptAllocations,
    entityFilter: scopeFilter,
    asOfDateISO: cutoffDateISO,
  });
  if (entityAllocAnalysis.overAllocatedTransactions.length > 0) {
    materialDiscrepancyReasons.push(
      `${entityAllocAnalysis.overAllocatedTransactions.length} giao dịch phân bổ thu vượt sao kê gốc.`,
    );
  }
  if (entityAllocAnalysis.unmatchedAllocations.length > 0) {
    materialDiscrepancyReasons.push(
      `${entityAllocAnalysis.unmatchedAllocations.length} khoản phân bổ tiền thực nhận chưa khớp giao dịch gốc.`,
    );
  }

  const matchedFundAcc = cashBridge.accountBalances.find((acc) => isSharedFundAccount(acc));
  if (
    sharedFundIncludedInBookCash &&
    matchedFundAcc &&
    hasSharedFundSource &&
    Math.abs(sharedFundActualCash - matchedFundAcc.closingBalanceAtCutoff) > 1
  ) {
    materialDiscrepancyReasons.push(
      `Lệch số dư Quỹ chi chung so với TK ${matchedFundAcc.accountCode} trên sổ Kế toán.`,
    );
  }

  const materialDiscrepancyCount = materialDiscrepancyReasons.length;

  // Factor 6: Late Receipt Risk (Conservative 13-week forecast + historical on-time receipt adjustment)
  const fcConservative = compute13WeekForecast({
    openingBalanceAmount: isConsolidatedFallback ? workspace.openingBalanceAmount : 0,
    openingBalanceDate: workspace.openingBalanceDate,
    startDateISO: cutoffDateISO,
    cutoffDateISO,
    entityFilter: scopeFilter,
    contracts,
    expenses,
    transactions,
    receiptAllocations,
    allocationAnalysis: entityAllocAnalysis,
    bankAccounts,
    investments,
    investmentCashflows,
    overdueAssessments,
    referenceDateISO,
    projectCollectionSchedules,
    reconciliationOverrides,
    approvedReductions,
    scenario: { preset: 'conservative' },
  });

  // Historical on-time receipt rate from Forecast History (File Hợp đồng)
  const totalActualRec = entityHistory.reduce((s, h) => s + Math.max(0, h.totalActualReceiptAmount), 0);
  const totalOnTimeRec = entityHistory.reduce((s, h) => s + Math.max(0, h.onTimeOrEarlyReceiptAmount), 0);
  const onTimeReceiptPct = totalActualRec > 0 ? (totalOnTimeRec / totalActualRec) * 100 : null;
  // If historical on-time receipt < 90%, apply a transparent conservative inflow haircut (max 25%)
  const lateReceiptHaircutPct =
    onTimeReceiptPct !== null && onTimeReceiptPct < 90
      ? Math.min(25, Math.round((90 - onTimeReceiptPct) * 0.5 * 10) / 10)
      : 0;
  const inflowRetentionFactor = 1 - lateReceiptHaircutPct / 100;

  // Factor 2: Unscheduled AP (not already in 13-week forecast buckets)
  const unscheduledApObligation = Math.max(0, fcConservative.unscheduledExpenseTotal);

  // Compute weekly outflows array first for rolling N-week dynamic safety buffer (Factor 8)
  const weeklyOutflowsTotal = fcConservative.buckets.map((b, idx) => {
    const directOut = Math.max(0, b.actualOutflow + b.forecastOutflow);
    const fundOutW = nonDuplicatedFundWeekly[idx] ?? 0;
    return directOut + fundOutW;
  });
  const avgWeeklyOutflow =
    weeklyOutflowsTotal.reduce((s, v) => s + v, 0) / Math.max(1, weeklyOutflowsTotal.length);

  const normalizedCfoFloor =
    entityCfoFloorAmount !== null &&
    Number.isFinite(entityCfoFloorAmount) &&
    entityCfoFloorAmount >= 0
      ? Math.round(entityCfoFloorAmount)
      : null;

  // Build 13-week Adjusted Forecast Available Cash & Dynamic Policy Safety Buffer series
  let runningAvailable =
    openingVerifiedOrBookCash !== null
      ? openingVerifiedOrBookCash - (restrictedCash ?? 0)
      : 0;
  const week1OneTimeDeductions =
    unscheduledApObligation +
    nonDuplicatedFundImmediate +
    incrementalUnreimbursedAdvances +
    externalFundReplenishmentDeduction;

  const weeklySeries: IdleCashWeeklyPoint[] = fcConservative.buckets.map((b, idx) => {
    const adjustedInflow = Math.round(
      b.actualInflow +
        b.forecastOperatingInflow * inflowRetentionFactor +
        b.forecastOverdueInflow * inflowRetentionFactor +
        b.forecastInvestmentInflow,
    );
    const directApOutflow = Math.max(0, b.actualOutflow + b.forecastOutflow);
    const nonDuplicatedFundOutflow = nonDuplicatedFundWeekly[idx] ?? 0;
    const immediateDeduction = idx === 0 ? week1OneTimeDeductions : 0;

    runningAvailable =
      runningAvailable +
      adjustedInflow -
      directApOutflow -
      nonDuplicatedFundOutflow -
      immediateDeduction;

    // Rolling N-week outflow buffer starting at week idx (pad tail with avgWeeklyOutflow so end weeks remain protected)
    let rollingOutflow = 0;
    for (let offset = 0; offset < policy.dynamicBufferWeeks; offset += 1) {
      const targetIdx = idx + offset;
      rollingOutflow +=
        targetIdx < weeklyOutflowsTotal.length
          ? weeklyOutflowsTotal[targetIdx]
          : avgWeeklyOutflow;
    }
    const rollingOutflowBuffer = Math.round(rollingOutflow);
    const basePolicyBuffer = Math.max(normalizedCfoFloor ?? 0, rollingOutflowBuffer);
    const weeklySafetyBuffer = Math.round(basePolicyBuffer * tierMeta.bufferMultiplier);
    const netHeadroom = runningAvailable - weeklySafetyBuffer;

    return {
      weekIndex: b.weekIndex,
      label: b.label,
      startDate: b.startDate,
      endDate: b.endDate,
      forecastAvailableCash: Math.round(runningAvailable),
      rollingOutflowBuffer,
      weeklySafetyBuffer,
      netHeadroom: Math.round(netHeadroom),
      directApOutflow,
      nonDuplicatedFundOutflow,
      adjustedConservativeInflow: adjustedInflow,
    };
  });

  // Evaluate bottleneck within Effective Horizon [0 .. effectiveHorizonWeeks - 1]
  const horizonSlice = weeklySeries.slice(0, Math.min(effectiveHorizonWeeks, weeklySeries.length));
  const bottleneck =
    horizonSlice.length > 0
      ? horizonSlice.reduce((minW, cur) =>
          cur.netHeadroom < minW.netHeadroom ? cur : minW,
        )
      : null;

  const hasCompleteInputs = openingVerifiedOrBookCash !== null && restrictedCash !== null;
  const hasSafetyBufferConfigured = normalizedCfoFloor !== null;

  const blockingReasons: string[] = [];
  if (bankAccountsTotal === 0) {
    blockingReasons.push(`${entity.shortName}: Chưa có tài khoản ngân hàng trong sổ.`);
  } else if (!isBankFullyReconciled) {
    blockingReasons.push(
      `${entity.shortName}: Mới đối chiếu ${bankAccountsReconciled}/${bankAccountsTotal} tài khoản ngân hàng (yêu cầu 100%).`,
    );
  }
  if (materialDiscrepancyCount > 0) {
    blockingReasons.push(
      `${entity.shortName}: Còn ${materialDiscrepancyCount} sai lệch kiểm soát mức cao ảnh hưởng thanh khoản.`,
    );
  }
  if (!hasCompleteInputs) {
    blockingReasons.push(
      `${entity.shortName}: Thiếu dữ liệu đầu vào trọng yếu (sổ tài khoản hoặc tiền bị hạn chế sử dụng).`,
    );
  }
  if (!hasSafetyBufferConfigured) {
    blockingReasons.push(
      `${entity.shortName}: Chưa thiết lập Ngưỡng đệm an toàn CFO (nhập mức tối thiểu VND, có thể nhập 0 để dùng thuần đệm động).`,
    );
  }

  const isEligible =
    isBankFullyReconciled &&
    materialDiscrepancyCount === 0 &&
    hasCompleteInputs &&
    hasSafetyBufferConfigured;

  const rawReference =
    bottleneck !== null && hasCompleteInputs
      ? Math.max(0, bottleneck.netHeadroom)
      : null;

  return {
    entityId: entity.id,
    entityName: entity.name,
    entityShortName: entity.shortName,
    bankAccountsTotal,
    bankAccountsReconciled,
    isBankFullyReconciled,
    materialDiscrepancyCount,
    materialDiscrepancyReasons,
    hasCompleteInputs,
    isEligible,
    blockingReasons,
    openingVerifiedOrBookCash,
    restrictedCash,
    unscheduledApObligation,
    nonDuplicatedCommittedFundOutflow:
      nonDuplicatedFundImmediate + nonDuplicatedFundWeekly.reduce((s, v) => s + v, 0),
    incrementalUnreimbursedAdvances,
    sharedFundReplenishmentNeed,
    lateReceiptHaircutPct,
    effectiveHorizonWeeks,
    entityCfoFloorAmount: normalizedCfoFloor,
    bottleneckWeekLabel: bottleneck?.label ?? 'Tuần 1',
    bottleneckWeekStartDate: bottleneck?.startDate ?? cutoffDateISO,
    minForecastAvailableCash:
      horizonSlice.length > 0 && hasCompleteInputs
        ? Math.min(...horizonSlice.map((w) => w.forecastAvailableCash))
        : null,
    safetyBufferAtBottleneck: bottleneck && hasSafetyBufferConfigured ? bottleneck.weeklySafetyBuffer : null,
    minNetHeadroom: bottleneck && hasCompleteInputs && hasSafetyBufferConfigured ? bottleneck.netHeadroom : null,
    potentialInvestableCash: isEligible ? rawReference : null,
    rawUnverifiedReferenceAmount: rawReference,
    weeklySeries,
  };
}

export function computeIdleCashAssessment(
  params: ComputeIdleCashAssessmentParams,
): UnifiedIdleCashAssessment {
  const {
    workspace,
    contracts,
    expenses,
    bankAccounts,
    bankStatementCheckpoints,
    transactions,
    receiptAllocations,
    investments,
    investmentCashflows,
    overdueAssessments,
    restrictedCashItems,
    fundHandovers,
    fundPlans,
    forecastHistory,
    controlAlerts,
    extensionSyncMode,
    fundHandoversTabDetected,
    entityFilter,
    referenceDateISO,
    cutoffDateISO,
    selectedYear,
    sharedFundIncludedInBookCash = true,
    policy,
    projectCollectionSchedules,
    reconciliationOverrides,
    approvedReductions,
  } = params;

  const tierMeta = ASSET_LIQUIDITY_TIER_META[policy.assetLiquidityTier];
  const effectiveHorizonWeeks = Math.max(
    policy.horizonWeeks,
    tierMeta.minHorizonWeeks,
  ) as InvestmentHorizonWeeks;

  const entitiesToEvaluate = resolveEntitiesToEvaluate({
    entityFilter,
    workspaceEntities: workspace.entities,
    bankAccounts,
    contracts,
    expenses,
  });

  const isConsolidatedFallback =
    entityFilter === 'ALL' &&
    entitiesToEvaluate.length === 1 &&
    entitiesToEvaluate[0].id === 'ALL';

  // Allocate consolidated CFO safety floor proportionally across active legal entities
  // (by unpaid expense + committed fund plan weight, fallback to equal split) so sum(entityFloors) === cfoSafetyBufferAmount
  const normalizedGlobalFloor =
    policy.cfoSafetyBufferAmount !== null &&
    Number.isFinite(policy.cfoSafetyBufferAmount) &&
    policy.cfoSafetyBufferAmount >= 0
      ? Math.round(policy.cfoSafetyBufferAmount)
      : null;

  const entityWeights = entitiesToEvaluate.map((ent) => {
    if (isConsolidatedFallback || entitiesToEvaluate.length === 1) return 1;
    const expWeight = expenses
      .filter((e) => isActiveRecord(e) && e.status !== 'rejected' && e.entityId === ent.id)
      .reduce((s, e) => s + Math.max(0, computeExpenseMetrics(e, cutoffDateISO).remainingExpected), 0);
    const planWeight = fundPlans
      .filter((p) => p.entityId === ent.id)
      .reduce((s, p) => s + Math.max(0, p.committedPlanned), 0);
    return expWeight + planWeight;
  });
  const totalWeight = entityWeights.reduce((s, w) => s + w, 0);

  // Evaluate EVERY legal entity independently (ZERO cross-entity cash netting)
  const entityEvaluations = entitiesToEvaluate.map((entity, idx) => {
    let entityCfoFloorAmount: number | null = normalizedGlobalFloor;
    if (normalizedGlobalFloor !== null && entitiesToEvaluate.length > 1) {
      const share =
        totalWeight > 0
          ? entityWeights[idx] / totalWeight
          : 1 / entitiesToEvaluate.length;
      entityCfoFloorAmount = Math.round(normalizedGlobalFloor * share);
    }
    return evaluateSingleEntity({
      entity,
      isConsolidatedFallback,
      workspace,
      contracts,
      expenses,
      bankAccounts,
      bankStatementCheckpoints,
      transactions,
      receiptAllocations,
      investments,
      investmentCashflows,
      overdueAssessments,
      restrictedCashItems,
      fundHandovers,
      fundPlans,
      forecastHistory,
      controlAlerts,
      extensionSyncMode,
      fundHandoversTabDetected,
      referenceDateISO,
      cutoffDateISO,
      selectedYear,
      sharedFundIncludedInBookCash,
      policy,
      entityCfoFloorAmount,
      effectiveHorizonWeeks,
      tierMeta,
      projectCollectionSchedules,
      reconciliationOverrides,
      approvedReductions,
    });
  });

  // Aggregate scope-level verification & discrepancy gate
  const bankAccountsTotal = entityEvaluations.reduce((s, e) => s + e.bankAccountsTotal, 0);
  const bankAccountsReconciled = entityEvaluations.reduce(
    (s, e) => s + e.bankAccountsReconciled,
    0,
  );
  const isBankFullyReconciled =
    bankAccountsTotal > 0 && bankAccountsReconciled === bankAccountsTotal;

  // Deduplicate high-severity material discrepancies across scope
  const materialReasonSet = new Set<string>();
  for (const ev of entityEvaluations) {
    for (const r of ev.materialDiscrepancyReasons) {
      materialReasonSet.add(r);
    }
  }
  // Include any 'ALL'-scoped material high-severity alerts when viewing consolidated
  if (entityFilter === 'ALL') {
    for (const al of controlAlerts) {
      if (
        al.severity === 'high' &&
        MATERIAL_ALERT_CATEGORIES.has(al.category) &&
        al.entityId === 'ALL'
      ) {
        materialReasonSet.add(`${al.sourceLabel}: ${al.title}`);
      }
    }
  }
  const materialDiscrepancySummary = Array.from(materialReasonSet);
  const materialDiscrepancyCount = materialDiscrepancySummary.length;

  const hasSafetyBufferConfigured =
    policy.cfoSafetyBufferAmount !== null &&
    Number.isFinite(policy.cfoSafetyBufferAmount) &&
    policy.cfoSafetyBufferAmount >= 0;

  const allCompleteInputs =
    entityEvaluations.length > 0 && entityEvaluations.every((e) => e.hasCompleteInputs);

  const blockingReasons: string[] = [];
  if (bankAccountsTotal === 0) {
    blockingReasons.push('Chưa có danh mục tài khoản ngân hàng để đối chiếu sao kê.');
  } else if (!isBankFullyReconciled) {
    blockingReasons.push(
      `Tỷ lệ đối chiếu sao kê ngân hàng mới đạt ${bankAccountsReconciled}/${bankAccountsTotal} tài khoản (yêu cầu 100%).`,
    );
  }
  if (materialDiscrepancyCount > 0) {
    blockingReasons.push(
      `Còn ${materialDiscrepancyCount} sai lệch kiểm soát trọng yếu mức cao chưa xử lý.`,
    );
  }
  if (!allCompleteInputs) {
    blockingReasons.push(
      'Thiếu dữ liệu đầu vào trọng yếu (sổ tài khoản hoặc cột Tiền bị hạn chế sử dụng).',
    );
  }
  if (!hasSafetyBufferConfigured) {
    blockingReasons.push(
      'Chưa thiết lập Ngưỡng đệm an toàn CFO (nhập số tiền tối thiểu VND hoặc nhập 0 để dùng thuần đệm động).',
    );
  }

  // Scope eligibility: strictly requires 100% bank reconciliation + 0 high-severity discrepancies + complete inputs + policy buffer
  const isScopeEligible =
    isBankFullyReconciled &&
    materialDiscrepancyCount === 0 &&
    allCompleteInputs &&
    hasSafetyBufferConfigured;

  // Per-entity independent aggregation: SUM only eligible positive portions (NO cross-entity netting!)
  const eligibleEntities = entityEvaluations.filter((e) => e.isEligible);
  const deficitEntities = entityEvaluations.filter(
    (e) => e.minNetHeadroom !== null && e.minNetHeadroom < 0,
  );

  let potentialInvestableCash: number | null = null;
  if (isScopeEligible) {
    potentialInvestableCash = entityEvaluations.reduce(
      (sum, ev) => sum + (ev.potentialInvestableCash ?? 0),
      0,
    );
  }

  // Aggregate weekly series for visualization across current scope
  const numWeeks = entityEvaluations[0]?.weeklySeries.length ?? 0;
  const weeklySeries: IdleCashWeeklyPoint[] = Array.from({ length: numWeeks }, (_, idx) => {
    const template = entityEvaluations[0].weeklySeries[idx];
    const forecastAvailableCash = entityEvaluations.reduce(
      (s, e) => s + (e.weeklySeries[idx]?.forecastAvailableCash ?? 0),
      0,
    );
    const rollingOutflowBuffer = entityEvaluations.reduce(
      (s, e) => s + (e.weeklySeries[idx]?.rollingOutflowBuffer ?? 0),
      0,
    );
    const weeklySafetyBuffer = entityEvaluations.reduce(
      (s, e) => s + (e.weeklySeries[idx]?.weeklySafetyBuffer ?? 0),
      0,
    );
    const directApOutflow = entityEvaluations.reduce(
      (s, e) => s + (e.weeklySeries[idx]?.directApOutflow ?? 0),
      0,
    );
    const nonDuplicatedFundOutflow = entityEvaluations.reduce(
      (s, e) => s + (e.weeklySeries[idx]?.nonDuplicatedFundOutflow ?? 0),
      0,
    );
    const adjustedConservativeInflow = entityEvaluations.reduce(
      (s, e) => s + (e.weeklySeries[idx]?.adjustedConservativeInflow ?? 0),
      0,
    );
    return {
      weekIndex: template.weekIndex,
      label: template.label,
      startDate: template.startDate,
      endDate: template.endDate,
      forecastAvailableCash,
      rollingOutflowBuffer,
      weeklySafetyBuffer,
      netHeadroom: forecastAvailableCash - weeklySafetyBuffer,
      directApOutflow,
      nonDuplicatedFundOutflow,
      adjustedConservativeInflow,
    };
  });

  const horizonSeries = weeklySeries.slice(0, Math.min(effectiveHorizonWeeks, weeklySeries.length));
  const bottleneckWeek =
    horizonSeries.length > 0
      ? horizonSeries.reduce((minW, cur) =>
          cur.netHeadroom < minW.netHeadroom ? cur : minW,
        )
      : null;

  const minSafetyBufferInHorizon =
    hasSafetyBufferConfigured && horizonSeries.length > 0
      ? Math.min(...horizonSeries.map((w) => w.weeklySafetyBuffer))
      : null;
  const maxSafetyBufferInHorizon =
    hasSafetyBufferConfigured && horizonSeries.length > 0
      ? Math.max(...horizonSeries.map((w) => w.weeklySafetyBuffer))
      : null;

  let status: IdleCashGateStatus;
  let blockedMessage: string | null = null;
  let recommendation: string;

  if (!isBankFullyReconciled || materialDiscrepancyCount > 0 || !allCompleteInputs) {
    status = 'blocked_unverified_or_discrepancy';
    blockedMessage = IDLE_CASH_INELIGIBLE_MESSAGE;
    recommendation = IDLE_CASH_INELIGIBLE_MESSAGE;
  } else if (!hasSafetyBufferConfigured) {
    status = 'blocked_missing_policy_buffer';
    blockedMessage = IDLE_CASH_INELIGIBLE_MESSAGE;
    recommendation =
      'Đã đối chiếu 100% tài khoản và không còn sai lệch mức cao — vui lòng thiết lập Ngưỡng đệm an toàn CFO để hoàn tất tính hạn mức đầu tư tiềm năng.';
  } else if (potentialInvestableCash !== null && potentialInvestableCash > 0) {
    status = 'eligible_available';
    const entityNote =
      entityEvaluations.length > 1
        ? `Tổng hợp độc lập từ ${entityEvaluations.filter((e) => (e.potentialInvestableCash ?? 0) > 0).length}/${entityEvaluations.length} pháp nhân đủ điều kiện (không bù trừ chéo). `
        : '';
    recommendation = `${entityNote}Trong kỳ hạn ${effectiveHorizonWeeks} tuần (${tierMeta.shortLabel}), điểm thắt thanh khoản rơi vào ${bottleneckWeek?.label ?? 'Tuần 1'}. ${IDLE_CASH_DECISION_DISCLAIMER}`;
  } else {
    status = 'eligible_zero_surplus';
    recommendation = `Không có thặng dư khả dụng vượt đệm an toàn từng tuần trong kỳ hạn ${effectiveHorizonWeeks} tuần (nút thắt tại ${bottleneckWeek?.label ?? 'Tuần 1'}). Ưu tiên bảo toàn thanh khoản ngắn hạn.`;
  }

  const deficitEntitiesWarning =
    entityEvaluations.length > 1 && deficitEntities.length > 0
      ? `Không bù trừ chéo: ${deficitEntities.map((d) => d.entityShortName).join(', ')} có tuần dự báo dưới ngưỡng đệm an toàn.`
      : null;

  const deduplicationNotes: string[] = [
    sharedFundIncludedInBookCash
      ? 'Quỹ chi chung đã nằm trong sổ tài khoản Kế toán — nhu cầu cấp bổ sung quỹ là điều chuyển nội bộ, không trừ trùng với dòng chi quỹ.'
      : 'Quỹ chi chung nằm ngoài sổ tài khoản — đã tính nhu cầu cấp bổ sung vào dòng tiền.',
    'Nghĩa vụ AP có lịch, chi đã cam kết đã xuất hiện trong lịch chi 13 tuần và khoản hoàn ứng đã nằm trong dòng chi dự báo đều được chống trừ hai lần.',
    `Đệm an toàn từng tuần = MAX(Đệm tối thiểu CFO, Chi trượt ${policy.dynamicBufferWeeks} tuần) × hệ số thanh khoản ${tierMeta.bufferMultiplier.toFixed(2)}x.`,
  ];

  return {
    status,
    isEligible: isScopeEligible,
    blockedMessage,
    disclaimer: IDLE_CASH_DECISION_DISCLAIMER,
    blockingReasons,
    policy,
    effectiveHorizonWeeks,
    assetTierMeta: tierMeta,
    bankAccountsTotal,
    bankAccountsReconciled,
    isBankFullyReconciled,
    materialDiscrepancyCount,
    materialDiscrepancySummary,
    potentialInvestableCash,
    eligibleEntitiesCount: eligibleEntities.length,
    totalEntitiesEvaluated: entityEvaluations.length,
    deficitEntitiesWarning,
    bottleneckWeekLabel: bottleneckWeek?.label ?? 'Tuần 1',
    bottleneckWeekStartDate: bottleneckWeek?.startDate ?? cutoffDateISO,
    minSafetyBufferInHorizon,
    maxSafetyBufferInHorizon,
    weeklySeries,
    entityEvaluations,
    deduplicationNotes,
    recommendation,
  };
}
