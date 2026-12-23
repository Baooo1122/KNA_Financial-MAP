import {
  addDaysISO,
  addMonthsISO,
  addPaymentTermToDate,
  normalizeCodeValue,
  parseAndValidateCalendarDate,
  parseFinancialNumber,
  parseGoogleSheetUrl,
  parseStrictDateCell,
  parseStrictFinancialCell,
  safeExternalUrl,
} from '../domain/engine.ts';
import { fetchWithRetryBackoff, SyncHttpError } from '../domain/syncReliability.ts';
import type {
  BankAccountRecord,
  CashflowGroup,
  ContractInstallment,
  ContractRecord,
  ExpenseRecord,
  InvestmentAssetClass,
  InvestmentRecord,
  LegalEntity,
  ReceiptAllocationRecord,
  RecurringDateConvention,
  RequiredSheetTabKey,
  SheetRowValidationIssue,
  SheetTabGidMap,
  SheetTabMapping,
  TabDataQualityReport,
  TransactionRecord,
} from '../domain/types.ts';

export const SHEET_READ_CHUNK_ROWS = 2000;
export const SHEET_WRITEBACK_CHUNK_SIZE = 500;
export const SHEET_MIN_COLUMN_COUNT = 36;
export const SHEET_MAX_CHUNKS_GUARD = 100; // Tối đa 200.000 dòng / tab
export const MAX_CONTRACT_PERIODS = 120; // Hỗ trợ hợp đồng định kỳ/dự án tới 120 kỳ (10 năm hằng tháng); vượt mức sẽ báo lỗi rõ, không cắt ngầm về 12 kỳ

export type KnaRowKind = 'HD' | 'TTN' | 'CP' | 'GD' | 'DT';

export interface PendingRowIdWrite {
  tabName: string;
  a1Range: string;
  value: string;
  isHeader: boolean;
}

export interface TabSnapshotStatus {
  matched: boolean;
  tabName: string;
  tabGid?: string;
  headerFound: boolean;
  structureValid?: boolean;
  truncated: boolean;
  writeBackOk: boolean;
  complete: boolean;
}

export interface SheetTabSnapshots {
  contracts: TabSnapshotStatus;
  receipts: TabSnapshotStatus;
  expenses: TabSnapshotStatus;
  transactions: TabSnapshotStatus;
  investments: TabSnapshotStatus;
}

export interface LiveSheetSyncPayload {
  spreadsheetTitle: string;
  spreadsheetId: string;
  syncVersion: number;
  matchedTabs: string[];
  resolvedTabGids: SheetTabGidMap;
  tabSnapshots: SheetTabSnapshots;
  tabReports: TabDataQualityReport[];
  allRequiredTabsValid: boolean;
  missingTabKeys: RequiredSheetTabKey[];
  invalidStructureTabKeys: RequiredSheetTabKey[];
  contracts: ContractRecord[];
  expenses: ExpenseRecord[];
  transactions: TransactionRecord[];
  receiptAllocations: ReceiptAllocationRecord[];
  investments: InvestmentRecord[];
  discoveredBankAccounts: BankAccountRecord[];
  initializedRowIdCount: number;
  warnings: string[];
  validationIssues: SheetRowValidationIssue[];
  quarantinedDocIds: {
    contracts: Set<string>;
    expenses: Set<string>;
    transactions: Set<string>;
    receiptAllocations: Set<string>;
    investments: Set<string>;
  };
  totalRowsScanned: number;
  totalSourceRows: number;
  totalValidRows: number;
  totalErrorRows: number;
}

export interface SheetParseOptions {
  sourceSpreadsheetId?: string;
  sourceTabName?: string;
  syncVersion?: number;
  recurringDateConvention?: RecurringDateConvention;
  idGenerator?: (kind: KnaRowKind) => string;
}

export interface SheetChunkRange {
  startRow1Based: number;
  endRow1Based: number;
  range: string;
}

/**
 * Xây dựng danh sách vùng đọc phân trang theo kích thước thực tế (rowCount, columnCount) của từng tab Google Sheet.
 * Không còn giới hạn cố định A1:AC500 hay A1:AE5000.
 */
export function buildSheetChunkRanges(params: {
  tabName: string;
  rowCount: number;
  columnCount: number;
  chunkRows?: number;
}): SheetChunkRange[] {
  const safeTab = params.tabName.replace(/'/g, "''");
  const chunkRows = Math.max(100, Math.floor(params.chunkRows ?? SHEET_READ_CHUNK_ROWS));
  const totalRows = Math.max(1, Math.floor(params.rowCount));
  const totalCols = Math.max(SHEET_MIN_COLUMN_COUNT, Math.floor(params.columnCount));
  const lastColA1 = columnIndexToA1(totalCols - 1);

  const chunks: SheetChunkRange[] = [];
  for (let start = 1; start <= totalRows; start += chunkRows) {
    const end = Math.min(totalRows, start + chunkRows - 1);
    chunks.push({
      startRow1Based: start,
      endRow1Based: end,
      range: `'${safeTab}'!A${start}:${lastColA1}${end}`,
    });
  }
  return chunks;
}

/**
 * Ghép các khối dòng đọc phân trang từ Google Sheets thành mảng 2 chiều duy nhất,
 * bảo toàn chính xác chỉ số dòng gốc (rows[i] luôn ứng với dòng (i + 1) trên Sheet) để ghi ngược KNA_ROW_ID đúng ô.
 */
export function mergeSheetRowChunks(
  chunks: Array<{ startRow1Based: number; values: string[][] }>,
): string[][] {
  const ordered = [...chunks].sort((a, b) => a.startRow1Based - b.startRow1Based);
  const merged: string[][] = [];
  for (const chunk of ordered) {
    if (!chunk.values || chunk.values.length === 0) continue;
    const targetStartIdx = Math.max(0, chunk.startRow1Based - 1);
    while (merged.length < targetStartIdx) {
      merged.push([]);
    }
    for (let i = 0; i < chunk.values.length; i += 1) {
      merged[targetStartIdx + i] = chunk.values[i] ?? [];
    }
  }
  return merged;
}

function isSummaryOrBlankSheetRow(cells: string[] | undefined): boolean {
  if (!cells || cells.every((c) => !String(c ?? '').trim())) return true;
  const firstNonEmpty = cells.find((c) => String(c ?? '').trim().length > 0);
  if (!firstNonEmpty) return true;
  const norm = normalizeHeader(String(firstNonEmpty));
  return (
    norm === 'tổng' ||
    norm === 'tổng cộng' ||
    norm === 'total' ||
    norm.startsWith('tổng cộng') ||
    norm.startsWith('grand total')
  );
}

function normalizeHeader(value: string): string {
  return value.trim().normalize('NFC').toLowerCase().replace(/\s+/g, ' ');
}

function findColumnIndex(
  headers: string[],
  candidates: string[],
  excludeSubstrings: string[] = [],
): number {
  const normalized = headers.map(normalizeHeader);
  const isExcluded = (h: string) => excludeSubstrings.some((ex) => h.includes(ex));
  for (const cand of candidates) {
    const exact = normalized.findIndex((h) => !isExcluded(h) && h === cand);
    if (exact >= 0) return exact;
  }
  return normalized.findIndex(
    (h) => !isExcluded(h) && candidates.some((cand) => h.includes(cand)),
  );
}

/**
 * Xác định chiều giao dịch Thu / Chi dựa trên từ khóa đầy đủ (tránh nhầm substring "in" trong "kinh doanh", "internet", "sinh hoạt").
 */
export function parseTransactionDirection(raw: string): {
  direction: 'inflow' | 'outflow';
  ambiguous: boolean;
} {
  const norm = normalizeHeader(raw);
  if (!norm) return { direction: 'outflow', ambiguous: true };

  const tokens = norm
    .split(/[^a-z0-9\u00c0-\u024f\u1e00-\u1eff]+/i)
    .filter(Boolean);

  const hasOut =
    tokens.includes('chi') ||
    tokens.includes('out') ||
    tokens.includes('outflow') ||
    tokens.includes('debit') ||
    tokens.includes('expense') ||
    norm.includes('tiền ra') ||
    norm.includes('tien ra') ||
    norm.startsWith('-');

  const hasIn =
    tokens.includes('thu') ||
    tokens.includes('in') ||
    tokens.includes('inflow') ||
    tokens.includes('credit') ||
    tokens.includes('receipt') ||
    norm.includes('tiền vào') ||
    norm.includes('tien vao') ||
    norm.startsWith('+');

  if (hasOut && !hasIn) return { direction: 'outflow', ambiguous: false };
  if (hasIn && !hasOut) return { direction: 'inflow', ambiguous: false };
  if (hasOut && hasIn) {
    if (norm.startsWith('chi')) return { direction: 'outflow', ambiguous: true };
    if (norm.startsWith('thu')) return { direction: 'inflow', ambiguous: true };
    return { direction: 'outflow', ambiguous: true };
  }
  return { direction: 'outflow', ambiguous: true };
}

/**
 * Chuyển chỉ số cột (0-based) sang ký hiệu cột Google Sheets (A, B, ..., Z, AA, AB...).
 */
export function columnIndexToA1(index: number): string {
  let n = Math.max(0, Math.floor(index));
  let letters = '';
  while (n >= 0) {
    letters = String.fromCharCode((n % 26) + 65) + letters;
    n = Math.floor(n / 26) - 1;
  }
  return letters;
}

/**
 * Sinh mã KNA_ROW_ID bất biến (không phụ thuộc vị trí dòng, ngày, số tiền hay diễn giải).
 */
export function generateImmutableKnaRowId(kind: KnaRowKind): string {
  const rawUuid =
    typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function'
      ? globalThis.crypto.randomUUID().replace(/-/g, '')
      : `${Date.now().toString(16)}${Math.random().toString(16).slice(2, 14)}`;
  return `KNA-${kind}-${rawUuid.slice(0, 12).toUpperCase()}`;
}

function isValidPersistedKnaRowId(raw: string): boolean {
  const trimmed = raw.trim();
  if (trimmed.length < 4 || trimmed.length > 100) return false;
  if (trimmed.toUpperCase().startsWith('SHEET-')) return false;
  return /^[a-zA-Z0-9_.-]+$/.test(trimmed);
}

/**
 * Tạo Firestore Document ID bất biến CHỈ từ tiền tố loại bản ghi và KNA_ROW_ID.
 * Không chứa ngày, số dòng, số tiền hay diễn giải để sắp xếp/chèn/sửa ô tính không bao giờ sinh bản ghi trùng.
 */
export function buildDocIdFromKnaRowId(
  prefix: 'hd-sh' | 'cp-sh' | 'rcpt-sh' | 'tx-rcpt' | 'tx-sh' | 'inv-sh',
  knaRowId: string,
): string {
  const normalized = normalizeCodeValue(knaRowId);
  const safeBody = normalized
    .replace(/[^A-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 72);
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < normalized.length; i += 1) {
    const c = normalized.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= c + i;
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  const hash = `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`.slice(0, 8);
  return `${prefix}-${safeBody || 'ROW'}-${hash}`.slice(0, 120);
}

function makeAccountDocId(entityId: string, accountCode: string): string {
  const raw = `${entityId}::${normalizeCodeValue(accountCode)}`;
  const safe = raw.replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64);
  let h = 0x811c9dc5;
  for (let i = 0; i < raw.length; i += 1) {
    h ^= raw.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return `acc-${safe || 'bank'}-${h.toString(16).padStart(8, '0')}`.slice(0, 120);
}

function normalizeCatalogLookup(raw: string): string {
  return raw.trim().normalize('NFC').replace(/\s+/g, ' ').toLowerCase();
}

/**
 * Đối chiếu Pháp nhân nghiêm ngặt với danh mục hợp lệ:
 * - KHÔNG tự gán pháp nhân trống sang pháp nhân đầu tiên.
 * - KHÔNG tự tạo pháp nhân mới từ lỗi gõ tên.
 * - Chỉ khớp chính xác theo id / code / shortName / name (không dùng includes dễ khớp nhầm lỗi gõ).
 */
export function resolveEntityStrict(
  rawEntity: string,
  entities: LegalEntity[],
):
  | { ok: true; entityId: string }
  | { ok: false; reason: 'empty' | 'unknown'; rawValue: string; message: string } {
  const rawTrimmed = rawEntity.trim();
  const cleaned = normalizeCatalogLookup(rawTrimmed);
  if (!cleaned) {
    return {
      ok: false,
      reason: 'empty',
      rawValue: '',
      message: 'Ô Pháp nhân đang để trống (không tự gán sang pháp nhân mặc định).',
    };
  }
  const match = entities.find(
    (e) =>
      normalizeCatalogLookup(e.id) === cleaned ||
      normalizeCatalogLookup(e.code) === cleaned ||
      normalizeCatalogLookup(e.shortName) === cleaned ||
      normalizeCatalogLookup(e.name) === cleaned,
  );
  if (match) {
    return { ok: true, entityId: match.id };
  }
  const allowedList = entities.map((e) => e.shortName || e.id).join(', ');
  return {
    ok: false,
    reason: 'unknown',
    rawValue: rawTrimmed,
    message: `Pháp nhân "${rawTrimmed}" không tồn tại trong danh mục hợp lệ (${allowedList}) — không tự tạo pháp nhân mới.`,
  };
}

/**
 * Đối chiếu Tài khoản ngân hàng nghiêm ngặt với danh mục tài khoản hợp lệ:
 * - KHÔNG tự gán ô trống sang VCB-01.
 * - Khi danh mục tài khoản có sẵn, bắt buộc khớp mã tài khoản và đúng pháp nhân sở hữu.
 */
export function resolveBankAccountStrict(
  rawAccount: string,
  entityId: string,
  validBankAccounts?: BankAccountRecord[],
):
  | { ok: true; accountId: string; accountCode: string; fromCatalog: boolean }
  | { ok: false; reason: 'empty' | 'unknown' | 'wrong_entity'; rawValue: string; message: string } {
  const rawTrimmed = rawAccount.trim();
  if (!rawTrimmed) {
    return {
      ok: false,
      reason: 'empty',
      rawValue: '',
      message: 'Thiếu Mã tài khoản ngân hàng (không tự gán tài khoản mặc định).',
    };
  }
  const normInput = normalizeCodeValue(rawTrimmed);
  if (validBankAccounts && validBankAccounts.length > 0) {
    const exactSameEntity = validBankAccounts.find(
      (a) =>
        a.entityId === entityId &&
        (normalizeCodeValue(a.accountCode) === normInput ||
          normalizeCodeValue(a.id) === normInput ||
          (a.accountNumber && normalizeCodeValue(a.accountNumber) === normInput)),
    );
    if (exactSameEntity) {
      return {
        ok: true,
        accountId: exactSameEntity.id,
        accountCode: exactSameEntity.accountCode,
        fromCatalog: true,
      };
    }
    const otherEntityMatch = validBankAccounts.find(
      (a) =>
        a.entityId !== entityId &&
        (normalizeCodeValue(a.accountCode) === normInput ||
          normalizeCodeValue(a.id) === normInput ||
          (a.accountNumber && normalizeCodeValue(a.accountNumber) === normInput)),
    );
    if (otherEntityMatch) {
      return {
        ok: false,
        reason: 'wrong_entity',
        rawValue: rawTrimmed,
        message: `Tài khoản "${rawTrimmed}" thuộc pháp nhân "${otherEntityMatch.entityId}", không khớp pháp nhân "${entityId}".`,
      };
    }
    return {
      ok: false,
      reason: 'unknown',
      rawValue: rawTrimmed,
      message: `Mã tài khoản "${rawTrimmed}" chưa tồn tại trong danh mục tài khoản ngân hàng hợp lệ của "${entityId}".`,
    };
  }
  const safeCode = rawTrimmed.slice(0, 64);
  return {
    ok: true,
    accountId: makeAccountDocId(entityId, safeCode),
    accountCode: safeCode,
    fromCatalog: false,
  };
}

function pushValidationIssue(params: {
  issues: SheetRowValidationIssue[];
  warnings: string[];
  tabKey: RequiredSheetTabKey;
  tabName: string;
  rowNumber: number;
  knaRowId?: string;
  recordCode?: string;
  field: string;
  rawValue: string;
  severity: 'error' | 'warning';
  message: string;
}): void {
  const {
    issues,
    warnings,
    tabKey,
    tabName,
    rowNumber,
    knaRowId,
    recordCode,
    field,
    rawValue,
    severity,
    message,
  } = params;
  const cleanRaw = rawValue.trim();
  const idLabel = [knaRowId, recordCode].filter(Boolean).join(' / ') || 'chưa có ID';
  const issue: SheetRowValidationIssue = {
    id: `${tabKey}-r${rowNumber}-${issues.length + 1}`,
    tabKey,
    tabName: tabName.slice(0, 120),
    rowNumber,
    ...(knaRowId ? { knaRowId: knaRowId.slice(0, 120) } : {}),
    ...(recordCode ? { recordCode: recordCode.slice(0, 100) } : {}),
    field: field.slice(0, 80),
    rawValue: (cleanRaw || '(trống)').slice(0, 160),
    severity,
    message: message.slice(0, 320),
  };
  issues.push(issue);
  warnings.push(
    `[Tab "${tabName}" · Dòng ${rowNumber} · ID ${idLabel} · Trường ${field}]: ${message}${cleanRaw ? ` (Giá trị: "${cleanRaw.slice(0, 80)}")` : ''}`,
  );
}

// Phép cộng tháng an toàn (không tràn ngày 31/01 -> 03/03) được dùng thống nhất từ `../domain/engine.ts` (`addMonthsISO`).

function formatA1Cell(tabName: string, colIndex: number, rowNumber1Based: number): string {
  const safeTab = tabName.replace(/'/g, "''");
  return `'${safeTab}'!${columnIndexToA1(colIndex)}${rowNumber1Based}`;
}

function resolveRowIdForSheetRow(params: {
  cells: string[];
  rowIndex0Based: number;
  rowIdCol: number;
  targetRowIdCol: number;
  tabName: string;
  kind: KnaRowKind;
  seenRowIds: Set<string>;
  pendingWrites: PendingRowIdWrite[];
  warnings: string[];
  idGenerator: (kind: KnaRowKind) => string;
}): { knaRowId: string; newlyGenerated: boolean } {
  const {
    cells,
    rowIndex0Based,
    rowIdCol,
    targetRowIdCol,
    tabName,
    kind,
    seenRowIds,
    pendingWrites,
    warnings,
    idGenerator,
  } = params;
  const rawExisting = rowIdCol >= 0 ? String(cells[rowIdCol] ?? '').trim() : '';
  if (rawExisting && isValidPersistedKnaRowId(rawExisting)) {
    const norm = normalizeCodeValue(rawExisting);
    if (!seenRowIds.has(norm)) {
      seenRowIds.add(norm);
      return { knaRowId: rawExisting, newlyGenerated: false };
    }
    warnings.push(
      `Tab "${tabName}" dòng ${rowIndex0Based + 1}: mã KNA_ROW_ID "${rawExisting}" bị trùng trong cùng tab — đã khởi tạo mã mới cho dòng trùng.`,
    );
  }

  let fresh = idGenerator(kind);
  while (seenRowIds.has(normalizeCodeValue(fresh))) {
    fresh = idGenerator(kind);
  }
  seenRowIds.add(normalizeCodeValue(fresh));
  pendingWrites.push({
    tabName,
    a1Range: formatA1Cell(tabName, targetRowIdCol, rowIndex0Based + 1),
    value: fresh,
    isHeader: false,
  });
  return { knaRowId: fresh, newlyGenerated: true };
}

/**
 * Phân tích tab "Danh mục hợp đồng" theo đúng quy tắc KNA (Tư vấn thường xuyên W-AB & Theo dự án N-V)
 * và khởi tạo cột KNA_ROW_ID một lần cho các dòng chưa có mã.
 */
export function parseContractsSheetRows(
  rows: string[][],
  entities: LegalEntity[],
  options: SheetParseOptions = {},
): {
  contracts: ContractRecord[];
  pendingRowIdWrites: PendingRowIdWrite[];
  newlyGeneratedDocIds: Set<string>;
  quarantinedDocIds: Set<string>;
  headerFound: boolean;
  structureValid: boolean;
  missingColumns: string[];
  sourceRows: number;
  validRows: number;
  errorRows: number;
  warnings: string[];
  validationIssues: SheetRowValidationIssue[];
} {
  const contracts: ContractRecord[] = [];
  const pendingRowIdWrites: PendingRowIdWrite[] = [];
  const newlyGeneratedDocIds = new Set<string>();
  const quarantinedDocIds = new Set<string>();
  const warnings: string[] = [];
  const validationIssues: SheetRowValidationIssue[] = [];
  if (rows.length < 1) {
    return {
      contracts,
      pendingRowIdWrites,
      newlyGeneratedDocIds,
      quarantinedDocIds,
      headerFound: false,
      structureValid: false,
      missingColumns: ['Mã hợp đồng', 'Tổng phải thu / Tiền mỗi kỳ'],
      sourceRows: 0,
      validRows: 0,
      errorRows: 0,
      warnings,
      validationIssues,
    };
  }

  const headerIdx = rows.findIndex((r) =>
    r.some((c) => normalizeHeader(String(c ?? '')).includes('mã hợp đồng')),
  );
  if (headerIdx === -1) {
    return {
      contracts,
      pendingRowIdWrites,
      newlyGeneratedDocIds,
      quarantinedDocIds,
      headerFound: false,
      structureValid: false,
      missingColumns: ['Mã hợp đồng'],
      sourceRows: 0,
      validRows: 0,
      errorRows: 0,
      warnings,
      validationIssues,
    };
  }

  const tabName = options.sourceTabName || 'Danh mục hợp đồng';
  const idGen = options.idGenerator ?? generateImmutableKnaRowId;
  const headers = rows[headerIdx].map((c) => String(c ?? ''));

  const rowIdCol = findColumnIndex(headers, ['kna_row_id', 'kna row id', 'row_id', 'mã dòng kna']);
  const targetRowIdCol = rowIdCol >= 0 ? rowIdCol : Math.max(headers.length, 1);
  if (rowIdCol === -1) {
    pendingRowIdWrites.push({
      tabName,
      a1Range: formatA1Cell(tabName, targetRowIdCol, headerIdx + 1),
      value: 'KNA_ROW_ID',
      isHeader: true,
    });
  }

  const codeCol = findColumnIndex(headers, ['mã hợp đồng', 'ma hop dong', 'mã hđ']);
  const customerCol = findColumnIndex(headers, ['khách hàng', 'khach hang', 'đối tác']);
  const entityCol = findColumnIndex(headers, ['pháp nhân', 'phap nhan']);
  const typeCol = findColumnIndex(headers, ['loại', 'loai hop dong', 'hình thức']);
  const ownerCol = findColumnIndex(headers, ['người phụ trách', 'phụ trách', 'owner']);
  const termCol = findColumnIndex(headers, ['thời hạn', 'thoi han']);
  const linkCol = findColumnIndex(headers, ['link hồ sơ', 'hồ sơ', 'drive']);
  const titleCol = findColumnIndex(headers, ['nội dung', 'tên hợp đồng', 'dịch vụ', 'mô tả']);

  // Nhóm Theo dự án (N-V)
  const totalCol = findColumnIndex(headers, ['tổng phải thu', 'tổng theo lịch', 'tổng giá trị', 'giá trị hợp đồng']);
  const advancePctCol = findColumnIndex(headers, ['% thu trước', 'tỷ lệ thu trước']);
  const advanceDateCol = findColumnIndex(headers, ['ngày thu trước']);
  const milestoneCountCol = findColumnIndex(headers, ['số đợt sau thu trước', 'số đợt']);
  const allocCol = findColumnIndex(headers, ['phân bổ tiền', 'phân bổ']);
  const milestoneDatesCol = findColumnIndex(headers, ['mốc nghiệm thu', 'ngày nghiệm thu']);
  const paymentTermCol = findColumnIndex(headers, [
    'điều khoản thanh toán',
    'thời hạn thanh toán',
    'số ngày lịch',
    'payment term',
  ]);
  const updatedDateCol = findColumnIndex(headers, ['lịch cập nhật', 'ngày khách báo', 'ngày thu cập nhật']);

  // Nhóm Định kỳ (W-AB)
  const perPeriodCol = findColumnIndex(headers, ['tiền mỗi kỳ', 'phí mỗi kỳ', 'giá trị mỗi kỳ']);
  const cycleCol = findColumnIndex(headers, ['chu kỳ thu', 'chu kỳ', 'chu ky']);
  const firstDueCol = findColumnIndex(headers, ['hạn thu kỳ đầu', 'hạn kỳ đầu', 'kỳ đầu', 'ngày bắt đầu']);
  const periodCountCol = findColumnIndex(headers, ['số kỳ cam kết', 'số kỳ', 'so ky']);
  const recurringShiftCol = findColumnIndex(headers, ['ngày dời lịch', 'ngày mới']);

  // Cột mở rộng từ KNA_hop_dong nâng cấp (tách bạch tuyệt đối, không suy diễn chéo)
  const customerCodeCol = findColumnIndex(headers, ['mã khách hàng', 'ma khach hang', 'mã kh']);
  const serviceGroupCol = findColumnIndex(headers, ['nhóm dịch vụ', 'nhom dich vu']);
  const serviceDetailCol = findColumnIndex(headers, ['dịch vụ chi tiết', 'dich vu chi tiet']);
  const renewalStatusCol = findColumnIndex(headers, ['trạng thái gia hạn', 'trang thai gia han', 'gia hạn']);
  const collectionOwnerCol = findColumnIndex(headers, ['người phụ trách thu', 'nguoi phu trach thu']);
  const effectiveDateCol = findColumnIndex(headers, ['ngày hiệu lực', 'ngay hieu luc']);
  const endDateCol = findColumnIndex(headers, ['ngày kết thúc', 'ngay ket thuc']);
  const contractStatusCol = findColumnIndex(headers, ['trạng thái hợp đồng', 'trang thai hop dong']);
  const cfoControlCol = findColumnIndex(headers, ['kiểm soát cfo', 'kiem soat cfo']);
  const contractLockKeyCol = findColumnIndex(headers, ['khóa hợp đồng', 'khoa hop dong']);

  const missingColumns: string[] = [];
  if (codeCol === -1) missingColumns.push('Mã hợp đồng');
  if (totalCol === -1 && perPeriodCol === -1) missingColumns.push('Tổng phải thu / Tiền mỗi kỳ');
  const structureValid = missingColumns.length === 0;

  const now = new Date().toISOString();
  const seenRowIds = new Set<string>();
  let sourceRows = 0;
  let errorRows = 0;

  for (let i = headerIdx + 1; i < rows.length; i += 1) {
    const cells = rows[i];
    if (isSummaryOrBlankSheetRow(cells)) continue;
    sourceRows += 1;
    const rowNumber = i + 1;
    const existingRowId = rowIdCol >= 0 ? String(cells[rowIdCol] ?? '').trim() : '';
    const validExistingRowId = isValidPersistedKnaRowId(existingRowId) ? existingRowId : undefined;
    const code = codeCol >= 0 ? String(cells[codeCol] ?? '').trim() : '';
    let rowHasError = false;

    const addRowError = (field: string, rawValue: string, message: string) => {
      rowHasError = true;
      pushValidationIssue({
        issues: validationIssues,
        warnings,
        tabKey: 'contracts',
        tabName,
        rowNumber,
        knaRowId: validExistingRowId,
        recordCode: code || undefined,
        field,
        rawValue,
        severity: 'error',
        message,
      });
    };

    if (!code || code.toUpperCase() === 'NA') {
      addRowError(
        'Mã hợp đồng',
        code,
        !code ? 'Thiếu Mã hợp đồng bắt buộc.' : 'Mã hợp đồng không hợp lệ ("NA").',
      );
    }

    const rawEntity = entityCol >= 0 ? String(cells[entityCol] ?? '') : '';
    const entityRes = resolveEntityStrict(rawEntity, entities);
    if (!entityRes.ok) {
      addRowError('Pháp nhân', entityRes.rawValue, entityRes.message);
    }

    const counterparty =
      (customerCol >= 0 ? String(cells[customerCol] ?? '').trim() : '') || 'Khách hàng KNA';
    const rawType = typeCol >= 0 ? normalizeHeader(String(cells[typeCol] ?? '')) : '';
    const isRecurring =
      rawType.includes('thường xuyên') || rawType.includes('định kỳ') || rawType.includes('recurring');

    const installments: ContractInstallment[] = [];
    let totalValue = 0;
    let advancePercentSaved: number | undefined;

    if (isRecurring) {
      const perPeriodCell = parseStrictFinancialCell(
        perPeriodCol >= 0 ? cells[perPeriodCol] : '',
      );
      if (perPeriodCell.kind === 'empty') {
        addRowError('Tiền mỗi kỳ', '', 'Ô Tiền mỗi kỳ đang để trống.');
      } else if (perPeriodCell.kind === 'zero') {
        addRowError('Tiền mỗi kỳ', perPeriodCell.raw, 'Tiền mỗi kỳ đang bằng 0 (cần > 0).');
      } else if (perPeriodCell.kind === 'invalid' || (perPeriodCell.value ?? 0) <= 0) {
        addRowError(
          'Tiền mỗi kỳ',
          perPeriodCell.raw,
          'Tiền mỗi kỳ không đúng định dạng số dương hợp lệ.',
        );
      }
      const perPeriod = perPeriodCell.kind === 'valid' && (perPeriodCell.value ?? 0) > 0
        ? perPeriodCell.value!
        : 0;

      const periodCountCell = parseStrictFinancialCell(
        periodCountCol >= 0 ? cells[periodCountCol] : '',
      );
      let periodCount = 0;
      if (periodCountCell.kind === 'empty') {
        addRowError('Số kỳ', '', 'Thiếu Số kỳ cho hợp đồng định kỳ.');
      } else if (periodCountCell.kind === 'zero') {
        addRowError('Số kỳ', periodCountCell.raw, 'Số kỳ đang bằng 0 (cần số nguyên >= 1).');
      } else if (
        periodCountCell.kind === 'invalid' ||
        periodCountCell.value === null ||
        periodCountCell.value < 1 ||
        !Number.isInteger(periodCountCell.value)
      ) {
        addRowError('Số kỳ', periodCountCell.raw, 'Số kỳ phải là số nguyên dương hợp lệ.');
      } else if (periodCountCell.value > MAX_CONTRACT_PERIODS) {
        addRowError(
          'Số kỳ',
          periodCountCell.raw,
          `Số kỳ (${periodCountCell.value}) vượt giới hạn tối đa ${MAX_CONTRACT_PERIODS} kỳ/hợp đồng — hệ thống KHÔNG tự cắt về 12 kỳ; vui lòng tách phụ lục hoặc kiểm tra lại.`,
        );
      } else {
        periodCount = periodCountCell.value;
      }

      const cycleRaw = cycleCol >= 0 ? normalizeHeader(String(cells[cycleCol] ?? '')) : 'tháng';
      const monthStep = cycleRaw.includes('quý') ? 3 : cycleRaw.includes('năm') ? 12 : 1;

      const firstDueCell = parseStrictDateCell(firstDueCol >= 0 ? cells[firstDueCol] : '');
      if (firstDueCell.kind === 'invalid') {
        addRowError(
          'Hạn kỳ đầu',
          firstDueCell.raw,
          'Ngày Hạn kỳ đầu sai định dạng hoặc không tồn tại trên lịch.',
        );
      }
      const firstDue = firstDueCell.kind === 'valid' ? firstDueCell.value! : '';

      const shiftedRaw =
        recurringShiftCol >= 0 ? String(cells[recurringShiftCol] ?? '').split('|') : [];
      for (let sIdx = 0; sIdx < shiftedRaw.length; sIdx += 1) {
        const shiftCell = parseStrictDateCell(shiftedRaw[sIdx]);
        if (shiftCell.kind === 'invalid') {
          addRowError(
            'Ngày dời lịch',
            shiftCell.raw,
            `Mốc dời lịch thứ ${sIdx + 1} sai định dạng ngày lịch hợp lệ.`,
          );
        }
      }

      const dateConvention: RecurringDateConvention =
        options.recurringDateConvention ?? 'last_friday_of_month';
      if (periodCount > 0 && perPeriod > 0) {
        for (let p = 0; p < periodCount; p += 1) {
          const shiftCell = parseStrictDateCell(shiftedRaw[p]);
          const shiftDate = shiftCell.kind === 'valid' ? shiftCell.value! : '';
          const computedDue = firstDue
            ? addMonthsISO(firstDue, p * monthStep, dateConvention)
            : '';
          installments.push({
            code: `D${String(p + 1).padStart(2, '0')}`,
            label: `Kỳ ${p + 1} (${cycleRaw || 'hằng tháng'})`,
            dueDate: shiftDate || computedDue,
            expectedAmount: perPeriod,
          });
        }
        totalValue = perPeriod * periodCount;
      }

      // Nếu cột Tổng giá trị cũng có số liệu trên dòng định kỳ, đối chiếu khớp Tiền mỗi kỳ × Số kỳ
      if (totalCol >= 0) {
        const declaredTotalCell = parseStrictFinancialCell(cells[totalCol]);
        if (declaredTotalCell.kind === 'invalid') {
          addRowError(
            'Tổng phải thu',
            declaredTotalCell.raw,
            'Giá trị Tổng phải thu không đúng định dạng số.',
          );
        } else if (
          (declaredTotalCell.kind === 'valid' || declaredTotalCell.kind === 'zero') &&
          totalValue > 0 &&
          Math.abs((declaredTotalCell.value ?? 0) - totalValue) > 1
        ) {
          addRowError(
            'Tổng phải thu',
            declaredTotalCell.raw,
            `Tổng giá trị khai báo (${(declaredTotalCell.value ?? 0).toLocaleString('vi-VN')}) không khớp Tiền mỗi kỳ × Số kỳ (${totalValue.toLocaleString('vi-VN')}).`,
          );
        }
      }
    } else {
      const totalCell = parseStrictFinancialCell(totalCol >= 0 ? cells[totalCol] : '');
      if (totalCell.kind === 'empty') {
        addRowError('Tổng phải thu', '', 'Ô Tổng giá trị hợp đồng đang để trống.');
      } else if (totalCell.kind === 'zero') {
        addRowError('Tổng phải thu', totalCell.raw, 'Tổng giá trị hợp đồng đang bằng 0 (cần > 0).');
      } else if (totalCell.kind === 'invalid' || (totalCell.value ?? 0) <= 0) {
        addRowError(
          'Tổng phải thu',
          totalCell.raw,
          'Tổng giá trị hợp đồng không phải số dương hợp lệ.',
        );
      } else {
        totalValue = totalCell.value!;
      }

      const rawAdvText = advancePctCol >= 0 ? String(cells[advancePctCol] ?? '').trim() : '';
      const advPctCell = parseStrictFinancialCell(rawAdvText);
      let advPct = 0;
      if (advPctCell.kind === 'invalid') {
        addRowError('% thu trước', advPctCell.raw, 'Tỷ lệ % thu trước không đúng định dạng số.');
      } else if (advPctCell.kind === 'valid' && advPctCell.value !== null) {
        const num = advPctCell.value;
        if (num < 0) {
          addRowError('% thu trước', advPctCell.raw, 'Tỷ lệ % thu trước không được nhỏ hơn 0%.');
        } else if (rawAdvText.includes('%')) {
          if (num > 100) {
            addRowError('% thu trước', advPctCell.raw, 'Tỷ lệ % thu trước vượt quá 100%.');
          } else {
            advPct = num / 100;
          }
        } else if (num > 100) {
          addRowError('% thu trước', advPctCell.raw, 'Tỷ lệ % thu trước vượt quá 100%.');
        } else {
          advPct = num > 1 ? num / 100 : num;
        }
      }
      if (advPct > 0) {
        advancePercentSaved = Math.round(advPct * 1000) / 10;
      }

      const advAmount = Math.round(totalValue * advPct);
      const advDateCell = parseStrictDateCell(advanceDateCol >= 0 ? cells[advanceDateCol] : '');
      if (advDateCell.kind === 'invalid') {
        addRowError(
          'Ngày thu trước',
          advDateCell.raw,
          'Ngày thu trước sai định dạng hoặc không tồn tại trên lịch.',
        );
      }
      const advDate = advDateCell.kind === 'valid' ? advDateCell.value! : '';

      let instIdx = 1;
      if (advAmount > 0) {
        installments.push({
          code: `D${String(instIdx).padStart(2, '0')}`,
          label: `Thu trước (${Math.round(advPct * 1000) / 10}%)`,
          dueDate: advDate,
          expectedAmount: advAmount,
        });
        instIdx += 1;
      }

      const remainingAfterAdv = Math.max(0, totalValue - advAmount);
      const afterCountCell = parseStrictFinancialCell(
        milestoneCountCol >= 0 ? cells[milestoneCountCol] : '',
      );
      let afterCount = 0;
      if (afterCountCell.kind === 'empty') {
        afterCount = remainingAfterAdv > 0 ? 1 : 0;
      } else if (afterCountCell.kind === 'zero') {
        if (remainingAfterAdv > 0) {
          addRowError(
            'Số đợt sau thu trước',
            afterCountCell.raw,
            `Còn ${remainingAfterAdv.toLocaleString('vi-VN')} sau thu trước nhưng Số đợt sau thu trước đang bằng 0.`,
          );
        }
        afterCount = 0;
      } else if (
        afterCountCell.kind === 'invalid' ||
        afterCountCell.value === null ||
        afterCountCell.value < 0 ||
        !Number.isInteger(afterCountCell.value)
      ) {
        addRowError(
          'Số đợt sau thu trước',
          afterCountCell.raw,
          'Số đợt sau thu trước phải là số nguyên không âm hợp lệ.',
        );
      } else if (afterCountCell.value + (advAmount > 0 ? 1 : 0) > MAX_CONTRACT_PERIODS) {
        addRowError(
          'Số đợt sau thu trước',
          afterCountCell.raw,
          `Tổng số đợt thanh toán vượt giới hạn tối đa ${MAX_CONTRACT_PERIODS} đợt/hợp đồng.`,
        );
      } else {
        afterCount = afterCountCell.value;
      }

      if (afterCount > 0 && remainingAfterAdv > 0) {
        const allocText = allocCol >= 0 ? String(cells[allocCol] ?? '').trim() : '';
        const explicitAmounts: number[] = [];
        let useExplicit = false;

        if (allocText) {
          const rawParts = allocText.split('|');
          let allocPartsValid = true;
          for (let pIdx = 0; pIdx < rawParts.length; pIdx += 1) {
            const pCell = parseStrictFinancialCell(rawParts[pIdx]);
            if (pCell.kind === 'empty' || pCell.kind === 'invalid' || (pCell.value ?? -1) < 0) {
              allocPartsValid = false;
              addRowError(
                'Phân bổ tiền',
                rawParts[pIdx].trim(),
                `Giá trị phân bổ đợt ${pIdx + 1} không hợp lệ (không được trống, âm hoặc sai định dạng số).`,
              );
            } else {
              explicitAmounts.push(pCell.value ?? 0);
            }
          }
          if (allocPartsValid) {
            if (explicitAmounts.length !== afterCount) {
              addRowError(
                'Phân bổ tiền',
                allocText,
                `Số mục trong Phân bổ tiền (${explicitAmounts.length}) không khớp Số đợt sau thu trước (${afterCount}).`,
              );
            } else {
              const explicitSum = explicitAmounts.reduce((sum, v) => sum + v, 0);
              if (Math.abs(explicitSum - remainingAfterAdv) > 1) {
                addRowError(
                  'Phân bổ tiền',
                  allocText,
                  `Tổng Phân bổ tiền (${explicitSum.toLocaleString('vi-VN')}) không khớp phần còn lại sau thu trước (${remainingAfterAdv.toLocaleString('vi-VN')}).`,
                );
              } else {
                useExplicit = true;
              }
            }
          }
        }

        const milestoneDates = (
          milestoneDatesCol >= 0 ? String(cells[milestoneDatesCol] ?? '') : ''
        ).split('|');
        const terms = (
          paymentTermCol >= 0 ? String(cells[paymentTermCol] ?? '') : ''
        ).split('|');
        const updatedDates = (
          updatedDateCol >= 0 ? String(cells[updatedDateCol] ?? '') : ''
        ).split('|');

        for (let m = 0; m < milestoneDates.length; m += 1) {
          const mCell = parseStrictDateCell(milestoneDates[m]);
          if (mCell.kind === 'invalid') {
            addRowError(
              'Mốc nghiệm thu',
              mCell.raw,
              `Mốc nghiệm thu đợt ${m + 1} sai định dạng ngày lịch hợp lệ.`,
            );
          }
        }
        for (let m = 0; m < updatedDates.length; m += 1) {
          const uCell = parseStrictDateCell(updatedDates[m]);
          if (uCell.kind === 'invalid') {
            addRowError(
              'Lịch cập nhật',
              uCell.raw,
              `Ngày cập nhật đợt ${m + 1} sai định dạng ngày lịch hợp lệ.`,
            );
          }
        }

        let allocatedSoFar = 0;
        for (let m = 0; m < afterCount; m += 1) {
          const isLast = m === afterCount - 1;
          const expectedAmount = useExplicit
            ? Math.max(0, explicitAmounts[m])
            : isLast
              ? Math.max(0, remainingAfterAdv - allocatedSoFar)
              : Math.round(remainingAfterAdv / afterCount);
          allocatedSoFar += expectedAmount;
          const confirmedCell = parseStrictDateCell(updatedDates[m]);
          const milestoneCell = parseStrictDateCell(milestoneDates[m]);
          const confirmedOverride = confirmedCell.kind === 'valid' ? confirmedCell.value! : '';
          const milestoneBase = milestoneCell.kind === 'valid' ? milestoneCell.value! : '';
          const termRule = String(terms[m] ?? terms[0] ?? '').trim();
          const dueDate =
            confirmedOverride ||
            (milestoneBase ? addPaymentTermToDate(milestoneBase, termRule) : '');

          installments.push({
            code: `D${String(instIdx).padStart(2, '0')}`,
            label: `Đợt nghiệm thu ${m + 1}`,
            dueDate,
            expectedAmount,
          });
          instIdx += 1;
        }
      }
    }

    if (!rowHasError) {
      const scheduleTotal = installments.reduce((sum, inst) => sum + inst.expectedAmount, 0);
      if (installments.length === 0 || Math.abs(scheduleTotal - totalValue) > 1) {
        addRowError(
          'Tổng lịch thu',
          `${scheduleTotal.toLocaleString('vi-VN')} / ${totalValue.toLocaleString('vi-VN')}`,
          `Tổng lịch thu các đợt (${scheduleTotal.toLocaleString('vi-VN')}) không khớp Giá trị hợp đồng (${totalValue.toLocaleString('vi-VN')}).`,
        );
      }
    }

    if (rowHasError || !entityRes.ok) {
      errorRows += 1;
      if (validExistingRowId) {
        quarantinedDocIds.add(buildDocIdFromKnaRowId('hd-sh', validExistingRowId));
      }
      continue;
    }

    const { knaRowId, newlyGenerated } = resolveRowIdForSheetRow({
      cells,
      rowIndex0Based: i,
      rowIdCol,
      targetRowIdCol,
      tabName,
      kind: 'HD',
      seenRowIds,
      pendingWrites: pendingRowIdWrites,
      warnings,
      idGenerator: idGen,
    });

    const ownerVal = ownerCol >= 0 ? String(cells[ownerCol] ?? '').trim() : '';
    const termVal = termCol >= 0 ? String(cells[termCol] ?? '').trim() : '';
    const rawLink = linkCol >= 0 ? String(cells[linkCol] ?? '').trim() : '';
    const safeFolderVal = safeExternalUrl(rawLink);
    if (rawLink && !safeFolderVal) {
      pushValidationIssue({
        issues: validationIssues,
        warnings,
        tabKey: 'contracts',
        tabName,
        rowNumber,
        knaRowId,
        recordCode: code,
        field: 'Link hồ sơ',
        rawValue: rawLink,
        severity: 'warning',
        message: 'Liên kết hồ sơ không dùng giao thức http/https hợp lệ (đã bỏ qua trường link).',
      });
    }
    const paymentTermsVal = paymentTermCol >= 0 ? String(cells[paymentTermCol] ?? '').trim() : '';

    const docId = buildDocIdFromKnaRowId('hd-sh', knaRowId);
    if (newlyGenerated) newlyGeneratedDocIds.add(docId);

    const record: ContractRecord = {
      id: docId,
      knaRowId,
      sourceTabName: tabName.slice(0, 120),
      syncVersion: options.syncVersion ?? 1,
      syncStatus: 'active',
      code: code.slice(0, 100),
      entityId: entityRes.entityId.slice(0, 64),
      department: isRecurring ? 'Tư vấn thường xuyên' : 'Dự án',
      counterparty: counterparty.slice(0, 160),
      title: (
        (titleCol >= 0 ? String(cells[titleCol] ?? '').trim() : '') ||
        `${isRecurring ? 'Tư vấn thường xuyên' : 'Hợp đồng dự án'} — ${counterparty}`
      ).slice(0, 240),
      contractType: isRecurring ? 'recurring' : 'project',
      totalValue: Math.max(0, totalValue),
      installments,
      version: 1,
      updatedAt: now,
    };
    if (options.sourceSpreadsheetId) {
      record.sourceSpreadsheetId = options.sourceSpreadsheetId.slice(0, 128);
    }
    if (ownerVal) record.owner = ownerVal.slice(0, 120);
    if (termVal) record.termLabel = termVal.slice(0, 100);
    if (safeFolderVal) record.folderUrl = safeFolderVal.slice(0, 500);
    if (advancePercentSaved !== undefined) record.advancePercent = advancePercentSaved;
    if (paymentTermsVal) record.paymentTermsRule = paymentTermsVal.slice(0, 120);

    const customerCodeVal = customerCodeCol >= 0 ? String(cells[customerCodeCol] ?? '').trim() : '';
    const serviceGroupVal = serviceGroupCol >= 0 ? String(cells[serviceGroupCol] ?? '').trim() : '';
    const serviceDetailVal = serviceDetailCol >= 0 ? String(cells[serviceDetailCol] ?? '').trim() : '';
    const renewalStatusVal = renewalStatusCol >= 0 ? String(cells[renewalStatusCol] ?? '').trim() : '';
    const collectionOwnerVal =
      collectionOwnerCol >= 0 ? String(cells[collectionOwnerCol] ?? '').trim() : '';
    const contractStatusVal =
      contractStatusCol >= 0 ? String(cells[contractStatusCol] ?? '').trim() : '';
    const cfoControlVal = cfoControlCol >= 0 ? String(cells[cfoControlCol] ?? '').trim() : '';
    const contractLockKeyVal =
      contractLockKeyCol >= 0 ? String(cells[contractLockKeyCol] ?? '').trim() : '';
    const effCell = parseStrictDateCell(effectiveDateCol >= 0 ? cells[effectiveDateCol] : '');
    const endCell = parseStrictDateCell(endDateCol >= 0 ? cells[endDateCol] : '');
    const rawBillingCycle = cycleCol >= 0 ? String(cells[cycleCol] ?? '').trim() : '';

    if (customerCodeVal) record.customerCode = customerCodeVal.slice(0, 80);
    if (serviceGroupVal) record.serviceGroup = serviceGroupVal.slice(0, 100);
    if (serviceDetailVal) record.serviceDetail = serviceDetailVal.slice(0, 160);
    if (renewalStatusVal) record.renewalStatus = renewalStatusVal.slice(0, 100);
    if (collectionOwnerVal) record.collectionOwner = collectionOwnerVal.slice(0, 120);
    if (effCell.kind === 'valid' && effCell.value) record.effectiveDate = effCell.value;
    if (endCell.kind === 'valid' && endCell.value) record.endDate = endCell.value;
    if (contractStatusVal) record.contractStatus = contractStatusVal.slice(0, 100);
    if (cfoControlVal) record.cfoControlStatus = cfoControlVal.slice(0, 100);
    if (contractLockKeyVal) record.contractLockKey = contractLockKeyVal.slice(0, 120);
    if (isRecurring) {
      const perPeriodCellMeta = parseStrictFinancialCell(
        perPeriodCol >= 0 ? cells[perPeriodCol] : '',
      );
      if (perPeriodCellMeta.kind === 'valid' && (perPeriodCellMeta.value ?? 0) > 0) {
        record.periodicAmount = perPeriodCellMeta.value!;
      }
      if (rawBillingCycle) record.billingCycle = rawBillingCycle.slice(0, 60);
      const periodCountMeta = parseStrictFinancialCell(
        periodCountCol >= 0 ? cells[periodCountCol] : '',
      );
      if (periodCountMeta.kind === 'valid' && (periodCountMeta.value ?? 0) > 0) {
        record.commitmentPeriods = periodCountMeta.value!;
      }
    }

    contracts.push(record);
  }

  return {
    contracts,
    pendingRowIdWrites: contracts.length > 0 ? pendingRowIdWrites : [],
    newlyGeneratedDocIds,
    quarantinedDocIds,
    headerFound: true,
    structureValid,
    missingColumns,
    sourceRows,
    validRows: contracts.length,
    errorRows,
    warnings,
    validationIssues,
  };
}

/**
 * Phân tích tab "Chi phí" theo đúng cấu trúc cột B..Y trong tài liệu KNA và kiểm định nghiêm ngặt từng ô.
 */
export function parseExpensesSheetRows(
  rows: string[][],
  entities: LegalEntity[],
  options: SheetParseOptions = {},
): {
  expenses: ExpenseRecord[];
  pendingRowIdWrites: PendingRowIdWrite[];
  newlyGeneratedDocIds: Set<string>;
  quarantinedDocIds: Set<string>;
  headerFound: boolean;
  structureValid: boolean;
  missingColumns: string[];
  sourceRows: number;
  validRows: number;
  errorRows: number;
  warnings: string[];
  validationIssues: SheetRowValidationIssue[];
} {
  const expenses: ExpenseRecord[] = [];
  const pendingRowIdWrites: PendingRowIdWrite[] = [];
  const newlyGeneratedDocIds = new Set<string>();
  const quarantinedDocIds = new Set<string>();
  const warnings: string[] = [];
  const validationIssues: SheetRowValidationIssue[] = [];
  if (rows.length < 1) {
    return {
      expenses,
      pendingRowIdWrites,
      newlyGeneratedDocIds,
      quarantinedDocIds,
      headerFound: false,
      structureValid: false,
      missingColumns: ['Mã khoản chi', 'Số dự kiến / Số phát sinh'],
      sourceRows: 0,
      validRows: 0,
      errorRows: 0,
      warnings,
      validationIssues,
    };
  }

  const headerIdx = rows.findIndex((r) =>
    r.some((c) => normalizeHeader(String(c ?? '')).includes('mã khoản chi')),
  );
  if (headerIdx === -1) {
    return {
      expenses,
      pendingRowIdWrites,
      newlyGeneratedDocIds,
      quarantinedDocIds,
      headerFound: false,
      structureValid: false,
      missingColumns: ['Mã khoản chi'],
      sourceRows: 0,
      validRows: 0,
      errorRows: 0,
      warnings,
      validationIssues,
    };
  }

  const tabName = options.sourceTabName || 'Chi phí';
  const idGen = options.idGenerator ?? generateImmutableKnaRowId;
  const headers = rows[headerIdx].map((c) => String(c ?? ''));

  const rowIdCol = findColumnIndex(headers, ['kna_row_id', 'kna row id', 'row_id', 'mã dòng kna']);
  const targetRowIdCol = rowIdCol >= 0 ? rowIdCol : Math.max(headers.length, 1);
  if (rowIdCol === -1) {
    pendingRowIdWrites.push({
      tabName,
      a1Range: formatA1Cell(tabName, targetRowIdCol, headerIdx + 1),
      value: 'KNA_ROW_ID',
      isHeader: true,
    });
  }

  const codeCol = findColumnIndex(headers, ['mã khoản chi', 'ma khoan chi']);
  const entityCol = findColumnIndex(headers, ['pháp nhân', 'phap nhan']);
  const vendorCol = findColumnIndex(headers, ['nhà cung cấp', 'đối tác', 'ncc']);
  const catCol = findColumnIndex(headers, ['nhóm chi phí', 'hạng mục', 'danh mục']);
  const descCol = findColumnIndex(headers, ['nội dung', 'diễn giải', 'mô tả']);
  const incurredDateCol = findColumnIndex(headers, ['ngày phát sinh']);
  const planCol = findColumnIndex(headers, ['theo kế hoạch', 'kế hoạch']);
  const recurrenceCol = findColumnIndex(headers, ['kiểu phát sinh', 'định kỳ']);
  const cycleCol = findColumnIndex(headers, ['chu kỳ lặp', 'chu kỳ']);
  const groupCodeCol = findColumnIndex(headers, ['mã nhóm định kỳ', 'nhóm định kỳ']);
  const behaviorCol = findColumnIndex(headers, ['hành vi chi phí', 'cố định/biến đổi', 'cố định']);
  const basisCol = findColumnIndex(headers, ['cơ sở tính', 'yếu tố phát sinh']);
  const reasonCol = findColumnIndex(headers, ['lý do ngoài kế hoạch']);
  const plannedAmtCol = findColumnIndex(headers, ['số dự kiến', 'dự kiến'], ['ngày']);
  const incurredAmtCol = findColumnIndex(headers, ['số phát sinh', 'hóa đơn'], ['ngày']);
  const dueDateCol = findColumnIndex(headers, ['ngày dự kiến chi', 'hạn chi']);
  const unpaidConfirmCol = findColumnIndex(headers, ['xác nhận chưa chi']);
  const paidAmtCol = findColumnIndex(headers, ['đã chi lũy kế', 'đã chi'], ['ngày']);
  const latestPaidDateCol = findColumnIndex(headers, ['ngày chi gần nhất']);

  const missingColumns: string[] = [];
  if (codeCol === -1) missingColumns.push('Mã khoản chi');
  if (plannedAmtCol === -1 && incurredAmtCol === -1) {
    missingColumns.push('Số dự kiến / Số phát sinh');
  }
  const structureValid = missingColumns.length === 0;

  const now = new Date().toISOString();
  const seenRowIds = new Set<string>();
  let sourceRows = 0;
  let errorRows = 0;

  for (let i = headerIdx + 1; i < rows.length; i += 1) {
    const cells = rows[i];
    if (isSummaryOrBlankSheetRow(cells)) continue;
    sourceRows += 1;
    const rowNumber = i + 1;
    const existingRowId = rowIdCol >= 0 ? String(cells[rowIdCol] ?? '').trim() : '';
    const validExistingRowId = isValidPersistedKnaRowId(existingRowId) ? existingRowId : undefined;
    const code = codeCol >= 0 ? String(cells[codeCol] ?? '').trim() : '';
    let rowHasError = false;

    const addRowError = (field: string, rawValue: string, message: string) => {
      rowHasError = true;
      pushValidationIssue({
        issues: validationIssues,
        warnings,
        tabKey: 'expenses',
        tabName,
        rowNumber,
        knaRowId: validExistingRowId,
        recordCode: code || undefined,
        field,
        rawValue,
        severity: 'error',
        message,
      });
    };

    if (!code || code.toUpperCase() === 'NA') {
      addRowError(
        'Mã khoản chi',
        code,
        !code ? 'Thiếu Mã khoản chi bắt buộc.' : 'Mã khoản chi không hợp lệ ("NA").',
      );
    }

    const entityRes = resolveEntityStrict(
      entityCol >= 0 ? String(cells[entityCol] ?? '') : '',
      entities,
    );
    if (!entityRes.ok) {
      addRowError('Pháp nhân', entityRes.rawValue, entityRes.message);
    }

    const plannedCell = parseStrictFinancialCell(plannedAmtCol >= 0 ? cells[plannedAmtCol] : '');
    if (plannedCell.kind === 'invalid' || (plannedCell.value !== null && plannedCell.value < 0)) {
      addRowError(
        'Số dự kiến',
        plannedCell.raw,
        'Số dự kiến sai định dạng hoặc nhỏ hơn 0.',
      );
    }

    const incurredCell = parseStrictFinancialCell(incurredAmtCol >= 0 ? cells[incurredAmtCol] : '');
    if (incurredCell.kind === 'invalid' || (incurredCell.value !== null && incurredCell.value < 0)) {
      addRowError(
        'Số phát sinh',
        incurredCell.raw,
        'Số phát sinh sai định dạng hoặc nhỏ hơn 0.',
      );
    }

    if (plannedCell.kind === 'empty' && incurredCell.kind === 'empty') {
      addRowError(
        'Số dự kiến / Số phát sinh',
        '',
        'Cả Số dự kiến và Số phát sinh đều đang để trống.',
      );
    }

    const paidCell = parseStrictFinancialCell(paidAmtCol >= 0 ? cells[paidAmtCol] : '');
    if (paidCell.kind === 'invalid' || (paidCell.value !== null && paidCell.value < 0)) {
      addRowError(
        'Đã chi lũy kế',
        paidCell.raw,
        'Số tiền Đã chi lũy kế sai định dạng hoặc nhỏ hơn 0.',
      );
    }

    const dueDateCell = parseStrictDateCell(dueDateCol >= 0 ? cells[dueDateCol] : '');
    if (dueDateCell.kind === 'invalid') {
      addRowError(
        'Ngày dự kiến chi',
        dueDateCell.raw,
        'Ngày dự kiến chi sai định dạng hoặc không tồn tại trên lịch.',
      );
    }

    const incurredDateCell = parseStrictDateCell(
      incurredDateCol >= 0 ? cells[incurredDateCol] : '',
    );
    if (incurredDateCell.kind === 'invalid') {
      addRowError(
        'Ngày phát sinh',
        incurredDateCell.raw,
        'Ngày phát sinh sai định dạng hoặc không tồn tại trên lịch.',
      );
    }

    const latestPaidDateCell = parseStrictDateCell(
      latestPaidDateCol >= 0 ? cells[latestPaidDateCol] : '',
    );
    if (latestPaidDateCell.kind === 'invalid') {
      addRowError(
        'Ngày chi gần nhất',
        latestPaidDateCell.raw,
        'Ngày chi gần nhất sai định dạng hoặc không tồn tại trên lịch.',
      );
    }

    if (rowHasError || !entityRes.ok) {
      errorRows += 1;
      if (validExistingRowId) {
        quarantinedDocIds.add(buildDocIdFromKnaRowId('cp-sh', validExistingRowId));
      }
      continue;
    }

    const { knaRowId, newlyGenerated } = resolveRowIdForSheetRow({
      cells,
      rowIndex0Based: i,
      rowIdCol,
      targetRowIdCol,
      tabName,
      kind: 'CP',
      seenRowIds,
      pendingWrites: pendingRowIdWrites,
      warnings,
      idGenerator: idGen,
    });

    const plannedAmount = plannedCell.value ?? 0;
    // Phân biệt rõ ô trống (undefined) vs nhập tường minh số 0 (0)
    const incurredAmount =
      incurredCell.kind === 'empty' ? undefined : (incurredCell.value ?? 0);
    const actualPaidAmount = paidCell.value ?? 0;
    const dueDate = dueDateCell.kind === 'valid' ? dueDateCell.value! : '';
    const incurredDate = incurredDateCell.kind === 'valid' ? incurredDateCell.value! : undefined;
    const latestPaymentDate =
      latestPaidDateCell.kind === 'valid' ? latestPaidDateCell.value! : undefined;

    const planRaw = planCol >= 0 ? normalizeHeader(String(cells[planCol] ?? '')) : '';
    const planType = planRaw.includes('ngoài') ? 'unplanned' : 'planned';

    const recRaw = recurrenceCol >= 0 ? normalizeHeader(String(cells[recurrenceCol] ?? '')) : '';
    const recurrenceType = recRaw.includes('định kỳ') ? 'recurring' : 'one_off';

    const behRaw = behaviorCol >= 0 ? normalizeHeader(String(cells[behaviorCol] ?? '')) : '';
    const costBehavior = behRaw.includes('biến đổi') || behRaw.includes('thay đổi')
      ? 'variable'
      : 'fixed';

    const unpaidRaw =
      unpaidConfirmCol >= 0 ? normalizeHeader(String(cells[unpaidConfirmCol] ?? '')) : '';
    const confirmedUnpaid =
      unpaidRaw === 'x' || unpaidRaw === 'true' || unpaidRaw === 'có' || unpaidRaw === 'yes';

    const obligation = incurredAmount !== undefined && incurredAmount > 0 ? incurredAmount : plannedAmount;
    const isPaid = obligation > 0 && actualPaidAmount >= obligation;

    const cycleVal = cycleCol >= 0 ? String(cells[cycleCol] ?? '').trim() : '';
    const groupCodeVal = groupCodeCol >= 0 ? String(cells[groupCodeCol] ?? '').trim() : '';
    const basisVal = basisCol >= 0 ? String(cells[basisCol] ?? '').trim() : '';
    const reasonVal = reasonCol >= 0 ? String(cells[reasonCol] ?? '').trim() : '';

    const docId = buildDocIdFromKnaRowId('cp-sh', knaRowId);
    if (newlyGenerated) newlyGeneratedDocIds.add(docId);

    const record: ExpenseRecord = {
      id: docId,
      knaRowId,
      sourceTabName: tabName.slice(0, 120),
      syncVersion: options.syncVersion ?? 1,
      syncStatus: 'active',
      code: code.slice(0, 100),
      entityId: entityRes.entityId.slice(0, 64),
      sourceRole: 'accounting',
      department: 'Vận hành',
      vendor: ((vendorCol >= 0 ? String(cells[vendorCol] ?? '').trim() : '') || 'Nhà cung cấp').slice(0, 160),
      category: ((catCol >= 0 ? String(cells[catCol] ?? '').trim() : '') || 'Chi phí vận hành').slice(0, 100),
      description: ((descCol >= 0 ? String(cells[descCol] ?? '').trim() : '') || `Khoản chi ${code}`).slice(0, 240),
      planType,
      recurrenceType,
      costBehavior,
      dueDate,
      plannedAmount,
      confirmedUnpaid,
      actualPaidAmount,
      status: isPaid ? 'paid' : 'approved',
      version: 1,
      updatedAt: now,
    };
    if (options.sourceSpreadsheetId) {
      record.sourceSpreadsheetId = options.sourceSpreadsheetId.slice(0, 128);
    }
    if (incurredDate) record.incurredDate = incurredDate;
    if (cycleVal) record.recurrenceCycle = cycleVal.slice(0, 80);
    if (groupCodeVal) record.recurringGroupCode = groupCodeVal.slice(0, 100);
    if (basisVal) record.calculationBasis = basisVal.slice(0, 240);
    if (reasonVal) record.unplannedReason = reasonVal.slice(0, 240);
    if (incurredAmount !== undefined) record.incurredAmount = incurredAmount;
    if (latestPaymentDate) record.latestPaymentDate = latestPaymentDate;

    expenses.push(record);
  }

  return {
    expenses,
    pendingRowIdWrites: expenses.length > 0 ? pendingRowIdWrites : [],
    newlyGeneratedDocIds,
    quarantinedDocIds,
    headerFound: true,
    structureValid,
    missingColumns,
    sourceRows,
    validRows: expenses.length,
    errorRows,
    warnings,
    validationIssues,
  };
}

/**
 * Phân tích tab "Tiền thực nhận" (thông tin phân bổ giao dịch vào hợp đồng/đợt thu) và
 * tab "Giao dịch thu chi" (sổ tiền thực / sao kê duy nhất).
 * - Tab "Giao dịch thu chi" là nguồn DUY NHẤT tạo TransactionRecord ghi nhận tiền thực.
 * - Tab "Tiền thực nhận" tạo ReceiptAllocationRecord liên kết tới giao dịch qua ID giao dịch / KNA_ROW_ID hoặc Mã sao kê.
 * - Dùng KNA_ROW_ID bất biến (ghi ngược một lần lên Sheet nếu trống).
 */
export function parseTransactionsAndReceiptsRows(params: {
  receiptRows: string[][];
  transactionRows: string[][];
  contracts: ContractRecord[];
  expenses?: ExpenseRecord[];
  entities: LegalEntity[];
  bankAccounts?: BankAccountRecord[];
  defaultOpeningDate?: string;
  sourceSpreadsheetId?: string;
  receiptsTabName?: string;
  transactionsTabName?: string;
  syncVersion?: number;
  idGenerator?: (kind: KnaRowKind) => string;
}): {
  transactions: TransactionRecord[];
  receiptAllocations: ReceiptAllocationRecord[];
  discoveredBankAccounts: BankAccountRecord[];
  pendingRowIdWrites: PendingRowIdWrite[];
  newlyGeneratedDocIds: Set<string>;
  quarantinedTransactionDocIds: Set<string>;
  quarantinedAllocationDocIds: Set<string>;
  receiptsHeaderFound: boolean;
  receiptsStructureValid: boolean;
  receiptsMissingColumns: string[];
  receiptsSourceRows: number;
  receiptsValidRows: number;
  receiptsErrorRows: number;
  transactionsHeaderFound: boolean;
  transactionsStructureValid: boolean;
  transactionsMissingColumns: string[];
  transactionsSourceRows: number;
  transactionsValidRows: number;
  transactionsErrorRows: number;
  warnings: string[];
  validationIssues: SheetRowValidationIssue[];
} {
  const {
    receiptRows,
    transactionRows,
    contracts,
    expenses = [],
    entities,
    bankAccounts,
    defaultOpeningDate = '2026-01-01',
    sourceSpreadsheetId,
    receiptsTabName = 'Tiền thực nhận',
    transactionsTabName = 'Giao dịch thu chi',
    syncVersion = 1,
    idGenerator = generateImmutableKnaRowId,
  } = params;
  const transactions: TransactionRecord[] = [];
  const receiptAllocations: ReceiptAllocationRecord[] = [];
  const pendingRowIdWrites: PendingRowIdWrite[] = [];
  const newlyGeneratedDocIds = new Set<string>();
  const quarantinedTransactionDocIds = new Set<string>();
  const quarantinedAllocationDocIds = new Set<string>();
  const warnings: string[] = [];
  const validationIssues: SheetRowValidationIssue[] = [];
  const discoveredAccountMap = new Map<string, BankAccountRecord>();
  const now = new Date().toISOString();

  let receiptsHeaderFound = false;
  let receiptsStructureValid = false;
  const receiptsMissingColumns: string[] = [];
  let receiptsSourceRows = 0;
  let receiptsErrorRows = 0;

  let transactionsHeaderFound = false;
  let transactionsStructureValid = false;
  const transactionsMissingColumns: string[] = [];
  let transactionsSourceRows = 0;
  let transactionsErrorRows = 0;

  const contractByEntityCode = new Map<string, ContractRecord>();
  const contractByCodeAnyEntity = new Map<string, ContractRecord[]>();
  for (const c of contracts) {
    const normCode = normalizeCodeValue(c.code);
    contractByEntityCode.set(`${c.entityId}::${normCode}`, c);
    const list = contractByCodeAnyEntity.get(normCode) ?? [];
    list.push(c);
    contractByCodeAnyEntity.set(normCode, list);
  }

  const expenseByEntityCode = new Map<string, ExpenseRecord>();
  const expenseByCodeAnyEntity = new Map<string, ExpenseRecord[]>();
  for (const e of expenses) {
    const normCode = normalizeCodeValue(e.code);
    expenseByEntityCode.set(`${e.entityId}::${normCode}`, e);
    const list = expenseByCodeAnyEntity.get(normCode) ?? [];
    list.push(e);
    expenseByCodeAnyEntity.set(normCode, list);
  }

  const allocationRowNumbers = new Map<string, number>();

  // 1. Tiền thực nhận -> CHỈ tạo bản ghi phân bổ (ReceiptAllocationRecord), KHÔNG tạo cash transaction
  if (receiptRows.length >= 1) {
    const headerIdx = receiptRows.findIndex((r) =>
      r.some((c) => {
        const h = normalizeHeader(String(c ?? ''));
        return (
          h.includes('mã hợp đồng') ||
          h.includes('ngày thực nhận') ||
          h.includes('id giao dịch') ||
          h.includes('tiền thực nhận')
        );
      }),
    );
    if (headerIdx >= 0) {
      receiptsHeaderFound = true;
      const headers = receiptRows[headerIdx].map((c) => String(c ?? ''));
      const rowIdCol = findColumnIndex(headers, ['kna_row_id', 'kna row id', 'row_id', 'mã dòng kna']);
      const targetRowIdCol = rowIdCol >= 0 ? rowIdCol : Math.max(headers.length, 1);
      const tabWrites: PendingRowIdWrite[] = [];
      if (rowIdCol === -1) {
        tabWrites.push({
          tabName: receiptsTabName,
          a1Range: formatA1Cell(receiptsTabName, targetRowIdCol, headerIdx + 1),
          value: 'KNA_ROW_ID',
          isHeader: true,
        });
      }

      const entityCol = findColumnIndex(headers, ['pháp nhân', 'phap nhan']);
      const txLinkCol = findColumnIndex(headers, [
        'id giao dịch',
        'mã giao dịch',
        'tx_kna_row_id',
        'kna_tx_id',
        'tx_id',
        'transaction_id',
        'mã dòng giao dịch',
      ]);
      const stmtCol = findColumnIndex(headers, ['mã sao kê', 'sao kê', 'số chứng từ', 'statement_code']);
      const codeCol = findColumnIndex(headers, ['mã hợp đồng', 'mã hđ']);
      const instCol = findColumnIndex(headers, ['mã đợt', 'đợt', 'kỳ']);
      const dateCol = findColumnIndex(headers, ['ngày thực nhận', 'ngày tiền vào', 'ngày']);
      const amtCol = findColumnIndex(headers, ['số tiền phân bổ', 'số tiền', 'tiền thực nhận', 'thực thu']);
      const descCol = findColumnIndex(headers, ['diễn giải', 'ghi chú', 'nội dung']);

      if (amtCol === -1) receiptsMissingColumns.push('Số tiền phân bổ / Tiền thực nhận');
      if (codeCol === -1 && txLinkCol === -1 && stmtCol === -1) {
        receiptsMissingColumns.push('Mã hợp đồng / ID giao dịch / Mã sao kê');
      }
      receiptsStructureValid = receiptsMissingColumns.length === 0;

      const seenRowIds = new Set<string>();
      let parsedReceiptCount = 0;

      for (let i = headerIdx + 1; i < receiptRows.length; i += 1) {
        const cells = receiptRows[i];
        if (isSummaryOrBlankSheetRow(cells)) continue;
        receiptsSourceRows += 1;
        const rowNumber = i + 1;
        const existingRowId = rowIdCol >= 0 ? String(cells[rowIdCol] ?? '').trim() : '';
        const validExistingRowId = isValidPersistedKnaRowId(existingRowId) ? existingRowId : undefined;
        const contractCode = codeCol >= 0 ? String(cells[codeCol] ?? '').trim() : '';
        const linkedTransactionId = txLinkCol >= 0 ? String(cells[txLinkCol] ?? '').trim() : '';
        const statementCode = stmtCol >= 0 ? String(cells[stmtCol] ?? '').trim() : '';
        const installmentCode = instCol >= 0 ? String(cells[instCol] ?? '').trim() : '';
        const recordCodeLabel =
          [contractCode, installmentCode].filter(Boolean).join(' / ') ||
          linkedTransactionId ||
          statementCode ||
          undefined;
        let rowHasError = false;

        const addRowError = (field: string, rawValue: string, message: string) => {
          rowHasError = true;
          pushValidationIssue({
            issues: validationIssues,
            warnings,
            tabKey: 'receipts',
            tabName: receiptsTabName,
            rowNumber,
            knaRowId: validExistingRowId,
            recordCode: recordCodeLabel,
            field,
            rawValue,
            severity: 'error',
            message,
          });
        };

        const entityRes = resolveEntityStrict(
          entityCol >= 0 ? String(cells[entityCol] ?? '') : '',
          entities,
        );
        if (!entityRes.ok) {
          addRowError('Pháp nhân', entityRes.rawValue, entityRes.message);
        }

        const amtCell = parseStrictFinancialCell(amtCol >= 0 ? cells[amtCol] : '');
        if (amtCell.kind === 'empty') {
          addRowError('Số tiền phân bổ', '', 'Ô Số tiền phân bổ đang để trống (bắt buộc > 0).');
        } else if (amtCell.kind === 'zero') {
          addRowError('Số tiền phân bổ', amtCell.raw, 'Số tiền phân bổ bằng 0 (bắt buộc > 0).');
        } else if (amtCell.kind === 'invalid' || (amtCell.value !== null && amtCell.value <= 0)) {
          addRowError(
            'Số tiền phân bổ',
            amtCell.raw,
            'Số tiền phân bổ sai định dạng số hoặc không lớn hơn 0.',
          );
        }

        const dateCell = parseStrictDateCell(dateCol >= 0 ? cells[dateCol] : '');
        if (dateCell.kind === 'invalid') {
          addRowError(
            'Ngày thực nhận',
            dateCell.raw,
            'Ngày thực nhận sai định dạng hoặc không tồn tại trên lịch.',
          );
        }
        const date = dateCell.kind === 'valid' ? dateCell.value! : '';

        if (!date && !contractCode && !linkedTransactionId && !statementCode) {
          addRowError(
            'Liên kết chứng từ',
            '',
            'Thiếu toàn bộ thông tin Ngày thực nhận, Mã hợp đồng và liên kết giao dịch.',
          );
        }

        let matchedContract: ContractRecord | undefined;
        let matchedInstallment: ContractInstallment | undefined;
        if (entityRes.ok && contractCode && contracts.length > 0) {
          const normContractCode = normalizeCodeValue(contractCode);
          matchedContract = contractByEntityCode.get(`${entityRes.entityId}::${normContractCode}`);
          if (!matchedContract) {
            const otherEntities = contractByCodeAnyEntity.get(normContractCode) ?? [];
            if (otherEntities.length > 0) {
              addRowError(
                'Mã hợp đồng',
                contractCode,
                `Mã hợp đồng "${contractCode}" thuộc pháp nhân khác (${otherEntities
                  .map((c) => c.entityId)
                  .join(', ')}) — không được gán chéo pháp nhân.`,
              );
            } else {
              addRowError(
                'Mã hợp đồng',
                contractCode,
                `Mã hợp đồng "${contractCode}" không tồn tại trong Danh mục hợp đồng hợp lệ của pháp nhân ${entityRes.entityId}.`,
              );
            }
          } else if (installmentCode) {
            matchedInstallment = matchedContract.installments.find(
              (inst) => normalizeCodeValue(inst.code) === normalizeCodeValue(installmentCode),
            );
            if (!matchedInstallment) {
              addRowError(
                'Mã đợt',
                installmentCode,
                `Mã đợt "${installmentCode}" không tồn tại trong lịch thu của hợp đồng ${matchedContract.code} (hợp lệ: ${matchedContract.installments
                  .slice(0, 6)
                  .map((x) => x.code)
                  .join(', ')}${matchedContract.installments.length > 6 ? '...' : ''}).`,
              );
            }
          }
        }

        if (rowHasError || !entityRes.ok || amtCell.value === null || amtCell.value <= 0) {
          receiptsErrorRows += 1;
          if (validExistingRowId) {
            quarantinedAllocationDocIds.add(buildDocIdFromKnaRowId('rcpt-sh', validExistingRowId));
          }
          continue;
        }

        const { knaRowId, newlyGenerated } = resolveRowIdForSheetRow({
          cells,
          rowIndex0Based: i,
          rowIdCol,
          targetRowIdCol,
          tabName: receiptsTabName,
          kind: 'TTN',
          seenRowIds,
          pendingWrites: tabWrites,
          warnings,
          idGenerator,
        });

        const entityId = entityRes.entityId;
        const description = (
          (descCol >= 0 ? String(cells[descCol] ?? '').trim() : '') ||
          `Phân bổ thu ${contractCode || 'hợp đồng'} ${installmentCode}`.trim()
        ).slice(0, 240);

        const docId = buildDocIdFromKnaRowId('rcpt-sh', knaRowId);
        if (newlyGenerated) newlyGeneratedDocIds.add(docId);

        const record: ReceiptAllocationRecord = {
          id: docId,
          knaRowId,
          sourceTabName: receiptsTabName.slice(0, 120),
          syncVersion,
          syncStatus: 'active',
          entityId: entityId.slice(0, 64),
          contractCode: contractCode.slice(0, 100),
          allocatedAmount: amtCell.value,
          updatedAt: now,
        };
        if (sourceSpreadsheetId) record.sourceSpreadsheetId = sourceSpreadsheetId.slice(0, 128);
        if (linkedTransactionId) record.linkedTransactionId = linkedTransactionId.slice(0, 120);
        if (statementCode) record.statementCode = statementCode.slice(0, 100);
        if (matchedContract?.id) record.contractId = matchedContract.id;
        if (installmentCode) record.installmentCode = installmentCode.slice(0, 64);
        if (date) record.receiptDate = date;
        if (matchedInstallment?.dueDate) record.expectedDueDate = matchedInstallment.dueDate;
        if (description) record.description = description;

        receiptAllocations.push(record);
        allocationRowNumbers.set(record.id, rowNumber);
        parsedReceiptCount += 1;
      }

      if (parsedReceiptCount > 0) {
        pendingRowIdWrites.push(...tabWrites);
      }
    } else {
      receiptsMissingColumns.push('Tiêu đề bảng Tiền thực nhận');
    }
  } else {
    receiptsMissingColumns.push('Tiêu đề bảng Tiền thực nhận');
  }

  // 2. Giao dịch thu chi
  if (transactionRows.length >= 1) {
    const headerIdx = transactionRows.findIndex((r) =>
      r.some((c) => {
        const h = normalizeHeader(String(c ?? ''));
        return h.includes('số tiền') || h.includes('mã sao kê') || h.includes('loại giao dịch');
      }),
    );
    if (headerIdx >= 0) {
      transactionsHeaderFound = true;
      const headers = transactionRows[headerIdx].map((c) => String(c ?? ''));
      const rowIdCol = findColumnIndex(headers, ['kna_row_id', 'kna row id', 'row_id', 'mã dòng kna']);
      const targetRowIdCol = rowIdCol >= 0 ? rowIdCol : Math.max(headers.length, 1);
      const tabWrites: PendingRowIdWrite[] = [];
      if (rowIdCol === -1) {
        tabWrites.push({
          tabName: transactionsTabName,
          a1Range: formatA1Cell(transactionsTabName, targetRowIdCol, headerIdx + 1),
          value: 'KNA_ROW_ID',
          isHeader: true,
        });
      }

      const entityCol = findColumnIndex(headers, ['pháp nhân', 'phap nhan']);
      const accCol = findColumnIndex(headers, ['mã tài khoản', 'tài khoản']);
      const dateCol = findColumnIndex(headers, ['ngày giao dịch', 'ngày sao kê', 'ngày']);
      const dirCol = findColumnIndex(headers, ['thu/chi', 'chiều', 'loại giao dịch']);
      const groupCol = findColumnIndex(headers, ['nhóm dòng tiền', 'phân loại', 'dòng tiền']);
      const amtCol = findColumnIndex(headers, ['số tiền', 'giá trị']);
      const descCol = findColumnIndex(headers, ['diễn giải', 'nội dung', 'mô tả']);
      const stmtCol = findColumnIndex(headers, ['mã sao kê', 'sao kê']);
      const pairCol = findColumnIndex(headers, ['mã ghép', 'chuyển nội bộ']);
      const expCodeCol = findColumnIndex(headers, ['mã khoản chi', 'mã chi phí']);
      const confirmedCol = findColumnIndex(headers, [
        'đã đối chiếu',
        'đối chiếu ngân hàng',
        'xác nhận kế toán',
        'xác nhận sao kê',
        'trạng thái đối chiếu',
        'confirmed',
      ]);

      const parseExplicitConfirmationCell = (raw: unknown): boolean => {
        const norm = normalizeHeader(String(raw ?? ''));
        if (!norm) return false;
        if (
          norm === 'false' ||
          norm === 'no' ||
          norm === '0' ||
          norm === 'khong' ||
          norm === 'không' ||
          norm.includes('chưa') ||
          norm.includes('chua') ||
          norm.includes('lệch') ||
          norm.includes('lech')
        ) {
          return false;
        }
        return (
          norm === 'true' ||
          norm === 'yes' ||
          norm === '1' ||
          norm === 'x' ||
          norm === 'ok' ||
          norm === 'có' ||
          norm === 'co' ||
          norm.includes('đã đối chiếu') ||
          norm.includes('da doi chieu') ||
          norm.includes('đã xác nhận') ||
          norm.includes('da xac nhan') ||
          norm.includes('khớp sao kê') ||
          norm.includes('khop sao ke')
        );
      };

      if (dateCol === -1) transactionsMissingColumns.push('Ngày giao dịch');
      if (amtCol === -1) transactionsMissingColumns.push('Số tiền');
      transactionsStructureValid = transactionsMissingColumns.length === 0;

      const seenRowIds = new Set<string>();
      let parsedTxCount = 0;

      for (let i = headerIdx + 1; i < transactionRows.length; i += 1) {
        const cells = transactionRows[i];
        if (isSummaryOrBlankSheetRow(cells)) continue;
        transactionsSourceRows += 1;
        const rowNumber = i + 1;
        const existingRowId = rowIdCol >= 0 ? String(cells[rowIdCol] ?? '').trim() : '';
        const validExistingRowId = isValidPersistedKnaRowId(existingRowId) ? existingRowId : undefined;
        const statementCode = stmtCol >= 0 ? String(cells[stmtCol] ?? '').trim() : '';
        const expCode = expCodeCol >= 0 ? String(cells[expCodeCol] ?? '').trim() : '';
        const recordCodeLabel = statementCode || expCode || undefined;
        let rowHasError = false;

        const addRowError = (field: string, rawValue: string, message: string) => {
          rowHasError = true;
          pushValidationIssue({
            issues: validationIssues,
            warnings,
            tabKey: 'transactions',
            tabName: transactionsTabName,
            rowNumber,
            knaRowId: validExistingRowId,
            recordCode: recordCodeLabel,
            field,
            rawValue,
            severity: 'error',
            message,
          });
        };

        const entityRes = resolveEntityStrict(
          entityCol >= 0 ? String(cells[entityCol] ?? '') : '',
          entities,
        );
        if (!entityRes.ok) {
          addRowError('Pháp nhân', entityRes.rawValue, entityRes.message);
        }

        const dateCell = parseStrictDateCell(dateCol >= 0 ? cells[dateCol] : '');
        if (dateCell.kind === 'empty') {
          addRowError('Ngày giao dịch', '', 'Thiếu Ngày giao dịch bắt buộc.');
        } else if (dateCell.kind === 'invalid') {
          addRowError(
            'Ngày giao dịch',
            dateCell.raw,
            'Ngày giao dịch sai định dạng hoặc không tồn tại trên lịch.',
          );
        }

        const amtCell = parseStrictFinancialCell(amtCol >= 0 ? cells[amtCol] : '');
        if (amtCell.kind === 'empty') {
          addRowError('Số tiền', '', 'Ô Số tiền giao dịch đang để trống (bắt buộc > 0).');
        } else if (amtCell.kind === 'zero') {
          addRowError('Số tiền', amtCell.raw, 'Số tiền giao dịch bằng 0 (bắt buộc > 0).');
        } else if (amtCell.kind === 'invalid' || (amtCell.value !== null && amtCell.value <= 0)) {
          addRowError('Số tiền', amtCell.raw, 'Số tiền giao dịch sai định dạng số hoặc <= 0.');
        }

        const rawDirCell = dirCol >= 0 ? String(cells[dirCol] ?? '').trim() : '';
        const parsedDir = parseTransactionDirection(rawDirCell);
        if (parsedDir.ambiguous) {
          addRowError(
            'Thu/Chi',
            rawDirCell,
            `Cột Thu/Chi "${rawDirCell || '(trống)'}" không rõ chiều dòng tiền (chỉ chấp nhận Thu/Vào/Inflow hoặc Chi/Ra/Outflow).`,
          );
        }

        const rawAccCell = accCol >= 0 ? String(cells[accCol] ?? '').trim() : '';
        const accRes = entityRes.ok
          ? resolveBankAccountStrict(rawAccCell, entityRes.entityId, bankAccounts)
          : null;
        if (accRes && !accRes.ok) {
          addRowError('Mã tài khoản', accRes.rawValue, accRes.message);
        } else if (!entityRes.ok && !rawAccCell) {
          addRowError('Mã tài khoản', '', 'Ô Mã tài khoản đang để trống.');
        }

        let matchedExpense: ExpenseRecord | undefined;
        if (entityRes.ok && expCode && expenses.length > 0) {
          const normExpCode = normalizeCodeValue(expCode);
          matchedExpense = expenseByEntityCode.get(`${entityRes.entityId}::${normExpCode}`);
          if (!matchedExpense) {
            const otherEntities = expenseByCodeAnyEntity.get(normExpCode) ?? [];
            if (otherEntities.length > 0) {
              addRowError(
                'Mã khoản chi',
                expCode,
                `Mã khoản chi "${expCode}" thuộc pháp nhân khác (${otherEntities
                  .map((e) => e.entityId)
                  .join(', ')}) — không được gán chéo pháp nhân.`,
              );
            } else {
              addRowError(
                'Mã khoản chi',
                expCode,
                `Mã khoản chi "${expCode}" không tồn tại trong sổ Chi phí hợp lệ của pháp nhân ${entityRes.entityId}.`,
              );
            }
          }
        }

        if (
          rowHasError ||
          !entityRes.ok ||
          !accRes ||
          !accRes.ok ||
          dateCell.kind !== 'valid' ||
          amtCell.value === null ||
          amtCell.value <= 0
        ) {
          transactionsErrorRows += 1;
          if (validExistingRowId) {
            quarantinedTransactionDocIds.add(buildDocIdFromKnaRowId('tx-sh', validExistingRowId));
          }
          continue;
        }

        const { knaRowId, newlyGenerated } = resolveRowIdForSheetRow({
          cells,
          rowIndex0Based: i,
          rowIdCol,
          targetRowIdCol,
          tabName: transactionsTabName,
          kind: 'GD',
          seenRowIds,
          pendingWrites: tabWrites,
          warnings,
          idGenerator,
        });

        const entityId = entityRes.entityId;
        const date = dateCell.value!;
        const amount = amtCell.value;
        const direction = parsedDir.direction;
        const accountCode = accRes.accountCode;
        const accountId = accRes.accountId;

        const groupRaw = groupCol >= 0 ? normalizeHeader(String(cells[groupCol] ?? '')) : '';
        const transferGroupCode = pairCol >= 0 ? String(cells[pairCol] ?? '').trim() : '';
        let flowGroup: CashflowGroup = 'operating';
        if (transferGroupCode || groupRaw.includes('nội bộ')) {
          flowGroup = 'internal_transfer';
        } else if (groupRaw.includes('khác') || groupRaw.includes('đầu tư')) {
          flowGroup = 'other_finance';
        }

        if (!accRes.fromCatalog && !discoveredAccountMap.has(accountId)) {
          discoveredAccountMap.set(accountId, {
            id: accountId,
            accountCode,
            entityId: entityId.slice(0, 64),
            bankName: `Tài khoản ${accountCode}`.slice(0, 120),
            accountNumber: accountCode,
            openingBalance: 0,
            openingBalanceDate: defaultOpeningDate,
          });
        }

        const rawDesc = descCol >= 0 ? String(cells[descCol] ?? '').trim() : '';
        const description = (
          rawDesc || `${direction === 'inflow' ? 'Thu' : 'Chi'} ${accountCode} ngày ${date}`
        ).slice(0, 240);

        const docId = buildDocIdFromKnaRowId('tx-sh', knaRowId);
        if (newlyGenerated) newlyGeneratedDocIds.add(docId);

        // Tuyệt đối KHÔNG tự coi "đã nhập từ Sheet" là "đã đối chiếu ngân hàng".
        // Chỉ đặt confirmedByAccounting = true khi Sheet có cột xác nhận/đối chiếu tường minh đánh dấu xác nhận.
        const explicitlyConfirmed =
          confirmedCol >= 0 ? parseExplicitConfirmationCell(cells[confirmedCol]) : false;

        const record: TransactionRecord = {
          id: docId,
          knaRowId,
          sourceTabName: transactionsTabName.slice(0, 120),
          syncVersion,
          syncStatus: 'active',
          accountId,
          accountCode,
          entityId: entityId.slice(0, 64),
          date,
          direction,
          amount,
          description,
          flowGroup,
          confirmedByAccounting: explicitlyConfirmed,
          updatedAt: now,
        };
        if (sourceSpreadsheetId) record.sourceSpreadsheetId = sourceSpreadsheetId.slice(0, 128);
        if (statementCode) record.statementCode = statementCode.slice(0, 100);
        if (transferGroupCode) record.transferGroupCode = transferGroupCode.slice(0, 64);
        if (matchedExpense?.id) record.expenseId = matchedExpense.id;

        transactions.push(record);
        parsedTxCount += 1;
      }

      if (parsedTxCount > 0) {
        pendingRowIdWrites.push(...tabWrites);
      }
    } else {
      transactionsMissingColumns.push('Tiêu đề bảng Giao dịch thu chi');
    }
  } else {
    transactionsMissingColumns.push('Tiêu đề bảng Giao dịch thu chi');
  }

  // 3. Đối chiếu liên kết ID giao dịch / Mã sao kê từ Tiền thực nhận với Giao dịch thu chi (cảnh báo vào hàng đợi ghép, không cộng tiền thực)
  if (receiptAllocations.length > 0 && transactions.length > 0) {
    const inflowTxById = new Map<string, TransactionRecord>();
    const inflowTxByKnaRowId = new Map<string, TransactionRecord>();
    const inflowTxByStmt = new Map<string, TransactionRecord[]>();

    for (const tx of transactions) {
      if (tx.direction !== 'inflow' || tx.flowGroup === 'internal_transfer') continue;
      inflowTxById.set(tx.id.toLowerCase(), tx);
      if (tx.knaRowId) inflowTxByKnaRowId.set(normalizeCodeValue(tx.knaRowId), tx);
      if (tx.statementCode) {
        const key = `${tx.entityId}::${normalizeCodeValue(tx.statementCode)}`;
        const arr = inflowTxByStmt.get(key) ?? [];
        arr.push(tx);
        inflowTxByStmt.set(key, arr);
      }
    }

    for (const alloc of receiptAllocations) {
      const rowNum = allocationRowNumbers.get(alloc.id) ?? 0;
      const linkId = (alloc.linkedTransactionId || '').trim();
      const stmt = (alloc.statementCode || '').trim();
      let matched: TransactionRecord | undefined;

      if (linkId) {
        const cand =
          inflowTxByKnaRowId.get(normalizeCodeValue(linkId)) ||
          inflowTxById.get(linkId.toLowerCase());
        if (cand && cand.entityId === alloc.entityId) {
          matched = cand;
        }
      }
      if (!matched && stmt) {
        const matches = inflowTxByStmt.get(`${alloc.entityId}::${normalizeCodeValue(stmt)}`) ?? [];
        if (matches.length === 1) {
          matched = matches[0];
        }
      }

      if (!matched) {
        pushValidationIssue({
          issues: validationIssues,
          warnings,
          tabKey: 'receipts',
          tabName: receiptsTabName,
          rowNumber: rowNum,
          knaRowId: alloc.knaRowId,
          recordCode: alloc.contractCode || alloc.statementCode || undefined,
          field: linkId ? 'ID giao dịch' : 'Mã sao kê / ID giao dịch',
          rawValue: linkId || stmt || '',
          severity: 'warning',
          message:
            !linkId && !stmt
              ? 'Dòng Tiền thực nhận chưa khai báo ID giao dịch hoặc Mã sao kê — đưa vào hàng đợi cần ghép (chưa tính tiền thực/công nợ).'
              : `Không tìm thấy giao dịch tiền vào cùng pháp nhân khớp với "${linkId || stmt}" trên tab Giao dịch thu chi — đưa vào hàng đợi cần ghép.`,
        });
      }
    }
  }

  return {
    transactions,
    receiptAllocations,
    discoveredBankAccounts: Array.from(discoveredAccountMap.values()),
    pendingRowIdWrites,
    newlyGeneratedDocIds,
    quarantinedTransactionDocIds,
    quarantinedAllocationDocIds,
    receiptsHeaderFound,
    receiptsStructureValid,
    receiptsMissingColumns,
    receiptsSourceRows,
    receiptsValidRows: receiptAllocations.length,
    receiptsErrorRows,
    transactionsHeaderFound,
    transactionsStructureValid,
    transactionsMissingColumns,
    transactionsSourceRows,
    transactionsValidRows: transactions.length,
    transactionsErrorRows,
    warnings,
    validationIssues,
  };
}

/**
 * Phân tích tab "Đầu tư tài chính" (bắt buộc trong bộ 5 tab chuẩn KNA) với kiểm tra đầu vào nghiêm túc:
 * - Không gán pháp nhân trống sang pháp nhân đầu tiên, không tự tạo pháp nhân mới.
 * - Phân biệt rõ Giá trị hiện tại / NAV = 0 với ô trống (dùng Vốn gốc) và dữ liệu sai định dạng (cách ly báo lỗi).
 * - Không âm thầm bỏ qua ngày sai định dạng hoặc lợi suất ngoài biên [-100%, 500%].
 */
export function parseInvestmentsSheetRows(
  rows: string[][],
  entities: LegalEntity[],
  options: SheetParseOptions = {},
): {
  investments: InvestmentRecord[];
  pendingRowIdWrites: PendingRowIdWrite[];
  newlyGeneratedDocIds: Set<string>;
  quarantinedDocIds: Set<string>;
  headerFound: boolean;
  structureValid: boolean;
  missingColumns: string[];
  sourceRows: number;
  validRows: number;
  errorRows: number;
  warnings: string[];
  validationIssues: SheetRowValidationIssue[];
} {
  const investments: InvestmentRecord[] = [];
  const pendingRowIdWrites: PendingRowIdWrite[] = [];
  const newlyGeneratedDocIds = new Set<string>();
  const quarantinedDocIds = new Set<string>();
  const warnings: string[] = [];
  const validationIssues: SheetRowValidationIssue[] = [];
  if (rows.length < 1) {
    return {
      investments,
      pendingRowIdWrites,
      newlyGeneratedDocIds,
      quarantinedDocIds,
      headerFound: false,
      structureValid: false,
      missingColumns: ['Mã khoản / Tên khoản', 'Vốn gốc'],
      sourceRows: 0,
      validRows: 0,
      errorRows: 0,
      warnings,
      validationIssues,
    };
  }

  const headerIdx = rows.findIndex((r) =>
    r.some((c) => {
      const h = normalizeHeader(String(c ?? ''));
      return h.includes('mã khoản') || h.includes('vốn gốc') || h.includes('tên khoản đầu tư');
    }),
  );
  if (headerIdx === -1) {
    return {
      investments,
      pendingRowIdWrites,
      newlyGeneratedDocIds,
      quarantinedDocIds,
      headerFound: false,
      structureValid: false,
      missingColumns: ['Mã khoản / Tên khoản', 'Vốn gốc'],
      sourceRows: 0,
      validRows: 0,
      errorRows: 0,
      warnings,
      validationIssues,
    };
  }

  const tabName = options.sourceTabName || 'Đầu tư tài chính';
  const idGen = options.idGenerator ?? generateImmutableKnaRowId;
  const headers = rows[headerIdx].map((c) => String(c ?? ''));

  const rowIdCol = findColumnIndex(headers, ['kna_row_id', 'kna row id', 'row_id', 'mã dòng kna']);
  const targetRowIdCol = rowIdCol >= 0 ? rowIdCol : Math.max(headers.length, 1);
  if (rowIdCol === -1) {
    pendingRowIdWrites.push({
      tabName,
      a1Range: formatA1Cell(tabName, targetRowIdCol, headerIdx + 1),
      value: 'KNA_ROW_ID',
      isHeader: true,
    });
  }

  const codeCol = findColumnIndex(headers, ['mã khoản', 'mã đầu tư', 'mã']);
  const nameCol = findColumnIndex(headers, ['tên khoản', 'danh mục', 'tài sản']);
  const entityCol = findColumnIndex(headers, ['pháp nhân', 'phap nhan']);
  const classCol = findColumnIndex(headers, ['loại tài sản', 'phân loại']);
  const instCol = findColumnIndex(headers, ['tổ chức', 'ngân hàng', 'đối tác']);
  const principalCol = findColumnIndex(headers, ['vốn gốc', 'giá vốn']);
  const currentCol = findColumnIndex(headers, ['giá trị hiện tại', 'nav']);
  const yieldCol = findColumnIndex(headers, ['lợi suất', 'lãi suất']);
  const realizedCol = findColumnIndex(headers, ['lãi thực nhận', 'thu nhập thực nhận']);
  const startCol = findColumnIndex(headers, ['ngày giải ngân', 'ngày bắt đầu']);
  const maturityCol = findColumnIndex(headers, ['ngày đáo hạn', 'đáo hạn']);

  const missingColumns: string[] = [];
  if (codeCol === -1 && nameCol === -1) missingColumns.push('Mã khoản / Tên khoản');
  if (principalCol === -1) missingColumns.push('Vốn gốc');
  const structureValid = missingColumns.length === 0;

  const now = new Date().toISOString();
  const seenRowIds = new Set<string>();
  let sourceRows = 0;
  let errorRows = 0;

  for (let i = headerIdx + 1; i < rows.length; i += 1) {
    const cells = rows[i];
    if (isSummaryOrBlankSheetRow(cells)) continue;
    sourceRows += 1;
    const rowNumber = i + 1;
    const existingRowId = rowIdCol >= 0 ? String(cells[rowIdCol] ?? '').trim() : '';
    const validExistingRowId = isValidPersistedKnaRowId(existingRowId) ? existingRowId : undefined;
    const rawCode = codeCol >= 0 ? String(cells[codeCol] ?? '').trim() : '';
    const rawName = nameCol >= 0 ? String(cells[nameCol] ?? '').trim() : '';
    const recordCodeLabel = rawCode || rawName || undefined;
    let rowHasError = false;

    const addRowError = (field: string, rawValue: string, message: string) => {
      rowHasError = true;
      pushValidationIssue({
        issues: validationIssues,
        warnings,
        tabKey: 'investments',
        tabName,
        rowNumber,
        knaRowId: validExistingRowId,
        recordCode: recordCodeLabel,
        field,
        rawValue,
        severity: 'error',
        message,
      });
    };

    if (!rawCode && !rawName) {
      addRowError('Mã khoản / Tên khoản', '', 'Thiếu cả Mã khoản đầu tư và Tên khoản đầu tư.');
    }

    const entityRes = resolveEntityStrict(
      entityCol >= 0 ? String(cells[entityCol] ?? '') : '',
      entities,
    );
    if (!entityRes.ok) {
      addRowError('Pháp nhân', entityRes.rawValue, entityRes.message);
    }

    const principalCell = parseStrictFinancialCell(principalCol >= 0 ? cells[principalCol] : '');
    if (principalCell.kind === 'empty') {
      addRowError('Vốn gốc', '', 'Ô Vốn gốc đang để trống (bắt buộc > 0).');
    } else if (principalCell.kind === 'zero') {
      addRowError('Vốn gốc', principalCell.raw, 'Vốn gốc bằng 0 (bắt buộc > 0).');
    } else if (
      principalCell.kind === 'invalid' ||
      (principalCell.value !== null && principalCell.value <= 0)
    ) {
      addRowError('Vốn gốc', principalCell.raw, 'Vốn gốc sai định dạng số hoặc <= 0.');
    }

    const currentCell = parseStrictFinancialCell(currentCol >= 0 ? cells[currentCol] : '');
    if (currentCell.kind === 'invalid' || (currentCell.value !== null && currentCell.value < 0)) {
      addRowError(
        'Giá trị hiện tại / NAV',
        currentCell.raw,
        'Giá trị hiện tại / NAV sai định dạng số hoặc nhỏ hơn 0.',
      );
    }

    const yieldCell = parseStrictFinancialCell(yieldCol >= 0 ? cells[yieldCol] : '');
    if (
      yieldCell.kind === 'invalid' ||
      (yieldCell.value !== null && (yieldCell.value < -100 || yieldCell.value > 500))
    ) {
      addRowError(
        'Lợi suất (%)',
        yieldCell.raw,
        'Lợi suất (%) sai định dạng số hoặc ngoài phạm vi [-100%, 500%].',
      );
    }

    const realizedCell = parseStrictFinancialCell(realizedCol >= 0 ? cells[realizedCol] : '');
    if (realizedCell.kind === 'invalid') {
      addRowError('Lãi thực nhận', realizedCell.raw, 'Lãi thực nhận sai định dạng số.');
    }

    const startDateCell = parseStrictDateCell(startCol >= 0 ? cells[startCol] : '');
    if (startDateCell.kind === 'invalid') {
      addRowError(
        'Ngày giải ngân',
        startDateCell.raw,
        'Ngày giải ngân sai định dạng hoặc không tồn tại trên lịch.',
      );
    }

    const maturityDateCell = parseStrictDateCell(maturityCol >= 0 ? cells[maturityCol] : '');
    if (maturityDateCell.kind === 'invalid') {
      addRowError(
        'Ngày đáo hạn',
        maturityDateCell.raw,
        'Ngày đáo hạn sai định dạng hoặc không tồn tại trên lịch.',
      );
    }

    if (
      rowHasError ||
      !entityRes.ok ||
      principalCell.value === null ||
      principalCell.value <= 0
    ) {
      errorRows += 1;
      if (validExistingRowId) {
        quarantinedDocIds.add(buildDocIdFromKnaRowId('inv-sh', validExistingRowId));
      }
      continue;
    }

    const { knaRowId, newlyGenerated } = resolveRowIdForSheetRow({
      cells,
      rowIndex0Based: i,
      rowIdCol,
      targetRowIdCol,
      tabName,
      kind: 'DT',
      seenRowIds,
      pendingWrites: pendingRowIdWrites,
      warnings,
      idGenerator: idGen,
    });

    const entityId = entityRes.entityId;
    const principalAmount = principalCell.value;
    // Phân biệt rõ: nhập tường minh số 0 => giữ nguyên 0 (khoản đầu tư suy giảm về 0); chỉ ô trống mới dùng vốn gốc
    const currentValue =
      currentCell.kind === 'empty' ? principalAmount : (currentCell.value ?? 0);
    const startDate =
      startDateCell.kind === 'valid' ? startDateCell.value! : addDaysISO(now.slice(0, 10), -30);
    const maturityDate = maturityDateCell.kind === 'valid' ? maturityDateCell.value! : '';
    const code = (rawCode || knaRowId).slice(0, 80);

    const classRaw = classCol >= 0 ? normalizeHeader(String(cells[classCol] ?? '')) : '';
    let assetClass: InvestmentAssetClass = 'term_deposit';
    if (classRaw.includes('trái phiếu') || classRaw.includes('bond')) assetClass = 'bond';
    else if (classRaw.includes('cổ phiếu') || classRaw.includes('quỹ') || classRaw.includes('etf'))
      assetClass = 'equity_fund';
    else if (classRaw.includes('dự án') || classRaw.includes('góp vốn'))
      assetClass = 'capital_project';

    const docId = buildDocIdFromKnaRowId('inv-sh', knaRowId);
    if (newlyGenerated) newlyGeneratedDocIds.add(docId);

    const record: InvestmentRecord = {
      id: docId,
      knaRowId,
      sourceTabName: tabName.slice(0, 120),
      syncVersion: options.syncVersion ?? 1,
      syncStatus: 'active',
      code,
      entityId: entityId.slice(0, 64),
      assetClass,
      name: (rawName || `Khoản đầu tư ${code}`).slice(0, 200),
      institution: ((instCol >= 0 ? String(cells[instCol] ?? '').trim() : '') || 'K Capital Treasury').slice(0, 160),
      principalAmount,
      currentValue,
      expectedYieldPct: yieldCell.value ?? 0,
      realizedIncome: realizedCell.value ?? 0,
      startDate,
      maturityDate,
      status: 'active',
      updatedAt: now,
    };
    if (options.sourceSpreadsheetId) {
      record.sourceSpreadsheetId = options.sourceSpreadsheetId.slice(0, 128);
    }

    investments.push(record);
  }

  return {
    investments,
    pendingRowIdWrites: investments.length > 0 ? pendingRowIdWrites : [],
    newlyGeneratedDocIds,
    quarantinedDocIds,
    headerFound: true,
    structureValid,
    missingColumns,
    sourceRows,
    validRows: investments.length,
    errorRows,
    warnings,
    validationIssues,
  };
}

/**
 * Đánh giá tập 5 tab bắt buộc (Danh mục hợp đồng, Tiền thực nhận, Chi phí, Giao dịch thu chi, Đầu tư tài chính)
 * để bảo đảm KHÔNG báo đồng bộ thành công đầy đủ nếu thiếu tab, sai cấu trúc cột, bị cắt dòng hoặc ghi trả KNA_ROW_ID lỗi.
 */
export function evaluateRequiredTabsCompleteness(tabReports: TabDataQualityReport[]): {
  allRequiredTabsValid: boolean;
  missingTabKeys: RequiredSheetTabKey[];
  invalidStructureTabKeys: RequiredSheetTabKey[];
  totalSourceRows: number;
  totalValidRows: number;
  totalErrorRows: number;
  structuralWarnings: string[];
} {
  const missingTabKeys: RequiredSheetTabKey[] = [];
  const invalidStructureTabKeys: RequiredSheetTabKey[] = [];
  const structuralWarnings: string[] = [];
  let totalSourceRows = 0;
  let totalValidRows = 0;
  let totalErrorRows = 0;

  for (const report of tabReports) {
    totalSourceRows += report.sourceRows;
    totalValidRows += report.validRows;
    totalErrorRows += report.errorRows;
    if (!report.exists) {
      missingTabKeys.push(report.tabKey);
      structuralWarnings.push(
        `Thiếu tab bắt buộc "${report.expectedLabel}" trong Google Sheet — không thể xác nhận đồng bộ đầy đủ.`,
      );
    } else if (!report.headerFound || !report.structureValid) {
      invalidStructureTabKeys.push(report.tabKey);
      const missingStr =
        report.missingColumns.length > 0
          ? ` (thiếu cột: ${report.missingColumns.join(', ')})`
          : '';
      structuralWarnings.push(
        `Tab "${report.matchedTabName || report.expectedLabel}" sai cấu trúc tiêu đề${missingStr} — không thể xác nhận đồng bộ đầy đủ.`,
      );
    } else if (report.truncated) {
      structuralWarnings.push(
        `Tab "${report.matchedTabName}" bị cắt vùng đọc do vượt giới hạn khối — đã tạm khóa vô hiệu bản ghi mất nguồn.`,
      );
    }
  }

  const allRequiredTabsValid =
    tabReports.length === 5 &&
    missingTabKeys.length === 0 &&
    invalidStructureTabKeys.length === 0 &&
    tabReports.every((r) => r.complete);

  return {
    allRequiredTabsValid,
    missingTabKeys,
    invalidStructureTabKeys,
    totalSourceRows,
    totalValidRows,
    totalErrorRows,
    structuralWarnings,
  };
}

/**
 * Đọc trực tiếp Google Sheet bằng Google Sheets API v4 (OAuth phía client):
 * - Tự động đọc kích thước thực tế (rowCount, columnCount) của từng tab và phân trang theo khối 2.000 dòng.
 * - Kiểm tra bắt buộc đủ cả 5 tab kể cả Đầu tư tài chính, kiểm tra danh mục pháp nhân/tài khoản/mã liên kết.
 * - Tách bạch dòng hợp lệ và dòng cách ly lỗi (kèm danh sách lỗi chi tiết theo tab, dòng, ID và trường).
 * - Tự động ghi ngược 1 lần duy nhất cột KNA_ROW_ID theo lô 500 ô cho các dòng hợp lệ chưa có mã.
 */
export async function fetchAndParseLiveGoogleSheet(params: {
  sheetUrl: string;
  accessToken: string;
  entities: LegalEntity[];
  bankAccounts?: BankAccountRecord[];
  tabMapping?: SheetTabMapping;
  defaultOpeningDate?: string;
  syncVersion?: number;
  recurringDateConvention?: RecurringDateConvention;
}): Promise<LiveSheetSyncPayload> {
  const {
    sheetUrl,
    accessToken,
    entities,
    bankAccounts,
    tabMapping,
    defaultOpeningDate,
    syncVersion = 1,
    recurringDateConvention = 'last_friday_of_month',
  } = params;
  const parsed = parseGoogleSheetUrl(sheetUrl);
  if (!parsed) {
    throw new Error(
      'Đường dẫn Google Sheet không hợp lệ. Vui lòng dán link dạng https://docs.google.com/spreadsheets/d/...',
    );
  }

  const metaRes = await fetchWithRetryBackoff(
    `https://sheets.googleapis.com/v4/spreadsheets/${parsed.spreadsheetId}?fields=properties.title,sheets.properties(sheetId,title,gridProperties(rowCount,columnCount))`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    },
  );

  if (!metaRes.ok) {
    const errText = await metaRes.text().catch(() => '');
    if (metaRes.status === 401 || metaRes.status === 403) {
      throw new SyncHttpError(
        'Phiên Google Sheets chưa được cấp quyền hoặc đã hết hạn. Vui lòng đăng nhập lại bằng Google.',
        metaRes.status,
        'SHEETS_TOKEN_EXPIRED',
        'auth',
      );
    }
    throw new SyncHttpError(
      `Không thể đọc cấu trúc Google Sheet (HTTP ${metaRes.status}): ${errText.slice(0, 240)}`,
      metaRes.status,
      'SHEET_FETCH_FAILED',
      'fetch_sheet',
    );
  }

  const metaJson = (await metaRes.json()) as {
    properties?: { title?: string };
    sheets?: Array<{
      properties?: {
        title?: string;
        sheetId?: number;
        gridProperties?: { rowCount?: number; columnCount?: number };
      };
    }>;
  };

  const tabGridMeta = new Map<string, { rowCount: number; columnCount: number; sheetId?: string }>();
  const availableTabs: string[] = [];
  for (const s of metaJson.sheets ?? []) {
    const title = s.properties?.title || '';
    if (!title) continue;
    availableTabs.push(title);
    const rawSheetId = s.properties?.sheetId;
    const sheetId =
      typeof rawSheetId === 'number' && Number.isInteger(rawSheetId) && rawSheetId >= 0
        ? String(rawSheetId)
        : undefined;
    tabGridMeta.set(title, {
      rowCount: Math.max(1000, s.properties?.gridProperties?.rowCount ?? 1000),
      columnCount: Math.max(SHEET_MIN_COLUMN_COUNT, s.properties?.gridProperties?.columnCount ?? SHEET_MIN_COLUMN_COUNT),
      sheetId,
    });
  }

  const matchTab = (preferred: string | undefined, fallbacks: string[]): string | null => {
    const candidates = [preferred, ...fallbacks].filter((v): v is string => Boolean(v));
    for (const c of candidates) {
      const normC = normalizeHeader(c);
      const exact = availableTabs.find((t) => normalizeHeader(t) === normC);
      if (exact) return exact;
    }
    for (const c of candidates) {
      const normC = normalizeHeader(c);
      const partial = availableTabs.find((t) => normalizeHeader(t).includes(normC));
      if (partial) return partial;
    }
    return null;
  };

  const contractsTab = matchTab(tabMapping?.contracts, ['danh mục hợp đồng', 'hợp đồng']);
  const receiptsTab = matchTab(tabMapping?.receipts, ['tiền thực nhận', 'thực thu']);
  const expensesTab = matchTab(tabMapping?.expenses, ['chi phí', 'khoản chi']);
  const transactionsTab = matchTab(tabMapping?.transactions, ['giao dịch thu chi', 'sổ quỹ', 'giao dịch']);
  const investmentsTab = matchTab(tabMapping?.investments, ['đầu tư tài chính', 'đầu tư']);

  const tabsToRead = Array.from(
    new Set(
      [contractsTab, receiptsTab, expensesTab, transactionsTab, investmentsTab].filter(
        (t): t is string => Boolean(t),
      ),
    ),
  );

  if (tabsToRead.length === 0) {
    throw new Error(
      `Không tìm thấy tab khớp cấu trúc KNA trong bảng tính (${availableTabs.join(', ')}). Hãy kiểm tra lại tên 5 tab trong phần Quản trị.`,
    );
  }

  const warnings: string[] = [];
  const rowsByTab = new Map<string, string[][]>();
  const scannedDimsByTab = new Map<string, { rows: number; cols: number }>();
  const truncatedTabs = new Set<string>();

  for (const tabName of tabsToRead) {
    const grid = tabGridMeta.get(tabName) ?? {
      rowCount: 1000,
      columnCount: SHEET_MIN_COLUMN_COUNT,
    };
    const chunkDefs = buildSheetChunkRanges({
      tabName,
      rowCount: grid.rowCount,
      columnCount: grid.columnCount,
      chunkRows: SHEET_READ_CHUNK_ROWS,
    });

    const loadedChunks: Array<{ startRow1Based: number; values: string[][] }> = [];
    let chunksProcessed = 0;
    let tabTruncated = false;

    for (let idx = 0; idx < chunkDefs.length; idx += 1) {
      if (chunksProcessed >= SHEET_MAX_CHUNKS_GUARD) {
        tabTruncated = true;
        break;
      }
      const chunkDef = chunkDefs[idx];
      const chunkRes = await fetchWithRetryBackoff(
        `https://sheets.googleapis.com/v4/spreadsheets/${parsed.spreadsheetId}/values/${encodeURIComponent(chunkDef.range)}`,
        {
          headers: { Authorization: `Bearer ${accessToken}` },
        },
      );
      if (!chunkRes.ok) {
        if (chunkRes.status === 401 || chunkRes.status === 403) {
          throw new SyncHttpError(
            `Không đủ quyền hoặc phiên đọc Google Sheets đã hết hạn khi tải tab "${tabName}" (HTTP ${chunkRes.status}).`,
            chunkRes.status,
            'SHEETS_TOKEN_EXPIRED',
            'auth',
          );
        }
        throw new SyncHttpError(
          `Không thể tải dữ liệu tab "${tabName}" (vùng ${chunkDef.range}, HTTP ${chunkRes.status}).`,
          chunkRes.status,
          'SHEET_CHUNK_FAILED',
          'fetch_sheet',
        );
      }
      const chunkJson = (await chunkRes.json()) as { values?: string[][] };
      const values = chunkJson.values ?? [];
      chunksProcessed += 1;
      if (values.length === 0) {
        if (idx > 0) break;
      } else {
        loadedChunks.push({ startRow1Based: chunkDef.startRow1Based, values });
      }
    }

    const mergedRows = mergeSheetRowChunks(loadedChunks);
    rowsByTab.set(tabName, mergedRows);
    scannedDimsByTab.set(tabName, {
      rows: mergedRows.length,
      cols: Math.max(
        grid.columnCount,
        mergedRows.reduce((max, r) => Math.max(max, r.length), 0),
      ),
    });
    if (tabTruncated) {
      truncatedTabs.add(tabName);
    }
  }

  const contractRows = contractsTab ? rowsByTab.get(contractsTab) ?? [] : [];
  const receiptRows = receiptsTab ? rowsByTab.get(receiptsTab) ?? [] : [];
  const expenseRows = expensesTab ? rowsByTab.get(expensesTab) ?? [] : [];
  const txRows = transactionsTab ? rowsByTab.get(transactionsTab) ?? [] : [];
  const invRows = investmentsTab ? rowsByTab.get(investmentsTab) ?? [] : [];

  const parsedContracts = parseContractsSheetRows(contractRows, entities, {
    sourceSpreadsheetId: parsed.spreadsheetId,
    sourceTabName: contractsTab || undefined,
    syncVersion,
    recurringDateConvention,
  });
  warnings.push(...parsedContracts.warnings);

  const parsedExpenses = parseExpensesSheetRows(expenseRows, entities, {
    sourceSpreadsheetId: parsed.spreadsheetId,
    sourceTabName: expensesTab || undefined,
    syncVersion,
  });
  warnings.push(...parsedExpenses.warnings);

  const parsedTx = parseTransactionsAndReceiptsRows({
    receiptRows,
    transactionRows: txRows,
    contracts: parsedContracts.contracts,
    expenses: parsedExpenses.expenses,
    entities,
    bankAccounts: bankAccounts && bankAccounts.length > 0 ? bankAccounts : undefined,
    defaultOpeningDate,
    sourceSpreadsheetId: parsed.spreadsheetId,
    receiptsTabName: receiptsTab || undefined,
    transactionsTabName: transactionsTab || undefined,
    syncVersion,
  });
  warnings.push(...parsedTx.warnings);

  const parsedInvestments = parseInvestmentsSheetRows(invRows, entities, {
    sourceSpreadsheetId: parsed.spreadsheetId,
    sourceTabName: investmentsTab || undefined,
    syncVersion,
  });
  warnings.push(...parsedInvestments.warnings);

  const allPendingWrites: PendingRowIdWrite[] = [
    ...parsedContracts.pendingRowIdWrites,
    ...parsedExpenses.pendingRowIdWrites,
    ...parsedTx.pendingRowIdWrites,
    ...parsedInvestments.pendingRowIdWrites,
  ];

  let initializedRowIdCount = 0;
  const writeBackFailedTabs = new Set<string>();

  if (allPendingWrites.length > 0) {
    for (let i = 0; i < allPendingWrites.length; i += SHEET_WRITEBACK_CHUNK_SIZE) {
      const slice = allPendingWrites.slice(i, i + SHEET_WRITEBACK_CHUNK_SIZE);
      const writeRes = await fetchWithRetryBackoff(
        `https://sheets.googleapis.com/v4/spreadsheets/${parsed.spreadsheetId}/values:batchUpdate`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            valueInputOption: 'RAW',
            data: slice.map((w) => ({
              range: w.a1Range,
              values: [[w.value]],
            })),
          }),
        },
      );

      if (writeRes.ok) {
        initializedRowIdCount += slice.filter((w) => !w.isHeader).length;
      } else {
        for (const w of slice) {
          writeBackFailedTabs.add(w.tabName);
        }
        warnings.push(
          `Không thể ghi ngược cột KNA_ROW_ID lên Google Sheet (HTTP ${writeRes.status}). Vui lòng cấp quyền Chỉnh sửa (Editor) cho tài khoản Google để hoàn tất khởi tạo KNA_ROW_ID; các dòng chưa có KNA_ROW_ID tạm chưa được ghi vào sổ để tránh sinh bản ghi trùng.`,
        );
      }
    }
  }

  const finalContracts =
    contractsTab && writeBackFailedTabs.has(contractsTab)
      ? parsedContracts.contracts.filter((c) => !parsedContracts.newlyGeneratedDocIds.has(c.id))
      : parsedContracts.contracts;

  const finalExpenses =
    expensesTab && writeBackFailedTabs.has(expensesTab)
      ? parsedExpenses.expenses.filter((e) => !parsedExpenses.newlyGeneratedDocIds.has(e.id))
      : parsedExpenses.expenses;

  const finalTransactions = parsedTx.transactions.filter((tx) => {
    if (tx.sourceTabName && writeBackFailedTabs.has(tx.sourceTabName)) {
      return !parsedTx.newlyGeneratedDocIds.has(tx.id);
    }
    return true;
  });

  const finalReceiptAllocations = parsedTx.receiptAllocations.filter((alloc) => {
    if (alloc.sourceTabName && writeBackFailedTabs.has(alloc.sourceTabName)) {
      return !parsedTx.newlyGeneratedDocIds.has(alloc.id);
    }
    return true;
  });

  const finalInvestments =
    investmentsTab && writeBackFailedTabs.has(investmentsTab)
      ? parsedInvestments.investments.filter(
          (inv) => !parsedInvestments.newlyGeneratedDocIds.has(inv.id),
        )
      : parsedInvestments.investments;

  const getTabGid = (tabName: string | null): string | undefined =>
    tabName ? tabGridMeta.get(tabName)?.sheetId : undefined;

  const resolvedTabGids: SheetTabGidMap = {
    ...(getTabGid(contractsTab) ? { contracts: getTabGid(contractsTab) } : {}),
    ...(getTabGid(receiptsTab) ? { receipts: getTabGid(receiptsTab) } : {}),
    ...(getTabGid(expensesTab) ? { expenses: getTabGid(expensesTab) } : {}),
    ...(getTabGid(transactionsTab) ? { transactions: getTabGid(transactionsTab) } : {}),
    ...(getTabGid(investmentsTab) ? { investments: getTabGid(investmentsTab) } : {}),
  };

  const makeTabStatus = (
    tabName: string | null,
    headerFound: boolean,
    structureValid: boolean,
  ): TabSnapshotStatus => {
    if (!tabName) {
      return {
        matched: false,
        tabName: '',
        headerFound: false,
        structureValid: false,
        truncated: false,
        writeBackOk: false,
        complete: false,
      };
    }
    const truncated = truncatedTabs.has(tabName);
    const writeBackOk = !writeBackFailedTabs.has(tabName);
    const tabGid = getTabGid(tabName);
    return {
      matched: true,
      tabName,
      ...(tabGid ? { tabGid } : {}),
      headerFound,
      structureValid,
      truncated,
      writeBackOk,
      complete: headerFound && structureValid && !truncated && writeBackOk,
    };
  };

  const buildTabReport = (input: {
    tabKey: RequiredSheetTabKey;
    expectedLabel: string;
    matchedTabName: string | null;
    headerFound: boolean;
    structureValid: boolean;
    missingColumns: string[];
    sourceRows: number;
    validRows: number;
    errorRows: number;
    tabWarnings: string[];
  }): TabDataQualityReport => {
    const exists = Boolean(input.matchedTabName);
    const tabName = input.matchedTabName || '';
    const tabGid = getTabGid(input.matchedTabName);
    const truncated = exists ? truncatedTabs.has(tabName) : false;
    const writeBackOk = exists ? !writeBackFailedTabs.has(tabName) : false;
    const complete = exists && input.headerFound && input.structureValid && !truncated && writeBackOk;
    const dims = exists ? scannedDimsByTab.get(tabName) : undefined;
    const issues = input.tabWarnings.slice(0, 15).map((m) => m.slice(0, 220));
    if (!exists) {
      issues.unshift(`Không tìm thấy tab "${input.expectedLabel}" trong bảng tính.`);
    } else if (!input.headerFound || !input.structureValid) {
      issues.unshift(
        `Thiếu tiêu đề/cột bắt buộc: ${input.missingColumns.join(', ') || 'không nhận diện được dòng tiêu đề'}.`,
      );
    }
    return {
      tabKey: input.tabKey,
      expectedLabel: input.expectedLabel,
      matchedTabName: tabName,
      ...(tabGid ? { tabGid } : {}),
      exists,
      headerFound: input.headerFound,
      structureValid: input.structureValid,
      missingColumns: input.missingColumns,
      scannedRows: dims?.rows ?? 0,
      scannedColumns: dims?.cols ?? 0,
      sourceRows: input.sourceRows,
      validRows: input.validRows,
      errorRows: input.errorRows,
      truncated,
      writeBackOk,
      complete,
      issues: issues.slice(0, 15),
    };
  };

  const tabReports: TabDataQualityReport[] = [
    buildTabReport({
      tabKey: 'contracts',
      expectedLabel: tabMapping?.contracts || 'Danh mục hợp đồng',
      matchedTabName: contractsTab,
      headerFound: parsedContracts.headerFound,
      structureValid: parsedContracts.structureValid,
      missingColumns: parsedContracts.missingColumns,
      sourceRows: parsedContracts.sourceRows,
      validRows: finalContracts.length,
      errorRows:
        parsedContracts.errorRows + Math.max(0, parsedContracts.contracts.length - finalContracts.length),
      tabWarnings: parsedContracts.warnings,
    }),
    buildTabReport({
      tabKey: 'receipts',
      expectedLabel: tabMapping?.receipts || 'Tiền thực nhận',
      matchedTabName: receiptsTab,
      headerFound: parsedTx.receiptsHeaderFound,
      structureValid: parsedTx.receiptsStructureValid,
      missingColumns: parsedTx.receiptsMissingColumns,
      sourceRows: parsedTx.receiptsSourceRows,
      validRows: finalReceiptAllocations.length,
      errorRows:
        parsedTx.receiptsErrorRows +
        Math.max(0, parsedTx.receiptAllocations.length - finalReceiptAllocations.length),
      tabWarnings: parsedTx.warnings.filter((w) =>
        w.includes(receiptsTab || 'Tiền thực nhận'),
      ),
    }),
    buildTabReport({
      tabKey: 'expenses',
      expectedLabel: tabMapping?.expenses || 'Chi phí',
      matchedTabName: expensesTab,
      headerFound: parsedExpenses.headerFound,
      structureValid: parsedExpenses.structureValid,
      missingColumns: parsedExpenses.missingColumns,
      sourceRows: parsedExpenses.sourceRows,
      validRows: finalExpenses.length,
      errorRows:
        parsedExpenses.errorRows + Math.max(0, parsedExpenses.expenses.length - finalExpenses.length),
      tabWarnings: parsedExpenses.warnings,
    }),
    buildTabReport({
      tabKey: 'transactions',
      expectedLabel: tabMapping?.transactions || 'Giao dịch thu chi',
      matchedTabName: transactionsTab,
      headerFound: parsedTx.transactionsHeaderFound,
      structureValid: parsedTx.transactionsStructureValid,
      missingColumns: parsedTx.transactionsMissingColumns,
      sourceRows: parsedTx.transactionsSourceRows,
      validRows: finalTransactions.length,
      errorRows:
        parsedTx.transactionsErrorRows +
        Math.max(0, parsedTx.transactions.length - finalTransactions.length),
      tabWarnings: parsedTx.warnings.filter((w) =>
        w.includes(transactionsTab || 'Giao dịch thu chi'),
      ),
    }),
    buildTabReport({
      tabKey: 'investments',
      expectedLabel: tabMapping?.investments || 'Đầu tư tài chính',
      matchedTabName: investmentsTab,
      headerFound: parsedInvestments.headerFound,
      structureValid: parsedInvestments.structureValid,
      missingColumns: parsedInvestments.missingColumns,
      sourceRows: parsedInvestments.sourceRows,
      validRows: finalInvestments.length,
      errorRows:
        parsedInvestments.errorRows +
        Math.max(0, parsedInvestments.investments.length - finalInvestments.length),
      tabWarnings: parsedInvestments.warnings,
    }),
  ];

  const completeness = evaluateRequiredTabsCompleteness(tabReports);
  warnings.unshift(...completeness.structuralWarnings);

  const validationIssues: SheetRowValidationIssue[] = [
    ...parsedContracts.validationIssues,
    ...parsedExpenses.validationIssues,
    ...parsedTx.validationIssues,
    ...parsedInvestments.validationIssues,
  ];

  return {
    spreadsheetTitle: metaJson.properties?.title || 'Google Sheet KNA',
    spreadsheetId: parsed.spreadsheetId,
    syncVersion,
    matchedTabs: tabsToRead,
    resolvedTabGids,
    tabSnapshots: {
      contracts: makeTabStatus(
        contractsTab,
        parsedContracts.headerFound,
        parsedContracts.structureValid,
      ),
      receipts: makeTabStatus(
        receiptsTab,
        parsedTx.receiptsHeaderFound,
        parsedTx.receiptsStructureValid,
      ),
      expenses: makeTabStatus(
        expensesTab,
        parsedExpenses.headerFound,
        parsedExpenses.structureValid,
      ),
      transactions: makeTabStatus(
        transactionsTab,
        parsedTx.transactionsHeaderFound,
        parsedTx.transactionsStructureValid,
      ),
      investments: makeTabStatus(
        investmentsTab,
        parsedInvestments.headerFound,
        parsedInvestments.structureValid,
      ),
    },
    tabReports,
    allRequiredTabsValid: completeness.allRequiredTabsValid,
    missingTabKeys: completeness.missingTabKeys,
    invalidStructureTabKeys: completeness.invalidStructureTabKeys,
    contracts: finalContracts,
    expenses: finalExpenses,
    transactions: finalTransactions,
    receiptAllocations: finalReceiptAllocations,
    investments: finalInvestments,
    discoveredBankAccounts: parsedTx.discoveredBankAccounts,
    quarantinedDocIds: {
      contracts: parsedContracts.quarantinedDocIds,
      expenses: parsedExpenses.quarantinedDocIds,
      transactions: parsedTx.quarantinedTransactionDocIds,
      receiptAllocations: parsedTx.quarantinedAllocationDocIds,
      investments: parsedInvestments.quarantinedDocIds,
    },
    initializedRowIdCount,
    warnings,
    validationIssues,
    totalRowsScanned: completeness.totalSourceRows,
    totalSourceRows: completeness.totalSourceRows,
    totalValidRows: completeness.totalValidRows,
    totalErrorRows: completeness.totalErrorRows,
  };
}

