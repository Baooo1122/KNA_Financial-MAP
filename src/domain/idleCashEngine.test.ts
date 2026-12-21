import { describe, expect, it } from 'vitest';
import {
  computeCfoMasterAnalytics,
  createEmptyCfoExtensionBundle,
  type CfoSheetExtensionBundle,
} from './cfoExtensions.ts';
import { DEMO_WORKSPACE } from './demoData.ts';
import {
  IDLE_CASH_DECISION_DISCLAIMER,
  IDLE_CASH_INELIGIBLE_MESSAGE,
  type IdleCashPolicyConfig,
} from './idleCashEngine.ts';
import type {
  BankAccountRecord,
  BankStatementCheckpoint,
  ExpenseRecord,
  WorkspaceConfig,
} from './types.ts';

const CUTOFF = '2026-12-01';

const TWO_ENTITY_WORKSPACE: WorkspaceConfig = {
  ...DEMO_WORKSPACE,
  openingBalanceAmount: 0,
  openingBalanceDate: '2026-11-01',
  entities: [
    { id: 'ENT-A', code: 'ENT-A', name: 'KNA Holdings', shortName: 'Holdings', taxCode: '0101000001' },
    { id: 'ENT-B', code: 'ENT-B', name: 'KNA Trading', shortName: 'Trading', taxCode: '0101000002' },
  ],
};

function makeBankAccount(
  id: string,
  entityId: string,
  accountCode: string,
  openingBalance: number,
): BankAccountRecord {
  return {
    id,
    entityId,
    accountCode,
    bankName: 'Vietcombank',
    accountNumber: `001-${id}`,
    openingBalance,
    openingBalanceDate: '2026-11-01',
  };
}

function makeReconciledCheckpoint(acc: BankAccountRecord): BankStatementCheckpoint {
  return {
    id: `${acc.id}__2026-12`,
    accountId: acc.id,
    accountCode: acc.accountCode,
    entityId: acc.entityId,
    monthKey: '2026-12',
    statementDate: CUTOFF,
    bankClosingBalance: acc.openingBalance,
    sourceLabel: 'Sao kê 01/12/2026',
    recordedByUid: 'admin',
    recordedByEmail: 'anhanknguyen05@gmail.com',
    updatedAt: '2026-12-01T09:00:00+07:00',
  };
}

function makeExpense(params: {
  id: string;
  entityId: string;
  category: string;
  description: string;
  plannedAmount: number;
  dueDate: string;
}): ExpenseRecord {
  return {
    id: params.id,
    code: params.id.toUpperCase(),
    entityId: params.entityId,
    department: 'Vận hành',
    category: params.category,
    vendor: 'NCC Chuẩn',
    description: params.description,
    plannedAmount: params.plannedAmount,
    actualPaidAmount: 0,
    dueDate: params.dueDate,
    status: 'approved',
    planType: 'planned',
    costBehavior: 'fixed',
    sourceRole: 'accounting',
    version: 1,
    updatedAt: '2026-12-01T08:00:00+07:00',
  };
}

function makeCleanBundle(overrides?: Partial<CfoSheetExtensionBundle>): CfoSheetExtensionBundle {
  return {
    ...createEmptyCfoExtensionBundle('demo'),
    ...overrides,
  };
}

describe('PHẦN A2 (P0) — Bộ máy xác định tiền nhàn rỗi (Potential Investable Cash)', () => {
  it('1) Công thức chuẩn MAX(0, MIN_{t=1..H}(Khả dụng_t - Đệm_t)): bắt đúng tuần nút thắt, nhạy theo kỳ hạn (4T vs 8T vs 13T) và hệ số thanh khoản tài sản', () => {
    const accA = makeBankAccount('acc-a', 'ENT-A', 'VCB-A', 2_000_000_000);
    // Expense in Week 6 (2027-01-08) of 900M -> creates a sharp dip in Week 6!
    const expWeek6 = makeExpense({
      id: 'exp-w6',
      entityId: 'ENT-A',
      category: 'Thanh toán thiết bị',
      description: 'Đợt thanh toán lớn tuần 6',
      plannedAmount: 900_000_000,
      dueDate: '2027-01-08',
    });
    const cleanBundle = makeCleanBundle({
      restrictedCashItems: [
        {
          id: 'rc-1',
          entityId: 'ENT-A',
          accountCode: 'VCB-A',
          label: 'Ký quỹ bảo lãnh',
          amount: 200_000_000,
        },
      ],
    });

    const runWithPolicy = (policy: Partial<IdleCashPolicyConfig>) =>
      computeCfoMasterAnalytics({
        workspace: TWO_ENTITY_WORKSPACE,
        contracts: [],
        expenses: [expWeek6],
        bankAccounts: [accA],
        bankStatementCheckpoints: [makeReconciledCheckpoint(accA)],
        transactions: [],
        receiptAllocations: [],
        investments: [],
        investmentCashflows: [],
        overdueAssessments: [],
        cfoExtensions: cleanBundle,
        entityFilter: 'ENT-A',
        referenceDateISO: CUTOFF,
        cutoffDateISO: CUTOFF,
        selectedYear: 2026,
        idleCashPolicy: {
          horizonWeeks: 4,
          assetLiquidityTier: 'liquid_t0',
          dynamicBufferWeeks: 2,
          cfoSafetyBufferAmount: 300_000_000,
          ...policy,
        },
      });

    // Horizon 4 weeks (does NOT include Week 6 dip of 900M; Week 1-4 available = 2.0B - 0.2B = 1.8B)
    const res4w = runWithPolicy({ horizonWeeks: 4, assetLiquidityTier: 'liquid_t0', dynamicBufferWeeks: 2 });
    const a2_4w = res4w.forecastComparison.idleCashAssessment;
    expect(a2_4w.isEligible).toBe(true);
    expect(a2_4w.effectiveHorizonWeeks).toBe(4);
    // Week 4 has rolling 2w outflow = 0 (W4 & W5 have 0 outflow) -> buffer = MAX(300M, 0) = 300M -> headroom = 1.8B - 0.3B = 1.5B
    expect(a2_4w.potentialInvestableCash).toBe(1_500_000_000);

    // Horizon 8 weeks (includes Week 6 900M outflow -> available drops to 900M; rolling 2w at W5/W6 = 900M > 300M CFO floor!)
    const res8w = runWithPolicy({ horizonWeeks: 8, assetLiquidityTier: 'liquid_t0', dynamicBufferWeeks: 2 });
    const a2_8w = res8w.forecastComparison.idleCashAssessment;
    expect(a2_8w.isEligible).toBe(true);
    expect(a2_8w.potentialInvestableCash).toBeLessThan(a2_4w.potentialInvestableCash!);
    // At Week 6: available = 900M, rolling 2w = 900M -> headroom = 0!
    expect(a2_8w.potentialInvestableCash).toBe(0);
    expect(a2_8w.bottleneckWeekLabel).toBe('Tuần 6');

    // Asset liquidity tier multiplier: short_term_1m (1.1x) lowers investable cash vs liquid_t0 (1.0x)
    const res4wShortTerm = runWithPolicy({
      horizonWeeks: 4,
      assetLiquidityTier: 'short_term_1m',
      dynamicBufferWeeks: 2,
    });
    expect(res4wShortTerm.forecastComparison.idleCashAssessment.potentialInvestableCash).toBe(
      1_800_000_000 - Math.round(300_000_000 * 1.1),
    );

    // Locked 3m tier forces effectiveHorizonWeeks = 13 even if user selected 4 weeks
    const resLocked3m = runWithPolicy({
      horizonWeeks: 4,
      assetLiquidityTier: 'locked_term_3m',
      dynamicBufferWeeks: 2,
    });
    expect(resLocked3m.forecastComparison.idleCashAssessment.effectiveHorizonWeeks).toBe(13);
    expect(resLocked3m.forecastComparison.idleCashAssessment.potentialInvestableCash).toBe(0);
  });

  it('2) Đệm an toàn biến thiên từng tuần = MAX(Đệm CFO nhập, Chi trượt N tuần) × hệ số thanh khoản', () => {
    const accA = makeBankAccount('acc-a', 'ENT-A', 'VCB-A', 3_000_000_000);
    const expPeak = makeExpense({
      id: 'exp-peak',
      entityId: 'ENT-A',
      category: 'Lương thưởng Tết',
      description: 'Chi trả tuần 3',
      plannedAmount: 700_000_000,
      dueDate: '2026-12-18', // Week 3
    });

    const res = computeCfoMasterAnalytics({
      workspace: TWO_ENTITY_WORKSPACE,
      contracts: [],
      expenses: [expPeak],
      bankAccounts: [accA],
      bankStatementCheckpoints: [makeReconciledCheckpoint(accA)],
      transactions: [],
      receiptAllocations: [],
      investments: [],
      investmentCashflows: [],
      overdueAssessments: [],
      cfoExtensions: makeCleanBundle(),
      entityFilter: 'ENT-A',
      referenceDateISO: CUTOFF,
      cutoffDateISO: CUTOFF,
      selectedYear: 2026,
      idleCashPolicy: {
        horizonWeeks: 8,
        assetLiquidityTier: 'liquid_t0',
        dynamicBufferWeeks: 4,
        cfoSafetyBufferAmount: 250_000_000, // Smaller than peak rolling 4w outflow (700M)
      },
    });

    const weekly = res.forecastComparison.idleCashAssessment.weeklySeries;
    // Week 1 includes Week 3 (700M) inside its 4-week rolling window -> buffer must dynamically rise to 700M > 250M
    expect(weekly[0].rollingOutflowBuffer).toBe(700_000_000);
    expect(weekly[0].weeklySafetyBuffer).toBe(700_000_000);
    // Week 5 has no upcoming expenses in W5..W8 (only small tail avg padding) -> CFO floor 250M protects it
    expect(weekly[4].weeklySafetyBuffer).toBe(250_000_000);
  });

  it('3) Độc lập theo từng pháp nhân (KHÔNG bù trừ chéo): Pháp nhân A thặng dư + Pháp nhân B thiếu hụt → Hợp nhất CHỈ cộng phần của A, không lấy tiền A bù B', () => {
    const accA = makeBankAccount('acc-a', 'ENT-A', 'VCB-A', 3_000_000_000);
    const accB = makeBankAccount('acc-b', 'ENT-B', 'TCB-B', 200_000_000);
    // Entity B has a 600M upcoming payment in Week 2 -> goes deeply negative (-400M)
    const expB = makeExpense({
      id: 'exp-b',
      entityId: 'ENT-B',
      category: 'Nhập hàng',
      description: 'Thanh toán lô hàng ENT-B',
      plannedAmount: 600_000_000,
      dueDate: '2026-12-10', // Week 2
    });

    const res = computeCfoMasterAnalytics({
      workspace: TWO_ENTITY_WORKSPACE,
      contracts: [],
      expenses: [expB],
      bankAccounts: [accA, accB],
      bankStatementCheckpoints: [makeReconciledCheckpoint(accA), makeReconciledCheckpoint(accB)],
      transactions: [],
      receiptAllocations: [],
      investments: [],
      investmentCashflows: [],
      overdueAssessments: [],
      cfoExtensions: makeCleanBundle(),
      entityFilter: 'ALL',
      referenceDateISO: CUTOFF,
      cutoffDateISO: CUTOFF,
      selectedYear: 2026,
      idleCashPolicy: {
        horizonWeeks: 4,
        assetLiquidityTier: 'liquid_t0',
        dynamicBufferWeeks: 2,
        cfoSafetyBufferAmount: 0, // Pure dynamic buffer
      },
    });

    const a2 = res.forecastComparison.idleCashAssessment;
    expect(a2.isEligible).toBe(true);
    expect(a2.entityEvaluations.length).toBe(2);

    const evalA = a2.entityEvaluations.find((e) => e.entityId === 'ENT-A')!;
    const evalB = a2.entityEvaluations.find((e) => e.entityId === 'ENT-B')!;

    expect(evalA.potentialInvestableCash).toBe(3_000_000_000);
    expect(evalB.minNetHeadroom).toBeLessThan(0);
    expect(evalB.potentialInvestableCash).toBe(0);
    // Consolidated MUST equal Entity A's eligible portion ONLY (3B), NOT netted down to 2.0B–2.6B
    expect(a2.potentialInvestableCash).toBe(3_000_000_000);
    expect(a2.deficitEntitiesWarning).toContain('Trading');
  });

  it('4) Chống tính trùng: Chi cam kết trùng danh mục chi kế toán, khoản hoàn ứng đã nằm trong dòng chi dự báo và nhu cầu cấp quỹ nội bộ KHÔNG bị trừ hai lần', () => {
    const accA = makeBankAccount('acc-a', 'ENT-A', 'VCB-A', 2_000_000_000);
    const expReimb = makeExpense({
      id: 'exp-reimb',
      entityId: 'ENT-A',
      category: 'Hoàn ứng quỹ chi chung',
      description: 'Hoàn ứng nhân sự tháng 12',
      plannedAmount: 100_000_000,
      dueDate: '2026-12-05', // Week 1
    });
    const expAdmin = makeExpense({
      id: 'exp-admin',
      entityId: 'ENT-A',
      category: 'Hành chính văn phòng',
      description: 'Chi văn phòng định kỳ',
      plannedAmount: 150_000_000,
      dueDate: '2026-12-05', // Week 1
    });

    const bundle = makeCleanBundle({
      fundHandovers: [
        {
          id: 'fh-1',
          sourceKey: 'QCC-01',
          entityId: 'ENT-A',
          date: '2026-12-01',
          fundMovementType: 'ung_ho',
          category: 'Tiếp khách',
          voucherCode: 'UH-01',
          description: 'Nhân sự ứng hộ 100tr (đã có lệnh hoàn ứng trong Kế toán)',
          amount: 100_000_000,
          grossInflow: 0,
          grossOutflow: 100_000_000,
          reimbursed: false,
          verificationStatus: 'verified',
        },
      ],
      fundPlans: [
        {
          id: 'fp-dup',
          entityId: 'ENT-A',
          monthKey: '2026-12',
          category: 'Hành chính văn phòng', // Same category already in expAdmin!
          approvedBudget: 200_000_000,
          actualSpent: 0,
          committedPlanned: 150_000_000,
          expectedSpendDate: '2026-12-05',
          status: 'approved',
        },
      ],
    });

    const res = computeCfoMasterAnalytics({
      workspace: TWO_ENTITY_WORKSPACE,
      contracts: [],
      expenses: [expReimb, expAdmin],
      bankAccounts: [accA],
      bankStatementCheckpoints: [makeReconciledCheckpoint(accA)],
      transactions: [],
      receiptAllocations: [],
      investments: [],
      investmentCashflows: [],
      overdueAssessments: [],
      cfoExtensions: bundle,
      entityFilter: 'ENT-A',
      referenceDateISO: CUTOFF,
      cutoffDateISO: CUTOFF,
      selectedYear: 2026,
      sharedFundIncludedInBookCash: true,
      idleCashPolicy: {
        horizonWeeks: 4,
        assetLiquidityTier: 'liquid_t0',
        dynamicBufferWeeks: 2,
        cfoSafetyBufferAmount: 0,
      },
    });

    const evalA = res.forecastComparison.idleCashAssessment.entityEvaluations[0];
    // Duplicate committed fund plan (150M) and already-projected reimbursement (100M) must both deduplicate to 0!
    expect(evalA.nonDuplicatedCommittedFundOutflow).toBe(0);
    expect(evalA.incrementalUnreimbursedAdvances).toBe(0);
    // Available cash after Week 1 = 2,000M - 100M - 150M = 1,750M (NOT double-deducted to 1,500M!)
    expect(evalA.weeklySeries[0].forecastAvailableCash).toBe(1_750_000_000);
  });

  it('5) Khóa cứng khi chưa đối chiếu đủ 100% tài khoản (1/2 TK): trả về null + đúng thông điệp bắt buộc', () => {
    const accA = makeBankAccount('acc-a', 'ENT-A', 'VCB-A', 2_000_000_000);
    const accB = makeBankAccount('acc-b', 'ENT-B', 'TCB-B', 1_500_000_000);

    const res = computeCfoMasterAnalytics({
      workspace: TWO_ENTITY_WORKSPACE,
      contracts: [],
      expenses: [],
      bankAccounts: [accA, accB],
      // Only 1 of 2 accounts reconciled!
      bankStatementCheckpoints: [makeReconciledCheckpoint(accA)],
      transactions: [],
      receiptAllocations: [],
      investments: [],
      investmentCashflows: [],
      overdueAssessments: [],
      cfoExtensions: makeCleanBundle(),
      entityFilter: 'ALL',
      referenceDateISO: CUTOFF,
      cutoffDateISO: CUTOFF,
      selectedYear: 2026,
      idleCashPolicy: {
        horizonWeeks: 8,
        assetLiquidityTier: 'liquid_t0',
        dynamicBufferWeeks: 4,
        cfoSafetyBufferAmount: 200_000_000,
      },
    });

    const a2 = res.forecastComparison.idleCashAssessment;
    expect(a2.isEligible).toBe(false);
    expect(a2.isBankFullyReconciled).toBe(false);
    expect(a2.potentialInvestableCash).toBeNull();
    expect(a2.blockedMessage).toBe(IDLE_CASH_INELIGIBLE_MESSAGE);
    expect(a2.disclaimer).toBe(IDLE_CASH_DECISION_DISCLAIMER);
  });

  it('6) Khóa cứng khi đã đối chiếu 100% tài khoản NHƯNG vẫn còn cảnh báo kiểm soát mức cao (ví dụ: chi chưa duyệt)', () => {
    const accA = makeBankAccount('acc-a', 'ENT-A', 'VCB-A', 2_500_000_000);
    const bundleWithHighAlert = makeCleanBundle({
      expenseAllocations: [
        {
          id: 'ea-unapproved',
          entityId: 'ENT-A',
          statementCode: 'VCB-OUT-01',
          transactionAmount: 100_000_000,
          expenseCode: 'CP-01',
          obligationAmount: 100_000_000,
          allocatedAmount: 100_000_000,
          paymentDate: '2026-12-01',
          approvedBeforePayment: false, // Triggers high-severity 'unapproved_payment' alert!
        },
      ],
    });

    const res = computeCfoMasterAnalytics({
      workspace: TWO_ENTITY_WORKSPACE,
      contracts: [],
      expenses: [],
      bankAccounts: [accA],
      bankStatementCheckpoints: [makeReconciledCheckpoint(accA)],
      transactions: [],
      receiptAllocations: [],
      investments: [],
      investmentCashflows: [],
      overdueAssessments: [],
      cfoExtensions: bundleWithHighAlert,
      entityFilter: 'ENT-A',
      referenceDateISO: CUTOFF,
      cutoffDateISO: CUTOFF,
      selectedYear: 2026,
      idleCashPolicy: {
        horizonWeeks: 8,
        assetLiquidityTier: 'liquid_t0',
        dynamicBufferWeeks: 4,
        cfoSafetyBufferAmount: 200_000_000,
      },
    });

    const a2 = res.forecastComparison.idleCashAssessment;
    expect(a2.isBankFullyReconciled).toBe(true);
    expect(a2.materialDiscrepancyCount).toBeGreaterThan(0);
    expect(a2.isEligible).toBe(false);
    expect(a2.potentialInvestableCash).toBeNull();
    expect(a2.blockedMessage).toBe(IDLE_CASH_INELIGIBLE_MESSAGE);
    expect(res.liquidity.standardized.potentialInvestableCash).toBeNull();
    expect(res.liquidity.standardized.canConcludeInvestableCash).toBe(false);
  });

  it('7) Đồng bộ 100% Single Source of Truth giữa A1 (Metric #8 & Waterfall Bước 6) và A2 (Idle Cash Assessment & Window) + luôn có tuyên bố miễn trừ trách nhiệm', () => {
    const accA = makeBankAccount('acc-a', 'ENT-A', 'VCB-A', 2_200_000_000);
    const res = computeCfoMasterAnalytics({
      workspace: TWO_ENTITY_WORKSPACE,
      contracts: [],
      expenses: [],
      bankAccounts: [accA],
      bankStatementCheckpoints: [makeReconciledCheckpoint(accA)],
      transactions: [],
      receiptAllocations: [],
      investments: [],
      investmentCashflows: [],
      overdueAssessments: [],
      cfoExtensions: makeCleanBundle(),
      entityFilter: 'ENT-A',
      referenceDateISO: CUTOFF,
      cutoffDateISO: CUTOFF,
      selectedYear: 2026,
      idleCashPolicy: {
        horizonWeeks: 8,
        assetLiquidityTier: 'short_term_1m',
        dynamicBufferWeeks: 4,
        cfoSafetyBufferAmount: 500_000_000,
      },
    });

    const std = res.liquidity.standardized;
    const a2 = res.forecastComparison.idleCashAssessment;
    const win = res.forecastComparison.idleCashWindow;
    const step6 = std.waterfall.find((s) => s.id === 'usable_liquidity');
    const metric8 = std.metrics.find((m) => m.key === 'potential_investable_cash');

    // Exact match: 2,200M - round(500M * 1.1) = 1,650M
    expect(a2.potentialInvestableCash).toBe(1_650_000_000);
    expect(std.potentialInvestableCash).toBe(a2.potentialInvestableCash);
    expect(res.liquidity.potentialInvestableCash).toBe(a2.potentialInvestableCash);
    expect(win.deployableAmount).toBe(a2.potentialInvestableCash);
    expect(step6?.value).toBe(a2.potentialInvestableCash);
    expect(metric8?.value).toBe(a2.potentialInvestableCash);

    // Mandatory disclaimer always present across A1 & A2
    expect(a2.disclaimer).toBe(IDLE_CASH_DECISION_DISCLAIMER);
    expect(win.disclaimer).toBe(IDLE_CASH_DECISION_DISCLAIMER);
    expect(std.idleCashDisclaimer).toBe(IDLE_CASH_DECISION_DISCLAIMER);
  });
});
