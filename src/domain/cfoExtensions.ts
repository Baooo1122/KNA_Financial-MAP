import {
  addDaysISO,
  analyzeReceiptAllocations,
  compute13WeekForecast,
  computeCashBalanceBridge,
  computeContractSummary,
  computeExpenseMetrics,
  computeMonthlyReconciliation,
  diffDaysISO,
  findLowest13WeekBalance,
  isActiveRecord,
  normalizeCodeValue,
} from './engine.ts';
import {
  computeIdleCashAssessment,
  DEFAULT_IDLE_CASH_POLICY,
  IDLE_CASH_DECISION_DISCLAIMER,
  type IdleCashPolicyConfig,
  type UnifiedIdleCashAssessment,
} from './idleCashEngine.ts';
import {
  computeUnifiedLiquidityMetrics,
  type UnifiedLiquidityMetrics,
} from './liquidityMetrics.ts';
import type {
  ApprovedReceivableReduction,
  BankAccountRecord,
  BankStatementCheckpoint,
  ContractRecord,
  ExpenseRecord,
  InvestmentCashflowEvent,
  InvestmentRecord,
  LowestBalancePoint,
  OverdueReceivableAssessment,
  ProjectForecastScheduleInput,
  ReceiptAllocationAnalysis,
  ReceiptAllocationRecord,
  ReconciliationAllocationOverride,
  TransactionRecord,
  WorkspaceConfig,
} from './types.ts';

// ============================================================================
// 1. DATA TYPES FOR THE 3 UPGRADED GOOGLE SHEETS & 11 NEW FUNCTIONAL TABS
// ============================================================================

export type CfoExtensionTabKey =
  | 'fund_handovers'        // File Quỹ chi chung: Bàn giao GD quỹ
  | 'fund_plans'            // File Quỹ chi chung: Kế hoạch quỹ
  | 'fund_dashboard'        // File Quỹ chi chung: Dashboard CFO
  | 'expense_allocations'   // File Kế toán: Phân bổ chi
  | 'fund_reconciliations'  // File Kế toán: Đối chiếu quỹ
  | 'expense_budgets'       // File Kế toán: Ngân sách chi
  | 'accounting_dashboard'  // File Kế toán: Dashboard CFO
  | 'receipt_adjustments'   // File Hợp đồng: Điều chỉnh thu
  | 'handover_recons'       // File Hợp đồng: Đối chiếu bàn giao
  | 'forecast_history'      // File Hợp đồng: Lịch sử dự báo
  | 'contracts_dashboard';  // File Hợp đồng: Dashboard CFO

export type CfoSourceFileKey = 'shared_fund' | 'accounting' | 'contracts';

export interface CfoTabDetectionEntry {
  tabKey: CfoExtensionTabKey;
  sourceFile: CfoSourceFileKey;
  expectedName: string;
  matchedTabName: string;
  spreadsheetId?: string;
  detected: boolean;
  rowCount: number;
  note?: string;
}

/** File Quỹ chi chung — Tab "Bàn giao GD quỹ" */
export interface FundHandoverRecord {
  id: string;
  sourceKey: string; // Khóa nguồn đối chiếu với Kế toán
  entityId: string;
  date: string; // YYYY-MM-DD
  fundMovementType:
    | 'cap_quy'
    | 'bo_sung'
    | 'chi_quy'
    | 'ung_ho'
    | 'bu_ung'
    | 'hoan_chi'
    | 'hoan_quy';
  category: string;
  voucherCode: string;
  description: string;
  amount: number; // Giá trị giao dịch (> 0)
  grossInflow: number;
  grossOutflow: number;
  accountingGrossInflow?: number;
  accountingGrossOutflow?: number;
  reimbursed: boolean; // Áp dụng cho khoản ứng hộ
  verificationStatus: 'verified' | 'needs_verification' | 'mismatch';
  sourceTabName?: string;
}

/** File Quỹ chi chung — Tab "Kế hoạch quỹ" */
export interface FundPlanRecord {
  id: string;
  entityId: string;
  monthKey: string; // YYYY-MM
  category: string;
  approvedBudget: number;
  actualSpent: number;
  committedPlanned: number; // Khoản chi dự kiến đã cam kết
  expectedSpendDate?: string; // YYYY-MM-DD để lên dự báo chi quỹ 13 tuần
  status: 'approved' | 'planned' | 'exceeded';
  note?: string;
  sourceTabName?: string;
}

/** File Kế toán — Tab "Phân bổ chi" (1 giao dịch thanh toán cho nhiều nghĩa vụ) */
export interface ExpenseAllocationRecord {
  id: string;
  entityId: string;
  statementCode: string;
  transactionId?: string;
  transactionAmount: number;
  expenseCode: string;
  obligationAmount: number;
  allocatedAmount: number;
  paymentDate: string; // YYYY-MM-DD
  approvedBeforePayment: boolean; // False => cảnh báo chi khi chưa duyệt
  note?: string;
  sourceTabName?: string;
}

/** File Kế toán — Tab "Đối chiếu quỹ" (cấp, bổ sung, hoàn quỹ, bù ứng hộ) */
export interface FundReconciliationRecord {
  id: string;
  entityId: string;
  periodKey: string; // YYYY-MM
  transferType: 'cap_quy' | 'bo_sung' | 'hoan_quy' | 'bu_ung_ho';
  voucherCode: string;
  date: string;
  accountingGrossIn: number;
  accountingGrossOut: number;
  fundGrossIn: number;
  fundGrossOut: number;
  note?: string;
  sourceTabName?: string;
}

/** File Kế toán — Tab "Ngân sách chi" (theo tháng, pháp nhân, loại chi) */
export interface ExpenseBudgetRecord {
  id: string;
  entityId: string;
  monthKey: string; // YYYY-MM
  category: string;
  department: string;
  budgetAmount: number;
  actualSpentOverride?: number;
  projectedTotalOverride?: number;
  note?: string;
  sourceTabName?: string;
}

/** File Kế toán — Tiền hạn chế sử dụng (ký quỹ, phong tỏa, bảo lãnh) */
export interface RestrictedCashRecord {
  id: string;
  entityId: string;
  accountCode: string;
  label: string;
  amount: number;
  releaseDate?: string;
  note?: string;
}

/** File Hợp đồng — Tab "Điều chỉnh thu" (hoàn tiền & điều chỉnh gắn khoản thu gốc) */
export interface ReceiptAdjustmentRecord {
  id: string;
  entityId: string;
  originalReceiptCode: string;
  contractCode: string;
  installmentCode?: string;
  adjustmentType: 'refund' | 'fee_deduction' | 'reclassification' | 'risky_receipt';
  amount: number; // Giá trị tuyệt đối (> 0)
  date: string; // YYYY-MM-DD
  reason: string;
  reconciledWithAccounting: boolean;
  sourceTabName?: string;
}

/** File Hợp đồng — Tab "Đối chiếu bàn giao" (SL giao dịch & tổng tiền kế toán bàn giao) */
export interface HandoverReconciliationRecord {
  id: string;
  entityId: string;
  periodKey: string; // YYYY-MM
  accountingTxCount: number;
  contractTxCount: number;
  accountingTotalAmount: number;
  contractTotalAmount: number;
  note?: string;
  sourceTabName?: string;
}

/** File Hợp đồng — Tab "Lịch sử dự báo" (bản dự báo đã chốt vs thực tế) */
export interface ForecastHistoryRecord {
  id: string;
  entityId: string;
  snapshotDate: string; // Ngày chốt dự báo
  periodLabel: string; // VD: "Tuần 45 (02–08/11)"
  weekStartDate: string;
  weekEndDate: string;
  lockedForecastInflow: number;
  actualInflow: number;
  lockedForecastOutflow: number;
  actualOutflow: number;
  onTimeOrEarlyReceiptAmount: number; // Thu đúng hoặc trước ngày dự báo đã chốt
  totalActualReceiptAmount: number;
  scenarioUsed: 'conservative' | 'base' | 'optimistic';
  sourceTabName?: string;
}

/** File Hợp đồng — Bổ sung trạng thái ký/đủ điều kiện & nhóm dịch vụ */
export interface ContractPipelineSupplement {
  id: string;
  entityId: string;
  code: string;
  counterparty: string;
  serviceGroup: string;
  eligibilityStatus: 'signed_eligible' | 'unsigned' | 'ineligible';
  estimatedValue: number;
  originalDueDate?: string;
  shiftedDueDate?: string;
  note?: string;
}

export interface CfoExtensionSyncMeta {
  mode: 'demo' | 'live_detected' | 'live_partial' | 'live_not_configured';
  syncedAt: string;
  sourceSpreadsheetIds: string[];
  detectedTabs: CfoTabDetectionEntry[];
}

export interface CfoSheetExtensionBundle {
  id: string; // 'kna-main'
  fundHandovers: FundHandoverRecord[];
  fundPlans: FundPlanRecord[];
  expenseAllocations: ExpenseAllocationRecord[];
  fundReconciliations: FundReconciliationRecord[];
  expenseBudgets: ExpenseBudgetRecord[];
  restrictedCashItems: RestrictedCashRecord[];
  receiptAdjustments: ReceiptAdjustmentRecord[];
  handoverReconciliations: HandoverReconciliationRecord[];
  forecastHistory: ForecastHistoryRecord[];
  contractPipelineSupplements: ContractPipelineSupplement[];
  syncMeta: CfoExtensionSyncMeta;
  updatedAt: string;
}

// ============================================================================
// 2. ANALYTICS OUTPUT INTERFACES
// ============================================================================

export interface AgingBucketSummary {
  key: 'current' | 'd1_30' | 'd31_60' | 'd61_90' | 'over90';
  label: string;
  amount: number;
  count: number;
  sharePct: number;
}

export interface CfoControlAlert {
  id: string;
  sourceFile: CfoSourceFileKey;
  sourceLabel: string;
  category:
    | 'fund_over_budget'
    | 'fund_gross_mismatch'
    | 'fund_duplicate_voucher'
    | 'fund_needs_verification'
    | 'expense_over_statement'
    | 'internal_transfer_mismatch'
    | 'unapproved_payment'
    | 'fund_recon_mismatch'
    | 'handover_mismatch'
    | 'refund_unreconciled'
    | 'contract_ineligible'
    | 'overpayment_or_risk';
  severity: 'high' | 'medium' | 'info';
  entityId: string;
  title: string;
  detail: string;
  amount: number;
}

export interface ThreeWayReconciliationCard {
  id: string;
  pairLabel: string;
  status: 'matched' | 'warning' | 'mismatch' | 'no_data';
  statusLabel: string;
  netDelta: number;
  grossDelta: number;
  issueCount: number;
  summary: string;
}

export interface BudgetComparisonRow {
  category: string;
  entityId: string;
  department: string;
  budgetAmount: number;
  actualSpent: number;
  committedProjected: number;
  remainingBudget: number;
  utilizationPct: number;
  status: 'within' | 'warning' | 'exceeded';
}

export interface TopCustomerExposureRow {
  counterparty: string;
  entityIds: string[];
  signedValue: number;
  netCollected: number;
  remainingAr: number;
  overdueAr: number;
  shareOfSignedPct: number;
  shareOfArPct: number;
}

export interface ServiceGroupArRow {
  serviceGroup: string;
  signedValue: number;
  remainingAr: number;
  overdueAr: number;
  contractCount: number;
}

export interface ThreeScenarioWeekPoint {
  weekIndex: number;
  label: string;
  startDate: string;
  endDate: string;
  conservativeClosing: number;
  baseClosing: number;
  optimisticClosing: number;
  directAccountingOutflow: number;
  sharedFundPlannedOutflow: number;
  /** A2 adjusted forecast available cash after 9 factors */
  adjustedAvailableCashConservative: number;
  /** A2 dynamic weekly policy safety buffer = MAX(CFO floor, rolling N-week outflow) * liquidity multiplier */
  weeklySafetyBuffer: number;
  idleCashSurplusConservative: number;
}

export interface IdleCashWindowInsight {
  status: 'available' | 'insufficient_surplus' | 'blocked_unverified' | 'missing_buffer';
  hasIdleWindow: boolean;
  /** Peak policy safety buffer within the effective horizon (null if CFO floor not set) */
  safetyBufferAmount: number | null;
  /** CFO-configured minimum safety buffer alone (null if not set) */
  cfoSafetyBufferAmount: number | null;
  earliestStartDate: string;
  earliestWeekLabel: string;
  sustainableWeeksCount: number;
  /** null when blocked by < 100% bank reconciliation, high-severity discrepancy, or missing CFO safety buffer */
  deployableAmount: number | null;
  recommendation: string;
  /** Mandatory governance disclaimer */
  disclaimer: string;
}

export interface CfoMasterAnalyticsResult {
  // 1) Standardized Liquidity System (8 Metrics + 6-Step Waterfall + 3-Pillar Verified Cashflow)
  liquidity: {
    bookCashTotal: number;
    restrictedCashTotal: number;
    sharedFundActualCash: number;
    sharedFundUnreimbursedAdvances: number;
    sharedFundReplenishmentNeed: number;
    estimatedAvailableCash: number | null;
    verifiedAvailableCash: number | null;
    potentialInvestableCash: number | null;
    reconciledBankBalance: number | null;
    bankAccountsTotal: number;
    bankAccountsReconciled: number;
    bankReconciliationCoveragePct: number | null;
    standardized: UnifiedLiquidityMetrics;
    verifiedCashflowPillars: {
      operatingIn: number;
      operatingOut: number;
      operatingNet: number;
      investingIn: number;
      investingOut: number;
      investingNet: number;
      financingIn: number;
      financingOut: number;
      financingNet: number;
    };
  };
  // 2) Shared Fund (File Quỹ chi chung)
  sharedFund: {
    actualCash: number;
    unreimbursedAdvances: number;
    approvedBudget: number;
    totalSpent: number;
    committedPlanned: number;
    remainingBudget: number;
    utilizationPct: number;
    replenishmentNeed: number;
    grossMismatchCount: number;
    duplicateVoucherCount: number;
    needsVerificationCount: number;
    categoryBreakdown: Array<{
      category: string;
      budget: number;
      spent: number;
      committed: number;
      utilizationPct: number;
    }>;
    weeklyOutflow13w: number[];
  };
  // 3) Accounting Budgets, 3-Tier Obligations & AP Aging (File Kế toán)
  accounting: {
    totalBudget: number;
    totalActualSpent: number;
    totalProjectedSpend: number;
    budgetVariance: number;
    budgetUtilizationPct: number;
    overBudgetCount: number;
    budgetRows: BudgetComparisonRow[];
    obligations: {
      incurredAmount: number; // Nghĩa vụ đã phát sinh (còn phải trả)
      approvedNotIncurredAmount: number; // Khoản đã duyệt chưa phát sinh
      potentialSpendAmount: number; // Chi tiềm năng (nháp/chờ duyệt)
      totalCommittedAndPotential: number;
    };
    apAging: {
      totalOpen: number;
      overdueAmount: number;
      overdueRatePct: number;
      buckets: AgingBucketSummary[];
    };
    overAllocatedStatementCount: number;
    unapprovedPaymentCount: number;
    unapprovedPaymentAmount: number;
    internalTransferMismatchCount: number;
    weeklyDirectOutflow13w: number[];
  };
  // 4) Contracts, AR Aging, Top 5 Customers & Adjustments (File Hợp đồng)
  contracts: {
    signedContractValue: number;
    remainingReceivable: number;
    unsignedOrIneligibleCount: number;
    unsignedOrIneligibleValue: number;
    netCollectedAfterRefunds: number;
    cashConversionRatePct: number;
    arAging: {
      totalConfirmedAr: number;
      overdueAmount: number;
      overdueRatePct: number;
      shiftedButKeptOverdueCount: number;
      buckets: AgingBucketSummary[];
    };
    arByServiceGroup: ServiceGroupArRow[];
    top5Customers: TopCustomerExposureRow[];
    top5SignedSharePct: number;
    top5ArSharePct: number;
    adjustments: {
      totalRefunds: number;
      totalFeeDeductions: number;
      riskyReceiptAmount: number;
      unallocatedCash: number;
      overpaymentTotal: number;
      unreconciledRefundCount: number;
    };
    onTimeOrEarlyVsLockedPct: number;
  };
  // 5) 3-Way Reconciliation & Control Alerts
  reconciliation: {
    cards: ThreeWayReconciliationCard[];
    alerts: CfoControlAlert[];
    highSeverityCount: number;
    mediumSeverityCount: number;
  };
  // 6) 3-Scenario 13-Week Forecast, Idle Cash Window (A2) & Forecast vs Actual
  forecastComparison: {
    weeks: ThreeScenarioWeekPoint[];
    lowestConservative: LowestBalancePoint;
    lowestBase: LowestBalancePoint;
    lowestOptimistic: LowestBalancePoint;
    idleCashWindow: IdleCashWindowInsight;
    idleCashAssessment: UnifiedIdleCashAssessment;
  };
  forecastVsActual: {
    periods: Array<
      ForecastHistoryRecord & {
        inflowVariance: number;
        inflowAccuracyPct: number;
        outflowVariance: number;
        outflowAccuracyPct: number;
        onTimeReceiptPct: number;
      }
    >;
    avgInflowAccuracyPct: number;
    avgOutflowAccuracyPct: number;
    avgOnTimeReceiptPct: number;
  };
  tabStatusSummary: {
    totalExpectedTabs: number;
    detectedTabsCount: number;
    mode: CfoExtensionSyncMeta['mode'];
    detectedTabs: CfoTabDetectionEntry[];
  };
}

// ============================================================================
// 3. STANDARD 11-TAB CATALOG & DEFAULT EMPTY / DEMO BUNDLES
// ============================================================================

export const CFO_EXTENSION_TAB_CATALOG: Array<{
  tabKey: CfoExtensionTabKey;
  sourceFile: CfoSourceFileKey;
  expectedName: string;
  aliases: string[];
}> = [
  {
    tabKey: 'fund_handovers',
    sourceFile: 'shared_fund',
    expectedName: 'Bàn giao GD quỹ',
    aliases: ['bàn giao gd quỹ', 'ban giao gd quy', 'giao dịch quỹ', 'bàn giao quỹ'],
  },
  {
    tabKey: 'fund_plans',
    sourceFile: 'shared_fund',
    expectedName: 'Kế hoạch quỹ',
    aliases: ['kế hoạch quỹ', 'ke hoach quy', 'ngân sách quỹ'],
  },
  {
    tabKey: 'fund_dashboard',
    sourceFile: 'shared_fund',
    expectedName: 'Dashboard CFO (Quỹ chi chung)',
    aliases: ['dashboard cfo'],
  },
  {
    tabKey: 'expense_allocations',
    sourceFile: 'accounting',
    expectedName: 'Phân bổ chi',
    aliases: ['phân bổ chi', 'phan bo chi', 'phân bổ thanh toán'],
  },
  {
    tabKey: 'fund_reconciliations',
    sourceFile: 'accounting',
    expectedName: 'Đối chiếu quỹ',
    aliases: ['đối chiếu quỹ', 'doi chieu quy', 'cấp hoàn quỹ'],
  },
  {
    tabKey: 'expense_budgets',
    sourceFile: 'accounting',
    expectedName: 'Ngân sách chi',
    aliases: ['ngân sách chi', 'ngan sach chi', 'ngân sách'],
  },
  {
    tabKey: 'accounting_dashboard',
    sourceFile: 'accounting',
    expectedName: 'Dashboard CFO (Kế toán)',
    aliases: ['dashboard cfo'],
  },
  {
    tabKey: 'receipt_adjustments',
    sourceFile: 'contracts',
    expectedName: 'Điều chỉnh thu',
    aliases: ['điều chỉnh thu', 'dieu chinh thu', 'hoàn tiền'],
  },
  {
    tabKey: 'handover_recons',
    sourceFile: 'contracts',
    expectedName: 'Đối chiếu bàn giao',
    aliases: ['đối chiếu bàn giao', 'doi chieu ban giao', 'bàn giao thu'],
  },
  {
    tabKey: 'forecast_history',
    sourceFile: 'contracts',
    expectedName: 'Lịch sử dự báo',
    aliases: ['lịch sử dự báo', 'lich su du bao', 'forecast vs actual'],
  },
  {
    tabKey: 'contracts_dashboard',
    sourceFile: 'contracts',
    expectedName: 'Dashboard CFO (Hợp đồng)',
    aliases: ['dashboard cfo'],
  },
];

export function createEmptyCfoExtensionBundle(
  mode: CfoExtensionSyncMeta['mode'] = 'live_not_configured',
): CfoSheetExtensionBundle {
  return {
    id: 'kna-main',
    fundHandovers: [],
    fundPlans: [],
    expenseAllocations: [],
    fundReconciliations: [],
    expenseBudgets: [],
    restrictedCashItems: [],
    receiptAdjustments: [],
    handoverReconciliations: [],
    forecastHistory: [],
    contractPipelineSupplements: [],
    syncMeta: {
      mode,
      syncedAt: '',
      sourceSpreadsheetIds: [],
      detectedTabs: CFO_EXTENSION_TAB_CATALOG.map((item) => ({
        tabKey: item.tabKey,
        sourceFile: item.sourceFile,
        expectedName: item.expectedName,
        matchedTabName: '',
        detected: false,
        rowCount: 0,
      })),
    },
    updatedAt: '',
  };
}

/**
 * Dữ liệu mẫu hoàn chỉnh cho 3 file nâng cấp (Quỹ chi chung · Kế toán · Hợp đồng),
 * khớp mốc ngày DEMO_REFERENCE_DATE (2026-12-11) và 3 pháp nhân KNA Group.
 */
export const DEMO_CFO_EXTENSIONS: CfoSheetExtensionBundle = {
  id: 'kna-main',
  fundHandovers: [
    {
      id: 'fh-01',
      sourceKey: 'QCC-2026-12-001',
      entityId: 'KNA-HOLDINGS',
      date: '2026-12-01',
      fundMovementType: 'cap_quy',
      category: 'Cấp quỹ đầu tháng',
      voucherCode: 'PC-QCC-1201',
      description: 'Kế toán cấp định mức quỹ chi chung tháng 12/2026',
      amount: 180_000_000,
      grossInflow: 180_000_000,
      grossOutflow: 0,
      accountingGrossInflow: 180_000_000,
      accountingGrossOutflow: 0,
      reimbursed: true,
      verificationStatus: 'verified',
      sourceTabName: 'Bàn giao GD quỹ',
    },
    {
      id: 'fh-02',
      sourceKey: 'QCC-2026-12-002',
      entityId: 'KNA-HOLDINGS',
      date: '2026-12-04',
      fundMovementType: 'chi_quy',
      category: 'Vận hành văn phòng',
      voucherCode: 'PC-QCC-1204',
      description: 'Chi điện nước, vệ sinh, văn phòng phẩm tòa nhà KNA',
      amount: 46_500_000,
      grossInflow: 0,
      grossOutflow: 46_500_000,
      accountingGrossInflow: 0,
      accountingGrossOutflow: 46_500_000,
      reimbursed: true,
      verificationStatus: 'verified',
      sourceTabName: 'Bàn giao GD quỹ',
    },
    {
      id: 'fh-03',
      sourceKey: 'QCC-2026-12-003',
      entityId: 'KNA-TRADING',
      date: '2026-12-06',
      fundMovementType: 'chi_quy',
      category: 'Tiếp khách & Công tác',
      voucherCode: 'PC-QCC-1206',
      description: 'Chi phí đoàn công tác gặp khách hàng khu công nghiệp Bắc Ninh',
      amount: 34_000_000,
      grossInflow: 0,
      grossOutflow: 34_000_000,
      accountingGrossInflow: 0,
      accountingGrossOutflow: 34_000_000,
      reimbursed: true,
      verificationStatus: 'verified',
      sourceTabName: 'Bàn giao GD quỹ',
    },
    {
      id: 'fh-04',
      sourceKey: 'QCC-2026-12-004',
      entityId: 'KNA-SERVICES',
      date: '2026-12-08',
      fundMovementType: 'ung_ho',
      category: 'Hành chính & Vật tư',
      voucherCode: 'UH-QCC-1208',
      description: 'Trưởng bộ phận ứng hộ mua thiết bị đo kiểm gấp cho dự án KNA Services',
      amount: 28_500_000,
      grossInflow: 0,
      grossOutflow: 28_500_000,
      accountingGrossInflow: 0,
      accountingGrossOutflow: 28_500_000,
      reimbursed: false,
      verificationStatus: 'verified',
      sourceTabName: 'Bàn giao GD quỹ',
    },
    {
      id: 'fh-05',
      sourceKey: 'QCC-2026-12-005',
      entityId: 'KNA-HOLDINGS',
      date: '2026-12-09',
      fundMovementType: 'hoan_chi',
      category: 'Sự kiện & Nội bộ',
      voucherCode: 'HC-QCC-1209',
      description: 'Hoàn chi thừa hội nghị khách hàng cuối năm (gross thu/chi cấn trừ sai phía sổ quỹ)',
      amount: 12_000_000,
      grossInflow: 22_000_000,
      grossOutflow: 10_000_000,
      // Số dư ròng đều +12tr nhưng thành phần gross lệch (12tr/0 vs 22tr/10tr) -> kích hoạt cảnh báo gross mismatch!
      accountingGrossInflow: 12_000_000,
      accountingGrossOutflow: 0,
      reimbursed: true,
      verificationStatus: 'mismatch',
      sourceTabName: 'Bàn giao GD quỹ',
    },
    {
      id: 'fh-06',
      sourceKey: 'QCC-2026-12-006',
      entityId: 'KNA-TRADING',
      date: '2026-12-10',
      fundMovementType: 'chi_quy',
      category: 'Tiếp khách & Công tác',
      voucherCode: 'PC-QCC-1206', // Trùng số chứng từ PC-QCC-1206 -> kích hoạt cảnh báo trùng chứng từ!
      description: 'Khoản kê lại hóa đơn tiếp khách Bắc Ninh (cần đối chiếu tránh nhập trùng)',
      amount: 14_500_000,
      grossInflow: 0,
      grossOutflow: 14_500_000,
      reimbursed: true,
      verificationStatus: 'needs_verification',
      sourceTabName: 'Bàn giao GD quỹ',
    },
    {
      id: 'fh-07',
      sourceKey: 'QCC-2026-12-007',
      entityId: 'KNA-SERVICES',
      date: '2026-12-10',
      fundMovementType: 'ung_ho',
      category: 'Tiếp khách & Công tác',
      voucherCode: 'UH-QCC-1210',
      description: 'Ứng hộ vé máy bay & lưu trú chuyên gia nghiệm thu miền Nam',
      amount: 16_000_000,
      grossInflow: 0,
      grossOutflow: 16_000_000,
      reimbursed: false,
      verificationStatus: 'needs_verification',
      sourceTabName: 'Bàn giao GD quỹ',
    },
  ],
  fundPlans: [
    {
      id: 'fp-01',
      entityId: 'KNA-HOLDINGS',
      monthKey: '2026-12',
      category: 'Vận hành văn phòng',
      approvedBudget: 65_000_000,
      actualSpent: 46_500_000,
      committedPlanned: 15_000_000,
      expectedSpendDate: '2026-12-18',
      status: 'approved',
      sourceTabName: 'Kế hoạch quỹ',
    },
    {
      id: 'fp-02',
      entityId: 'KNA-TRADING',
      monthKey: '2026-12',
      category: 'Tiếp khách & Công tác',
      approvedBudget: 50_000_000,
      actualSpent: 48_500_000,
      committedPlanned: 18_000_000, // Tổng 66.5tr > 50tr -> vượt ngân sách quỹ
      expectedSpendDate: '2026-12-24',
      status: 'exceeded',
      note: 'Phát sinh thêm chuyến công tác chốt hợp đồng Q1/2027',
      sourceTabName: 'Kế hoạch quỹ',
    },
    {
      id: 'fp-03',
      entityId: 'KNA-SERVICES',
      monthKey: '2026-12',
      category: 'Hành chính & Vật tư',
      approvedBudget: 45_000_000,
      actualSpent: 28_500_000,
      committedPlanned: 12_000_000,
      expectedSpendDate: '2027-01-08',
      status: 'approved',
      sourceTabName: 'Kế hoạch quỹ',
    },
    {
      id: 'fp-04',
      entityId: 'KNA-HOLDINGS',
      monthKey: '2027-01',
      category: 'Sự kiện & Nội bộ',
      approvedBudget: 70_000_000,
      actualSpent: 10_000_000,
      committedPlanned: 48_000_000,
      expectedSpendDate: '2027-01-22',
      status: 'planned',
      note: 'Tổ chức tổng kết cuối năm và quà đối tác',
      sourceTabName: 'Kế hoạch quỹ',
    },
    {
      id: 'fp-05',
      entityId: 'KNA-HOLDINGS',
      monthKey: '2027-02',
      category: 'Vận hành văn phòng',
      approvedBudget: 65_000_000,
      actualSpent: 0,
      committedPlanned: 52_000_000,
      expectedSpendDate: '2027-02-12',
      status: 'planned',
      sourceTabName: 'Kế hoạch quỹ',
    },
  ],
  expenseAllocations: [
    {
      id: 'ea-01',
      entityId: 'KNA-HOLDINGS',
      statementCode: 'VCB-OUT-20261205-01',
      transactionAmount: 195_000_000,
      expenseCode: 'CP-KNA-H-01',
      obligationAmount: 120_000_000,
      allocatedAmount: 120_000_000,
      paymentDate: '2026-12-05',
      approvedBeforePayment: true,
      note: 'Gộp thanh toán thuê văn phòng + phí quản lý chung',
      sourceTabName: 'Phân bổ chi',
    },
    {
      id: 'ea-02',
      entityId: 'KNA-HOLDINGS',
      statementCode: 'VCB-OUT-20261205-01',
      transactionAmount: 195_000_000,
      expenseCode: 'CP-KNA-H-02',
      obligationAmount: 75_000_000,
      allocatedAmount: 75_000_000,
      paymentDate: '2026-12-05',
      approvedBeforePayment: true,
      note: 'Phân bổ phần còn lại của cùng 1 giao dịch sao kê cho nghĩa vụ thứ 2',
      sourceTabName: 'Phân bổ chi',
    },
    {
      id: 'ea-03',
      entityId: 'KNA-TRADING',
      statementCode: 'TCB-OUT-20261209-08',
      transactionAmount: 82_000_000,
      expenseCode: 'CP-KNA-T-03',
      obligationAmount: 60_000_000,
      allocatedAmount: 55_000_000,
      paymentDate: '2026-12-09',
      approvedBeforePayment: true,
      sourceTabName: 'Phân bổ chi',
    },
    {
      id: 'ea-04',
      entityId: 'KNA-TRADING',
      statementCode: 'TCB-OUT-20261209-08',
      transactionAmount: 82_000_000,
      expenseCode: 'CP-KNA-T-04',
      obligationAmount: 42_000_000,
      allocatedAmount: 35_000_000, // 55tr + 35tr = 90tr > 82tr sao kê -> cảnh báo phân bổ vượt sao kê!
      paymentDate: '2026-12-09',
      approvedBeforePayment: false, // Chi khi chưa duyệt -> cảnh báo!
      note: 'Chi gấp lô vận tải cảng Hải Phòng trước khi hoàn tất phiếu duyệt',
      sourceTabName: 'Phân bổ chi',
    },
  ],
  fundReconciliations: [
    {
      id: 'fr-01',
      entityId: 'KNA-HOLDINGS',
      periodKey: '2026-12',
      transferType: 'cap_quy',
      voucherCode: 'PC-QCC-1201',
      date: '2026-12-01',
      accountingGrossIn: 0,
      accountingGrossOut: 180_000_000,
      fundGrossIn: 180_000_000,
      fundGrossOut: 0,
      note: 'Khớp 100% cấp quỹ đầu kỳ T12',
      sourceTabName: 'Đối chiếu quỹ',
    },
    {
      id: 'fr-02',
      entityId: 'KNA-HOLDINGS',
      periodKey: '2026-12',
      transferType: 'hoan_quy',
      voucherCode: 'HC-QCC-1209',
      date: '2026-12-09',
      accountingGrossIn: 12_000_000,
      accountingGrossOut: 0,
      fundGrossIn: 22_000_000,
      fundGrossOut: 10_000_000,
      note: 'Số ròng khớp +12tr nhưng gross thu/chi lệch 10tr giữa Kế toán và Quỹ chung',
      sourceTabName: 'Đối chiếu quỹ',
    },
    {
      id: 'fr-03',
      entityId: 'KNA-SERVICES',
      periodKey: '2026-12',
      transferType: 'bu_ung_ho',
      voucherCode: 'UH-QCC-1208',
      date: '2026-12-11',
      accountingGrossIn: 0,
      accountingGrossOut: 0,
      fundGrossIn: 0,
      fundGrossOut: 28_500_000,
      note: 'Chờ kế toán lập lệnh bù ứng hộ đợt giữa tháng',
      sourceTabName: 'Đối chiếu quỹ',
    },
  ],
  expenseBudgets: [
    {
      id: 'eb-01',
      entityId: 'KNA-HOLDINGS',
      monthKey: '2026-12',
      category: 'Nhân sự & Bảo hiểm',
      department: 'Vận hành chung',
      budgetAmount: 520_000_000,
      actualSpentOverride: 445_000_000,
      projectedTotalOverride: 510_000_000,
      sourceTabName: 'Ngân sách chi',
    },
    {
      id: 'eb-02',
      entityId: 'KNA-HOLDINGS',
      monthKey: '2026-12',
      category: 'Thuê văn phòng & Hạ tầng',
      department: 'Hành chính',
      budgetAmount: 210_000_000,
      actualSpentOverride: 195_000_000,
      projectedTotalOverride: 210_000_000,
      sourceTabName: 'Ngân sách chi',
    },
    {
      id: 'eb-03',
      entityId: 'KNA-TRADING',
      monthKey: '2026-12',
      category: 'Logistics & Vận hành hàng hóa',
      department: 'Kinh doanh Thương mại',
      budgetAmount: 180_000_000,
      actualSpentOverride: 162_000_000,
      projectedTotalOverride: 218_000_000, // Vượt ngân sách dự kiến (+38tr)
      note: 'Tăng cước vận tải mùa cao điểm cuối năm',
      sourceTabName: 'Ngân sách chi',
    },
    {
      id: 'eb-04',
      entityId: 'KNA-SERVICES',
      monthKey: '2026-12',
      category: 'Thuê ngoài kỹ thuật & Chuyên gia',
      department: 'Kỹ thuật Dịch vụ',
      budgetAmount: 260_000_000,
      actualSpentOverride: 210_000_000,
      projectedTotalOverride: 285_000_000, // Vượt ngân sách (+25tr)
      note: 'Bổ sung nhân sự nghiệm thu giai đoạn nước rút',
      sourceTabName: 'Ngân sách chi',
    },
    {
      id: 'eb-05',
      entityId: 'KNA-HOLDINGS',
      monthKey: '2026-12',
      category: 'Marketing & Tiếp khách',
      department: 'Phát triển kinh doanh',
      budgetAmount: 120_000_000,
      actualSpentOverride: 88_000_000,
      projectedTotalOverride: 112_000_000,
      sourceTabName: 'Ngân sách chi',
    },
  ],
  restrictedCashItems: [
    {
      id: 'rc-01',
      entityId: 'KNA-HOLDINGS',
      accountCode: 'VCB-01',
      label: 'Tiền ký quỹ bảo lãnh thực hiện hợp đồng dự án Q4',
      amount: 350_000_000,
      releaseDate: '2027-02-28',
      note: 'Phong tỏa theo thư bảo lãnh Vietcombank đến hết nghiệm thu',
    },
    {
      id: 'rc-02',
      entityId: 'KNA-TRADING',
      accountCode: 'TCB-01',
      label: 'Ký quỹ mở L/C nhập lô thiết bị tháng 12',
      amount: 180_000_000,
      releaseDate: '2027-01-20',
    },
  ],
  receiptAdjustments: [
    {
      id: 'ra-01',
      entityId: 'KNA-TRADING',
      originalReceiptCode: 'TTN-2026-11-08',
      contractCode: 'HD-KNA-T-2026-02',
      installmentCode: 'D02',
      adjustmentType: 'refund',
      amount: 45_000_000,
      date: '2026-12-03',
      reason: 'Hoàn trả phần giảm trừ phụ lục điều chỉnh khối lượng đợt 2',
      reconciledWithAccounting: true,
      sourceTabName: 'Điều chỉnh thu',
    },
    {
      id: 'ra-02',
      entityId: 'KNA-SERVICES',
      originalReceiptCode: 'TTN-2026-12-04',
      contractCode: 'HD-KNA-S-2026-01',
      installmentCode: 'D01',
      adjustmentType: 'refund',
      amount: 22_000_000,
      date: '2026-12-09',
      reason: 'Khách chuyển dư so với hóa đơn đợt 1, chờ kế toán hạch toán hoàn trả',
      reconciledWithAccounting: false, // Chưa đối chiếu với kế toán -> cảnh báo
      sourceTabName: 'Điều chỉnh thu',
    },
    {
      id: 'ra-03',
      entityId: 'KNA-HOLDINGS',
      originalReceiptCode: 'TTN-2026-12-02',
      contractCode: 'HD-KNA-H-2026-03',
      installmentCode: 'D02',
      adjustmentType: 'risky_receipt',
      amount: 120_000_000,
      date: '2026-12-08',
      reason: 'Khách yêu cầu gia hạn biên bản nghiệm thu, có rủi ro chậm xác nhận doanh thu',
      reconciledWithAccounting: true,
      sourceTabName: 'Điều chỉnh thu',
    },
  ],
  handoverReconciliations: [
    {
      id: 'hr-01',
      entityId: 'KNA-HOLDINGS',
      periodKey: '2026-11',
      accountingTxCount: 14,
      contractTxCount: 14,
      accountingTotalAmount: 1_480_000_000,
      contractTotalAmount: 1_480_000_000,
      note: 'Đã khớp đầy đủ số lượng giao dịch và tổng tiền bàn giao T11',
      sourceTabName: 'Đối chiếu bàn giao',
    },
    {
      id: 'hr-02',
      entityId: 'KNA-TRADING',
      periodKey: '2026-12',
      accountingTxCount: 9,
      contractTxCount: 8,
      accountingTotalAmount: 845_000_000,
      contractTotalAmount: 790_000_000, // Lệch 1 giao dịch / 55tr chưa nhận bàn giao sang File Hợp đồng
      note: 'Còn 1 giao dịch 55tr kế toán đã hạch toán nhưng bộ phận hợp đồng chưa cập nhật',
      sourceTabName: 'Đối chiếu bàn giao',
    },
    {
      id: 'hr-03',
      entityId: 'KNA-SERVICES',
      periodKey: '2026-12',
      accountingTxCount: 7,
      contractTxCount: 7,
      accountingTotalAmount: 615_000_000,
      contractTotalAmount: 615_000_000,
      note: 'Khớp số liệu bàn giao đầu T12',
      sourceTabName: 'Đối chiếu bàn giao',
    },
  ],
  forecastHistory: [
    {
      id: 'fvh-01',
      entityId: 'KNA-HOLDINGS',
      snapshotDate: '2026-10-30',
      periodLabel: 'Tuần 45 (02–08/11)',
      weekStartDate: '2026-11-02',
      weekEndDate: '2026-11-08',
      lockedForecastInflow: 620_000_000,
      actualInflow: 590_000_000,
      lockedForecastOutflow: 380_000_000,
      actualOutflow: 365_000_000,
      onTimeOrEarlyReceiptAmount: 510_000_000,
      totalActualReceiptAmount: 590_000_000,
      scenarioUsed: 'base',
      sourceTabName: 'Lịch sử dự báo',
    },
    {
      id: 'fvh-02',
      entityId: 'KNA-TRADING',
      snapshotDate: '2026-11-06',
      periodLabel: 'Tuần 46 (09–15/11)',
      weekStartDate: '2026-11-09',
      weekEndDate: '2026-11-15',
      lockedForecastInflow: 540_000_000,
      actualInflow: 485_000_000,
      lockedForecastOutflow: 320_000_000,
      actualOutflow: 338_000_000,
      onTimeOrEarlyReceiptAmount: 395_000_000,
      totalActualReceiptAmount: 485_000_000,
      scenarioUsed: 'base',
      sourceTabName: 'Lịch sử dự báo',
    },
    {
      id: 'fvh-03',
      entityId: 'KNA-SERVICES',
      snapshotDate: '2026-11-13',
      periodLabel: 'Tuần 47 (16–22/11)',
      weekStartDate: '2026-11-16',
      weekEndDate: '2026-11-22',
      lockedForecastInflow: 490_000_000,
      actualInflow: 515_000_000,
      lockedForecastOutflow: 295_000_000,
      actualOutflow: 288_000_000,
      onTimeOrEarlyReceiptAmount: 465_000_000,
      totalActualReceiptAmount: 515_000_000,
      scenarioUsed: 'base',
      sourceTabName: 'Lịch sử dự báo',
    },
    {
      id: 'fvh-04',
      entityId: 'KNA-HOLDINGS',
      snapshotDate: '2026-11-20',
      periodLabel: 'Tuần 48 (23–29/11)',
      weekStartDate: '2026-11-23',
      weekEndDate: '2026-11-29',
      lockedForecastInflow: 710_000_000,
      actualInflow: 660_000_000,
      lockedForecastOutflow: 460_000_000,
      actualOutflow: 448_000_000,
      onTimeOrEarlyReceiptAmount: 545_000_000,
      totalActualReceiptAmount: 660_000_000,
      scenarioUsed: 'base',
      sourceTabName: 'Lịch sử dự báo',
    },
    {
      id: 'fvh-05',
      entityId: 'KNA-HOLDINGS',
      snapshotDate: '2026-11-27',
      periodLabel: 'Tuần 49 (30/11–06/12)',
      weekStartDate: '2026-11-30',
      weekEndDate: '2026-12-06',
      lockedForecastInflow: 830_000_000,
      actualInflow: 775_000_000,
      lockedForecastOutflow: 510_000_000,
      actualOutflow: 532_000_000,
      onTimeOrEarlyReceiptAmount: 635_000_000,
      totalActualReceiptAmount: 775_000_000,
      scenarioUsed: 'base',
      sourceTabName: 'Lịch sử dự báo',
    },
  ],
  contractPipelineSupplements: [
    {
      id: 'cps-01',
      entityId: 'KNA-HOLDINGS',
      code: 'DRAFT-KNA-2027-01',
      counterparty: 'Tập đoàn Năng lượng Việt Á',
      serviceGroup: 'Tư vấn tái cấu trúc tài chính',
      eligibilityStatus: 'unsigned',
      estimatedValue: 960_000_000,
      note: 'Đang chờ ký chính thức — tách riêng khỏi dự báo dòng tiền đáng tin cậy',
    },
    {
      id: 'cps-02',
      entityId: 'KNA-SERVICES',
      code: 'DRAFT-KNA-2027-02',
      counterparty: 'Công ty CP Hạ tầng Đông Dương',
      serviceGroup: 'Triển khai hệ thống kỹ thuật',
      eligibilityStatus: 'ineligible',
      estimatedValue: 420_000_000,
      note: 'Chưa đủ hồ sơ nghiệm thu điều kiện đợt 1 — loại khỏi dự báo chắc chắn',
    },
  ],
  syncMeta: {
    mode: 'demo',
    syncedAt: '2026-12-11T08:45:00+07:00',
    sourceSpreadsheetIds: ['demo-shared-fund', 'demo-accounting', 'demo-contracts'],
    detectedTabs: CFO_EXTENSION_TAB_CATALOG.map((item) => ({
      tabKey: item.tabKey,
      sourceFile: item.sourceFile,
      expectedName: item.expectedName,
      matchedTabName: item.expectedName.replace(/\s*\(.*\)$/, ''),
      detected: true,
      rowCount: item.tabKey.endsWith('_dashboard') ? 1 : 5,
    })),
  },
  updatedAt: '2026-12-11T08:45:00+07:00',
};

// ============================================================================
// 4. MASTER CFO & CEO ANALYTICS COMPUTATION ENGINE (PURE, ADDITIVE)
// ============================================================================

function buildAgingBuckets(
  items: Array<{ amount: number; overdueDays: number }>,
): AgingBucketSummary[] {
  const buckets: Array<{
    key: AgingBucketSummary['key'];
    label: string;
    amount: number;
    count: number;
  }> = [
    { key: 'current', label: 'Trong hạn', amount: 0, count: 0 },
    { key: 'd1_30', label: 'Quá hạn 1–30 ngày', amount: 0, count: 0 },
    { key: 'd31_60', label: 'Quá hạn 31–60 ngày', amount: 0, count: 0 },
    { key: 'd61_90', label: 'Quá hạn 61–90 ngày', amount: 0, count: 0 },
    { key: 'over90', label: 'Quá hạn > 90 ngày', amount: 0, count: 0 },
  ];

  for (const item of items) {
    if (item.amount <= 0) continue;
    const targetIdx =
      item.overdueDays <= 0
        ? 0
        : item.overdueDays <= 30
          ? 1
          : item.overdueDays <= 60
            ? 2
            : item.overdueDays <= 90
              ? 3
              : 4;
    buckets[targetIdx].amount += item.amount;
    buckets[targetIdx].count += 1;
  }

  const total = buckets.reduce((s, b) => s + b.amount, 0);
  return buckets.map((b) => ({
    ...b,
    sharePct: total > 0 ? Math.round((b.amount / total) * 1000) / 10 : 0,
  }));
}

function classifyCashflowPillar(tx: TransactionRecord): 'operating' | 'investing' | 'financing' {
  if (tx.flowGroup === 'operating' || tx.contractId || tx.expenseId) return 'operating';
  if (tx.investmentId || tx.investmentCashflowId) return 'investing';
  const text = `${tx.otherFlowCategory || ''} ${tx.description || ''}`.toLowerCase();
  if (
    text.includes('vay') ||
    text.includes('trả nợ gốc') ||
    text.includes('góp vốn chủ') ||
    text.includes('cổ đông') ||
    text.includes('tài trợ') ||
    text.includes('cổ tức chi')
  ) {
    return 'financing';
  }
  if (
    text.includes('đầu tư') ||
    text.includes('tiền gửi') ||
    text.includes('trái phiếu') ||
    text.includes('chứng chỉ quỹ') ||
    text.includes('tài sản cố định') ||
    text.includes('cổ tức') ||
    text.includes('lãi tiền gửi')
  ) {
    return 'investing';
  }
  return tx.flowGroup === 'other_finance' ? 'investing' : 'operating';
}

export function computeCfoMasterAnalytics(params: {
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
  cfoExtensions: CfoSheetExtensionBundle;
  entityFilter: string;
  referenceDateISO: string;
  cutoffDateISO: string;
  selectedYear: number;
  /** Optional CFO-entered safety buffer in VND (null = chưa thiết lập) */
  cfoSafetyBufferAmount?: number | null;
  /** Optional A2 Idle Cash policy config (horizon, asset liquidity tier, dynamic buffer weeks, CFO floor) */
  idleCashPolicy?: Partial<IdleCashPolicyConfig>;
  /** Confirmed KNA rule: Quỹ chi chung already included in Accounting bank accounts (default true) */
  sharedFundIncludedInBookCash?: boolean;
  /** Project-based expected collection schedules updated by Project Leads */
  projectCollectionSchedules?: ProjectForecastScheduleInput[];
  /** Admin internal reconciliation overrides (non-destructive overlay, never alters Google Sheets) */
  reconciliationOverrides?: ReconciliationAllocationOverride[];
  /** Formal approved receivable reductions (separate from forecast recovery %) */
  approvedReductions?: ApprovedReceivableReduction[];
}): CfoMasterAnalyticsResult {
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
    cfoExtensions,
    projectCollectionSchedules,
    reconciliationOverrides,
    approvedReductions,
    entityFilter,
    referenceDateISO,
    cutoffDateISO,
    selectedYear,
    cfoSafetyBufferAmount = null,
    idleCashPolicy,
    sharedFundIncludedInBookCash = true,
  } = params;

  const resolvedIdleCashPolicy: IdleCashPolicyConfig = {
    horizonWeeks: idleCashPolicy?.horizonWeeks ?? DEFAULT_IDLE_CASH_POLICY.horizonWeeks,
    assetLiquidityTier:
      idleCashPolicy?.assetLiquidityTier ?? DEFAULT_IDLE_CASH_POLICY.assetLiquidityTier,
    dynamicBufferWeeks:
      idleCashPolicy?.dynamicBufferWeeks ?? DEFAULT_IDLE_CASH_POLICY.dynamicBufferWeeks,
    cfoSafetyBufferAmount:
      idleCashPolicy?.cfoSafetyBufferAmount !== undefined
        ? idleCashPolicy.cfoSafetyBufferAmount
        : cfoSafetyBufferAmount,
  };

  const inScope = (entityId: string) => entityFilter === 'ALL' || entityId === entityFilter;

  const activeContracts = contracts.filter((c) => isActiveRecord(c) && inScope(c.entityId));
  const activeExpenses = expenses.filter((e) => isActiveRecord(e) && inScope(e.entityId));
  const activeTransactions = transactions.filter(
    (t) => isActiveRecord(t) && inScope(t.entityId) && t.date <= cutoffDateISO,
  );
  const scopedBankAccounts = bankAccounts.filter((a) => inScope(a.entityId));
  const scopedCheckpoints = bankStatementCheckpoints.filter((cp) => inScope(cp.entityId));

  const scopedFundHandovers = cfoExtensions.fundHandovers.filter((f) => inScope(f.entityId));
  const scopedFundPlans = cfoExtensions.fundPlans.filter((f) => inScope(f.entityId));
  const scopedExpenseAllocs = cfoExtensions.expenseAllocations.filter((a) => inScope(a.entityId));
  const scopedFundRecons = cfoExtensions.fundReconciliations.filter((r) => inScope(r.entityId));
  const scopedExpenseBudgets = cfoExtensions.expenseBudgets.filter((b) => inScope(b.entityId));
  const scopedRestrictedCash = cfoExtensions.restrictedCashItems.filter((r) => inScope(r.entityId));
  const scopedReceiptAdjustments = cfoExtensions.receiptAdjustments.filter((r) =>
    inScope(r.entityId),
  );
  const scopedHandoverRecons = cfoExtensions.handoverReconciliations.filter((h) =>
    inScope(h.entityId),
  );
  const scopedForecastHistory = cfoExtensions.forecastHistory.filter((h) => inScope(h.entityId));
  const scopedPipelineSupplements = cfoExtensions.contractPipelineSupplements.filter((p) =>
    inScope(p.entityId),
  );

  // --------------------------------------------------------------------------
  // 1) LIQUIDITY, TRULY AVAILABLE CASH & BANK RECONCILIATION COVERAGE
  // --------------------------------------------------------------------------
  const cashBridge = computeCashBalanceBridge({
    openingBalanceAmount: workspace.openingBalanceAmount,
    openingBalanceDate: workspace.openingBalanceDate,
    entityFilter,
    bankAccounts,
    transactions,
    referenceDateISO: cutoffDateISO,
  });
  const bookCashTotal = cashBridge.reconciledForecastOpeningCash;
  const restrictedCashTotal = scopedRestrictedCash.reduce((s, r) => s + Math.max(0, r.amount), 0);

  // Shared Fund cash vs unreimbursed advances
  let sharedFundIn = 0;
  let sharedFundOut = 0;
  let sharedFundUnreimbursedAdvances = 0;
  for (const item of scopedFundHandovers) {
    if (item.fundMovementType === 'ung_ho') {
      if (!item.reimbursed) {
        sharedFundUnreimbursedAdvances += Math.max(0, item.amount);
      }
      // Ứng hộ chưa bù không trừ tiền mặt thực có của quỹ, mà là nghĩa vụ còn phải hoàn trả
      continue;
    }
    if (
      item.fundMovementType === 'cap_quy' ||
      item.fundMovementType === 'bo_sung' ||
      item.fundMovementType === 'hoan_chi'
    ) {
      sharedFundIn += Math.max(0, item.amount);
    } else if (
      item.fundMovementType === 'chi_quy' ||
      item.fundMovementType === 'bu_ung' ||
      item.fundMovementType === 'hoan_quy'
    ) {
      sharedFundOut += Math.max(0, item.amount);
    }
  }
  const sharedFundActualCash = Math.max(0, sharedFundIn - sharedFundOut);

  // Bank reconciliation coverage from latest active month in selectedYear
  const monthlyRecon = computeMonthlyReconciliation({
    transactions: activeTransactions,
    bankAccounts: scopedBankAccounts,
    bankStatementCheckpoints: scopedCheckpoints,
    year: selectedYear,
    entityFilter,
  });
  const latestMonthWithActivity =
    [...monthlyRecon].reverse().find((m) => m.accountsWithCheckpointCount > 0 || m.transactionCount > 0) ??
    monthlyRecon[monthlyRecon.length - 1];
  const bankAccountsTotal = scopedBankAccounts.length;
  const bankAccountsReconciled = latestMonthWithActivity
    ? latestMonthWithActivity.accountsReconciledCount
    : 0;
  const bankReconciliationCoveragePct: number | null =
    bankAccountsTotal > 0
      ? Math.round((bankAccountsReconciled / bankAccountsTotal) * 1000) / 10
      : null;

  // Verified 3-pillar cashflow (Operating / Investing / Financing, excluding internal transfers)
  const verifiedPillars = {
    operatingIn: 0,
    operatingOut: 0,
    operatingNet: 0,
    investingIn: 0,
    investingOut: 0,
    investingNet: 0,
    financingIn: 0,
    financingOut: 0,
    financingNet: 0,
  };
  for (const tx of activeTransactions) {
    if (!tx.confirmedByAccounting || tx.flowGroup === 'internal_transfer') continue;
    const pillar = classifyCashflowPillar(tx);
    if (pillar === 'operating') {
      if (tx.direction === 'inflow') verifiedPillars.operatingIn += tx.amount;
      else verifiedPillars.operatingOut += tx.amount;
    } else if (pillar === 'investing') {
      if (tx.direction === 'inflow') verifiedPillars.investingIn += tx.amount;
      else verifiedPillars.investingOut += tx.amount;
    } else {
      if (tx.direction === 'inflow') verifiedPillars.financingIn += tx.amount;
      else verifiedPillars.financingOut += tx.amount;
    }
  }
  verifiedPillars.operatingNet = verifiedPillars.operatingIn - verifiedPillars.operatingOut;
  verifiedPillars.investingNet = verifiedPillars.investingIn - verifiedPillars.investingOut;
  verifiedPillars.financingNet = verifiedPillars.financingIn - verifiedPillars.financingOut;

  // --------------------------------------------------------------------------
  // 2) SHARED FUND ANALYTICS & 13-WEEK FUND OUTFLOW
  // --------------------------------------------------------------------------
  const fundApprovedBudget = scopedFundPlans.reduce((s, p) => s + Math.max(0, p.approvedBudget), 0);
  const fundTotalSpent = scopedFundPlans.reduce((s, p) => s + Math.max(0, p.actualSpent), 0);
  const fundCommittedPlanned = scopedFundPlans.reduce(
    (s, p) => s + Math.max(0, p.committedPlanned),
    0,
  );
  const fundRemainingBudget = fundApprovedBudget - (fundTotalSpent + fundCommittedPlanned);
  const fundUtilizationPct =
    fundApprovedBudget > 0
      ? Math.round(((fundTotalSpent + fundCommittedPlanned) / fundApprovedBudget) * 1000) / 10
      : 0;
  // Nhu cầu cấp bổ sung sẽ được chốt sau khi lớp chuẩn hóa thanh khoản chống trừ trùng khoản ứng hộ
  const nearTermCommitted = scopedFundPlans
    .filter((p) => {
      if (!p.expectedSpendDate) return true;
      const diff = diffDaysISO(cutoffDateISO, p.expectedSpendDate);
      return diff !== null && diff >= 0 && diff <= 30;
    })
    .reduce((s, p) => s + Math.max(0, p.committedPlanned), 0);

  // Category breakdown for Shared Fund
  const fundCatMap = new Map<string, { budget: number; spent: number; committed: number }>();
  for (const p of scopedFundPlans) {
    const key = p.category || 'Khác';
    const cur = fundCatMap.get(key) ?? { budget: 0, spent: 0, committed: 0 };
    cur.budget += Math.max(0, p.approvedBudget);
    cur.spent += Math.max(0, p.actualSpent);
    cur.committed += Math.max(0, p.committedPlanned);
    fundCatMap.set(key, cur);
  }
  const fundCategoryBreakdown = Array.from(fundCatMap.entries())
    .map(([category, v]) => ({
      category,
      budget: v.budget,
      spent: v.spent,
      committed: v.committed,
      utilizationPct:
        v.budget > 0 ? Math.round(((v.spent + v.committed) / v.budget) * 1000) / 10 : 0,
    }))
    .sort((a, b) => b.spent + b.committed - (a.spent + a.committed));

  // Shared fund 13-week outflow buckets
  const fundWeeklyOutflow13w = Array.from({ length: 13 }, () => 0);
  for (const p of scopedFundPlans) {
    if (p.committedPlanned <= 0 || !p.expectedSpendDate) continue;
    const deltaDays = diffDaysISO(cutoffDateISO, p.expectedSpendDate);
    if (deltaDays !== null && deltaDays >= 0 && deltaDays < 91) {
      const wIdx = Math.min(12, Math.floor(deltaDays / 7));
      fundWeeklyOutflow13w[wIdx] += p.committedPlanned;
    }
  }

  // Control Alerts accumulator
  const alerts: CfoControlAlert[] = [];

  // Shared Fund Alerts: over budget, gross mismatch even when net matches, duplicate vouchers, needs verification
  let fundGrossMismatchCount = 0;
  let fundDuplicateVoucherCount = 0;
  let fundNeedsVerificationCount = 0;

  for (const plan of scopedFundPlans) {
    const totalUsed = plan.actualSpent + plan.committedPlanned;
    if (plan.approvedBudget > 0 && totalUsed > plan.approvedBudget) {
      const over = totalUsed - plan.approvedBudget;
      alerts.push({
        id: `alert-fund-over-${plan.id}`,
        sourceFile: 'shared_fund',
        sourceLabel: 'Quỹ chi chung',
        category: 'fund_over_budget',
        severity: 'high',
        entityId: plan.entityId,
        title: `Vượt ngân sách quỹ: ${plan.category}`,
        detail: `Tổng chi + cam kết vượt ${over.toLocaleString('vi-VN')} đ so với ngân sách duyệt (${plan.monthKey}).`,
        amount: over,
      });
    }
  }

  const voucherSeen = new Map<string, FundHandoverRecord[]>();
  for (const fh of scopedFundHandovers) {
    if (fh.voucherCode.trim()) {
      const key = `${fh.entityId}::${normalizeCodeValue(fh.voucherCode)}`;
      const list = voucherSeen.get(key) ?? [];
      list.push(fh);
      voucherSeen.set(key, list);
    }
    if (
      fh.accountingGrossInflow !== undefined &&
      fh.accountingGrossOutflow !== undefined &&
      (Math.abs(fh.grossInflow - fh.accountingGrossInflow) > 1 ||
        Math.abs(fh.grossOutflow - fh.accountingGrossOutflow) > 1)
    ) {
      fundGrossMismatchCount += 1;
      const netFund = fh.grossInflow - fh.grossOutflow;
      const netAcc = fh.accountingGrossInflow - fh.accountingGrossOutflow;
      const grossDiff =
        Math.abs(fh.grossInflow - fh.accountingGrossInflow) +
        Math.abs(fh.grossOutflow - fh.accountingGrossOutflow);
      alerts.push({
        id: `alert-fund-gross-${fh.id}`,
        sourceFile: 'shared_fund',
        sourceLabel: 'Quỹ chi chung',
        category: 'fund_gross_mismatch',
        severity: 'high',
        entityId: fh.entityId,
        title:
          Math.abs(netFund - netAcc) <= 1
            ? `Số dư ròng khớp nhưng lệch Gross thu/chi (${fh.voucherCode})`
            : `Sai lệch bàn giao quỹ (${fh.voucherCode})`,
        detail: `Quỹ ghi thu/chi (${fh.grossInflow.toLocaleString('vi-VN')} / ${fh.grossOutflow.toLocaleString('vi-VN')}) khác Kế toán (${fh.accountingGrossInflow.toLocaleString('vi-VN')} / ${fh.accountingGrossOutflow.toLocaleString('vi-VN')}).`,
        amount: grossDiff,
      });
    }
    if (fh.verificationStatus === 'needs_verification') {
      fundNeedsVerificationCount += 1;
      alerts.push({
        id: `alert-fund-verify-${fh.id}`,
        sourceFile: 'shared_fund',
        sourceLabel: 'Quỹ chi chung',
        category: 'fund_needs_verification',
        severity: 'medium',
        entityId: fh.entityId,
        title: `Giao dịch quỹ cần xác minh (${fh.voucherCode || fh.sourceKey})`,
        detail: fh.description,
        amount: fh.amount,
      });
    }
  }

  for (const [, list] of voucherSeen.entries()) {
    if (list.length > 1) {
      fundDuplicateVoucherCount += 1;
      const sample = list[0];
      alerts.push({
        id: `alert-fund-dup-${sample.entityId}-${normalizeCodeValue(sample.voucherCode)}`,
        sourceFile: 'shared_fund',
        sourceLabel: 'Quỹ chi chung',
        category: 'fund_duplicate_voucher',
        severity: 'high',
        entityId: sample.entityId,
        title: `Nghi trùng chứng từ quỹ: ${sample.voucherCode}`,
        detail: `Phát hiện ${list.length} dòng cùng mã chứng từ "${sample.voucherCode}" trong Bàn giao GD quỹ.`,
        amount: list.reduce((s, x) => s + x.amount, 0),
      });
    }
  }

  // --------------------------------------------------------------------------
  // 3) ACCOUNTING BUDGETS, 3-TIER OBLIGATIONS, AP AGING & PAYMENT ALLOCATIONS
  // --------------------------------------------------------------------------
  // Derive actual/projected from expenses when budget rows don't carry overrides
  const expenseByCat = new Map<string, { paid: number; projected: number }>();
  let incurredObligation = 0;
  let approvedNotIncurred = 0;
  let potentialSpend = 0;
  const apAgingInputs: Array<{ amount: number; overdueDays: number }> = [];

  for (const exp of activeExpenses) {
    if (exp.status === 'rejected') continue;
    const m = computeExpenseMetrics(exp, cutoffDateISO);
    const catKey = normalizeCodeValue(exp.category || 'Khác');
    const bucket = expenseByCat.get(catKey) ?? { paid: 0, projected: 0 };
    bucket.paid += Math.max(0, exp.actualPaidAmount);
    bucket.projected += Math.max(0, m.effectiveObligation);
    expenseByCat.set(catKey, bucket);

    if (m.remainingExpected > 0) {
      if ((exp.incurredAmount ?? 0) > 0 || exp.confirmedUnpaid) {
        incurredObligation += m.remainingExpected;
      } else if (exp.status === 'approved') {
        approvedNotIncurred += m.remainingExpected;
      } else {
        potentialSpend += m.remainingExpected;
      }

      const overdueDays = exp.dueDate ? (diffDaysISO(exp.dueDate, cutoffDateISO) ?? 0) : 0;
      apAgingInputs.push({
        amount: m.remainingExpected,
        overdueDays: Math.max(0, overdueDays),
      });
    }
  }

  const budgetRows: BudgetComparisonRow[] = scopedExpenseBudgets.map((b) => {
    const derived = expenseByCat.get(normalizeCodeValue(b.category));
    const actualSpent =
      b.actualSpentOverride !== undefined ? b.actualSpentOverride : derived?.paid ?? 0;
    const committedProjected =
      b.projectedTotalOverride !== undefined
        ? b.projectedTotalOverride
        : Math.max(actualSpent, derived?.projected ?? 0);
    const remainingBudget = b.budgetAmount - committedProjected;
    const utilizationPct =
      b.budgetAmount > 0 ? Math.round((committedProjected / b.budgetAmount) * 1000) / 10 : 0;
    const status: BudgetComparisonRow['status'] =
      committedProjected > b.budgetAmount
        ? 'exceeded'
        : utilizationPct >= 90
          ? 'warning'
          : 'within';
    return {
      category: b.category,
      entityId: b.entityId,
      department: b.department,
      budgetAmount: b.budgetAmount,
      actualSpent,
      committedProjected,
      remainingBudget,
      utilizationPct,
      status,
    };
  });

  const totalBudget = budgetRows.reduce((s, r) => s + r.budgetAmount, 0);
  const totalActualSpent = budgetRows.reduce((s, r) => s + r.actualSpent, 0);
  const totalProjectedSpend = budgetRows.reduce((s, r) => s + r.committedProjected, 0);
  const budgetVariance = totalBudget - totalProjectedSpend;
  const budgetUtilizationPct =
    totalBudget > 0 ? Math.round((totalProjectedSpend / totalBudget) * 1000) / 10 : 0;
  const overBudgetCount = budgetRows.filter((r) => r.status === 'exceeded').length;

  const apAgingBuckets = buildAgingBuckets(apAgingInputs);
  const apTotalOpen = apAgingBuckets.reduce((s, b) => s + b.amount, 0);
  const apOverdueAmount = apAgingBuckets
    .filter((b) => b.key !== 'current')
    .reduce((s, b) => s + b.amount, 0);
  const apOverdueRatePct =
    apTotalOpen > 0 ? Math.round((apOverdueAmount / apTotalOpen) * 1000) / 10 : 0;

  // Accounting payment allocation checks: over-statement & unapproved payments
  const allocByStatement = new Map<
    string,
    { entityId: string; statementCode: string; txAmount: number; totalAllocated: number; count: number }
  >();
  let unapprovedPaymentCount = 0;
  let unapprovedPaymentAmount = 0;

  for (const ea of scopedExpenseAllocs) {
    const key = `${ea.entityId}::${normalizeCodeValue(ea.statementCode)}`;
    const cur = allocByStatement.get(key) ?? {
      entityId: ea.entityId,
      statementCode: ea.statementCode,
      txAmount: ea.transactionAmount,
      totalAllocated: 0,
      count: 0,
    };
    cur.totalAllocated += Math.max(0, ea.allocatedAmount);
    cur.count += 1;
    allocByStatement.set(key, cur);

    if (!ea.approvedBeforePayment) {
      unapprovedPaymentCount += 1;
      unapprovedPaymentAmount += Math.max(0, ea.allocatedAmount);
      alerts.push({
        id: `alert-acc-unapproved-${ea.id}`,
        sourceFile: 'accounting',
        sourceLabel: 'Kế toán',
        category: 'unapproved_payment',
        severity: 'high',
        entityId: ea.entityId,
        title: `Thực hiện chi khi chưa duyệt (${ea.expenseCode})`,
        detail: `Chứng từ ${ea.statementCode} chi ${ea.allocatedAmount.toLocaleString('vi-VN')} đ chưa có phê duyệt trước thanh toán.`,
        amount: ea.allocatedAmount,
      });
    }
  }

  let overAllocatedStatementCount = 0;
  for (const [, st] of allocByStatement.entries()) {
    if (st.txAmount > 0 && st.totalAllocated > st.txAmount + 1) {
      overAllocatedStatementCount += 1;
      const excess = st.totalAllocated - st.txAmount;
      alerts.push({
        id: `alert-acc-overalloc-${st.entityId}-${normalizeCodeValue(st.statementCode)}`,
        sourceFile: 'accounting',
        sourceLabel: 'Kế toán',
        category: 'expense_over_statement',
        severity: 'high',
        entityId: st.entityId,
        title: `Phân bổ chi vượt số tiền sao kê (${st.statementCode})`,
        detail: `Tổng phân bổ ${st.totalAllocated.toLocaleString('vi-VN')} đ vượt giá trị giao dịch sao kê ${st.txAmount.toLocaleString('vi-VN')} đ.`,
        amount: excess,
      });
    }
  }

  // Internal transfer mismatch count from monthly reconciliation
  const internalTransferMismatchCount = monthlyRecon.reduce(
    (s, m) => s + m.transferExceptionCount,
    0,
  );
  if (internalTransferMismatchCount > 0) {
    const unmatchedNet = monthlyRecon.reduce((s, m) => s + Math.abs(m.unmatchedInternalNet), 0);
    alerts.push({
      id: 'alert-acc-internal-transfer',
      sourceFile: 'accounting',
      sourceLabel: 'Kế toán',
      category: 'internal_transfer_mismatch',
      severity: 'medium',
      entityId: entityFilter,
      title: `Chuyển nội bộ lệch vế / khác kỳ (${internalTransferMismatchCount} ngoại lệ)`,
      detail: `Phát hiện ngoại lệ đối chiếu chuyển nội bộ cần kiểm tra chứng từ đối ứng.`,
      amount: unmatchedNet,
    });
  }

  // Accounting <-> Shared Fund reconciliation checks
  let fundReconIssueCount = 0;
  let fundReconNetDelta = 0;
  let fundReconGrossDelta = 0;
  for (const fr of scopedFundRecons) {
    const accNet = fr.accountingGrossIn - fr.accountingGrossOut;
    const fundNet = fr.fundGrossIn - fr.fundGrossOut;
    // Đối ứng: kế toán chi ra (accOut) tương ứng quỹ thu vào (fundIn)
    const netDiff = Math.abs(accNet + fundNet);
    const grossDiff =
      Math.abs(fr.accountingGrossOut - fr.fundGrossIn) +
      Math.abs(fr.accountingGrossIn - fr.fundGrossOut);
    fundReconNetDelta += netDiff;
    fundReconGrossDelta += grossDiff;
    if (netDiff > 1 || grossDiff > 1) {
      fundReconIssueCount += 1;
      alerts.push({
        id: `alert-acc-fundrecon-${fr.id}`,
        sourceFile: 'accounting',
        sourceLabel: 'Kế toán',
        category: 'fund_recon_mismatch',
        severity: 'high',
        entityId: fr.entityId,
        title:
          netDiff <= 1
            ? `Đối chiếu quỹ: Ròng khớp nhưng Gross lệch (${fr.voucherCode})`
            : `Lệch đối chiếu quỹ Kế toán ↔ Quỹ chung (${fr.voucherCode})`,
        detail:
          fr.note ||
          `Chênh lệch gross ${grossDiff.toLocaleString('vi-VN')} đ trên chứng từ ${fr.voucherCode}.`,
        amount: Math.max(netDiff, grossDiff),
      });
    }
  }

  // --------------------------------------------------------------------------
  // 4) CONTRACTS, AR AGING (ORIGINAL DUE DATE), TOP 5 CUSTOMERS & ADJUSTMENTS
  // --------------------------------------------------------------------------
  const resolvedAllocAnalysis =
    params.allocationAnalysis ??
    analyzeReceiptAllocations({
      contracts,
      transactions,
      allocations: receiptAllocations,
      entityFilter,
      asOfDateISO: cutoffDateISO,
    });

  let signedContractValue = 0;
  let remainingReceivable = 0;
  let grossCollectedFromContracts = 0;
  let overpaymentTotal = 0;
  let shiftedButKeptOverdueCount = 0;
  const arAgingInputs: Array<{ amount: number; overdueDays: number }> = [];

  const customerMap = new Map<
    string,
    { entityIds: Set<string>; signedValue: number; collected: number; remainingAr: number; overdueAr: number }
  >();
  const serviceGroupMap = new Map<
    string,
    { signedValue: number; remainingAr: number; overdueAr: number; count: number }
  >();

  for (const contract of activeContracts) {
    const summary = computeContractSummary(
      contract,
      transactions,
      cutoffDateISO,
      receiptAllocations,
      resolvedAllocAnalysis,
      { reconciliationOverrides, approvedReductions },
    );
    signedContractValue += contract.totalValue;
    remainingReceivable += summary.totalRemaining;
    grossCollectedFromContracts += summary.totalDirectReceived;
    overpaymentTotal += summary.contractOverpayment;

    let contractOverdueAr = 0;
    for (const instState of summary.installmentStates) {
      if (instState.remaining <= 0) continue;
      // Giữ nguyên công nợ quá hạn theo HẠN GỐC (instState.dueDate), không che giấu khi có pendingDueDate (khách dời lịch)
      const overdueDays = instState.dueDate
        ? Math.max(0, diffDaysISO(cutoffDateISO, instState.dueDate) ?? 0)
        : 0;
      if (overdueDays > 0) {
        contractOverdueAr += instState.remaining;
        if (instState.pendingDueDate && instState.pendingDueDate > cutoffDateISO) {
          shiftedButKeptOverdueCount += 1;
        }
      }
      arAgingInputs.push({ amount: instState.remaining, overdueDays });
    }

    const custName = contract.counterparty.trim() || 'Khách hàng khác';
    const cEntry = customerMap.get(custName) ?? {
      entityIds: new Set<string>(),
      signedValue: 0,
      collected: 0,
      remainingAr: 0,
      overdueAr: 0,
    };
    cEntry.entityIds.add(contract.entityId);
    cEntry.signedValue += contract.totalValue;
    cEntry.collected += summary.totalDirectReceived;
    cEntry.remainingAr += summary.totalRemaining;
    cEntry.overdueAr += contractOverdueAr;
    customerMap.set(custName, cEntry);

    const svcGroup =
      contract.department?.trim() ||
      (contract.contractType === 'recurring' ? 'Tư vấn thường xuyên' : 'Hợp đồng dự án');
    const sEntry = serviceGroupMap.get(svcGroup) ?? {
      signedValue: 0,
      remainingAr: 0,
      overdueAr: 0,
      count: 0,
    };
    sEntry.signedValue += contract.totalValue;
    sEntry.remainingAr += summary.totalRemaining;
    sEntry.overdueAr += contractOverdueAr;
    sEntry.count += 1;
    serviceGroupMap.set(svcGroup, sEntry);
  }

  // Receipt adjustments (Refunds, deductions, risky receipts)
  let totalRefunds = 0;
  let totalFeeDeductions = 0;
  let riskyReceiptAmount = 0;
  let unreconciledRefundCount = 0;

  for (const adj of scopedReceiptAdjustments) {
    if (adj.adjustmentType === 'refund') {
      totalRefunds += Math.max(0, adj.amount);
      if (!adj.reconciledWithAccounting) {
        unreconciledRefundCount += 1;
        alerts.push({
          id: `alert-hd-refund-${adj.id}`,
          sourceFile: 'contracts',
          sourceLabel: 'Hợp đồng',
          category: 'refund_unreconciled',
          severity: 'medium',
          entityId: adj.entityId,
          title: `Hoàn tiền chưa đối chiếu Kế toán (${adj.contractCode})`,
          detail: `${adj.reason} — khoản hoàn ${adj.amount.toLocaleString('vi-VN')} đ gắn chứng từ ${adj.originalReceiptCode}.`,
          amount: adj.amount,
        });
      }
    } else if (adj.adjustmentType === 'fee_deduction') {
      totalFeeDeductions += Math.max(0, adj.amount);
    } else if (adj.adjustmentType === 'risky_receipt') {
      riskyReceiptAmount += Math.max(0, adj.amount);
      alerts.push({
        id: `alert-hd-risk-${adj.id}`,
        sourceFile: 'contracts',
        sourceLabel: 'Hợp đồng',
        category: 'overpayment_or_risk',
        severity: 'medium',
        entityId: adj.entityId,
        title: `Khoản thu có rủi ro (${adj.contractCode})`,
        detail: adj.reason,
        amount: adj.amount,
      });
    }
  }

  const netCollectedAfterRefunds = Math.max(
    0,
    grossCollectedFromContracts - totalRefunds - totalFeeDeductions,
  );
  const cashConversionRatePct =
    signedContractValue > 0
      ? Math.round((netCollectedAfterRefunds / signedContractValue) * 1000) / 10
      : 0;

  // Unsigned / ineligible contracts kept separate from reliable forecast
  const unsignedOrIneligible = scopedPipelineSupplements.filter(
    (p) => p.eligibilityStatus === 'unsigned' || p.eligibilityStatus === 'ineligible',
  );
  const unsignedOrIneligibleValue = unsignedOrIneligible.reduce(
    (s, p) => s + Math.max(0, p.estimatedValue),
    0,
  );
  if (unsignedOrIneligible.length > 0) {
    alerts.push({
      id: 'alert-hd-unsigned-excluded',
      sourceFile: 'contracts',
      sourceLabel: 'Hợp đồng',
      category: 'contract_ineligible',
      severity: 'info',
      entityId: entityFilter,
      title: `Đã tách riêng ${unsignedOrIneligible.length} HĐ chưa ký / chưa đủ điều kiện`,
      detail: `Tổng giá trị ${unsignedOrIneligibleValue.toLocaleString('vi-VN')} đ không đưa vào dự báo dòng tiền đáng tin cậy.`,
      amount: unsignedOrIneligibleValue,
    });
  }

  // Handover reconciliation (Accounting -> Contracts)
  let handoverIssueCount = 0;
  let handoverTotalDelta = 0;
  for (const hr of scopedHandoverRecons) {
    const countDiff = Math.abs(hr.accountingTxCount - hr.contractTxCount);
    const amtDiff = Math.abs(hr.accountingTotalAmount - hr.contractTotalAmount);
    handoverTotalDelta += amtDiff;
    if (countDiff > 0 || amtDiff > 1) {
      handoverIssueCount += 1;
      alerts.push({
        id: `alert-hd-handover-${hr.id}`,
        sourceFile: 'contracts',
        sourceLabel: 'Hợp đồng',
        category: 'handover_mismatch',
        severity: 'high',
        entityId: hr.entityId,
        title: `Lệch bàn giao thu Kế toán → Hợp đồng (${hr.periodKey})`,
        detail: `Kế toán bàn giao ${hr.accountingTxCount} GD (${hr.accountingTotalAmount.toLocaleString('vi-VN')} đ), Hợp đồng ghi nhận ${hr.contractTxCount} GD (${hr.contractTotalAmount.toLocaleString('vi-VN')} đ).`,
        amount: amtDiff,
      });
    }
  }

  const arAgingBuckets = buildAgingBuckets(arAgingInputs);
  const arTotalConfirmed = arAgingBuckets.reduce((s, b) => s + b.amount, 0);
  const arOverdueAmount = arAgingBuckets
    .filter((b) => b.key !== 'current')
    .reduce((s, b) => s + b.amount, 0);
  const arOverdueRatePct =
    arTotalConfirmed > 0 ? Math.round((arOverdueAmount / arTotalConfirmed) * 1000) / 10 : 0;

  const arByServiceGroup: ServiceGroupArRow[] = Array.from(serviceGroupMap.entries())
    .map(([serviceGroup, v]) => ({
      serviceGroup,
      signedValue: v.signedValue,
      remainingAr: v.remainingAr,
      overdueAr: v.overdueAr,
      contractCount: v.count,
    }))
    .sort((a, b) => b.remainingAr - a.remainingAr);

  const top5Customers: TopCustomerExposureRow[] = Array.from(customerMap.entries())
    .map(([counterparty, v]) => ({
      counterparty,
      entityIds: Array.from(v.entityIds),
      signedValue: v.signedValue,
      netCollected: v.collected,
      remainingAr: v.remainingAr,
      overdueAr: v.overdueAr,
      shareOfSignedPct:
        signedContractValue > 0
          ? Math.round((v.signedValue / signedContractValue) * 1000) / 10
          : 0,
      shareOfArPct:
        remainingReceivable > 0
          ? Math.round((v.remainingAr / remainingReceivable) * 1000) / 10
          : 0,
    }))
    .sort((a, b) => b.signedValue - a.signedValue)
    .slice(0, 5);

  const top5SignedSharePct =
    Math.round(top5Customers.reduce((s, c) => s + c.shareOfSignedPct, 0) * 10) / 10;
  const top5ArSharePct =
    Math.round(top5Customers.reduce((s, c) => s + c.shareOfArPct, 0) * 10) / 10;

  const unallocatedCash = resolvedAllocAnalysis.unallocatedOperatingTransactions
    .filter((t) => inScope(t.transaction.entityId))
    .reduce((s, t) => s + t.unallocatedAmount, 0);

  // --------------------------------------------------------------------------
  // 5) FORECAST VS ACTUAL (Lịch sử dự báo)
  // --------------------------------------------------------------------------
  const fvaPeriods = scopedForecastHistory.map((h) => {
    const inflowVariance = h.actualInflow - h.lockedForecastInflow;
    const outflowVariance = h.actualOutflow - h.lockedForecastOutflow;
    const inflowAccuracyPct =
      h.lockedForecastInflow > 0
        ? Math.max(
            0,
            Math.round((1 - Math.abs(inflowVariance) / h.lockedForecastInflow) * 1000) / 10,
          )
        : 0;
    const outflowAccuracyPct =
      h.lockedForecastOutflow > 0
        ? Math.max(
            0,
            Math.round((1 - Math.abs(outflowVariance) / h.lockedForecastOutflow) * 1000) / 10,
          )
        : 0;
    const onTimeReceiptPct =
      h.totalActualReceiptAmount > 0
        ? Math.round((h.onTimeOrEarlyReceiptAmount / h.totalActualReceiptAmount) * 1000) / 10
        : 0;
    return {
      ...h,
      inflowVariance,
      inflowAccuracyPct,
      outflowVariance,
      outflowAccuracyPct,
      onTimeReceiptPct,
    };
  });

  const avgInflowAccuracyPct =
    fvaPeriods.length > 0
      ? Math.round(
          (fvaPeriods.reduce((s, p) => s + p.inflowAccuracyPct, 0) / fvaPeriods.length) * 10,
        ) / 10
      : 0;
  const avgOutflowAccuracyPct =
    fvaPeriods.length > 0
      ? Math.round(
          (fvaPeriods.reduce((s, p) => s + p.outflowAccuracyPct, 0) / fvaPeriods.length) * 10,
        ) / 10
      : 0;
  const totalFvaOnTime = fvaPeriods.reduce((s, p) => s + p.onTimeOrEarlyReceiptAmount, 0);
  const totalFvaActual = fvaPeriods.reduce((s, p) => s + p.totalActualReceiptAmount, 0);
  const avgOnTimeReceiptPct =
    totalFvaActual > 0 ? Math.round((totalFvaOnTime / totalFvaActual) * 1000) / 10 : 0;

  // --------------------------------------------------------------------------
  // 6) 3-SCENARIO 13-WEEK COMPARISON & IDLE CASH WINDOW
  // --------------------------------------------------------------------------
  const baseForecastInput = {
    openingBalanceAmount: workspace.openingBalanceAmount,
    openingBalanceDate: workspace.openingBalanceDate,
    startDateISO: cutoffDateISO,
    entityFilter,
    contracts,
    expenses,
    transactions,
    receiptAllocations,
    allocationAnalysis: resolvedAllocAnalysis,
    bankAccounts,
    referenceDateISO,
    cutoffDateISO,
    overdueAssessments,
    investments,
    investmentCashflows,
    projectCollectionSchedules,
    reconciliationOverrides,
    approvedReductions,
  };

  const fcConservative = compute13WeekForecast({
    ...baseForecastInput,
    scenario: { preset: 'conservative' },
  });
  const fcBase = compute13WeekForecast({
    ...baseForecastInput,
    scenario: { preset: 'base' },
  });
  const fcOptimistic = compute13WeekForecast({
    ...baseForecastInput,
    scenario: { preset: 'optimistic' },
  });

  const weeklyDirectOutflow13w = fcBase.buckets.map((b) => b.forecastOutflow);
  const first4WeeksOutflow = fcBase.buckets
    .slice(0, 4)
    .reduce((s, b, idx) => s + b.forecastOutflow + (fundWeeklyOutflow13w[idx] ?? 0), 0);
  const hasOutflowForecastSource =
    activeExpenses.length > 0 || scopedFundPlans.length > 0 || first4WeeksOutflow > 0;
  const suggestedSafetyBuffer4Weeks: number | null =
    hasOutflowForecastSource && first4WeeksOutflow > 0
      ? first4WeeksOutflow >= 1_000_000
        ? Math.round(first4WeeksOutflow / 1_000_000) * 1_000_000
        : Math.round(first4WeeksOutflow)
      : null;

  const fundHandoversTabDetected = cfoExtensions.syncMeta.detectedTabs.some(
    (t) => t.tabKey === 'fund_handovers' && t.detected,
  );

  // PHẦN A2 (P0): Unified Idle Cash & Potential Investable Cash Engine
  // Computed AFTER all control alerts are collected so high-severity discrepancies properly gate investable cash
  const idleCashAssessment = computeIdleCashAssessment({
    workspace,
    contracts,
    expenses,
    bankAccounts,
    bankStatementCheckpoints,
    transactions,
    receiptAllocations,
    allocationAnalysis: resolvedAllocAnalysis,
    investments,
    investmentCashflows,
    overdueAssessments,
    restrictedCashItems: cfoExtensions.restrictedCashItems,
    fundHandovers: cfoExtensions.fundHandovers,
    fundPlans: cfoExtensions.fundPlans,
    forecastHistory: cfoExtensions.forecastHistory,
    controlAlerts: alerts,
    extensionSyncMode: cfoExtensions.syncMeta.mode,
    fundHandoversTabDetected,
    entityFilter,
    referenceDateISO,
    cutoffDateISO,
    selectedYear,
    sharedFundIncludedInBookCash,
    policy: resolvedIdleCashPolicy,
    projectCollectionSchedules,
    reconciliationOverrides,
    approvedReductions,
  });

  // Unified Liquidity Metrics Engine (Single Source of Truth for 8 Metrics + 6-Step Waterfall, synchronized with A2)
  const standardizedLiquidity = computeUnifiedLiquidityMetrics({
    cashBridge,
    scopedBankAccounts,
    activeTransactions,
    openingBalanceAmount: workspace.openingBalanceAmount,
    latestMonthlyRecon: latestMonthWithActivity,
    scopedRestrictedCash,
    scopedFundHandovers,
    scopedFundPlans,
    scopedExpenses: activeExpenses,
    cutoffDateISO,
    extensionSyncMode: cfoExtensions.syncMeta.mode,
    fundHandoversTabDetected,
    fundNeedsVerificationCount,
    sharedFundIncludedInBookCash,
    cfoSafetyBufferAmount: resolvedIdleCashPolicy.cfoSafetyBufferAmount,
    suggestedSafetyBuffer4Weeks,
    idleCashAssessment,
  });

  // Nhu cầu cấp bổ sung quỹ dùng nghĩa vụ hoàn ứng chưa trùng để tránh cộng hai lần với kế hoạch quỹ
  const sharedFundReplenishmentNeed = Math.max(
    0,
    nearTermCommitted +
      standardizedLiquidity.unreimbursedAdvancesControl.incrementalObligation -
      sharedFundActualCash,
  );

  const threeScenarioWeeks: ThreeScenarioWeekPoint[] = fcBase.buckets.map((b, idx) => {
    const consClose = fcConservative.buckets[idx]?.closingBalance ?? b.closingBalance;
    const optClose = fcOptimistic.buckets[idx]?.closingBalance ?? b.closingBalance;
    const a2Point = idleCashAssessment.weeklySeries[idx];
    const adjustedAvail = a2Point ? a2Point.forecastAvailableCash : consClose;
    const weeklyBuf = a2Point ? a2Point.weeklySafetyBuffer : 0;
    const headroom = a2Point ? a2Point.netHeadroom : 0;
    return {
      weekIndex: b.weekIndex,
      label: b.label,
      startDate: b.startDate,
      endDate: b.endDate,
      conservativeClosing: consClose,
      baseClosing: b.closingBalance,
      optimisticClosing: optClose,
      directAccountingOutflow: b.forecastOutflow,
      sharedFundPlannedOutflow: fundWeeklyOutflow13w[idx] ?? 0,
      adjustedAvailableCashConservative: adjustedAvail,
      weeklySafetyBuffer: weeklyBuf,
      idleCashSurplusConservative:
        idleCashAssessment.isEligible ? Math.max(0, headroom) : 0,
    };
  });

  // Derive IdleCashWindowInsight directly from A2 UnifiedIdleCashAssessment (zero duplicated logic)
  const mappedWindowStatus: IdleCashWindowInsight['status'] =
    idleCashAssessment.status === 'eligible_available'
      ? 'available'
      : idleCashAssessment.status === 'eligible_zero_surplus'
        ? 'insufficient_surplus'
        : idleCashAssessment.status === 'blocked_missing_policy_buffer'
          ? 'missing_buffer'
          : 'blocked_unverified';

  const idleCashWindow: IdleCashWindowInsight = {
    status: mappedWindowStatus,
    hasIdleWindow: idleCashAssessment.status === 'eligible_available',
    safetyBufferAmount: idleCashAssessment.maxSafetyBufferInHorizon,
    cfoSafetyBufferAmount: resolvedIdleCashPolicy.cfoSafetyBufferAmount,
    earliestStartDate:
      idleCashAssessment.status === 'eligible_available'
        ? cutoffDateISO
        : idleCashAssessment.status === 'eligible_zero_surplus'
          ? addDaysISO(cutoffDateISO, idleCashAssessment.effectiveHorizonWeeks * 7)
          : '',
    earliestWeekLabel:
      idleCashAssessment.status === 'eligible_available'
        ? `Tuần 1 → Tuần ${idleCashAssessment.effectiveHorizonWeeks} (nút thắt ${idleCashAssessment.bottleneckWeekLabel})`
        : idleCashAssessment.status === 'eligible_zero_surplus'
          ? `Sau kỳ hạn ${idleCashAssessment.effectiveHorizonWeeks} tuần`
          : idleCashAssessment.status === 'blocked_missing_policy_buffer'
            ? 'Chưa thiết lập đệm'
            : 'Chưa đủ điều kiện',
    sustainableWeeksCount:
      idleCashAssessment.status === 'eligible_available'
        ? idleCashAssessment.effectiveHorizonWeeks
        : 0,
    deployableAmount: idleCashAssessment.potentialInvestableCash,
    recommendation: idleCashAssessment.recommendation,
    disclaimer: IDLE_CASH_DECISION_DISCLAIMER,
  };

  // --------------------------------------------------------------------------
  // 7) 3-WAY RECONCILIATION MATRIX
  // --------------------------------------------------------------------------
  const threeWayCards: ThreeWayReconciliationCard[] = [
    {
      id: 'recon-fund-accounting',
      pairLabel: 'Quỹ chi chung ↔ Kế toán',
      status:
        scopedFundRecons.length === 0 && scopedFundHandovers.length === 0
          ? 'no_data'
          : fundReconIssueCount > 0 || fundGrossMismatchCount > 0
            ? 'mismatch'
            : fundNeedsVerificationCount > 0
              ? 'warning'
              : 'matched',
      statusLabel:
        scopedFundRecons.length === 0 && scopedFundHandovers.length === 0
          ? 'Chưa gắn tab mở rộng'
          : fundReconIssueCount > 0 || fundGrossMismatchCount > 0
            ? 'Có lệch Gross / Bàn giao'
            : fundNeedsVerificationCount > 0
              ? 'Cần xác minh GD'
              : 'Đã khớp Gross & Ròng',
      netDelta: fundReconNetDelta,
      grossDelta: fundReconGrossDelta,
      issueCount: fundReconIssueCount + fundGrossMismatchCount + fundDuplicateVoucherCount,
      summary:
        fundReconIssueCount + fundGrossMismatchCount > 0
          ? `${fundReconIssueCount + fundGrossMismatchCount} khoản lệch (kiểm tra riêng gross thu/chi & chứng từ trùng).`
          : 'Các khoản cấp quỹ, bổ sung, hoàn quỹ và bù ứng hộ đang khớp.',
    },
    {
      id: 'recon-accounting-contracts',
      pairLabel: 'Kế toán ↔ Hợp đồng',
      status:
        scopedHandoverRecons.length === 0
          ? 'no_data'
          : handoverIssueCount > 0
            ? 'mismatch'
            : unreconciledRefundCount > 0
              ? 'warning'
              : 'matched',
      statusLabel:
        scopedHandoverRecons.length === 0
          ? 'Chưa gắn tab mở rộng'
          : handoverIssueCount > 0
            ? 'Lệch SL / Tổng tiền bàn giao'
            : unreconciledRefundCount > 0
              ? 'Hoàn tiền chờ đối khớp'
              : 'Đã khớp bàn giao thu',
      netDelta: handoverTotalDelta,
      grossDelta: handoverTotalDelta,
      issueCount: handoverIssueCount + unreconciledRefundCount,
      summary:
        handoverIssueCount > 0
          ? `${handoverIssueCount} kỳ lệch số lượng hoặc tổng tiền bàn giao thu.`
          : 'Số lượng giao dịch & tổng tiền bàn giao giữa Kế toán và Hợp đồng đang khớp.',
    },
    {
      id: 'recon-bank-statements',
      pairLabel: 'Sao kê ngân hàng ↔ Sổ Kế toán',
      status:
        bankAccountsTotal === 0
          ? 'no_data'
          : latestMonthWithActivity?.reconciliationStatus === 'reconciled'
            ? 'matched'
            : latestMonthWithActivity?.reconciliationStatus === 'discrepancy'
              ? 'mismatch'
              : 'warning',
      statusLabel:
        bankAccountsTotal === 0
          ? 'Chưa có TK'
          : `${bankAccountsReconciled}/${bankAccountsTotal} TK khớp sao kê (${bankReconciliationCoveragePct ?? 0}%)`,
      netDelta: latestMonthWithActivity?.totalAbsoluteBankVariance ?? 0,
      grossDelta: latestMonthWithActivity?.unconfirmedGrossVolume ?? 0,
      issueCount:
        (bankAccountsTotal - bankAccountsReconciled) + internalTransferMismatchCount,
      summary:
        latestMonthWithActivity?.bankReconciliationReason ||
        'Đối chiếu số dư cuối kỳ từng tài khoản với mốc sao kê ngân hàng.',
    },
    {
      id: 'recon-expense-alloc',
      pairLabel: 'Phân bổ chi ↔ Sao kê chi',
      status:
        scopedExpenseAllocs.length === 0
          ? 'no_data'
          : overAllocatedStatementCount > 0 || unapprovedPaymentCount > 0
            ? 'mismatch'
            : 'matched',
      statusLabel:
        scopedExpenseAllocs.length === 0
          ? 'Chưa gắn tab mở rộng'
          : overAllocatedStatementCount > 0 || unapprovedPaymentCount > 0
            ? 'Cảnh báo vượt sao kê / chưa duyệt'
            : 'Phân bổ chi hợp lệ',
      netDelta: unapprovedPaymentAmount,
      grossDelta: unapprovedPaymentAmount,
      issueCount: overAllocatedStatementCount + unapprovedPaymentCount,
      summary:
        overAllocatedStatementCount > 0 || unapprovedPaymentCount > 0
          ? `${overAllocatedStatementCount} sao kê phân bổ vượt, ${unapprovedPaymentCount} khoản chi chưa duyệt.`
          : 'Tất cả khoản thanh toán 1-nhiều nghĩa vụ đều trong hạn mức sao kê và đã duyệt.',
    },
  ];

  // Sort alerts by severity (high -> medium -> info) then amount desc
  const sevRank: Record<CfoControlAlert['severity'], number> = { high: 0, medium: 1, info: 2 };
  alerts.sort((a, b) => sevRank[a.severity] - sevRank[b.severity] || b.amount - a.amount);

  const detectedTabsCount = cfoExtensions.syncMeta.detectedTabs.filter((t) => t.detected).length;

  return {
    liquidity: {
      bookCashTotal,
      restrictedCashTotal,
      sharedFundActualCash,
      sharedFundUnreimbursedAdvances,
      sharedFundReplenishmentNeed,
      estimatedAvailableCash: standardizedLiquidity.estimatedAvailableCash,
      verifiedAvailableCash: standardizedLiquidity.verifiedAvailableCash,
      potentialInvestableCash: standardizedLiquidity.potentialInvestableCash,
      reconciledBankBalance: standardizedLiquidity.reconciledCashBalance,
      bankAccountsTotal,
      bankAccountsReconciled,
      bankReconciliationCoveragePct,
      standardized: standardizedLiquidity,
      verifiedCashflowPillars: verifiedPillars,
    },
    sharedFund: {
      actualCash: sharedFundActualCash,
      unreimbursedAdvances: sharedFundUnreimbursedAdvances,
      approvedBudget: fundApprovedBudget,
      totalSpent: fundTotalSpent,
      committedPlanned: fundCommittedPlanned,
      remainingBudget: fundRemainingBudget,
      utilizationPct: fundUtilizationPct,
      replenishmentNeed: sharedFundReplenishmentNeed,
      grossMismatchCount: fundGrossMismatchCount,
      duplicateVoucherCount: fundDuplicateVoucherCount,
      needsVerificationCount: fundNeedsVerificationCount,
      categoryBreakdown: fundCategoryBreakdown,
      weeklyOutflow13w: fundWeeklyOutflow13w,
    },
    accounting: {
      totalBudget,
      totalActualSpent,
      totalProjectedSpend,
      budgetVariance,
      budgetUtilizationPct,
      overBudgetCount,
      budgetRows,
      obligations: {
        incurredAmount: incurredObligation,
        approvedNotIncurredAmount: approvedNotIncurred,
        potentialSpendAmount: potentialSpend,
        totalCommittedAndPotential: incurredObligation + approvedNotIncurred + potentialSpend,
      },
      apAging: {
        totalOpen: apTotalOpen,
        overdueAmount: apOverdueAmount,
        overdueRatePct: apOverdueRatePct,
        buckets: apAgingBuckets,
      },
      overAllocatedStatementCount,
      unapprovedPaymentCount,
      unapprovedPaymentAmount,
      internalTransferMismatchCount,
      weeklyDirectOutflow13w,
    },
    contracts: {
      signedContractValue,
      remainingReceivable,
      unsignedOrIneligibleCount: unsignedOrIneligible.length,
      unsignedOrIneligibleValue,
      netCollectedAfterRefunds,
      cashConversionRatePct,
      arAging: {
        totalConfirmedAr: arTotalConfirmed,
        overdueAmount: arOverdueAmount,
        overdueRatePct: arOverdueRatePct,
        shiftedButKeptOverdueCount,
        buckets: arAgingBuckets,
      },
      arByServiceGroup,
      top5Customers,
      top5SignedSharePct,
      top5ArSharePct,
      adjustments: {
        totalRefunds,
        totalFeeDeductions,
        riskyReceiptAmount,
        unallocatedCash,
        overpaymentTotal,
        unreconciledRefundCount,
      },
      onTimeOrEarlyVsLockedPct: avgOnTimeReceiptPct,
    },
    reconciliation: {
      cards: threeWayCards,
      alerts,
      highSeverityCount: alerts.filter((a) => a.severity === 'high').length,
      mediumSeverityCount: alerts.filter((a) => a.severity === 'medium').length,
    },
    forecastComparison: {
      weeks: threeScenarioWeeks,
      lowestConservative: findLowest13WeekBalance(fcConservative.buckets) ?? {
        weekIndex: 0,
        weekLabel: 'Tuần 1',
        startDate: cutoffDateISO,
        endDate: cutoffDateISO,
        amount: bookCashTotal,
      },
      lowestBase: findLowest13WeekBalance(fcBase.buckets) ?? {
        weekIndex: 0,
        weekLabel: 'Tuần 1',
        startDate: cutoffDateISO,
        endDate: cutoffDateISO,
        amount: bookCashTotal,
      },
      lowestOptimistic: findLowest13WeekBalance(fcOptimistic.buckets) ?? {
        weekIndex: 0,
        weekLabel: 'Tuần 1',
        startDate: cutoffDateISO,
        endDate: cutoffDateISO,
        amount: bookCashTotal,
      },
      idleCashWindow,
      idleCashAssessment,
    },
    forecastVsActual: {
      periods: fvaPeriods,
      avgInflowAccuracyPct,
      avgOutflowAccuracyPct,
      avgOnTimeReceiptPct,
    },
    tabStatusSummary: {
      totalExpectedTabs: CFO_EXTENSION_TAB_CATALOG.length,
      detectedTabsCount,
      mode: cfoExtensions.syncMeta.mode,
      detectedTabs: cfoExtensions.syncMeta.detectedTabs,
    },
  };
}
