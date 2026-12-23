import { describe, expect, it } from 'vitest';
import {
  computeCashFlowBridgeFromNineTab,
  computeCashSourceAnalysis,
  computeExecutiveFinancialOverview,
  computeRenewalRiskBuckets,
  evaluateMonthlyBctcStatements,
  evaluateRecurringCoverage,
  parseNineTabBankTransactionsMatrix,
  parseNineTabContractsMatrix,
  parseNineTabExpensesMatrix,
  parseNineTabMonthlyBctcMatrix,
  parseSheetNumericCell,
  parseSheetSerialDate,
  resolveRbacDataScope,
  resolveSheetColumns,
} from './financialOverview.ts';
import {
  DEMO_BANK_ACCOUNTS,
  DEMO_BANK_STATEMENT_CHECKPOINTS,
  DEMO_CONTRACTS,
  DEMO_EXPENSES,
  DEMO_INVESTMENTS,
  DEMO_INVESTMENT_CASHFLOWS,
  DEMO_MONTHLY_BCTC,
  DEMO_OVERDUE_ASSESSMENTS,
  DEMO_RECEIPT_ALLOCATIONS,
  DEMO_REFERENCE_DATE,
  DEMO_TRANSACTIONS,
  DEMO_USERS,
  DEMO_WORKSPACE,
} from './demoData.ts';
import { computeCfoMasterAnalytics, DEMO_CFO_EXTENSIONS } from './cfoExtensions.ts';
import { analyzeReceiptAllocations } from './engine.ts';

describe('Executive Financial Intelligence Engine (TEST 1 – TEST 5)', () => {
  const entities = DEMO_WORKSPACE.entities;

  it('TEST 1 (Ca A): Cash Flow Bridge chong cong trung Ngan hang -> Quy & bao ve doi chieu giua thang', () => {
    const bridge = computeCashFlowBridgeFromNineTab({
      monthKey: '2026-11',
      referenceDateISO: '2026-12-11',
      allowedEntityIds: ['KNA-HOLDINGS'],
      cashBalances: [
        {
          rowNumber: 8,
          monthKey: '2026-11',
          accountCode: 'VCB-01',
          entityId: 'KNA-HOLDINGS',
          currency: 'VND',
          openingBalance: 2_000_000_000,
          closingBalance: 1_950_000_000,
          restrictedCash: 0,
          verifiedAvailableCash: 1_950_000_000,
          reconciliationResult: 'Khớp',
          confirmedBy: 'KT',
          confirmedDate: '2026-12-01',
          accountStatus: 'Đang hoạt động',
          isReconciled: true,
        },
      ],
      fundClosings: [
        {
          rowNumber: 8,
          monthKey: '2026-11',
          entityId: 'KNA-HOLDINGS',
          openingBookCash: 30_000_000,
          openingPersonalAdvance: 0,
          closingBookCash: 45_000_000,
          closingPersonalAdvance: 12_000_000,
          actualCashVariance: 0,
          advanceVariance: 0,
          confirmed: true,
          controlStatus: 'Khớp',
        },
      ],
      bankTransactions: [
        {
          rowNumber: 8,
          date: '2026-11-03',
          accountCode: 'VCB-01',
          statementCode: 'TX-TOPUP',
          direction: 'outflow',
          flowGroup: 'Nạp quỹ chi chung',
          amount: 50_000_000,
          entityId: 'KNA-HOLDINGS',
          statementKey: 'KEY-BANK-50M',
          statementCheck: 'Khớp',
          classificationCheck: 'Hợp lệ',
          cfoNatureApplied: 'internal_transfer',
          counterpartyCheck: 'Đã khớp',
          cfoControl: 'Đủ điều kiện',
          verifiedSignedAmount: 0,
          isEligible: true,
        },
      ],
      fundJournal: [
        {
          rowNumber: 8,
          date: '2026-11-03',
          fundTxCode: 'Q-1',
          txType: 'Nạp quỹ từ ngân hàng',
          expenseGroup: 'Nội bộ',
          amount: 50_000_000,
          fixedId: 'F-1',
          paymentSource: 'Ngân hàng',
          counterStatementKey: 'KEY-BANK-50M',
          beneficiaryUnit: 'Quỹ chung',
          originalTxId: '',
          voucherConfirmed: true,
          txControl: 'Đủ điều kiện',
          fundCashDelta: 50_000_000,
          personalAdvanceDelta: 0,
          netExpense: 0,
          entityId: 'KNA-HOLDINGS',
          isEligible: true,
        },
        {
          rowNumber: 9,
          date: '2026-11-15',
          fundTxCode: 'Q-2',
          txType: 'Chi vận hành',
          expenseGroup: 'Thuê thiết bị',
          amount: 35_000_000,
          fixedId: 'F-2',
          paymentSource: 'Quỹ chi chung',
          counterStatementKey: '',
          beneficiaryUnit: 'KNA Holdings',
          originalTxId: '',
          voucherConfirmed: true,
          txControl: 'Đủ điều kiện',
          fundCashDelta: -35_000_000,
          personalAdvanceDelta: 0,
          netExpense: 35_000_000,
          entityId: 'KNA-HOLDINGS',
          isEligible: true,
        },
      ],
    });

    expect(bridge.operatingOutflowBank).toBe(0);
    expect(bridge.operatingOutflowFund).toBe(35_000_000);
    expect(bridge.eliminatedBankToFundTransfer).toBe(50_000_000);
    expect(bridge.operatingNet).toBe(-35_000_000);
    expect(bridge.varianceAmount).toBe(0);
    expect(bridge.unreimbursedPersonalAdvance).toBe(12_000_000);
    expect(bridge.reconciliationStatus).toBe('verified');

    // Kiểm tra bảo vệ giữa tháng: không so sánh dòng tiền giữa tháng với số dư cuối tháng
    const midMonthBridge = computeCashFlowBridgeFromNineTab({
      monthKey: '2026-12',
      referenceDateISO: '2026-12-11',
      allowedEntityIds: ['KNA-HOLDINGS'],
      cashBalances: [
        {
          rowNumber: 8,
          monthKey: '2026-12',
          accountCode: 'VCB-01',
          entityId: 'KNA-HOLDINGS',
          currency: 'VND',
          openingBalance: 1_950_000_000,
          closingBalance: 2_100_000_000,
          restrictedCash: 0,
          verifiedAvailableCash: 2_100_000_000,
          reconciliationResult: 'Khớp',
          confirmedBy: 'KT',
          confirmedDate: '2026-12-31',
          accountStatus: 'Đang hoạt động',
          isReconciled: true,
        },
      ],
      fundClosings: [],
      bankTransactions: [],
      fundJournal: [],
    });
    expect(midMonthBridge.isPartialMonth).toBe(true);
    expect(midMonthBridge.isMidMonthComparisonBlocked).toBe(true);
    expect(midMonthBridge.varianceAmount).toBeNull();
  });

  it('TEST 2 (Ca B): Phan bo nhieu hop dong tren 1 sao ke, phan du vao Chua ghep & cach ly over-allocation', () => {
    const contractsByCode = new Map([
      [
        'HD-A',
        {
          contractCode: 'HD-A',
          customerCode: 'KH-100',
          customerName: 'Khách hàng A',
          entityId: 'KNA-HOLDINGS',
          contractType: 'project' as const,
          serviceGroup: 'Pháp lý',
          serviceDetail: 'Pháp chế doanh nghiệp',
        },
      ],
      [
        'HD-B',
        {
          contractCode: 'HD-B',
          customerCode: 'KH-200',
          customerName: 'Khách hàng B',
          entityId: 'KNA-HOLDINGS',
          contractType: 'recurring' as const,
          serviceGroup: 'Thuế',
          serviceDetail: 'Tư vấn thuế định kỳ',
        },
      ],
    ]);
    const entitiesById = new Map(entities.map((e) => [e.id, e]));

    const res = computeCashSourceAnalysis({
      dimension: 'service_group',
      monthKey: '2026-11',
      prevMonthKey: '2026-10',
      bankInflows: [
        { statementKey: 'SK-MULTI', date: '2026-11-10', entityId: 'KNA-HOLDINGS', amount: 200_000_000 },
        { statementKey: 'SK-OVER', date: '2026-11-12', entityId: 'KNA-HOLDINGS', amount: 100_000_000 },
      ],
      receiptAllocations: [
        { statementKey: 'SK-MULTI', date: '2026-11-10', entityId: 'KNA-HOLDINGS', contractCode: 'HD-A', amount: 110_000_000 },
        { statementKey: 'SK-MULTI', date: '2026-11-10', entityId: 'KNA-HOLDINGS', contractCode: 'HD-B', amount: 70_000_000 },
        // Over-allocation: 80 + 50 = 130 > 100
        { statementKey: 'SK-OVER', date: '2026-11-12', entityId: 'KNA-HOLDINGS', contractCode: 'HD-A', amount: 80_000_000 },
        { statementKey: 'SK-OVER', date: '2026-11-12', entityId: 'KNA-HOLDINGS', contractCode: 'HD-B', amount: 50_000_000 },
      ],
      contractsByCode,
      entitiesById,
    });

    expect(res.totalNetInflow).toBe(300_000_000);
    expect(res.overAllocatedStatements).toHaveLength(1);
    expect(res.overAllocatedStatements[0].excessAmount).toBe(30_000_000);
    // 20tr dư từ SK-MULTI + 100tr bị cách ly từ SK-OVER = 120tr chưa ghép
    expect(res.unallocatedCashAmount).toBe(120_000_000);
    const totalAcrossBuckets = res.buckets.reduce((s, b) => s + b.netAmount, 0);
    expect(totalAcrossBuckets).toBe(300_000_000);
  });

  it('TEST 3 (Ca C): Recurring Coverage khong mac dinh chi phi dinh ky la co dinh & chan khi con Hon hop', () => {
    const blocked = evaluateRecurringCoverage({
      mrr: 120_000_000,
      expensesInMonth: [
        { code: 'CP-1', costNature: 'fixed', amount: 90_000_000 },
        { code: 'CP-2', costNature: 'unclassified', amount: 30_000_000 },
      ],
      basisLabel: 'Ngân sách duyệt',
    });
    expect(blocked.hasUnsplitMixedOrUnclassifiedExpenses).toBe(true);
    expect(blocked.recurringCoverageRatio).toBeNull();
    expect(blocked.verifiedFixedSubtotal).toBe(90_000_000);

    // Đảm bảo parser Chi đột xuất tách riêng Phòng ban đề nghị (F) và Đơn vị chịu chi phí (AG)
    const adHocParsed = parseNineTabExpensesMatrix(
      [
        [], [], [], [], [], [],
        [
          'STT',
          'Ngày đề nghị',
          'Pháp nhân',
          'Mã khoản chi',
          'Phòng ban đề nghị',
          'Nhóm chi phí',
          'Số tiền duyệt',
          'Tính chất áp dụng tự động',
          'Đơn vị chịu chi phí',
        ],
        [
          1,
          '2026-11-15',
          'KNA-HOLDINGS',
          'DX-001',
          'Phòng Hành chính',
          'Tiếp khách',
          15_000_000,
          'Biến đổi',
          'Dự án AI-01',
        ],
      ],
      entities,
      'chi_dot_xuat',
    );
    expect(adHocParsed.records).toHaveLength(1);
    expect(adHocParsed.records[0].requestingDepartment).toBe('Phòng Hành chính');
    expect(adHocParsed.records[0].costBearingUnit).toBe('Dự án AI-01');
  });

  it('TEST 4 (Ca D): BCTC thang tu choi lech bang can doi, am CapEx/Lai vay, trung ky & chi tinh ROA/ROE khi du binh quan', () => {
    const parsed = parseNineTabMonthlyBctcMatrix(
      [
        [
          'Tháng báo cáo',
          'Pháp nhân',
          'Doanh thu thuần',
          'Giá vốn',
          'Lợi nhuận sau thuế',
          'EBIT',
          'Lãi vay',
          'Tài sản ngắn hạn',
          'Tài sản dài hạn',
          'Nợ ngắn hạn',
          'Nợ dài hạn',
          'Vốn chủ sở hữu',
          'Lưu chuyển tiền thuần hoạt động kinh doanh',
          'Chi mua tài sản cố định',
          'Kiểm tra tự động',
          'Nguồn/chứng từ',
        ],
        // Dòng 2: hợp lệ
        ['2026-11', 'KNA-HOLDINGS', 1000, 600, 150, 200, 20, 600, 400, 300, 200, 500, 180, 30, 'Khớp', 'BCTC-H'],
        // Dòng 3: không cân (Assets 1000 != L+E 900) -> cách ly
        ['2026-11', 'KNA-TRADING', 800, 500, 100, 140, 10, 600, 400, 300, 200, 400, 120, 10, 'Khớp', 'BCTC-T'],
        // Dòng 4: CapEx âm -> cách ly
        ['2026-11', 'KNA-SERVICES', 500, 300, 50, 80, 10, 400, 200, 200, 100, 300, 90, -5, 'Khớp', 'BCTC-S'],
      ],
      entities,
    );
    const evalRes = evaluateMonthlyBctcStatements({
      statements: parsed.records,
      entities,
      allowedEntityIds: entities.map((e) => e.id),
      selectedMonthKey: '2026-11',
    });

    expect(evalRes.entities).toHaveLength(1);
    expect(evalRes.quarantined).toHaveLength(2);
    // Chỉ có 1 tháng -> chưa đủ số dư tháng trước để tính bình quân ROA/ROE
    expect(evalRes.entities[0].roaPct).toBeNull();
    expect(evalRes.entities[0].roePct).toBeNull();
    expect(evalRes.entities[0].freeCashFlow).toBe(150);
    expect(evalRes.entities[0].interestCoverage).toBe(10);
  });

  it('TEST 5 (Ca E): Data quality, tach truong hop dong, RBAC khong leo thang & co lap Demo vs Live', () => {
    // 1) Tách riêng contractType vs serviceGroup và owner vs department
    const contractRes = parseNineTabContractsMatrix(
      [
        [], [], [], [], [], [],
        [
          'STT',
          'Mã hợp đồng',
          'Khách hàng',
          'Pháp nhân ký',
          'Loại hợp đồng',
          'Người phụ trách',
          'Mã khách hàng',
          'Nhóm dịch vụ',
          'Dịch vụ chi tiết',
          'Người phụ trách thu',
        ],
        [
          1,
          'HD-99',
          'Công ty ABC',
          'KNA-HOLDINGS',
          'Định kỳ',
          'Nguyễn Văn A',
          'KH-ABC-01',
          'AI – Công nghệ',
          'Tự động hóa tác vụ AI',
          'Trần Thị B',
        ],
      ],
      entities,
    );
    expect(contractRes.records).toHaveLength(1);
    expect(contractRes.records[0].serviceGroup).toBe('AI – Công nghệ');
    expect(contractRes.records[0].contractType).toBe('recurring');
    expect(contractRes.records[0].owner).toBe('Nguyễn Văn A');
    expect(contractRes.records[0].department).toBe(''); // KHÔNG lấy owner làm phòng ban

    // 2) Live Mode tuyệt đối KHÔNG lấy DEMO_MONTHLY_BCTC kể cả khi truyền vào monthlyBctcRecords
    const allocationAnalysis = analyzeReceiptAllocations({
      transactions: DEMO_TRANSACTIONS,
      allocations: DEMO_RECEIPT_ALLOCATIONS,
      contracts: DEMO_CONTRACTS,
      entityFilter: 'ALL',
      asOfDateISO: DEMO_REFERENCE_DATE,
    });
    const cfoAnalytics = computeCfoMasterAnalytics({
      workspace: DEMO_WORKSPACE,
      contracts: DEMO_CONTRACTS,
      expenses: DEMO_EXPENSES,
      bankAccounts: DEMO_BANK_ACCOUNTS,
      bankStatementCheckpoints: DEMO_BANK_STATEMENT_CHECKPOINTS,
      transactions: DEMO_TRANSACTIONS,
      receiptAllocations: DEMO_RECEIPT_ALLOCATIONS,
      allocationAnalysis,
      investments: DEMO_INVESTMENTS,
      investmentCashflows: DEMO_INVESTMENT_CASHFLOWS,
      overdueAssessments: DEMO_OVERDUE_ASSESSMENTS,
      cfoExtensions: DEMO_CFO_EXTENSIONS,
      entityFilter: 'ALL',
      referenceDateISO: DEMO_REFERENCE_DATE,
      cutoffDateISO: DEMO_REFERENCE_DATE,
      selectedYear: 2026,
      cfoSafetyBufferAmount: 500_000_000,
    });

    const liveOverview = computeExecutiveFinancialOverview({
      mode: 'live',
      user: DEMO_USERS[0],
      entities,
      entityFilter: 'ALL',
      referenceDateISO: DEMO_REFERENCE_DATE,
      nineTabBundle: null,
      contracts: [],
      expenses: [],
      bankAccounts: [],
      bankStatementCheckpoints: [],
      transactions: [],
      receiptAllocations: [],
      investments: [],
      cfoAnalytics,
      cfoSafetyBufferAmount: 500_000_000,
      monthlyBctcRecords: DEMO_MONTHLY_BCTC, // cố tình truyền -> Live Mode phải bỏ qua!
    });
    expect(liveOverview.bctc.status).toBe('no_data');
    expect(liveOverview.bctc.entities).toHaveLength(0);

    // 3) Demo Mode hiển thị đầy đủ 6 KPI, BCTC mẫu & Insights ưu tiên
    const demoOverview = computeExecutiveFinancialOverview({
      mode: 'demo',
      user: DEMO_USERS[0],
      entities,
      entityFilter: 'ALL',
      referenceDateISO: DEMO_REFERENCE_DATE,
      selectedMonthKey: '2026-11',
      nineTabBundle: null,
      contracts: DEMO_CONTRACTS,
      expenses: DEMO_EXPENSES,
      bankAccounts: DEMO_BANK_ACCOUNTS,
      bankStatementCheckpoints: DEMO_BANK_STATEMENT_CHECKPOINTS,
      transactions: DEMO_TRANSACTIONS,
      receiptAllocations: DEMO_RECEIPT_ALLOCATIONS,
      investments: DEMO_INVESTMENTS,
      cfoAnalytics,
      cfoSafetyBufferAmount: 500_000_000,
      monthlyBctcRecords: DEMO_MONTHLY_BCTC,
    });
    expect(demoOverview.kpis).toHaveLength(6);
    expect(demoOverview.bctc.entities.length).toBeGreaterThanOrEqual(1);
    expect(demoOverview.insights.length).toBeGreaterThanOrEqual(2);
    expect(demoOverview.insights.length).toBeLessThanOrEqual(5);

    // 4) RBAC & Duplicate Bank Key & Schema Error sanity
    const rbac = resolveRbacDataScope({
      user: {
        role: 'accounting',
        active: true,
        entityScopes: ['KNA-SERVICES'],
        departmentScopes: [],
      },
      requestedEntityFilter: 'KNA-HOLDINGS',
      entities,
    });
    expect(rbac.effectiveEntityIds).toEqual([]);
    expect(parseSheetSerialDate('31/02/2026').kind).toBe('invalid');
    expect(parseSheetNumericCell('#VALUE!').kind).toBe('formula_error');
    expect(
      resolveSheetColumns(['A', 'A'], [{ key: 'a', label: 'A', aliases: ['a'], required: true }], {
        file: 'F',
        tab: 'T',
      }).structureValid,
    ).toBe(false);
    expect(
      computeRenewalRiskBuckets({ contracts: [], referenceDateISO: '2026-12-11' }).map((b) => b.bucket),
    ).toEqual(['0_30', '31_60', '61_90']);
    expect(
      parseNineTabBankTransactionsMatrix([['no-header']], entities).diagnostics[0].issueType,
    ).toBe('missing_header');
  });
});
