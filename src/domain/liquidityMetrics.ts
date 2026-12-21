import type {
  CfoExtensionSyncMeta,
  FundHandoverRecord,
  FundPlanRecord,
  RestrictedCashRecord,
} from './cfoExtensions.ts';
import {
  computeExpenseMetrics,
  formatVND,
  isActiveRecord,
} from './engine.ts';
import {
  IDLE_CASH_DECISION_DISCLAIMER,
  IDLE_CASH_INELIGIBLE_MESSAGE,
  type UnifiedIdleCashAssessment,
} from './idleCashEngine.ts';
import type {
  BankAccountRecord,
  CashBalanceBridge,
  ExpenseRecord,
  MonthlyReconciliationRow,
  TransactionRecord,
} from './types.ts';

// ============================================================================
// SHARED FINANCIAL LIQUIDITY METRICS LAYER (PHẦN A1 — P0)
// Single source of truth for all 8 Liquidity Metrics & 6-Step Waterfall Chart
// ============================================================================

export type LiquidityVerificationTier =
  | 'verified'
  | 'partial'
  | 'unverified'
  | 'insufficient_data';

export type LiquidityMetricStatus =
  | 'verified'
  | 'partial'
  | 'estimated'
  | 'unverified'
  | 'insufficient_data';

export type LiquidityMetricKey =
  | 'book_cash'
  | 'reconciled_cash'
  | 'restricted_cash'
  | 'shared_fund_actual_cash'
  | 'unreimbursed_advances'
  | 'estimated_available_cash'
  | 'verified_available_cash'
  | 'potential_investable_cash';

export interface LiquidityMetricCard {
  key: LiquidityMetricKey;
  order: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;
  label: string;
  englishLabel: string;
  /** null MUST render "Chưa đủ dữ liệu" (or nullDisplayText) — NEVER default to 0 ₫ */
  value: number | null;
  nullDisplayText: string;
  status: LiquidityMetricStatus;
  statusLabel: string;
  detail: string;
  classification:
    | 'balance'
    | 'restriction'
    | 'fund_control'
    | 'obligation'
    | 'available'
    | 'investable';
  tierGroup: 'verification' | 'adjustments' | 'decision';
}

export interface LiquidityWaterfallStep {
  id:
    | 'book_cash'
    | 'fund_adjustment'
    | 'restricted_cash'
    | 'available_before_obligations'
    | 'obligations_and_reserves'
    | 'usable_liquidity';
  stepOrder: 1 | 2 | 3 | 4 | 5 | 6;
  label: string;
  shortLabel: string;
  kind: 'start_total' | 'delta' | 'subtotal' | 'end_total';
  /** Signed amount (negative for deductions), or null when insufficient data / blocked */
  value: number | null;
  /** Stacked bar transparent base offset (>= 0) */
  chartBase: number;
  /** Stacked bar visible height (>= 0) */
  chartDelta: number;
  /** Running total after this step */
  runningTotal: number | null;
  status: LiquidityMetricStatus;
  statusLabel: string;
  note: string;
  isLockedByVerification?: boolean;
  referenceEstimateValue?: number | null;
}

export interface SharedFundAccountingAudit {
  /** Confirmed KNA rule: Quỹ chi chung đã nằm trong danh sách tài khoản File Kế toán */
  includedInBookCash: boolean;
  /** Adjustment added to Book Cash on Waterfall (0 when already included) */
  bookAdjustmentAmount: number;
  matchedFundAccountCode: string | null;
  matchedFundAccountLedgerBalance: number | null;
  fundActualCash: number | null;
  auditVariance: number | null;
  note: string;
}

export interface UnreimbursedAdvancesControl {
  totalAmount: number | null;
  /** Amount already reflected inside unpaid expenses or committed fund plans */
  alreadyInProjectedOutflows: number;
  /** Incremental reimbursement obligation not yet in projected outflows (avoids double-deduction) */
  incrementalObligation: number;
  hasDoubleCountGuardTriggered: boolean;
  classificationNote: string;
}

export interface UnifiedLiquidityMetrics {
  // Standardized 8 core metrics (nullable — missing data is null, NEVER 0)
  bookCashBalance: number | null;
  reconciledCashBalance: number | null;
  restrictedCash: number | null;
  sharedFundActualCash: number | null;
  unreimbursedAdvances: number | null;
  estimatedAvailableCash: number | null;
  verifiedAvailableCash: number | null;
  potentialInvestableCash: number | null;

  // Ordered 8-metric cards for unified UI consumption
  metrics: LiquidityMetricCard[];

  // Reconciliation & verification state
  verificationTier: LiquidityVerificationTier;
  verificationStatusLabel: string;
  verificationSummary: string;
  bankAccountsTotal: number;
  bankAccountsReconciled: number;
  bankReconciliationCoveragePct: number | null;
  restrictedOnReconciledAccounts: number | null;

  // Anti-double-counting controls
  sharedFundAudit: SharedFundAccountingAudit;
  unreimbursedAdvancesControl: UnreimbursedAdvancesControl;

  // CFO safety buffer & investable cash gating (Unified with A2)
  cfoSafetyBufferAmount: number | null;
  suggestedSafetyBuffer4Weeks: number | null;
  relatedObligationsAndReserves: number | null;
  canConcludeInvestableCash: boolean;
  investableBlockReason: string | null;
  idleCashBlockedMessage: string | null;
  idleCashDisclaimer: string;

  // Executive headline helper (never calls unverified book cash "Tiền thực sự khả dụng")
  primaryHeadlineLabel: string;
  primaryHeadlineValue: number | null;
  primaryHeadlineStatus: LiquidityMetricStatus;
  primaryHeadlineStatusLabel: string;

  // 6-step Liquidity Waterfall data
  waterfall: LiquidityWaterfallStep[];
}

export interface ComputeLiquidityMetricsParams {
  cashBridge: CashBalanceBridge;
  scopedBankAccounts: BankAccountRecord[];
  activeTransactions: TransactionRecord[];
  openingBalanceAmount: number;
  latestMonthlyRecon: MonthlyReconciliationRow | undefined;
  scopedRestrictedCash: RestrictedCashRecord[];
  scopedFundHandovers: FundHandoverRecord[];
  scopedFundPlans: FundPlanRecord[];
  scopedExpenses: ExpenseRecord[];
  cutoffDateISO: string;
  /** Mode of extension sync: 'demo' | 'live_detected' | 'live_partial' | 'live_not_configured' */
  extensionSyncMode: CfoExtensionSyncMeta['mode'];
  fundHandoversTabDetected: boolean;
  fundNeedsVerificationCount: number;
  /** Confirmed KNA rule: Quỹ chi chung is already inside Accounting bank accounts (default true) */
  sharedFundIncludedInBookCash?: boolean;
  /** CFO-entered safety buffer in VND (null if not set) */
  cfoSafetyBufferAmount: number | null;
  /** Suggested 4-week projected outflow reference (null if no outflow forecast available) */
  suggestedSafetyBuffer4Weeks: number | null;
  /** Unified A2 Idle Cash Assessment (single source of truth for Metric #8 & Waterfall Step 6) */
  idleCashAssessment?: UnifiedIdleCashAssessment;
}

const INSUFFICIENT_DATA_LABEL = 'Chưa đủ dữ liệu';

function normalizeSearchText(raw: string): string {
  return (raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .trim();
}

function isSharedFundAccount(acc: { accountCode: string; bankName: string }): boolean {
  const combined = normalizeSearchText(`${acc.accountCode} ${acc.bankName}`);
  return (
    combined.includes('quy chi chung') ||
    combined.includes('quy chung') ||
    combined.includes('qcc') ||
    combined.includes('shared fund') ||
    /\bquy\b/.test(combined)
  );
}

function isReimbursementLineItem(text: string): boolean {
  const norm = normalizeSearchText(text);
  return (
    norm.includes('hoan ung') ||
    norm.includes('bu ung') ||
    norm.includes('ung ho') ||
    norm.includes('reimburs')
  );
}

export function formatLiquidityMetricValue(
  value: number | null | undefined,
  options?: { compact?: boolean; nullLabel?: string },
): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return options?.nullLabel ?? INSUFFICIENT_DATA_LABEL;
  }
  return formatVND(value, options?.compact ?? false);
}

export function formatLiquidityCompact(
  value: number | null | undefined,
  nullLabel = INSUFFICIENT_DATA_LABEL,
): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return nullLabel;
  }
  const abs = Math.abs(value);
  if (abs >= 1_000_000_000) return `${(value / 1_000_000_000).toFixed(2)} tỷ`;
  if (abs >= 1_000_000) return `${Math.round(value / 1_000_000)} tr`;
  return formatVND(value, false);
}

export function computeUnifiedLiquidityMetrics(
  params: ComputeLiquidityMetricsParams,
): UnifiedLiquidityMetrics {
  const {
    cashBridge,
    scopedBankAccounts,
    activeTransactions,
    openingBalanceAmount,
    latestMonthlyRecon,
    scopedRestrictedCash,
    scopedFundHandovers,
    scopedFundPlans,
    scopedExpenses,
    cutoffDateISO,
    extensionSyncMode,
    fundHandoversTabDetected,
    fundNeedsVerificationCount,
    sharedFundIncludedInBookCash = true,
    cfoSafetyBufferAmount,
    suggestedSafetyBuffer4Weeks,
    idleCashAssessment,
  } = params;

  const normalizedBuffer =
    cfoSafetyBufferAmount !== null &&
    Number.isFinite(cfoSafetyBufferAmount) &&
    cfoSafetyBufferAmount >= 0
      ? Math.round(cfoSafetyBufferAmount)
      : null;

  // 1) Book Cash Balance (Số dư tiền theo sổ)
  const hasBookCashSource =
    scopedBankAccounts.length > 0 ||
    activeTransactions.length > 0 ||
    openingBalanceAmount > 0;
  const bookCashBalance: number | null = hasBookCashSource
    ? cashBridge.reconciledForecastOpeningCash
    : null;

  // 2) Bank Reconciliation Coverage & Reconciled Cash Balance (Số dư đã đối chiếu ngân hàng)
  const bankAccountsTotal = scopedBankAccounts.length;
  const reconciledAccountRows = latestMonthlyRecon
    ? latestMonthlyRecon.accountReconciliations.filter((a) => a.status === 'reconciled')
    : [];
  const bankAccountsReconciled = reconciledAccountRows.length;
  const bankReconciliationCoveragePct: number | null =
    bankAccountsTotal > 0
      ? Math.round((bankAccountsReconciled / bankAccountsTotal) * 1000) / 10
      : null;

  let verificationTier: LiquidityVerificationTier;
  let verificationStatusLabel: string;
  let verificationSummary: string;

  if (bankAccountsTotal === 0) {
    verificationTier = 'insufficient_data';
    verificationStatusLabel = INSUFFICIENT_DATA_LABEL;
    verificationSummary =
      'Chưa có danh mục tài khoản ngân hàng trong phạm vi đang lọc để đối chiếu sao kê.';
  } else if (bankAccountsReconciled === 0) {
    verificationTier = 'unverified';
    verificationStatusLabel = 'Chưa xác minh';
    verificationSummary = `0/${bankAccountsTotal} tài khoản đã đối chiếu khớp sao kê ngân hàng — mọi số dư khả dụng chỉ mang tính ước tính theo sổ và chưa đủ điều kiện kết luận hạn mức đầu tư.`;
  } else if (bankAccountsReconciled < bankAccountsTotal) {
    verificationTier = 'partial';
    verificationStatusLabel = `Xác minh một phần (${bankAccountsReconciled}/${bankAccountsTotal} TK)`;
    verificationSummary = `${bankAccountsReconciled}/${bankAccountsTotal} tài khoản (${bankReconciliationCoveragePct}%) đã khớp sao kê ngân hàng; còn ${bankAccountsTotal - bankAccountsReconciled} tài khoản chưa xác minh.`;
  } else {
    verificationTier = 'verified';
    verificationStatusLabel = `Đã xác minh (${bankAccountsReconciled}/${bankAccountsTotal} TK)`;
    verificationSummary = `100% tài khoản ngân hàng (${bankAccountsReconciled}/${bankAccountsTotal} TK) đã khớp sao kê ở kỳ đối chiếu gần nhất.`;
  }

  // CRITICAL: When 0 accounts are reconciled, reconciledCashBalance MUST be null (NEVER 0)
  const reconciledCashBalance: number | null =
    bankAccountsTotal > 0 && bankAccountsReconciled > 0
      ? reconciledAccountRows.reduce((s, a) => s + a.ledgerClosingBalance, 0)
      : null;

  // 3) Restricted Cash (Tiền bị hạn chế sử dụng — NEVER includes unreimbursed advances)
  const hasRestrictedSource =
    scopedRestrictedCash.length > 0 ||
    (hasBookCashSource && extensionSyncMode !== 'live_not_configured');
  const restrictedCash: number | null = hasRestrictedSource
    ? scopedRestrictedCash.reduce((s, r) => s + Math.max(0, r.amount), 0)
    : null;

  // Compute restricted cash attributable to reconciled accounts (for Verified Available Cash)
  let restrictedOnReconciledAccounts: number | null = null;
  if (reconciledCashBalance !== null) {
    if (restrictedCash === null) {
      restrictedOnReconciledAccounts = null;
    } else if (bankAccountsReconciled === bankAccountsTotal) {
      restrictedOnReconciledAccounts = restrictedCash;
    } else {
      const reconciledCodeEntityKeys = new Set(
        reconciledAccountRows.map(
          (a) => `${a.entityId.toUpperCase()}::${a.accountCode.toUpperCase()}`,
        ),
      );
      const reconciledCodes = new Set(
        reconciledAccountRows.map((a) => a.accountCode.toUpperCase()),
      );
      let sum = 0;
      for (const item of scopedRestrictedCash) {
        const amt = Math.max(0, item.amount);
        const code = (item.accountCode || '').trim().toUpperCase();
        if (!code) {
          // Conservative rule: unattributed entity-level restricted cash deducts from reconciled cash
          sum += amt;
        } else if (
          reconciledCodeEntityKeys.has(`${item.entityId.toUpperCase()}::${code}`) ||
          reconciledCodes.has(code)
        ) {
          sum += amt;
        }
      }
      restrictedOnReconciledAccounts = sum;
    }
  }

  // 4) Shared Fund Actual Cash & 5) Unreimbursed Advances
  const hasSharedFundSource = scopedFundHandovers.length > 0 || fundHandoversTabDetected;
  let sharedFundIn = 0;
  let sharedFundOut = 0;
  let unreimbursedAdvancesRaw = 0;
  for (const item of scopedFundHandovers) {
    if (item.fundMovementType === 'ung_ho') {
      if (!item.reimbursed) {
        unreimbursedAdvancesRaw += Math.max(0, item.amount);
      }
      // Ứng hộ chưa bù không làm giảm tiền quỹ thực có, mà là nghĩa vụ hoàn trả riêng biệt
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

  const sharedFundActualCash: number | null = hasSharedFundSource
    ? Math.max(0, sharedFundIn - sharedFundOut)
    : null;
  const unreimbursedAdvances: number | null = hasSharedFundSource
    ? unreimbursedAdvancesRaw
    : null;

  // Shared Fund anti-double-counting audit against accounting bank accounts
  const matchedFundAcc = cashBridge.accountBalances.find((acc) => isSharedFundAccount(acc)) ?? null;
  const bookAdjustmentAmount = sharedFundIncludedInBookCash
    ? 0
    : (sharedFundActualCash ?? 0);
  const sharedFundAuditVariance =
    matchedFundAcc && sharedFundActualCash !== null
      ? sharedFundActualCash - matchedFundAcc.closingBalanceAtCutoff
      : null;

  const sharedFundAudit: SharedFundAccountingAudit = {
    includedInBookCash: sharedFundIncludedInBookCash,
    bookAdjustmentAmount,
    matchedFundAccountCode: matchedFundAcc ? matchedFundAcc.accountCode : null,
    matchedFundAccountLedgerBalance: matchedFundAcc
      ? matchedFundAcc.closingBalanceAtCutoff
      : null,
    fundActualCash: sharedFundActualCash,
    auditVariance: sharedFundAuditVariance,
    note: sharedFundIncludedInBookCash
      ? matchedFundAcc && sharedFundAuditVariance !== null && Math.abs(sharedFundAuditVariance) > 1
        ? `Quỹ chi chung đã nằm trong TK ${matchedFundAcc.accountCode} (không cộng trùng vào sổ tiền), tuy nhiên lệch ${formatVND(Math.abs(sharedFundAuditVariance))} so với sổ quỹ.`
        : 'Quỹ chi chung đã nằm trong danh sách tài khoản File Kế toán — không cộng trùng vào Số dư tiền theo sổ (điều chỉnh = 0 ₫).'
      : 'Quỹ chi chung tách biệt khỏi sổ tài khoản ngân hàng — cộng điều chỉnh vào thanh khoản sổ sách.',
  };

  // Unreimbursed Advances anti-double-deduction control
  let detectedReimbursementInOutflows = 0;
  for (const exp of scopedExpenses) {
    if (!isActiveRecord(exp) || exp.status === 'rejected') continue;
    const text = `${exp.category} ${exp.description} ${exp.vendor}`;
    if (isReimbursementLineItem(text)) {
      const m = computeExpenseMetrics(exp, cutoffDateISO);
      if (m.remainingExpected > 0) {
        detectedReimbursementInOutflows += m.remainingExpected;
      }
    }
  }
  for (const plan of scopedFundPlans) {
    if (plan.committedPlanned <= 0) continue;
    const text = `${plan.category} ${plan.note ?? ''}`;
    if (isReimbursementLineItem(text)) {
      detectedReimbursementInOutflows += plan.committedPlanned;
    }
  }

  const totalAdvancesNum = unreimbursedAdvances ?? 0;
  const alreadyInProjectedOutflows = Math.min(totalAdvancesNum, detectedReimbursementInOutflows);
  const incrementalObligation = Math.max(0, totalAdvancesNum - alreadyInProjectedOutflows);

  const unreimbursedAdvancesControl: UnreimbursedAdvancesControl = {
    totalAmount: unreimbursedAdvances,
    alreadyInProjectedOutflows,
    incrementalObligation,
    hasDoubleCountGuardTriggered: alreadyInProjectedOutflows > 0,
    classificationNote:
      unreimbursedAdvances === null
        ? 'Chưa có dữ liệu tab Bàn giao GD quỹ để xác định nghĩa vụ hoàn ứng.'
        : alreadyInProjectedOutflows > 0
          ? `Nghĩa vụ hoàn trả (không phải tiền hạn chế). Đã phát hiện ${formatVND(alreadyInProjectedOutflows)} nằm trong dòng chi dự báo — chỉ trừ phần chênh lệch ${formatVND(incrementalObligation)} để tránh trừ hai lần.`
          : 'Phân loại là Nghĩa vụ hoàn trả (không gộp vào Tiền bị hạn chế sử dụng); được tách riêng ở bước nghĩa vụ thanh toán.',
  };

  // 6) Estimated Available Cash (Tiền khả dụng ước tính — before obligations & reserves)
  // = max(0, Book Cash + Fund Adjustment - Restricted Cash)
  const adjustedBookCash: number | null =
    bookCashBalance !== null ? bookCashBalance + bookAdjustmentAmount : null;
  const estimatedAvailableCash: number | null =
    adjustedBookCash !== null
      ? Math.max(0, adjustedBookCash - (restrictedCash ?? 0))
      : null;

  // 7) Verified Available Cash (Tiền khả dụng đã xác minh)
  // MUST be null when 0 accounts are reconciled (NEVER 0 ₫)
  const verifiedAvailableCash: number | null =
    reconciledCashBalance !== null
      ? Math.max(0, reconciledCashBalance - (restrictedOnReconciledAccounts ?? 0))
      : null;

  // 8) Potential Investable Cash (Tiền đủ điều kiện xem xét đầu tư)
  // Unified with PHẦN A2: requires 100% bank reconciliation + 0 high-severity discrepancies + complete inputs + policy safety buffer
  const relatedObligationsAndReserves: number | null =
    idleCashAssessment && idleCashAssessment.maxSafetyBufferInHorizon !== null
      ? incrementalObligation + idleCashAssessment.maxSafetyBufferInHorizon
      : normalizedBuffer !== null
        ? incrementalObligation + normalizedBuffer
        : null;

  let potentialInvestableCash: number | null = null;
  let canConcludeInvestableCash = false;
  let investableBlockReason: string | null = null;

  if (idleCashAssessment) {
    canConcludeInvestableCash = idleCashAssessment.isEligible;
    potentialInvestableCash = idleCashAssessment.potentialInvestableCash;
    investableBlockReason = idleCashAssessment.blockedMessage;
  } else if (verificationTier === 'insufficient_data') {
    investableBlockReason = IDLE_CASH_INELIGIBLE_MESSAGE;
  } else if (verificationTier === 'unverified' || verificationTier === 'partial') {
    investableBlockReason = IDLE_CASH_INELIGIBLE_MESSAGE;
  } else if (normalizedBuffer === null) {
    investableBlockReason = IDLE_CASH_INELIGIBLE_MESSAGE;
  } else if (verifiedAvailableCash !== null && relatedObligationsAndReserves !== null) {
    canConcludeInvestableCash = true;
    potentialInvestableCash = Math.max(
      0,
      verifiedAvailableCash - relatedObligationsAndReserves,
    );
  }

  // Primary executive headline — NEVER calls unverified book cash "Tiền thực sự khả dụng"
  let primaryHeadlineLabel: string;
  let primaryHeadlineValue: number | null;
  let primaryHeadlineStatus: LiquidityMetricStatus;
  let primaryHeadlineStatusLabel: string;

  if (verificationTier === 'verified' && verifiedAvailableCash !== null) {
    primaryHeadlineLabel = 'Tiền khả dụng đã xác minh';
    primaryHeadlineValue = verifiedAvailableCash;
    primaryHeadlineStatus = 'verified';
    primaryHeadlineStatusLabel = `Đã xác minh (${bankAccountsReconciled}/${bankAccountsTotal} TK)`;
  } else if (verificationTier === 'partial' && estimatedAvailableCash !== null) {
    primaryHeadlineLabel = 'Tiền khả dụng ước tính';
    primaryHeadlineValue = estimatedAvailableCash;
    primaryHeadlineStatus = 'partial';
    primaryHeadlineStatusLabel = `Ước tính · Xác minh một phần (${bankAccountsReconciled}/${bankAccountsTotal} TK)`;
  } else if (estimatedAvailableCash !== null) {
    primaryHeadlineLabel = 'Tiền khả dụng ước tính';
    primaryHeadlineValue = estimatedAvailableCash;
    primaryHeadlineStatus = 'unverified';
    primaryHeadlineStatusLabel =
      bankAccountsTotal > 0
        ? `Ước tính · Chưa xác minh (0/${bankAccountsTotal} TK)`
        : 'Ước tính · Chưa xác minh';
  } else {
    primaryHeadlineLabel = 'Tiền khả dụng ước tính';
    primaryHeadlineValue = null;
    primaryHeadlineStatus = 'insufficient_data';
    primaryHeadlineStatusLabel = INSUFFICIENT_DATA_LABEL;
  }

  // Build ordered 8 standardized metric cards
  const metrics: LiquidityMetricCard[] = [
    {
      key: 'book_cash',
      order: 1,
      label: 'Số dư tiền theo sổ',
      englishLabel: 'Book Cash Balance',
      value: bookCashBalance,
      nullDisplayText: INSUFFICIENT_DATA_LABEL,
      status:
        bookCashBalance === null
          ? 'insufficient_data'
          : verificationTier === 'verified'
            ? 'verified'
            : verificationTier === 'partial'
              ? 'partial'
              : 'unverified',
      statusLabel:
        bookCashBalance === null
          ? INSUFFICIENT_DATA_LABEL
          : verificationTier === 'verified'
            ? 'Đã khớp sao kê toàn phần'
            : verificationTier === 'partial'
              ? `Khớp sao kê ${bankAccountsReconciled}/${bankAccountsTotal} TK`
              : 'Theo sổ · Chưa xác minh sao kê',
      detail:
        bookCashBalance === null
          ? 'Chưa có dữ liệu sổ tài khoản ngân hàng hoặc giao dịch thu chi.'
          : `${bankAccountsTotal} tài khoản Kế toán (đã gồm TK Quỹ chi chung, không gồm NAV đầu tư).`,
      classification: 'balance',
      tierGroup: 'verification',
    },
    {
      key: 'reconciled_cash',
      order: 2,
      label: 'Số dư đã đối chiếu ngân hàng',
      englishLabel: 'Reconciled Cash Balance',
      value: reconciledCashBalance,
      nullDisplayText: INSUFFICIENT_DATA_LABEL,
      status:
        bankAccountsTotal === 0
          ? 'insufficient_data'
          : bankAccountsReconciled === 0
            ? 'unverified'
            : bankAccountsReconciled < bankAccountsTotal
              ? 'partial'
              : 'verified',
      statusLabel:
        bankAccountsTotal === 0
          ? INSUFFICIENT_DATA_LABEL
          : bankAccountsReconciled === 0
            ? `Chưa xác minh (0/${bankAccountsTotal} TK)`
            : bankAccountsReconciled < bankAccountsTotal
              ? `Xác minh một phần (${bankAccountsReconciled}/${bankAccountsTotal} TK · ${bankReconciliationCoveragePct}%)`
              : `Đã xác minh (${bankAccountsReconciled}/${bankAccountsTotal} TK · 100%)`,
      detail:
        bankAccountsTotal === 0
          ? 'Chưa có danh mục tài khoản ngân hàng để đối chiếu.'
          : bankAccountsReconciled === 0
            ? `Chưa có tài khoản nào khớp sao kê ngân hàng (0/${bankAccountsTotal} TK) — không mặc định bằng 0 ₫.`
            : `Tổng số dư cuối kỳ của ${bankAccountsReconciled}/${bankAccountsTotal} tài khoản đã đối chiếu khớp sao kê.`,
      classification: 'balance',
      tierGroup: 'verification',
    },
    {
      key: 'restricted_cash',
      order: 3,
      label: 'Tiền bị hạn chế sử dụng',
      englishLabel: 'Restricted Cash',
      value: restrictedCash,
      nullDisplayText: INSUFFICIENT_DATA_LABEL,
      status: restrictedCash === null ? 'insufficient_data' : 'verified',
      statusLabel:
        restrictedCash === null
          ? INSUFFICIENT_DATA_LABEL
          : restrictedCash > 0
            ? 'Ký quỹ / Phong tỏa / Chỉ định'
            : 'Không ghi nhận hạn chế',
      detail:
        restrictedCash === null
          ? 'Chưa có dữ liệu cột Tiền hạn chế sử dụng từ File Kế toán — không mặc định bằng 0.'
          : 'Chỉ gồm tiền ký quỹ, bảo lãnh hoặc phong tỏa; KHÔNG gộp khoản ứng hộ chưa hoàn trả.',
      classification: 'restriction',
      tierGroup: 'adjustments',
    },
    {
      key: 'shared_fund_actual_cash',
      order: 4,
      label: 'Tiền quỹ thực có',
      englishLabel: 'Shared Fund Actual Cash',
      value: sharedFundActualCash,
      nullDisplayText: INSUFFICIENT_DATA_LABEL,
      status:
        sharedFundActualCash === null
          ? 'insufficient_data'
          : fundNeedsVerificationCount > 0
            ? 'estimated'
            : 'verified',
      statusLabel:
        sharedFundActualCash === null
          ? INSUFFICIENT_DATA_LABEL
          : fundNeedsVerificationCount > 0
            ? `Cần xác minh ${fundNeedsVerificationCount} GD quỹ`
            : 'Đã nằm trong sổ TK Kế toán',
      detail:
        sharedFundActualCash === null
          ? 'Chưa có dữ liệu từ tab Bàn giao GD quỹ (File Quỹ chi chung).'
          : sharedFundAudit.note,
      classification: 'fund_control',
      tierGroup: 'adjustments',
    },
    {
      key: 'unreimbursed_advances',
      order: 5,
      label: 'Khoản ứng hộ chưa hoàn trả',
      englishLabel: 'Unreimbursed Advances',
      value: unreimbursedAdvances,
      nullDisplayText: INSUFFICIENT_DATA_LABEL,
      status: unreimbursedAdvances === null ? 'insufficient_data' : 'verified',
      statusLabel:
        unreimbursedAdvances === null
          ? INSUFFICIENT_DATA_LABEL
          : unreimbursedAdvancesControl.hasDoubleCountGuardTriggered
            ? 'Nghĩa vụ hoàn trả · Đã chống trừ trùng'
            : 'Nghĩa vụ hoàn trả',
      detail: unreimbursedAdvancesControl.classificationNote,
      classification: 'obligation',
      tierGroup: 'adjustments',
    },
    {
      key: 'estimated_available_cash',
      order: 6,
      label: 'Tiền khả dụng ước tính',
      englishLabel: 'Estimated Available Cash',
      value: estimatedAvailableCash,
      nullDisplayText: INSUFFICIENT_DATA_LABEL,
      status:
        estimatedAvailableCash === null
          ? 'insufficient_data'
          : verificationTier === 'verified'
            ? 'verified'
            : verificationTier === 'partial'
              ? 'estimated'
              : 'unverified',
      statusLabel:
        estimatedAvailableCash === null
          ? INSUFFICIENT_DATA_LABEL
          : verificationTier === 'verified'
            ? 'Khớp sổ đã xác minh'
            : verificationTier === 'partial'
              ? 'Ước tính toàn sổ'
              : 'Ước tính · Chưa xác minh',
      detail:
        estimatedAvailableCash === null
          ? 'Chưa đủ dữ liệu số dư theo sổ để ước tính.'
          : restrictedCash === null
            ? 'Bằng Số dư tiền theo sổ (chưa có dữ liệu Tiền bị hạn chế sử dụng để khấu trừ).'
            : 'Số dư tiền theo sổ trừ Tiền bị hạn chế sử dụng (trước nghĩa vụ hoàn ứng và đệm dự trữ).',
      classification: 'available',
      tierGroup: 'decision',
    },
    {
      key: 'verified_available_cash',
      order: 7,
      label: 'Tiền khả dụng đã xác minh',
      englishLabel: 'Verified Available Cash',
      value: verifiedAvailableCash,
      nullDisplayText: INSUFFICIENT_DATA_LABEL,
      status:
        bankAccountsTotal === 0
          ? 'insufficient_data'
          : bankAccountsReconciled === 0
            ? 'unverified'
            : bankAccountsReconciled < bankAccountsTotal
              ? 'partial'
              : 'verified',
      statusLabel:
        bankAccountsTotal === 0
          ? INSUFFICIENT_DATA_LABEL
          : bankAccountsReconciled === 0
            ? `Chưa xác minh (0/${bankAccountsTotal} TK)`
            : bankAccountsReconciled < bankAccountsTotal
              ? `Xác minh một phần (${bankAccountsReconciled}/${bankAccountsTotal} TK)`
              : 'Đã xác minh sao kê',
      detail:
        verifiedAvailableCash === null
          ? bankAccountsTotal > 0
            ? `Chưa có tài khoản đối chiếu khớp sao kê (0/${bankAccountsTotal} TK) — không hiển thị 0 ₫.`
            : 'Chưa có tài khoản ngân hàng để đối chiếu sao kê.'
          : 'Số dư đã đối chiếu ngân hàng trừ tiền bị hạn chế sử dụng tương ứng trên các tài khoản đã khớp.',
      classification: 'available',
      tierGroup: 'decision',
    },
    {
      key: 'potential_investable_cash',
      order: 8,
      label: 'Tiền đủ điều kiện xem xét đầu tư',
      englishLabel: 'Potential Investable Cash',
      value: potentialInvestableCash,
      nullDisplayText: 'Chưa đủ điều kiện',
      status: canConcludeInvestableCash
        ? 'verified'
        : idleCashAssessment
          ? !idleCashAssessment.isBankFullyReconciled ||
            idleCashAssessment.materialDiscrepancyCount > 0
            ? 'unverified'
            : 'insufficient_data'
          : verificationTier === 'unverified' || verificationTier === 'partial'
            ? 'unverified'
            : 'insufficient_data',
      statusLabel: canConcludeInvestableCash
        ? idleCashAssessment
          ? `Đủ điều kiện (${idleCashAssessment.effectiveHorizonWeeks}T · ${idleCashAssessment.assetTierMeta.shortLabel})`
          : 'Đủ điều kiện xem xét'
        : idleCashAssessment
          ? !idleCashAssessment.isBankFullyReconciled
            ? `Chưa đủ điều kiện (${idleCashAssessment.bankAccountsReconciled}/${idleCashAssessment.bankAccountsTotal} TK khớp)`
            : idleCashAssessment.materialDiscrepancyCount > 0
              ? `Khóa · ${idleCashAssessment.materialDiscrepancyCount} sai lệch mức cao`
              : 'Chưa đủ điều kiện · Thiếu đệm CFO'
          : verificationTier === 'unverified' || verificationTier === 'partial'
            ? `Chưa đủ điều kiện (${bankAccountsReconciled}/${bankAccountsTotal} TK khớp)`
            : 'Chưa đủ điều kiện',
      detail:
        canConcludeInvestableCash && idleCashAssessment
          ? `MAX(0, MIN(Khả dụng tuần t − Đệm tuần t)) trong ${idleCashAssessment.effectiveHorizonWeeks} tuần (nút thắt ${idleCashAssessment.bottleneckWeekLabel}; ${idleCashAssessment.eligibleEntitiesCount}/${idleCashAssessment.totalEntitiesEvaluated} pháp nhân, không bù trừ chéo). ${IDLE_CASH_DECISION_DISCLAIMER}`
          : canConcludeInvestableCash && normalizedBuffer !== null
            ? `Tiền khả dụng đã xác minh − Nghĩa vụ hoàn ứng chưa trùng (${formatLiquidityCompact(incrementalObligation)}) − Đệm an toàn CFO (${formatLiquidityCompact(normalizedBuffer)}). ${IDLE_CASH_DECISION_DISCLAIMER}`
            : idleCashAssessment && idleCashAssessment.blockingReasons.length > 0
              ? `${IDLE_CASH_INELIGIBLE_MESSAGE} (${idleCashAssessment.blockingReasons[0]})`
              : (investableBlockReason ?? IDLE_CASH_INELIGIBLE_MESSAGE),
      classification: 'investable',
      tierGroup: 'decision',
    },
  ];

  // ============================================================================
  // 6-STEP LIQUIDITY WATERFALL
  // 1. Số dư tiền theo sổ
  // 2. Điều chỉnh tiền quỹ (nếu chưa bao gồm)
  // 3. Trừ tiền hạn chế sử dụng
  // 4. Tiền khả dụng trước nghĩa vụ thanh toán
  // 5. Các nghĩa vụ và khoản dự trữ liên quan
  // 6. Thanh khoản có thể sử dụng
  // ============================================================================
  const wfBook = bookCashBalance ?? 0;
  const wfFundAdj = bookCashBalance !== null ? bookAdjustmentAmount : 0;
  const wfAfterFund = Math.max(0, wfBook + wfFundAdj);
  const wfRestrictedVal = restrictedCash ?? 0;
  const wfAfterRestricted = Math.max(0, wfAfterFund - wfRestrictedVal);
  const wfAvailableBeforeObs = estimatedAvailableCash ?? 0;

  const effectiveReserveForWaterfall =
    idleCashAssessment && idleCashAssessment.maxSafetyBufferInHorizon !== null
      ? idleCashAssessment.maxSafetyBufferInHorizon
      : normalizedBuffer;

  const wfObligationsTotal =
    effectiveReserveForWaterfall !== null
      ? incrementalObligation + effectiveReserveForWaterfall
      : incrementalObligation > 0
        ? incrementalObligation
        : null;

  const wfObligationsDeduction = wfObligationsTotal ?? 0;
  const wfAfterObligationsEstimate = Math.max(0, wfAvailableBeforeObs - wfObligationsDeduction);

  // Step 6 (Thanh khoản có thể sử dụng) is strictly synchronized with A2 Potential Investable Cash
  const step6Value: number | null = canConcludeInvestableCash ? potentialInvestableCash : null;
  const step6ReferenceEstimate: number | null =
    !canConcludeInvestableCash && bookCashBalance !== null && effectiveReserveForWaterfall !== null
      ? wfAfterObligationsEstimate
      : null;

  const waterfall: LiquidityWaterfallStep[] = [
    {
      id: 'book_cash',
      stepOrder: 1,
      label: 'Số dư tiền theo sổ',
      shortLabel: 'Số dư theo sổ',
      kind: 'start_total',
      value: bookCashBalance,
      chartBase: 0,
      chartDelta: Math.max(0, wfBook),
      runningTotal: bookCashBalance,
      status:
        bookCashBalance === null
          ? 'insufficient_data'
          : verificationTier === 'verified'
            ? 'verified'
            : 'unverified',
      statusLabel:
        bookCashBalance === null
          ? INSUFFICIENT_DATA_LABEL
          : verificationTier === 'verified'
            ? 'Đã xác minh'
            : 'Theo sổ sách',
      note:
        bookCashBalance === null
          ? 'Chưa có dữ liệu sổ tài khoản.'
          : `Tổng số dư ${bankAccountsTotal} tài khoản tại ngày chốt (đã bao gồm TK Quỹ chi chung).`,
    },
    {
      id: 'fund_adjustment',
      stepOrder: 2,
      label: 'Điều chỉnh tiền quỹ',
      shortLabel: 'Đ/C tiền quỹ',
      kind: 'delta',
      value: bookCashBalance !== null ? bookAdjustmentAmount : null,
      chartBase: Math.min(wfBook, wfAfterFund),
      chartDelta: Math.abs(wfFundAdj),
      runningTotal: bookCashBalance !== null ? wfAfterFund : null,
      status: 'verified',
      statusLabel: sharedFundIncludedInBookCash ? 'Đã gồm trong sổ TK' : 'Cộng bổ sung quỹ',
      note: sharedFundAudit.note,
    },
    {
      id: 'restricted_cash',
      stepOrder: 3,
      label: 'Trừ tiền hạn chế sử dụng',
      shortLabel: 'Tiền hạn chế',
      kind: 'delta',
      value: restrictedCash !== null ? -restrictedCash : null,
      chartBase: wfAfterRestricted,
      chartDelta: Math.max(0, wfAfterFund - wfAfterRestricted),
      runningTotal: bookCashBalance !== null ? wfAfterRestricted : null,
      status: restrictedCash === null ? 'insufficient_data' : 'verified',
      statusLabel: restrictedCash === null ? INSUFFICIENT_DATA_LABEL : 'Khấu trừ hạn chế',
      note:
        restrictedCash === null
          ? 'Chưa có dữ liệu cột Tiền hạn chế sử dụng từ File Kế toán.'
          : 'Tiền ký quỹ, bảo lãnh, phong tỏa (không bao gồm khoản ứng hộ chưa bù).',
    },
    {
      id: 'available_before_obligations',
      stepOrder: 4,
      label: 'Tiền khả dụng trước nghĩa vụ thanh toán',
      shortLabel: 'Khả dụng trước NV',
      kind: 'subtotal',
      value: estimatedAvailableCash,
      chartBase: 0,
      chartDelta: Math.max(0, wfAvailableBeforeObs),
      runningTotal: estimatedAvailableCash,
      status:
        estimatedAvailableCash === null
          ? 'insufficient_data'
          : verificationTier === 'verified'
            ? 'verified'
            : verificationTier === 'partial'
              ? 'estimated'
              : 'unverified',
      statusLabel:
        estimatedAvailableCash === null
          ? INSUFFICIENT_DATA_LABEL
          : verificationTier === 'verified'
            ? 'Đã xác minh'
            : verificationTier === 'partial'
              ? 'Ước tính toàn sổ'
              : 'Ước tính · Chưa xác minh',
      note:
        estimatedAvailableCash === null
          ? 'Chưa đủ dữ liệu.'
          : verificationTier === 'verified'
            ? 'Tiền khả dụng đã xác minh trước khi khấu trừ nghĩa vụ hoàn ứng và đệm an toàn chính sách.'
            : 'Tiền khả dụng ước tính theo sổ trước nghĩa vụ thanh toán và ngưỡng đệm dự trữ.',
    },
    {
      id: 'obligations_and_reserves',
      stepOrder: 5,
      label: 'Các nghĩa vụ và khoản dự trữ liên quan',
      shortLabel: 'Nghĩa vụ & Dự trữ',
      kind: 'delta',
      value: wfObligationsTotal !== null ? -wfObligationsTotal : null,
      chartBase: wfAfterObligationsEstimate,
      chartDelta: Math.max(0, wfAvailableBeforeObs - wfAfterObligationsEstimate),
      runningTotal:
        bookCashBalance !== null && wfObligationsTotal !== null
          ? wfAfterObligationsEstimate
          : null,
      status: effectiveReserveForWaterfall === null ? 'insufficient_data' : 'verified',
      statusLabel:
        effectiveReserveForWaterfall === null
          ? 'Chưa nhập đệm an toàn CFO'
          : idleCashAssessment
            ? `Nghĩa vụ + Đệm chính sách (${idleCashAssessment.policy.dynamicBufferWeeks}T)`
            : 'Nghĩa vụ hoàn ứng + Đệm CFO',
      note:
        effectiveReserveForWaterfall === null
          ? incrementalObligation > 0
            ? `Mới ghi nhận nghĩa vụ hoàn ứng chưa trùng ${formatVND(incrementalObligation)}; chưa thiết lập Ngưỡng đệm an toàn CFO.`
            : 'Chưa thiết lập Ngưỡng đệm an toàn CFO để tính phần dự trữ thanh khoản.'
          : `Gồm nghĩa vụ hoàn ứng chưa trùng trong dòng chi (${formatVND(incrementalObligation)}) + Đệm an toàn chính sách đỉnh kỳ hạn (${formatVND(effectiveReserveForWaterfall)}).`,
    },
    {
      id: 'usable_liquidity',
      stepOrder: 6,
      label: 'Thanh khoản có thể sử dụng',
      shortLabel: 'Thanh khoản SD',
      kind: 'end_total',
      value: step6Value,
      chartBase: 0,
      chartDelta: step6Value !== null ? Math.max(0, step6Value) : 0,
      runningTotal: step6Value,
      status: canConcludeInvestableCash
        ? 'verified'
        : idleCashAssessment
          ? !idleCashAssessment.isBankFullyReconciled ||
            idleCashAssessment.materialDiscrepancyCount > 0
            ? 'unverified'
            : 'insufficient_data'
          : verificationTier === 'unverified' || verificationTier === 'partial'
            ? 'unverified'
            : 'insufficient_data',
      statusLabel: canConcludeInvestableCash
        ? idleCashAssessment
          ? `Đủ điều kiện xem xét (${idleCashAssessment.effectiveHorizonWeeks}T)`
          : 'Đủ điều kiện xem xét đầu tư'
        : 'Chưa đủ điều kiện',
      note: canConcludeInvestableCash
        ? idleCashAssessment
          ? `Hạn mức xem xét đầu tư theo công thức A2 trên ${idleCashAssessment.effectiveHorizonWeeks} tuần (tính độc lập từng pháp nhân, nút thắt ${idleCashAssessment.bottleneckWeekLabel}). ${IDLE_CASH_DECISION_DISCLAIMER}`
          : `Hạn mức thanh khoản đã xác minh sau khi trừ tiền hạn chế, nghĩa vụ hoàn ứng chưa trùng và đệm an toàn CFO. ${IDLE_CASH_DECISION_DISCLAIMER}`
        : (investableBlockReason ?? IDLE_CASH_INELIGIBLE_MESSAGE),
      isLockedByVerification: !canConcludeInvestableCash,
      referenceEstimateValue: step6ReferenceEstimate,
    },
  ];

  return {
    bookCashBalance,
    reconciledCashBalance,
    restrictedCash,
    sharedFundActualCash,
    unreimbursedAdvances,
    estimatedAvailableCash,
    verifiedAvailableCash,
    potentialInvestableCash,
    metrics,
    verificationTier,
    verificationStatusLabel,
    verificationSummary,
    bankAccountsTotal,
    bankAccountsReconciled,
    bankReconciliationCoveragePct,
    restrictedOnReconciledAccounts,
    sharedFundAudit,
    unreimbursedAdvancesControl,
    cfoSafetyBufferAmount: normalizedBuffer,
    suggestedSafetyBuffer4Weeks,
    relatedObligationsAndReserves,
    canConcludeInvestableCash,
    investableBlockReason,
    idleCashBlockedMessage: canConcludeInvestableCash ? null : (investableBlockReason ?? IDLE_CASH_INELIGIBLE_MESSAGE),
    idleCashDisclaimer: IDLE_CASH_DECISION_DISCLAIMER,
    primaryHeadlineLabel,
    primaryHeadlineValue,
    primaryHeadlineStatus,
    primaryHeadlineStatusLabel,
    waterfall,
  };
}
