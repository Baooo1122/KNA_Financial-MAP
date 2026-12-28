import crypto from 'node:crypto';
import {
  isDateLocked,
  isDateWithinActiveUnlockWindow,
  parseGoogleSheetUrl,
} from '../domain/engine.ts';
import {
  evaluateEffectivePermissions,
  isDesignatedRootAdminEmail,
  type WorkspaceMemberRecord,
} from '../domain/iamV22.ts';
import {
  COMMON_FUND_COLUMNS,
  COMMON_FUND_DATA_END_ROW,
  COMMON_FUND_DATA_START_ROW,
  COMMON_FUND_FORMULA_COLUMN_INDICES,
  COMMON_FUND_HEADER_ROW_NUMBER,
  COMMON_FUND_PROTECTED_NON_INPUT_INDICES,
  COMMON_FUND_TOTAL_COLUMNS,
  computeExpectedCommonFundDeltas,
  DEFAULT_COMMON_FUND_VALIDATION_LISTS,
  expectedFixedIdForRowNumber,
  isCommonFundRowBusinessEmpty,
  isValidFixedCommonFundId,
  normalizeCommonFundPaymentSource,
  validateCommonFundEntryInput,
  validateCommonFundHeaderRow,
  type CommonFundJournalEntryInput,
  type CommonFundValidationLists,
  type ExpectedCommonFundDeltas,
  type OriginalTxReferenceRow,
} from '../domain/commonFundSchema.ts';
import {
  formatClosingPriceRow,
  formatInvestmentAccountRow,
  formatStockTransactionRow,
  formatTermDepositRow,
  INVESTMENT_TAB_DEFAULT_TITLES,
  parseClosingPriceRowFromSheet,
  parseInvestmentAccountRowFromSheet,
  parseStockTransactionRowFromSheet,
  validateInvestmentTabHeaders,
  validateStockTransactionSheetPayload,
  verifyClosingPriceReadback,
  verifyInvestmentAccountReadback,
  verifyStockTransactionReadback,
  verifyTermDepositReadback,
  type InvestmentAccountSheetPayload,
  type InvestmentSheetTabKind,
  type StockClosingPriceSheetPayload,
  type StockTransactionSheetPayload,
  type TermDepositSheetPayload,
} from '../domain/investmentSheetsSchema.ts';
import type {
  InvestmentAccountRecord,
  StockClosingPriceRecord,
  StockTransactionRecord,
} from '../domain/stockPortfolioEngine.ts';
import type { SheetWriteStatus, WorkspaceConfig } from '../domain/types.ts';
import {
  authorizeSheetWriteActionServer,
  type ServerSheetWriteTarget,
} from './authMiddleware.ts';
import {
  createDefaultPersistentSyncStore,
  type DurableSheetSyncStore,
  type DurableSyncLedgerRecord,
} from './sheetSyncStore.ts';

// ============================================================================
// PUBLIC PAYLOAD & RESULT TYPES
// ============================================================================

export interface CommonFundSheetWritePayload {
  /** Khóa chống trùng ổn định xuyên suốt các lần retry */
  idempotencyKey: string;
  /** ID nghiệp vụ website (lưu tại Firestore / durable ledger, KHÔNG ghi đè cột K/L/M trên Sheet) */
  knaRowId: string;
  businessId?: string;
  entryCode?: string;
  date: string; // B: YYYY-MM-DD
  entityId: string;
  /** D: Cấp quỹ | Bổ sung quỹ | Chi | Hoàn quỹ | Bù ứng hộ | Hoàn chi */
  txType: string;
  /** E: Nội dung */
  description: string;
  /** F: Nhóm chi (Văn phòng phẩm | Tiếp khách | Đi lại | Sinh hoạt nội bộ | Vận hành văn phòng | Khác) */
  expenseGroup?: string;
  /** Alias cũ tương thích ngược cho expenseGroup (chỉ chấp nhận giá trị thuộc danh mục chuẩn) */
  category?: string;
  /** G: Số tiền (VND) */
  amount: number;
  /** H: Người nhận / NCC */
  vendor: string;
  /** I: Ghi chú */
  note?: string;
  /** L: Tiền quỹ | Ứng hộ cá nhân (chấp nhận nhãn UI "Tôi ứng trước" và chuẩn hóa sang "Ứng hộ cá nhân") */
  paymentSource: string;
  /** M: Khóa sao kê đối ứng */
  counterStatementKey?: string;
  /** N: Chứng từ / link */
  voucherLink?: string;
  /** O: Đơn vị hưởng chi / dự án */
  beneficiaryUnit: string;
  /** P: ID giao dịch gốc (Q-xxxxxx, bắt buộc cho Bù ứng hộ & Hoàn chi) */
  originalTxId?: string;
  /** Q: Xác nhận chứng từ (mặc định "Chờ kiểm tra") */
  voucherStatus?: string;
  /** Cờ legacy cho các test cũ, KHÔNG dùng để suy diễn giá trị sai chuẩn */
  paymentStatus?: 'paid' | 'pending';
  sheetUrl?: string;
  tabName?: string;
}

export interface InvestmentSheetWritePayload {
  idempotencyKey: string;
  knaRowId: string;
  code: string;
  date: string; // YYYY-MM-DD
  entityId: string;
  assetClass: 'term_deposit' | 'bond' | 'equity_fund' | 'capital_project';
  name: string;
  institution: string;
  principalAmount: number;
  expectedYieldPct: number;
  maturityDate?: string;
  note?: string;
  sheetUrl?: string;
  tabName?: string;
}

export interface SheetWriteExecutionResult {
  ok: boolean;
  status: SheetWriteStatus;
  idempotencyKey: string;
  /** ID nghiệp vụ website */
  knaRowId: string;
  businessId: string;
  /** ID cố định trên Google Sheets (VD: Q-000001..Q-000750), tách biệt với ID web */
  sheetFixedRowId?: string;
  reservedRowNumber?: number;
  targetFile: 'KNA_Quy_chi_chung' | 'KNA_Dau_tu';
  targetTab: string;
  updatedRange?: string;
  readbackVerified: boolean;
  retryLocked: boolean;
  sandboxMode: boolean;
  deduplicated?: boolean;
  attempts: number;
  syncedAt?: string;
  protectedColumnsSkipped: number[];
  checkStatus?: string; // Cột J ("Hợp lệ")
  controlStatus?: string; // Cột R (phân biệt Đã ghi sổ vs Đã đủ điều kiện chứng từ)
  verifiedDeltas?: ExpectedCommonFundDeltas;
  code?: string;
  message: string;
}

export interface SheetsWriteFetchDeps {
  fetchImpl?: typeof fetch;
  allowLiveWriteOverride?: boolean;
  nowISO?: string;
  simulateNetworkErrorOnce?: boolean;
  /** Kho idempotency bền vững tùy chọn (hỗ trợ mô phỏng server restart hoặc Firestore adapter) */
  syncStore?: DurableSheetSyncStore;
}

// ============================================================================
// DEFAULT DURABLE SYNC STORE & SANDBOX SIMULATOR (21-COL REAL SCHEMA)
// ============================================================================

let defaultSyncStore: DurableSheetSyncStore = createDefaultPersistentSyncStore();

interface SandboxCommonFundRow {
  rowNumber: number;
  fixedId: string;
  date: string;
  txType: string;
  description: string;
  expenseGroup: string;
  amount: number;
  vendor: string;
  note: string;
  paymentSource: string;
  counterStatementKey: string;
  voucherLink: string;
  beneficiaryUnit: string;
  originalTxId: string;
  voucherStatus: string;
  checkStatus: string;
  controlStatus: string;
  deltas: ExpectedCommonFundDeltas;
}

const sandboxCommonFundRows = new Map<string, SandboxCommonFundRow>();
let sandboxCommonFundRowSeq = 0;

const sandboxInvestmentTabRows: Record<InvestmentSheetTabKind, Map<string, { rowNumber: number; row: Array<string | number> }>> = {
  stock_transactions: new Map(),
  term_deposits: new Map(),
  closing_prices: new Map(),
  investment_accounts: new Map(),
};

export function setDefaultSheetSyncStoreForTests(store: DurableSheetSyncStore): void {
  defaultSyncStore = store;
}

export function getDefaultSheetSyncStore(): DurableSheetSyncStore {
  return defaultSyncStore;
}

export function resetSheetsWriteServiceStateForTests(): void {
  defaultSyncStore.resetAll();
  sandboxCommonFundRows.clear();
  sandboxCommonFundRowSeq = 0;
  sandboxInvestmentTabRows.stock_transactions.clear();
  sandboxInvestmentTabRows.term_deposits.clear();
  sandboxInvestmentTabRows.closing_prices.clear();
  sandboxInvestmentTabRows.investment_accounts.clear();
}

export function getSheetWriteStatusByIdempotencyKey(
  idempotencyKey: string,
  store?: DurableSheetSyncStore,
): SheetWriteExecutionResult | null {
  const rec = (store ?? defaultSyncStore).getRecord(idempotencyKey);
  if (!rec) return null;
  return mapLedgerRecordToResult(rec);
}

function mapLedgerRecordToResult(
  rec: DurableSyncLedgerRecord,
  overrides?: Partial<SheetWriteExecutionResult>,
): SheetWriteExecutionResult {
  const status: SheetWriteStatus = rec.status === 'in_progress' ? 'saving' : rec.status;
  return {
    ok: status === 'synced' || status === 'pending_sync' || status === 'saved_local',
    status,
    idempotencyKey: rec.idempotencyKey,
    knaRowId: rec.businessId,
    businessId: rec.businessId,
    sheetFixedRowId: rec.reservedFixedId,
    reservedRowNumber: rec.reservedRowNumber,
    targetFile: rec.targetFile,
    targetTab: rec.targetTab,
    updatedRange: rec.updatedRange,
    readbackVerified: rec.readbackVerified,
    retryLocked: rec.retryLocked,
    sandboxMode: rec.sandboxMode,
    attempts: rec.attempts,
    syncedAt: rec.syncedAt,
    protectedColumnsSkipped: [...COMMON_FUND_PROTECTED_NON_INPUT_INDICES],
    checkStatus: rec.checkStatus,
    controlStatus: rec.controlStatus,
    code: rec.code,
    message: rec.message,
    ...overrides,
  };
}

// ============================================================================
// UTILITY HELPERS
// ============================================================================

export function sanitizeCellTextForSheet(value: string | undefined | null): string {
  const cleaned = String(value ?? '').replace(/[\r\n\t]+/g, ' ').trim();
  if (!cleaned) return '';
  if (/^[=+\-@]/.test(cleaned)) {
    return `'${cleaned}`;
  }
  return cleaned;
}

export function generateImmutableKnaRowId(target: ServerSheetWriteTarget): string {
  const prefix = target === 'common_fund' ? 'KNA-QCC' : 'KNA-INV';
  const rand = crypto.randomBytes(4).toString('hex').toUpperCase();
  const stamp = Date.now().toString(36).toUpperCase();
  return `${prefix}-${stamp}-${rand}`;
}

export function quoteSheetTabName(tabName: string): string {
  const safe = tabName.trim().replace(/'/g, "''");
  return `'${safe}'`;
}

function hashPayload(value: unknown): string {
  return crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 24);
}

function isLiveSheetsWriteEnabled(override?: boolean): boolean {
  if (typeof override === 'boolean') return override;
  return String(process.env.ALLOW_LIVE_SHEETS_WRITE || '').trim().toLowerCase() === 'true';
}

export function canActorConfirmCommonFundVoucher(
  actor: WorkspaceMemberRecord | null | undefined,
  nowISO: string = new Date().toISOString(),
): boolean {
  if (!actor || actor.status !== 'ACTIVE') return false;
  if (isDesignatedRootAdminEmail(actor.email)) return true;
  const eff = evaluateEffectivePermissions(actor, nowISO);
  if (!eff.isActive) return false;
  return (
    eff.isOwner ||
    eff.roles.includes('ADMINISTRATOR') ||
    eff.roles.includes('FINANCE_MANAGER') ||
    eff.roles.includes('ACCOUNTANT')
  );
}

export function applyProtectedColumnMask(
  row: readonly (string | number)[],
  protectedColumns: ReadonlySet<number>,
): { maskedRow: Array<string | number>; skippedColumns: number[] } {
  const skippedColumns: number[] = [];
  const maskedRow = row.map((val, idx) => {
    if (protectedColumns.has(idx)) {
      skippedColumns.push(idx);
      return '';
    }
    return val;
  });
  return { maskedRow, skippedColumns };
}

export function buildProtectedAndFormulaColumnMask(params: {
  protectedRanges?: Array<{
    range?: { startColumnIndex?: number; endColumnIndex?: number };
  }>;
  sampleFormulaRow?: unknown[];
  totalColumns: number;
}): Set<number> {
  const blocked = new Set<number>();

  for (const pr of params.protectedRanges ?? []) {
    const start = pr.range?.startColumnIndex;
    const end = pr.range?.endColumnIndex;
    if (typeof start === 'number' && typeof end === 'number' && end > start) {
      if (end - start <= Math.max(params.totalColumns - 2, 1)) {
        for (let c = start; c < end && c < params.totalColumns; c += 1) {
          blocked.add(c);
        }
      }
    }
  }

  const sample = params.sampleFormulaRow ?? [];
  for (let c = 0; c < Math.min(sample.length, params.totalColumns); c += 1) {
    const cell = sample[c];
    if (typeof cell === 'string' && cell.trim().startsWith('=')) {
      blocked.add(c);
    }
  }

  return blocked;
}

/**
 * Tạo danh sách các ô đích (targeted cell ranges) cho `values:batchUpdate` trên 1 dòng Nhật ký quỹ (hàng 8..757).
 * - CHỈ ghi vào đúng các ô nhập liệu: B, D, E, F, G, H, I, L, M, N, O, P, Q.
 * - TUYỆT ĐỐI KHÔNG gửi chuỗi rỗng đè lên cột A (trống), cột K (ID cố định Q-xxxxxx)
 *   hay các cột công thức C, J, R, S, T, U!
 */
export function buildCommonFundTargetedCellUpdates(params: {
  targetTab: string;
  rowNumber: number;
  entry: CommonFundJournalEntryInput;
}): Array<{ range: string; values: [[string | number]] }> {
  const tab = quoteSheetTabName(params.targetTab);
  const r = params.rowNumber;
  const e = params.entry;
  const normalizedSource = normalizeCommonFundPaymentSource(e.paymentSource);
  const normalizedVoucher = (e.voucherStatus || 'Chờ kiểm tra').trim() || 'Chờ kiểm tra';

  // Nhóm ô liên tiếp được gom gọn hoặc cập nhật theo dải ô nhập liệu tinh gọn, bỏ qua hoàn toàn A, C, J, K, R, S, T, U:
  // B{r}, D{r}:I{r}, L{r}:Q{r}
  return [
    { range: `${tab}!B${r}`, values: [[sanitizeCellTextForSheet(e.date)]] },
    { range: `${tab}!D${r}`, values: [[sanitizeCellTextForSheet(e.txType)]] },
    { range: `${tab}!E${r}`, values: [[sanitizeCellTextForSheet(e.description)]] },
    { range: `${tab}!F${r}`, values: [[sanitizeCellTextForSheet(e.expenseGroup || '')]] },
    { range: `${tab}!G${r}`, values: [[Math.round(Number(e.amount) || 0)]] },
    { range: `${tab}!H${r}`, values: [[sanitizeCellTextForSheet(e.vendor || '')]] },
    { range: `${tab}!I${r}`, values: [[sanitizeCellTextForSheet(e.note || '')]] },
    { range: `${tab}!L${r}`, values: [[sanitizeCellTextForSheet(normalizedSource)]] },
    { range: `${tab}!M${r}`, values: [[sanitizeCellTextForSheet(e.counterStatementKey || '')]] },
    { range: `${tab}!N${r}`, values: [[sanitizeCellTextForSheet(e.voucherLink || '')]] },
    { range: `${tab}!O${r}`, values: [[sanitizeCellTextForSheet(e.beneficiaryUnit || '')]] },
    { range: `${tab}!P${r}`, values: [[sanitizeCellTextForSheet(e.originalTxId || '')]] },
    { range: `${tab}!Q${r}`, values: [[sanitizeCellTextForSheet(normalizedVoucher)]] },
  ];
}

function extractValidationListsFromSheetMetadata(
  sheetMeta: {
    data?: Array<{
      rowData?: Array<{
        values?: Array<{
          dataValidation?: {
            condition?: {
              type?: string;
              values?: Array<{ userEnteredValue?: string }>;
            };
          };
        }>;
      }>;
    }>;
  } | undefined,
): CommonFundValidationLists {
  const fallback = DEFAULT_COMMON_FUND_VALIDATION_LISTS;
  const rowData = sheetMeta?.data?.[0]?.rowData;
  if (!rowData || rowData.length === 0) return fallback;

  // Tìm dòng dữ liệu đầu tiên (thường là index 7 = hàng 8 hoặc index 0 nếu API chỉ trả gridData của vùng dữ liệu)
  const sampleRow =
    rowData[COMMON_FUND_DATA_START_ROW - 1]?.values ??
    rowData[0]?.values ??
    [];

  const extractList = (colIdx: number, defaultList: readonly string[]): readonly string[] => {
    const cond = sampleRow[colIdx]?.dataValidation?.condition;
    if (cond?.type === 'ONE_OF_LIST' && Array.isArray(cond.values) && cond.values.length > 0) {
      const vals = cond.values
        .map((v) => String(v.userEnteredValue ?? '').trim())
        .filter(Boolean);
      if (vals.length > 0) return vals;
    }
    return defaultList;
  };

  return {
    txTypes: extractList(COMMON_FUND_COLUMNS.TX_TYPE, fallback.txTypes),
    expenseGroups: extractList(COMMON_FUND_COLUMNS.EXPENSE_GROUP, fallback.expenseGroups),
    paymentSources: extractList(COMMON_FUND_COLUMNS.PAYMENT_SOURCE, fallback.paymentSources),
    beneficiaryUnits: extractList(COMMON_FUND_COLUMNS.BENEFICIARY_UNIT, fallback.beneficiaryUnits),
    voucherStatuses: extractList(COMMON_FUND_COLUMNS.VOUCHER_CONFIRMATION, fallback.voucherStatuses),
  };
}

function parseNumericCellStrict(val: unknown): number | null {
  if (typeof val === 'number' && Number.isFinite(val)) return Math.round(val);
  const raw = String(val ?? '').trim();
  if (!raw) return null;
  const cleaned = raw.replace(/[\s,]/g, '');
  const n = Number(cleaned);
  return Number.isFinite(n) ? Math.round(n) : null;
}

/**
 * Đối chiếu sâu sau khi ghi Nhật ký quỹ:
 * Kiểm tra đầy đủ B, D, E, F, G, H, K (ID cố định giữ nguyên), L, P (nếu có), Q,
 * bảo toàn công thức C/J/R/S/T/U, kiểm tra J = "Hợp lệ", R phân biệt Đã ghi sổ vs Đã đủ điều kiện chứng từ,
 * và S, T, U khớp chính xác công thức kế toán.
 */
export function verifyCommonFundRowAfterWrite(params: {
  expectedEntry: CommonFundJournalEntryInput;
  expectedFixedId: string;
  valueRow: readonly unknown[];
  formulaRow?: readonly unknown[];
}): {
  ok: boolean;
  mismatches: string[];
  checkStatus: string;
  controlStatus: string;
  verifiedDeltas?: ExpectedCommonFundDeltas;
} {
  const { expectedEntry, expectedFixedId, valueRow, formulaRow } = params;
  const mismatches: string[] = [];

  const normSource = normalizeCommonFundPaymentSource(expectedEntry.paymentSource);
  const expectedDeltas = computeExpectedCommonFundDeltas({
    txType: expectedEntry.txType,
    paymentSource: normSource,
    amount: expectedEntry.amount,
  });

  if (String(valueRow[COMMON_FUND_COLUMNS.DATE] ?? '').trim() !== expectedEntry.date.trim()) {
    mismatches.push(`Cột B (Ngày) lệch: thực tế "${String(valueRow[COMMON_FUND_COLUMNS.DATE] ?? '')}"`);
  }
  if (String(valueRow[COMMON_FUND_COLUMNS.TX_TYPE] ?? '').trim() !== expectedEntry.txType.trim()) {
    mismatches.push(`Cột D (Loại giao dịch) lệch: thực tế "${String(valueRow[COMMON_FUND_COLUMNS.TX_TYPE] ?? '')}"`);
  }
  if (String(valueRow[COMMON_FUND_COLUMNS.DESCRIPTION] ?? '').trim() !== expectedEntry.description.trim()) {
    mismatches.push(`Cột E (Nội dung) lệch`);
  }
  if (
    expectedEntry.expenseGroup &&
    String(valueRow[COMMON_FUND_COLUMNS.EXPENSE_GROUP] ?? '').trim() !== expectedEntry.expenseGroup.trim()
  ) {
    mismatches.push(`Cột F (Nhóm chi) lệch: thực tế "${String(valueRow[COMMON_FUND_COLUMNS.EXPENSE_GROUP] ?? '')}"`);
  }
  const actualAmt = parseNumericCellStrict(valueRow[COMMON_FUND_COLUMNS.AMOUNT]);
  if (actualAmt !== Math.round(expectedEntry.amount)) {
    mismatches.push(`Cột G (Số tiền) lệch: thực tế ${actualAmt ?? 'rỗng'}`);
  }
  if (
    expectedEntry.vendor &&
    String(valueRow[COMMON_FUND_COLUMNS.VENDOR] ?? '').trim() !== expectedEntry.vendor.trim()
  ) {
    mismatches.push(`Cột H (Người nhận) lệch`);
  }
  if (String(valueRow[COMMON_FUND_COLUMNS.FIXED_ID] ?? '').trim() !== expectedFixedId.trim()) {
    mismatches.push(
      `Cột K (ID cố định) bị biến đổi: kỳ vọng "${expectedFixedId}", thực tế "${String(valueRow[COMMON_FUND_COLUMNS.FIXED_ID] ?? '')}"`,
    );
  }
  if (String(valueRow[COMMON_FUND_COLUMNS.PAYMENT_SOURCE] ?? '').trim() !== normSource) {
    mismatches.push(`Cột L (Nguồn thanh toán) lệch: thực tế "${String(valueRow[COMMON_FUND_COLUMNS.PAYMENT_SOURCE] ?? '')}"`);
  }
  if (
    expectedEntry.originalTxId &&
    String(valueRow[COMMON_FUND_COLUMNS.ORIGINAL_TX_ID] ?? '').trim() !== expectedEntry.originalTxId.trim()
  ) {
    mismatches.push(`Cột P (ID giao dịch gốc) lệch`);
  }

  // Bảo toàn công thức tại C, J, R, S, T, U
  if (formulaRow && formulaRow.length > 0) {
    for (const colIdx of COMMON_FUND_FORMULA_COLUMN_INDICES) {
      const f = String(formulaRow[colIdx] ?? '').trim();
      if (!f.startsWith('=')) {
        mismatches.push(`Cột công thức ${String.fromCharCode(65 + colIdx)} không còn giữ công thức (=...)`);
      }
    }
  }

  // Kiểm tra Cột J === "Hợp lệ"
  const checkStatus = String(valueRow[COMMON_FUND_COLUMNS.CHECK_STATUS] ?? '').trim();
  if (checkStatus !== 'Hợp lệ') {
    mismatches.push(`Cột J (Kiểm tra) chưa trả về "Hợp lệ" (thực tế: "${checkStatus || 'trống'}")`);
  }

  // Kiểm tra Cột R (Kiểm soát giao dịch) — phân biệt Đã ghi sổ vs Đã đủ điều kiện chứng từ
  const controlStatus = String(valueRow[COMMON_FUND_COLUMNS.TX_CONTROL] ?? '').trim();
  const voucherStatus = String(valueRow[COMMON_FUND_COLUMNS.VOUCHER_CONFIRMATION] ?? 'Chờ kiểm tra').trim();
  if (!controlStatus) {
    mismatches.push('Cột R (Kiểm soát giao dịch) chưa có kết quả đánh giá');
  } else if (voucherStatus === 'Chờ kiểm tra' && controlStatus.toLowerCase().includes('đủ điều kiện')) {
    mismatches.push('Cột R báo "Đã đủ điều kiện chứng từ" trong khi cột Q vẫn đang "Chờ kiểm tra"');
  }

  // Kiểm tra S, T, U khớp đúng biến động nghiệp vụ
  const actualS = parseNumericCellStrict(valueRow[COMMON_FUND_COLUMNS.FUND_CASH_DELTA]);
  const actualT = parseNumericCellStrict(valueRow[COMMON_FUND_COLUMNS.PERSONAL_ADVANCE_DELTA]);
  const actualU = parseNumericCellStrict(valueRow[COMMON_FUND_COLUMNS.NET_EXPENSE]);

  if (!expectedDeltas) {
    mismatches.push('Không xác định được biến động kỳ vọng cho loại giao dịch này');
  } else {
    if (actualS !== expectedDeltas.fundCashDelta) {
      mismatches.push(`Cột S (Biến động tiền quỹ) lệch: kỳ vọng ${expectedDeltas.fundCashDelta}, thực tế ${actualS ?? 'rỗng'}`);
    }
    if (actualT !== expectedDeltas.personalAdvanceDelta) {
      mismatches.push(`Cột T (Biến động ứng hộ) lệch: kỳ vọng ${expectedDeltas.personalAdvanceDelta}, thực tế ${actualT ?? 'rỗng'}`);
    }
    if (actualU !== expectedDeltas.netExpense) {
      mismatches.push(`Cột U (Chi ròng) lệch: kỳ vọng ${expectedDeltas.netExpense}, thực tế ${actualU ?? 'rỗng'}`);
    }
  }

  return {
    ok: mismatches.length === 0,
    mismatches,
    checkStatus,
    controlStatus,
    verifiedDeltas:
      actualS !== null && actualT !== null && actualU !== null
        ? { fundCashDelta: actualS, personalAdvanceDelta: actualT, netExpense: actualU }
        : undefined,
  };
}

// ============================================================================
// 1. LIVE WRITER FOR KNA_Quy_chi_chung · Nhật ký quỹ (21-COL BATCHUPDATE)
// ============================================================================

async function performLiveCommonFundBatchUpdate(params: {
  spreadsheetId: string;
  targetTab: string;
  idempotencyKey: string;
  businessId: string;
  actorEmail: string;
  canConfirmVoucher: boolean;
  entry: CommonFundJournalEntryInput;
  accessToken: string;
  fetchImpl: typeof fetch;
  syncStore: DurableSheetSyncStore;
  leaseRecord: DurableSyncLedgerRecord;
  nowISO: string;
}): Promise<{
  ok: boolean;
  status: SheetWriteStatus;
  updatedRange?: string;
  fixedRowId?: string;
  reservedRowNumber?: number;
  readbackVerified: boolean;
  retryLocked: boolean;
  deduplicated?: boolean;
  checkStatus?: string;
  controlStatus?: string;
  verifiedDeltas?: ExpectedCommonFundDeltas;
  errorCode?: string;
  errorMessage?: string;
  releaseUnwrittenReservation?: boolean;
}> {
  const {
    spreadsheetId,
    targetTab,
    idempotencyKey,
    businessId,
    actorEmail,
    canConfirmVoucher,
    entry,
    accessToken,
    fetchImpl,
    syncStore,
    leaseRecord,
    nowISO,
  } = params;

  const headers = {
    Authorization: `Bearer ${accessToken}`,
    'Content-Type': 'application/json',
  };
  const encodedTab = encodeURIComponent(quoteSheetTabName(targetTab));

  // BƯỚC 1: Đọc metadata & Data Validation thật từ Google Sheets. Nếu lỗi -> DỪNG GHI ngay!
  const metaUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
    spreadsheetId,
  )}?fields=sheets(properties(sheetId,title),protectedRanges(range),data(rowData(values(dataValidation))))`;
  const metaRes = await fetchImpl(metaUrl, { headers });
  if (!metaRes.ok) {
    return {
      ok: false,
      status: 'write_error',
      readbackVerified: false,
      retryLocked: false,
      releaseUnwrittenReservation: true,
      errorCode: 'SHEETS_METADATA_ERROR',
      errorMessage: `Không thể đọc metadata cấu trúc file Google Sheets (HTTP ${metaRes.status}). Đã dừng ghi an toàn.`,
    };
  }
  const metaJson = (await metaRes.json()) as {
    sheets?: Array<{
      properties?: { title?: string };
      protectedRanges?: Array<{ range?: { startColumnIndex?: number; endColumnIndex?: number } }>;
      data?: Array<{
        rowData?: Array<{
          values?: Array<{
            dataValidation?: {
              condition?: { type?: string; values?: Array<{ userEnteredValue?: string }> };
            };
          }>;
        }>;
      }>;
    }>;
  };

  const matchedSheet = (metaJson.sheets ?? []).find(
    (s) => (s.properties?.title ?? '').trim().toLowerCase() === targetTab.trim().toLowerCase(),
  );
  if (!matchedSheet) {
    return {
      ok: false,
      status: 'write_error',
      readbackVerified: false,
      retryLocked: false,
      releaseUnwrittenReservation: true,
      errorCode: 'TARGET_TAB_NOT_FOUND',
      errorMessage: `Không tìm thấy tab "${targetTab}" trong KNA_Quy_chi_chung. Đã dừng ghi.`,
    };
  }

  const liveValidationLists = extractValidationListsFromSheetMetadata(matchedSheet);

  // BƯỚC 2: Đọc toàn bộ vùng A1:U757 ở cả 2 dạng FORMULA và UNFORMATTED_VALUE
  const [formulaRes, valueRes] = await Promise.all([
    fetchImpl(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
        spreadsheetId,
      )}/values/${encodedTab}!A1:U${COMMON_FUND_DATA_END_ROW}?valueRenderOption=FORMULA`,
      { headers },
    ),
    fetchImpl(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
        spreadsheetId,
      )}/values/${encodedTab}!A1:U${COMMON_FUND_DATA_END_ROW}?valueRenderOption=UNFORMATTED_VALUE`,
      { headers },
    ),
  ]);

  if (!formulaRes.ok || !valueRes.ok) {
    return {
      ok: false,
      status: 'write_error',
      readbackVerified: false,
      retryLocked: false,
      releaseUnwrittenReservation: true,
      errorCode: 'SHEETS_READ_FAILED',
      errorMessage: 'Không đọc được toàn bộ vùng dữ liệu Nhật ký quỹ (A1:U757). Đã dừng ghi an toàn.',
    };
  }

  const formulaRows = ((await formulaRes.json()) as { values?: unknown[][] }).values ?? [];
  const valueRows = ((await valueRes.json()) as { values?: unknown[][] }).values ?? [];

  // BƯỚC 3: Kiểm định hàng tiêu đề 7 (21 cột A..U). Nếu thiếu/trùng/lệch cột -> DỪNG GHI ngay!
  const headerRow = valueRows[COMMON_FUND_HEADER_ROW_NUMBER - 1] ?? [];
  const headerCheck = validateCommonFundHeaderRow(headerRow);
  if (!headerCheck.ok) {
    return {
      ok: false,
      status: 'write_error',
      readbackVerified: false,
      retryLocked: false,
      releaseUnwrittenReservation: true,
      errorCode: headerCheck.code,
      errorMessage: headerCheck.message,
    };
  }

  // BƯỚC 4: Thu thập các dòng hiện có để kiểm tra số tiền còn lại của giao dịch gốc (Bù ứng hộ / Hoàn chi)
  const existingRows: OriginalTxReferenceRow[] = [];
  for (let rowNum = COMMON_FUND_DATA_START_ROW; rowNum <= COMMON_FUND_DATA_END_ROW; rowNum += 1) {
    const vRow = valueRows[rowNum - 1] ?? [];
    const fixedId = String(vRow[COMMON_FUND_COLUMNS.FIXED_ID] ?? '').trim();
    const txType = String(vRow[COMMON_FUND_COLUMNS.TX_TYPE] ?? '').trim();
    const amt = parseNumericCellStrict(vRow[COMMON_FUND_COLUMNS.AMOUNT]) ?? 0;
    if (isValidFixedCommonFundId(fixedId) && txType && amt > 0) {
      existingRows.push({
        fixedId,
        txType,
        paymentSource: String(vRow[COMMON_FUND_COLUMNS.PAYMENT_SOURCE] ?? '').trim(),
        amount: amt,
        originalTxId: String(vRow[COMMON_FUND_COLUMNS.ORIGINAL_TX_ID] ?? '').trim() || undefined,
        description: String(vRow[COMMON_FUND_COLUMNS.DESCRIPTION] ?? '').trim() || undefined,
        date: String(vRow[COMMON_FUND_COLUMNS.DATE] ?? '').trim() || undefined,
      });
    }
  }

  const entryValidation = validateCommonFundEntryInput({
    input: entry,
    validationLists: liveValidationLists,
    canConfirmVoucher,
    existingRows,
  });
  if (!entryValidation.ok) {
    return {
      ok: false,
      status: 'write_error',
      readbackVerified: false,
      retryLocked: false,
      releaseUnwrittenReservation: true,
      errorCode: entryValidation.code,
      errorMessage: entryValidation.message,
    };
  }

  // BƯỚC 5: Khôi phục an toàn nếu phiên trước bị mất mạng SAU KHI đã gửi ghi (writeDispatched = true)
  if (
    leaseRecord.writeDispatched &&
    typeof leaseRecord.reservedRowNumber === 'number' &&
    leaseRecord.reservedFixedId
  ) {
    const prevRowIdx = leaseRecord.reservedRowNumber - 1;
    const prevValRow = valueRows[prevRowIdx] ?? [];
    const prevFormulaRow = formulaRows[prevRowIdx] ?? [];

    if (!isCommonFundRowBusinessEmpty(prevValRow)) {
      const recovered = verifyCommonFundRowAfterWrite({
        expectedEntry: entry,
        expectedFixedId: leaseRecord.reservedFixedId,
        valueRow: prevValRow,
        formulaRow: prevFormulaRow,
      });
      if (recovered.ok) {
        return {
          ok: true,
          status: 'synced',
          updatedRange: `${quoteSheetTabName(targetTab)}!B${leaseRecord.reservedRowNumber}:Q${leaseRecord.reservedRowNumber}`,
          fixedRowId: leaseRecord.reservedFixedId,
          reservedRowNumber: leaseRecord.reservedRowNumber,
          readbackVerified: true,
          retryLocked: false,
          deduplicated: true,
          checkStatus: recovered.checkStatus,
          controlStatus: recovered.controlStatus,
          verifiedDeltas: recovered.verifiedDeltas,
        };
      }
      return {
        ok: false,
        status: 'needs_reconciliation',
        updatedRange: `${quoteSheetTabName(targetTab)}!B${leaseRecord.reservedRowNumber}:Q${leaseRecord.reservedRowNumber}`,
        fixedRowId: leaseRecord.reservedFixedId,
        reservedRowNumber: leaseRecord.reservedRowNumber,
        readbackVerified: false,
        retryLocked: true,
        checkStatus: recovered.checkStatus,
        controlStatus: recovered.controlStatus,
        errorCode: 'POST_TIMEOUT_RECONCILIATION_REQUIRED',
        errorMessage: `Dòng giữ chỗ ${leaseRecord.reservedRowNumber} (${leaseRecord.reservedFixedId}) đã có dữ liệu nhưng không khớp hoặc chưa hợp lệ: ${recovered.mismatches.join('; ')}. Cần đối chiếu thủ công và đã khóa gửi lại tự động.`,
      };
    }
  }

  // BƯỚC 6: Tìm toàn bộ dòng trống nghiệp vụ trong vùng hàng 8..757 (có sẵn ID Q-xxxxxx ở K và công thức ở C/J/R/S/T/U)
  const candidateRows: Array<{ rowNumber: number; fixedId: string }> = [];
  for (let rowNum = COMMON_FUND_DATA_START_ROW; rowNum <= COMMON_FUND_DATA_END_ROW; rowNum += 1) {
    const vRow = valueRows[rowNum - 1] ?? [];
    const fRow = formulaRows[rowNum - 1] ?? [];
    const fixedId = String(vRow[COMMON_FUND_COLUMNS.FIXED_ID] ?? '').trim();
    const expectedId = expectedFixedIdForRowNumber(rowNum);
    if (!fixedId || !isValidFixedCommonFundId(fixedId)) continue;
    if (expectedId && fixedId !== expectedId) continue;

    if (!isCommonFundRowBusinessEmpty(vRow)) continue;

    // Đảm bảo các cột công thức sẵn có C, J, R, S, T, U đều còn nguyên vẹn trên dòng trống này
    const formulasIntact = COMMON_FUND_FORMULA_COLUMN_INDICES.every((colIdx) =>
      String(fRow[colIdx] ?? '').trim().startsWith('='),
    );
    if (!formulasIntact) continue;

    candidateRows.push({ rowNumber: rowNum, fixedId });
  }

  if (candidateRows.length === 0) {
    return {
      ok: false,
      status: 'write_error',
      readbackVerified: false,
      retryLocked: false,
      releaseUnwrittenReservation: true,
      errorCode: 'SHEET_CAPACITY_FULL',
      errorMessage:
        'Đã hết 750 dòng ID chuẩn bị sẵn (Q-000001..Q-000750) trên Nhật ký quỹ. Vui lòng báo Admin mở rộng cấu trúc sổ — hệ thống không âm thầm ghi ngoài vùng công thức.',
    };
  }

  // BƯỚC 7: Giữ chỗ nguyên tử (Atomic Slot Reservation) để 2 người ghi đồng thời nhận 2 dòng khác nhau
  const reservation = await syncStore.reserveCommonFundSlot({
    idempotencyKey,
    businessId,
    actorEmail,
    spreadsheetId,
    targetTab,
    candidateRows,
    nowISO,
  });
  if (!reservation.ok) {
    return {
      ok: false,
      status: 'write_error',
      readbackVerified: false,
      retryLocked: false,
      releaseUnwrittenReservation: true,
      errorCode: reservation.code,
      errorMessage: reservation.message,
    };
  }

  const targetRowNumber = reservation.rowNumber;
  const targetFixedId = reservation.fixedId;

  // BƯỚC 8: Kiểm tra lại dòng đích NGAY TRƯỚC KHI GHI (pre-write double-check)
  const [preCheckValRes, preCheckFormulaRes] = await Promise.all([
    fetchImpl(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
        spreadsheetId,
      )}/values/${encodedTab}!A${targetRowNumber}:U${targetRowNumber}?valueRenderOption=UNFORMATTED_VALUE`,
      { headers },
    ),
    fetchImpl(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
        spreadsheetId,
      )}/values/${encodedTab}!A${targetRowNumber}:U${targetRowNumber}?valueRenderOption=FORMULA`,
      { headers },
    ),
  ]);

  if (!preCheckValRes.ok || !preCheckFormulaRes.ok) {
    return {
      ok: false,
      status: 'write_error',
      reservedRowNumber: targetRowNumber,
      fixedRowId: targetFixedId,
      readbackVerified: false,
      retryLocked: false,
      releaseUnwrittenReservation: true,
      errorCode: 'PREWRITE_CHECK_FAILED',
      errorMessage: `Không thể kiểm tra lại dòng đích ${targetRowNumber} (${targetFixedId}) trước khi ghi.`,
    };
  }

  const preValRow = ((await preCheckValRes.json()) as { values?: unknown[][] }).values?.[0] ?? [];
  const preFormulaRow =
    ((await preCheckFormulaRes.json()) as { values?: unknown[][] }).values?.[0] ?? [];

  if (
    String(preValRow[COMMON_FUND_COLUMNS.FIXED_ID] ?? '').trim() !== targetFixedId ||
    !isCommonFundRowBusinessEmpty(preValRow)
  ) {
    return {
      ok: false,
      status: 'needs_reconciliation',
      reservedRowNumber: targetRowNumber,
      fixedRowId: targetFixedId,
      readbackVerified: false,
      retryLocked: true,
      errorCode: 'TARGET_ROW_OCCUPIED',
      errorMessage: `Dòng đích ${targetRowNumber} (${targetFixedId}) đã bị thay đổi ngay trước khi ghi. Đã dừng ghi và chuyển trạng thái Cần đối chiếu.`,
    };
  }

  const preFormulasOk = COMMON_FUND_FORMULA_COLUMN_INDICES.every((colIdx) =>
    String(preFormulaRow[colIdx] ?? '').trim().startsWith('='),
  );
  if (!preFormulasOk) {
    return {
      ok: false,
      status: 'write_error',
      reservedRowNumber: targetRowNumber,
      fixedRowId: targetFixedId,
      readbackVerified: false,
      retryLocked: false,
      releaseUnwrittenReservation: true,
      errorCode: 'TARGET_ROW_FORMULAS_MISSING',
      errorMessage: `Dòng ${targetRowNumber} (${targetFixedId}) bị thiếu công thức chuẩn tại cột C/J/R/S/T/U. Đã dừng ghi an toàn.`,
    };
  }

  // BƯỚC 9: Đánh dấu writeDispatched = true trước khi gửi HTTP batchUpdate (bảo vệ trường hợp mất mạng sau ghi)
  await syncStore.markWriteDispatched({
    idempotencyKey,
    spreadsheetId,
    reservedRowNumber: targetRowNumber,
    reservedFixedId: targetFixedId,
    nowISO,
  });

  const cellUpdates = buildCommonFundTargetedCellUpdates({
    targetTab,
    rowNumber: targetRowNumber,
    entry: {
      ...entry,
      paymentSource: entryValidation.normalizedPaymentSource,
      voucherStatus: entryValidation.normalizedVoucherStatus,
    },
  });

  const batchUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
    spreadsheetId,
  )}/values:batchUpdate`;

  let batchRes: Response;
  try {
    batchRes = await fetchImpl(batchUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        valueInputOption: 'USER_ENTERED',
        data: cellUpdates,
      }),
    });
  } catch (err) {
    // Mất mạng không xác định sau khi đã dispatch -> chuyển write_error nhưng GIỮ reservedRowNumber & writeDispatched=true
    // để lần retry sau PHẢI đọc lại dòng đích trước khi ghi!
    return {
      ok: false,
      status: 'write_error',
      reservedRowNumber: targetRowNumber,
      fixedRowId: targetFixedId,
      readbackVerified: false,
      retryLocked: false,
      errorCode: 'NETWORK_ERROR_AFTER_DISPATCH',
      errorMessage: `Mất kết nối sau khi gửi lệnh ghi dòng ${targetRowNumber} (${targetFixedId}): ${err instanceof Error ? err.message : 'Network error'}. Bấm Thử lại để hệ thống kiểm tra dòng đã giữ chỗ trước khi ghi tiếp.`,
    };
  }

  if (!batchRes.ok) {
    const errText = await batchRes.text().catch(() => '');
    return {
      ok: false,
      status: 'write_error',
      reservedRowNumber: targetRowNumber,
      fixedRowId: targetFixedId,
      readbackVerified: false,
      retryLocked: false,
      errorCode: 'SHEETS_BATCH_UPDATE_FAILED',
      errorMessage: `Ghi batchUpdate vào Nhật ký quỹ thất bại (HTTP ${batchRes.status}): ${errText.slice(0, 180)}`,
    };
  }

  const updatedRange = `${quoteSheetTabName(targetTab)}!B${targetRowNumber}:Q${targetRowNumber}`;

  // BƯỚC 10: ĐỐI CHIẾU SÂU SAU KHI GHI (đọc lại cả giá trị và công thức của hàng đích)
  const [postValRes, postFormulaRes] = await Promise.all([
    fetchImpl(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
        spreadsheetId,
      )}/values/${encodedTab}!A${targetRowNumber}:U${targetRowNumber}?valueRenderOption=UNFORMATTED_VALUE`,
      { headers },
    ),
    fetchImpl(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
        spreadsheetId,
      )}/values/${encodedTab}!A${targetRowNumber}:U${targetRowNumber}?valueRenderOption=FORMULA`,
      { headers },
    ),
  ]);

  if (!postValRes.ok || !postFormulaRes.ok) {
    return {
      ok: false,
      status: 'needs_reconciliation',
      updatedRange,
      reservedRowNumber: targetRowNumber,
      fixedRowId: targetFixedId,
      readbackVerified: false,
      retryLocked: true,
      errorCode: 'READBACK_UNAVAILABLE',
      errorMessage: `Đã gửi dữ liệu vào dòng ${targetRowNumber} (${targetFixedId}) nhưng không đọc lại được để đối chiếu công thức J/R/S/T/U. Chuyển sang Cần đối chiếu và khóa gửi lại mù quáng.`,
    };
  }

  const postValRow = ((await postValRes.json()) as { values?: unknown[][] }).values?.[0] ?? [];
  const postFormulaRow =
    ((await postFormulaRes.json()) as { values?: unknown[][] }).values?.[0] ?? [];

  const verification = verifyCommonFundRowAfterWrite({
    expectedEntry: {
      ...entry,
      paymentSource: entryValidation.normalizedPaymentSource,
      voucherStatus: entryValidation.normalizedVoucherStatus,
    },
    expectedFixedId: targetFixedId,
    valueRow: postValRow,
    formulaRow: postFormulaRow,
  });

  if (!verification.ok) {
    return {
      ok: false,
      status: 'needs_reconciliation',
      updatedRange,
      reservedRowNumber: targetRowNumber,
      fixedRowId: targetFixedId,
      readbackVerified: false,
      retryLocked: true,
      checkStatus: verification.checkStatus,
      controlStatus: verification.controlStatus,
      verifiedDeltas: verification.verifiedDeltas,
      errorCode: 'POST_WRITE_VERIFICATION_MISMATCH',
      errorMessage: `Đối chiếu sau ghi tại dòng ${targetRowNumber} (${targetFixedId}) phát hiện sai lệch: ${verification.mismatches.join('; ')}. Đã chuyển Cần đối chiếu và khóa gửi lại mù quáng.`,
    };
  }

  return {
    ok: true,
    status: 'synced',
    updatedRange,
    reservedRowNumber: targetRowNumber,
    fixedRowId: targetFixedId,
    readbackVerified: true,
    retryLocked: false,
    checkStatus: verification.checkStatus,
    controlStatus: verification.controlStatus,
    verifiedDeltas: verification.verifiedDeltas,
  };
}

// ============================================================================
// PUBLIC ENTRYPOINT: executeCommonFundSheetWrite
// ============================================================================

export async function executeCommonFundSheetWrite(params: {
  actor: WorkspaceMemberRecord | null | undefined;
  workspace: WorkspaceConfig;
  mode: 'demo' | 'live';
  payload: CommonFundSheetWritePayload;
  accessToken?: string;
  deps?: SheetsWriteFetchDeps;
}): Promise<SheetWriteExecutionResult> {
  const { actor, workspace, mode, payload, accessToken, deps } = params;
  const syncStore = deps?.syncStore ?? defaultSyncStore;
  const nowISO = deps?.nowISO ?? new Date().toISOString();
  const targetTab =
    payload.tabName?.trim() ||
    workspace.sheetTabNames?.commonFundJournal?.trim() ||
    'Nhật ký quỹ';
  const sheetUrl = payload.sheetUrl?.trim() || workspace.driveLinks?.shared_fund?.url || '';
  const businessId = (payload.businessId || payload.knaRowId || '').trim();
  const idempotencyKey = (payload.idempotencyKey || '').trim();

  const makeFailure = (
    status: SheetWriteStatus,
    code: string,
    message: string,
    attempts = 1,
    retryLocked = false,
  ): SheetWriteExecutionResult => ({
    ok: false,
    status,
    idempotencyKey,
    knaRowId: businessId,
    businessId,
    targetFile: 'KNA_Quy_chi_chung',
    targetTab,
    readbackVerified: false,
    retryLocked,
    sandboxMode: mode === 'demo',
    attempts,
    protectedColumnsSkipped: [...COMMON_FUND_PROTECTED_NON_INPUT_INDICES],
    code,
    message,
  });

  if (!idempotencyKey || idempotencyKey.length < 6 || !businessId || businessId.length < 6) {
    return makeFailure(
      'write_error',
      'INVALID_IDEMPOTENCY_OR_ROW_ID',
      'Thiếu mã khóa chống ghi trùng (idempotencyKey) hoặc ID nghiệp vụ website ổn định.',
    );
  }

  // Kiểm soát quyền phía máy chủ
  const auth = authorizeSheetWriteActionServer({
    actor,
    target: 'common_fund',
    entityId: payload.entityId,
    nowISO,
  });
  if (!auth.ok) {
    return makeFailure(
      'write_error',
      auth.code ?? 'FORBIDDEN_COMMON_FUND_WRITE',
      auth.message ?? 'Bạn không có quyền ghi dữ liệu vào Quỹ chi chung.',
    );
  }

  // Kiểm soát khóa sổ kỳ tài chính
  const nowMs = Number.isFinite(Date.parse(nowISO)) ? Date.parse(nowISO) : Date.now();
  const isPeriodBlocked =
    Boolean(workspace.closedThroughDate) &&
    isDateLocked(payload.date, workspace.closedThroughDate) &&
    !isDateWithinActiveUnlockWindow(payload.date, workspace, actor?.uid, nowMs);
  if (isPeriodBlocked) {
    return makeFailure(
      'write_error',
      'PERIOD_LOCKED',
      `Ngày ${payload.date} thuộc kỳ đã khóa sổ (đến ${workspace.closedThroughDate}). Không thể ghi thêm giao dịch.`,
    );
  }

  // Kiểm định dữ liệu chuẩn 21 cột (dropdowns chuẩn sổ + quyền xác nhận cột Q)
  const canConfirmVoucher = canActorConfirmCommonFundVoucher(actor, nowISO);
  const entry: CommonFundJournalEntryInput = {
    date: payload.date,
    txType: payload.txType,
    description: payload.description,
    expenseGroup: payload.expenseGroup ?? payload.category ?? '',
    amount: Math.round(Number(payload.amount) || 0),
    vendor: payload.vendor ?? '',
    note: payload.note ?? '',
    paymentSource: payload.paymentSource,
    counterStatementKey: payload.counterStatementKey ?? '',
    voucherLink: payload.voucherLink ?? '',
    beneficiaryUnit: payload.beneficiaryUnit,
    originalTxId: payload.originalTxId ?? '',
    voucherStatus: payload.voucherStatus ?? 'Chờ kiểm tra',
  };

  const preValidation = validateCommonFundEntryInput({
    input: entry,
    canConfirmVoucher,
  });
  if (!preValidation.ok) {
    return makeFailure(
      'write_error',
      preValidation.code ?? 'INVALID_COMMON_FUND_INPUT',
      preValidation.message ?? 'Dữ liệu Quỹ chung không khớp chuẩn sổ Nhật ký quỹ.',
    );
  }

  const normalizedEntry: CommonFundJournalEntryInput = {
    ...entry,
    paymentSource: preValidation.normalizedPaymentSource,
    voucherStatus: preValidation.normalizedVoucherStatus,
  };

  // Giữ khóa Idempotency nguyên tử trong kho bền vững (chống bấm đúp, chống trùng sau restart)
  const lease = await syncStore.acquireWriteLease({
    idempotencyKey,
    businessId,
    targetFile: 'KNA_Quy_chi_chung',
    targetTab,
    actorEmail: actor?.email ?? 'unknown',
    payloadHash: hashPayload(normalizedEntry),
    sandboxMode: mode === 'demo',
    nowISO,
  });

  if (lease.kind === 'already_synced') {
    return mapLedgerRecordToResult(lease.record, {
      deduplicated: true,
      message: `Giao dịch ${businessId} đã đồng bộ trước đó vào ${lease.record.reservedFixedId ?? lease.record.updatedRange ?? targetTab} (chống ghi trùng).`,
    });
  }
  if (lease.kind === 'retry_locked') {
    return mapLedgerRecordToResult(lease.record, {
      ok: false,
      status: 'needs_reconciliation',
      retryLocked: true,
      code: 'RETRY_LOCKED_NEEDS_RECONCILIATION',
      message:
        lease.record.message ||
        'Giao dịch đang ở trạng thái Cần đối chiếu và đã khóa gửi lại tự động để tránh tạo dòng trùng.',
    });
  }
  if (lease.kind === 'in_progress') {
    return makeFailure(
      'saving',
      'WRITE_IN_PROGRESS',
      'Yêu cầu ghi đang được xử lý. Hệ thống tự động chặn ghi trùng do bấm đúp.',
      lease.record.attempts,
    );
  }

  const currentAttempts = lease.record.attempts;

  if (deps?.simulateNetworkErrorOnce && currentAttempts === 1) {
    const msg =
      'Mất kết nối tạm thời tới Google Sheets. Bấm "Thử lại an toàn" để đồng bộ cùng ID nghiệp vụ không trùng dòng.';
    await syncStore.commitWriteOutcome({
      idempotencyKey,
      status: 'write_error',
      readbackVerified: false,
      retryLocked: false,
      code: 'SIMULATED_NETWORK_TIMEOUT',
      message: msg,
      releaseUnwrittenReservation: true,
      nowISO,
    });
    return makeFailure('write_error', 'SIMULATED_NETWORK_TIMEOUT', msg, currentAttempts);
  }

  // CHẾ ĐỘ DEMO / SANDBOX: mô phỏng đúng 21 cột A-U, ID Q-000001..Q-000750, công thức J/R/S/T/U (KHÔNG ghi file thật)
  if (mode === 'demo') {
    const existingRowsForCheck: OriginalTxReferenceRow[] = Array.from(
      sandboxCommonFundRows.values(),
    ).map((r) => ({
      fixedId: r.fixedId,
      txType: r.txType,
      paymentSource: r.paymentSource,
      amount: r.amount,
      originalTxId: r.originalTxId || undefined,
      description: r.description,
      date: r.date,
    }));

    const demoRefCheck = validateCommonFundEntryInput({
      input: normalizedEntry,
      canConfirmVoucher,
      existingRows: existingRowsForCheck,
    });
    if (!demoRefCheck.ok) {
      await syncStore.commitWriteOutcome({
        idempotencyKey,
        status: 'write_error',
        readbackVerified: false,
        retryLocked: false,
        code: demoRefCheck.code,
        message: demoRefCheck.message ?? 'Dữ liệu không hợp lệ.',
        releaseUnwrittenReservation: true,
        nowISO,
      });
      return makeFailure(
        'write_error',
        demoRefCheck.code ?? 'INVALID_REFERENCE',
        demoRefCheck.message ?? 'Dữ liệu không hợp lệ.',
        currentAttempts,
      );
    }

    const existingDemo = sandboxCommonFundRows.get(businessId);
    const deltas = computeExpectedCommonFundDeltas({
      txType: normalizedEntry.txType,
      paymentSource: normalizedEntry.paymentSource,
      amount: normalizedEntry.amount,
    })!;
    const controlStatus =
      normalizedEntry.voucherStatus === 'Đã xác nhận'
        ? 'Đã đủ điều kiện chứng từ'
        : normalizedEntry.voucherStatus === 'Từ chối'
          ? 'Chứng từ bị từ chối'
          : 'Đã ghi sổ · Chờ xác nhận chứng từ';

    let rowRec = existingDemo;
    if (!rowRec) {
      sandboxCommonFundRowSeq += 1;
      const rowNumber = COMMON_FUND_DATA_START_ROW + sandboxCommonFundRowSeq - 1;
      const fixedId = expectedFixedIdForRowNumber(rowNumber) ?? `Q-${String(sandboxCommonFundRowSeq).padStart(6, '0')}`;
      rowRec = {
        rowNumber,
        fixedId,
        date: normalizedEntry.date,
        txType: normalizedEntry.txType,
        description: normalizedEntry.description,
        expenseGroup: normalizedEntry.expenseGroup,
        amount: normalizedEntry.amount,
        vendor: normalizedEntry.vendor,
        note: normalizedEntry.note ?? '',
        paymentSource: normalizedEntry.paymentSource,
        counterStatementKey: normalizedEntry.counterStatementKey ?? '',
        voucherLink: normalizedEntry.voucherLink ?? '',
        beneficiaryUnit: normalizedEntry.beneficiaryUnit,
        originalTxId: normalizedEntry.originalTxId ?? '',
        voucherStatus: normalizedEntry.voucherStatus ?? 'Chờ kiểm tra',
        checkStatus: 'Hợp lệ',
        controlStatus,
        deltas,
      };
      sandboxCommonFundRows.set(businessId, rowRec);
    }

    const updatedRange = `${quoteSheetTabName(targetTab)}!B${rowRec.rowNumber}:Q${rowRec.rowNumber}`;
    const msg = `Đã ghi mô phỏng chuẩn 21 cột tại dòng ${rowRec.rowNumber} (${rowRec.fixedId} · ${controlStatus}). Không tác động Google Sheets thật.`;
    await syncStore.commitWriteOutcome({
      idempotencyKey,
      status: 'synced',
      updatedRange,
      reservedRowNumber: rowRec.rowNumber,
      reservedFixedId: rowRec.fixedId,
      readbackVerified: true,
      retryLocked: false,
      sandboxMode: true,
      checkStatus: rowRec.checkStatus,
      controlStatus: rowRec.controlStatus,
      message: msg,
      nowISO,
    });

    return {
      ok: true,
      status: 'synced',
      idempotencyKey,
      knaRowId: businessId,
      businessId,
      sheetFixedRowId: rowRec.fixedId,
      reservedRowNumber: rowRec.rowNumber,
      targetFile: 'KNA_Quy_chi_chung',
      targetTab,
      updatedRange,
      readbackVerified: true,
      retryLocked: false,
      sandboxMode: true,
      deduplicated: Boolean(existingDemo),
      attempts: currentAttempts,
      syncedAt: nowISO,
      protectedColumnsSkipped: [...COMMON_FUND_PROTECTED_NON_INPUT_INDICES],
      checkStatus: rowRec.checkStatus,
      controlStatus: rowRec.controlStatus,
      verifiedDeltas: rowRec.deltas,
      message: msg,
    };
  }

  // CHẾ ĐỘ LIVE: Kiểm tra cờ an toàn ALLOW_LIVE_SHEETS_WRITE + URL + OAuth Token
  const liveAllowed = isLiveSheetsWriteEnabled(deps?.allowLiveWriteOverride);
  const parsed = sheetUrl ? parseGoogleSheetUrl(sheetUrl) : null;
  if (!liveAllowed || !parsed?.spreadsheetId || !accessToken) {
    const reason = !liveAllowed
      ? 'Đã lưu tạm an toàn trên hệ thống (chưa bật cờ ghi Google Sheets thật) — trạng thái Chờ đồng bộ.'
      : !parsed?.spreadsheetId
        ? 'Chưa cấu hình đường dẫn KNA_Quy_chi_chung hợp lệ trong Cài đặt — đặt trạng thái Chờ đồng bộ.'
        : 'Thiếu phiên OAuth Google Sheets hợp lệ — đặt trạng thái Chờ đồng bộ.';
    await syncStore.commitWriteOutcome({
      idempotencyKey,
      status: 'pending_sync',
      readbackVerified: false,
      retryLocked: false,
      sandboxMode: !liveAllowed,
      code: !liveAllowed ? 'LIVE_WRITE_GUARD_ENABLED' : 'AWAITING_SHEETS_CREDENTIALS',
      message: reason,
      releaseUnwrittenReservation: true,
      nowISO,
    });
    return {
      ok: true,
      status: 'pending_sync',
      idempotencyKey,
      knaRowId: businessId,
      businessId,
      targetFile: 'KNA_Quy_chi_chung',
      targetTab,
      readbackVerified: false,
      retryLocked: false,
      sandboxMode: !liveAllowed,
      attempts: currentAttempts,
      protectedColumnsSkipped: [...COMMON_FUND_PROTECTED_NON_INPUT_INDICES],
      code: !liveAllowed ? 'LIVE_WRITE_GUARD_ENABLED' : 'AWAITING_SHEETS_CREDENTIALS',
      message: reason,
    };
  }

  // Thực thi ghi batchUpdate chuẩn 21 cột + đối chiếu sâu J/R/S/T/U
  const liveExec = await performLiveCommonFundBatchUpdate({
    spreadsheetId: parsed.spreadsheetId,
    targetTab,
    idempotencyKey,
    businessId,
    actorEmail: actor?.email ?? 'unknown',
    canConfirmVoucher,
    entry: normalizedEntry,
    accessToken,
    fetchImpl: deps?.fetchImpl ?? fetch,
    syncStore,
    leaseRecord: lease.record,
    nowISO,
  });

  const finalMessage =
    liveExec.errorMessage ??
    (liveExec.deduplicated
      ? `Giao dịch ${businessId} đã tồn tại và đối chiếu khớp tại dòng ${liveExec.reservedRowNumber} (${liveExec.fixedRowId}) — không ghi trùng.`
      : `Đã đồng bộ Google Sheets tại dòng ${liveExec.reservedRowNumber} (${liveExec.fixedRowId}) và đối chiếu khớp cột J/R/S/T/U.`);

  await syncStore.commitWriteOutcome({
    idempotencyKey,
    status: liveExec.status,
    updatedRange: liveExec.updatedRange,
    reservedRowNumber: liveExec.reservedRowNumber,
    reservedFixedId: liveExec.fixedRowId,
    readbackVerified: liveExec.readbackVerified,
    retryLocked: liveExec.retryLocked,
    sandboxMode: false,
    checkStatus: liveExec.checkStatus,
    controlStatus: liveExec.controlStatus,
    code: liveExec.errorCode,
    message: finalMessage,
    releaseUnwrittenReservation: liveExec.releaseUnwrittenReservation,
    nowISO,
  });

  return {
    ok: liveExec.ok,
    status: liveExec.status,
    idempotencyKey,
    knaRowId: businessId,
    businessId,
    sheetFixedRowId: liveExec.fixedRowId,
    reservedRowNumber: liveExec.reservedRowNumber,
    targetFile: 'KNA_Quy_chi_chung',
    targetTab,
    updatedRange: liveExec.updatedRange,
    readbackVerified: liveExec.readbackVerified,
    retryLocked: liveExec.retryLocked,
    sandboxMode: false,
    deduplicated: liveExec.deduplicated,
    attempts: currentAttempts,
    syncedAt: liveExec.status === 'synced' ? nowISO : undefined,
    protectedColumnsSkipped: [...COMMON_FUND_PROTECTED_NON_INPUT_INDICES],
    checkStatus: liveExec.checkStatus,
    controlStatus: liveExec.controlStatus,
    verifiedDeltas: liveExec.verifiedDeltas,
    code: liveExec.errorCode,
    message: finalMessage,
  };
}

// ============================================================================
// 2. DEDICATED 4-TAB WRITERS & READERS FOR KNA_Dau_tu
// Mỗi tab có hàm đọc, ghi, chống trùng và đối chiếu hoàn toàn tách biệt!
// ============================================================================

async function executeDedicatedInvestmentTabWrite(params: {
  kind: InvestmentSheetTabKind;
  actor: WorkspaceMemberRecord | null | undefined;
  workspace: WorkspaceConfig;
  mode: 'demo' | 'live';
  idempotencyKey: string;
  businessId: string;
  uniqueKeyValue: string; // Col A lookup key (businessId / ticker / accountCode)
  upsertExistingRow: boolean; // True cho Giá đóng cửa & Danh mục tài khoản; False (chống trùng) cho Giao dịch cổ phiếu & Tiền gửi
  txDate?: string;
  entityId: string;
  sheetUrl?: string;
  targetTab: string;
  formattedRow: Array<string | number>;
  verifyReadback: (row: readonly unknown[]) => { ok: boolean; mismatches: string[] };
  accessToken?: string;
  deps?: SheetsWriteFetchDeps;
}): Promise<SheetWriteExecutionResult> {
  const {
    kind,
    actor,
    workspace,
    mode,
    idempotencyKey,
    businessId,
    uniqueKeyValue,
    upsertExistingRow,
    txDate,
    entityId,
    sheetUrl,
    targetTab,
    formattedRow,
    verifyReadback,
    accessToken,
    deps,
  } = params;

  const syncStore = deps?.syncStore ?? defaultSyncStore;
  const nowISO = deps?.nowISO ?? new Date().toISOString();

  const makeFailure = (
    status: SheetWriteStatus,
    code: string,
    message: string,
    attempts = 1,
    retryLocked = false,
  ): SheetWriteExecutionResult => ({
    ok: false,
    status,
    idempotencyKey,
    knaRowId: businessId,
    businessId,
    targetFile: 'KNA_Dau_tu',
    targetTab,
    readbackVerified: false,
    retryLocked,
    sandboxMode: mode === 'demo',
    attempts,
    protectedColumnsSkipped: [],
    code,
    message,
  });

  if (!idempotencyKey.trim() || !businessId.trim()) {
    return makeFailure(
      'write_error',
      'INVALID_IDEMPOTENCY_OR_ROW_ID',
      'Thiếu mã chống trùng hoặc ID nghiệp vụ ổn định cho bản ghi đầu tư.',
    );
  }

  // Kiểm tra quyền Đầu tư phía server (chặn tuyệt đối Chị A / P04)
  const auth = authorizeSheetWriteActionServer({
    actor,
    target: 'investment',
    entityId,
    nowISO,
  });
  if (!auth.ok) {
    return makeFailure(
      'write_error',
      auth.code ?? 'FORBIDDEN_INVESTMENT_WRITE',
      auth.message ?? 'Bạn không có quyền ghi dữ liệu Đầu tư tài chính.',
    );
  }

  // Kiểm tra khóa sổ kỳ tài chính (cho Giao dịch cổ phiếu & Tiền gửi có ngày giao dịch)
  if (txDate && /^\d{4}-\d{2}-\d{2}$/.test(txDate)) {
    const nowMs = Number.isFinite(Date.parse(nowISO)) ? Date.parse(nowISO) : Date.now();
    const isPeriodBlocked =
      Boolean(workspace.closedThroughDate) &&
      isDateLocked(txDate, workspace.closedThroughDate) &&
      !isDateWithinActiveUnlockWindow(txDate, workspace, actor?.uid, nowMs);
    if (isPeriodBlocked) {
      return makeFailure(
        'write_error',
        'PERIOD_LOCKED',
        `Ngày ${txDate} thuộc kỳ đã khóa sổ (đến ${workspace.closedThroughDate}). Không thể ghi dữ liệu đầu tư.`,
      );
    }
  }

  // Idempotency bền vững
  const lease = await syncStore.acquireWriteLease({
    idempotencyKey,
    businessId,
    targetFile: 'KNA_Dau_tu',
    targetTab,
    actorEmail: actor?.email ?? 'unknown',
    payloadHash: hashPayload({ kind, formattedRow }),
    sandboxMode: mode === 'demo',
    nowISO,
  });

  if (lease.kind === 'already_synced') {
    return mapLedgerRecordToResult(lease.record, {
      deduplicated: true,
      message: `Bản ghi ${businessId} đã đồng bộ vào tab "${targetTab}" trước đó (chống ghi trùng).`,
    });
  }
  if (lease.kind === 'retry_locked') {
    return mapLedgerRecordToResult(lease.record, {
      ok: false,
      status: 'needs_reconciliation',
      retryLocked: true,
      code: 'RETRY_LOCKED_NEEDS_RECONCILIATION',
      message: lease.record.message,
    });
  }
  if (lease.kind === 'in_progress') {
    return makeFailure(
      'saving',
      'WRITE_IN_PROGRESS',
      'Yêu cầu đồng bộ Đầu tư đang được xử lý.',
      lease.record.attempts,
    );
  }

  const attempts = lease.record.attempts;

  if (deps?.simulateNetworkErrorOnce && attempts === 1) {
    const msg = 'Mất kết nối tạm thời khi đồng bộ KNA_Dau_tu. Bấm "Thử lại an toàn" để đồng bộ không trùng.';
    await syncStore.commitWriteOutcome({
      idempotencyKey,
      status: 'write_error',
      readbackVerified: false,
      retryLocked: false,
      code: 'SIMULATED_NETWORK_TIMEOUT',
      message: msg,
      nowISO,
    });
    return makeFailure('write_error', 'SIMULATED_NETWORK_TIMEOUT', msg, attempts);
  }

  // DEMO / SANDBOX
  if (mode === 'demo') {
    const tabMap = sandboxInvestmentTabRows[kind];
    const lookupKey = uniqueKeyValue.trim().toUpperCase();
    const existing = tabMap.get(lookupKey);
    const rowNumber = existing ? existing.rowNumber : tabMap.size + 2;
    tabMap.set(lookupKey, { rowNumber, row: [...formattedRow] });
    const lastCol = String.fromCharCode(64 + formattedRow.length);
    const updatedRange = `${quoteSheetTabName(targetTab)}!A${rowNumber}:${lastCol}${rowNumber}`;
    const msg = `Đã đồng bộ mô phỏng vào KNA_Dau_tu · "${targetTab}" (${updatedRange}). Không tác động Google Sheets thật.`;
    await syncStore.commitWriteOutcome({
      idempotencyKey,
      status: 'synced',
      updatedRange,
      reservedRowNumber: rowNumber,
      reservedFixedId: uniqueKeyValue,
      readbackVerified: true,
      retryLocked: false,
      sandboxMode: true,
      message: msg,
      nowISO,
    });
    return {
      ok: true,
      status: 'synced',
      idempotencyKey,
      knaRowId: businessId,
      businessId,
      sheetFixedRowId: uniqueKeyValue,
      reservedRowNumber: rowNumber,
      targetFile: 'KNA_Dau_tu',
      targetTab,
      updatedRange,
      readbackVerified: true,
      retryLocked: false,
      sandboxMode: true,
      deduplicated: Boolean(existing) && !upsertExistingRow,
      attempts,
      syncedAt: nowISO,
      protectedColumnsSkipped: [],
      message: msg,
    };
  }

  // LIVE GUARD
  const liveAllowed = isLiveSheetsWriteEnabled(deps?.allowLiveWriteOverride);
  const parsed = sheetUrl ? parseGoogleSheetUrl(sheetUrl) : null;
  if (!liveAllowed || !parsed?.spreadsheetId || !accessToken) {
    const reason = !liveAllowed
      ? `Đã lưu tạm vào Firestore (${targetTab}) — chưa bật cờ ghi Google Sheets thật nên đặt trạng thái Chờ đồng bộ.`
      : !parsed?.spreadsheetId
        ? `Chưa cấu hình đường dẫn KNA_Dau_tu hợp lệ trong Cài đặt — dữ liệu ở trạng thái Chờ đồng bộ.`
        : `Thiếu phiên OAuth Google Sheets — dữ liệu ở trạng thái Chờ đồng bộ.`;
    await syncStore.commitWriteOutcome({
      idempotencyKey,
      status: 'pending_sync',
      readbackVerified: false,
      retryLocked: false,
      sandboxMode: !liveAllowed,
      code: !liveAllowed ? 'LIVE_WRITE_GUARD_ENABLED' : 'AWAITING_SHEETS_CREDENTIALS',
      message: reason,
      nowISO,
    });
    return {
      ok: true,
      status: 'pending_sync',
      idempotencyKey,
      knaRowId: businessId,
      businessId,
      targetFile: 'KNA_Dau_tu',
      targetTab,
      readbackVerified: false,
      retryLocked: false,
      sandboxMode: !liveAllowed,
      attempts,
      protectedColumnsSkipped: [],
      code: !liveAllowed ? 'LIVE_WRITE_GUARD_ENABLED' : 'AWAITING_SHEETS_CREDENTIALS',
      message: reason,
    };
  }

  // LIVE EXECUTION: đọc metadata -> kiểm định header riêng của tab -> chống trùng / upsert -> batchUpdate -> đọc đối chiếu
  const fetchImpl = deps?.fetchImpl ?? fetch;
  const headers = {
    Authorization: `Bearer ${accessToken}`,
    'Content-Type': 'application/json',
  };
  const encodedTab = encodeURIComponent(quoteSheetTabName(targetTab));
  const spreadsheetId = parsed.spreadsheetId;

  const metaRes = await fetchImpl(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId,
    )}?fields=sheets(properties(sheetId,title),protectedRanges(range))`,
    { headers },
  );
  if (!metaRes.ok) {
    const msg = `Không đọc được metadata của KNA_Dau_tu (HTTP ${metaRes.status}).`;
    await syncStore.commitWriteOutcome({
      idempotencyKey,
      status: 'write_error',
      readbackVerified: false,
      retryLocked: false,
      code: 'SHEETS_METADATA_ERROR',
      message: msg,
      nowISO,
    });
    return makeFailure('write_error', 'SHEETS_METADATA_ERROR', msg, attempts);
  }
  const metaJson = (await metaRes.json()) as {
    sheets?: Array<{ properties?: { title?: string } }>;
  };
  const foundTab = (metaJson.sheets ?? []).find(
    (s) => (s.properties?.title ?? '').trim().toLowerCase() === targetTab.trim().toLowerCase(),
  );
  if (!foundTab) {
    const msg = `Không tìm thấy tab "${targetTab}" trong KNA_Dau_tu. Đã dừng ghi.`;
    await syncStore.commitWriteOutcome({
      idempotencyKey,
      status: 'write_error',
      readbackVerified: false,
      retryLocked: false,
      code: 'TARGET_TAB_NOT_FOUND',
      message: msg,
      nowISO,
    });
    return makeFailure('write_error', 'TARGET_TAB_NOT_FOUND', msg, attempts);
  }

  const scanRes = await fetchImpl(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId,
    )}/values/${encodedTab}!A1:Z?valueRenderOption=UNFORMATTED_VALUE`,
    { headers },
  );
  if (!scanRes.ok) {
    const msg = `Không đọc được dữ liệu hiện có của tab "${targetTab}".`;
    await syncStore.commitWriteOutcome({
      idempotencyKey,
      status: 'write_error',
      readbackVerified: false,
      retryLocked: false,
      code: 'SHEETS_READ_FAILED',
      message: msg,
      nowISO,
    });
    return makeFailure('write_error', 'SHEETS_READ_FAILED', msg, attempts);
  }
  const rows = ((await scanRes.json()) as { values?: unknown[][] }).values ?? [];
  const headerCheck = validateInvestmentTabHeaders(kind, rows[0] ?? []);
  if (!headerCheck.ok) {
    await syncStore.commitWriteOutcome({
      idempotencyKey,
      status: 'write_error',
      readbackVerified: false,
      retryLocked: false,
      code: headerCheck.code,
      message: headerCheck.message ?? 'Cấu trúc tiêu đề tab Đầu tư không khớp.',
      nowISO,
    });
    return makeFailure(
      'write_error',
      headerCheck.code ?? 'INVESTMENT_HEADER_MISMATCH',
      headerCheck.message ?? 'Cấu trúc tiêu đề tab Đầu tư không khớp.',
      attempts,
    );
  }

  const targetKeyUpper = uniqueKeyValue.trim().toUpperCase();
  let matchedRowNumber = -1;
  for (let i = 1; i < rows.length; i += 1) {
    const k = String(rows[i]?.[0] ?? '').trim().toUpperCase();
    if (k && k === targetKeyUpper) {
      matchedRowNumber = i + 1;
      break;
    }
  }

  // Nếu là tab giao dịch bất biến (Giao dịch cổ phiếu / Tiền gửi) và đã tồn tại khóa Col A -> xác minh & deduplicate!
  if (matchedRowNumber > 0 && !upsertExistingRow) {
    const existingVerify = verifyReadback(rows[matchedRowNumber - 1] ?? []);
    const lastCol = String.fromCharCode(64 + formattedRow.length);
    const range = `${quoteSheetTabName(targetTab)}!A${matchedRowNumber}:${lastCol}${matchedRowNumber}`;
    if (existingVerify.ok) {
      const msg = `Bản ghi ${businessId} đã tồn tại và đối chiếu khớp tại "${targetTab}" (${range}) — không ghi trùng.`;
      await syncStore.commitWriteOutcome({
        idempotencyKey,
        status: 'synced',
        updatedRange: range,
        reservedRowNumber: matchedRowNumber,
        reservedFixedId: uniqueKeyValue,
        readbackVerified: true,
        retryLocked: false,
        sandboxMode: false,
        message: msg,
        nowISO,
      });
      return {
        ok: true,
        status: 'synced',
        idempotencyKey,
        knaRowId: businessId,
        businessId,
        sheetFixedRowId: uniqueKeyValue,
        reservedRowNumber: matchedRowNumber,
        targetFile: 'KNA_Dau_tu',
        targetTab,
        updatedRange: range,
        readbackVerified: true,
        retryLocked: false,
        sandboxMode: false,
        deduplicated: true,
        attempts,
        syncedAt: nowISO,
        protectedColumnsSkipped: [],
        message: msg,
      };
    }
    const msg = `Bản ghi ${businessId} đã xuất hiện tại dòng ${matchedRowNumber} của "${targetTab}" nhưng sai lệch trường: ${existingVerify.mismatches.join(', ')}. Chuyển Cần đối chiếu và khóa gửi lại.`;
    await syncStore.commitWriteOutcome({
      idempotencyKey,
      status: 'needs_reconciliation',
      updatedRange: range,
      reservedRowNumber: matchedRowNumber,
      reservedFixedId: uniqueKeyValue,
      readbackVerified: false,
      retryLocked: true,
      sandboxMode: false,
      code: 'INVESTMENT_CONFLICT_RECONCILIATION',
      message: msg,
      nowISO,
    });
    return makeFailure('needs_reconciliation', 'INVESTMENT_CONFLICT_RECONCILIATION', msg, attempts, true);
  }

  const targetRowNumber = matchedRowNumber > 0 ? matchedRowNumber : Math.max(2, rows.length + 1);
  const lastCol = String.fromCharCode(64 + formattedRow.length);
  const targetRange = `${quoteSheetTabName(targetTab)}!A${targetRowNumber}:${lastCol}${targetRowNumber}`;

  await syncStore.markWriteDispatched({
    idempotencyKey,
    spreadsheetId,
    reservedRowNumber: targetRowNumber,
    reservedFixedId: uniqueKeyValue,
    nowISO,
  });

  const writeRes = await fetchImpl(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values:batchUpdate`,
    {
      method: 'POST',
      headers,
      body: JSON.stringify({
        valueInputOption: 'USER_ENTERED',
        data: [{ range: targetRange, values: [formattedRow] }],
      }),
    },
  );

  if (!writeRes.ok) {
    const errText = await writeRes.text().catch(() => '');
    const msg = `Ghi vào tab "${targetTab}" thất bại (HTTP ${writeRes.status}): ${errText.slice(0, 160)}`;
    await syncStore.commitWriteOutcome({
      idempotencyKey,
      status: 'write_error',
      reservedRowNumber: targetRowNumber,
      reservedFixedId: uniqueKeyValue,
      readbackVerified: false,
      retryLocked: false,
      code: 'SHEETS_BATCH_UPDATE_FAILED',
      message: msg,
      nowISO,
    });
    return makeFailure('write_error', 'SHEETS_BATCH_UPDATE_FAILED', msg, attempts);
  }

  // Đọc đối chiếu ngược
  const readbackRes = await fetchImpl(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId,
    )}/values/${encodeURIComponent(targetRange)}?valueRenderOption=UNFORMATTED_VALUE`,
    { headers },
  );
  if (!readbackRes.ok) {
    const msg = `Đã ghi vào "${targetTab}" (${targetRange}) nhưng không đọc lại được để đối chiếu. Chuyển Cần đối chiếu và khóa gửi lại.`;
    await syncStore.commitWriteOutcome({
      idempotencyKey,
      status: 'needs_reconciliation',
      updatedRange: targetRange,
      reservedRowNumber: targetRowNumber,
      reservedFixedId: uniqueKeyValue,
      readbackVerified: false,
      retryLocked: true,
      code: 'READBACK_UNAVAILABLE',
      message: msg,
      nowISO,
    });
    return makeFailure('needs_reconciliation', 'READBACK_UNAVAILABLE', msg, attempts, true);
  }

  const readRow = ((await readbackRes.json()) as { values?: unknown[][] }).values?.[0] ?? [];
  const verified = verifyReadback(readRow);
  if (!verified.ok) {
    const msg = `Đối chiếu sau ghi tại "${targetTab}" (${targetRange}) sai lệch: ${verified.mismatches.join(', ')}. Chuyển Cần đối chiếu và khóa gửi lại.`;
    await syncStore.commitWriteOutcome({
      idempotencyKey,
      status: 'needs_reconciliation',
      updatedRange: targetRange,
      reservedRowNumber: targetRowNumber,
      reservedFixedId: uniqueKeyValue,
      readbackVerified: false,
      retryLocked: true,
      code: 'READBACK_MISMATCH',
      message: msg,
      nowISO,
    });
    return makeFailure('needs_reconciliation', 'READBACK_MISMATCH', msg, attempts, true);
  }

  const okMsg = `Đã đồng bộ Google Sheets vào KNA_Dau_tu · "${targetTab}" (${targetRange}) và đối chiếu khớp dữ liệu.`;
  await syncStore.commitWriteOutcome({
    idempotencyKey,
    status: 'synced',
    updatedRange: targetRange,
    reservedRowNumber: targetRowNumber,
    reservedFixedId: uniqueKeyValue,
    readbackVerified: true,
    retryLocked: false,
    sandboxMode: false,
    message: okMsg,
    nowISO,
  });

  return {
    ok: true,
    status: 'synced',
    idempotencyKey,
    knaRowId: businessId,
    businessId,
    sheetFixedRowId: uniqueKeyValue,
    reservedRowNumber: targetRowNumber,
    targetFile: 'KNA_Dau_tu',
    targetTab,
    updatedRange: targetRange,
    readbackVerified: true,
    retryLocked: false,
    sandboxMode: false,
    attempts,
    syncedAt: nowISO,
    protectedColumnsSkipped: [],
    message: okMsg,
  };
}

// --- 2.1 Tab "Giao dịch cổ phiếu" ---
export async function executeStockTransactionSheetWrite(params: {
  actor: WorkspaceMemberRecord | null | undefined;
  workspace: WorkspaceConfig;
  mode: 'demo' | 'live';
  payload: StockTransactionSheetPayload;
  accessToken?: string;
  deps?: SheetsWriteFetchDeps;
}): Promise<SheetWriteExecutionResult> {
  const valid = validateStockTransactionSheetPayload(params.payload);
  const targetTab =
    params.payload.tabName?.trim() || INVESTMENT_TAB_DEFAULT_TITLES.stock_transactions;
  if (!valid.ok) {
    return {
      ok: false,
      status: 'write_error',
      idempotencyKey: params.payload.idempotencyKey,
      knaRowId: params.payload.businessId,
      businessId: params.payload.businessId,
      targetFile: 'KNA_Dau_tu',
      targetTab,
      readbackVerified: false,
      retryLocked: false,
      sandboxMode: params.mode === 'demo',
      attempts: 1,
      protectedColumnsSkipped: [],
      code: valid.code,
      message: valid.message ?? 'Dữ liệu giao dịch cổ phiếu không hợp lệ.',
    };
  }
  const sheetUrl =
    params.payload.sheetUrl?.trim() ||
    params.workspace.driveLinks?.investment?.url ||
    params.workspace.driveLinks?.finance?.url ||
    '';
  return executeDedicatedInvestmentTabWrite({
    kind: 'stock_transactions',
    actor: params.actor,
    workspace: params.workspace,
    mode: params.mode,
    idempotencyKey: params.payload.idempotencyKey,
    businessId: params.payload.businessId,
    uniqueKeyValue: params.payload.businessId,
    upsertExistingRow: false,
    txDate: params.payload.record.date,
    entityId: params.payload.record.entityId,
    sheetUrl,
    targetTab,
    formattedRow: formatStockTransactionRow(params.payload.businessId, params.payload.record),
    verifyReadback: (row) =>
      verifyStockTransactionReadback(params.payload.businessId, params.payload.record, row),
    accessToken: params.accessToken,
    deps: params.deps,
  });
}

// --- 2.2 Tab "Tiền gửi" ---
export async function executeTermDepositSheetWrite(params: {
  actor: WorkspaceMemberRecord | null | undefined;
  workspace: WorkspaceConfig;
  mode: 'demo' | 'live';
  payload: TermDepositSheetPayload;
  accessToken?: string;
  deps?: SheetsWriteFetchDeps;
}): Promise<SheetWriteExecutionResult> {
  const targetTab = params.payload.tabName?.trim() || INVESTMENT_TAB_DEFAULT_TITLES.term_deposits;
  if (!Number.isFinite(params.payload.principalAmount) || params.payload.principalAmount <= 0) {
    return {
      ok: false,
      status: 'write_error',
      idempotencyKey: params.payload.idempotencyKey,
      knaRowId: params.payload.businessId,
      businessId: params.payload.businessId,
      targetFile: 'KNA_Dau_tu',
      targetTab,
      readbackVerified: false,
      retryLocked: false,
      sandboxMode: params.mode === 'demo',
      attempts: 1,
      protectedColumnsSkipped: [],
      code: 'INVALID_AMOUNT',
      message: 'Số tiền gốc khoản tiền gửi phải lớn hơn 0.',
    };
  }
  const sheetUrl =
    params.payload.sheetUrl?.trim() ||
    params.workspace.driveLinks?.investment?.url ||
    params.workspace.driveLinks?.finance?.url ||
    '';
  return executeDedicatedInvestmentTabWrite({
    kind: 'term_deposits',
    actor: params.actor,
    workspace: params.workspace,
    mode: params.mode,
    idempotencyKey: params.payload.idempotencyKey,
    businessId: params.payload.businessId,
    uniqueKeyValue: params.payload.businessId,
    upsertExistingRow: false,
    txDate: params.payload.date,
    entityId: params.payload.entityId,
    sheetUrl,
    targetTab,
    formattedRow: formatTermDepositRow(params.payload),
    verifyReadback: (row) => verifyTermDepositReadback(params.payload, row),
    accessToken: params.accessToken,
    deps: params.deps,
  });
}

// --- 2.3 Tab "Giá đóng cửa" ---
export async function executeClosingPriceSheetWrite(params: {
  actor: WorkspaceMemberRecord | null | undefined;
  workspace: WorkspaceConfig;
  mode: 'demo' | 'live';
  payload: StockClosingPriceSheetPayload;
  accessToken?: string;
  deps?: SheetsWriteFetchDeps;
}): Promise<SheetWriteExecutionResult> {
  const targetTab = params.payload.tabName?.trim() || INVESTMENT_TAB_DEFAULT_TITLES.closing_prices;
  const ticker = params.payload.record.ticker.trim().toUpperCase();
  if (!ticker) {
    return {
      ok: false,
      status: 'write_error',
      idempotencyKey: params.payload.idempotencyKey,
      knaRowId: params.payload.businessId,
      businessId: params.payload.businessId,
      targetFile: 'KNA_Dau_tu',
      targetTab,
      readbackVerified: false,
      retryLocked: false,
      sandboxMode: params.mode === 'demo',
      attempts: 1,
      protectedColumnsSkipped: [],
      code: 'MISSING_TICKER',
      message: 'Thiếu Mã cổ phiếu khi cập nhật tab Giá đóng cửa.',
    };
  }
  const sheetUrl =
    params.payload.sheetUrl?.trim() ||
    params.workspace.driveLinks?.investment?.url ||
    params.workspace.driveLinks?.finance?.url ||
    '';
  return executeDedicatedInvestmentTabWrite({
    kind: 'closing_prices',
    actor: params.actor,
    workspace: params.workspace,
    mode: params.mode,
    idempotencyKey: params.payload.idempotencyKey,
    businessId: params.payload.businessId,
    uniqueKeyValue: ticker,
    upsertExistingRow: true,
    entityId: params.payload.entityId,
    sheetUrl,
    targetTab,
    formattedRow: formatClosingPriceRow(params.payload.record),
    verifyReadback: (row) => verifyClosingPriceReadback(params.payload.record, row),
    accessToken: params.accessToken,
    deps: params.deps,
  });
}

// --- 2.4 Tab "Danh mục tài khoản" ---
export async function executeInvestmentAccountSheetWrite(params: {
  actor: WorkspaceMemberRecord | null | undefined;
  workspace: WorkspaceConfig;
  mode: 'demo' | 'live';
  payload: InvestmentAccountSheetPayload;
  accessToken?: string;
  deps?: SheetsWriteFetchDeps;
}): Promise<SheetWriteExecutionResult> {
  const targetTab =
    params.payload.tabName?.trim() || INVESTMENT_TAB_DEFAULT_TITLES.investment_accounts;
  const accountCode = params.payload.record.accountCode.trim().toUpperCase();
  if (!accountCode) {
    return {
      ok: false,
      status: 'write_error',
      idempotencyKey: params.payload.idempotencyKey,
      knaRowId: params.payload.businessId,
      businessId: params.payload.businessId,
      targetFile: 'KNA_Dau_tu',
      targetTab,
      readbackVerified: false,
      retryLocked: false,
      sandboxMode: params.mode === 'demo',
      attempts: 1,
      protectedColumnsSkipped: [],
      code: 'MISSING_ACCOUNT_CODE',
      message: 'Thiếu Mã tài khoản khi cập nhật tab Danh mục tài khoản.',
    };
  }
  const sheetUrl =
    params.payload.sheetUrl?.trim() ||
    params.workspace.driveLinks?.investment?.url ||
    params.workspace.driveLinks?.finance?.url ||
    '';
  return executeDedicatedInvestmentTabWrite({
    kind: 'investment_accounts',
    actor: params.actor,
    workspace: params.workspace,
    mode: params.mode,
    idempotencyKey: params.payload.idempotencyKey,
    businessId: params.payload.businessId,
    uniqueKeyValue: accountCode,
    upsertExistingRow: true,
    entityId: params.payload.record.entityId,
    sheetUrl,
    targetTab,
    formattedRow: formatInvestmentAccountRow(params.payload.record),
    verifyReadback: (row) => verifyInvestmentAccountReadback(params.payload.record, row),
    accessToken: params.accessToken,
    deps: params.deps,
  });
}

// --- Dedicated Readers for KNA_Dau_tu ---
export async function readStockTransactionsFromSheet(params: {
  sheetUrl: string;
  tabName?: string;
  accessToken: string;
  fetchImpl?: typeof fetch;
}): Promise<{ ok: boolean; records: StockTransactionRecord[]; message?: string }> {
  const parsed = parseGoogleSheetUrl(params.sheetUrl);
  if (!parsed?.spreadsheetId) {
    return { ok: false, records: [], message: 'URL KNA_Dau_tu không hợp lệ.' };
  }
  const targetTab = params.tabName?.trim() || INVESTMENT_TAB_DEFAULT_TITLES.stock_transactions;
  const res = await (params.fetchImpl ?? fetch)(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      parsed.spreadsheetId,
    )}/values/${encodeURIComponent(quoteSheetTabName(targetTab))}!A1:M?valueRenderOption=UNFORMATTED_VALUE`,
    { headers: { Authorization: `Bearer ${params.accessToken}` } },
  );
  if (!res.ok) {
    return { ok: false, records: [], message: `Không đọc được tab "${targetTab}" (HTTP ${res.status}).` };
  }
  const rows = ((await res.json()) as { values?: unknown[][] }).values ?? [];
  const headerCheck = validateInvestmentTabHeaders('stock_transactions', rows[0] ?? []);
  if (!headerCheck.ok) {
    return { ok: false, records: [], message: headerCheck.message };
  }
  const records: StockTransactionRecord[] = [];
  for (let i = 1; i < rows.length; i += 1) {
    const rec = parseStockTransactionRowFromSheet(rows[i] ?? []);
    if (rec) records.push(rec);
  }
  return { ok: true, records };
}

export async function readClosingPricesFromSheet(params: {
  sheetUrl: string;
  tabName?: string;
  accessToken: string;
  fetchImpl?: typeof fetch;
}): Promise<{ ok: boolean; records: StockClosingPriceRecord[]; message?: string }> {
  const parsed = parseGoogleSheetUrl(params.sheetUrl);
  if (!parsed?.spreadsheetId) {
    return { ok: false, records: [], message: 'URL KNA_Dau_tu không hợp lệ.' };
  }
  const targetTab = params.tabName?.trim() || INVESTMENT_TAB_DEFAULT_TITLES.closing_prices;
  const res = await (params.fetchImpl ?? fetch)(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      parsed.spreadsheetId,
    )}/values/${encodeURIComponent(quoteSheetTabName(targetTab))}!A1:G?valueRenderOption=UNFORMATTED_VALUE`,
    { headers: { Authorization: `Bearer ${params.accessToken}` } },
  );
  if (!res.ok) {
    return { ok: false, records: [], message: `Không đọc được tab "${targetTab}" (HTTP ${res.status}).` };
  }
  const rows = ((await res.json()) as { values?: unknown[][] }).values ?? [];
  const headerCheck = validateInvestmentTabHeaders('closing_prices', rows[0] ?? []);
  if (!headerCheck.ok) {
    return { ok: false, records: [], message: headerCheck.message };
  }
  const records: StockClosingPriceRecord[] = [];
  for (let i = 1; i < rows.length; i += 1) {
    const rec = parseClosingPriceRowFromSheet(rows[i] ?? []);
    if (rec) records.push(rec);
  }
  return { ok: true, records };
}

export async function readInvestmentAccountsFromSheet(params: {
  sheetUrl: string;
  tabName?: string;
  accessToken: string;
  fetchImpl?: typeof fetch;
}): Promise<{ ok: boolean; records: InvestmentAccountRecord[]; message?: string }> {
  const parsed = parseGoogleSheetUrl(params.sheetUrl);
  if (!parsed?.spreadsheetId) {
    return { ok: false, records: [], message: 'URL KNA_Dau_tu không hợp lệ.' };
  }
  const targetTab = params.tabName?.trim() || INVESTMENT_TAB_DEFAULT_TITLES.investment_accounts;
  const res = await (params.fetchImpl ?? fetch)(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      parsed.spreadsheetId,
    )}/values/${encodeURIComponent(quoteSheetTabName(targetTab))}!A1:G?valueRenderOption=UNFORMATTED_VALUE`,
    { headers: { Authorization: `Bearer ${params.accessToken}` } },
  );
  if (!res.ok) {
    return { ok: false, records: [], message: `Không đọc được tab "${targetTab}" (HTTP ${res.status}).` };
  }
  const rows = ((await res.json()) as { values?: unknown[][] }).values ?? [];
  const headerCheck = validateInvestmentTabHeaders('investment_accounts', rows[0] ?? []);
  if (!headerCheck.ok) {
    return { ok: false, records: [], message: headerCheck.message };
  }
  const records: InvestmentAccountRecord[] = [];
  for (let i = 1; i < rows.length; i += 1) {
    const rec = parseInvestmentAccountRowFromSheet(rows[i] ?? []);
    if (rec) records.push(rec);
  }
  return { ok: true, records };
}

/**
 * Wrapper tương thích cho khoản Tiền gửi (chuyển đúng vào tab "Tiền gửi" thông qua executeTermDepositSheetWrite).
 */
export async function executeInvestmentSheetWrite(params: {
  actor: WorkspaceMemberRecord | null | undefined;
  workspace: WorkspaceConfig;
  mode: 'demo' | 'live';
  payload: InvestmentSheetWritePayload;
  accessToken?: string;
  deps?: SheetsWriteFetchDeps;
}): Promise<SheetWriteExecutionResult> {
  return executeTermDepositSheetWrite({
    actor: params.actor,
    workspace: params.workspace,
    mode: params.mode,
    payload: {
      idempotencyKey: params.payload.idempotencyKey,
      businessId: params.payload.knaRowId,
      code: params.payload.code,
      date: params.payload.date,
      entityId: params.payload.entityId,
      institution: params.payload.institution,
      name: params.payload.name,
      principalAmount: params.payload.principalAmount,
      expectedYieldPct: params.payload.expectedYieldPct,
      maturityDate: params.payload.maturityDate,
      note: params.payload.note,
      sheetUrl: params.payload.sheetUrl,
      tabName: params.payload.tabName || INVESTMENT_TAB_DEFAULT_TITLES.term_deposits,
    },
    accessToken: params.accessToken,
    deps: params.deps,
  });
}
