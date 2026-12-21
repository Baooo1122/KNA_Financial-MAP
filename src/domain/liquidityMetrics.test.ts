import { describe, expect, it } from 'vitest';
import {
  DEMO_CFO_EXTENSIONS,
  computeCfoMasterAnalytics,
  createEmptyCfoExtensionBundle,
} from './cfoExtensions.ts';
import {
  DEMO_BANK_ACCOUNTS,
  DEMO_BANK_STATEMENT_CHECKPOINTS,
  DEMO_CONTRACTS,
  DEMO_EXPENSES,
  DEMO_INVESTMENTS,
  DEMO_INVESTMENT_CASHFLOWS,
  DEMO_OVERDUE_ASSESSMENTS,
  DEMO_RECEIPT_ALLOCATIONS,
  DEMO_TRANSACTIONS,
  DEMO_WORKSPACE,
} from './demoData.ts';
import {
  analyzeReceiptAllocations,
  computeMonthlyReconciliation,
} from './engine.ts';
import { formatLiquidityMetricValue } from './liquidityMetrics.ts';
import type { BankStatementCheckpoint, ExpenseRecord } from './types.ts';

const CUTOFF_DEC = '2026-12-11';
const CUTOFF_NOV = '2026-11-30';

function runAnalytics(overrides?: {
  cutoffDateISO?: string;
  bankStatementCheckpoints?: BankStatementCheckpoint[];
  expenses?: ExpenseRecord[];
  cfoSafetyBufferAmount?: number | null;
  cfoExtensions?: typeof DEMO_CFO_EXTENSIONS;
  bankAccounts?: typeof DEMO_BANK_ACCOUNTS;
  transactions?: typeof DEMO_TRANSACTIONS;
  receiptAllocations?: typeof DEMO_RECEIPT_ALLOCATIONS;
  openingBalanceAmount?: number;
}) {
  const cutoff = overrides?.cutoffDateISO ?? CUTOFF_DEC;
  const contracts = DEMO_CONTRACTS;
  const transactions = overrides?.transactions ?? DEMO_TRANSACTIONS;
  const receiptAllocations = overrides?.receiptAllocations ?? DEMO_RECEIPT_ALLOCATIONS;
  const allocationAnalysis = analyzeReceiptAllocations({
    transactions,
    allocations: receiptAllocations,
    contracts,
    entityFilter: 'ALL',
    asOfDateISO: cutoff,
  });

  return computeCfoMasterAnalytics({
    workspace: {
      ...DEMO_WORKSPACE,
      ...(overrides?.openingBalanceAmount !== undefined
        ? { openingBalanceAmount: overrides.openingBalanceAmount }
        : {}),
    },
    contracts,
    expenses: overrides?.expenses ?? DEMO_EXPENSES,
    bankAccounts: overrides?.bankAccounts ?? DEMO_BANK_ACCOUNTS,
    bankStatementCheckpoints:
      overrides?.bankStatementCheckpoints ?? DEMO_BANK_STATEMENT_CHECKPOINTS,
    transactions,
    receiptAllocations,
    allocationAnalysis,
    investments: DEMO_INVESTMENTS,
    investmentCashflows: DEMO_INVESTMENT_CASHFLOWS,
    overdueAssessments: DEMO_OVERDUE_ASSESSMENTS,
    cfoExtensions: overrides?.cfoExtensions ?? DEMO_CFO_EXTENSIONS,
    entityFilter: 'ALL',
    referenceDateISO: cutoff,
    cutoffDateISO: cutoff,
    selectedYear: 2026,
    cfoSafetyBufferAmount: overrides?.cfoSafetyBufferAmount ?? null,
    sharedFundIncludedInBookCash: true,
  });
}

describe('PHẦN A1 (P0) — Chuẩn hóa 8 chỉ số thanh khoản & Liquidity Waterfall', () => {
  it('1) Khi 0/3 tài khoản đối chiếu sao kê: hiển thị Ước tính · Chưa xác minh, KHÔNG hiện 0 ₫ cho số dư xác minh và KHÔNG kết luận hạn mức đầu tư', () => {
    const res = runAnalytics({
      cutoffDateISO: CUTOFF_DEC,
      cfoSafetyBufferAmount: 500_000_000,
    });
    const std = res.liquidity.standardized;

    expect(std.bankAccountsTotal).toBe(3);
    expect(std.bankAccountsReconciled).toBe(0);
    expect(std.verificationTier).toBe('unverified');
    expect(std.verificationStatusLabel).toBe('Chưa xác minh');

    // Never call unverified book cash "Tiền thực sự khả dụng"
    expect(std.primaryHeadlineLabel).toBe('Tiền khả dụng ước tính');
    expect(std.primaryHeadlineStatus).toBe('unverified');

    // Reconciled, Verified Available, and Potential Investable MUST be null (NEVER 0)
    expect(std.reconciledCashBalance).toBeNull();
    expect(formatLiquidityMetricValue(std.reconciledCashBalance)).toBe('Chưa đủ dữ liệu');
    expect(std.verifiedAvailableCash).toBeNull();
    expect(formatLiquidityMetricValue(std.verifiedAvailableCash)).toBe('Chưa đủ dữ liệu');
    expect(std.potentialInvestableCash).toBeNull();
    expect(std.canConcludeInvestableCash).toBe(false);

    // Idle cash window is strictly locked when 0 accounts are reconciled
    expect(res.forecastComparison.idleCashWindow.hasIdleWindow).toBe(false);
    expect(res.forecastComparison.idleCashWindow.status).toBe('blocked_unverified');
    expect(res.forecastComparison.idleCashWindow.deployableAmount).toBeNull();

    // Waterfall step 6 must be locked
    const step6 = std.waterfall.find((s) => s.id === 'usable_liquidity');
    expect(step6?.value).toBeNull();
    expect(step6?.isLockedByVerification).toBe(true);
  });

  it('2) Khi 3/3 tài khoản đối chiếu khớp sao kê + 0 sai lệch mức cao + CFO nhập ngưỡng đệm an toàn: mở khóa Verified Available Cash & Potential Investable Cash đồng bộ A1 ↔ A2', () => {
    // Confirm all Dec transactions & exclude intentional demo unmatched internal transfer (tx-cnb-02-out)
    // so bank statement reconciliation reaches 3/3 reconciled with 0 high-severity discrepancies
    const confirmedTx = DEMO_TRANSACTIONS.filter((t) => t.id !== 'tx-cnb-02-out').map((t) => ({
      ...t,
      confirmedByAccounting: true,
    }));
    const activeTxDec = confirmedTx.filter((t) => t.date <= CUTOFF_DEC);
    const decRecon = computeMonthlyReconciliation({
      transactions: activeTxDec,
      bankAccounts: DEMO_BANK_ACCOUNTS,
      bankStatementCheckpoints: [],
      year: 2026,
      entityFilter: 'ALL',
    }).find((m) => m.monthKey === '2026-12')!;

    const decCheckpoints: BankStatementCheckpoint[] = decRecon.accountReconciliations.map((acc) => ({
      id: `${acc.accountId}__2026-12`,
      accountId: acc.accountId,
      accountCode: acc.accountCode,
      entityId: acc.entityId,
      monthKey: '2026-12',
      statementDate: CUTOFF_DEC,
      bankClosingBalance: acc.ledgerClosingBalance,
      sourceLabel: 'Sao kê đối chiếu T12/2026',
      recordedByUid: 'demo-admin',
      recordedByEmail: 'anhanknguyen05@gmail.com',
      updatedAt: '2026-12-11T10:00:00+07:00',
    }));

    // Clean extensions (preserve restricted cash & forecast history, remove intentional demo high-severity discrepancies)
    const cleanExtensions: typeof DEMO_CFO_EXTENSIONS = {
      ...DEMO_CFO_EXTENSIONS,
      fundHandovers: [],
      expenseAllocations: DEMO_CFO_EXTENSIONS.expenseAllocations.filter(
        (e) => e.approvedBeforePayment && e.id !== 'ea-04',
      ),
      fundReconciliations: DEMO_CFO_EXTENSIONS.fundReconciliations.filter((r) => r.id === 'fr-01'),
      handoverReconciliations: DEMO_CFO_EXTENSIONS.handoverReconciliations.filter(
        (h) => h.accountingTxCount === h.contractTxCount,
      ),
    };

    // Keep only matched receipt allocations (exclude intentional demo unmatched allocation)
    const txStatementCodes = new Set(confirmedTx.map((t) => t.statementCode).filter(Boolean));
    const cleanAllocations = DEMO_RECEIPT_ALLOCATIONS.filter(
      (a) => Boolean(a.statementCode && txStatementCodes.has(a.statementCode)),
    );

    // Without CFO safety buffer -> Verified Available Cash unlocks, Potential Investable Cash remains null
    const withoutBuffer = runAnalytics({
      cutoffDateISO: CUTOFF_DEC,
      transactions: confirmedTx,
      receiptAllocations: cleanAllocations,
      bankStatementCheckpoints: [...DEMO_BANK_STATEMENT_CHECKPOINTS, ...decCheckpoints],
      cfoExtensions: cleanExtensions,
      cfoSafetyBufferAmount: null,
    });
    expect(withoutBuffer.liquidity.standardized.verificationTier).toBe('verified');
    expect(withoutBuffer.liquidity.standardized.bankAccountsReconciled).toBe(3);
    expect(withoutBuffer.liquidity.standardized.reconciledCashBalance).toBeGreaterThan(0);
    expect(withoutBuffer.liquidity.standardized.verifiedAvailableCash).toBe(
      Math.max(
        0,
        withoutBuffer.liquidity.standardized.reconciledCashBalance! -
          withoutBuffer.liquidity.standardized.restrictedCash!,
      ),
    );
    expect(withoutBuffer.liquidity.standardized.potentialInvestableCash).toBeNull();
    expect(withoutBuffer.forecastComparison.idleCashWindow.status).toBe('missing_buffer');

    // With CFO safety buffer = 300,000,000 -> Potential Investable Cash unlocks & matches A2 assessment 100%
    const withBuffer300 = runAnalytics({
      cutoffDateISO: CUTOFF_DEC,
      transactions: confirmedTx,
      receiptAllocations: cleanAllocations,
      bankStatementCheckpoints: [...DEMO_BANK_STATEMENT_CHECKPOINTS, ...decCheckpoints],
      cfoExtensions: cleanExtensions,
      cfoSafetyBufferAmount: 300_000_000,
    });
    const std300 = withBuffer300.liquidity.standardized;
    const a2_300 = withBuffer300.forecastComparison.idleCashAssessment;
    expect(std300.canConcludeInvestableCash).toBe(true);
    expect(a2_300.isEligible).toBe(true);
    expect(std300.potentialInvestableCash).toBe(a2_300.potentialInvestableCash);

    // Increasing CFO safety buffer to 2,500,000,000 strictly lowers or caps Potential Investable Cash
    const withBuffer2500 = runAnalytics({
      cutoffDateISO: CUTOFF_DEC,
      transactions: confirmedTx,
      receiptAllocations: cleanAllocations,
      bankStatementCheckpoints: [...DEMO_BANK_STATEMENT_CHECKPOINTS, ...decCheckpoints],
      cfoExtensions: cleanExtensions,
      cfoSafetyBufferAmount: 2_500_000_000,
    });
    expect(withBuffer2500.liquidity.standardized.potentialInvestableCash!).toBeLessThanOrEqual(
      std300.potentialInvestableCash!,
    );
  });

  it('3) Đối chiếu một phần (1/3 TK): tính Verified Available Cash riêng TK đã khớp nhưng vẫn KHÓA Potential Investable Cash theo chuẩn A2 (yêu cầu 100% TK)', () => {
    const confirmedTx = DEMO_TRANSACTIONS.map((t) => ({
      ...t,
      confirmedByAccounting: true,
    }));
    const activeTxDec = confirmedTx.filter((t) => t.date <= CUTOFF_DEC);
    const decRecon = computeMonthlyReconciliation({
      transactions: activeTxDec,
      bankAccounts: DEMO_BANK_ACCOUNTS,
      bankStatementCheckpoints: [],
      year: 2026,
      entityFilter: 'ALL',
    }).find((m) => m.monthKey === '2026-12')!;

    // Reconcile only the 3rd account (TCB-02 / KNA-SERVICES), while restricted cash is on VCB-01
    const tcbAcc = decRecon.accountReconciliations.find((a) => a.accountCode === 'TCB-02')!;
    const partialCheckpoint: BankStatementCheckpoint = {
      id: `${tcbAcc.accountId}__2026-12`,
      accountId: tcbAcc.accountId,
      accountCode: tcbAcc.accountCode,
      entityId: tcbAcc.entityId,
      monthKey: '2026-12',
      statementDate: CUTOFF_DEC,
      bankClosingBalance: tcbAcc.ledgerClosingBalance,
      sourceLabel: 'Sao kê TCB T12/2026',
      recordedByUid: 'demo-admin',
      recordedByEmail: 'anhanknguyen05@gmail.com',
      updatedAt: '2026-12-11T10:00:00+07:00',
    };

    const res = runAnalytics({
      cutoffDateISO: CUTOFF_DEC,
      transactions: confirmedTx,
      bankStatementCheckpoints: [partialCheckpoint],
      cfoSafetyBufferAmount: 200_000_000,
    });
    const std = res.liquidity.standardized;

    expect(std.verificationTier).toBe('partial');
    expect(std.bankAccountsReconciled).toBe(1);
    expect(std.reconciledCashBalance).toBe(tcbAcc.ledgerClosingBalance);
    // Restricted cash in DEMO_CFO_EXTENSIONS belongs to VCB-01 (unreconciled), not TCB-02
    expect(std.restrictedOnReconciledAccounts).toBe(0);
    expect(std.verifiedAvailableCash).toBe(tcbAcc.ledgerClosingBalance);
    // Under A2 strict 100% reconciliation gate, Potential Investable Cash MUST remain locked
    expect(std.canConcludeInvestableCash).toBe(false);
    expect(std.potentialInvestableCash).toBeNull();
  });

  it('4) Chống cộng trùng Tiền quỹ chi chung: Quỹ đã nằm trong sổ TK Kế toán nên điều chỉnh quỹ trên Waterfall = 0 ₫', () => {
    const res = runAnalytics({ cutoffDateISO: CUTOFF_DEC });
    const std = res.liquidity.standardized;

    expect(std.sharedFundActualCash).toBeGreaterThan(0);
    expect(std.sharedFundAudit.includedInBookCash).toBe(true);
    expect(std.sharedFundAudit.bookAdjustmentAmount).toBe(0);

    const step2 = std.waterfall.find((s) => s.id === 'fund_adjustment');
    expect(step2?.value).toBe(0);
    expect(std.estimatedAvailableCash).toBe(
      Math.max(0, std.bookCashBalance! - std.restrictedCash!),
    );
  });

  it('5) Phân loại Khoản ứng hộ chưa hoàn trả là Nghĩa vụ hoàn trả (không phải tiền hạn chế) và chống trừ hai lần khi đã nằm trong dòng chi dự báo', () => {
    const baseRes = runAnalytics({ cutoffDateISO: CUTOFF_DEC });
    const baseStd = baseRes.liquidity.standardized;
    const totalAdvances = baseStd.unreimbursedAdvances!;
    expect(totalAdvances).toBeGreaterThan(0);

    // Metric #5 classification is 'obligation', NOT 'restriction'
    const advanceMetric = baseStd.metrics.find((m) => m.key === 'unreimbursed_advances');
    expect(advanceMetric?.classification).toBe('obligation');

    // Add an unpaid expense explicitly representing reimbursement of unreimbursed advances
    const reimbursementExpense: ExpenseRecord = {
      id: 'exp-reimb-test',
      code: 'CHI-HOAN-UNG-01',
      entityId: 'KNA-HOLDINGS',
      department: 'Hành chính',
      category: 'Hoàn ứng quỹ chi chung',
      vendor: 'Nhân sự ứng hộ',
      description: 'Chi hoàn ứng hộ chưa bù tháng 12/2026',
      plannedAmount: totalAdvances,
      actualPaidAmount: 0,
      dueDate: '2026-12-18',
      status: 'approved',
      planType: 'planned',
      costBehavior: 'variable',
      sourceRole: 'accounting',
      version: 1,
      updatedAt: '2026-12-11T09:00:00+07:00',
    };

    const dedupRes = runAnalytics({
      cutoffDateISO: CUTOFF_DEC,
      expenses: [...DEMO_EXPENSES, reimbursementExpense],
    });
    const dedupStd = dedupRes.liquidity.standardized;

    expect(dedupStd.unreimbursedAdvancesControl.hasDoubleCountGuardTriggered).toBe(true);
    expect(dedupStd.unreimbursedAdvancesControl.alreadyInProjectedOutflows).toBe(totalAdvances);
    expect(dedupStd.unreimbursedAdvancesControl.incrementalObligation).toBe(0);
  });

  it('6) Chế độ Dữ liệu thực khi thiếu hoàn toàn dữ liệu nguồn: toàn bộ chỉ số trả về null ("Chưa đủ dữ liệu"), tuyệt đối không mặc định 0 ₫', () => {
    const emptyBundle = createEmptyCfoExtensionBundle('live_not_configured');
    const res = runAnalytics({
      cutoffDateISO: CUTOFF_NOV,
      bankAccounts: [],
      bankStatementCheckpoints: [],
      transactions: [],
      expenses: [],
      openingBalanceAmount: 0,
      cfoExtensions: emptyBundle,
      cfoSafetyBufferAmount: null,
    });
    const std = res.liquidity.standardized;

    expect(std.verificationTier).toBe('insufficient_data');
    expect(std.bookCashBalance).toBeNull();
    expect(std.reconciledCashBalance).toBeNull();
    expect(std.restrictedCash).toBeNull();
    expect(std.sharedFundActualCash).toBeNull();
    expect(std.unreimbursedAdvances).toBeNull();
    expect(std.estimatedAvailableCash).toBeNull();
    expect(std.verifiedAvailableCash).toBeNull();
    expect(std.potentialInvestableCash).toBeNull();

    for (const metric of std.metrics) {
      expect(metric.value).toBeNull();
      expect(formatLiquidityMetricValue(metric.value)).toBe('Chưa đủ dữ liệu');
    }
  });
});
