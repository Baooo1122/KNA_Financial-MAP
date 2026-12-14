import { isDateLocked, normalizeCodeValue } from './engine.ts';
import type {
  BankAccountRecord,
  ContractRecord,
  ExpenseRecord,
  InvestmentRecord,
  ReceiptAllocationRecord,
  SyncPreservedChangeEvent,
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

function formatMoneyCompact(val: number): string {
  return `${Math.round(val).toLocaleString('vi-VN')}đ`;
}

function isTransactionWebEnriched(prev: TransactionRecord): boolean {
  return Boolean(prev.confirmedByAccounting || prev.appEnrichedAt || prev.appEnrichmentNote);
}

function isInvestmentWebEnriched(prev: InvestmentRecord): boolean {
  return Boolean(
    prev.appEnrichedAt ||
      prev.appEnrichmentNote ||
      prev.maturityAction !== undefined ||
      prev.estimatedTaxFeePct !== undefined,
  );
}

/**
 * Hợp nhất Giao dịch thu chi theo quy tắc ưu tiên:
 * - Google Sheet làm chủ sổ gốc (ngày, chiều thu/chi, số tiền, tài khoản, pháp nhân, diễn giải, nhóm dòng tiền, mã chuyển nội bộ, mã sao kê gốc).
 * - Web làm chủ phần bổ sung (xác nhận đối chiếu kế toán `confirmedByAccounting`, mã sao kê gắn bổ sung khi Sheet trống, ghi chú/dấu vết bổ sung).
 * - Nếu Sheet thay đổi sổ gốc trên dòng đã có xác nhận/bổ sung từ Web -> giữ nguyên phần Web, gắn cờ `syncReviewRequired = true` và trả về sự kiện lịch sử.
 */
function mergeTransactionWithWebPrecedence(params: {
  incoming: TransactionRecord;
  prev: TransactionRecord;
  syncBatchId: string;
  nowISO: string;
}): {
  merged: TransactionRecord;
  changeEvent: SyncPreservedChangeEvent | null;
} {
  const { incoming, prev, syncBatchId, nowISO } = params;
  const hasWebEnrichment = isTransactionWebEnriched(prev);
  const preservedFields: string[] = [];

  // Bảo toàn xác nhận đối chiếu từ Web (parser Sheet luôn đặt false)
  const merged: TransactionRecord = {
    ...incoming,
    confirmedByAccounting: prev.confirmedByAccounting,
  };
  if (prev.confirmedByAccounting) {
    preservedFields.push('confirmedByAccounting=true');
  }

  // Bảo toàn mã sao kê gắn bổ sung trên Web nếu ô trên Google Sheet đang trống
  const incomingStmt = incoming.statementCode?.trim() || '';
  const prevStmt = prev.statementCode?.trim() || '';
  if (!incomingStmt && prevStmt) {
    merged.statementCode = prevStmt;
    preservedFields.push(`statementCode=${prevStmt}`);
  }

  // Bảo toàn siêu dữ liệu bổ sung & lịch sử rà soát của Web
  if (prev.appEnrichedAt) merged.appEnrichedAt = prev.appEnrichedAt;
  if (prev.appEnrichedByEmail) merged.appEnrichedByEmail = prev.appEnrichedByEmail;
  if (prev.appEnrichmentNote) {
    merged.appEnrichmentNote = prev.appEnrichmentNote;
    preservedFields.push('appEnrichmentNote');
  }
  if (prev.adjustmentOfId) merged.adjustmentOfId = prev.adjustmentOfId;
  if (prev.adjustmentReason) merged.adjustmentReason = prev.adjustmentReason;
  if (prev.syncReviewedAt) merged.syncReviewedAt = prev.syncReviewedAt;
  if (prev.syncReviewedByEmail) merged.syncReviewedByEmail = prev.syncReviewedByEmail;
  if (prev.syncReviewRequired) {
    merged.syncReviewRequired = true;
    if (prev.syncReviewSummary) merged.syncReviewSummary = prev.syncReviewSummary;
    if (prev.syncReviewBatchId) merged.syncReviewBatchId = prev.syncReviewBatchId;
    if (prev.syncReviewDetectedAt) merged.syncReviewDetectedAt = prev.syncReviewDetectedAt;
  }

  // So sánh các trường Sổ gốc do Google Sheet quản lý
  const diffs: string[] = [];
  const beforeParts: string[] = [];
  const afterParts: string[] = [];

  if (prev.date !== merged.date) {
    diffs.push(`Ngày: ${prev.date} → ${merged.date}`);
    beforeParts.push(`ngày=${prev.date}`);
    afterParts.push(`ngày=${merged.date}`);
  }
  if (prev.direction !== merged.direction) {
    const prevDir = prev.direction === 'inflow' ? 'Thu' : 'Chi';
    const nextDir = merged.direction === 'inflow' ? 'Thu' : 'Chi';
    diffs.push(`Chiều: ${prevDir} → ${nextDir}`);
    beforeParts.push(`chiều=${prevDir}`);
    afterParts.push(`chiều=${nextDir}`);
  }
  if (prev.amount !== merged.amount) {
    diffs.push(`Số tiền: ${formatMoneyCompact(prev.amount)} → ${formatMoneyCompact(merged.amount)}`);
    beforeParts.push(`tiền=${formatMoneyCompact(prev.amount)}`);
    afterParts.push(`tiền=${formatMoneyCompact(merged.amount)}`);
  }
  if (prev.accountCode !== merged.accountCode || prev.accountId !== merged.accountId) {
    diffs.push(`Tài khoản: ${prev.accountCode || prev.accountId} → ${merged.accountCode || merged.accountId}`);
    beforeParts.push(`tk=${prev.accountCode || prev.accountId}`);
    afterParts.push(`tk=${merged.accountCode || merged.accountId}`);
  }
  if (prev.entityId !== merged.entityId) {
    diffs.push(`Pháp nhân: ${prev.entityId} → ${merged.entityId}`);
    beforeParts.push(`pn=${prev.entityId}`);
    afterParts.push(`pn=${merged.entityId}`);
  }
  if ((prev.flowGroup || 'operating') !== (merged.flowGroup || 'operating')) {
    diffs.push(`Nhóm dòng tiền: ${prev.flowGroup || 'operating'} → ${merged.flowGroup || 'operating'}`);
    beforeParts.push(`nhóm=${prev.flowGroup || 'operating'}`);
    afterParts.push(`nhóm=${merged.flowGroup || 'operating'}`);
  }
  if ((prev.transferGroupCode || '') !== (merged.transferGroupCode || '')) {
    diffs.push(`Mã chuyển NB: ${prev.transferGroupCode || '(trống)'} → ${merged.transferGroupCode || '(trống)'}`);
    beforeParts.push(`mãCNB=${prev.transferGroupCode || '(trống)'}`);
    afterParts.push(`mãCNB=${merged.transferGroupCode || '(trống)'}`);
  }
  if (incomingStmt && prevStmt && incomingStmt !== prevStmt) {
    diffs.push(`Mã sao kê: ${prevStmt} → ${incomingStmt}`);
    beforeParts.push(`saoKê=${prevStmt}`);
    afterParts.push(`saoKê=${incomingStmt}`);
  }
  if (prev.description !== merged.description) {
    diffs.push('Diễn giải đã đổi');
    beforeParts.push(`diễnGiải="${prev.description.slice(0, 60)}"`);
    afterParts.push(`diễnGiải="${merged.description.slice(0, 60)}"`);
  }

  if (hasWebEnrichment && (diffs.length > 0 || prev.syncStatus === 'source_removed')) {
    const summaryText = (
      diffs.length > 0
        ? `Sheet thay đổi trên dòng đã đối chiếu/bổ sung: ${diffs.join('; ')}`
        : 'Dòng đã đối chiếu/bổ sung được khôi phục lại trên Google Sheet.'
    ).slice(0, 480);

    merged.syncReviewRequired = true;
    merged.syncReviewSummary = summaryText;
    merged.syncReviewBatchId = syncBatchId.slice(0, 128);
    merged.syncReviewDetectedAt = nowISO;

    const changeEvent: SyncPreservedChangeEvent = {
      recordType: 'transaction',
      recordId: merged.id,
      recordCode: merged.statementCode || merged.knaRowId || merged.id,
      entityId: merged.entityId,
      changeKind: 'sheet_updated_enriched_record',
      summary: summaryText,
      beforeSnapshot: (
        beforeParts.length > 0 ? beforeParts.join(', ') : `status=${prev.syncStatus || 'active'}`
      ).slice(0, 1000),
      afterSnapshot: (
        `${afterParts.length > 0 ? afterParts.join(', ') : 'khôi phục từ Sheet'} | Giữ phần Web: ${
          preservedFields.join(', ') || 'dấu vết Web'
        }`
      ).slice(0, 1000),
      preservedFields,
      syncBatchId,
      detectedAt: nowISO,
    };
    return { merged, changeEvent };
  }

  return { merged, changeEvent: null };
}

/**
 * Hợp nhất Danh mục Đầu tư theo quy tắc ưu tiên:
 * - Google Sheet làm chủ sổ gốc (mã, pháp nhân, loại tài sản, tên, tổ chức, vốn gốc, NAV, lợi suất, lãi thực nhận, ngày giải ngân, ngày đáo hạn, trạng thái).
 * - Web làm chủ phần bổ sung vận hành (hướng đáo hạn `maturityAction`, thuế/phí ước tính `estimatedTaxFeePct`, ghi chú vận hành `appEnrichmentNote`).
 * - Nếu Sheet thay đổi sổ gốc trên vị thế đã có thiết lập bổ sung từ Web -> giữ nguyên thiết lập Web, gắn cờ `syncReviewRequired = true` và ghi nhận lịch sử thay đổi.
 */
function mergeInvestmentWithWebPrecedence(params: {
  incoming: InvestmentRecord;
  prev: InvestmentRecord;
  syncBatchId: string;
  nowISO: string;
}): {
  merged: InvestmentRecord;
  changeEvent: SyncPreservedChangeEvent | null;
} {
  const { incoming, prev, syncBatchId, nowISO } = params;
  const hasWebEnrichment = isInvestmentWebEnriched(prev);
  const preservedFields: string[] = [];

  const merged: InvestmentRecord = {
    ...incoming,
  };

  // Bảo toàn chính sách thanh khoản & thuế/phí đã cấu hình trên Web
  if (prev.maturityAction !== undefined) {
    merged.maturityAction = prev.maturityAction;
    preservedFields.push(`maturityAction=${prev.maturityAction}`);
  }
  if (prev.estimatedTaxFeePct !== undefined) {
    merged.estimatedTaxFeePct = prev.estimatedTaxFeePct;
    preservedFields.push(`taxFee=${prev.estimatedTaxFeePct}%`);
  }
  if (prev.appEnrichedAt) merged.appEnrichedAt = prev.appEnrichedAt;
  if (prev.appEnrichedByEmail) merged.appEnrichedByEmail = prev.appEnrichedByEmail;
  if (prev.appEnrichmentNote) {
    merged.appEnrichmentNote = prev.appEnrichmentNote;
    preservedFields.push('appEnrichmentNote');
  }
  if (prev.syncReviewedAt) merged.syncReviewedAt = prev.syncReviewedAt;
  if (prev.syncReviewedByEmail) merged.syncReviewedByEmail = prev.syncReviewedByEmail;
  if (prev.syncReviewRequired) {
    merged.syncReviewRequired = true;
    if (prev.syncReviewSummary) merged.syncReviewSummary = prev.syncReviewSummary;
    if (prev.syncReviewBatchId) merged.syncReviewBatchId = prev.syncReviewBatchId;
    if (prev.syncReviewDetectedAt) merged.syncReviewDetectedAt = prev.syncReviewDetectedAt;
  }

  const diffs: string[] = [];
  const beforeParts: string[] = [];
  const afterParts: string[] = [];

  if (prev.principalAmount !== merged.principalAmount) {
    diffs.push(`Vốn gốc: ${formatMoneyCompact(prev.principalAmount)} → ${formatMoneyCompact(merged.principalAmount)}`);
    beforeParts.push(`vốnGốc=${formatMoneyCompact(prev.principalAmount)}`);
    afterParts.push(`vốnGốc=${formatMoneyCompact(merged.principalAmount)}`);
  }
  if (prev.currentValue !== merged.currentValue) {
    diffs.push(`NAV: ${formatMoneyCompact(prev.currentValue)} → ${formatMoneyCompact(merged.currentValue)}`);
    beforeParts.push(`NAV=${formatMoneyCompact(prev.currentValue)}`);
    afterParts.push(`NAV=${formatMoneyCompact(merged.currentValue)}`);
  }
  if (prev.expectedYieldPct !== merged.expectedYieldPct) {
    diffs.push(`Lợi suất: ${prev.expectedYieldPct}% → ${merged.expectedYieldPct}%`);
    beforeParts.push(`lợiSuất=${prev.expectedYieldPct}%`);
    afterParts.push(`lợiSuất=${merged.expectedYieldPct}%`);
  }
  if (prev.realizedIncome !== merged.realizedIncome) {
    diffs.push(`Lãi thực nhận: ${formatMoneyCompact(prev.realizedIncome)} → ${formatMoneyCompact(merged.realizedIncome)}`);
    beforeParts.push(`lãiThực=${formatMoneyCompact(prev.realizedIncome)}`);
    afterParts.push(`lãiThực=${formatMoneyCompact(merged.realizedIncome)}`);
  }
  if (prev.startDate !== merged.startDate) {
    diffs.push(`Ngày giải ngân: ${prev.startDate} → ${merged.startDate}`);
    beforeParts.push(`giảiNgân=${prev.startDate}`);
    afterParts.push(`giảiNgân=${merged.startDate}`);
  }
  if ((prev.maturityDate || '') !== (merged.maturityDate || '')) {
    diffs.push(`Ngày đáo hạn: ${prev.maturityDate || 'Mở'} → ${merged.maturityDate || 'Mở'}`);
    beforeParts.push(`đáoHạn=${prev.maturityDate || 'Mở'}`);
    afterParts.push(`đáoHạn=${merged.maturityDate || 'Mở'}`);
  }
  if (prev.assetClass !== merged.assetClass) {
    diffs.push(`Loại tài sản: ${prev.assetClass} → ${merged.assetClass}`);
    beforeParts.push(`loại=${prev.assetClass}`);
    afterParts.push(`loại=${merged.assetClass}`);
  }
  if (prev.entityId !== merged.entityId) {
    diffs.push(`Pháp nhân: ${prev.entityId} → ${merged.entityId}`);
    beforeParts.push(`pn=${prev.entityId}`);
    afterParts.push(`pn=${merged.entityId}`);
  }
  if (prev.status !== merged.status) {
    diffs.push(`Trạng thái: ${prev.status} → ${merged.status}`);
    beforeParts.push(`tt=${prev.status}`);
    afterParts.push(`tt=${merged.status}`);
  }
  if (prev.name !== merged.name || prev.institution !== merged.institution || prev.code !== merged.code) {
    diffs.push(`Thông tin mô tả (${prev.code} → ${merged.code})`);
    beforeParts.push(`${prev.code} / ${prev.name.slice(0, 40)}`);
    afterParts.push(`${merged.code} / ${merged.name.slice(0, 40)}`);
  }

  if (hasWebEnrichment && (diffs.length > 0 || prev.syncStatus === 'source_removed')) {
    const summaryText = (
      diffs.length > 0
        ? `Sheet cập nhật vị thế đã cài chính sách Web: ${diffs.join('; ')}`
        : 'Vị thế đầu tư có chính sách Web được khôi phục lại trên Google Sheet.'
    ).slice(0, 480);

    merged.syncReviewRequired = true;
    merged.syncReviewSummary = summaryText;
    merged.syncReviewBatchId = syncBatchId.slice(0, 128);
    merged.syncReviewDetectedAt = nowISO;

    const changeEvent: SyncPreservedChangeEvent = {
      recordType: 'investment',
      recordId: merged.id,
      recordCode: merged.code,
      entityId: merged.entityId,
      changeKind: 'sheet_updated_enriched_record',
      summary: summaryText,
      beforeSnapshot: (
        beforeParts.length > 0 ? beforeParts.join(', ') : `status=${prev.syncStatus || 'active'}`
      ).slice(0, 1000),
      afterSnapshot: (
        `${afterParts.length > 0 ? afterParts.join(', ') : 'khôi phục từ Sheet'} | Giữ phần Web: ${
          preservedFields.join(', ') || 'chính sách Web'
        }`
      ).slice(0, 1000),
      preservedFields,
      syncBatchId,
      detectedAt: nowISO,
    };
    return { merged, changeEvent };
  }

  return { merged, changeEvent: null };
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
  preservedChangeEvents: SyncPreservedChangeEvent[];
  reviewFlaggedCount: number;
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
 * - Áp dụng quy tắc ưu tiên nguồn dữ liệu: Google Sheet làm chủ sổ gốc; Web làm chủ phần bổ sung (xác nhận đối chiếu sao kê, chính sách đáo hạn/thuế phí).
 * - Khi Sheet thay đổi hoặc gỡ dòng đã có xác nhận/bổ sung từ Web: KHÔNG ghi đè âm thầm — tự động bảo toàn phần Web, gắn cờ `syncReviewRequired = true` và sinh `preservedChangeEvents` để ghi lịch sử.
 * - KHÔNG xóa cứng dữ liệu tài chính; bảo toàn tuyệt đối giao dịch thuộc kỳ đã khóa sổ và bản ghi không thuộc nguồn Sheet.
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
  const preservedChangeEvents: SyncPreservedChangeEvent[] = [];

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

  // 3. Transactions (tôn trọng kỳ khóa sổ & bảo toàn phần bổ sung Web + chống ghi đè âm thầm)
  const transactionsToUpsert: SheetSyncPlan['transactionsToUpsert'] = [];
  const existingTxMap = new Map(existingTransactions.map((t) => [t.id, t]));
  const incomingTxIds = new Set<string>();
  for (const raw of incomingTransactions) {
    const incomingTx = stripRemovedHistoryFields({ ...raw, syncStatus: 'active' as const, syncVersion });
    incomingTxIds.add(incomingTx.id);
    const prev = existingTxMap.get(incomingTx.id);

    if (prev) {
      const { merged, changeEvent } = mergeTransactionWithWebPrecedence({
        incoming: incomingTx,
        prev,
        syncBatchId,
        nowISO,
      });

      if (
        prev.syncStatus !== 'source_removed' &&
        !changeEvent &&
        stableComparableString(prev) === stableComparableString(merged)
      ) {
        skippedCount += 1;
        continue;
      }

      if (
        isDateLocked(merged.date, closedThroughDate) ||
        isDateLocked(prev.date, closedThroughDate)
      ) {
        lockedSkippedCount += 1;
        continue;
      }

      if (changeEvent) {
        preservedChangeEvents.push(changeEvent);
      }

      if (prev.syncStatus === 'source_removed') {
        transactionsToUpsert.push({ record: merged, changeType: 'restored' });
        restoredCount += 1;
      } else {
        transactionsToUpsert.push({ record: merged, changeType: 'updated' });
        updatedCount += 1;
      }
      continue;
    }

    if (isDateLocked(incomingTx.date, closedThroughDate)) {
      lockedSkippedCount += 1;
      continue;
    }
    transactionsToUpsert.push({ record: incomingTx, changeType: 'added' });
    addedCount += 1;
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
    const wasEnriched = isTransactionWebEnriched(prev);
    const removedSummary =
      'Dòng giao dịch đã bị gỡ khỏi Google Sheet sau khi đã có xác nhận/bổ sung trên Web (đã bảo toàn lịch sử).';
    const deactivated: TransactionRecord = {
      ...prev,
      syncStatus: 'source_removed',
      sourceRemovedAt: nowISO,
      sourceRemovedBatchId: syncBatchId,
      syncVersion,
      updatedAt: nowISO,
      ...(wasEnriched
        ? {
            syncReviewRequired: true,
            syncReviewSummary: removedSummary,
            syncReviewBatchId: syncBatchId.slice(0, 128),
            syncReviewDetectedAt: nowISO,
          }
        : {}),
    };
    transactionsToDeactivate.push(deactivated);
    removedCount += 1;
    if (wasEnriched) {
      preservedChangeEvents.push({
        recordType: 'transaction',
        recordId: prev.id,
        recordCode: prev.statementCode || prev.knaRowId || prev.id,
        entityId: prev.entityId,
        changeKind: 'sheet_removed_enriched_record',
        summary: removedSummary,
        beforeSnapshot: `active, ngày=${prev.date}, tiền=${formatMoneyCompact(prev.amount)}, confirmed=${prev.confirmedByAccounting}`,
        afterSnapshot: `source_removed (bảo toàn dấu vết đối chiếu Web)`,
        preservedFields: prev.confirmedByAccounting ? ['confirmedByAccounting=true'] : ['appEnrichedAt'],
        syncBatchId,
        detectedAt: nowISO,
      });
    }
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

  // 4. Investments (Sheet giữ sổ gốc, Web giữ chính sách đáo hạn/thuế phí; chống ghi đè âm thầm)
  const investmentsToUpsert: SheetSyncPlan['investmentsToUpsert'] = [];
  const existingInvMap = new Map(existingInvestments.map((i) => [i.id, i]));
  const incomingInvIds = new Set<string>();
  for (const raw of incomingInvestments) {
    const incomingInv = stripRemovedHistoryFields({ ...raw, syncStatus: 'active' as const, syncVersion });
    incomingInvIds.add(incomingInv.id);
    const prev = existingInvMap.get(incomingInv.id);
    if (!prev) {
      investmentsToUpsert.push({ record: incomingInv, changeType: 'added' });
      addedCount += 1;
      continue;
    }

    const { merged, changeEvent } = mergeInvestmentWithWebPrecedence({
      incoming: incomingInv,
      prev,
      syncBatchId,
      nowISO,
    });

    const wasRemoved = prev.syncStatus === 'source_removed';
    if (!wasRemoved && !changeEvent && stableComparableString(prev) === stableComparableString(merged)) {
      skippedCount += 1;
      continue;
    }

    if (changeEvent) {
      preservedChangeEvents.push(changeEvent);
    }

    investmentsToUpsert.push({
      record: merged,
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
      const wasEnriched = isInvestmentWebEnriched(prev);
      const removedSummary =
        'Vị thế đầu tư đã bị gỡ khỏi Google Sheet sau khi đã có thiết lập chính sách bổ sung trên Web.';
      const deactivated: InvestmentRecord = {
        ...prev,
        syncStatus: 'source_removed',
        sourceRemovedAt: nowISO,
        sourceRemovedBatchId: syncBatchId,
        syncVersion,
        updatedAt: nowISO,
        ...(wasEnriched
          ? {
              syncReviewRequired: true,
              syncReviewSummary: removedSummary,
              syncReviewBatchId: syncBatchId.slice(0, 128),
              syncReviewDetectedAt: nowISO,
            }
          : {}),
      };
      investmentsToDeactivate.push(deactivated);
      removedCount += 1;
      if (wasEnriched) {
        preservedChangeEvents.push({
          recordType: 'investment',
          recordId: prev.id,
          recordCode: prev.code,
          entityId: prev.entityId,
          changeKind: 'sheet_removed_enriched_record',
          summary: removedSummary,
          beforeSnapshot: `active, mã=${prev.code}, vốnGốc=${formatMoneyCompact(prev.principalAmount)}, NAV=${formatMoneyCompact(prev.currentValue)}`,
          afterSnapshot: 'source_removed (bảo toàn chính sách Web)',
          preservedFields: [
            ...(prev.maturityAction ? [`maturityAction=${prev.maturityAction}`] : []),
            ...(prev.estimatedTaxFeePct !== undefined ? [`taxFee=${prev.estimatedTaxFeePct}%`] : []),
          ],
          syncBatchId,
          detectedAt: nowISO,
        });
      }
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
    preservedChangeEvents,
    reviewFlaggedCount: preservedChangeEvents.length,
    addedCount,
    updatedCount,
    restoredCount,
    removedCount,
    skippedCount,
    lockedSkippedCount,
  };
}

