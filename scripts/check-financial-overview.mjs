import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeCashFlowBridgeFromNineTab,
  computeCashSourceAnalysis,
  computeRenewalRiskBuckets,
  evaluateMonthlyBctcStatements,
  evaluateRecurringCoverage,
  normalizeRecurringContractMrr,
  parseNineTabBankTransactionsMatrix,
  parseNineTabMonthlyBctcMatrix,
  parseSheetNumericCell,
  parseSheetSerialDate,
  resolveRbacDataScope,
  resolveSheetColumns,
} from '../src/domain/financialOverview.ts';

const ENTITIES = [
  { id: 'KNA-H', code: 'KNA-H', name: 'KNA Holdings', shortName: 'KNA Holdings', taxCode: '0101' },
  { id: 'KNA-T', code: 'KNA-T', name: 'KNA Trading', shortName: 'KNA Trading', taxCode: '0102' },
];

test('CA A: Cash Flow Bridge chong cong trung Ngan hang -> Quy (50tr) + chi Quy (35tr) = 35tr chi ngoai & tach ung ho', () => {
  const bridge = computeCashFlowBridgeFromNineTab({
    monthKey: '2026-11',
    referenceDateISO: '2026-12-11',
    allowedEntityIds: ['KNA-H'],
    cashBalances: [
      {
        rowNumber: 8,
        monthKey: '2026-11',
        accountCode: 'VCB-01',
        entityId: 'KNA-H',
        currency: 'VND',
        openingBalance: 1_000_000_000,
        closingBalance: 950_000_000, // -50M chuyển nạp quỹ
        restrictedCash: 0,
        verifiedAvailableCash: 950_000_000,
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
        entityId: 'KNA-H',
        openingBookCash: 20_000_000,
        openingPersonalAdvance: 0,
        closingBookCash: 35_000_000, // +50M nạp - 35M chi = +15M -> 35M
        closingPersonalAdvance: 10_000_000, // ứng hộ chưa hoàn ứng (tách riêng!)
        actualCashVariance: 0,
        advanceVariance: 0,
        confirmed: true,
        controlStatus: 'Khớp',
      },
    ],
    bankTransactions: [
      {
        rowNumber: 8,
        date: '2026-11-05',
        accountCode: 'VCB-01',
        statementCode: 'SK-001',
        direction: 'outflow',
        flowGroup: 'Nạp quỹ chi chung',
        amount: 50_000_000,
        entityId: 'KNA-H',
        statementKey: 'KEY-TOPUP-50M',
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
        date: '2026-11-05',
        fundTxCode: 'Q-001',
        txType: 'Nạp quỹ từ ngân hàng',
        expenseGroup: 'Nội bộ',
        amount: 50_000_000,
        fixedId: 'FID-1',
        paymentSource: 'Ngân hàng',
        counterStatementKey: 'KEY-TOPUP-50M',
        beneficiaryUnit: 'Quỹ chung',
        originalTxId: '',
        voucherConfirmed: true,
        txControl: 'Đủ điều kiện',
        fundCashDelta: 50_000_000,
        personalAdvanceDelta: 0,
        netExpense: 0,
        entityId: 'KNA-H',
        isEligible: true,
      },
      {
        rowNumber: 9,
        date: '2026-11-12',
        fundTxCode: 'Q-002',
        txType: 'Chi vận hành',
        expenseGroup: 'Văn phòng phẩm',
        amount: 35_000_000,
        fixedId: 'FID-2',
        paymentSource: 'Tiền quỹ',
        counterStatementKey: '',
        beneficiaryUnit: 'KNA Holdings',
        originalTxId: '',
        voucherConfirmed: true,
        txControl: 'Đủ điều kiện',
        fundCashDelta: -35_000_000,
        personalAdvanceDelta: 0,
        netExpense: 35_000_000,
        entityId: 'KNA-H',
        isEligible: true,
      },
      {
        rowNumber: 10,
        date: '2026-11-18',
        fundTxCode: 'Q-003',
        txType: 'Chi ứng hộ cá nhân',
        expenseGroup: 'Tiếp khách',
        amount: 10_000_000,
        fixedId: 'FID-3',
        paymentSource: 'Cá nhân ứng hộ',
        counterStatementKey: '',
        beneficiaryUnit: 'KNA Holdings',
        originalTxId: '',
        voucherConfirmed: true,
        txControl: 'Đủ điều kiện',
        fundCashDelta: 0,
        personalAdvanceDelta: 10_000_000,
        netExpense: 10_000_000,
        entityId: 'KNA-H',
        isEligible: true,
      },
    ],
  });

  // Chi thực ra bên ngoài = 35tr (KHÔNG phải 85tr hay 95tr!)
  assert.equal(bridge.operatingOutflowBank, 0);
  assert.equal(bridge.operatingOutflowFund, 35_000_000);
  assert.equal(bridge.eliminatedBankToFundTransfer, 50_000_000);
  assert.equal(bridge.operatingNet, -35_000_000);
  assert.equal(bridge.openingTotalCash, 1_020_000_000);
  assert.equal(bridge.computedClosingCash, 985_000_000);
  assert.equal(bridge.actualClosingTotalCash, 985_000_000);
  assert.equal(bridge.varianceAmount, 0);
  assert.equal(bridge.unreimbursedPersonalAdvance, 10_000_000);
  assert.equal(bridge.reconciliationStatus, 'verified');
});

test('CA B: Phan bo da hop dong (du vao Chua ghep) & cach ly vuot muc phan bo khong vuot tien ngan hang', () => {
  const contractsByCode = new Map([
    [
      'HD-01',
      {
        contractCode: 'HD-01',
        customerCode: 'KH-01',
        customerName: 'Alpha',
        entityId: 'KNA-H',
        contractType: 'project',
        serviceGroup: 'Pháp lý',
        serviceDetail: 'Tư vấn pháp chế',
      },
    ],
    [
      'HD-02',
      {
        contractCode: 'HD-02',
        customerCode: 'KH-02',
        customerName: 'Beta',
        entityId: 'KNA-H',
        contractType: 'recurring',
        serviceGroup: 'Thuế',
        serviceDetail: 'Tư vấn thuế',
      },
    ],
  ]);

  const entitiesById = new Map(ENTITIES.map((e) => [e.id, e]));

  // 1) Phân bổ 60tr + 30tr trên giao dịch 100tr -> dư 10tr vào "Chưa ghép" trong mẫu số
  const partialRes = computeCashSourceAnalysis({
    dimension: 'service_group',
    monthKey: '2026-11',
    prevMonthKey: '2026-10',
    bankInflows: [{ statementKey: 'SK-100M', date: '2026-11-10', entityId: 'KNA-H', amount: 100_000_000 }],
    receiptAllocations: [
      { statementKey: 'SK-100M', date: '2026-11-10', entityId: 'KNA-H', contractCode: 'HD-01', amount: 60_000_000 },
      { statementKey: 'SK-100M', date: '2026-11-10', entityId: 'KNA-H', contractCode: 'HD-02', amount: 30_000_000 },
    ],
    contractsByCode,
    entitiesById,
  });

  assert.equal(partialRes.totalNetInflow, 100_000_000);
  assert.equal(partialRes.unallocatedCashAmount, 10_000_000);
  assert.equal(partialRes.overAllocatedStatements.length, 0);
  const sumShare = partialRes.buckets.reduce((s, b) => s + b.sharePct, 0);
  assert.ok(Math.abs(sumShare - 100) < 0.001);

  // 2) Phân bổ vượt mức 70tr + 50tr = 120tr > 100tr -> Cách ly lỗi, tổng nguồn thu giữ đúng 100tr!
  const overRes = computeCashSourceAnalysis({
    dimension: 'service_group',
    monthKey: '2026-11',
    prevMonthKey: '2026-10',
    bankInflows: [{ statementKey: 'SK-100M', date: '2026-11-10', entityId: 'KNA-H', amount: 100_000_000 }],
    receiptAllocations: [
      { statementKey: 'SK-100M', date: '2026-11-10', entityId: 'KNA-H', contractCode: 'HD-01', amount: 70_000_000 },
      { statementKey: 'SK-100M', date: '2026-11-10', entityId: 'KNA-H', contractCode: 'HD-02', amount: 50_000_000 },
    ],
    contractsByCode,
    entitiesById,
  });

  assert.equal(overRes.overAllocatedStatements.length, 1);
  assert.equal(overRes.overAllocatedStatements[0].excessAmount, 20_000_000);
  assert.equal(overRes.totalNetInflow, 100_000_000);
  const bucketSum = overRes.buckets.reduce((s, b) => s + b.netAmount, 0);
  assert.equal(bucketSum, 100_000_000);
});

test('CA C: Recurring Coverage chan tinh ty le khi con chi phi Hon hop/Chua phan loai & chuan hoa MRR', () => {
  assert.equal(normalizeRecurringContractMrr(60_000_000, 'Hằng tháng'), 60_000_000);
  assert.equal(normalizeRecurringContractMrr(90_000_000, 'Hằng quý'), 30_000_000);
  assert.equal(normalizeRecurringContractMrr(120_000_000, 'Nửa năm'), 20_000_000);
  assert.equal(normalizeRecurringContractMrr(240_000_000, 'Hằng năm'), 20_000_000);

  const mixedRes = evaluateRecurringCoverage({
    mrr: 100_000_000,
    expensesInMonth: [
      { code: 'CP-1', costNature: 'fixed', amount: 80_000_000 },
      { code: 'CP-2', costNature: 'mixed', amount: 40_000_000 },
    ],
    basisLabel: 'Số tiền duyệt',
  });
  assert.equal(mixedRes.hasUnsplitMixedOrUnclassifiedExpenses, true);
  assert.equal(mixedRes.recurringCoverageRatio, null);
  assert.equal(mixedRes.verifiedFixedSubtotal, 80_000_000);

  const cleanRes = evaluateRecurringCoverage({
    mrr: 100_000_000,
    expensesInMonth: [
      { code: 'CP-1', costNature: 'fixed', amount: 125_000_000 },
      { code: 'CP-2', costNature: 'variable', amount: 50_000_000 },
    ],
    basisLabel: 'Số tiền duyệt',
  });
  assert.equal(cleanRes.hasUnsplitMixedOrUnclassifiedExpenses, false);
  assert.equal(cleanRes.recurringCoverageRatio, 0.8);
  assert.equal(cleanRes.recurringCoverageShortfall, 25_000_000);
});

test('CA D: BCTC thang kiem dinh doc lap, cach ly trung (Thang, Phap nhan) & bao ve mau so 0', () => {
  const bctcRes = evaluateMonthlyBctcStatements({
    entities: ENTITIES,
    allowedEntityIds: ['KNA-H', 'KNA-T'],
    selectedMonthKey: '2026-11',
    statements: [
      // Hợp lệ kỳ 2026-10 để tạo bình quân tài sản/VCSH cho KNA-H
      {
        id: 'ok-oct',
        monthKey: '2026-10',
        entityId: 'KNA-H',
        netRevenue: 1_000_000_000,
        costOfGoodsSold: 600_000_000,
        netProfit: 150_000_000,
        ebit: 200_000_000,
        interestExpense: 20_000_000,
        currentAssets: 2_000_000_000,
        nonCurrentAssets: 1_000_000_000,
        currentLiabilities: 1_000_000_000,
        nonCurrentLiabilities: 500_000_000,
        equity: 1_500_000_000,
        operatingCashFlow: 180_000_000,
        capex: 30_000_000,
        autoCheckStatus: 'Khớp',
      },
      // Hợp lệ kỳ 2026-11 với lãi vay = 0 (Interest Coverage phải là null, không crash Infinity!)
      {
        id: 'ok-nov',
        monthKey: '2026-11',
        entityId: 'KNA-H',
        netRevenue: 1_200_000_000,
        costOfGoodsSold: 720_000_000,
        netProfit: 200_000_000,
        ebit: 260_000_000,
        interestExpense: 0,
        currentAssets: 2_400_000_000,
        nonCurrentAssets: 1_000_000_000,
        currentLiabilities: 1_200_000_000,
        nonCurrentLiabilities: 500_000_000,
        equity: 1_700_000_000,
        operatingCashFlow: 250_000_000,
        capex: 50_000_000,
        autoCheckStatus: 'Khớp',
      },
      // Cặp trùng (2026-11, KNA-T) -> PHẢI cách ly CẢ HAI dòng!
      {
        id: 'dup-1',
        monthKey: '2026-11',
        entityId: 'KNA-T',
        netRevenue: 500_000_000,
        costOfGoodsSold: 300_000_000,
        netProfit: 50_000_000,
        ebit: 70_000_000,
        interestExpense: 5_000_000,
        currentAssets: 1_000_000_000,
        nonCurrentAssets: 500_000_000,
        currentLiabilities: 500_000_000,
        nonCurrentLiabilities: 200_000_000,
        equity: 800_000_000,
        operatingCashFlow: 60_000_000,
        capex: 10_000_000,
        autoCheckStatus: 'Khớp',
      },
      {
        id: 'dup-2',
        monthKey: '2026-11',
        entityId: 'KNA-T',
        netRevenue: 520_000_000,
        costOfGoodsSold: 300_000_000,
        netProfit: 60_000_000,
        ebit: 80_000_000,
        interestExpense: 5_000_000,
        currentAssets: 1_000_000_000,
        nonCurrentAssets: 500_000_000,
        currentLiabilities: 500_000_000,
        nonCurrentLiabilities: 200_000_000,
        equity: 800_000_000,
        operatingCashFlow: 65_000_000,
        capex: 10_000_000,
        autoCheckStatus: 'Khớp',
      },
    ],
  });

  assert.equal(bctcRes.entities.length, 1);
  assert.equal(bctcRes.quarantined.length, 2); // Cả hai dòng trùng KNA-T bị cách ly
  const h = bctcRes.entities[0];
  assert.equal(h.grossProfit, 480_000_000);
  assert.equal(h.grossMarginPct, 40);
  assert.equal(h.freeCashFlow, 200_000_000);
  assert.equal(h.currentRatio, 2);
  assert.equal(h.interestCoverage, null); // Lãi vay = 0 -> null
  assert.ok(h.roaPct !== null && h.roePct !== null);
});

test('CA E1: Trung Khoa sao ke cach ly TOAN BO nhom trung (KHONG keep-first)', () => {
  const header = [
    'STT',
    'Ngày tiền vào/ra',
    'Mã tài khoản',
    'Mã giao dịch sao kê',
    'Chiều tiền',
    'Nhóm dòng tiền',
    'Số tiền',
    'Pháp nhân tài khoản',
    'Khóa sao kê',
    'Bản chất CFO áp dụng',
    'Kiểm soát CFO',
    'Dòng tiền ngoài đã xác minh, có dấu',
  ];
  const rows = [
    [], [], [], [], [], [],
    header,
    [1, '2026-11-10', 'VCB-01', 'TX-1', 'Tiền vào', 'Thu HĐ', 100_000_000, 'KNA-H', 'DUP-KEY-01', 'Hoạt động', 'Đủ điều kiện', 100_000_000],
    [2, '2026-11-10', 'VCB-01', 'TX-1', 'Tiền vào', 'Thu HĐ', 100_000_000, 'KNA-H', 'DUP-KEY-01', 'Hoạt động', 'Đủ điều kiện', 100_000_000],
    [3, '2026-11-12', 'VCB-01', 'TX-2', 'Tiền vào', 'Thu HĐ', 50_000_000, 'KNA-H', 'OK-KEY-02', 'Hoạt động', 'Đủ điều kiện', 50_000_000],
  ];

  const parsed = parseNineTabBankTransactionsMatrix(rows, ENTITIES);
  const eligible = parsed.records.filter((r) => r.isEligible);
  assert.equal(eligible.length, 1);
  assert.equal(eligible[0].statementKey, 'OK-KEY-02');
  assert.equal(parsed.issues.filter((i) => i.category === 'duplicate_bank_key').length, 2);
});

test('CA E2: Chuan hoa serial date, tu choi ngay 31/02/2026, phan biet o trong vs 0 vs loi cong thuc', () => {
  // Serial 46023 = 2026-01-01 (1899-12-30 + 46023 days)
  const serial = parseSheetSerialDate(46023);
  assert.equal(serial.kind, 'valid');
  assert.equal(serial.value, '2026-01-01');

  assert.equal(parseSheetSerialDate('31/02/2026').kind, 'invalid');
  assert.equal(parseSheetSerialDate('#REF!').kind, 'formula_error');

  assert.equal(parseSheetNumericCell('').kind, 'empty');
  assert.equal(parseSheetNumericCell(0).kind, 'zero');
  assert.equal(parseSheetNumericCell('#DIV/0!').kind, 'formula_error');
  assert.equal(parseSheetNumericCell('#N/A').value, null);
});

test('CA E3: Phat hien thieu cot bat buoc va trung tieu de cot theo dung File + Tab + Cot', () => {
  const res = resolveSheetColumns(
    ['Mã hợp đồng', 'Khách hàng', 'Mã hợp đồng'],
    [
      { key: 'code', label: 'Mã hợp đồng', aliases: ['mã hợp đồng'], required: true },
      { key: 'entity', label: 'Pháp nhân ký', aliases: ['pháp nhân ký'], required: true },
    ],
    { file: 'KNA_hop_dong', tab: 'Danh mục hợp đồng' },
  );
  assert.equal(res.structureValid, false);
  assert.equal(res.diagnostics.length, 2);
  assert.equal(res.diagnostics[0].issueType, 'duplicate_header');
  assert.equal(res.diagnostics[1].issueType, 'missing_column');
});

test('CA E4: Hoan tra tao net am -> tu chuyen sang bar_fallback & Renewal Risk khong chong lan 0-30/31-60/61-90', () => {
  const contractsByCode = new Map([
    [
      'HD-REF',
      {
        contractCode: 'HD-REF',
        customerCode: 'KH-R1',
        customerName: 'Gamma',
        entityId: 'KNA-H',
        contractType: 'project',
        serviceGroup: 'Pháp lý',
        serviceDetail: 'Tư vấn',
      },
    ],
  ]);
  const entitiesById = new Map(ENTITIES.map((e) => [e.id, e]));
  const refundRes = computeCashSourceAnalysis({
    dimension: 'service_group',
    monthKey: '2026-11',
    prevMonthKey: '2026-10',
    bankInflows: [
      { statementKey: 'SK-1', date: '2026-11-05', entityId: 'KNA-H', amount: 20_000_000 },
      { statementKey: 'SK-2', date: '2026-11-12', entityId: 'KNA-H', amount: -50_000_000 },
    ],
    receiptAllocations: [
      { statementKey: 'SK-1', date: '2026-11-05', entityId: 'KNA-H', contractCode: 'HD-REF', amount: 20_000_000 },
      { statementKey: 'SK-2', date: '2026-11-12', entityId: 'KNA-H', contractCode: 'HD-REF', amount: 50_000_000 },
    ],
    contractsByCode,
    entitiesById,
  });
  assert.equal(refundRes.chartMode, 'bar_fallback');
  assert.equal(refundRes.totalGrossInflow, 20_000_000);
  assert.equal(refundRes.totalRefunds, 50_000_000);
  assert.equal(refundRes.totalNetInflow, -30_000_000);

  const renewal = computeRenewalRiskBuckets({
    referenceDateISO: '2026-12-01',
    contracts: [
      {
        contractCode: 'HD-30',
        customerName: 'A',
        entityId: 'KNA-H',
        contractType: 'recurring',
        endDate: '2026-12-31', // đúng 30 ngày -> nhóm 0_30
        periodicAmount: 20_000_000,
        billingCycle: 'Hằng tháng',
        renewalStatus: 'Chờ đàm phán',
        contractStatus: 'Đang hiệu lực',
      },
      {
        contractCode: 'HD-60',
        customerName: 'B',
        entityId: 'KNA-H',
        contractType: 'recurring',
        endDate: '2027-01-15', // 45 ngày -> nhóm 31_60
        periodicAmount: 30_000_000,
        billingCycle: 'Hằng tháng',
        renewalStatus: 'Chờ đàm phán',
        contractStatus: 'Đang hiệu lực',
      },
      {
        contractCode: 'HD-90',
        customerName: 'C',
        entityId: 'KNA-H',
        contractType: 'recurring',
        endDate: '2027-02-20', // 81 ngày -> nhóm 61_90
        periodicAmount: 40_000_000,
        billingCycle: 'Hằng tháng',
        renewalStatus: 'Chờ đàm phán',
        contractStatus: 'Đang hiệu lực',
      },
    ],
  });
  assert.equal(renewal[0].contractCount, 1);
  assert.equal(renewal[1].contractCount, 1);
  assert.equal(renewal[2].contractCount, 1);
});

test('CA E5: RBAC chan leo thang pham vi khi user hep phap nhan & BCTC doc tu hang 1 tieu de', () => {
  const scope = resolveRbacDataScope({
    user: {
      role: 'department',
      active: true,
      entityScopes: ['KNA-T'],
      departmentScopes: ['Kinh doanh'],
    },
    requestedEntityFilter: 'ALL',
    entities: ENTITIES,
  });
  assert.deepEqual(scope.effectiveEntityIds, ['KNA-T']);
  assert.equal(scope.canViewConsolidated, false);
  assert.equal(scope.isRestrictedScope, true);

  const bctcMatrix = parseNineTabMonthlyBctcMatrix(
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
      ['2026-11', 'KNA-H', 1000, 600, 150, 200, 10, 500, 500, 300, 200, 500, 180, 20, 'Khớp', 'BCTC-11'],
    ],
    ENTITIES,
  );
  assert.equal(bctcMatrix.diagnostics.length, 0);
  assert.equal(bctcMatrix.records.length, 1);
  assert.equal(bctcMatrix.records[0].monthKey, '2026-11');
});
