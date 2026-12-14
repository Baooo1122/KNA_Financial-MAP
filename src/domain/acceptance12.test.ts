import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  canUserSelfUpdateProfileKeys,
  resolveEffectiveSessionAccess,
} from './accessControl.ts';
import {
  BOOTSTRAP_ADMIN_EMAIL,
  DEMO_REFERENCE_DATE,
  DEMO_WORKSPACE,
} from './demoData.ts';
import {
  addMonthsISO,
  analyzeReceiptAllocations,
  buildEmailDocId,
  compute13WeekForecast,
  computeCashBalanceBridge,
  computeContractSummary,
  computeEntityCurrentCash,
  computeInternalTransferGroups,
  computeMonthlyReconciliation,
  isDateLocked,
  isDateWithinActiveUnlockWindow,
  isValidCalendarDate,
  parseStrictDateCell,
} from './engine.ts';
import {
  attachUnpublishedSyncNotice,
  computeReportAggregateSnapshot,
  paginateRows,
} from './reportAggregation.ts';
import {
  evaluateLeaseAcquisition,
  evaluatePublishCommit,
} from './syncReliability.ts';
import {
  acquireServerSingleFlight,
  releaseServerSingleFlight,
} from '../server/syncOrchestrator.ts';
import { computeSheetSyncPlan } from '../lib/firestoreStore.ts';
import {
  buildDocIdFromKnaRowId,
  buildSheetChunkRanges,
  mergeSheetRowChunks,
  parseContractsSheetRows,
  parseExpensesSheetRows,
  parseTransactionsAndReceiptsRows,
  type SheetTabSnapshots,
} from '../lib/googleSheetsSync.ts';
import type {
  BankAccountRecord,
  BankStatementCheckpoint,
  ContractRecord,
  ExpenseRecord,
  InvestmentCashflowEvent,
  InvestmentRecord,
  ReceiptAllocationRecord,
  SyncStateRecord,
  TransactionRecord,
  WorkspaceConfig,
} from './types.ts';

const COMPLETE_5_TABS: SheetTabSnapshots = {
  contracts: {
    matched: true,
    tabName: 'Danh mục hợp đồng',
    headerFound: true,
    structureValid: true,
    truncated: false,
    writeBackOk: true,
    complete: true,
  },
  receipts: {
    matched: true,
    tabName: 'Tiền thực nhận',
    headerFound: true,
    structureValid: true,
    truncated: false,
    writeBackOk: true,
    complete: true,
  },
  expenses: {
    matched: true,
    tabName: 'Chi phí',
    headerFound: true,
    structureValid: true,
    truncated: false,
    writeBackOk: true,
    complete: true,
  },
  transactions: {
    matched: true,
    tabName: 'Giao dịch thu chi',
    headerFound: true,
    structureValid: true,
    truncated: false,
    writeBackOk: true,
    complete: true,
  },
  investments: {
    matched: true,
    tabName: 'Đầu tư tài chính',
    headerFound: true,
    structureValid: true,
    truncated: false,
    writeBackOk: true,
    complete: true,
  },
};

const TEST_ACCOUNTS: BankAccountRecord[] = [
  {
    id: 'acc-kna-vcb',
    accountCode: 'VCB-KNA-01',
    entityId: 'KNA-HOLDINGS',
    bankName: 'Vietcombank',
    accountNumber: '0011009998881',
    openingBalance: 1_000_000_000,
    openingBalanceDate: '2026-01-01',
  },
  {
    id: 'acc-trd-tcb',
    accountCode: 'TCB-TRD-01',
    entityId: 'KNA-TRADING',
    bankName: 'Techcombank',
    accountNumber: '1903338889992',
    openingBalance: 500_000_000,
    openingBalanceDate: '2026-01-01',
  },
];

describe('12. Kiểm thử nghiệm thu toàn diện (17 tình huống bắt buộc)', () => {
  it('12.1 Đồng bộ lại cùng dữ liệu Google Sheet không tạo bản ghi trùng và bỏ qua dòng không đổi', () => {
    const contractRows = [
      ['KNA_ROW_ID', 'Pháp nhân', 'Mã hợp đồng', 'Khách hàng', 'Loại hợp đồng', 'Tổng giá trị', 'Ngày đến hạn'],
      ['KNA-HD-A1', 'KNA-HOLDINGS', 'HD-2026-A1', 'Khách hàng Alpha', 'Theo dự án', '250.000.000', '20/12/2026'],
      ['KNA-HD-A2', 'KNA-TRADING', 'HD-2026-A2', 'Khách hàng Beta', 'Theo dự án', '180.000.000', '28/12/2026'],
    ];
    const parsed1 = parseContractsSheetRows(contractRows, DEMO_WORKSPACE.entities);
    expect(parsed1.contracts).toHaveLength(2);
    expect(parsed1.errorRows).toBe(0);

    // Lần đồng bộ 1 vào kho rỗng -> thêm mới 2 bản ghi
    const plan1 = computeSheetSyncPlan({
      sourceSpreadsheetId: 'sheet-acc-12',
      syncBatchId: 'batch-1',
      syncVersion: 1,
      tabSnapshots: COMPLETE_5_TABS,
      closedThroughDate: '2026-11-30',
      incomingContracts: parsed1.contracts,
      existingContracts: [],
      incomingExpenses: [],
      existingExpenses: [],
      incomingTransactions: [],
      existingTransactions: [],
      incomingInvestments: [],
      existingInvestments: [],
    });
    expect(plan1.contractsToUpsert).toHaveLength(2);
    expect(plan1.contractsToDeactivate).toHaveLength(0);

    // Lần đồng bộ 2 với đúng dữ liệu đó -> 0 thêm mới, 0 ghi đè, 0 trùng lặp
    const parsed2 = parseContractsSheetRows(contractRows, DEMO_WORKSPACE.entities);
    const plan2 = computeSheetSyncPlan({
      sourceSpreadsheetId: 'sheet-acc-12',
      syncBatchId: 'batch-2',
      syncVersion: 2,
      tabSnapshots: COMPLETE_5_TABS,
      closedThroughDate: '2026-11-30',
      incomingContracts: parsed2.contracts,
      existingContracts: plan1.contractsToUpsert.map((u) => u.record),
      incomingExpenses: [],
      existingExpenses: [],
      incomingTransactions: [],
      existingTransactions: [],
      incomingInvestments: [],
      existingInvestments: [],
    });

    expect(plan2.contractsToUpsert).toHaveLength(0);
    expect(plan2.contractsToDeactivate).toHaveLength(0);
    expect(plan2.skippedCount).toBe(2);
    expect(new Set(parsed1.contracts.map((c) => c.id))).toEqual(
      new Set(parsed2.contracts.map((c) => c.id)),
    );
  });

  it('12.2 Sắp xếp lại thứ tự, chèn dòng mới vào đầu/giữa, sửa ngày hoặc sửa số tiền vẫn giữ nguyên ID bền vững', () => {
    const txHeader = [
      'KNA_ROW_ID',
      'Ngày giao dịch',
      'Pháp nhân',
      'Mã tài khoản',
      'Thu/Chi',
      'Số tiền',
      'Diễn giải',
      'Mã sao kê',
    ];
    const initialMatrix = [
      txHeader,
      ['KNA-TX-101', '05/12/2026', 'KNA-HOLDINGS', 'VCB-KNA-01', 'Thu', '100.000.000', 'Thu đợt 1 Alpha', 'VCB-101'],
      ['KNA-TX-102', '08/12/2026', 'KNA-TRADING', 'TCB-TRD-01', 'Chi', '40.000.000', 'Chi NCC Beta', 'TCB-102'],
    ];
    const first = parseTransactionsAndReceiptsRows({
      transactionRows: initialMatrix,
      receiptRows: [],
      entities: DEMO_WORKSPACE.entities,
      bankAccounts: TEST_ACCOUNTS,
      contracts: [],
      expenses: [],
    });
    expect(first.transactions).toHaveLength(2);
    const originalId101 = first.transactions.find((t) => t.knaRowId === 'KNA-TX-101')!.id;
    const originalId102 = first.transactions.find((t) => t.knaRowId === 'KNA-TX-102')!.id;

    // Đảo thứ tự dòng, chèn dòng mới KNA-TX-100 lên đầu, sửa ngày + số tiền của KNA-TX-101
    const mutatedMatrix = [
      txHeader,
      ['KNA-TX-100', '02/12/2026', 'KNA-HOLDINGS', 'VCB-KNA-01', 'Thu', '25.000.000', 'Dòng mới chèn đầu', 'VCB-100'],
      ['KNA-TX-102', '08/12/2026', 'KNA-TRADING', 'TCB-TRD-01', 'Chi', '40.000.000', 'Chi NCC Beta', 'TCB-102'],
      ['KNA-TX-101', '06/12/2026', 'KNA-HOLDINGS', 'VCB-KNA-01', 'Thu', '115.000.000', 'Thu đợt 1 Alpha (đã sửa)', 'VCB-101'],
    ];
    const second = parseTransactionsAndReceiptsRows({
      transactionRows: mutatedMatrix,
      receiptRows: [],
      entities: DEMO_WORKSPACE.entities,
      bankAccounts: TEST_ACCOUNTS,
      contracts: [],
      expenses: [],
    });

    const tx101After = second.transactions.find((t) => t.knaRowId === 'KNA-TX-101')!;
    const tx102After = second.transactions.find((t) => t.knaRowId === 'KNA-TX-102')!;
    expect(tx101After.id).toBe(originalId101);
    expect(tx102After.id).toBe(originalId102);
    expect(tx101After.date).toBe('2026-12-06');
    expect(tx101After.amount).toBe(115_000_000);

    // Đồng bộ lần 1 để có snapshot chuẩn trong Firestore
    const planFirst = computeSheetSyncPlan({
      sourceSpreadsheetId: 'sheet-acc-12',
      syncBatchId: 'batch-init',
      syncVersion: 1,
      tabSnapshots: COMPLETE_5_TABS,
      closedThroughDate: '2026-11-30',
      incomingContracts: [],
      existingContracts: [],
      incomingExpenses: [],
      existingExpenses: [],
      incomingTransactions: first.transactions,
      existingTransactions: [],
      incomingInvestments: [],
      existingInvestments: [],
    });

    const plan = computeSheetSyncPlan({
      sourceSpreadsheetId: 'sheet-acc-12',
      syncBatchId: 'batch-mutate',
      syncVersion: 2,
      tabSnapshots: COMPLETE_5_TABS,
      closedThroughDate: '2026-11-30',
      incomingContracts: [],
      existingContracts: [],
      incomingExpenses: [],
      existingExpenses: [],
      incomingTransactions: second.transactions,
      existingTransactions: planFirst.transactionsToUpsert.map((u) => u.record),
      incomingInvestments: [],
      existingInvestments: [],
    });

    // KNA-TX-102 không đổi nên bỏ qua; chỉ upsert KNA-TX-100 (mới) và KNA-TX-101 (cập nhật cùng ID)
    expect(plan.transactionsToUpsert.map((u) => u.record.id).sort()).toEqual(
      [buildDocIdFromKnaRowId('tx-sh', 'KNA-TX-100'), originalId101].sort(),
    );
    expect(plan.transactionsToDeactivate).toHaveLength(0);
    expect(plan.skippedCount).toBe(1);
  });

  it('12.3 Cùng một khoản thu xuất hiện ở cả Giao dịch thu chi và Tiền thực nhận chỉ ghi nhận tiền một lần', () => {
    const contract: ContractRecord = {
      id: 'hd-dual-1',
      code: 'HD-DUAL-01',
      entityId: 'KNA-HOLDINGS',
      department: 'Kinh doanh',
      counterparty: 'Công ty Song Song',
      title: 'HĐ kiểm chứng chống cộng đôi hai tab',
      totalValue: 300_000_000,
      installments: [
        { code: 'D01', label: 'Đợt 1', dueDate: '2026-12-10', expectedAmount: 180_000_000 },
        { code: 'D02', label: 'Đợt 2', dueDate: '2027-01-15', expectedAmount: 120_000_000 },
      ],
      version: 1,
      updatedAt: '2026-12-01',
    };

    const parsed = parseTransactionsAndReceiptsRows({
      transactionRows: [
        ['KNA_ROW_ID', 'Ngày giao dịch', 'Pháp nhân', 'Mã tài khoản', 'Thu/Chi', 'Số tiền', 'Diễn giải', 'Mã sao kê', 'Mã hợp đồng', 'Mã đợt', 'Đã đối chiếu'],
        ['KNA-TX-DUAL', '09/12/2026', 'KNA-HOLDINGS', 'VCB-KNA-01', 'Thu', '180.000.000', 'KH thanh toán đợt 1', 'VCB-DUAL-01', 'HD-DUAL-01', 'D01', 'TRUE'],
      ],
      receiptRows: [
        ['KNA_ROW_ID', 'Pháp nhân', 'Mã sao kê', 'Mã hợp đồng', 'Mã đợt', 'Số tiền phân bổ', 'Ngày thực nhận'],
        ['KNA-TTN-DUAL', 'KNA-HOLDINGS', 'VCB-DUAL-01', 'HD-DUAL-01', 'D01', '180.000.000', '09/12/2026'],
      ],
      entities: DEMO_WORKSPACE.entities,
      bankAccounts: TEST_ACCOUNTS,
      contracts: [contract],
      expenses: [],
    });

    expect(parsed.transactions).toHaveLength(1);
    expect(parsed.receiptAllocations).toHaveLength(1);

    // 1. Dòng tiền ngân hàng chỉ tăng ĐÚNG +180tr (từ 1.0 tỷ -> 1.18 tỷ, KHÔNG phải 1.36 tỷ)
    const bridge = computeCashBalanceBridge({
      openingBalanceAmount: 1_000_000_000,
      openingBalanceDate: '2026-01-01',
      referenceDateISO: '2026-12-12',
      entityFilter: 'KNA-HOLDINGS',
      bankAccounts: TEST_ACCOUNTS,
      transactions: parsed.transactions,
    });
    expect(bridge.reconciledForecastOpeningCash).toBe(1_180_000_000);

    // 2. Công nợ hợp đồng chỉ trừ ĐÚNG 180tr (còn 120tr, KHÔNG trừ 360tr)
    const allocAnalysis = analyzeReceiptAllocations({
      transactions: parsed.transactions,
      allocations: parsed.receiptAllocations,
      contracts: [contract],
      entityFilter: 'KNA-HOLDINGS',
      asOfDateISO: '2026-12-12',
    });
    const summary = computeContractSummary(
      contract,
      parsed.transactions,
      '2026-12-12',
      parsed.receiptAllocations,
      allocAnalysis,
    );
    expect(summary.totalAppliedToSchedule).toBe(180_000_000);
    expect(summary.totalRemaining).toBe(120_000_000);
  });

  it('12.4 Dòng bị xóa khỏi Sheet đủ nguồn được đánh dấu source_removed & loại khỏi KPI; đọc thiếu nguồn tuyệt đối không xóa dữ liệu', () => {
    const existingContracts: ContractRecord[] = [
      {
        id: buildDocIdFromKnaRowId('hd-sh', 'KNA-HD-KEEP'),
        knaRowId: 'KNA-HD-KEEP',
        sourceSpreadsheetId: 'sheet-acc-12',
        sourceTabName: 'Danh mục hợp đồng',
        syncStatus: 'active',
        code: 'HD-KEEP',
        entityId: 'KNA-HOLDINGS',
        department: 'Dự án',
        counterparty: 'KH Giữ lại',
        title: 'HĐ đang hiệu lực',
        totalValue: 200_000_000,
        installments: [{ code: 'D01', label: 'Đợt 1', dueDate: '2026-12-20', expectedAmount: 200_000_000 }],
        version: 1,
        updatedAt: '2026-12-01',
      },
      {
        id: buildDocIdFromKnaRowId('hd-sh', 'KNA-HD-DEL'),
        knaRowId: 'KNA-HD-DEL',
        sourceSpreadsheetId: 'sheet-acc-12',
        sourceTabName: 'Danh mục hợp đồng',
        syncStatus: 'active',
        code: 'HD-DEL',
        entityId: 'KNA-HOLDINGS',
        department: 'Dự án',
        counterparty: 'KH Bị xóa trên Sheet',
        title: 'HĐ đã gỡ khỏi Sheet',
        totalValue: 150_000_000,
        installments: [{ code: 'D01', label: 'Đợt 1', dueDate: '2026-12-22', expectedAmount: 150_000_000 }],
        version: 1,
        updatedAt: '2026-12-01',
      },
    ];

    // A) Đọc THIẾU nguồn (tab contracts bị truncated=true / complete=false) -> KHÔNG được vô hiệu hóa bất kỳ dòng nào!
    const partialTabs: SheetTabSnapshots = {
      ...COMPLETE_5_TABS,
      contracts: { ...COMPLETE_5_TABS.contracts, truncated: true, complete: false },
    };
    const safePlan = computeSheetSyncPlan({
      sourceSpreadsheetId: 'sheet-acc-12',
      syncBatchId: 'batch-partial',
      syncVersion: 5,
      tabSnapshots: partialTabs,
      closedThroughDate: '2026-11-30',
      incomingContracts: [existingContracts[0]],
      existingContracts,
      incomingExpenses: [],
      existingExpenses: [],
      incomingTransactions: [],
      existingTransactions: [],
      incomingInvestments: [],
      existingInvestments: [],
    });
    expect(safePlan.contractsToDeactivate).toHaveLength(0);

    // Giữ nguyên KPI snapshot công bố trước đó khi bản mới chưa đủ nguồn
    const prevAgg = computeReportAggregateSnapshot({
      workspace: DEMO_WORKSPACE,
      contracts: existingContracts,
      expenses: [],
      bankAccounts: TEST_ACCOUNTS,
      transactions: [],
      receiptAllocations: [],
      investments: [],
      referenceDateISO: DEMO_REFERENCE_DATE,
      syncVersion: 4,
      computedBy: 'backend_api',
      nowISO: '2026-12-10T08:00:00Z',
    });
    const keptAgg = attachUnpublishedSyncNotice({
      lastValidAggregate: prevAgg,
      notice: {
        attemptedAt: '2026-12-11T08:00:00Z',
        attemptedSyncVersion: 5,
        sourceSpreadsheetTitle: 'KNA Master',
        reason: 'Đọc thiếu dữ liệu tab Hợp đồng (bị cắt giữa chừng).',
        missingTabKeys: [],
        invalidStructureTabKeys: ['contracts'],
        totalSourceRows: 1,
        totalValidRows: 1,
        totalErrorRows: 0,
        tabReports: [],
        validationIssues: [],
      },
    });
    expect(keptAgg.consolidated.totalReceivableRemaining).toBe(350_000_000);
    expect(keptAgg.syncVersion).toBe(4);

    // B) Đọc ĐỦ nguồn nhưng dòng KNA-HD-DEL đã bị xóa khỏi Sheet -> đánh dấu source_removed & loại khỏi tổng phải thu
    const fullPlan = computeSheetSyncPlan({
      sourceSpreadsheetId: 'sheet-acc-12',
      syncBatchId: 'batch-full',
      syncVersion: 6,
      tabSnapshots: COMPLETE_5_TABS,
      closedThroughDate: '2026-11-30',
      incomingContracts: [existingContracts[0]],
      existingContracts,
      incomingExpenses: [],
      existingExpenses: [],
      incomingTransactions: [],
      existingTransactions: [],
      incomingInvestments: [],
      existingInvestments: [],
    });
    expect(fullPlan.contractsToDeactivate).toHaveLength(1);
    expect(fullPlan.contractsToDeactivate[0].knaRowId).toBe('KNA-HD-DEL');
    expect(fullPlan.contractsToDeactivate[0].syncStatus).toBe('source_removed');

    const afterRemovalContracts = [existingContracts[0], fullPlan.contractsToDeactivate[0]];
    const nextAgg = computeReportAggregateSnapshot({
      workspace: DEMO_WORKSPACE,
      contracts: afterRemovalContracts,
      expenses: [],
      bankAccounts: TEST_ACCOUNTS,
      transactions: [],
      receiptAllocations: [],
      investments: [],
      referenceDateISO: DEMO_REFERENCE_DATE,
      syncVersion: 6,
      computedBy: 'backend_api',
      nowISO: '2026-12-11T09:00:00Z',
    });
    expect(nextAgg.consolidated.totalReceivableRemaining).toBe(200_000_000);
  });

  it('12.5 Tải lớn >= 600 giao dịch, >= 300 hợp đồng và >= 300 khoản chi đọc phân mảnh và tính đủ 100% không cắt ngầm', () => {
    const TX_COUNT = 650;
    const CONTRACT_COUNT = 320;
    const EXPENSE_COUNT = 320;

    // Kiểm tra phân mảnh đọc Sheet cho 651 dòng (header + 650 dòng) với chunk 200 dòng -> 4 chunk không sót dòng
    const txRanges = buildSheetChunkRanges({
      tabName: 'Giao dịch thu chi',
      rowCount: TX_COUNT + 1,
      columnCount: 12,
      chunkRows: 200,
    });
    expect(txRanges.length).toBeGreaterThanOrEqual(4);
    expect(txRanges[txRanges.length - 1].endRow1Based).toBe(TX_COUNT + 1);

    // 1. Tạo ma trận 320 hợp đồng (mỗi HĐ 10.000.000đ, hạn 25/12/2026 -> tổng 3.200.000.000đ)
    const contractMatrix: string[][] = [
      ['KNA_ROW_ID', 'Pháp nhân', 'Mã hợp đồng', 'Khách hàng', 'Loại hợp đồng', 'Ngày bắt đầu', 'Hạn kỳ đầu', 'Số kỳ', 'Giá trị mỗi kỳ', 'Tổng giá trị'],
    ];
    for (let i = 1; i <= CONTRACT_COUNT; i += 1) {
      const entity = i % 2 === 0 ? 'KNA-TRADING' : 'KNA-HOLDINGS';
      contractMatrix.push([
        `KNA-HV-HD-${String(i).padStart(4, '0')}`,
        entity,
        `HD-HV-${String(i).padStart(4, '0')}`,
        `Khách hàng lớn #${i}`,
        'Định kỳ',
        '25/12/2026',
        '25/12/2026',
        '1',
        '10.000.000',
        '10.000.000',
      ]);
    }
    const parsedContracts = parseContractsSheetRows(contractMatrix, DEMO_WORKSPACE.entities);
    expect(parsedContracts.contracts).toHaveLength(CONTRACT_COUNT);
    expect(parsedContracts.errorRows).toBe(0);

    // 2. Tạo ma trận 320 khoản chi (mỗi khoản 5.000.000đ -> tổng 1.600.000.000đ)
    const expenseMatrix: string[][] = [
      ['KNA_ROW_ID', 'Pháp nhân', 'Mã khoản chi', 'Nhà cung cấp', 'Số dự kiến', 'Ngày dự kiến chi'],
    ];
    for (let i = 1; i <= EXPENSE_COUNT; i += 1) {
      const entity = i % 2 === 0 ? 'KNA-TRADING' : 'KNA-HOLDINGS';
      expenseMatrix.push([
        `KNA-HV-CP-${String(i).padStart(4, '0')}`,
        entity,
        `CP-HV-${String(i).padStart(4, '0')}`,
        `NCC #${i}`,
        '5.000.000',
        '28/12/2026',
      ]);
    }
    const parsedExpenses = parseExpensesSheetRows(expenseMatrix, DEMO_WORKSPACE.entities);
    expect(parsedExpenses.expenses).toHaveLength(EXPENSE_COUNT);
    expect(parsedExpenses.errorRows).toBe(0);

    // 3. Tạo ma trận 650 giao dịch (400 Thu x 2tr = +800tr, 250 Chi x 1tr = -250tr => ròng +550tr)
    // Đọc qua 4 chunk rồi ghép bằng mergeSheetRowChunks để kiểm thử pipeline đọc phân mảnh thực tế
    const fullTxMatrix: string[][] = [
      ['KNA_ROW_ID', 'Ngày giao dịch', 'Pháp nhân', 'Mã tài khoản', 'Thu/Chi', 'Số tiền', 'Diễn giải', 'Mã sao kê', 'Đã đối chiếu'],
    ];
    for (let i = 1; i <= TX_COUNT; i += 1) {
      const isInflow = i <= 400;
      const entity = i % 2 === 0 ? 'KNA-TRADING' : 'KNA-HOLDINGS';
      const accCode = entity === 'KNA-TRADING' ? 'TCB-TRD-01' : 'VCB-KNA-01';
      const day = String(((i - 1) % 28) + 1).padStart(2, '0');
      const month = String(((i - 1) % 11) + 1).padStart(2, '0');
      fullTxMatrix.push([
        `KNA-HV-TX-${String(i).padStart(4, '0')}`,
        `${day}/${month}/2026`,
        entity,
        accCode,
        isInflow ? 'Thu' : 'Chi',
        isInflow ? '2.000.000' : '1.000.000',
        `Giao dịch tải lớn #${i}`,
        `SK-${i}`,
        'TRUE',
      ]);
    }
    const mergedTxMatrix = mergeSheetRowChunks(
      txRanges.map((r) => ({
        startRow1Based: r.startRow1Based,
        values: fullTxMatrix.slice(r.startRow1Based - 1, r.endRow1Based),
      })),
    );
    expect(mergedTxMatrix).toHaveLength(TX_COUNT + 1);

    const parsedTx = parseTransactionsAndReceiptsRows({
      transactionRows: mergedTxMatrix,
      receiptRows: [],
      entities: DEMO_WORKSPACE.entities,
      bankAccounts: TEST_ACCOUNTS,
      contracts: parsedContracts.contracts,
      expenses: parsedExpenses.expenses,
    });
    expect(parsedTx.transactions).toHaveLength(TX_COUNT);
    expect(parsedTx.transactionsErrorRows).toBe(0);

    // 4. Kiểm chứng tổng hợp toàn tập không cắt giảm ở 100/200/500 dòng
    const aggregate = computeReportAggregateSnapshot({
      workspace: DEMO_WORKSPACE,
      contracts: parsedContracts.contracts,
      expenses: parsedExpenses.expenses,
      bankAccounts: TEST_ACCOUNTS,
      transactions: parsedTx.transactions,
      receiptAllocations: [],
      investments: [],
      referenceDateISO: '2026-12-12',
      syncVersion: 10,
      computedBy: 'backend_api',
      nowISO: '2026-12-12T10:00:00Z',
    });

    expect(aggregate.consolidated.activeContractCount).toBe(CONTRACT_COUNT);
    expect(aggregate.consolidated.activeExpenseCount).toBe(EXPENSE_COUNT);
    expect(aggregate.consolidated.activeTransactionCount).toBe(TX_COUNT);
    expect(aggregate.consolidated.totalReceivableRemaining).toBe(CONTRACT_COUNT * 10_000_000);
    expect(aggregate.consolidated.totalPayableRemaining).toBe(EXPENSE_COUNT * 5_000_000);

    // Số dư đầu 2 tài khoản (1.5 tỷ) + 400*2tr - 250*1tr = 2.05 tỷ
    const bridge = computeCashBalanceBridge({
      openingBalanceAmount: 1_500_000_000,
      openingBalanceDate: '2026-01-01',
      referenceDateISO: '2026-12-12',
      entityFilter: 'ALL',
      bankAccounts: TEST_ACCOUNTS,
      transactions: parsedTx.transactions,
    });
    expect(bridge.reconciledForecastOpeningCash).toBe(2_050_000_000);

    // Dự báo 13 tuần phải cộng đủ toàn bộ 320 HĐ (3.2 tỷ) và 320 chi phí (1.6 tỷ)
    const forecast = compute13WeekForecast({
      openingBalanceAmount: 1_500_000_000,
      openingBalanceDate: '2026-01-01',
      startDateISO: '2026-12-12',
      cutoffDateISO: '2026-12-12',
      entityFilter: 'ALL',
      contracts: parsedContracts.contracts,
      expenses: parsedExpenses.expenses,
      transactions: parsedTx.transactions,
      receiptAllocations: [],
      bankAccounts: TEST_ACCOUNTS,
      investments: [],
      investmentCashflows: [],
      overdueAssessments: [],
      referenceDateISO: '2026-12-12',
    });
    expect(forecast.totalForecastInflow).toBe(CONTRACT_COUNT * 10_000_000);
    expect(forecast.totalForecastOutflow).toBe(EXPENSE_COUNT * 5_000_000);
    expect(forecast.buckets[12].closingBalance).toBe(2_050_000_000 + 3_200_000_000 - 1_600_000_000);

    // Phân trang 25 dòng/trang không làm mất bản ghi
    const page26 = paginateRows(parsedTx.transactions, 26, 25);
    expect(page26.totalItems).toBe(TX_COUNT);
    expect(page26.totalPages).toBe(26);
    expect(page26.items).toHaveLength(25);
  });

  it('12.6 Sai pháp nhân, sai ngày lịch hoặc sai số tiền trả về lỗi chi tiết từng dòng và cách ly khỏi sổ hợp lệ', () => {
    const txRes = parseTransactionsAndReceiptsRows({
      transactionRows: [
        ['KNA_ROW_ID', 'Ngày giao dịch', 'Pháp nhân', 'Mã tài khoản', 'Thu/Chi', 'Số tiền', 'Diễn giải'],
        ['KNA-ERR-ENT', '10/12/2026', 'CONG-TY-KHONG-TON-TAI', 'VCB-KNA-01', 'Thu', '50.000.000', 'Sai pháp nhân'],
        ['KNA-ERR-DATE', '31/02/2026', 'KNA-HOLDINGS', 'VCB-KNA-01', 'Thu', '50.000.000', 'Sai ngày 31/02'],
        ['KNA-ERR-AMT', '10/12/2026', 'KNA-HOLDINGS', 'VCB-KNA-01', 'Thu', 'năm mươi triệu', 'Sai số tiền chữ'],
        ['KNA-ERR-NEG', '10/12/2026', 'KNA-HOLDINGS', 'VCB-KNA-01', 'Chi', '-20.000.000', 'Số tiền âm'],
        ['KNA-OK-ROW', '10/12/2026', 'KNA-HOLDINGS', 'VCB-KNA-01', 'Thu', '75.000.000', 'Dòng hợp lệ'],
      ],
      receiptRows: [],
      entities: DEMO_WORKSPACE.entities,
      bankAccounts: TEST_ACCOUNTS,
      contracts: [],
      expenses: [],
    });

    expect(txRes.transactions).toHaveLength(1);
    expect(txRes.transactions[0].knaRowId).toBe('KNA-OK-ROW');
    expect(txRes.transactionsErrorRows).toBe(4);

    const errEnt = txRes.validationIssues.find((i) => i.knaRowId === 'KNA-ERR-ENT');
    const errDate = txRes.validationIssues.find((i) => i.knaRowId === 'KNA-ERR-DATE');
    const errAmt = txRes.validationIssues.find((i) => i.knaRowId === 'KNA-ERR-AMT');
    const errNeg = txRes.validationIssues.find((i) => i.knaRowId === 'KNA-ERR-NEG');

    expect(errEnt?.field).toBe('Pháp nhân');
    expect(errEnt?.rowNumber).toBe(2);
    expect(errDate?.field).toBe('Ngày giao dịch');
    expect(errDate?.rowNumber).toBe(3);
    expect(errAmt?.field).toBe('Số tiền');
    expect(errAmt?.rowNumber).toBe(4);
    expect(errNeg?.field).toBe('Số tiền');
    expect(errNeg?.rowNumber).toBe(5);
  });

  it('12.7 Khóa thành viên đang mở phiên thu hồi quyền ngay lập tức và Firestore Rules chặn truy cập trực tiếp ở mọi collection nghiệp vụ', () => {
    const activeOpenSessionProfile = {
      uid: 'uid-open-session',
      email: 'finance.user@knagroup.vn',
      displayName: 'Kế toán đang mở phiên',
      role: 'admin' as const,
      entityScopes: [],
      departmentScopes: [],
      canExportMaster: true,
      active: true,
      allowedEmailDocId: buildEmailDocId('finance.user@knagroup.vn'),
      updatedAt: '2026-12-10T08:00:00Z',
    };

    // Quản trị viên khóa tài khoản trong allowed_emails dù users/{uid} cũ vẫn active=true & role=admin
    const revoked = resolveEffectiveSessionAccess({
      authUid: 'uid-open-session',
      authEmail: 'finance.user@knagroup.vn',
      allowRecord: {
        id: buildEmailDocId('finance.user@knagroup.vn'),
        email: 'finance.user@knagroup.vn',
        displayName: 'Kế toán đang mở phiên',
        role: 'admin',
        active: false,
        addedBy: BOOTSTRAP_ADMIN_EMAIL,
        updatedAt: '2026-12-14T09:00:00Z',
      },
      userProfile: activeOpenSessionProfile,
    });
    expect(revoked.allowed).toBe(false);
    if (!revoked.allowed) {
      expect(revoked.revocationCode).toBe('allowlist_inactive');
    }

    // Xác minh tầng Firestore Rules kiểm tra live `allowed_emails.active == true` trên mọi collection nhạy cảm
    const rules = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
    expect(rules).toContain('allow read, write: if false;');
    expect(rules).toContain('get(allowDocPathFromUser()).data.active == true');
    expect(rules).toContain('get(userDocPath()).data.active == true');

    const protectedCollections = [
      'workspaces',
      'user_dashboards',
      'contracts',
      'expenses',
      'bank_accounts',
      'bank_statement_checkpoints',
      'transactions',
      'receipt_allocations',
      'investments',
      'investment_cashflows',
      'overdue_assessments',
      'feedback_items',
      'submissions',
      'sync_batches',
      'sync_state',
      'report_aggregates',
      'audit_logs',
      'business_keys',
    ];
    for (const col of protectedCollections) {
      const idx = rules.indexOf(`match /${col}/`);
      expect(idx).toBeGreaterThan(-1);
      const nextMatchIdx = rules.indexOf('\n    match /', idx + 10);
      const block = nextMatchIdx > idx ? rules.slice(idx, nextMatchIdx) : rules.slice(idx);
      expect(
        block.includes('hasEffectiveAccess()') ||
          block.includes('isEffectiveTeamMember()') ||
          block.includes('isEffectiveAdmin()'),
      ).toBe(true);
    }
  });

  it('12.8 Đổi vai trò tài khoản đã tồn tại (nâng lên Admin / hạ về Thành viên) có hiệu lực tức thời và chặn tự leo thang quyền', () => {
    const existingProfile = {
      uid: 'uid-existing-staff',
      email: 'ops@knagroup.vn',
      displayName: 'Chuyên viên Tài chính',
      role: 'finance' as const,
      entityScopes: [],
      departmentScopes: [],
      canExportMaster: false,
      active: true,
      allowedEmailDocId: buildEmailDocId('ops@knagroup.vn'),
      updatedAt: '2026-12-01T08:00:00Z',
    };

    // Nâng quyền thành Admin
    const promoted = resolveEffectiveSessionAccess({
      authUid: 'uid-existing-staff',
      authEmail: 'ops@knagroup.vn',
      allowRecord: {
        id: buildEmailDocId('ops@knagroup.vn'),
        email: 'ops@knagroup.vn',
        displayName: 'Chuyên viên Tài chính',
        role: 'admin',
        active: true,
        addedBy: BOOTSTRAP_ADMIN_EMAIL,
        updatedAt: '2026-12-12T08:00:00Z',
      },
      userProfile: existingProfile,
    });
    expect(promoted.allowed).toBe(true);
    if (promoted.allowed) {
      expect(promoted.effectiveRole).toBe('admin');
      expect(promoted.profileRole).toBe('admin');
      expect(promoted.canExportMaster).toBe(true);
    }

    // Hạ quyền từ Admin về Thành viên
    const demoted = resolveEffectiveSessionAccess({
      authUid: 'uid-existing-staff',
      authEmail: 'ops@knagroup.vn',
      allowRecord: {
        id: buildEmailDocId('ops@knagroup.vn'),
        email: 'ops@knagroup.vn',
        displayName: 'Chuyên viên Tài chính',
        role: 'member',
        active: true,
        addedBy: BOOTSTRAP_ADMIN_EMAIL,
        updatedAt: '2026-12-13T08:00:00Z',
      },
      userProfile: { ...existingProfile, role: 'admin', canExportMaster: true },
    });
    expect(demoted.allowed).toBe(true);
    if (demoted.allowed) {
      expect(demoted.effectiveRole).toBe('member');
      expect(demoted.profileRole).toBe('finance');
      expect(demoted.canExportMaster).toBe(false);
    }

    // Chặn người dùng tự đổi role hoặc active trên hồ sơ cá nhân
    expect(canUserSelfUpdateProfileKeys(['displayName', 'updatedAt'])).toBe(true);
    expect(canUserSelfUpdateProfileKeys(['displayName', 'role'])).toBe(false);
    expect(canUserSelfUpdateProfileKeys(['active'])).toBe(false);
  });

  it('12.9 Hai phiên đồng bộ đồng thời bị chặn bởi khóa single-flight/lease và lỗi giữa lô không công bố dữ liệu dở dang', () => {
    const nowMs = Date.parse('2026-12-14T10:00:00.000Z');

    // A) Khóa lease mức Firestore ngăn phiên B chạy chồng lên phiên A đang giữ khóa
    const leaseA = evaluateLeaseAcquisition({
      current: null,
      requesterLeaseId: 'lease-session-A',
      expectedPublishedVersion: 0,
      nowMs,
      leaseTtlMs: 120_000,
    });
    expect(leaseA.ok).toBe(true);
    if (!leaseA.ok) return;

    const runningState: SyncStateRecord = {
      id: 'kna-main',
      status: 'running',
      publishedSyncVersion: 8,
      leaseId: 'lease-session-A',
      leaseOwnerUid: 'uid-a',
      leaseOwnerEmail: 'a@knagroup.vn',
      leaseAcquiredAt: leaseA.leaseAcquiredAt,
      leaseExpiresAt: leaseA.leaseExpiresAt,
      completenessStatus: 'complete',
      consecutiveFailures: 0,
      pausedDueToAuthError: false,
      updatedAt: leaseA.leaseAcquiredAt,
    };

    const leaseB = evaluateLeaseAcquisition({
      current: runningState,
      requesterLeaseId: 'lease-session-B',
      expectedPublishedVersion: 8,
      nowMs: nowMs + 15_000,
      leaseTtlMs: 120_000,
    });
    expect(leaseB.ok).toBe(false);

    // B) Khóa single-flight mức đầu mối máy chủ cho cùng spreadsheetId
    const flightKey = 'sheet-concurrent-test-12';
    const firstLock = acquireServerSingleFlight(flightKey, 'a@knagroup.vn', nowMs);
    expect(firstLock.ok).toBe(true);
    const secondLock = acquireServerSingleFlight(flightKey, 'b@knagroup.vn', nowMs + 5_000);
    expect(secondLock.ok).toBe(false);
    if (firstLock.ok) {
      releaseServerSingleFlight(flightKey, firstLock.runId);
    }

    // C) Lỗi giữa lô khi ghi Firestore -> KHÔNG công bố phiên bản mới
    const midBatchError = evaluatePublishCommit({
      current: runningState,
      leaseId: 'lease-session-A',
      targetVersion: 9,
      writeErrorsCount: 2,
      allRequiredTabsValid: true,
    });
    expect(midBatchError.ok).toBe(false);
  });

  it('12.10 Tháng trống (không có giao dịch và chưa có sao kê) tuyệt đối không báo đã đối chiếu', () => {
    const months = computeMonthlyReconciliation({
      year: 2026,
      transactions: [],
      entityFilter: 'ALL',
      bankAccounts: TEST_ACCOUNTS,
      bankStatementCheckpoints: [],
    });

    const june = months[5]; // Tháng 6/2026 trống hoàn toàn
    expect(june.transactionCount).toBe(0);
    expect(june.reconciliationStatus).toBe('no_data');
    expect(june.bankReconciliationStatus).toBe('no_data');
    expect(june.internalConsistencyStatus).toBe('no_data');
    expect(june.reconciliationStatus).not.toBe('reconciled');
    expect(june.reconciliationStatusLabel.toLowerCase()).not.toContain('đã đối chiếu');
  });

  it('12.11 Hai khoản chưa xác nhận có số tiền bù trừ nhau (+120tr và -120tr) không bị coi là đã khớp', () => {
    const cancellingTxs: TransactionRecord[] = [
      {
        id: 'tx-unconf-in',
        accountId: 'acc-kna-vcb',
        accountCode: 'VCB-KNA-01',
        entityId: 'KNA-HOLDINGS',
        date: '2026-11-10',
        direction: 'inflow',
        amount: 120_000_000,
        description: 'Khoản thu chưa xác nhận đối chiếu',
        flowGroup: 'operating',
        statementCode: 'VCB-1110-A',
        confirmedByAccounting: false,
        updatedAt: '2026-11-10T08:00:00Z',
      },
      {
        id: 'tx-unconf-out',
        accountId: 'acc-kna-vcb',
        accountCode: 'VCB-KNA-01',
        entityId: 'KNA-HOLDINGS',
        date: '2026-11-15',
        direction: 'outflow',
        amount: 120_000_000,
        description: 'Khoản chi chưa xác nhận đối chiếu',
        flowGroup: 'operating',
        statementCode: 'VCB-1115-B',
        confirmedByAccounting: false,
        updatedAt: '2026-11-15T08:00:00Z',
      },
    ];

    // Dù số dư sao kê ngân hàng cuối tháng bằng đúng số dư đầu (1 tỷ) vì +120tr và -120tr triệt tiêu nhau
    const checkpoint: BankStatementCheckpoint = {
      id: 'cp-vcb-2026-11',
      accountId: 'acc-kna-vcb',
      accountCode: 'VCB-KNA-01',
      entityId: 'KNA-HOLDINGS',
      monthKey: '2026-11',
      statementDate: '2026-11-30',
      bankClosingBalance: 1_000_000_000,
      sourceLabel: 'Sao kê VCB T11/2026',
      recordedByUid: 'uid-admin',
      updatedAt: '2026-12-01T08:00:00Z',
    };

    const months = computeMonthlyReconciliation({
      year: 2026,
      transactions: cancellingTxs,
      entityFilter: 'KNA-HOLDINGS',
      bankAccounts: TEST_ACCOUNTS,
      bankStatementCheckpoints: [checkpoint],
    });

    const nov = months[10];
    expect(nov.unreconciledDelta).toBe(0); // Chênh có dấu bằng 0 nhưng KHÔNG được lừa hệ thống!
    expect(nov.unconfirmedCount).toBe(2);
    expect(nov.unconfirmedGrossVolume).toBe(240_000_000);
    expect(nov.internalConsistencyStatus).toBe('issues');
    expect(nov.bankReconciliationStatus).toBe('unreconciled');
    expect(nov.reconciliationStatus).not.toBe('reconciled');
  });

  it('12.12 Chuyển nội bộ xử lý chính xác cả 3 tình huống: đủ cặp cùng kỳ, thiếu vế (đang chuyển / chưa chứng từ) và khác kỳ', () => {
    const txs: TransactionRecord[] = [
      // 1) Đủ cặp cùng kỳ (2026-11), khớp 200tr, đủ chứng từ -> matched & loại trừ hợp nhất
      {
        id: 'tx-it-match-out',
        accountId: 'acc-kna-vcb',
        accountCode: 'VCB-KNA-01',
        entityId: 'KNA-HOLDINGS',
        date: '2026-11-05',
        direction: 'outflow',
        amount: 200_000_000,
        description: 'CNB sang Trading',
        flowGroup: 'internal_transfer',
        transferGroupCode: 'CNB-OK-01',
        statementCode: 'VCB-CNB-1',
        confirmedByAccounting: true,
        updatedAt: '2026-11-05T08:00:00Z',
      },
      {
        id: 'tx-it-match-in',
        accountId: 'acc-trd-tcb',
        accountCode: 'TCB-TRD-01',
        entityId: 'KNA-TRADING',
        date: '2026-11-05',
        direction: 'inflow',
        amount: 200_000_000,
        description: 'Nhận CNB từ Holdings',
        flowGroup: 'internal_transfer',
        transferGroupCode: 'CNB-OK-01',
        statementCode: 'TCB-CNB-1',
        confirmedByAccounting: true,
        updatedAt: '2026-11-05T08:00:00Z',
      },
      // 2) Thiếu vế thu (tiền đang chuyển 90tr)
      {
        id: 'tx-it-missing-in',
        accountId: 'acc-kna-vcb',
        accountCode: 'VCB-KNA-01',
        entityId: 'KNA-HOLDINGS',
        date: '2026-11-20',
        direction: 'outflow',
        amount: 90_000_000,
        description: 'CNB chưa ghi nhận vế nhận',
        flowGroup: 'internal_transfer',
        transferGroupCode: 'CNB-MISS-02',
        statementCode: 'VCB-CNB-2',
        confirmedByAccounting: true,
        updatedAt: '2026-11-20T08:00:00Z',
      },
      // 3) Khác kỳ: Chi 30/11, Thu 01/12 (110tr)
      {
        id: 'tx-it-cross-out',
        accountId: 'acc-kna-vcb',
        accountCode: 'VCB-KNA-01',
        entityId: 'KNA-HOLDINGS',
        date: '2026-11-30',
        direction: 'outflow',
        amount: 110_000_000,
        description: 'CNB cuối tháng 11',
        flowGroup: 'internal_transfer',
        transferGroupCode: 'CNB-CROSS-03',
        statementCode: 'VCB-CNB-3',
        confirmedByAccounting: true,
        updatedAt: '2026-11-30T08:00:00Z',
      },
      {
        id: 'tx-it-cross-in',
        accountId: 'acc-trd-tcb',
        accountCode: 'TCB-TRD-01',
        entityId: 'KNA-TRADING',
        date: '2026-12-01',
        direction: 'inflow',
        amount: 110_000_000,
        description: 'Nhận CNB đầu tháng 12',
        flowGroup: 'internal_transfer',
        transferGroupCode: 'CNB-CROSS-03',
        statementCode: 'TCB-CNB-3',
        confirmedByAccounting: true,
        updatedAt: '2026-12-01T08:00:00Z',
      },
    ];

    const groups = computeInternalTransferGroups(txs);
    const gMatch = groups.find((g) => g.groupCode === 'CNB-OK-01')!;
    const gMiss = groups.find((g) => g.groupCode === 'CNB-MISS-02')!;
    const gCross = groups.find((g) => g.groupCode === 'CNB-CROSS-03')!;

    expect(gMatch.status).toBe('matched');
    expect(gMatch.isMatched).toBe(true);

    expect(gMiss.status).toBe('missing_leg');
    expect(gMiss.isMatched).toBe(false);
    expect(gMiss.inTransitOutflowAmount).toBe(90_000_000);

    expect(gCross.status).toBe('cross_period');
    expect(gCross.isSameMonth).toBe(false);
    expect(gCross.isMatched).toBe(false);

    // Tháng 11 ghi nhận loại trừ 200tr cặp khớp, đồng thời báo ngoại lệ cho cặp thiếu vế & khác kỳ
    const months = computeMonthlyReconciliation({
      year: 2026,
      transactions: txs,
      entityFilter: 'ALL',
      bankAccounts: TEST_ACCOUNTS,
      bankStatementCheckpoints: [],
    });
    expect(months[10].matchedInternalEliminatedVolume).toBe(200_000_000);
    expect(months[10].transferExceptionCount).toBe(2);
    expect(months[10].crossPeriodInternalNet).toBe(-110_000_000);
    expect(months[11].crossPeriodInternalNet).toBe(110_000_000);
  });

  it('12.13 Khoản thu (Receipt) phát sinh sau ngày chốt không làm giảm công nợ lịch sử và không cộng vào số dư tại ngày chốt', () => {
    const contract: ContractRecord = {
      id: 'hd-hist-1',
      code: 'HD-HIST-01',
      entityId: 'KNA-HOLDINGS',
      department: 'Dự án',
      counterparty: 'KH Thanh toán trễ',
      title: 'HĐ kiểm tra ngày chốt lịch sử',
      totalValue: 200_000_000,
      installments: [{ code: 'D01', label: 'Đợt 1', dueDate: '2026-11-15', expectedAmount: 200_000_000 }],
      version: 1,
      updatedAt: '2026-11-01',
    };

    const lateTx: TransactionRecord = {
      id: 'tx-late-dec',
      accountId: 'acc-kna-vcb',
      accountCode: 'VCB-KNA-01',
      entityId: 'KNA-HOLDINGS',
      date: '2026-12-10',
      direction: 'inflow',
      amount: 200_000_000,
      description: 'Thu HĐ-HIST-01 sau ngày chốt',
      flowGroup: 'operating',
      contractId: 'hd-hist-1',
      installmentCode: 'D01',
      statementCode: 'VCB-1210',
      confirmedByAccounting: true,
      updatedAt: '2026-12-10T08:00:00Z',
    };
    const lateAlloc: ReceiptAllocationRecord = {
      id: 'alloc-late-dec',
      entityId: 'KNA-HOLDINGS',
      linkedTransactionId: 'tx-late-dec',
      statementCode: 'VCB-1210',
      contractId: 'hd-hist-1',
      contractCode: 'HD-HIST-01',
      installmentCode: 'D01',
      allocatedAmount: 200_000_000,
      receiptDate: '2026-12-10',
      updatedAt: '2026-12-10T08:00:00Z',
    };

    // Chốt lịch sử tại 30/11/2026 -> khoản thu ngày 10/12 KHÔNG được giảm nợ
    const analysisAtNov30 = analyzeReceiptAllocations({
      transactions: [lateTx],
      allocations: [lateAlloc],
      contracts: [contract],
      entityFilter: 'KNA-HOLDINGS',
      asOfDateISO: '2026-11-30',
    });
    const summaryAtNov30 = computeContractSummary(
      contract,
      [lateTx],
      '2026-11-30',
      [lateAlloc],
      analysisAtNov30,
    );
    expect(summaryAtNov30.totalAppliedToSchedule).toBe(0);
    expect(summaryAtNov30.totalRemaining).toBe(200_000_000);
    expect(summaryAtNov30.status).toBe('overdue');

    const cashAtNov30 = computeEntityCurrentCash({
      entityId: 'KNA-HOLDINGS',
      bankAccounts: TEST_ACCOUNTS,
      transactions: [lateTx],
      referenceDateISO: '2026-11-30',
      fallbackOpeningDate: '2026-01-01',
    });
    expect(cashAtNov30).toBe(1_000_000_000);

    // Khi chốt tại 12/12/2026 -> khoản thu 10/12 được tính đầy đủ
    const analysisAtDec12 = analyzeReceiptAllocations({
      transactions: [lateTx],
      allocations: [lateAlloc],
      contracts: [contract],
      entityFilter: 'KNA-HOLDINGS',
      asOfDateISO: '2026-12-12',
    });
    const summaryAtDec12 = computeContractSummary(
      contract,
      [lateTx],
      '2026-12-12',
      [lateAlloc],
      analysisAtDec12,
    );
    expect(summaryAtDec12.totalAppliedToSchedule).toBe(200_000_000);
    expect(summaryAtDec12.totalRemaining).toBe(0);
    expect(summaryAtDec12.status).toBe('completed');
  });

  it('12.14 Thu dư, mã đợt sai và khoản thiếu ngày đều được phát hiện rõ ràng và tách riêng khỏi Tuần 1', () => {
    const contract: ContractRecord = {
      id: 'hd-edge-1',
      code: 'HD-EDGE-01',
      entityId: 'KNA-HOLDINGS',
      department: 'Dự án',
      counterparty: 'KH Ngoại lệ',
      title: 'HĐ thu dư & đợt thiếu ngày',
      totalValue: 160_000_000,
      installments: [
        { code: 'D01', label: 'Đợt 1', dueDate: '2026-12-15', expectedAmount: 100_000_000 },
        { code: 'D02', label: 'Đợt 2 (chưa chốt ngày)', dueDate: '', expectedAmount: 60_000_000 },
      ],
      version: 1,
      updatedAt: '2026-12-01',
    };

    // 1) Thu dư 130tr cho Đợt 1 (chỉ 100tr) -> báo thu dư 30tr, còn lại đợt 1 = 0 (không âm)
    const overTx: TransactionRecord = {
      id: 'tx-over-1',
      accountId: 'acc-kna-vcb',
      accountCode: 'VCB-KNA-01',
      entityId: 'KNA-HOLDINGS',
      date: '2026-12-10',
      direction: 'inflow',
      amount: 130_000_000,
      description: 'Thu dư đợt 1',
      flowGroup: 'operating',
      contractId: 'hd-edge-1',
      installmentCode: 'D01',
      statementCode: 'VCB-OVER-1',
      confirmedByAccounting: true,
      updatedAt: '2026-12-10T08:00:00Z',
    };
    const overAlloc: ReceiptAllocationRecord = {
      id: 'alloc-over-1',
      entityId: 'KNA-HOLDINGS',
      linkedTransactionId: 'tx-over-1',
      statementCode: 'VCB-OVER-1',
      contractId: 'hd-edge-1',
      contractCode: 'HD-EDGE-01',
      installmentCode: 'D01',
      allocatedAmount: 130_000_000,
      receiptDate: '2026-12-10',
      updatedAt: '2026-12-10T08:00:00Z',
    };
    const overAnalysis = analyzeReceiptAllocations({
      transactions: [overTx],
      allocations: [overAlloc],
      contracts: [contract],
      entityFilter: 'KNA-HOLDINGS',
      asOfDateISO: '2026-12-12',
    });
    const overSummary = computeContractSummary(
      contract,
      [overTx],
      '2026-12-12',
      [overAlloc],
      overAnalysis,
    );
    // Đợt 1 thu đủ 100tr (dư 30tr tự động cấn trừ sang Đợt 2, không có số dư âm)
    expect(overSummary.installmentStates[0].remaining).toBe(0);
    expect(overSummary.installmentStates[0].directReceived).toBe(130_000_000);
    expect(overSummary.installmentStates[1].overpaymentOffset).toBe(30_000_000);
    expect(overSummary.installmentStates[1].remaining).toBe(30_000_000);

    // 2) Mã đợt sai ('D99' không tồn tại trong HĐ) -> parser báo lỗi cụ thể trường 'Mã đợt'
    const badInstParse = parseTransactionsAndReceiptsRows({
      transactionRows: [],
      receiptRows: [
        ['KNA_ROW_ID', 'Pháp nhân', 'Mã hợp đồng', 'Mã đợt', 'Số tiền phân bổ', 'Ngày thực nhận'],
        ['KNA-TTN-BADINST', 'KNA-HOLDINGS', 'HD-EDGE-01', 'D99', '20.000.000', '11/12/2026'],
      ],
      entities: DEMO_WORKSPACE.entities,
      bankAccounts: TEST_ACCOUNTS,
      contracts: [contract],
      expenses: [],
    });
    expect(badInstParse.receiptsErrorRows).toBe(1);
    expect(
      badInstParse.validationIssues.some(
        (i) => i.knaRowId === 'KNA-TTN-BADINST' && i.field === 'Mã đợt',
      ),
    ).toBe(true);

    // 3) Khoản phải thu thiếu ngày (Đợt 2 còn 30tr sau khi 30tr thu dư đợt 1 cấn trừ) và khoản chi thiếu ngày (45tr) tách vào unscheduledItems, KHÔNG nhét Tuần 1
    const missingDateExpense: ExpenseRecord = {
      id: 'exp-nodate-1',
      code: 'CP-NODATE-01',
      entityId: 'KNA-HOLDINGS',
      sourceRole: 'finance',
      department: 'Vận hành',
      vendor: 'NCC Chưa chốt ngày',
      category: 'Vận hành',
      description: 'Khoản chi chưa có ngày dự kiến',
      dueDate: '',
      plannedAmount: 45_000_000,
      actualPaidAmount: 0,
      status: 'approved',
      version: 1,
      updatedAt: '2026-12-10',
    };

    const forecast = compute13WeekForecast({
      openingBalanceAmount: 1_000_000_000,
      openingBalanceDate: '2026-01-01',
      startDateISO: '2026-12-12',
      cutoffDateISO: '2026-12-12',
      entityFilter: 'KNA-HOLDINGS',
      contracts: [contract],
      expenses: [missingDateExpense],
      transactions: [overTx],
      receiptAllocations: [overAlloc],
      allocationAnalysis: overAnalysis,
      bankAccounts: TEST_ACCOUNTS,
      investments: [],
      investmentCashflows: [],
      overdueAssessments: [],
      referenceDateISO: '2026-12-12',
    });

    expect(forecast.unscheduledReceivableTotal).toBe(30_000_000);
    expect(forecast.unscheduledExpenseTotal).toBe(45_000_000);
    expect(forecast.unscheduledItems.some((u) => u.kind === 'receivable_missing_date')).toBe(true);
    expect(forecast.unscheduledItems.some((u) => u.kind === 'expense_missing_date')).toBe(true);
    // Tuần 1 không bị cộng khống khoản thiếu ngày
    expect(forecast.buckets[0].forecastInflow).toBe(0);
    expect(forecast.buckets[0].forecastOutflow).toBe(0);
  });

  it('12.15 Ngày cuối tháng không tràn ngày, năm nhuận (2028) chính xác và hợp đồng định kỳ trên 12 kỳ sinh đủ toàn bộ kỳ', () => {
    // Ngày cuối tháng không nhuận 2027
    expect(addMonthsISO('2027-01-31', 1, 'end_of_month_clamp')).toBe('2027-02-28');
    expect(addMonthsISO('2027-01-31', 1, 'last_friday_of_month')).toBe('2027-02-26');
    expect(addMonthsISO('2027-03-31', 1, 'end_of_month_clamp')).toBe('2027-04-30');

    // Năm nhuận 2028 vs không nhuận 2027
    expect(isValidCalendarDate('2028-02-29')).toBe(true);
    expect(isValidCalendarDate('2027-02-29')).toBe(false);
    expect(parseStrictDateCell('29/02/2028').kind).toBe('valid');
    expect(parseStrictDateCell('29/02/2027').kind).toBe('invalid');
    expect(addMonthsISO('2028-01-31', 1, 'end_of_month_clamp')).toBe('2028-02-29');
    expect(addMonthsISO('2028-01-31', 1, 'last_friday_of_month')).toBe('2028-02-25');

    // Hợp đồng định kỳ 36 kỳ bắt đầu 31/01/2027 -> sinh đủ 36 đợt (không cắt về 12 kỳ) và không tràn sang tháng 3
    const rec36 = parseContractsSheetRows(
      [
        ['KNA_ROW_ID', 'Pháp nhân', 'Mã hợp đồng', 'Khách hàng', 'Loại hợp đồng', 'Ngày bắt đầu', 'Số kỳ', 'Giá trị mỗi kỳ', 'Tổng giá trị'],
        ['KNA-HD-36M', 'KNA-HOLDINGS', 'HD-REC-36', 'KH Dài hạn 3 năm', 'Định kỳ', '31/01/2027', '36', '15.000.000', '540.000.000'],
      ],
      DEMO_WORKSPACE.entities,
      { recurringDateConvention: 'last_friday_of_month' },
    );
    expect(rec36.errorRows).toBe(0);
    expect(rec36.contracts).toHaveLength(1);
    const installments = rec36.contracts[0].installments;
    expect(installments).toHaveLength(36);
    expect(installments.reduce((s, x) => s + x.expectedAmount, 0)).toBe(540_000_000);
    // Kỳ 2 (T2/2027) là Thứ Sáu cuối cùng 26/02/2027; Kỳ 14 (T2/2028 nhuận) là Thứ Sáu cuối cùng 25/02/2028
    expect(installments[1].dueDate).toBe('2027-02-26');
    expect(installments[13].dueDate).toBe('2028-02-25');
  });

  it('12.16 Gốc/lãi/cổ tức đầu tư đã có giao dịch thực không bị cộng trùng, tái tục/tái đầu tư không cộng tiền mặt và NAV tách biệt số dư theo sổ', () => {
    const investment: InvestmentRecord = {
      id: 'inv-stock-1',
      code: 'KCAP-EQ-01',
      entityId: 'KNA-HOLDINGS',
      assetClass: 'equity_fund',
      name: 'Danh mục Cổ phiếu & Quỹ mở',
      institution: 'VinaCapital',
      principalAmount: 1_200_000_000,
      currentValue: 1_500_000_000,
      expectedYieldPct: 12,
      realizedIncome: 60_000_000,
      startDate: '2026-01-10',
      maturityDate: '',
      maturityAction: 'none',
      estimatedTaxFeePct: 5,
      status: 'active',
      updatedAt: '2026-12-10',
    };

    const cfEvents: InvestmentCashflowEvent[] = [
      // 1) Cổ tức 60tr ròng (63tr - 3tr thuế) đã ghi nhận giao dịch thực đủ 60tr -> dự báo phải = 0đ (chống cộng trùng)
      {
        id: 'icf-full-settled',
        investmentId: 'inv-stock-1',
        investmentCode: 'KCAP-EQ-01',
        entityId: 'KNA-HOLDINGS',
        eventType: 'dividend_or_interest',
        title: 'Cổ tức đợt 1 (đã về tài khoản)',
        scheduledDate: '2026-12-20',
        grossAmount: 63_000_000,
        taxAndFeeAmount: 3_000_000,
        handling: 'withdraw_to_cash',
        status: 'planned',
        createdByUid: 'uid-admin',
        updatedAt: '2026-12-10',
      },
      // 2) Cổ tức đợt 2 50tr ròng mới nhận thực tế 20tr -> dự báo chỉ cộng phần còn lại 30tr
      {
        id: 'icf-partial-settled',
        investmentId: 'inv-stock-1',
        investmentCode: 'KCAP-EQ-01',
        entityId: 'KNA-HOLDINGS',
        eventType: 'dividend_or_interest',
        title: 'Cổ tức đợt 2 (đã nhận 1 phần)',
        scheduledDate: '2026-12-26',
        grossAmount: 50_000_000,
        taxAndFeeAmount: 0,
        handling: 'withdraw_to_cash',
        status: 'planned',
        createdByUid: 'uid-admin',
        updatedAt: '2026-12-10',
      },
      // 3) Tái đầu tư cổ tức 40tr -> KHÔNG cộng vào tiền mặt
      {
        id: 'icf-reinvest',
        investmentId: 'inv-stock-1',
        investmentCode: 'KCAP-EQ-01',
        entityId: 'KNA-HOLDINGS',
        eventType: 'dividend_or_interest',
        title: 'Cổ tức tái đầu tư',
        scheduledDate: '2027-01-10',
        grossAmount: 40_000_000,
        taxAndFeeAmount: 0,
        handling: 'reinvest',
        status: 'planned',
        createdByUid: 'uid-admin',
        updatedAt: '2026-12-10',
      },
    ];

    const actualTxs: TransactionRecord[] = [
      {
        id: 'tx-div-1',
        accountId: 'acc-kna-vcb',
        accountCode: 'VCB-KNA-01',
        entityId: 'KNA-HOLDINGS',
        date: '2026-12-10',
        direction: 'inflow',
        amount: 60_000_000,
        description: 'Nhận cổ tức đợt 1',
        flowGroup: 'other_finance',
        investmentId: 'inv-stock-1',
        investmentCashflowId: 'icf-full-settled',
        statementCode: 'VCB-DIV-1',
        confirmedByAccounting: true,
        updatedAt: '2026-12-10T08:00:00Z',
      },
      {
        id: 'tx-div-2-part',
        accountId: 'acc-kna-vcb',
        accountCode: 'VCB-KNA-01',
        entityId: 'KNA-HOLDINGS',
        date: '2026-12-11',
        direction: 'inflow',
        amount: 20_000_000,
        description: 'Tạm ứng cổ tức đợt 2',
        flowGroup: 'other_finance',
        investmentId: 'inv-stock-1',
        investmentCashflowId: 'icf-partial-settled',
        statementCode: 'VCB-DIV-2',
        confirmedByAccounting: true,
        updatedAt: '2026-12-11T08:00:00Z',
      },
    ];

    const forecast = compute13WeekForecast({
      openingBalanceAmount: 1_000_000_000,
      openingBalanceDate: '2026-01-01',
      startDateISO: '2026-12-12',
      cutoffDateISO: '2026-12-12',
      entityFilter: 'KNA-HOLDINGS',
      contracts: [],
      expenses: [],
      transactions: actualTxs,
      receiptAllocations: [],
      bankAccounts: TEST_ACCOUNTS,
      investments: [investment],
      investmentCashflows: cfEvents,
      overdueAssessments: [],
      referenceDateISO: '2026-12-12',
    });

    // Số dư theo sổ đầu tuần 1 = 1 tỷ + 60tr + 20tr = 1.08 tỷ (KHÔNG gộp NAV 1.5 tỷ)
    expect(forecast.buckets[0].openingBalance).toBe(1_080_000_000);
    expect(forecast.investmentNavTotal).toBe(1_500_000_000);

    // Dòng tiền đầu tư dự kiến trong 13 tuần chỉ còn đúng 30tr (phần chưa nhận của đợt 2)
    expect(forecast.totalForecastInvestmentInflow).toBe(30_000_000);
    const fullDetail = forecast.investmentDetails.find((d) => d.id === 'icf-full-settled')!;
    const partDetail = forecast.investmentDetails.find((d) => d.id === 'icf-partial-settled')!;
    const reinvDetail = forecast.investmentDetails.find((d) => d.id === 'icf-reinvest')!;
    expect(fullDetail.includedIn13Week).toBe(false);
    expect(fullDetail.forecastNetCashAmount).toBe(0);
    expect(partDetail.includedIn13Week).toBe(true);
    expect(partDetail.forecastNetCashAmount).toBe(30_000_000);
    expect(reinvDetail.includedIn13Week).toBe(false);
    expect(reinvDetail.forecastNetCashAmount).toBe(0);
  });

  it('12.17 Kỳ đã khóa chặn sửa âm thầm, hỗ trợ bút toán điều chỉnh kỳ mở và cửa sổ mở khóa tạm có lý do + audit log bất biến', () => {
    const lockedWorkspace: WorkspaceConfig = {
      ...DEMO_WORKSPACE,
      closedThroughDate: '2026-11-30',
      periodUnlockWindow: {
        unlockedFromDate: '2026-11-01',
        unlockedThroughDate: '2026-11-30',
        reason: 'Điều chỉnh phân loại chứng từ sao kê T11 theo biên bản kiểm toán nội bộ',
        unlockedByUid: 'uid-admin-1',
        unlockedByEmail: BOOTSTRAP_ADMIN_EMAIL,
        unlockedAt: '2026-12-14T08:00:00.000Z',
        expiresAt: '2026-12-14T09:00:00.000Z',
        expiresAtMs: Date.parse('2026-12-14T09:00:00.000Z'),
      },
    };

    // Kiểm tra ngày thuộc kỳ khóa vs kỳ mở
    expect(isDateLocked('2026-11-25', lockedWorkspace.closedThroughDate)).toBe(true);
    expect(isDateLocked('2026-12-01', lockedWorkspace.closedThroughDate)).toBe(false);

    // Cửa sổ mở khóa tạm: đúng người + trong hạn + trong vùng ngày -> hợp lệ; sai người hoặc hết hạn -> bị chặn
    const validMs = Date.parse('2026-12-14T08:30:00.000Z');
    const expiredMs = Date.parse('2026-12-14T09:05:00.000Z');
    expect(isDateWithinActiveUnlockWindow('2026-11-15', lockedWorkspace, 'uid-admin-1', validMs)).toBe(true);
    expect(isDateWithinActiveUnlockWindow('2026-11-15', lockedWorkspace, 'uid-other-admin', validMs)).toBe(false);
    expect(isDateWithinActiveUnlockWindow('2026-11-15', lockedWorkspace, 'uid-admin-1', expiredMs)).toBe(false);
    expect(isDateWithinActiveUnlockWindow('2026-10-15', lockedWorkspace, 'uid-admin-1', validMs)).toBe(false);

    // Bút toán điều chỉnh lập ở kỳ mở (05/12/2026) tham chiếu giao dịch kỳ khóa (20/11/2026) -> bảo toàn lịch sử T11, điều chỉnh số dư T12
    const lockedOriginalTx: TransactionRecord = {
      id: 'tx-locked-nov',
      accountId: 'acc-kna-vcb',
      accountCode: 'VCB-KNA-01',
      entityId: 'KNA-HOLDINGS',
      date: '2026-11-20',
      direction: 'outflow',
      amount: 50_000_000,
      description: 'Chi phí T11 ghi thừa 10tr',
      flowGroup: 'operating',
      statementCode: 'VCB-1120',
      confirmedByAccounting: true,
      updatedAt: '2026-11-20T08:00:00Z',
    };
    const adjustmentTx: TransactionRecord = {
      id: 'tx-adj-dec',
      accountId: 'acc-kna-vcb',
      accountCode: 'VCB-KNA-01',
      entityId: 'KNA-HOLDINGS',
      date: '2026-12-05',
      direction: 'inflow',
      amount: 10_000_000,
      description: 'Bút toán điều chỉnh giảm chi thừa T11',
      flowGroup: 'operating',
      adjustmentOfId: 'tx-locked-nov',
      adjustmentReason: 'NCC hoàn lại 10tr phần ghi thừa kỳ T11',
      statementCode: 'VCB-ADJ-1205',
      confirmedByAccounting: true,
      updatedAt: '2026-12-05T08:00:00Z',
    };

    // Chốt lịch sử T11 không bị thay đổi âm thầm (1 tỷ - 50tr = 950tr)
    expect(
      computeEntityCurrentCash({
        entityId: 'KNA-HOLDINGS',
        bankAccounts: TEST_ACCOUNTS,
        transactions: [lockedOriginalTx, adjustmentTx],
        referenceDateISO: '2026-11-30',
        fallbackOpeningDate: '2026-01-01',
      }),
    ).toBe(950_000_000);
    // Kỳ mở T12 phản ánh số dư sau điều chỉnh (950tr + 10tr = 960tr)
    expect(
      computeEntityCurrentCash({
        entityId: 'KNA-HOLDINGS',
        bankAccounts: TEST_ACCOUNTS,
        transactions: [lockedOriginalTx, adjustmentTx],
        referenceDateISO: '2026-12-12',
        fallbackOpeningDate: '2026-01-01',
      }),
    ).toBe(960_000_000);

    // Kiểm chứng Firestore Rules bắt buộc mở khóa có lý do >= 10 ký tự & audit_logs bất biến (không cho sửa/xóa)
    const rules = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
    expect(rules).toContain('!isLockedDate(resource.data.date)');
    expect(rules).toContain('isDateWithinActiveUnlockWindow(resource.data.date)');
    expect(rules).toContain('win.reason.size() >= 10');
    const auditIdx = rules.indexOf('match /audit_logs/');
    expect(auditIdx).toBeGreaterThan(-1);
    const auditBlock = rules.slice(auditIdx, auditIdx + 2200);
    expect(auditBlock).toContain('allow update, delete: if false;');
  });
});
