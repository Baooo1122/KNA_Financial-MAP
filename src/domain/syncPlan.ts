import { isDateLocked, normalizeCodeValue } from './engine.ts';
import type {
  BankAccountRecord,
  ContractRecord,
  ExpenseRecord,
  InvestmentRecord,
  ReceiptAllocationRecord,
  TransactionRecord,
} from './types.ts';
import type { SheetTabSnapshots, TabSnapshotStatus } from '../lib/googleSheetsSync.ts';

function canonicalSort(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalSort);
  }
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const val = (value as Record<string, unknown>)[key];
      if (val !== undefined) {
        out[key] = canonicalSort(val);
      }
    }
    return out;
  }
  return value;
}

function stableComparableString(obj: unknown): string {
  if (!obj || typeof obj !== 'object') return String(obj);
  const copy = { ...(obj as Record<string, unknown>) };
  delete copy.updatedAt;
  delete copy.version;
  delete copy.syncVersion;
  return JSON.stringify(canonicalSort(copy));
}

function belongsToSyncedSourceTab(params: {
  record: { id: string; sourceSpreadsheetId?: string; sourceTabName?: string };
  sourceSpreadsheetId: string;
  snapshot: TabSnapshotStatus;
  legacyPrefix: string;
}): boolean {
  const { record, sourceSpreadsheetId, snapshot, legacyPrefix } = params;
  if (!snapshot.complete) return false;
  if (record.sourceSpreadsheetId) {
    if (record.sourceSpreadsheetId !== sourceSpreadsheetId) return false;
    if (record.sourceTabName && snapshot.tabName && record.sourceTabName !== snapshot.tabName) {
      return false;
    }
    return record.id.startsWith(legacyPrefix);
  }
  return record.id.startsWith(legacyPrefix);
}

function stripRemovedHistoryFields<
  T extends { sourceRemovedAt?: string; sourceRemovedBatchId?: string },
>(rec: T): T {
  const copy = { ...rec };
  delete copy.sourceRemovedAt;
  delete copy.sourceRemovedBatchId;
  return copy;
}

export interface SheetSyncPlan {
  contractsToUpsert: Array<{ record: ContractRecord; prev?: ContractRecord; changeType: 'added' | 'updated' | 'restored' }>;
  contractsToDeactivate: ContractRecord[];
  expensesToUpsert: Array<{ record: ExpenseRecord; prev?: ExpenseRecord; changeType: 'added' | 'updated' | 'restored' }>;
  expensesToDeactivate: ExpenseRecord[];
  transactionsToUpsert: Array<{ record: TransactionRecord; changeType: 'added' | 'updated' | 'restored' }>;
  transactionsToDeactivate: TransactionRecord[];
  receiptAllocationsToUpsert: Array<{ record: ReceiptAllocationRecord; changeType: 'added' | 'updated' | 'restored' }>;
  receiptAllocationsToDeactivate: ReceiptAllocationRecord[];
  investmentsToUpsert: Array<{ record: InvestmentRecord; changeType: 'added' | 'updated' | 'restored' }>;
  investmentsToDeactivate: InvestmentRecord[];
  bankAccountsToCreate: BankAccountRecord[];
  addedCount: number;
  updatedCount: number;
  restoredCount: number;
  removedCount: number;
  skippedCount: number;
  lockedSkippedCount: number;
}

/**
 * Thuần hàm lập kế hoạch đồng bộ từ Google Sheet dựa trên KNA_ROW_ID bất biến (dùng chung cho cả đầu mối server và client):
 * - Phân biệt rõ Thêm mới (`added`), Cập nhật (`updated`), Khôi phục (`restored`), Vô hiệu mất nguồn (`source_removed`) và Không đổi (`skipped`).
 * - KHÔNG xóa cứng dữ liệu tài chính; chỉ chuyển trạng thái `source_removed` có lịch sử KHI tab xác nhận đọc snapshot đầy đủ (`complete === true`).
 * - Bảo toàn tuyệt đối giao dịch thuộc kỳ đã khóa sổ và các khoản đầu tư nhập tay trên web.
 * - Tách riêng `transactions` (sổ tiền thực duy nhất) và `receipt_allocations` (phân bổ Tiền thực nhận).
 */
export function computeSheetSyncPlan(params: {
  sourceSpreadsheetId: string;
  syncBatchId: string;
  syncVersion: number;
  nowISO?: string;
  tabSnapshots: SheetTabSnapshots;
  closedThroughDate: string;
  incomingContracts: ContractRecord[];
  existingContracts: ContractRecord[];
  incomingExpenses: ExpenseRecord[];
  existingExpenses: ExpenseRecord[];
  incomingTransactions: TransactionRecord[];
  existingTransactions: TransactionRecord[];
  incomingReceiptAllocations?: ReceiptAllocationRecord[];
  existingReceiptAllocations?: ReceiptAllocationRecord[];
  incomingInvestments: InvestmentRecord[];
  existingInvestments: InvestmentRecord[];
  discoveredBankAccounts?: BankAccountRecord[];
  existingBankAccounts?: BankAccountRecord[];
  quarantinedDocIds?: {
    contracts?: Set<string> | string[];
    expenses?: Set<string> | string[];
    transactions?: Set<string> | string[];
    receiptAllocations?: Set<string> | string[];
    investments?: Set<string> | string[];
  };
}): SheetSyncPlan {
  const {
    sourceSpreadsheetId,
    syncBatchId,
    syncVersion,
    nowISO = new Date().toISOString(),
    tabSnapshots,
    closedThroughDate,
    incomingContracts,
    existingContracts,
    incomingExpenses,
    existingExpenses,
    incomingTransactions,
    existingTransactions,
    incomingReceiptAllocations = [],
    existingReceiptAllocations = [],
    incomingInvestments,
    existingInvestments,
    discoveredBankAccounts = [],
    existingBankAccounts = [],
    quarantinedDocIds,
  } = params;

  const toSet = (input?: Set<string> | string[]): Set<string> =>
    input instanceof Set ? input : new Set(input ?? []);

  const qContracts = toSet(quarantinedDocIds?.contracts);
  const qExpenses = toSet(quarantinedDocIds?.expenses);
  const qTransactions = toSet(quarantinedDocIds?.transactions);
  const qReceiptAllocations = toSet(quarantinedDocIds?.receiptAllocations);
  const qInvestments = toSet(quarantinedDocIds?.investments);

  let addedCount = 0;
  let updatedCount = 0;
  let restoredCount = 0;
  let removedCount = 0;
  let skippedCount = 0;
  let lockedSkippedCount = 0;

  // 1. Contracts
  const contractsToUpsert: SheetSyncPlan['contractsToUpsert'] = [];
  const existingContractMap = new Map(existingContracts.map((c) => [c.id, c]));
  const incomingContractIds = new Set<string>();
  for (const raw of incomingContracts) {
    const c = stripRemovedHistoryFields({ ...raw, syncStatus: 'active' as const, syncVersion });
    incomingContractIds.add(c.id);
    const prev = existingContractMap.get(c.id);
    if (!prev) {
      contractsToUpsert.push({ record: { ...c, version: 1 }, changeType: 'added' });
      addedCount += 1;
      continue;
    }
    const wasRemoved = prev.syncStatus === 'source_removed';
    if (!wasRemoved && stableComparableString(prev) === stableComparableString(c)) {
      skippedCount += 1;
      continue;
    }
    const changeType = wasRemoved ? 'restored' : 'updated';
    contractsToUpsert.push({
      record: { ...c, version: prev.version + 1 },
      prev,
      changeType,
    });
    if (wasRemoved) restoredCount += 1;
    else updatedCount += 1;
  }
  const contractsToDeactivate: ContractRecord[] = [];
  if (tabSnapshots.contracts.complete) {
    for (const prev of existingContracts) {
      if (incomingContractIds.has(prev.id)) continue;
      if (qContracts.has(prev.id)) continue;
      if (prev.syncStatus === 'source_removed') continue;
      if (
        !belongsToSyncedSourceTab({
          record: prev,
          sourceSpreadsheetId,
          snapshot: tabSnapshots.contracts,
          legacyPrefix: 'hd-sh-',
        })
      ) {
        continue;
      }
      contractsToDeactivate.push({
        ...prev,
        syncStatus: 'source_removed',
        sourceRemovedAt: nowISO,
        sourceRemovedBatchId: syncBatchId,
        syncVersion,
        version: prev.version + 1,
        updatedAt: nowISO,
      });
      removedCount += 1;
    }
  }

  // 2. Expenses
  const expensesToUpsert: SheetSyncPlan['expensesToUpsert'] = [];
  const existingExpenseMap = new Map(existingExpenses.map((e) => [e.id, e]));
  const incomingExpenseIds = new Set<string>();
  for (const raw of incomingExpenses) {
    const e = stripRemovedHistoryFields({ ...raw, syncStatus: 'active' as const, syncVersion });
    incomingExpenseIds.add(e.id);
    const prev = existingExpenseMap.get(e.id);
    if (!prev) {
      expensesToUpsert.push({ record: { ...e, version: 1 }, changeType: 'added' });
      addedCount += 1;
      continue;
    }
    const wasRemoved = prev.syncStatus === 'source_removed';
    if (!wasRemoved && stableComparableString(prev) === stableComparableString(e)) {
      skippedCount += 1;
      continue;
    }
    const changeType = wasRemoved ? 'restored' : 'updated';
    expensesToUpsert.push({
      record: { ...e, version: prev.version + 1 },
      prev,
      changeType,
    });
    if (wasRemoved) restoredCount += 1;
    else updatedCount += 1;
  }
  const expensesToDeactivate: ExpenseRecord[] = [];
  if (tabSnapshots.expenses.complete) {
    for (const prev of existingExpenses) {
      if (incomingExpenseIds.has(prev.id)) continue;
      if (qExpenses.has(prev.id)) continue;
      if (prev.syncStatus === 'source_removed') continue;
      if (
        !belongsToSyncedSourceTab({
          record: prev,
          sourceSpreadsheetId,
          snapshot: tabSnapshots.expenses,
          legacyPrefix: 'cp-sh-',
        })
      ) {
        continue;
      }
      expensesToDeactivate.push({
        ...prev,
        syncStatus: 'source_removed',
        sourceRemovedAt: nowISO,
        sourceRemovedBatchId: syncBatchId,
        syncVersion,
        version: prev.version + 1,
        updatedAt: nowISO,
      });
      removedCount += 1;
    }
  }

  // 3. Transactions (tôn trọng kỳ khóa sổ)
  const transactionsToUpsert: SheetSyncPlan['transactionsToUpsert'] = [];
  const existingTxMap = new Map(existingTransactions.map((t) => [t.id, t]));
  const incomingTxIds = new Set<string>();
  for (const raw of incomingTransactions) {
    const t = stripRemovedHistoryFields({ ...raw, syncStatus: 'active' as const, syncVersion });
    incomingTxIds.add(t.id);
    const prev = existingTxMap.get(t.id);
    if (prev && prev.syncStatus !== 'source_removed' && stableComparableString(prev) === stableComparableString(t)) {
      skippedCount += 1;
      continue;
    }
    if (
      isDateLocked(t.date, closedThroughDate) ||
      (prev && isDateLocked(prev.date, closedThroughDate))
    ) {
      lockedSkippedCount += 1;
      continue;
    }
    if (!prev) {
      transactionsToUpsert.push({ record: t, changeType: 'added' });
      addedCount += 1;
    } else if (prev.syncStatus === 'source_removed') {
      transactionsToUpsert.push({ record: t, changeType: 'restored' });
      restoredCount += 1;
    } else {
      transactionsToUpsert.push({ record: t, changeType: 'updated' });
      updatedCount += 1;
    }
  }
  const transactionsToDeactivate: TransactionRecord[] = [];
  for (const prev of existingTransactions) {
    if (incomingTxIds.has(prev.id)) continue;
    if (qTransactions.has(prev.id)) continue;
    if (prev.syncStatus === 'source_removed') continue;
    const isRemovedReceipt = belongsToSyncedSourceTab({
      record: prev,
      sourceSpreadsheetId,
      snapshot: tabSnapshots.receipts,
      legacyPrefix: 'tx-rcpt-',
    });
    const isRemovedSheetTx = belongsToSyncedSourceTab({
      record: prev,
      sourceSpreadsheetId,
      snapshot: tabSnapshots.transactions,
      legacyPrefix: 'tx-sh-',
    });
    if (!isRemovedReceipt && !isRemovedSheetTx) continue;
    if (isDateLocked(prev.date, closedThroughDate)) {
      lockedSkippedCount += 1;
      continue;
    }
    transactionsToDeactivate.push({
      ...prev,
      syncStatus: 'source_removed',
      sourceRemovedAt: nowISO,
      sourceRemovedBatchId: syncBatchId,
      syncVersion,
      updatedAt: nowISO,
    });
    removedCount += 1;
  }

  // 3B. Receipt Allocations
  const receiptAllocationsToUpsert: SheetSyncPlan['receiptAllocationsToUpsert'] = [];
  const existingAllocMap = new Map(existingReceiptAllocations.map((a) => [a.id, a]));
  const incomingAllocIds = new Set<string>();
  for (const raw of incomingReceiptAllocations) {
    const a = stripRemovedHistoryFields({ ...raw, syncStatus: 'active' as const, syncVersion });
    incomingAllocIds.add(a.id);
    const prev = existingAllocMap.get(a.id);
    if (!prev) {
      receiptAllocationsToUpsert.push({ record: a, changeType: 'added' });
      addedCount += 1;
      continue;
    }
    const wasRemoved = prev.syncStatus === 'source_removed';
    if (!wasRemoved && stableComparableString(prev) === stableComparableString(a)) {
      skippedCount += 1;
      continue;
    }
    receiptAllocationsToUpsert.push({
      record: a,
      changeType: wasRemoved ? 'restored' : 'updated',
    });
    if (wasRemoved) restoredCount += 1;
    else updatedCount += 1;
  }
  const receiptAllocationsToDeactivate: ReceiptAllocationRecord[] = [];
  if (tabSnapshots.receipts.complete) {
    for (const prev of existingReceiptAllocations) {
      if (incomingAllocIds.has(prev.id)) continue;
      if (qReceiptAllocations.has(prev.id)) continue;
      if (prev.syncStatus === 'source_removed') continue;
      if (
        !belongsToSyncedSourceTab({
          record: prev,
          sourceSpreadsheetId,
          snapshot: tabSnapshots.receipts,
          legacyPrefix: 'rcpt-sh-',
        })
      ) {
        continue;
      }
      receiptAllocationsToDeactivate.push({
        ...prev,
        syncStatus: 'source_removed',
        sourceRemovedAt: nowISO,
        sourceRemovedBatchId: syncBatchId,
        syncVersion,
        updatedAt: nowISO,
      });
      removedCount += 1;
    }
  }

  // 4. Investments (chỉ vô hiệu nguồn Sheet `inv-sh-`, giữ nguyên khoản nhập tay `inv-...`)
  const investmentsToUpsert: SheetSyncPlan['investmentsToUpsert'] = [];
  const existingInvMap = new Map(existingInvestments.map((i) => [i.id, i]));
  const incomingInvIds = new Set<string>();
  for (const raw of incomingInvestments) {
    const inv = stripRemovedHistoryFields({ ...raw, syncStatus: 'active' as const, syncVersion });
    incomingInvIds.add(inv.id);
    const prev = existingInvMap.get(inv.id);
    if (!prev) {
      investmentsToUpsert.push({ record: inv, changeType: 'added' });
      addedCount += 1;
      continue;
    }
    const wasRemoved = prev.syncStatus === 'source_removed';
    if (!wasRemoved && stableComparableString(prev) === stableComparableString(inv)) {
      skippedCount += 1;
      continue;
    }
    investmentsToUpsert.push({
      record: inv,
      changeType: wasRemoved ? 'restored' : 'updated',
    });
    if (wasRemoved) restoredCount += 1;
    else updatedCount += 1;
  }
  const investmentsToDeactivate: InvestmentRecord[] = [];
  if (tabSnapshots.investments.complete) {
    for (const prev of existingInvestments) {
      if (incomingInvIds.has(prev.id)) continue;
      if (qInvestments.has(prev.id)) continue;
      if (prev.syncStatus === 'source_removed') continue;
      if (
        !belongsToSyncedSourceTab({
          record: prev,
          sourceSpreadsheetId,
          snapshot: tabSnapshots.investments,
          legacyPrefix: 'inv-sh-',
        })
      ) {
        continue;
      }
      investmentsToDeactivate.push({
        ...prev,
        syncStatus: 'source_removed',
        sourceRemovedAt: nowISO,
        sourceRemovedBatchId: syncBatchId,
        syncVersion,
        updatedAt: nowISO,
      });
      removedCount += 1;
    }
  }

  // 5. Bank accounts mới phát hiện từ tab Giao dịch (không ghi đè số dư đầu kỳ có sẵn)
  const existingAccIds = new Set(existingBankAccounts.map((a) => a.id));
  const existingAccPairs = new Set(
    existingBankAccounts.map((a) => `${a.entityId}::${normalizeCodeValue(a.accountCode)}`),
  );
  const bankAccountsToCreate = discoveredBankAccounts.filter(
    (acc) =>
      !existingAccIds.has(acc.id) &&
      !existingAccPairs.has(`${acc.entityId}::${normalizeCodeValue(acc.accountCode)}`),
  );

  return {
    contractsToUpsert,
    contractsToDeactivate,
    expensesToUpsert,
    expensesToDeactivate,
    transactionsToUpsert,
    transactionsToDeactivate,
    receiptAllocationsToUpsert,
    receiptAllocationsToDeactivate,
    investmentsToUpsert,
    investmentsToDeactivate,
    bankAccountsToCreate,
    addedCount,
    updatedCount,
    restoredCount,
    removedCount,
    skippedCount,
    lockedSkippedCount,
  };
}
