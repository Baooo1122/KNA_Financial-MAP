import {
  analyzeReceiptAllocations,
  compute13WeekForecast,
  computeContractSummary,
  computeEntityCurrentCash,
  computeExpenseMetrics,
  isActiveRecord,
} from './engine.ts';
import type {
  ApprovedReceivableReduction,
  BankAccountRecord,
  ContractRecord,
  EntityKpiAggregate,
  ExpenseRecord,
  InvestmentRecord,
  ReceiptAllocationRecord,
  ReconciliationAllocationOverride,
  ReportAggregateSnapshot,
  RequiredSheetTabKey,
  SheetRowValidationIssue,
  SyncRecordStatus,
  TabDataQualityReport,
  TransactionRecord,
  UnpublishedSnapshotNotice,
  WorkspaceConfig,
} from './types.ts';

export interface ComputeReportAggregateInput {
  workspace: WorkspaceConfig;
  contracts: ContractRecord[];
  expenses: ExpenseRecord[];
  bankAccounts: BankAccountRecord[];
  transactions: TransactionRecord[];
  receiptAllocations: ReceiptAllocationRecord[];
  investments: InvestmentRecord[];
  referenceDateISO: string;
  syncVersion: number;
  computedBy: 'backend_api' | 'client_fallback' | 'demo';
  sourceSpreadsheetTitle?: string;
  tabReports?: TabDataQualityReport[];
  validationIssues?: SheetRowValidationIssue[];
  unpublishedSync?: UnpublishedSnapshotNotice;
  reconciliationOverrides?: ReconciliationAllocationOverride[];
  approvedReductions?: ApprovedReceivableReduction[];
  nowISO?: string;
}

function buildEntityAggregate(params: {
  entityId: string;
  workspace: WorkspaceConfig;
  contracts: ContractRecord[];
  expenses: ExpenseRecord[];
  bankAccounts: BankAccountRecord[];
  transactions: TransactionRecord[];
  receiptAllocations: ReceiptAllocationRecord[];
  investments: InvestmentRecord[];
  referenceDateISO: string;
  reconciliationOverrides?: ReconciliationAllocationOverride[];
  approvedReductions?: ApprovedReceivableReduction[];
}): EntityKpiAggregate {
  const {
    entityId,
    workspace,
    contracts,
    expenses,
    bankAccounts,
    transactions,
    receiptAllocations,
    investments,
    referenceDateISO,
    reconciliationOverrides,
    approvedReductions,
  } = params;

  const isAll = entityId === 'ALL';
  const activeContracts = contracts.filter(
    (c) => isActiveRecord(c) && (isAll || c.entityId === entityId),
  );
  const activeExpenses = expenses.filter(
    (e) => isActiveRecord(e) && (isAll || e.entityId === entityId),
  );
  const activeTransactions = transactions.filter(
    (t) => isActiveRecord(t) && (isAll || t.entityId === entityId),
  );
  const activeAllocations = receiptAllocations.filter(
    (a) => isActiveRecord(a) && (isAll || a.entityId === entityId),
  );
  const activeInvestments = investments.filter(
    (inv) => isActiveRecord(inv) && (isAll || inv.entityId === entityId),
  );

  const allocAnalysis = analyzeReceiptAllocations({
    transactions: activeTransactions,
    allocations: activeAllocations,
    contracts: activeContracts,
  });

  const currentCash = isAll
    ? (compute13WeekForecast({
        openingBalanceAmount: workspace.openingBalanceAmount,
        openingBalanceDate: workspace.openingBalanceDate,
        startDateISO: referenceDateISO,
        entityFilter: 'ALL',
        contracts: activeContracts,
        expenses: activeExpenses,
        transactions: activeTransactions,
        receiptAllocations: activeAllocations,
        allocationAnalysis: allocAnalysis,
        bankAccounts,
        referenceDateISO,
        reconciliationOverrides,
        approvedReductions,
      }).buckets[0]?.openingBalance ?? workspace.openingBalanceAmount)
    : computeEntityCurrentCash({
        entityId,
        bankAccounts,
        transactions: activeTransactions,
        referenceDateISO,
        fallbackOpeningDate: workspace.openingBalanceDate,
      });

  const contractSummaries = activeContracts.map((c) =>
    computeContractSummary(
      c,
      activeTransactions,
      referenceDateISO,
      activeAllocations,
      allocAnalysis,
      {
        reconciliationOverrides,
        approvedReductions,
      },
    ),
  );

  let totalReceivableRemaining = 0;
  let overdueReceivableCount = 0;
  let overdueReceivableAmount = 0;
  for (const s of contractSummaries) {
    totalReceivableRemaining += s.totalRemaining;
    for (const inst of s.installmentStates) {
      if (inst.isOverdue && inst.remaining > 0) {
        overdueReceivableCount += 1;
        overdueReceivableAmount += inst.remaining;
      }
    }
  }

  let totalPayableRemaining = 0;
  let overduePayableCount = 0;
  let overduePayableAmount = 0;
  for (const e of activeExpenses) {
    const m = computeExpenseMetrics(e, referenceDateISO);
    totalPayableRemaining += m.remainingExpected;
    if (m.isOverdue && m.remainingExpected > 0) {
      overduePayableCount += 1;
      overduePayableAmount += m.remainingExpected;
    }
  }

  let investmentPrincipal = 0;
  let investmentCurrentValue = 0;
  let investmentRealized = 0;
  for (const inv of activeInvestments) {
    investmentPrincipal += inv.principalAmount;
    investmentCurrentValue += inv.currentValue;
    investmentRealized += inv.realizedIncome;
  }
  const investmentGain = investmentCurrentValue - investmentPrincipal + investmentRealized;

  return {
    entityId,
    currentCash,
    totalReceivableRemaining,
    overdueReceivableCount,
    overdueReceivableAmount,
    totalPayableRemaining,
    overduePayableCount,
    overduePayableAmount,
    netPosition: currentCash + totalReceivableRemaining - totalPayableRemaining,
    unallocatedOperatingCash: allocAnalysis.totalUnallocatedOperatingCash,
    unmatchedAllocationCount: allocAnalysis.unmatchedAllocations.length,
    overAllocatedTxCount: allocAnalysis.overAllocatedTransactions.length,
    investmentPrincipal,
    investmentCurrentValue,
    investmentGain,
    activeContractCount: activeContracts.length,
    activeExpenseCount: activeExpenses.length,
    activeTransactionCount: activeTransactions.length,
    activeAllocationCount: activeAllocations.length,
    activeInvestmentCount: activeInvestments.length,
  };
}

/**
 * Xây dựng báo cáo 5 tab mặc định từ tập bản ghi hiện có (dùng cho Chế độ mẫu hoặc bản ghi trước lần đồng bộ mới).
 */
export function buildSyntheticTabReports(params: {
  workspace: WorkspaceConfig;
  contracts: ContractRecord[];
  receiptAllocations: ReceiptAllocationRecord[];
  expenses: ExpenseRecord[];
  transactions: TransactionRecord[];
  investments: InvestmentRecord[];
}): TabDataQualityReport[] {
  const mapping = params.workspace.sheetTabNames;
  const activeCount = <T extends { syncStatus?: SyncRecordStatus }>(items: T[]) =>
    items.filter((i) => isActiveRecord(i)).length;
  const rows: Array<{
    tabKey: RequiredSheetTabKey;
    expectedLabel: string;
    count: number;
  }> = [
    {
      tabKey: 'contracts',
      expectedLabel: mapping?.contracts || 'Danh mục hợp đồng',
      count: activeCount(params.contracts),
    },
    {
      tabKey: 'receipts',
      expectedLabel: mapping?.receipts || 'Tiền thực nhận',
      count: activeCount(params.receiptAllocations),
    },
    {
      tabKey: 'expenses',
      expectedLabel: mapping?.expenses || 'Chi phí',
      count: activeCount(params.expenses),
    },
    {
      tabKey: 'transactions',
      expectedLabel: mapping?.transactions || 'Giao dịch thu chi',
      count: activeCount(params.transactions),
    },
    {
      tabKey: 'investments',
      expectedLabel: mapping?.investments || 'Đầu tư tài chính',
      count: activeCount(params.investments),
    },
  ];

  return rows.map((r) => ({
    tabKey: r.tabKey,
    expectedLabel: r.expectedLabel,
    matchedTabName: r.expectedLabel,
    exists: true,
    headerFound: true,
    structureValid: true,
    missingColumns: [],
    scannedRows: r.count + 1,
    scannedColumns: 12,
    sourceRows: r.count,
    validRows: r.count,
    errorRows: 0,
    truncated: false,
    writeBackOk: true,
    complete: true,
    issues: [],
  }));
}

/**
 * Thuần hàm tổng hợp toàn bộ KPI tài chính (hợp nhất và từng pháp nhân) cùng thống kê chất lượng 5 tab.
 * Được dùng chung giữa Backend Express (`/api/reports/aggregate`), Firestore Aggregate Snapshot và trình duyệt.
 */
export function computeReportAggregateSnapshot(
  input: ComputeReportAggregateInput,
): ReportAggregateSnapshot {
  const nowISO = input.nowISO || new Date().toISOString();
  const tabReports =
    input.tabReports && input.tabReports.length > 0
      ? input.tabReports
      : buildSyntheticTabReports({
          workspace: input.workspace,
          contracts: input.contracts,
          receiptAllocations: input.receiptAllocations,
          expenses: input.expenses,
          transactions: input.transactions,
          investments: input.investments,
        });

  const missingTabKeys: RequiredSheetTabKey[] = [];
  const invalidStructureTabKeys: RequiredSheetTabKey[] = [];
  let totalSourceRows = 0;
  let totalValidRows = 0;
  let totalErrorRows = 0;

  for (const r of tabReports) {
    totalSourceRows += r.sourceRows;
    totalValidRows += r.validRows;
    totalErrorRows += r.errorRows;
    if (!r.exists) missingTabKeys.push(r.tabKey);
    else if (!r.headerFound || !r.structureValid) invalidStructureTabKeys.push(r.tabKey);
  }

  const allRequiredTabsValid =
    tabReports.length === 5 &&
    missingTabKeys.length === 0 &&
    invalidStructureTabKeys.length === 0 &&
    tabReports.every((r) => r.complete);

  const consolidated = buildEntityAggregate({
    entityId: 'ALL',
    workspace: input.workspace,
    contracts: input.contracts,
    expenses: input.expenses,
    bankAccounts: input.bankAccounts,
    transactions: input.transactions,
    receiptAllocations: input.receiptAllocations,
    investments: input.investments,
    referenceDateISO: input.referenceDateISO,
    reconciliationOverrides: input.reconciliationOverrides,
    approvedReductions: input.approvedReductions,
  });

  const byEntity: Record<string, EntityKpiAggregate> = {};
  for (const ent of input.workspace.entities) {
    byEntity[ent.id] = buildEntityAggregate({
      entityId: ent.id,
      workspace: input.workspace,
      contracts: input.contracts,
      expenses: input.expenses,
      bankAccounts: input.bankAccounts,
      transactions: input.transactions,
      receiptAllocations: input.receiptAllocations,
      investments: input.investments,
      referenceDateISO: input.referenceDateISO,
      reconciliationOverrides: input.reconciliationOverrides,
      approvedReductions: input.approvedReductions,
    });
  }

  return {
    id: 'kna-main',
    syncVersion: Math.max(0, Math.floor(input.syncVersion)),
    referenceDateISO: input.referenceDateISO,
    computedAt: nowISO,
    computedBy: input.computedBy,
    ...(input.sourceSpreadsheetTitle
      ? { sourceSpreadsheetTitle: input.sourceSpreadsheetTitle.slice(0, 180) }
      : {}),
    allRequiredTabsValid,
    missingTabKeys,
    invalidStructureTabKeys,
    totalSourceRows,
    totalValidRows,
    totalErrorRows,
    tabReports,
    ...(input.validationIssues && input.validationIssues.length > 0
      ? { validationIssues: input.validationIssues.slice(0, 200) }
      : {}),
    ...(input.unpublishedSync ? { unpublishedSync: input.unpublishedSync } : {}),
    consolidated,
    byEntity,
    updatedAt: nowISO,
  };
}

/**
 * Bảo toàn nguyên vẹn bản chụp KPI hợp lệ gần nhất (consolidated, byEntity, syncVersion, tabReports)
 * khi bản đồng bộ mới từ Google Sheet chưa đạt điều kiện đầy đủ, chỉ gắn thông báo chưa công bố.
 */
export function attachUnpublishedSyncNotice(params: {
  lastValidAggregate: ReportAggregateSnapshot;
  notice: UnpublishedSnapshotNotice;
}): ReportAggregateSnapshot {
  return {
    ...params.lastValidAggregate,
    unpublishedSync: {
      ...params.notice,
      validationIssues: params.notice.validationIssues.slice(0, 100),
    },
    updatedAt: params.notice.attemptedAt,
  };
}

/**
 * Thuần hàm phân trang hiển thị bảng trên giao diện — CHỈ cắt danh sách dòng hiển thị,
 * tuyệt đối không ảnh hưởng tới tập dữ liệu dùng để tính tổng KPI.
 */
export function paginateRows<T>(
  rows: readonly T[],
  page: number,
  pageSize: number,
): {
  items: T[];
  page: number;
  pageSize: number;
  totalItems: number;
  totalPages: number;
  startIndex: number;
  endIndex: number;
} {
  const safeSize = Math.max(1, Math.floor(pageSize));
  const totalItems = rows.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / safeSize));
  const safePage = Math.min(Math.max(1, Math.floor(page)), totalPages);
  const startIdx0 = (safePage - 1) * safeSize;
  const items = rows.slice(startIdx0, startIdx0 + safeSize);
  return {
    items,
    page: safePage,
    pageSize: safeSize,
    totalItems,
    totalPages,
    startIndex: totalItems === 0 ? 0 : startIdx0 + 1,
    endIndex: Math.min(totalItems, startIdx0 + items.length),
  };
}
