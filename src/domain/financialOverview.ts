import type {
  BankAccountRecord,
  BankStatementCheckpoint,
  CashSourceDimension,
  ContractRecord,
  ExpenseRecord,
  FinancialOverviewDataStatus,
  ForecastScenarioPreset,
  InvestmentRecord,
  LegalEntity,
  MonthlyFinancialStatementRecord,
  ReceiptAllocationRecord,
  TransactionRecord,
  UserProfile,
} from './types.ts';
import type { CfoMasterAnalyticsResult } from './cfoExtensions.ts';

// ---------------------------------------------------------------------------
// 1. Constants, Normalization & Low-level Strict Parsers (9-Tab Contract)
// ---------------------------------------------------------------------------

export type NineTabSourceKey = 'contracts_file' | 'accounting_file' | 'shared_fund_file';

export type NineTabKey =
  | 'danh_muc_hop_dong'
  | 'tien_thuc_nhan'
  | 'giao_dich_ngan_hang'
  | 'so_du_tien_cong_ty'
  | 'chi_phi_co_dinh'
  | 'chi_dot_xuat'
  | 'bctc_thang'
  | 'nhat_ky_quy'
  | 'chot_quy_thang';

export type ExecutiveTimeRange = '3m' | '6m' | '12m' | 'ytd' | 'custom';

export const FORMULA_ERROR_TOKENS = new Set([
  '#N/A',
  '#REF!',
  '#DIV/0!',
  '#VALUE!',
  '#NAME?',
  '#NUM!',
  '#ERROR!',
  '#NULL!',
]);

export function normalizeHeaderText(raw: unknown): string {
  return String(raw ?? '')
    .normalize('NFC')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

export function stripVietnameseDiacritics(raw: unknown): string {
  return normalizeHeaderText(raw)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd');
}

export function isFormulaErrorValue(raw: unknown): boolean {
  if (typeof raw !== 'string') return false;
  const upper = raw.trim().toUpperCase();
  return FORMULA_ERROR_TOKENS.has(upper) || /^#[A-Z0-9_/]+!?$/.test(upper);
}

export interface ParsedSheetNumber {
  kind: 'empty' | 'formula_error' | 'zero' | 'valid' | 'invalid';
  value: number | null;
  raw: string;
}

/**
 * Đọc số liệu chuẩn từ Google Sheets (`UNFORMATTED_VALUE`) hoặc chuỗi định dạng.
 * Phân biệt rõ: ô trống, lỗi công thức (#N/A, #REF!, #DIV/0!...), số 0 thật, số hợp lệ và dữ liệu sai.
 * TUYỆT ĐỐI không tự biến ô trống hoặc lỗi công thức thành 0.
 */
export function parseSheetNumericCell(raw: unknown): ParsedSheetNumber {
  if (raw === null || raw === undefined) {
    return { kind: 'empty', value: null, raw: '' };
  }
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) {
      return { kind: 'invalid', value: null, raw: String(raw) };
    }
    if (raw === 0) return { kind: 'zero', value: 0, raw: '0' };
    return { kind: 'valid', value: raw, raw: String(raw) };
  }

  const trimmed = String(raw).trim();
  if (!trimmed || trimmed === '-' || trimmed === '—') {
    return { kind: 'empty', value: null, raw: trimmed };
  }
  if (isFormulaErrorValue(trimmed)) {
    return { kind: 'formula_error', value: null, raw: trimmed };
  }

  // Hỗ trợ số âm trong ngoặc đơn kiểu kế toán: (12,500,000)
  const isParenNeg = /^\(.*\)$/.test(trimmed);
  let cleaned = isParenNeg ? trimmed.slice(1, -1).trim() : trimmed;
  cleaned = cleaned.replace(/\s+/g, '').replace(/(?:vnd|vnđ|đ|₫)$/i, '');

  // Xử lý dấu phẩy/chấm phân tách nghìn vs thập phân
  const dotCount = (cleaned.match(/\./g) || []).length;
  const commaCount = (cleaned.match(/,/g) || []).length;
  if (dotCount > 0 && commaCount > 0) {
    if (cleaned.lastIndexOf(',') > cleaned.lastIndexOf('.')) {
      cleaned = cleaned.replace(/\./g, '').replace(',', '.');
    } else {
      cleaned = cleaned.replace(/,/g, '');
    }
  } else if (dotCount > 1) {
    cleaned = cleaned.replace(/\./g, '');
  } else if (commaCount > 1) {
    cleaned = cleaned.replace(/,/g, '');
  } else if (dotCount === 1) {
    const [, frac] = cleaned.split('.');
    if (frac && frac.length === 3) {
      cleaned = cleaned.replace(/\./g, '');
    }
  } else if (commaCount === 1) {
    const [, frac] = cleaned.split(',');
    if (frac && frac.length === 3) {
      cleaned = cleaned.replace(/,/g, '');
    } else {
      cleaned = cleaned.replace(',', '.');
    }
  }

  if (!/^[+-]?\d+(?:\.\d+)?$/.test(cleaned)) {
    return { kind: 'invalid', value: null, raw: trimmed };
  }

  const parsed = Number(cleaned) * (isParenNeg ? -1 : 1);
  if (!Number.isFinite(parsed)) {
    return { kind: 'invalid', value: null, raw: trimmed };
  }
  if (parsed === 0) return { kind: 'zero', value: 0, raw: trimmed };
  return { kind: 'valid', value: parsed, raw: trimmed };
}

export interface ParsedSheetDate {
  kind: 'empty' | 'formula_error' | 'valid' | 'invalid';
  value: string | null; // YYYY-MM-DD
  raw: string;
}

export function isValidIsoCalendarDate(iso: string): boolean {
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (y < 1990 || y > 2100 || mo < 1 || mo > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

/**
 * Chuyển đổi ngày từ Google Sheets (`SERIAL_NUMBER`), `dd/mm/yyyy`, hoặc `YYYY-MM-DD`
 * sang chuẩn `YYYY-MM-DD` theo lịch nghiệp vụ Việt Nam.
 * Loại bỏ ngày lịch không tồn tại (VD: 31/02/2026) và lỗi công thức.
 */
export function parseSheetSerialDate(raw: unknown): ParsedSheetDate {
  if (raw === null || raw === undefined) {
    return { kind: 'empty', value: null, raw: '' };
  }
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw < 20000 || raw > 90000) {
      return { kind: 'invalid', value: null, raw: String(raw) };
    }
    const wholeDays = Math.floor(raw + 1e-9);
    // Epoch chuẩn Google Sheets / Excel 1900: 1899-12-30 UTC
    const utcMs = Date.UTC(1899, 11, 30) + wholeDays * 86_400_000;
    const d = new Date(utcMs);
    const iso = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(
      d.getUTCDate(),
    ).padStart(2, '0')}`;
    if (!isValidIsoCalendarDate(iso)) {
      return { kind: 'invalid', value: null, raw: String(raw) };
    }
    return { kind: 'valid', value: iso, raw: String(raw) };
  }

  const trimmed = String(raw).trim();
  if (!trimmed || trimmed === '-' || trimmed === '—') {
    return { kind: 'empty', value: null, raw: trimmed };
  }
  if (isFormulaErrorValue(trimmed)) {
    return { kind: 'formula_error', value: null, raw: trimmed };
  }

  // Serial dạng chuỗi số thuần (VD: "46023")
  if (/^\d{5}(?:\.\d+)?$/.test(trimmed)) {
    return parseSheetSerialDate(Number(trimmed));
  }

  // ISO YYYY-MM-DD hoặc YYYY/MM/DD (có thể kèm timestamp)
  const isoMatch = trimmed.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T\s].*)?$/);
  if (isoMatch) {
    const iso = `${isoMatch[1]}-${isoMatch[2].padStart(2, '0')}-${isoMatch[3].padStart(2, '0')}`;
    return isValidIsoCalendarDate(iso)
      ? { kind: 'valid', value: iso, raw: trimmed }
      : { kind: 'invalid', value: null, raw: trimmed };
  }

  // Việt Nam dd/mm/yyyy hoặc dd-mm-yyyy
  const vnMatch = trimmed.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (vnMatch) {
    const iso = `${vnMatch[3]}-${vnMatch[2].padStart(2, '0')}-${vnMatch[1].padStart(2, '0')}`;
    return isValidIsoCalendarDate(iso)
      ? { kind: 'valid', value: iso, raw: trimmed }
      : { kind: 'invalid', value: null, raw: trimmed };
  }

  return { kind: 'invalid', value: null, raw: trimmed };
}

export function parseSheetMonthKey(raw: unknown): string | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number') {
    const d = parseSheetSerialDate(raw);
    return d.kind === 'valid' && d.value ? d.value.slice(0, 7) : null;
  }
  const s = String(raw).trim();
  if (!s || isFormulaErrorValue(s)) return null;
  const iso = s.match(/^(\d{4})[-/](\d{1,2})(?:[-/]\d{1,2})?$/);
  if (iso) {
    const mo = Number(iso[2]);
    if (mo >= 1 && mo <= 12) return `${iso[1]}-${String(mo).padStart(2, '0')}`;
  }
  const vn = s.match(/^(?:t|thang\s*)?(\d{1,2})[-/](\d{4})$/i);
  if (vn) {
    const mo = Number(vn[1]);
    if (mo >= 1 && mo <= 12) return `${vn[2]}-${String(mo).padStart(2, '0')}`;
  }
  const fullDate = parseSheetSerialDate(s);
  if (fullDate.kind === 'valid' && fullDate.value) {
    return fullDate.value.slice(0, 7);
  }
  return null;
}

export interface SheetSchemaColumnSpec {
  key: string;
  label: string;
  aliases: string[];
  required?: boolean;
  exclude?: string[];
}

export interface SheetSchemaDiagnostic {
  file: string;
  tab: string;
  columnName: string;
  issueType: 'missing_tab' | 'missing_header' | 'missing_column' | 'duplicate_header';
  message: string;
}

export interface ResolvedSheetSchema {
  indices: Record<string, number>;
  structureValid: boolean;
  diagnostics: SheetSchemaDiagnostic[];
}

/**
 * Khớp cột theo tiêu đề đã chuẩn hóa Unicode/khoảng trắng/alias.
 * Nếu thiếu cột bắt buộc hoặc tiêu đề bị trùng lặp -> trả về chẩn đoán chính xác tên file, tab, tên cột.
 * TUYỆT ĐỐI không đọc lộn sang cột bên cạnh.
 */
export function resolveSheetColumns(
  headers: unknown[],
  specs: SheetSchemaColumnSpec[],
  context: { file: string; tab: string },
): ResolvedSheetSchema {
  const normHeaders = headers.map((h) => normalizeHeaderText(h));
  const asciiHeaders = headers.map((h) => stripVietnameseDiacritics(h));
  const indices: Record<string, number> = {};
  const diagnostics: SheetSchemaDiagnostic[] = [];

  for (const spec of specs) {
    const excluded = (spec.exclude ?? []).map((x) => stripVietnameseDiacritics(x));
    const isExcluded = (idx: number) =>
      excluded.some((ex) => ex && asciiHeaders[idx].includes(ex));

    let matchedIndices: number[] = [];
    // 1. Khớp chính xác trước
    for (const alias of spec.aliases) {
      const nAlias = normalizeHeaderText(alias);
      const aAlias = stripVietnameseDiacritics(alias);
      const hits: number[] = [];
      for (let i = 0; i < headers.length; i += 1) {
        if (!normHeaders[i] || isExcluded(i)) continue;
        if (normHeaders[i] === nAlias || asciiHeaders[i] === aAlias) {
          hits.push(i);
        }
      }
      if (hits.length > 0) {
        matchedIndices = hits;
        break;
      }
    }

    // 2. Nếu chưa khớp chính xác, thử khớp chứa rõ ràng (chỉ khi độ dài alias >= 6)
    if (matchedIndices.length === 0) {
      for (const alias of spec.aliases) {
        const aAlias = stripVietnameseDiacritics(alias);
        if (aAlias.length < 6) continue;
        const hits: number[] = [];
        for (let i = 0; i < headers.length; i += 1) {
          if (!asciiHeaders[i] || isExcluded(i)) continue;
          if (asciiHeaders[i].includes(aAlias)) hits.push(i);
        }
        if (hits.length > 0) {
          matchedIndices = hits;
          break;
        }
      }
    }

    if (matchedIndices.length > 1) {
      indices[spec.key] = -1;
      diagnostics.push({
        file: context.file,
        tab: context.tab,
        columnName: spec.label,
        issueType: 'duplicate_header',
        message: `[${context.file} · ${context.tab}] Trùng tiêu đề cột "${spec.label}" tại các vị trí cột ${matchedIndices
          .map((i) => i + 1)
          .join(', ')}. Dừng đọc cột này để tránh lệch dữ liệu.`,
      });
    } else if (matchedIndices.length === 1) {
      indices[spec.key] = matchedIndices[0];
    } else {
      indices[spec.key] = -1;
      if (spec.required) {
        diagnostics.push({
          file: context.file,
          tab: context.tab,
          columnName: spec.label,
          issueType: 'missing_column',
          message: `[${context.file} · ${context.tab}] Thiếu cột bắt buộc "${spec.label}".`,
        });
      }
    }
  }

  return {
    indices,
    structureValid: diagnostics.length === 0,
    diagnostics,
  };
}

export function isTemplateOrBlankRow(cells: unknown[] | undefined, keyColIndices: number[]): boolean {
  if (!cells || cells.length === 0) return true;
  const nonEmptyTexts = cells
    .map((c) => String(c ?? '').trim())
    .filter((s) => s.length > 0);
  if (nonEmptyTexts.length === 0) return true;

  const firstAscii = stripVietnameseDiacritics(nonEmptyTexts[0]);
  if (
    firstAscii === 'tong' ||
    firstAscii === 'tong cong' ||
    firstAscii === 'total' ||
    firstAscii.startsWith('tong cong') ||
    firstAscii.startsWith('cong:')
  ) {
    return true;
  }

  // Nếu mọi cột khóa chính đều trống -> coi như dòng template chỉ có dropdown mặc định hoặc công thức rỗng
  const validKeyCols = keyColIndices.filter((idx) => idx >= 0);
  if (validKeyCols.length > 0) {
    const hasAnyKey = validKeyCols.some((idx) => {
      const val = cells[idx];
      if (val === null || val === undefined) return false;
      const s = String(val).trim();
      return s.length > 0 && s !== '-' && s !== '—';
    });
    if (!hasAnyKey) return true;
  }
  return false;
}

export function resolveEntityIdStrict(
  raw: unknown,
  entities: LegalEntity[],
): { entityId: string | null; raw: string } {
  const s = String(raw ?? '').trim();
  const a = stripVietnameseDiacritics(s);
  if (!a) return { entityId: null, raw: s };
  for (const e of entities) {
    if (
      stripVietnameseDiacritics(e.id) === a ||
      stripVietnameseDiacritics(e.code) === a ||
      stripVietnameseDiacritics(e.shortName) === a ||
      stripVietnameseDiacritics(e.name) === a
    ) {
      return { entityId: e.id, raw: s };
    }
  }
  for (const e of entities) {
    const shortA = stripVietnameseDiacritics(e.shortName);
    const codeA = stripVietnameseDiacritics(e.code);
    const nameA = stripVietnameseDiacritics(e.name);
    if (
      (shortA && a.includes(shortA)) ||
      (codeA && a.includes(codeA)) ||
      (nameA && a.includes(nameA))
    ) {
      return { entityId: e.id, raw: s };
    }
  }

  // Khớp linh hoạt theo tên gọi phổ biến trên sổ Google Sheets cho 2 pháp nhân chính thức KNA
  // (chỉ khớp khi pháp nhân tương ứng thực sự có mặt trong danh mục `entities`).
  const compact = a.replace(/[^a-z0-9]+/g, ' ').trim();
  const isKnaLawRaw =
    ((compact.includes('luat') || compact.includes('law')) && compact.includes('kna')) ||
    compact === 'cong ty luat' ||
    compact === 'cty luat' ||
    compact === 'luat kna' ||
    compact === 'knalaw';
  if (isKnaLawRaw) {
    const lawEntity = entities.find((e) => {
      const hay = stripVietnameseDiacritics(`${e.id} ${e.code} ${e.shortName} ${e.name}`);
      return hay.includes('luat') || hay.includes('law');
    });
    if (lawEntity) return { entityId: lawEntity.id, raw: s };
  }

  const isKnaConsultingRaw =
    ((compact.includes('tu van') || compact.includes('consulting')) && compact.includes('kna')) ||
    compact === 'cong ty tu van' ||
    compact === 'cty tu van' ||
    compact === 'tu van kna' ||
    compact === 'kna tv' ||
    compact === 'knaconsulting';
  if (isKnaConsultingRaw) {
    const consultingEntity = entities.find((e) => {
      const hay = stripVietnameseDiacritics(`${e.id} ${e.code} ${e.shortName} ${e.name}`);
      return hay.includes('tu van') || hay.includes('consulting') || hay.includes('kna-tv');
    });
    if (consultingEntity) return { entityId: consultingEntity.id, raw: s };
  }

  return { entityId: null, raw: s };
}

// ---------------------------------------------------------------------------
// 2. 9-Tab Structured Data Models (Read-Only Bundle)
// ---------------------------------------------------------------------------

export interface NineTabContractRow {
  rowNumber: number;
  contractCode: string;
  customerCode: string;
  customerName: string;
  entityId: string;
  contractType: 'recurring' | 'project';
  owner: string;
  collectionOwner: string;
  department: string;
  serviceGroup: string;
  serviceDetail: string;
  renewalStatus: string;
  effectiveDate: string;
  endDate: string;
  totalValue: number | null;
  periodicAmount: number | null;
  billingCycle: string;
  commitmentPeriods: number | null;
  confirmedArRemaining: number | null;
  overdueAr: number | null;
  contractStatus: string;
  cfoControlStatus: string;
  contractLockKey: string;
}

export interface NineTabReceiptRow {
  rowNumber: number;
  receiptDate: string;
  entityId: string;
  contractCode: string;
  installmentCode: string;
  accountCode: string;
  statementCode: string;
  amount: number | null;
  statementKey: string;
  txCheck: string;
  installmentKey: string;
  allocationCheck: string;
}

export type CfoCashflowNature =
  | 'operating'
  | 'investing'
  | 'financing'
  | 'internal_transfer'
  | 'pending';

export interface NineTabBankTxRow {
  rowNumber: number;
  date: string;
  accountCode: string;
  statementCode: string;
  direction: 'inflow' | 'outflow' | 'unknown';
  flowGroup: string;
  amount: number | null;
  entityId: string;
  statementKey: string;
  statementCheck: string;
  classificationCheck: string;
  cfoNatureApplied: CfoCashflowNature;
  counterpartyCheck: string;
  cfoControl: string;
  verifiedSignedAmount: number | null;
  isEligible: boolean;
  quarantineReason?: string;
}

export interface NineTabCashBalanceRow {
  rowNumber: number;
  monthKey: string;
  accountCode: string;
  entityId: string;
  currency: string;
  openingBalance: number | null;
  closingBalance: number | null;
  restrictedCash: number | null;
  verifiedAvailableCash: number | null;
  reconciliationResult: string;
  confirmedBy: string;
  confirmedDate: string;
  accountStatus: string;
  isReconciled: boolean;
}

export type ExpenseCostNatureNormalized =
  | 'fixed'
  | 'variable'
  | 'mixed'
  | 'not_applicable'
  | 'unclassified';

export interface NineTabExpenseRow {
  rowNumber: number;
  sourceTab: 'chi_phi_co_dinh' | 'chi_dot_xuat';
  monthKey: string;
  entityId: string;
  expenseCode: string;
  expenseGroup: string;
  requestingDepartment: string;
  costBearingUnit: string;
  plannedDate: string;
  plannedAmount: number | null;
  incurredAmount: number | null;
  approvedAmount: number | null;
  actualPaidAmount: number | null;
  approvalStatus: string;
  approvalControl: string;
  costNature: ExpenseCostNatureNormalized;
}

export interface NineTabFundJournalRow {
  rowNumber: number;
  date: string;
  fundTxCode: string;
  txType: string;
  expenseGroup: string;
  amount: number | null;
  fixedId: string;
  paymentSource: string;
  counterStatementKey: string;
  beneficiaryUnit: string;
  originalTxId: string;
  voucherConfirmed: boolean;
  txControl: string;
  fundCashDelta: number | null;
  personalAdvanceDelta: number | null;
  netExpense: number | null;
  entityId: string;
  isEligible: boolean;
}

export interface NineTabFundClosingRow {
  rowNumber: number;
  monthKey: string;
  entityId: string;
  openingBookCash: number | null;
  openingPersonalAdvance: number | null;
  closingBookCash: number | null;
  closingPersonalAdvance: number | null;
  actualCashVariance: number | null;
  advanceVariance: number | null;
  confirmed: boolean;
  controlStatus: string;
}

export interface NineTabSourceStatus {
  sourceKey: NineTabSourceKey;
  label: string;
  configured: boolean;
  ok: boolean;
  tabsLoaded: number;
  tabsExpected: number;
  error?: string;
}

export interface NineTabReadOnlyBundle {
  fetchedAt: string;
  sources: NineTabSourceStatus[];
  schemaDiagnostics: SheetSchemaDiagnostic[];
  contracts: NineTabContractRow[];
  receipts: NineTabReceiptRow[];
  bankTransactions: NineTabBankTxRow[];
  cashBalances: NineTabCashBalanceRow[];
  fixedExpenses: NineTabExpenseRow[];
  adHocExpenses: NineTabExpenseRow[];
  monthlyBctc: MonthlyFinancialStatementRecord[];
  fundJournal: NineTabFundJournalRow[];
  fundClosings: NineTabFundClosingRow[];
  rowIssues: DataQualityIssue[];
}

export function createEmptyNineTabBundle(): NineTabReadOnlyBundle {
  return {
    fetchedAt: '',
    sources: [],
    schemaDiagnostics: [],
    contracts: [],
    receipts: [],
    bankTransactions: [],
    cashBalances: [],
    fixedExpenses: [],
    adHocExpenses: [],
    monthlyBctc: [],
    fundJournal: [],
    fundClosings: [],
    rowIssues: [],
  };
}

// ---------------------------------------------------------------------------
// 3. Individual 9-Tab Pure Parsers (Row 7 Header, except BCTC Row 1 Header)
// ---------------------------------------------------------------------------

function locateHeaderRow(
  rows: unknown[][],
  preferredIndex: number,
  mustContainAscii: string[],
): number {
  if (rows.length === 0) return -1;
  // Ưu tiên đúng hàng chuẩn (Row 7 -> index 6; BCTC Row 1 -> index 0)
  if (preferredIndex >= 0 && preferredIndex < rows.length) {
    const rowAscii = (rows[preferredIndex] || []).map((c) => stripVietnameseDiacritics(c));
    const matches = mustContainAscii.filter((kw) => rowAscii.some((cell) => cell.includes(kw)));
    if (matches.length >= Math.min(2, mustContainAscii.length)) {
      return preferredIndex;
    }
  }
  // Fallback quét tối đa 12 dòng đầu
  const limit = Math.min(rows.length, 12);
  for (let i = 0; i < limit; i += 1) {
    const rowAscii = (rows[i] || []).map((c) => stripVietnameseDiacritics(c));
    const matches = mustContainAscii.filter((kw) => rowAscii.some((cell) => cell.includes(kw)));
    if (matches.length >= Math.min(2, mustContainAscii.length)) {
      return i;
    }
  }
  return -1;
}

function normalizeCostNature(raw: unknown): ExpenseCostNatureNormalized {
  const a = stripVietnameseDiacritics(raw);
  if (!a || a.includes('chua phan loai')) return 'unclassified';
  if (a.includes('khong ap dung')) return 'not_applicable';
  if (a.includes('hon hop') || a.includes('mixed')) return 'mixed';
  if (a.includes('co dinh') || a === 'fixed') return 'fixed';
  if (a.includes('bien doi') || a === 'variable') return 'variable';
  return 'unclassified';
}

function normalizeCfoNature(raw: unknown): CfoCashflowNature {
  const a = stripVietnameseDiacritics(raw);
  if (a.includes('hoat dong') || a === 'operating') return 'operating';
  if (a.includes('dau tu') || a === 'investing') return 'investing';
  if (a.includes('tai tro') || a === 'financing') return 'financing';
  if (a.includes('luan chuyen noi bo') || a.includes('noi bo')) return 'internal_transfer';
  return 'pending';
}

function isEligibleControlLabel(raw: unknown): boolean {
  const a = stripVietnameseDiacritics(raw);
  return a === 'du dieu kien' || a === 'hop le' || a === 'khop' || a === 'da xac nhan';
}

export function parseNineTabContractsMatrix(
  rows: unknown[][],
  entities: LegalEntity[],
  fileLabel = 'KNA_hop_dong',
  tabLabel = 'Danh mục hợp đồng',
): {
  records: NineTabContractRow[];
  diagnostics: SheetSchemaDiagnostic[];
  issues: DataQualityIssue[];
} {
  const records: NineTabContractRow[] = [];
  const diagnostics: SheetSchemaDiagnostic[] = [];
  const issues: DataQualityIssue[] = [];

  const headerIdx = locateHeaderRow(rows, 6, ['ma hop dong', 'khach hang']);
  if (headerIdx === -1) {
    diagnostics.push({
      file: fileLabel,
      tab: tabLabel,
      columnName: 'Mã hợp đồng',
      issueType: 'missing_header',
      message: `[${fileLabel} · ${tabLabel}] Không tìm thấy dòng tiêu đề hợp lệ (kỳ vọng hàng 7).`,
    });
    return { records, diagnostics, issues };
  }

  const schema = resolveSheetColumns(
    rows[headerIdx] || [],
    [
      { key: 'contractCode', label: 'Mã hợp đồng', aliases: ['mã hợp đồng', 'ma hop dong'], required: true },
      { key: 'customerName', label: 'Khách hàng', aliases: ['khách hàng', 'khach hang'], required: true },
      { key: 'entity', label: 'Pháp nhân ký', aliases: ['pháp nhân ký', 'pháp nhân'], required: true },
      { key: 'contractType', label: 'Loại hợp đồng', aliases: ['loại hợp đồng', 'loại'], required: true },
      { key: 'owner', label: 'Người phụ trách', aliases: ['người phụ trách'], exclude: ['phụ trách thu'] },
      { key: 'effectiveDate', label: 'Ngày hiệu lực', aliases: ['ngày hiệu lực'] },
      { key: 'endDate', label: 'Ngày kết thúc', aliases: ['ngày kết thúc'] },
      { key: 'totalValue', label: 'Tổng phải thu dự án', aliases: ['tổng phải thu dự án', 'tổng cam kết ban đầu', 'tổng phải thu'] },
      { key: 'periodicAmount', label: 'Tiền mỗi kỳ', aliases: ['tiền mỗi kỳ'] },
      { key: 'billingCycle', label: 'Chu kỳ thu', aliases: ['chu kỳ thu', 'chu kỳ'] },
      { key: 'commitmentPeriods', label: 'Số kỳ cam kết', aliases: ['số kỳ cam kết', 'số kỳ'] },
      { key: 'contractLockKey', label: 'Khóa hợp đồng', aliases: ['khóa hợp đồng'] },
      { key: 'contractStatus', label: 'Trạng thái hợp đồng', aliases: ['trạng thái hợp đồng'] },
      { key: 'customerCode', label: 'Mã khách hàng', aliases: ['mã khách hàng', 'mã kh'] },
      { key: 'serviceGroup', label: 'Nhóm dịch vụ', aliases: ['nhóm dịch vụ'] },
      { key: 'collectionOwner', label: 'Người phụ trách thu', aliases: ['người phụ trách thu'] },
      { key: 'confirmedArRemaining', label: 'Công nợ xác nhận còn thu', aliases: ['công nợ xác nhận còn thu'] },
      { key: 'overdueAr', label: 'Công nợ quá hạn', aliases: ['công nợ quá hạn'] },
      { key: 'cfoControlStatus', label: 'Kiểm soát CFO', aliases: ['kiểm soát cfo'] },
      { key: 'serviceDetail', label: 'Dịch vụ chi tiết', aliases: ['dịch vụ chi tiết'] },
      { key: 'renewalStatus', label: 'Trạng thái gia hạn', aliases: ['trạng thái gia hạn'] },
      { key: 'department', label: 'Phòng ban', aliases: ['phòng ban', 'bộ phận'] },
    ],
    { file: fileLabel, tab: tabLabel },
  );
  diagnostics.push(...schema.diagnostics);
  if (!schema.structureValid) return { records, diagnostics, issues };

  const idx = schema.indices;
  for (let i = headerIdx + 1; i < rows.length; i += 1) {
    const cells = rows[i] || [];
    if (isTemplateOrBlankRow(cells, [idx.contractCode, idx.customerName])) continue;
    const rowNumber = i + 1;
    const contractCode = String(cells[idx.contractCode] ?? '').trim();
    const customerName = String(cells[idx.customerName] ?? '').trim();
    const entityRes = resolveEntityIdStrict(cells[idx.entity], entities);
    if (!contractCode || !entityRes.entityId) {
      issues.push({
        id: `contract-incomplete-${rowNumber}`,
        category: 'incomplete_contract',
        severity: 'high',
        source: `${fileLabel} · ${tabLabel}`,
        rowNumber,
        recordCode: contractCode || `Dòng ${rowNumber}`,
        message: !contractCode
          ? 'Thiếu Mã hợp đồng bắt buộc.'
          : `Pháp nhân ký "${entityRes.raw}" không khớp danh mục pháp nhân KNA.`,
      });
      continue;
    }

    const typeAscii = stripVietnameseDiacritics(cells[idx.contractType]);
    const contractType: 'recurring' | 'project' =
      typeAscii.includes('dinh ky') || typeAscii.includes('thuong xuyen') || typeAscii.includes('recurring')
        ? 'recurring'
        : 'project';

    const effDate = parseSheetSerialDate(idx.effectiveDate >= 0 ? cells[idx.effectiveDate] : null);
    const endDate = parseSheetSerialDate(idx.endDate >= 0 ? cells[idx.endDate] : null);
    if (effDate.kind === 'invalid' || effDate.kind === 'formula_error') {
      issues.push({
        id: `contract-effdate-${rowNumber}`,
        category: 'invalid_date',
        severity: 'medium',
        source: `${fileLabel} · ${tabLabel}`,
        rowNumber,
        recordCode: contractCode,
        message: `Ngày hiệu lực không hợp lệ ("${effDate.raw}").`,
      });
    }
    if (endDate.kind === 'invalid' || endDate.kind === 'formula_error') {
      issues.push({
        id: `contract-enddate-${rowNumber}`,
        category: 'invalid_date',
        severity: 'medium',
        source: `${fileLabel} · ${tabLabel}`,
        rowNumber,
        recordCode: contractCode,
        message: `Ngày kết thúc không hợp lệ ("${endDate.raw}").`,
      });
    }

    const totalNum = parseSheetNumericCell(idx.totalValue >= 0 ? cells[idx.totalValue] : null);
    const perNum = parseSheetNumericCell(idx.periodicAmount >= 0 ? cells[idx.periodicAmount] : null);
    const periodsNum = parseSheetNumericCell(
      idx.commitmentPeriods >= 0 ? cells[idx.commitmentPeriods] : null,
    );
    const arNum = parseSheetNumericCell(
      idx.confirmedArRemaining >= 0 ? cells[idx.confirmedArRemaining] : null,
    );
    const overdueNum = parseSheetNumericCell(idx.overdueAr >= 0 ? cells[idx.overdueAr] : null);

    records.push({
      rowNumber,
      contractCode,
      customerCode: idx.customerCode >= 0 ? String(cells[idx.customerCode] ?? '').trim() : '',
      customerName,
      entityId: entityRes.entityId,
      contractType,
      owner: idx.owner >= 0 ? String(cells[idx.owner] ?? '').trim() : '',
      collectionOwner: idx.collectionOwner >= 0 ? String(cells[idx.collectionOwner] ?? '').trim() : '',
      // Không dùng Người phụ trách (owner) thay cho phòng ban
      department: idx.department >= 0 ? String(cells[idx.department] ?? '').trim() : '',
      // Không dùng Loại hợp đồng thay cho Nhóm dịch vụ
      serviceGroup: idx.serviceGroup >= 0 ? String(cells[idx.serviceGroup] ?? '').trim() : '',
      serviceDetail: idx.serviceDetail >= 0 ? String(cells[idx.serviceDetail] ?? '').trim() : '',
      renewalStatus: idx.renewalStatus >= 0 ? String(cells[idx.renewalStatus] ?? '').trim() : '',
      effectiveDate: effDate.kind === 'valid' && effDate.value ? effDate.value : '',
      endDate: endDate.kind === 'valid' && endDate.value ? endDate.value : '',
      totalValue: totalNum.value,
      periodicAmount: perNum.value,
      billingCycle: idx.billingCycle >= 0 ? String(cells[idx.billingCycle] ?? '').trim() : '',
      commitmentPeriods: periodsNum.value,
      confirmedArRemaining: arNum.value,
      overdueAr: overdueNum.value,
      contractStatus: idx.contractStatus >= 0 ? String(cells[idx.contractStatus] ?? '').trim() : '',
      cfoControlStatus:
        idx.cfoControlStatus >= 0 ? String(cells[idx.cfoControlStatus] ?? '').trim() : '',
      contractLockKey:
        idx.contractLockKey >= 0 ? String(cells[idx.contractLockKey] ?? '').trim() : '',
    });
  }

  return { records, diagnostics, issues };
}

export function parseNineTabReceiptsMatrix(
  rows: unknown[][],
  entities: LegalEntity[],
  fileLabel = 'KNA_hop_dong',
  tabLabel = 'Tiền thực nhận',
): {
  records: NineTabReceiptRow[];
  diagnostics: SheetSchemaDiagnostic[];
  issues: DataQualityIssue[];
} {
  const records: NineTabReceiptRow[] = [];
  const diagnostics: SheetSchemaDiagnostic[] = [];
  const issues: DataQualityIssue[] = [];

  const headerIdx = locateHeaderRow(rows, 6, ['ngay thuc nhan', 'ma hop dong']);
  if (headerIdx === -1) {
    diagnostics.push({
      file: fileLabel,
      tab: tabLabel,
      columnName: 'Ngày thực nhận',
      issueType: 'missing_header',
      message: `[${fileLabel} · ${tabLabel}] Không tìm thấy dòng tiêu đề hợp lệ (kỳ vọng hàng 7).`,
    });
    return { records, diagnostics, issues };
  }

  const schema = resolveSheetColumns(
    rows[headerIdx] || [],
    [
      { key: 'receiptDate', label: 'Ngày thực nhận', aliases: ['ngày thực nhận'], required: true },
      { key: 'entity', label: 'Pháp nhân ký', aliases: ['pháp nhân ký', 'pháp nhân'] },
      { key: 'contractCode', label: 'Mã hợp đồng', aliases: ['mã hợp đồng'], required: true },
      { key: 'installmentCode', label: 'Đợt/kỳ thu', aliases: ['đợt/kỳ thu', 'đợt thu', 'mã đợt'] },
      { key: 'accountCode', label: 'Mã tài khoản', aliases: ['mã tài khoản'] },
      { key: 'statementCode', label: 'Mã giao dịch sao kê', aliases: ['mã giao dịch sao kê', 'mã sao kê'] },
      { key: 'amount', label: 'Số tiền', aliases: ['số tiền'], required: true },
      { key: 'statementKey', label: 'Khóa sao kê gốc', aliases: ['khóa sao kê gốc', 'khóa sao kê'], required: true },
      { key: 'txCheck', label: 'Kiểm tra giao dịch', aliases: ['kiểm tra giao dịch'] },
      { key: 'installmentKey', label: 'Khóa đợt', aliases: ['khóa đợt'] },
      { key: 'allocationCheck', label: 'Kiểm tra dòng phân bổ', aliases: ['kiểm tra dòng phân bổ'] },
    ],
    { file: fileLabel, tab: tabLabel },
  );
  diagnostics.push(...schema.diagnostics);
  if (!schema.structureValid) return { records, diagnostics, issues };

  const idx = schema.indices;
  for (let i = headerIdx + 1; i < rows.length; i += 1) {
    const cells = rows[i] || [];
    if (isTemplateOrBlankRow(cells, [idx.contractCode, idx.statementKey, idx.amount])) continue;
    const rowNumber = i + 1;
    const dateRes = parseSheetSerialDate(cells[idx.receiptDate]);
    const amtRes = parseSheetNumericCell(cells[idx.amount]);
    const statementKey = String(cells[idx.statementKey] ?? '').trim();
    const contractCode = String(cells[idx.contractCode] ?? '').trim();
    const entityRes = idx.entity >= 0 ? resolveEntityIdStrict(cells[idx.entity], entities) : { entityId: null, raw: '' };

    if (amtRes.kind === 'formula_error' || amtRes.kind === 'invalid' || amtRes.kind === 'empty') {
      issues.push({
        id: `receipt-amt-${rowNumber}`,
        category: 'invalid_amount',
        severity: 'high',
        source: `${fileLabel} · ${tabLabel}`,
        rowNumber,
        recordCode: statementKey || contractCode || `Dòng ${rowNumber}`,
        message: `Số tiền phân bổ không hợp lệ ("${amtRes.raw || 'trống'}").`,
      });
      continue;
    }

    records.push({
      rowNumber,
      receiptDate: dateRes.kind === 'valid' && dateRes.value ? dateRes.value : '',
      entityId: entityRes.entityId ?? '',
      contractCode,
      installmentCode: idx.installmentCode >= 0 ? String(cells[idx.installmentCode] ?? '').trim() : '',
      accountCode: idx.accountCode >= 0 ? String(cells[idx.accountCode] ?? '').trim() : '',
      statementCode: idx.statementCode >= 0 ? String(cells[idx.statementCode] ?? '').trim() : '',
      amount: amtRes.value,
      statementKey,
      txCheck: idx.txCheck >= 0 ? String(cells[idx.txCheck] ?? '').trim() : '',
      installmentKey: idx.installmentKey >= 0 ? String(cells[idx.installmentKey] ?? '').trim() : '',
      allocationCheck: idx.allocationCheck >= 0 ? String(cells[idx.allocationCheck] ?? '').trim() : '',
    });
  }

  return { records, diagnostics, issues };
}

export function parseNineTabBankTransactionsMatrix(
  rows: unknown[][],
  entities: LegalEntity[],
  fileLabel = 'KNA_Ke_toan',
  tabLabel = 'Giao dịch ngân hàng',
): {
  records: NineTabBankTxRow[];
  diagnostics: SheetSchemaDiagnostic[];
  issues: DataQualityIssue[];
} {
  const rawRecords: NineTabBankTxRow[] = [];
  const diagnostics: SheetSchemaDiagnostic[] = [];
  const issues: DataQualityIssue[] = [];

  const headerIdx = locateHeaderRow(rows, 6, ['ngay tien vao/ra', 'ma tai khoan', 'khoa sao ke']);
  if (headerIdx === -1) {
    diagnostics.push({
      file: fileLabel,
      tab: tabLabel,
      columnName: 'Khóa sao kê',
      issueType: 'missing_header',
      message: `[${fileLabel} · ${tabLabel}] Không tìm thấy dòng tiêu đề hợp lệ (kỳ vọng hàng 7).`,
    });
    return { records: [], diagnostics, issues };
  }

  const schema = resolveSheetColumns(
    rows[headerIdx] || [],
    [
      { key: 'date', label: 'Ngày tiền vào/ra', aliases: ['ngày tiền vào/ra', 'ngày giao dịch'], required: true },
      { key: 'accountCode', label: 'Mã tài khoản', aliases: ['mã tài khoản'], required: true },
      { key: 'statementCode', label: 'Mã giao dịch sao kê', aliases: ['mã giao dịch sao kê', 'mã sao kê'] },
      { key: 'direction', label: 'Chiều tiền', aliases: ['chiều tiền'], required: true },
      { key: 'flowGroup', label: 'Nhóm dòng tiền', aliases: ['nhóm dòng tiền'] },
      { key: 'amount', label: 'Số tiền', aliases: ['số tiền'], required: true },
      { key: 'entity', label: 'Pháp nhân tài khoản', aliases: ['pháp nhân tài khoản', 'pháp nhân'], required: true },
      { key: 'statementKey', label: 'Khóa sao kê', aliases: ['khóa sao kê'], required: true },
      { key: 'statementCheck', label: 'Kiểm tra sao kê', aliases: ['kiểm tra sao kê'] },
      { key: 'classificationCheck', label: 'Kiểm tra phân loại', aliases: ['kiểm tra phân loại'] },
      { key: 'cfoNatureApplied', label: 'Bản chất CFO áp dụng', aliases: ['bản chất cfo áp dụng', 'bản chất cfo'] },
      { key: 'counterpartyCheck', label: 'Đối chiếu đối ứng', aliases: ['đối chiếu đối ứng'] },
      { key: 'cfoControl', label: 'Kiểm soát CFO', aliases: ['kiểm soát cfo'] },
      {
        key: 'verifiedSignedAmount',
        label: 'Dòng tiền ngoài đã xác minh, có dấu',
        aliases: ['dòng tiền ngoài đã xác minh, có dấu', 'dòng tiền ngoài đã xác minh'],
      },
    ],
    { file: fileLabel, tab: tabLabel },
  );
  diagnostics.push(...schema.diagnostics);
  if (!schema.structureValid) return { records: [], diagnostics, issues };

  const idx = schema.indices;
  const keyCounts = new Map<string, number>();

  for (let i = headerIdx + 1; i < rows.length; i += 1) {
    const cells = rows[i] || [];
    if (isTemplateOrBlankRow(cells, [idx.statementKey, idx.accountCode, idx.amount])) continue;
    const rowNumber = i + 1;

    const dateRes = parseSheetSerialDate(cells[idx.date]);
    const amtRes = parseSheetNumericCell(cells[idx.amount]);
    const signedRes =
      idx.verifiedSignedAmount >= 0
        ? parseSheetNumericCell(cells[idx.verifiedSignedAmount])
        : { kind: 'empty' as const, value: null, raw: '' };
    const entityRes = resolveEntityIdStrict(cells[idx.entity], entities);
    const statementKey = String(cells[idx.statementKey] ?? '').trim();
    const dirAscii = stripVietnameseDiacritics(cells[idx.direction]);
    const direction: 'inflow' | 'outflow' | 'unknown' =
      dirAscii.includes('vao') || dirAscii.includes('thu') || dirAscii === 'inflow'
        ? 'inflow'
        : dirAscii.includes('ra') || dirAscii.includes('chi') || dirAscii === 'outflow'
          ? 'outflow'
          : 'unknown';

    const cfoNatureApplied =
      idx.cfoNatureApplied >= 0 ? normalizeCfoNature(cells[idx.cfoNatureApplied]) : 'operating';
    const cfoControl = idx.cfoControl >= 0 ? String(cells[idx.cfoControl] ?? '').trim() : '';

    let quarantineReason: string | undefined;
    if (!statementKey) {
      quarantineReason = 'Thiếu Khóa sao kê (cột M).';
    } else if (dateRes.kind !== 'valid' || !dateRes.value) {
      quarantineReason = `Ngày tiền vào/ra không hợp lệ ("${dateRes.raw}").`;
    } else if (!entityRes.entityId) {
      quarantineReason = `Pháp nhân tài khoản không hợp lệ ("${entityRes.raw}").`;
    } else if (amtRes.kind === 'formula_error' || amtRes.kind === 'invalid' || amtRes.kind === 'empty') {
      quarantineReason = `Số tiền giao dịch không hợp lệ ("${amtRes.raw}").`;
    } else if (direction === 'unknown') {
      quarantineReason = 'Thiếu hoặc sai Chiều tiền (Vào/Ra).';
    } else if (signedRes.kind === 'formula_error' || signedRes.kind === 'invalid') {
      quarantineReason = `Cột Dòng tiền ngoài đã xác minh có lỗi ("${signedRes.raw}").`;
    } else if (
      signedRes.value !== null &&
      amtRes.value !== null &&
      cfoNatureApplied !== 'internal_transfer'
    ) {
      // Kiểm tra nhất quán dấu giữa E/G và U — không tự đảo dấu hai lần
      const expectedSign = direction === 'inflow' ? Math.abs(amtRes.value) : -Math.abs(amtRes.value);
      if (signedRes.value !== 0 && Math.abs(signedRes.value - expectedSign) > 1) {
        quarantineReason = `Dấu/giá trị cột U (${signedRes.value}) mâu thuẫn với Chiều tiền (${direction}) và Số tiền (${amtRes.value}).`;
      }
    }

    if (statementKey) {
      const normKey = statementKey.toUpperCase();
      keyCounts.set(normKey, (keyCounts.get(normKey) ?? 0) + 1);
    }

    const isCfoEligible =
      !quarantineReason &&
      (idx.cfoControl < 0 || isEligibleControlLabel(cfoControl)) &&
      cfoNatureApplied !== 'pending';

    rawRecords.push({
      rowNumber,
      date: dateRes.kind === 'valid' && dateRes.value ? dateRes.value : '',
      accountCode: String(cells[idx.accountCode] ?? '').trim(),
      statementCode: idx.statementCode >= 0 ? String(cells[idx.statementCode] ?? '').trim() : '',
      direction,
      flowGroup: idx.flowGroup >= 0 ? String(cells[idx.flowGroup] ?? '').trim() : '',
      amount: amtRes.value !== null ? Math.abs(amtRes.value) : null,
      entityId: entityRes.entityId ?? '',
      statementKey,
      statementCheck: idx.statementCheck >= 0 ? String(cells[idx.statementCheck] ?? '').trim() : '',
      classificationCheck:
        idx.classificationCheck >= 0 ? String(cells[idx.classificationCheck] ?? '').trim() : '',
      cfoNatureApplied,
      counterpartyCheck:
        idx.counterpartyCheck >= 0 ? String(cells[idx.counterpartyCheck] ?? '').trim() : '',
      cfoControl,
      verifiedSignedAmount:
        signedRes.value !== null
          ? signedRes.value
          : isCfoEligible && amtRes.value !== null && cfoNatureApplied !== 'internal_transfer'
            ? direction === 'inflow'
              ? Math.abs(amtRes.value)
              : -Math.abs(amtRes.value)
            : null,
      isEligible: isCfoEligible,
      quarantineReason,
    });
  }

  // Cách ly TOÀN BỘ nhóm Khóa sao kê bị trùng (KHÔNG keep-first!)
  const duplicateKeys = new Set<string>();
  for (const [k, count] of keyCounts.entries()) {
    if (count > 1) duplicateKeys.add(k);
  }

  const finalRecords = rawRecords.map((r) => {
    if (r.statementKey && duplicateKeys.has(r.statementKey.toUpperCase())) {
      const reason = `Trùng Khóa sao kê "${r.statementKey}" — đã cách ly toàn bộ nhóm giao dịch trùng để tránh cộng trùng tiền.`;
      issues.push({
        id: `dup-bank-key-${r.rowNumber}`,
        category: 'duplicate_bank_key',
        severity: 'high',
        source: `${fileLabel} · ${tabLabel}`,
        rowNumber: r.rowNumber,
        recordCode: r.statementKey,
        amount: r.amount ?? undefined,
        message: reason,
      });
      return { ...r, isEligible: false, quarantineReason: reason };
    }
    if (r.quarantineReason) {
      issues.push({
        id: `bank-quarantine-${r.rowNumber}`,
        category: 'unverified_bank_tx',
        severity: 'high',
        source: `${fileLabel} · ${tabLabel}`,
        rowNumber: r.rowNumber,
        recordCode: r.statementKey || r.statementCode || `Dòng ${r.rowNumber}`,
        amount: r.amount ?? undefined,
        message: r.quarantineReason,
      });
    }
    return r;
  });

  return { records: finalRecords, diagnostics, issues };
}

export function parseNineTabCashBalancesMatrix(
  rows: unknown[][],
  entities: LegalEntity[],
  fileLabel = 'KNA_Ke_toan',
  tabLabel = 'Số dư tiền công ty',
): {
  records: NineTabCashBalanceRow[];
  diagnostics: SheetSchemaDiagnostic[];
  issues: DataQualityIssue[];
} {
  const records: NineTabCashBalanceRow[] = [];
  const diagnostics: SheetSchemaDiagnostic[] = [];
  const issues: DataQualityIssue[] = [];

  const headerIdx = locateHeaderRow(rows, 6, ['ky bao cao', 'ma tai khoan', 'so du']);
  if (headerIdx === -1) {
    diagnostics.push({
      file: fileLabel,
      tab: tabLabel,
      columnName: 'Mã tài khoản',
      issueType: 'missing_header',
      message: `[${fileLabel} · ${tabLabel}] Không tìm thấy dòng tiêu đề hợp lệ (kỳ vọng hàng 7).`,
    });
    return { records, diagnostics, issues };
  }

  const schema = resolveSheetColumns(
    rows[headerIdx] || [],
    [
      { key: 'monthKey', label: 'Kỳ báo cáo', aliases: ['kỳ báo cáo', 'tháng'], required: true },
      { key: 'accountCode', label: 'Mã tài khoản', aliases: ['mã tài khoản'], required: true },
      { key: 'openingBalance', label: 'Số dư đầu kỳ', aliases: ['số dư đầu kỳ'], required: true },
      { key: 'closingBalance', label: 'Số dư cuối kỳ', aliases: ['số dư cuối kỳ'], required: true },
      { key: 'currency', label: 'Loại tiền', aliases: ['loại tiền', 'tiền tệ'] },
      { key: 'reconciliationResult', label: 'Kết quả đối chiếu', aliases: ['kết quả đối chiếu'] },
      { key: 'confirmedBy', label: 'Người xác nhận', aliases: ['người xác nhận'] },
      { key: 'confirmedDate', label: 'Ngày xác nhận', aliases: ['ngày xác nhận'] },
      { key: 'restrictedCash', label: 'Tiền hạn chế sử dụng', aliases: ['tiền hạn chế sử dụng', 'tiền hạn chế'] },
      { key: 'verifiedAvailableCash', label: 'Tiền khả dụng đã đối chiếu', aliases: ['tiền khả dụng đã đối chiếu'] },
      { key: 'entity', label: 'Pháp nhân sở hữu', aliases: ['pháp nhân sở hữu', 'pháp nhân'], required: true },
      { key: 'accountStatus', label: 'Trạng thái tài khoản', aliases: ['trạng thái tài khoản'] },
    ],
    { file: fileLabel, tab: tabLabel },
  );
  diagnostics.push(...schema.diagnostics);
  if (!schema.structureValid) return { records, diagnostics, issues };

  const idx = schema.indices;
  for (let i = headerIdx + 1; i < rows.length; i += 1) {
    const cells = rows[i] || [];
    if (isTemplateOrBlankRow(cells, [idx.monthKey, idx.accountCode])) continue;
    const rowNumber = i + 1;
    const monthKey = parseSheetMonthKey(cells[idx.monthKey]);
    const accountCode = String(cells[idx.accountCode] ?? '').trim();
    const entityRes = resolveEntityIdStrict(cells[idx.entity], entities);
    const openRes = parseSheetNumericCell(cells[idx.openingBalance]);
    const closeRes = parseSheetNumericCell(cells[idx.closingBalance]);
    const restrictedRes =
      idx.restrictedCash >= 0
        ? parseSheetNumericCell(cells[idx.restrictedCash])
        : { kind: 'empty' as const, value: null, raw: '' };
    const availRes =
      idx.verifiedAvailableCash >= 0
        ? parseSheetNumericCell(cells[idx.verifiedAvailableCash])
        : { kind: 'empty' as const, value: null, raw: '' };
    const currency = (idx.currency >= 0 ? String(cells[idx.currency] ?? '').trim() : '') || 'VND';
    const reconResult =
      idx.reconciliationResult >= 0 ? String(cells[idx.reconciliationResult] ?? '').trim() : '';
    const isReconciled = isEligibleControlLabel(reconResult);

    if (!monthKey || !entityRes.entityId) {
      issues.push({
        id: `cash-bal-meta-${rowNumber}`,
        category: 'cash_balance_missing',
        severity: 'high',
        source: `${fileLabel} · ${tabLabel}`,
        rowNumber,
        recordCode: accountCode || `Dòng ${rowNumber}`,
        message: 'Thiếu kỳ báo cáo hoặc pháp nhân sở hữu hợp lệ trên tab Số dư tiền công ty.',
      });
      continue;
    }

    if (closeRes.kind === 'empty' || closeRes.kind === 'formula_error' || closeRes.kind === 'invalid') {
      issues.push({
        id: `cash-bal-close-${rowNumber}`,
        category: 'cash_balance_missing',
        severity: 'high',
        source: `${fileLabel} · ${tabLabel}`,
        rowNumber,
        recordCode: `${accountCode} (${monthKey})`,
        message: `Thiếu hoặc lỗi Số dư cuối kỳ tài khoản ${accountCode} kỳ ${monthKey} (không tự mặc định bằng 0).`,
      });
    }

    records.push({
      rowNumber,
      monthKey,
      accountCode,
      entityId: entityRes.entityId,
      currency: currency.toUpperCase(),
      openingBalance: openRes.value,
      closingBalance: closeRes.value,
      restrictedCash: restrictedRes.value,
      verifiedAvailableCash: availRes.value,
      reconciliationResult: reconResult,
      confirmedBy: idx.confirmedBy >= 0 ? String(cells[idx.confirmedBy] ?? '').trim() : '',
      confirmedDate:
        idx.confirmedDate >= 0
          ? parseSheetSerialDate(cells[idx.confirmedDate]).value ?? ''
          : '',
      accountStatus: idx.accountStatus >= 0 ? String(cells[idx.accountStatus] ?? '').trim() : 'Đang hoạt động',
      isReconciled,
    });
  }

  return { records, diagnostics, issues };
}

export function parseNineTabExpensesMatrix(
  rows: unknown[][],
  entities: LegalEntity[],
  sourceTab: 'chi_phi_co_dinh' | 'chi_dot_xuat',
  fileLabel = 'KNA_Ke_toan',
): {
  records: NineTabExpenseRow[];
  diagnostics: SheetSchemaDiagnostic[];
  issues: DataQualityIssue[];
} {
  const tabLabel = sourceTab === 'chi_phi_co_dinh' ? 'Chi phí cố định' : 'Chi đột xuất';
  const records: NineTabExpenseRow[] = [];
  const diagnostics: SheetSchemaDiagnostic[] = [];
  const issues: DataQualityIssue[] = [];

  const headerIdx = locateHeaderRow(
    rows,
    6,
    sourceTab === 'chi_phi_co_dinh' ? ['ma khoan chi', 'nhom chi phi'] : ['ma khoan chi', 'phap nhan'],
  );
  if (headerIdx === -1) {
    diagnostics.push({
      file: fileLabel,
      tab: tabLabel,
      columnName: 'Mã khoản chi',
      issueType: 'missing_header',
      message: `[${fileLabel} · ${tabLabel}] Không tìm thấy dòng tiêu đề hợp lệ (kỳ vọng hàng 7).`,
    });
    return { records, diagnostics, issues };
  }

  const specs: SheetSchemaColumnSpec[] = [
    {
      key: 'periodOrRequestDate',
      label: sourceTab === 'chi_phi_co_dinh' ? 'Kỳ báo cáo' : 'Ngày đề nghị',
      aliases: sourceTab === 'chi_phi_co_dinh' ? ['kỳ báo cáo', 'tháng'] : ['ngày đề nghị', 'kỳ báo cáo'],
      required: true,
    },
    { key: 'entity', label: 'Pháp nhân', aliases: ['pháp nhân'], required: true },
    { key: 'expenseCode', label: 'Mã khoản chi', aliases: ['mã khoản chi'], required: true },
    { key: 'expenseGroup', label: 'Nhóm chi phí', aliases: ['nhóm chi phí'] },
    { key: 'requestingDept', label: 'Phòng ban đề nghị', aliases: ['phòng ban đề nghị'] },
    {
      key: 'costBearingUnit',
      label: sourceTab === 'chi_dot_xuat' ? 'Đơn vị chịu chi phí' : 'Bộ phận/dự án',
      aliases:
        sourceTab === 'chi_dot_xuat'
          ? ['đơn vị chịu chi phí']
          : ['bộ phận/dự án', 'đơn vị chịu chi phí'],
    },
    { key: 'plannedDate', label: 'Ngày dự kiến chi', aliases: ['ngày dự kiến chi', 'hạn gốc'] },
    { key: 'plannedAmount', label: 'Số tiền dự kiến', aliases: ['số tiền dự kiến'] },
    { key: 'incurredAmount', label: 'Số tiền phát sinh', aliases: ['số tiền phát sinh'] },
    { key: 'approvedAmount', label: 'Số tiền duyệt', aliases: ['số tiền duyệt'] },
    { key: 'actualPaidAmount', label: 'Đã chi ghi nhận', aliases: ['đã chi ghi nhận', 'đã chi'] },
    { key: 'approvalStatus', label: 'Trạng thái duyệt', aliases: ['trạng thái duyệt'] },
    { key: 'approvalControl', label: 'Kiểm soát duyệt', aliases: ['kiểm soát duyệt'] },
    {
      key: 'costNature',
      label: 'Tính chất áp dụng tự động',
      aliases: ['tính chất áp dụng tự động', 'tính chất ngoại lệ', 'tính chất chi phí'],
    },
  ];

  const schema = resolveSheetColumns(rows[headerIdx] || [], specs, { file: fileLabel, tab: tabLabel });
  diagnostics.push(...schema.diagnostics);
  if (!schema.structureValid) return { records, diagnostics, issues };

  const idx = schema.indices;
  for (let i = headerIdx + 1; i < rows.length; i += 1) {
    const cells = rows[i] || [];
    if (isTemplateOrBlankRow(cells, [idx.expenseCode, idx.plannedAmount, idx.incurredAmount])) continue;
    const rowNumber = i + 1;
    const expenseCode = String(cells[idx.expenseCode] ?? '').trim();
    const entityRes = resolveEntityIdStrict(cells[idx.entity], entities);
    const plannedDateRes =
      idx.plannedDate >= 0 ? parseSheetSerialDate(cells[idx.plannedDate]) : { kind: 'empty' as const, value: null, raw: '' };
    const monthKey =
      parseSheetMonthKey(cells[idx.periodOrRequestDate]) ||
      (plannedDateRes.kind === 'valid' && plannedDateRes.value ? plannedDateRes.value.slice(0, 7) : '');

    if (!expenseCode || !entityRes.entityId) continue;

    const plannedNum = parseSheetNumericCell(idx.plannedAmount >= 0 ? cells[idx.plannedAmount] : null);
    const incurredNum = parseSheetNumericCell(idx.incurredAmount >= 0 ? cells[idx.incurredAmount] : null);
    const approvedNum = parseSheetNumericCell(idx.approvedAmount >= 0 ? cells[idx.approvedAmount] : null);
    const paidNum = parseSheetNumericCell(idx.actualPaidAmount >= 0 ? cells[idx.actualPaidAmount] : null);
    const costNature = idx.costNature >= 0 ? normalizeCostNature(cells[idx.costNature]) : 'unclassified';

    if (costNature === 'mixed' || costNature === 'unclassified') {
      issues.push({
        id: `exp-nature-${sourceTab}-${rowNumber}`,
        category: 'expense_nature_unsplit',
        severity: 'medium',
        source: `${fileLabel} · ${tabLabel}`,
        rowNumber,
        recordCode: expenseCode,
        amount: approvedNum.value ?? incurredNum.value ?? plannedNum.value ?? undefined,
        message:
          costNature === 'mixed'
            ? `Khoản chi "${expenseCode}" có tính chất Hỗn hợp chưa tách phần Cố định — ảnh hưởng trực tiếp đến chỉ số Recurring Coverage.`
            : `Khoản chi "${expenseCode}" đang Chưa phân loại tính chất Cố định/Biến đổi.`,
      });
    }

    records.push({
      rowNumber,
      sourceTab,
      monthKey,
      entityId: entityRes.entityId,
      expenseCode,
      expenseGroup: idx.expenseGroup >= 0 ? String(cells[idx.expenseGroup] ?? '').trim() : '',
      requestingDepartment:
        idx.requestingDept >= 0 ? String(cells[idx.requestingDept] ?? '').trim() : '',
      costBearingUnit:
        idx.costBearingUnit >= 0 ? String(cells[idx.costBearingUnit] ?? '').trim() : '',
      plannedDate: plannedDateRes.kind === 'valid' && plannedDateRes.value ? plannedDateRes.value : '',
      plannedAmount: plannedNum.value,
      incurredAmount: incurredNum.value,
      approvedAmount: approvedNum.value,
      actualPaidAmount: paidNum.value,
      approvalStatus: idx.approvalStatus >= 0 ? String(cells[idx.approvalStatus] ?? '').trim() : '',
      approvalControl: idx.approvalControl >= 0 ? String(cells[idx.approvalControl] ?? '').trim() : '',
      costNature,
    });
  }

  return { records, diagnostics, issues };
}

/**
 * Parse tab "BCTC tháng" — DUY NHẤT có dòng tiêu đề là hàng 1 (index 0), dữ liệu từ hàng 2 (index 1).
 */
export function parseNineTabMonthlyBctcMatrix(
  rows: unknown[][],
  entities: LegalEntity[],
  fileLabel = 'KNA_Ke_toan',
  tabLabel = 'BCTC tháng',
): {
  records: MonthlyFinancialStatementRecord[];
  diagnostics: SheetSchemaDiagnostic[];
  issues: DataQualityIssue[];
} {
  const records: MonthlyFinancialStatementRecord[] = [];
  const diagnostics: SheetSchemaDiagnostic[] = [];
  const issues: DataQualityIssue[] = [];

  const headerIdx = locateHeaderRow(rows, 0, ['thang bao cao', 'doanh thu thuan']);
  if (headerIdx === -1) {
    diagnostics.push({
      file: fileLabel,
      tab: tabLabel,
      columnName: 'Tháng báo cáo',
      issueType: 'missing_header',
      message: `[${fileLabel} · ${tabLabel}] Không tìm thấy dòng tiêu đề hợp lệ (kỳ vọng hàng 1).`,
    });
    return { records, diagnostics, issues };
  }

  const schema = resolveSheetColumns(
    rows[headerIdx] || [],
    [
      { key: 'monthKey', label: 'Tháng báo cáo', aliases: ['tháng báo cáo'], required: true },
      { key: 'entity', label: 'Pháp nhân', aliases: ['pháp nhân'], required: true },
      { key: 'netRevenue', label: 'Doanh thu thuần', aliases: ['doanh thu thuần'], required: true },
      { key: 'cogs', label: 'Giá vốn', aliases: ['giá vốn'], required: true },
      { key: 'netProfit', label: 'Lợi nhuận sau thuế', aliases: ['lợi nhuận sau thuế'], required: true },
      { key: 'ebit', label: 'EBIT', aliases: ['ebit'], required: true },
      { key: 'interestExpense', label: 'Lãi vay', aliases: ['lãi vay'], required: true },
      { key: 'currentAssets', label: 'Tài sản ngắn hạn', aliases: ['tài sản ngắn hạn'], required: true },
      { key: 'nonCurrentAssets', label: 'Tài sản dài hạn', aliases: ['tài sản dài hạn'], required: true },
      { key: 'currentLiabilities', label: 'Nợ ngắn hạn', aliases: ['nợ ngắn hạn'], required: true },
      { key: 'nonCurrentLiabilities', label: 'Nợ dài hạn', aliases: ['nợ dài hạn'], required: true },
      { key: 'equity', label: 'Vốn chủ sở hữu', aliases: ['vốn chủ sở hữu'], required: true },
      {
        key: 'operatingCashFlow',
        label: 'Lưu chuyển tiền thuần hoạt động kinh doanh',
        aliases: ['lưu chuyển tiền thuần hoạt động kinh doanh', 'lưu chuyển tiền thuần hđkd'],
        required: true,
      },
      { key: 'capex', label: 'Chi mua tài sản cố định', aliases: ['chi mua tài sản cố định', 'capex'], required: true },
      { key: 'autoCheck', label: 'Kiểm tra tự động', aliases: ['kiểm tra tự động'], required: true },
      { key: 'sourceDocument', label: 'Nguồn/chứng từ', aliases: ['nguồn/chứng từ', 'chứng từ'] },
    ],
    { file: fileLabel, tab: tabLabel },
  );
  diagnostics.push(...schema.diagnostics);
  if (!schema.structureValid) return { records, diagnostics, issues };

  const idx = schema.indices;
  for (let i = headerIdx + 1; i < rows.length; i += 1) {
    const cells = rows[i] || [];
    if (isTemplateOrBlankRow(cells, [idx.monthKey, idx.entity])) continue;
    const rowNumber = i + 1;
    const monthKey = parseSheetMonthKey(cells[idx.monthKey]) ?? String(cells[idx.monthKey] ?? '').trim();
    const entityRes = resolveEntityIdStrict(cells[idx.entity], entities);
    const num = (colKey: string): number | null => {
      const parsed = parseSheetNumericCell(cells[idx[colKey]]);
      if (parsed.kind === 'valid' || parsed.kind === 'zero') return parsed.value;
      return null;
    };

    records.push({
      id: `bctc-r${rowNumber}-${monthKey || 'invalid'}-${entityRes.entityId || 'unknown'}`,
      monthKey,
      entityId: entityRes.entityId ?? '',
      entityRaw: entityRes.raw,
      netRevenue: num('netRevenue'),
      costOfGoodsSold: num('cogs'),
      netProfit: num('netProfit'),
      ebit: num('ebit'),
      interestExpense: num('interestExpense'),
      currentAssets: num('currentAssets'),
      nonCurrentAssets: num('nonCurrentAssets'),
      currentLiabilities: num('currentLiabilities'),
      nonCurrentLiabilities: num('nonCurrentLiabilities'),
      equity: num('equity'),
      operatingCashFlow: num('operatingCashFlow'),
      capex: num('capex'),
      autoCheckStatus: String(cells[idx.autoCheck] ?? '').trim(),
      sourceDocument: idx.sourceDocument >= 0 ? String(cells[idx.sourceDocument] ?? '').trim() : '',
      rowNumber,
    });
  }

  return { records, diagnostics, issues };
}

export function parseNineTabFundJournalMatrix(
  rows: unknown[][],
  entities: LegalEntity[],
  defaultFundEntityId: string,
  fileLabel = 'KNA_Quy_chi_chung',
  tabLabel = 'Nhật ký quỹ',
): {
  records: NineTabFundJournalRow[];
  diagnostics: SheetSchemaDiagnostic[];
  issues: DataQualityIssue[];
} {
  const records: NineTabFundJournalRow[] = [];
  const diagnostics: SheetSchemaDiagnostic[] = [];
  const issues: DataQualityIssue[] = [];

  const headerIdx = locateHeaderRow(rows, 6, ['ngay tien vao/ra', 'ma giao dich quy', 'loai giao dich']);
  if (headerIdx === -1) {
    diagnostics.push({
      file: fileLabel,
      tab: tabLabel,
      columnName: 'Mã giao dịch quỹ',
      issueType: 'missing_header',
      message: `[${fileLabel} · ${tabLabel}] Không tìm thấy dòng tiêu đề hợp lệ (kỳ vọng hàng 7).`,
    });
    return { records, diagnostics, issues };
  }

  const schema = resolveSheetColumns(
    rows[headerIdx] || [],
    [
      { key: 'date', label: 'Ngày tiền vào/ra', aliases: ['ngày tiền vào/ra', 'ngày giao dịch'], required: true },
      { key: 'fundTxCode', label: 'Mã giao dịch quỹ', aliases: ['mã giao dịch quỹ'], required: true },
      { key: 'txType', label: 'Loại giao dịch', aliases: ['loại giao dịch'], required: true },
      { key: 'expenseGroup', label: 'Nhóm chi', aliases: ['nhóm chi'] },
      { key: 'amount', label: 'Số tiền', aliases: ['số tiền'], required: true },
      { key: 'fixedId', label: 'ID cố định', aliases: ['id cố định'] },
      { key: 'paymentSource', label: 'Nguồn thanh toán', aliases: ['nguồn thanh toán'] },
      { key: 'counterStatementKey', label: 'Khóa sao kê đối ứng', aliases: ['khóa sao kê đối ứng'] },
      { key: 'beneficiaryUnit', label: 'Đơn vị hưởng chi/dự án', aliases: ['đơn vị hưởng chi/dự án', 'đơn vị hưởng chi'] },
      { key: 'originalTxId', label: 'ID giao dịch gốc', aliases: ['id giao dịch gốc'] },
      { key: 'voucherConfirmed', label: 'Xác nhận chứng từ', aliases: ['xác nhận chứng từ'] },
      { key: 'txControl', label: 'Kiểm soát giao dịch', aliases: ['kiểm soát giao dịch'] },
      { key: 'fundCashDelta', label: 'Biến động tiền quỹ', aliases: ['biến động tiền quỹ'] },
      { key: 'personalAdvanceDelta', label: 'Biến động ứng hộ', aliases: ['biến động ứng hộ'] },
      { key: 'netExpense', label: 'Chi ròng', aliases: ['chi ròng'] },
    ],
    { file: fileLabel, tab: tabLabel },
  );
  diagnostics.push(...schema.diagnostics);
  if (!schema.structureValid) return { records, diagnostics, issues };

  const idx = schema.indices;
  const fallbackEntityId =
    entities.find((e) => e.id === defaultFundEntityId)?.id ?? entities[0]?.id ?? '';

  for (let i = headerIdx + 1; i < rows.length; i += 1) {
    const cells = rows[i] || [];
    if (isTemplateOrBlankRow(cells, [idx.fundTxCode, idx.amount])) continue;
    const rowNumber = i + 1;
    const dateRes = parseSheetSerialDate(cells[idx.date]);
    const amtRes = parseSheetNumericCell(cells[idx.amount]);
    const fundCashRes = parseSheetNumericCell(
      idx.fundCashDelta >= 0 ? cells[idx.fundCashDelta] : null,
    );
    const advRes = parseSheetNumericCell(
      idx.personalAdvanceDelta >= 0 ? cells[idx.personalAdvanceDelta] : null,
    );
    const netExpRes = parseSheetNumericCell(idx.netExpense >= 0 ? cells[idx.netExpense] : null);
    const txControl = idx.txControl >= 0 ? String(cells[idx.txControl] ?? '').trim() : '';
    const voucherAscii = idx.voucherConfirmed >= 0 ? stripVietnameseDiacritics(cells[idx.voucherConfirmed]) : '';
    const voucherConfirmed =
      !voucherAscii ||
      voucherAscii === 'co' ||
      voucherAscii === 'true' ||
      voucherAscii === 'x' ||
      voucherAscii.includes('da xac nhan') ||
      voucherAscii.includes('du chung tu');
    const isEligible =
      dateRes.kind === 'valid' &&
      Boolean(dateRes.value) &&
      amtRes.value !== null &&
      (idx.txControl < 0 || isEligibleControlLabel(txControl));

    records.push({
      rowNumber,
      date: dateRes.kind === 'valid' && dateRes.value ? dateRes.value : '',
      fundTxCode: String(cells[idx.fundTxCode] ?? '').trim(),
      txType: String(cells[idx.txType] ?? '').trim(),
      expenseGroup: idx.expenseGroup >= 0 ? String(cells[idx.expenseGroup] ?? '').trim() : '',
      amount: amtRes.value,
      fixedId: idx.fixedId >= 0 ? String(cells[idx.fixedId] ?? '').trim() : '',
      paymentSource: idx.paymentSource >= 0 ? String(cells[idx.paymentSource] ?? '').trim() : '',
      counterStatementKey:
        idx.counterStatementKey >= 0 ? String(cells[idx.counterStatementKey] ?? '').trim() : '',
      beneficiaryUnit:
        idx.beneficiaryUnit >= 0 ? String(cells[idx.beneficiaryUnit] ?? '').trim() : '',
      originalTxId: idx.originalTxId >= 0 ? String(cells[idx.originalTxId] ?? '').trim() : '',
      voucherConfirmed,
      txControl,
      fundCashDelta: fundCashRes.value,
      personalAdvanceDelta: advRes.value,
      netExpense: netExpRes.value,
      entityId: fallbackEntityId,
      isEligible,
    });
  }

  return { records, diagnostics, issues };
}

export function parseNineTabFundClosingMatrix(
  rows: unknown[][],
  entities: LegalEntity[],
  defaultFundEntityId: string,
  fileLabel = 'KNA_Quy_chi_chung',
  tabLabel = 'Chốt quỹ tháng',
): {
  records: NineTabFundClosingRow[];
  diagnostics: SheetSchemaDiagnostic[];
  issues: DataQualityIssue[];
} {
  const records: NineTabFundClosingRow[] = [];
  const diagnostics: SheetSchemaDiagnostic[] = [];
  const issues: DataQualityIssue[] = [];

  const headerIdx = locateHeaderRow(rows, 6, ['thang', 'tien dau theo so', 'tien cuoi theo so']);
  if (headerIdx === -1) {
    diagnostics.push({
      file: fileLabel,
      tab: tabLabel,
      columnName: 'Tiền cuối theo sổ',
      issueType: 'missing_header',
      message: `[${fileLabel} · ${tabLabel}] Không tìm thấy dòng tiêu đề hợp lệ (kỳ vọng hàng 7).`,
    });
    return { records, diagnostics, issues };
  }

  const schema = resolveSheetColumns(
    rows[headerIdx] || [],
    [
      { key: 'monthKey', label: 'Tháng', aliases: ['tháng', 'kỳ báo cáo'], required: true },
      { key: 'openingBookCash', label: 'Tiền đầu theo sổ', aliases: ['tiền đầu theo sổ'], required: true },
      { key: 'openingPersonalAdvance', label: 'Ứng đầu theo sổ', aliases: ['ứng đầu theo sổ'] },
      { key: 'closingBookCash', label: 'Tiền cuối theo sổ', aliases: ['tiền cuối theo sổ'], required: true },
      { key: 'closingPersonalAdvance', label: 'Ứng cuối theo sổ', aliases: ['ứng cuối theo sổ'] },
      { key: 'actualCashVariance', label: 'Lệch tiền thực có', aliases: ['lệch tiền thực có'] },
      { key: 'advanceVariance', label: 'Lệch ứng hộ', aliases: ['lệch ứng hộ'] },
      { key: 'confirmed', label: 'Xác nhận', aliases: ['xác nhận'] },
      { key: 'controlStatus', label: 'Kiểm soát', aliases: ['kiểm soát'] },
    ],
    { file: fileLabel, tab: tabLabel },
  );
  diagnostics.push(...schema.diagnostics);
  if (!schema.structureValid) return { records, diagnostics, issues };

  const idx = schema.indices;
  const fallbackEntityId =
    entities.find((e) => e.id === defaultFundEntityId)?.id ?? entities[0]?.id ?? '';

  for (let i = headerIdx + 1; i < rows.length; i += 1) {
    const cells = rows[i] || [];
    if (isTemplateOrBlankRow(cells, [idx.monthKey, idx.closingBookCash])) continue;
    const rowNumber = i + 1;
    const monthKey = parseSheetMonthKey(cells[idx.monthKey]);
    if (!monthKey) continue;

    const openCash = parseSheetNumericCell(cells[idx.openingBookCash]);
    const openAdv = parseSheetNumericCell(
      idx.openingPersonalAdvance >= 0 ? cells[idx.openingPersonalAdvance] : null,
    );
    const closeCash = parseSheetNumericCell(cells[idx.closingBookCash]);
    const closeAdv = parseSheetNumericCell(
      idx.closingPersonalAdvance >= 0 ? cells[idx.closingPersonalAdvance] : null,
    );
    const cashVar = parseSheetNumericCell(
      idx.actualCashVariance >= 0 ? cells[idx.actualCashVariance] : null,
    );
    const advVar = parseSheetNumericCell(
      idx.advanceVariance >= 0 ? cells[idx.advanceVariance] : null,
    );
    const confirmedAscii = idx.confirmed >= 0 ? stripVietnameseDiacritics(cells[idx.confirmed]) : '';
    const controlStatus = idx.controlStatus >= 0 ? String(cells[idx.controlStatus] ?? '').trim() : '';

    records.push({
      rowNumber,
      monthKey,
      entityId: fallbackEntityId,
      openingBookCash: openCash.value,
      openingPersonalAdvance: openAdv.value,
      closingBookCash: closeCash.value,
      closingPersonalAdvance: closeAdv.value,
      actualCashVariance: cashVar.value,
      advanceVariance: advVar.value,
      confirmed:
        confirmedAscii === 'co' ||
        confirmedAscii === 'true' ||
        confirmedAscii === 'x' ||
        confirmedAscii.includes('da xac nhan'),
      controlStatus,
    });
  }

  return { records, diagnostics, issues };
}

// ---------------------------------------------------------------------------
// 4. Executive Financial Overview Output Types
// ---------------------------------------------------------------------------

export type DataQualityCategory =
  | 'schema_error'
  | 'duplicate_bank_key'
  | 'over_allocation'
  | 'incomplete_contract'
  | 'cash_balance_missing'
  | 'cash_bridge_variance'
  | 'unmatched_transfer'
  | 'unverified_bank_tx'
  | 'expense_nature_unsplit'
  | 'invalid_bctc'
  | 'invalid_date'
  | 'invalid_amount'
  | 'currency_mismatch';

export interface DataQualityIssue {
  id: string;
  category: DataQualityCategory;
  severity: 'high' | 'medium' | 'low';
  source: string;
  rowNumber?: number;
  recordCode?: string;
  amount?: number;
  message: string;
}

export interface ExecutiveKpiCardData {
  id:
    | 'available_cash_a1'
    | 'period_inflow'
    | 'period_outflow'
    | 'net_cashflow'
    | 'overdue_ar'
    | 'lowest_13w_cash';
  label: string;
  value: number | null;
  status: FinancialOverviewDataStatus;
  statusLabel: string;
  previousValue: number | null;
  deltaAmount: number | null;
  deltaPct: number | null;
  comparisonNote: string;
  tone: 'positive' | 'negative' | 'warning' | 'neutral';
  sparkline: number[];
  formulaTooltip: string;
  subLabel: string;
  spotlight?: boolean;
  drilldownRows: Array<{
    code: string;
    label: string;
    entityId: string;
    date?: string;
    amount: number;
    note?: string;
  }>;
}

export interface CashFlowBridgeStep {
  id: 'opening' | 'operating' | 'investing' | 'financing' | 'closing';
  label: string;
  amount: number;
  base: number;
  delta: number;
  tone: 'balance' | 'positive' | 'negative';
  detail: string;
}

export interface CashFlowBridgeResult {
  monthKey: string;
  periodLabel: string;
  isPartialMonth: boolean;
  isMidMonthComparisonBlocked: boolean;
  openingBankCash: number | null;
  openingFundCash: number | null;
  openingTotalCash: number | null;
  operatingInflow: number;
  operatingOutflowBank: number;
  operatingOutflowFund: number;
  eliminatedBankToFundTransfer: number;
  operatingNet: number;
  investingNet: number;
  financingNet: number;
  computedClosingCash: number | null;
  actualClosingBankCash: number | null;
  actualClosingFundCash: number | null;
  actualClosingTotalCash: number | null;
  varianceAmount: number | null;
  unreimbursedPersonalAdvance: number;
  reconciliationStatus: FinancialOverviewDataStatus;
  reconciliationLabel: string;
  discrepancyDrivers: string[];
  steps: CashFlowBridgeStep[];
}

export interface HistoricalPerformancePoint {
  monthKey: string;
  label: string;
  inflow: number;
  outflow: number;
  netCashflow: number;
  isNegativeNet: boolean;
  isPartialMonth: boolean;
}

export interface CashSourceBucket {
  key: string;
  label: string;
  grossAmount: number;
  refundAmount: number;
  netAmount: number;
  sharePct: number;
  previousNetAmount: number | null;
  deltaPct: number | null;
  allocationCount: number;
  isUnallocatedBucket?: boolean;
  linkedStatements: Array<{
    statementKey: string;
    date: string;
    contractCode: string;
    customerName: string;
    entityId: string;
    amount: number;
  }>;
}

export interface OverAllocatedStatementFlag {
  statementKey: string;
  bankAmount: number;
  declaredAllocatedTotal: number;
  excessAmount: number;
  entityId: string;
  allocations: Array<{ contractCode: string; amount: number; rowNumber?: number }>;
}

export interface CashSourceAnalysisResult {
  dimension: CashSourceDimension;
  chartMode: 'donut' | 'bar_fallback';
  chartModeReason?: string;
  totalGrossInflow: number;
  totalRefunds: number;
  totalNetInflow: number;
  unallocatedCashAmount: number;
  overAllocatedStatements: OverAllocatedStatementFlag[];
  buckets: CashSourceBucket[];
}

export interface RenewalRiskBucket {
  bucket: '0_30' | '31_60' | '61_90';
  label: string;
  contractCount: number;
  atRiskMrr: number;
  contracts: Array<{
    contractCode: string;
    customerName: string;
    entityId: string;
    endDate: string;
    daysRemaining: number;
    mrr: number;
    renewalStatus: string;
  }>;
}

export interface HealthRatioItem {
  id: string;
  label: string;
  value: number | null;
  formattedValue: string;
  unit: 'months' | 'ratio' | 'pct' | 'currency';
  status: FinancialOverviewDataStatus;
  tone: 'positive' | 'warning' | 'negative' | 'neutral';
  basisNote: string;
  formulaTooltip: string;
  subDetail?: string;
}

export interface FinancialHealthMetricsResult {
  mrr: number | null;
  mrrStatus: FinancialOverviewDataStatus;
  mrrIncompleteContractCount: number;
  monthlyFixedCosts: number | null;
  verifiedFixedSubtotal: number;
  hasUnsplitMixedOrUnclassifiedExpenses: boolean;
  recurringCoverageRatio: number | null;
  recurringCoverageShortfall: number | null;
  recurringCoverageBasisNote: string;
  cashRunwayMonths: number | null;
  avgMonthlyOperatingOutflow3m: number | null;
  completedMonthsUsedForRunway: string[];
  collectionRatePct: number | null;
  overdueRatioPct: number | null;
  cashFlowCoverageRatio: number | null;
  customerConcentrationTop5Pct: number | null;
  top5Customers: Array<{
    customerCode: string;
    customerName: string;
    amount: number;
    sharePct: number;
  }>;
  budgetUtilizationPct: number | null;
  forecastAccuracyPct: number | null;
  renewalRisk: RenewalRiskBucket[];
  ratioCards: HealthRatioItem[];
}

export interface ValidatedEntityBctc {
  monthKey: string;
  entityId: string;
  entityLabel: string;
  sourceDocument: string;
  netRevenue: number;
  costOfGoodsSold: number;
  grossProfit: number;
  grossMarginPct: number | null;
  netProfit: number;
  netMarginPct: number | null;
  ebit: number;
  interestExpense: number;
  interestCoverage: number | null;
  operatingCashFlow: number;
  capex: number;
  freeCashFlow: number;
  currentAssets: number;
  nonCurrentAssets: number;
  totalAssets: number;
  currentLiabilities: number;
  nonCurrentLiabilities: number;
  totalLiabilities: number;
  equity: number;
  currentRatio: number | null;
  debtToEquity: number | null;
  roaPct: number | null;
  roePct: number | null;
  roaRoeNote: string;
}

export interface QuarantinedBctcRow {
  monthKey: string;
  entityRaw: string;
  rowNumber?: number;
  reasons: string[];
}

export interface BctcAnalysisResult {
  status: FinancialOverviewDataStatus;
  latestValidMonthKey: string | null;
  availableMonths: string[];
  isMultiEntitySum: boolean;
  consolidationDisclaimer: string;
  entities: ValidatedEntityBctc[];
  quarantined: QuarantinedBctcRow[];
  summaryTotals: {
    netRevenue: number;
    grossProfit: number;
    grossMarginPct: number | null;
    netProfit: number;
    netMarginPct: number | null;
    freeCashFlow: number;
    totalAssets: number;
    currentAssets: number;
    nonCurrentAssets: number;
    totalLiabilities: number;
    currentLiabilities: number;
    nonCurrentLiabilities: number;
    equity: number;
    currentRatio: number | null;
    interestCoverage: number | null;
    debtToEquity: number | null;
    roaPct: number | null;
    roePct: number | null;
  } | null;
}

export interface ExecutiveInsightItem {
  id: string;
  category: 'risk' | 'watch' | 'opportunity';
  categoryLabel: string;
  priorityScore: number;
  title: string;
  whatHappened: string;
  verifiedCause: string;
  financialImpact: string;
  recommendedAction: string;
  owner?: string;
  targetTab: 'archive' | 'forecast' | 'investments' | 'reports' | 'admin';
  targetSubTab?: 'contracts' | 'receipts' | 'expenses' | 'reconciliation';
  actionLabel: string;
}

export interface ForecastTrajectorySummary {
  scenario: ForecastScenarioPreset;
  safetyBuffer: number;
  lowestWeekLabel: string | null;
  lowestBalance: number | null;
  deficitGap: number;
  weeks: Array<{
    weekIndex: number;
    label: string;
    baseClosing: number;
    conservativeClosing: number;
    optimisticClosing: number;
    safetyBuffer: number;
  }>;
}

export interface ExecutiveFinancialOverviewResult {
  generatedAt: string;
  mode: 'demo' | 'live';
  dataSourceMode: 'nine_tab_live' | 'workspace_ledger';
  selectedMonthKey: string;
  selectedRange: ExecutiveTimeRange;
  selectedDimension: CashSourceDimension;
  selectedScenario: ForecastScenarioPreset;
  scope: {
    entityFilter: string;
    entityLabel: string;
    isRestrictedScope: boolean;
    allowedEntityIds: string[];
    allowedDepartments: string[];
  };
  kpis: ExecutiveKpiCardData[];
  cashFlowBridge: CashFlowBridgeResult;
  historicalPerformance: HistoricalPerformancePoint[];
  cashSourceAnalysis: CashSourceAnalysisResult;
  healthMetrics: FinancialHealthMetricsResult;
  forecastTrajectory: ForecastTrajectorySummary;
  bctc: BctcAnalysisResult;
  insights: ExecutiveInsightItem[];
  dataQuality: {
    totalCount: number;
    highCount: number;
    mediumCount: number;
    issues: DataQualityIssue[];
    schemaDiagnostics: SheetSchemaDiagnostic[];
  };
}

// ---------------------------------------------------------------------------
// 5. RBAC Scope Helper (No Privilege Escalation on View Switch)
// ---------------------------------------------------------------------------

export function resolveRbacDataScope(params: {
  user: Pick<UserProfile, 'role' | 'active' | 'entityScopes' | 'departmentScopes'>;
  requestedEntityFilter: string;
  entities: LegalEntity[];
}): {
  effectiveEntityIds: string[];
  effectiveDepartments: string[];
  isRestrictedScope: boolean;
  canViewConsolidated: boolean;
} {
  const { user, requestedEntityFilter, entities } = params;
  const allIds = entities.map((e) => e.id);
  if (!user.active) {
    return {
      effectiveEntityIds: [],
      effectiveDepartments: [],
      isRestrictedScope: true,
      canViewConsolidated: false,
    };
  }

  const hasEntityRestrictions = user.entityScopes.length > 0;
  const hasDeptRestrictions = user.departmentScopes.length > 0;
  const allowedByRole = hasEntityRestrictions
    ? allIds.filter((id) => user.entityScopes.includes(id))
    : allIds;

  const canViewConsolidated =
    (user.role === 'admin' || user.role === 'finance') &&
    !hasEntityRestrictions &&
    !hasDeptRestrictions;

  let effectiveEntityIds = allowedByRole;
  if (requestedEntityFilter !== 'ALL') {
    effectiveEntityIds = allowedByRole.includes(requestedEntityFilter)
      ? [requestedEntityFilter]
      : [];
  }

  return {
    effectiveEntityIds,
    effectiveDepartments: user.departmentScopes,
    isRestrictedScope: hasEntityRestrictions || hasDeptRestrictions || !canViewConsolidated,
    canViewConsolidated,
  };
}

// ---------------------------------------------------------------------------
// 6. Pure Sub-Engines (Testable Independently in Unit & Integration Tests)
// ---------------------------------------------------------------------------

function shiftMonth(monthKey: string, deltaMonths: number): string {
  const [yStr, mStr] = monthKey.split('-');
  const d = new Date(Date.UTC(Number(yStr), Number(mStr) - 1 + deltaMonths, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

function getLastDayOfMonth(monthKey: string): number {
  const [yStr, mStr] = monthKey.split('-');
  return new Date(Date.UTC(Number(yStr), Number(mStr), 0)).getUTCDate();
}

function formatMonthShortVN(monthKey: string): string {
  const [y, m] = monthKey.split('-');
  return `T${Number(m)}/${y.slice(2)}`;
}

function diffCalendarDays(fromISO: string, toISO: string): number | null {
  if (!isValidIsoCalendarDate(fromISO) || !isValidIsoCalendarDate(toISO)) return null;
  const [y1, m1, d1] = fromISO.split('-').map(Number);
  const [y2, m2, d2] = toISO.split('-').map(Number);
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86_400_000);
}

/**
 * Chuẩn hóa MRR từ tiền mỗi kỳ và chu kỳ thu:
 * Hằng tháng (/1), Hằng quý (/3), Nửa năm (/6), Hằng năm (/12).
 */
export function normalizeRecurringContractMrr(
  periodicAmount: number | null | undefined,
  billingCycle: string | null | undefined,
): number | null {
  if (typeof periodicAmount !== 'number' || !Number.isFinite(periodicAmount) || periodicAmount <= 0) {
    return null;
  }
  const a = stripVietnameseDiacritics(billingCycle || '');
  if (!a) return null;
  if (a.includes('thang') || a === 'monthly' || a === 'month') return periodicAmount;
  if (a.includes('quy') || a === 'quarterly' || a === 'quarter') return periodicAmount / 3;
  if (a.includes('nua nam') || a.includes('6 thang') || a === 'semiannual') return periodicAmount / 6;
  if (a.includes('nam') || a === 'annual' || a === 'yearly') return periodicAmount / 12;
  return null;
}

/**
 * TEST 4 / Ca D: Kiểm định độc lập từng dòng BCTC tháng và tính các tỷ số kế toán.
 * - Chỉ chấp nhận khi O = "Khớp" VÀ kiểm định website đạt toàn bộ điều kiện.
 * - Trùng (Tháng, Pháp nhân) -> cách ly CẢ HAI (tất cả) dòng trùng.
 * - Mẫu số = 0 hoặc âm không hợp lệ -> trả về null ("Chưa đủ dữ liệu").
 * - KHÔNG cộng số dư bảng cân đối qua nhiều tháng.
 */
export function evaluateMonthlyBctcStatements(params: {
  statements: MonthlyFinancialStatementRecord[];
  entities: LegalEntity[];
  allowedEntityIds: string[];
  selectedMonthKey?: string | null;
}): BctcAnalysisResult {
  const { statements, entities, allowedEntityIds, selectedMonthKey } = params;
  const entityMap = new Map(entities.map((e) => [e.id, e]));
  const scoped = statements.filter(
    (s) => !s.entityId || allowedEntityIds.includes(s.entityId),
  );

  if (scoped.length === 0) {
    return {
      status: 'no_data',
      latestValidMonthKey: null,
      availableMonths: [],
      isMultiEntitySum: false,
      consolidationDisclaimer: '',
      entities: [],
      quarantined: [],
      summaryTotals: null,
    };
  }

  // Phát hiện trùng (monthKey, entityId) — cách ly TẤT CẢ dòng trùng
  const pairCounts = new Map<string, number>();
  for (const row of scoped) {
    if (row.monthKey && row.entityId) {
      const pairKey = `${row.monthKey}__${row.entityId}`;
      pairCounts.set(pairKey, (pairCounts.get(pairKey) ?? 0) + 1);
    }
  }

  const validRows: MonthlyFinancialStatementRecord[] = [];
  const quarantined: QuarantinedBctcRow[] = [];

  for (const row of scoped) {
    const reasons: string[] = [];
    const validMonth = /^\d{4}-\d{2}$/.test(row.monthKey);
    if (!validMonth) reasons.push(`Tháng báo cáo không hợp lệ ("${row.monthKey || 'trống'}").`);
    if (!row.entityId || !entityMap.has(row.entityId)) {
      reasons.push(`Pháp nhân không hợp lệ ("${row.entityRaw || 'trống'}").`);
    }
    if (row.monthKey && row.entityId && (pairCounts.get(`${row.monthKey}__${row.entityId}`) ?? 0) > 1) {
      reasons.push(`Trùng kỳ BCTC (${row.monthKey} · ${row.entityId}) — đã cách ly toàn bộ nhóm trùng.`);
    }
    if (stripVietnameseDiacritics(row.autoCheckStatus) !== 'khop') {
      reasons.push(`Cột Kiểm tra tự động chưa "Khớp" ("${row.autoCheckStatus || 'trống'}").`);
    }

    const reqNums: Array<[string, number | null]> = [
      ['Doanh thu thuần', row.netRevenue],
      ['Giá vốn', row.costOfGoodsSold],
      ['Lợi nhuận sau thuế', row.netProfit],
      ['EBIT', row.ebit],
      ['Lãi vay', row.interestExpense],
      ['Tài sản ngắn hạn', row.currentAssets],
      ['Tài sản dài hạn', row.nonCurrentAssets],
      ['Nợ ngắn hạn', row.currentLiabilities],
      ['Nợ dài hạn', row.nonCurrentLiabilities],
      ['Vốn chủ sở hữu', row.equity],
      ['Lưu chuyển tiền thuần HĐKD', row.operatingCashFlow],
      ['Chi mua tài sản cố định', row.capex],
    ];
    const missingFields = reqNums.filter(([, v]) => v === null || !Number.isFinite(v)).map(([k]) => k);
    if (missingFields.length > 0) {
      reasons.push(`Thiếu hoặc lỗi số liệu: ${missingFields.join(', ')}.`);
    }
    if (row.interestExpense !== null && row.interestExpense < 0) {
      reasons.push('Lãi vay (cột G) không được âm.');
    }
    if (row.capex !== null && row.capex < 0) {
      reasons.push('Chi mua tài sản cố định (cột N) không được âm.');
    }
    if (
      row.currentAssets !== null &&
      row.nonCurrentAssets !== null &&
      row.currentLiabilities !== null &&
      row.nonCurrentLiabilities !== null &&
      row.equity !== null
    ) {
      const totalAssets = row.currentAssets + row.nonCurrentAssets;
      const totalLiabAndEq = row.currentLiabilities + row.nonCurrentLiabilities + row.equity;
      if (Math.abs(totalAssets - totalLiabAndEq) > 1) {
        reasons.push(
          `Bảng cân đối kế toán không cân: Tổng tài sản (${totalAssets.toLocaleString('vi-VN')}) ≠ Tổng nguồn vốn (${totalLiabAndEq.toLocaleString('vi-VN')}).`,
        );
      }
    }

    if (reasons.length > 0) {
      quarantined.push({
        monthKey: row.monthKey,
        entityRaw: row.entityRaw || row.entityId || 'Chưa rõ',
        rowNumber: row.rowNumber,
        reasons,
      });
    } else {
      validRows.push(row);
    }
  }

  const availableMonths = Array.from(new Set(validRows.map((r) => r.monthKey))).sort().reverse();
  if (availableMonths.length === 0) {
    return {
      status: quarantined.length > 0 ? 'error' : 'no_data',
      latestValidMonthKey: null,
      availableMonths: [],
      isMultiEntitySum: false,
      consolidationDisclaimer: '',
      entities: [],
      quarantined,
      summaryTotals: null,
    };
  }

  const targetMonth =
    selectedMonthKey && availableMonths.includes(selectedMonthKey)
      ? selectedMonthKey
      : availableMonths[0];
  const prevMonthKey = shiftMonth(targetMonth, -1);

  const monthRows = validRows.filter((r) => r.monthKey === targetMonth);
  const prevMonthByEntity = new Map(
    validRows.filter((r) => r.monthKey === prevMonthKey).map((r) => [r.entityId, r]),
  );

  const entityResults: ValidatedEntityBctc[] = monthRows.map((row) => {
    const netRevenue = row.netRevenue!;
    const cogs = row.costOfGoodsSold!;
    const netProfit = row.netProfit!;
    const ebit = row.ebit!;
    const interest = row.interestExpense!;
    const currentAssets = row.currentAssets!;
    const nonCurrentAssets = row.nonCurrentAssets!;
    const currentLiabilities = row.currentLiabilities!;
    const nonCurrentLiabilities = row.nonCurrentLiabilities!;
    const equity = row.equity!;
    const ocf = row.operatingCashFlow!;
    const capex = row.capex!;

    const grossProfit = netRevenue - cogs;
    const grossMarginPct = netRevenue > 0 ? (grossProfit / netRevenue) * 100 : null;
    const netMarginPct = netRevenue > 0 ? (netProfit / netRevenue) * 100 : null;
    const freeCashFlow = ocf - capex;
    const totalAssets = currentAssets + nonCurrentAssets;
    const totalLiabilities = currentLiabilities + nonCurrentLiabilities;
    const currentRatio = currentLiabilities > 0 ? currentAssets / currentLiabilities : null;
    const interestCoverage = interest > 0 ? ebit / interest : null;
    const debtToEquity = equity > 0 ? totalLiabilities / equity : null;

    // ROA / ROE chỉ tính khi có tài sản/VCSH bình quân (có số dư cuối kỳ tháng trước)
    const prev = prevMonthByEntity.get(row.entityId);
    let roaPct: number | null = null;
    let roePct: number | null = null;
    let roaRoeNote = 'Chưa đủ dữ liệu bình quân 2 kỳ (thiếu BCTC tháng liền trước).';
    if (prev && prev.currentAssets !== null && prev.nonCurrentAssets !== null && prev.equity !== null) {
      const avgAssets = (prev.currentAssets + prev.nonCurrentAssets + totalAssets) / 2;
      const avgEquity = (prev.equity + equity) / 2;
      roaPct = avgAssets > 0 ? (netProfit / avgAssets) * 100 : null;
      roePct = avgEquity > 0 ? (netProfit / avgEquity) * 100 : null;
      roaRoeNote = `Tính theo LNST tháng ${targetMonth} trên bình quân Tài sản/VCSH (${prevMonthKey} & ${targetMonth}).`;
    }

    const ent = entityMap.get(row.entityId);
    return {
      monthKey: targetMonth,
      entityId: row.entityId,
      entityLabel: ent?.shortName ?? row.entityRaw ?? row.entityId,
      sourceDocument: row.sourceDocument || 'BCTC tháng',
      netRevenue,
      costOfGoodsSold: cogs,
      grossProfit,
      grossMarginPct,
      netProfit,
      netMarginPct,
      ebit,
      interestExpense: interest,
      interestCoverage,
      operatingCashFlow: ocf,
      capex,
      freeCashFlow,
      currentAssets,
      nonCurrentAssets,
      totalAssets,
      currentLiabilities,
      nonCurrentLiabilities,
      totalLiabilities,
      equity,
      currentRatio,
      debtToEquity,
      roaPct,
      roePct,
      roaRoeNote,
    };
  });

  const isMultiEntitySum = entityResults.length > 1;
  const sum = (fn: (r: ValidatedEntityBctc) => number) =>
    entityResults.reduce((acc, r) => acc + fn(r), 0);

  const sumNetRevenue = sum((r) => r.netRevenue);
  const sumGrossProfit = sum((r) => r.grossProfit);
  const sumNetProfit = sum((r) => r.netProfit);
  const sumFcf = sum((r) => r.freeCashFlow);
  const sumCurrentAssets = sum((r) => r.currentAssets);
  const sumNonCurrentAssets = sum((r) => r.nonCurrentAssets);
  const sumTotalAssets = sumCurrentAssets + sumNonCurrentAssets;
  const sumCurrentLiab = sum((r) => r.currentLiabilities);
  const sumNonCurrentLiab = sum((r) => r.nonCurrentLiabilities);
  const sumTotalLiab = sumCurrentLiab + sumNonCurrentLiab;
  const sumEquity = sum((r) => r.equity);
  const sumEbit = sum((r) => r.ebit);
  const sumInterest = sum((r) => r.interestExpense);

  // Chỉ tính ROA/ROE tổng nếu TẤT CẢ pháp nhân trong kỳ đều có kỳ trước để lấy bình quân
  const allHavePrev = entityResults.every((r) => prevMonthByEntity.has(r.entityId));
  let sumRoa: number | null = null;
  let sumRoe: number | null = null;
  if (allHavePrev && entityResults.length > 0) {
    let prevTotalAssets = 0;
    let prevTotalEquity = 0;
    for (const r of entityResults) {
      const p = prevMonthByEntity.get(r.entityId)!;
      prevTotalAssets += (p.currentAssets ?? 0) + (p.nonCurrentAssets ?? 0);
      prevTotalEquity += p.equity ?? 0;
    }
    const avgA = (prevTotalAssets + sumTotalAssets) / 2;
    const avgE = (prevTotalEquity + sumEquity) / 2;
    sumRoa = avgA > 0 ? (sumNetProfit / avgA) * 100 : null;
    sumRoe = avgE > 0 ? (sumNetProfit / avgE) * 100 : null;
  }

  return {
    status: quarantined.length > 0 ? 'unverified' : 'verified',
    latestValidMonthKey: targetMonth,
    availableMonths,
    isMultiEntitySum,
    consolidationDisclaimer: isMultiEntitySum
      ? 'Tổng cộng số liệu các pháp nhân trong cùng 1 tháng (chưa loại trừ giao dịch nội bộ — không tuyên bố là BCTC hợp nhất chuẩn kế toán).'
      : `BCTC độc lập kỳ ${targetMonth} của ${entityResults[0]?.entityLabel ?? ''}.`,
    entities: entityResults,
    quarantined,
    summaryTotals: {
      netRevenue: sumNetRevenue,
      grossProfit: sumGrossProfit,
      grossMarginPct: sumNetRevenue > 0 ? (sumGrossProfit / sumNetRevenue) * 100 : null,
      netProfit: sumNetProfit,
      netMarginPct: sumNetRevenue > 0 ? (sumNetProfit / sumNetRevenue) * 100 : null,
      freeCashFlow: sumFcf,
      totalAssets: sumTotalAssets,
      currentAssets: sumCurrentAssets,
      nonCurrentAssets: sumNonCurrentAssets,
      totalLiabilities: sumTotalLiab,
      currentLiabilities: sumCurrentLiab,
      nonCurrentLiabilities: sumNonCurrentLiab,
      equity: sumEquity,
      currentRatio: sumCurrentLiab > 0 ? sumCurrentAssets / sumCurrentLiab : null,
      interestCoverage: sumInterest > 0 ? sumEbit / sumInterest : null,
      debtToEquity: sumEquity > 0 ? sumTotalLiab / sumEquity : null,
      roaPct: sumRoa,
      roePct: sumRoe,
    },
  };
}

/**
 * TEST 1 / Ca A: Tính Cash Flow Bridge chống cộng trùng Ngân hàng ↔ Quỹ chi chung & tách bạch Ứng hộ.
 */
export function computeCashFlowBridgeFromNineTab(params: {
  monthKey: string;
  referenceDateISO: string;
  allowedEntityIds: string[];
  bankTransactions: NineTabBankTxRow[];
  cashBalances: NineTabCashBalanceRow[];
  fundJournal: NineTabFundJournalRow[];
  fundClosings: NineTabFundClosingRow[];
}): CashFlowBridgeResult {
  const {
    monthKey,
    referenceDateISO,
    allowedEntityIds,
    bankTransactions,
    cashBalances,
    fundJournal,
    fundClosings,
  } = params;

  const currentMonthKey = referenceDateISO.slice(0, 7);
  const currentDay = Number(referenceDateISO.slice(8, 10));
  const lastDay = getLastDayOfMonth(monthKey);
  const isPartialMonth = monthKey === currentMonthKey && currentDay < lastDay;

  const scopedBalances = cashBalances.filter(
    (b) => b.monthKey === monthKey && allowedEntityIds.includes(b.entityId),
  );
  const scopedFundClosings = fundClosings.filter(
    (f) => f.monthKey === monthKey && allowedEntityIds.includes(f.entityId),
  );
  const scopedBankTxs = bankTransactions.filter(
    (tx) => tx.date.startsWith(monthKey) && allowedEntityIds.includes(tx.entityId),
  );
  const scopedFundTxs = fundJournal.filter(
    (tx) => tx.date.startsWith(monthKey) && allowedEntityIds.includes(tx.entityId),
  );

  const discrepancyDrivers: string[] = [];

  // Kiểm tra đa tiền tệ
  const currencies = new Set(scopedBalances.map((b) => b.currency || 'VND'));
  const hasForeignCurrency = Array.from(currencies).some((c) => c !== 'VND');
  if (hasForeignCurrency) {
    discrepancyDrivers.push(
      `Phát hiện nhiều loại tiền tệ (${Array.from(currencies).join(', ')}) — không cộng gộp ngoại tệ vào VND khi chưa có tỷ giá quy đổi.`,
    );
  }

  const vndBalances = scopedBalances.filter((b) => (b.currency || 'VND') === 'VND');
  const hasMissingOpeningBank = vndBalances.some((b) => b.openingBalance === null);
  const hasMissingClosingBank = vndBalances.some((b) => b.closingBalance === null);
  if (hasMissingOpeningBank) {
    discrepancyDrivers.push('Một số tài khoản ngân hàng thiếu Số dư đầu kỳ (không tự mặc định 0).');
  }
  if (hasMissingClosingBank) {
    discrepancyDrivers.push('Một số tài khoản ngân hàng thiếu Số dư cuối kỳ theo sao kê.');
  }

  const openingBankCash =
    vndBalances.length > 0 && !hasMissingOpeningBank
      ? vndBalances.reduce((s, b) => s + (b.openingBalance ?? 0), 0)
      : null;
  const actualClosingBankCash =
    vndBalances.length > 0 && !hasMissingClosingBank
      ? vndBalances.reduce((s, b) => s + (b.closingBalance ?? 0), 0)
      : null;

  const openingFundCash =
    scopedFundClosings.length > 0 && scopedFundClosings.every((f) => f.openingBookCash !== null)
      ? scopedFundClosings.reduce((s, f) => s + (f.openingBookCash ?? 0), 0)
      : scopedFundClosings.length === 0
        ? 0
        : null;
  const actualClosingFundCash =
    scopedFundClosings.length > 0 && scopedFundClosings.every((f) => f.closingBookCash !== null)
      ? scopedFundClosings.reduce((s, f) => s + (f.closingBookCash ?? 0), 0)
      : scopedFundClosings.length === 0
        ? 0
        : null;

  // Thu thập các Khóa sao kê đối ứng đã được Quỹ ghi nhận nạp quỹ từ Ngân hàng
  const matchedFundCounterKeys = new Set<string>();
  for (const ftx of scopedFundTxs) {
    if (ftx.isEligible && ftx.counterStatementKey) {
      matchedFundCounterKeys.add(ftx.counterStatementKey.trim().toUpperCase());
    }
  }

  let operatingInflow = 0;
  let operatingOutflowBank = 0;
  let investingNet = 0;
  let financingNet = 0;
  let eliminatedBankToFundTransfer = 0;
  let quarantinedBankCount = 0;

  for (const tx of scopedBankTxs) {
    if (!tx.isEligible) {
      quarantinedBankCount += 1;
      continue;
    }
    const keyUpper = tx.statementKey.trim().toUpperCase();
    // Giao dịch luân chuyển nội bộ hoặc nạp quỹ đối ứng đã khớp -> LOẠI TRỪ khỏi dòng tiền ngoài!
    if (
      tx.cfoNatureApplied === 'internal_transfer' ||
      (tx.direction === 'outflow' && keyUpper && matchedFundCounterKeys.has(keyUpper))
    ) {
      if (tx.direction === 'outflow' && tx.amount !== null) {
        eliminatedBankToFundTransfer += Math.abs(tx.amount);
      }
      continue;
    }

    const signed = tx.verifiedSignedAmount ?? 0;
    if (tx.cfoNatureApplied === 'operating') {
      if (signed >= 0) operatingInflow += signed;
      else operatingOutflowBank += Math.abs(signed);
    } else if (tx.cfoNatureApplied === 'investing') {
      investingNet += signed;
    } else if (tx.cfoNatureApplied === 'financing') {
      financingNet += signed;
    }
  }

  // Dòng tiền chi ngoài từ Quỹ chi chung & theo dõi Ứng hộ tách bạch (KHÔNG trừ tiền công ty khi chưa hoàn ứng)
  let operatingOutflowFund = 0;
  let unreimbursedPersonalAdvance = 0;
  for (const ftx of scopedFundTxs) {
    if (!ftx.isEligible) continue;
    const typeAscii = stripVietnameseDiacritics(ftx.txType);
    const isTopUpFromBank =
      typeAscii.includes('nap quy') ||
      typeAscii.includes('chuyen tu ngan hang') ||
      (Boolean(ftx.counterStatementKey) && (ftx.fundCashDelta ?? 0) > 0);
    if (isTopUpFromBank) {
      // Đã là chuyển nội bộ Ngân hàng -> Quỹ, không tính là thu ngoài
      continue;
    }

    const isPersonalAdvance =
      typeAscii.includes('ung ho') ||
      ((ftx.personalAdvanceDelta ?? 0) !== 0 && (ftx.fundCashDelta ?? 0) === 0);
    if (isPersonalAdvance) {
      unreimbursedPersonalAdvance += ftx.personalAdvanceDelta ?? Math.abs(ftx.amount ?? 0);
      continue;
    }

    // Chi thực từ tiền quỹ (biến động tiền quỹ âm hoặc Chi ròng dương)
    if (ftx.fundCashDelta !== null && ftx.fundCashDelta < 0) {
      operatingOutflowFund += Math.abs(ftx.fundCashDelta);
    } else if (ftx.fundCashDelta !== null && ftx.fundCashDelta > 0) {
      // Hoàn tiền từ nhà cung cấp về quỹ -> giảm chi ngoài ròng
      operatingOutflowFund -= ftx.fundCashDelta;
    } else if (ftx.netExpense !== null && ftx.netExpense > 0) {
      operatingOutflowFund += ftx.netExpense;
    }
  }

  if (scopedFundClosings.length > 0) {
    const closingAdv = scopedFundClosings.reduce(
      (s, f) => s + (f.closingPersonalAdvance ?? 0),
      0,
    );
    if (closingAdv > 0) unreimbursedPersonalAdvance = closingAdv;
  }

  if (quarantinedBankCount > 0) {
    discrepancyDrivers.push(
      `Có ${quarantinedBankCount} giao dịch ngân hàng chưa đủ điều kiện hoặc bị cách ly (trùng khóa/thiếu kiểm soát CFO).`,
    );
  }

  const operatingNet = operatingInflow - operatingOutflowBank - operatingOutflowFund;
  const openingTotalCash =
    openingBankCash !== null && openingFundCash !== null
      ? openingBankCash + openingFundCash
      : null;
  const computedClosingCash =
    openingTotalCash !== null
      ? openingTotalCash + operatingNet + investingNet + financingNet
      : null;
  const actualClosingTotalCash =
    actualClosingBankCash !== null && actualClosingFundCash !== null
      ? actualClosingBankCash + actualClosingFundCash
      : null;

  // Không so sánh dòng tiền giữa tháng với số dư cuối tháng
  const isMidMonthComparisonBlocked = isPartialMonth && actualClosingTotalCash !== null;
  let varianceAmount: number | null = null;
  if (!isMidMonthComparisonBlocked && computedClosingCash !== null && actualClosingTotalCash !== null) {
    varianceAmount = actualClosingTotalCash - computedClosingCash;
    if (Math.abs(varianceAmount) > 1) {
      discrepancyDrivers.push(
        `Chênh lệch giữa Số dư thực tế (${actualClosingTotalCash.toLocaleString('vi-VN')} đ) và Số dư tính từ cầu dòng tiền (${computedClosingCash.toLocaleString('vi-VN')} đ) là ${varianceAmount.toLocaleString('vi-VN')} đ.`,
      );
    }
  } else if (isMidMonthComparisonBlocked) {
    discrepancyDrivers.push(
      `Tháng ${monthKey} đang ở giữa kỳ (ngày chốt ${referenceDateISO}) — không đối chiếu dòng tiền giữa tháng với số dư cuối tháng.`,
    );
  }

  let reconciliationStatus: FinancialOverviewDataStatus = 'no_data';
  let reconciliationLabel = 'Chưa có dữ liệu';
  if (openingTotalCash === null) {
    reconciliationStatus = 'no_data';
    reconciliationLabel = 'Thiếu số dư đầu kỳ';
  } else if (hasForeignCurrency) {
    reconciliationStatus = 'error';
    reconciliationLabel = 'Cảnh báo đa tiền tệ';
  } else if (isMidMonthComparisonBlocked) {
    reconciliationStatus = 'unverified';
    reconciliationLabel = 'Đang chạy giữa kỳ';
  } else if (actualClosingTotalCash === null) {
    reconciliationStatus = 'unverified';
    reconciliationLabel = 'Chưa có số dư cuối kỳ đối chiếu';
  } else if (varianceAmount !== null && Math.abs(varianceAmount) <= 1 && quarantinedBankCount === 0) {
    reconciliationStatus = 'verified';
    reconciliationLabel = 'Đã khớp Ngân hàng + Quỹ';
  } else {
    reconciliationStatus = 'error';
    reconciliationLabel = 'Lệch đối chiếu cầu dòng tiền';
  }

  const startVal = openingTotalCash ?? 0;
  const afterOp = startVal + operatingNet;
  const afterInv = afterOp + investingNet;
  const afterFin = afterInv + financingNet;

  const steps: CashFlowBridgeStep[] = [
    {
      id: 'opening',
      label: 'Tiền đầu kỳ',
      amount: startVal,
      base: 0,
      delta: startVal,
      tone: 'balance',
      detail: `Ngân hàng + Quỹ chi chung đầu kỳ ${formatMonthShortVN(monthKey)}`,
    },
    {
      id: 'operating',
      label: 'Hoạt động KD',
      amount: operatingNet,
      base: operatingNet >= 0 ? startVal : afterOp,
      delta: Math.abs(operatingNet),
      tone: operatingNet >= 0 ? 'positive' : 'negative',
      detail: `Thu ${operatingInflow.toLocaleString('vi-VN')} − Chi NH ${operatingOutflowBank.toLocaleString('vi-VN')} − Chi Quỹ ${operatingOutflowFund.toLocaleString('vi-VN')}`,
    },
    {
      id: 'investing',
      label: 'Đầu tư',
      amount: investingNet,
      base: investingNet >= 0 ? afterOp : afterInv,
      delta: Math.abs(investingNet),
      tone: investingNet >= 0 ? 'positive' : 'negative',
      detail: 'Dòng tiền hoạt động đầu tư ròng đã xác minh',
    },
    {
      id: 'financing',
      label: 'Tài trợ',
      amount: financingNet,
      base: financingNet >= 0 ? afterInv : afterFin,
      delta: Math.abs(financingNet),
      tone: financingNet >= 0 ? 'positive' : 'negative',
      detail: 'Vay, trả nợ gốc, cổ tức hoặc góp vốn',
    },
    {
      id: 'closing',
      label: 'Tiền cuối kỳ',
      amount: afterFin,
      base: 0,
      delta: afterFin,
      tone: 'balance',
      detail:
        actualClosingTotalCash !== null
          ? `Số dư thực tế NH + Quỹ: ${actualClosingTotalCash.toLocaleString('vi-VN')} đ`
          : 'Số dư cuối kỳ ước tính từ cầu dòng tiền',
    },
  ];

  return {
    monthKey,
    periodLabel: formatMonthShortVN(monthKey),
    isPartialMonth,
    isMidMonthComparisonBlocked,
    openingBankCash,
    openingFundCash,
    openingTotalCash,
    operatingInflow,
    operatingOutflowBank,
    operatingOutflowFund,
    eliminatedBankToFundTransfer,
    operatingNet,
    investingNet,
    financingNet,
    computedClosingCash,
    actualClosingBankCash,
    actualClosingFundCash,
    actualClosingTotalCash,
    varianceAmount,
    unreimbursedPersonalAdvance,
    reconciliationStatus,
    reconciliationLabel,
    discrepancyDrivers,
    steps,
  };
}

/**
 * TEST 2 / Ca B: Phân bổ đa hợp đồng trên cùng 1 giao dịch sao kê, chống vượt mức và đưa phần dư vào "Chưa ghép".
 */
export function computeCashSourceAnalysis(params: {
  dimension: CashSourceDimension;
  monthKey: string;
  prevMonthKey: string;
  bankInflows: Array<{
    statementKey: string;
    date: string;
    entityId: string;
    amount: number; // dương = thu, âm = hoàn trả khách hàng
    isRefund?: boolean;
  }>;
  receiptAllocations: Array<{
    statementKey: string;
    date: string;
    entityId: string;
    contractCode: string;
    amount: number;
    rowNumber?: number;
  }>;
  contractsByCode: Map<
    string,
    {
      contractCode: string;
      customerCode: string;
      customerName: string;
      entityId: string;
      contractType: 'recurring' | 'project';
      serviceGroup: string;
      serviceDetail: string;
    }
  >;
  entitiesById: Map<string, LegalEntity>;
}): CashSourceAnalysisResult {
  const {
    dimension,
    monthKey,
    prevMonthKey,
    bankInflows,
    receiptAllocations,
    contractsByCode,
    entitiesById,
  } = params;

  const evaluateMonth = (targetMonth: string) => {
    const txs = bankInflows.filter((t) => t.date.startsWith(targetMonth));
    const allocsByKey = new Map<
      string,
      Array<{
        statementKey: string;
        date: string;
        entityId: string;
        contractCode: string;
        amount: number;
        rowNumber?: number;
      }>
    >();

    for (const a of receiptAllocations) {
      const k = a.statementKey.trim().toUpperCase();
      if (!k) continue;
      const list = allocsByKey.get(k) ?? [];
      list.push(a);
      allocsByKey.set(k, list);
    }

    const bucketMap = new Map<
      string,
      {
        key: string;
        label: string;
        grossAmount: number;
        refundAmount: number;
        netAmount: number;
        allocationCount: number;
        isUnallocatedBucket?: boolean;
        linkedStatements: CashSourceBucket['linkedStatements'];
      }
    >();
    const overAllocatedStatements: OverAllocatedStatementFlag[] = [];
    let totalGrossInflow = 0;
    let totalRefunds = 0;
    let unallocatedCashAmount = 0;

    const addBucketAmount = (
      key: string,
      label: string,
      signedAmount: number,
      meta: {
        statementKey: string;
        date: string;
        contractCode: string;
        customerName: string;
        entityId: string;
      },
      isUnallocated = false,
    ) => {
      const cur = bucketMap.get(key) ?? {
        key,
        label,
        grossAmount: 0,
        refundAmount: 0,
        netAmount: 0,
        allocationCount: 0,
        isUnallocatedBucket: isUnallocated,
        linkedStatements: [],
      };
      if (signedAmount >= 0) {
        cur.grossAmount += signedAmount;
      } else {
        cur.refundAmount += Math.abs(signedAmount);
      }
      cur.netAmount += signedAmount;
      cur.allocationCount += 1;
      cur.linkedStatements.push({ ...meta, amount: signedAmount });
      bucketMap.set(key, cur);
    };

    const resolveDimensionBucket = (
      contractCode: string,
      fallbackEntityId: string,
    ): { key: string; label: string; customerName: string } => {
      const c = contractsByCode.get(contractCode.trim().toUpperCase());
      if (!c) {
        if (dimension === 'entity') {
          const ent = entitiesById.get(fallbackEntityId);
          return {
            key: fallbackEntityId || 'UNKNOWN_ENTITY',
            label: ent?.shortName ?? (fallbackEntityId || 'Chưa rõ pháp nhân'),
            customerName: 'Chưa ghép hợp đồng',
          };
        }
        return { key: '__UNALLOCATED__', label: 'Chưa ghép', customerName: 'Chưa ghép hợp đồng' };
      }

      if (dimension === 'service_group') {
        const g = c.serviceGroup.trim() || 'Chưa phân nhóm dịch vụ';
        return { key: `sg:${g}`, label: g, customerName: c.customerName };
      }
      if (dimension === 'service_detail') {
        const d = c.serviceDetail.trim() || 'Chưa rõ dịch vụ chi tiết';
        return { key: `sd:${d}`, label: d, customerName: c.customerName };
      }
      if (dimension === 'contract_type') {
        return c.contractType === 'recurring'
          ? { key: 'ct:recurring', label: 'Hợp đồng định kỳ', customerName: c.customerName }
          : { key: 'ct:project', label: 'Hợp đồng theo dự án', customerName: c.customerName };
      }
      if (dimension === 'customer') {
        const code = c.customerCode.trim() || 'Chưa rõ mã KH';
        const label = c.customerCode.trim()
          ? `${c.customerCode.trim()} · ${c.customerName}`
          : `Chưa rõ mã KH · ${c.customerName}`;
        return { key: `kh:${code.toUpperCase()}`, label, customerName: c.customerName };
      }
      const ent = entitiesById.get(c.entityId);
      return {
        key: `ent:${c.entityId}`,
        label: ent?.shortName ?? c.entityId,
        customerName: c.customerName,
      };
    };

    for (const tx of txs) {
      if (tx.amount >= 0) totalGrossInflow += tx.amount;
      else totalRefunds += Math.abs(tx.amount);

      const keyUpper = tx.statementKey.trim().toUpperCase();
      const allocs = keyUpper ? allocsByKey.get(keyUpper) ?? [] : [];

      if (allocs.length === 0) {
        if (tx.amount > 0) unallocatedCashAmount += tx.amount;
        const label =
          dimension === 'entity'
            ? entitiesById.get(tx.entityId)?.shortName ?? 'Chưa ghép'
            : 'Chưa ghép';
        const bucketKey = dimension === 'entity' ? `ent:${tx.entityId}` : '__UNALLOCATED__';
        addBucketAmount(
          bucketKey,
          label,
          tx.amount,
          {
            statementKey: tx.statementKey,
            date: tx.date,
            contractCode: 'Chưa ghép',
            customerName: 'Chưa ghép hợp đồng',
            entityId: tx.entityId,
          },
          dimension !== 'entity',
        );
        continue;
      }

      // Kiểm tra phân bổ vượt giá trị giao dịch ngân hàng gốc
      const txAbs = Math.abs(tx.amount);
      const declaredTotal = allocs.reduce((s, a) => s + Math.abs(a.amount), 0);

      if (declaredTotal > txAbs + 1) {
        // CÁCH LY lỗi phân bổ vượt mức — tổng nguồn thu KHÔNG được vượt tiền thật từ ngân hàng!
        overAllocatedStatements.push({
          statementKey: tx.statementKey,
          bankAmount: txAbs,
          declaredAllocatedTotal: declaredTotal,
          excessAmount: declaredTotal - txAbs,
          entityId: tx.entityId,
          allocations: allocs.map((a) => ({
            contractCode: a.contractCode,
            amount: a.amount,
            rowNumber: a.rowNumber,
          })),
        });
        if (tx.amount > 0) unallocatedCashAmount += tx.amount;
        addBucketAmount(
          '__UNALLOCATED__',
          'Chưa ghép (Cách ly vượt phân bổ)',
          tx.amount,
          {
            statementKey: tx.statementKey,
            date: tx.date,
            contractCode: 'Vượt phân bổ',
            customerName: 'Cách ly kiểm tra lại phân bổ',
            entityId: tx.entityId,
          },
          true,
        );
        continue;
      }

      // Phân bổ hợp lệ (có thể nhiều hợp đồng trên 1 giao dịch sao kê)
      const signMultiplier = tx.amount < 0 ? -1 : 1;
      let usedAbs = 0;
      for (const a of allocs) {
        const appliedSigned = Math.abs(a.amount) * signMultiplier;
        usedAbs += Math.abs(a.amount);
        const dim = resolveDimensionBucket(a.contractCode, tx.entityId);
        addBucketAmount(
          dim.key,
          dim.label,
          appliedSigned,
          {
            statementKey: tx.statementKey,
            date: tx.date,
            contractCode: a.contractCode,
            customerName: dim.customerName,
            entityId: tx.entityId,
          },
          dim.key === '__UNALLOCATED__',
        );
      }

      const remainderAbs = txAbs - usedAbs;
      if (remainderAbs > 1) {
        const remainderSigned = remainderAbs * signMultiplier;
        if (remainderSigned > 0) unallocatedCashAmount += remainderSigned;
        addBucketAmount(
          '__UNALLOCATED__',
          'Chưa ghép',
          remainderSigned,
          {
            statementKey: tx.statementKey,
            date: tx.date,
            contractCode: 'Phần dư chưa phân bổ',
            customerName: 'Chưa ghép hợp đồng',
            entityId: tx.entityId,
          },
          true,
        );
      }
    }

    const totalNetInflow = totalGrossInflow - totalRefunds;
    return {
      bucketMap,
      overAllocatedStatements,
      totalGrossInflow,
      totalRefunds,
      totalNetInflow,
      unallocatedCashAmount,
    };
  };

  const cur = evaluateMonth(monthKey);
  const prev = evaluateMonth(prevMonthKey);

  const hasNegativeNetBucket = Array.from(cur.bucketMap.values()).some((b) => b.netAmount < 0);
  const chartMode: 'donut' | 'bar_fallback' =
    hasNegativeNetBucket || cur.totalNetInflow <= 0 ? 'bar_fallback' : 'donut';

  const denom = Math.abs(cur.totalNetInflow);
  const buckets: CashSourceBucket[] = Array.from(cur.bucketMap.values())
    .map((b) => {
      const prevB = prev.bucketMap.get(b.key);
      const previousNetAmount = prevB ? prevB.netAmount : null;
      const deltaPct =
        previousNetAmount !== null && previousNetAmount > 0
          ? ((b.netAmount - previousNetAmount) / previousNetAmount) * 100
          : null;
      return {
        ...b,
        sharePct: denom > 0 ? (b.netAmount / denom) * 100 : 0,
        previousNetAmount,
        deltaPct,
      };
    })
    .sort((a, b) => {
      if (a.isUnallocatedBucket && !b.isUnallocatedBucket) return 1;
      if (!a.isUnallocatedBucket && b.isUnallocatedBucket) return -1;
      return b.netAmount - a.netAmount;
    });

  return {
    dimension,
    chartMode,
    chartModeReason:
      chartMode === 'bar_fallback'
        ? 'Phát sinh hoàn trả làm nhóm nguồn thu có giá trị ròng âm/không dương — tự chuyển sang biểu đồ cột Thu gộp / Hoàn trả / Thu ròng.'
        : undefined,
    totalGrossInflow: cur.totalGrossInflow,
    totalRefunds: cur.totalRefunds,
    totalNetInflow: cur.totalNetInflow,
    unallocatedCashAmount: cur.unallocatedCashAmount,
    overAllocatedStatements: cur.overAllocatedStatements,
    buckets,
  };
}

/**
 * TEST 3 / Ca C: Tính Recurring Coverage (MRR / Chi phí cố định tháng)
 * - Không mặc định mọi chi phí định kỳ là chi phí cố định.
 * - Khi còn chi phí Hỗn hợp chưa tách hoặc Chưa phân loại -> trả về null ("Chưa đủ dữ liệu") nhưng vẫn báo tổng cố định đã xác minh.
 */
export function evaluateRecurringCoverage(params: {
  mrr: number | null;
  expensesInMonth: Array<{
    code: string;
    costNature: ExpenseCostNatureNormalized;
    amount: number | null;
  }>;
  basisLabel: string;
}): {
  monthlyFixedCosts: number | null;
  verifiedFixedSubtotal: number;
  hasUnsplitMixedOrUnclassifiedExpenses: boolean;
  recurringCoverageRatio: number | null;
  recurringCoverageShortfall: number | null;
  basisNote: string;
} {
  const { mrr, expensesInMonth, basisLabel } = params;
  let verifiedFixedSubtotal = 0;
  let unsplitCount = 0;

  for (const exp of expensesInMonth) {
    if (exp.costNature === 'not_applicable') continue;
    if (exp.costNature === 'mixed' || exp.costNature === 'unclassified') {
      unsplitCount += 1;
      continue;
    }
    if (exp.costNature === 'fixed' && exp.amount !== null && exp.amount > 0) {
      verifiedFixedSubtotal += exp.amount;
    }
  }

  const hasUnsplit = unsplitCount > 0;
  if (hasUnsplit) {
    return {
      monthlyFixedCosts: null,
      verifiedFixedSubtotal,
      hasUnsplitMixedOrUnclassifiedExpenses: true,
      recurringCoverageRatio: null,
      recurringCoverageShortfall: null,
      basisNote: `Chưa đủ dữ liệu (${unsplitCount} khoản chi Hỗn hợp/Chưa phân loại chưa tách phần Cố định · Cố định đã xác minh: ${verifiedFixedSubtotal.toLocaleString('vi-VN')} đ · ${basisLabel}).`,
    };
  }

  if (verifiedFixedSubtotal <= 0 || mrr === null) {
    return {
      monthlyFixedCosts: verifiedFixedSubtotal > 0 ? verifiedFixedSubtotal : null,
      verifiedFixedSubtotal,
      hasUnsplitMixedOrUnclassifiedExpenses: false,
      recurringCoverageRatio: null,
      recurringCoverageShortfall: null,
      basisNote:
        verifiedFixedSubtotal <= 0
          ? `Chưa có chi phí cố định hợp lệ trong kỳ (${basisLabel}).`
          : `Chưa đủ dữ liệu MRR để tính Recurring Coverage (${basisLabel}).`,
    };
  }

  return {
    monthlyFixedCosts: verifiedFixedSubtotal,
    verifiedFixedSubtotal,
    hasUnsplitMixedOrUnclassifiedExpenses: false,
    recurringCoverageRatio: mrr / verifiedFixedSubtotal,
    recurringCoverageShortfall: Math.max(0, verifiedFixedSubtotal - mrr),
    basisNote: `Cơ sở tính: ${basisLabel} (chỉ tính khoản có tính chất Cố định).`,
  };
}

/**
 * Renewal Risk: 3 nhóm KHÔNG chồng lấn 0–30, 31–60, 61–90 ngày.
 */
export function computeRenewalRiskBuckets(params: {
  contracts: Array<{
    contractCode: string;
    customerName: string;
    entityId: string;
    contractType: 'recurring' | 'project';
    endDate: string;
    periodicAmount: number | null;
    billingCycle: string;
    renewalStatus: string;
    contractStatus: string;
  }>;
  referenceDateISO: string;
}): RenewalRiskBucket[] {
  const { contracts, referenceDateISO } = params;
  const buckets: Record<'0_30' | '31_60' | '61_90', RenewalRiskBucket> = {
    '0_30': { bucket: '0_30', label: '0 – 30 ngày', contractCount: 0, atRiskMrr: 0, contracts: [] },
    '31_60': { bucket: '31_60', label: '31 – 60 ngày', contractCount: 0, atRiskMrr: 0, contracts: [] },
    '61_90': { bucket: '61_90', label: '61 – 90 ngày', contractCount: 0, atRiskMrr: 0, contracts: [] },
  };

  for (const c of contracts) {
    if (c.contractType !== 'recurring') continue;
    const statusAscii = stripVietnameseDiacritics(c.contractStatus);
    if (statusAscii.includes('huy') || statusAscii.includes('thanh ly') || statusAscii.includes('het han')) {
      continue;
    }
    const renewAscii = stripVietnameseDiacritics(c.renewalStatus);
    if (renewAscii.includes('da gia han') || renewAscii.includes('da ky gia han')) continue;

    const days = diffCalendarDays(referenceDateISO, c.endDate);
    if (days === null || days < 0 || days > 90) continue;

    const mrr = normalizeRecurringContractMrr(c.periodicAmount, c.billingCycle) ?? 0;
    const targetKey: '0_30' | '31_60' | '61_90' =
      days <= 30 ? '0_30' : days <= 60 ? '31_60' : '61_90';

    buckets[targetKey].contractCount += 1;
    buckets[targetKey].atRiskMrr += mrr;
    buckets[targetKey].contracts.push({
      contractCode: c.contractCode,
      customerName: c.customerName,
      entityId: c.entityId,
      endDate: c.endDate,
      daysRemaining: days,
      mrr,
      renewalStatus: c.renewalStatus || 'Chưa xác nhận gia hạn',
    });
  }

  return [buckets['0_30'], buckets['31_60'], buckets['61_90']];
}

// ---------------------------------------------------------------------------
// 7. Master Executive Financial Overview Engine
// ---------------------------------------------------------------------------

export interface ComputeExecutiveOverviewParams {
  mode: 'demo' | 'live';
  user: UserProfile;
  entities: LegalEntity[];
  entityFilter: string;
  referenceDateISO: string;
  selectedMonthKey?: string;
  selectedRange?: ExecutiveTimeRange;
  customStartMonth?: string;
  customEndMonth?: string;
  selectedDimension?: CashSourceDimension;
  selectedScenario?: ForecastScenarioPreset;
  /** Nguồn 9 tab đọc trực tiếp từ 3 Google Sheets nâng cấp (nếu đã đồng bộ thành công) */
  nineTabBundle?: NineTabReadOnlyBundle | null;
  /** Dữ liệu sổ cái hiện có của workspace (dùng song hành / chế độ workspace hoặc Demo) */
  contracts: ContractRecord[];
  expenses: ExpenseRecord[];
  bankAccounts: BankAccountRecord[];
  bankStatementCheckpoints: BankStatementCheckpoint[];
  transactions: TransactionRecord[];
  receiptAllocations: ReceiptAllocationRecord[];
  investments: InvestmentRecord[];
  cfoAnalytics: CfoMasterAnalyticsResult;
  cfoSafetyBufferAmount: number;
  /** BCTC tháng (Demo mode truyền DEMO_MONTHLY_BCTC; Live mode CHỈ nhận từ nineTabBundle — tuyệt đối không trộn Demo) */
  monthlyBctcRecords?: MonthlyFinancialStatementRecord[];
}

function formatCompactMoneyVN(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return 'Chưa đủ dữ liệu';
  const abs = Math.abs(value);
  const sign = value < 0 ? '-' : '';
  if (abs >= 1_000_000_000) return `${sign}${(abs / 1_000_000_000).toFixed(2)} tỷ`;
  if (abs >= 1_000_000) return `${sign}${(abs / 1_000_000).toFixed(1)} tr`;
  return `${sign}${Math.round(abs).toLocaleString('vi-VN')} đ`;
}

export function computeExecutiveFinancialOverview(
  params: ComputeExecutiveOverviewParams,
): ExecutiveFinancialOverviewResult {
  const {
    mode,
    user,
    entities,
    entityFilter,
    referenceDateISO,
    selectedRange = '6m',
    customStartMonth,
    customEndMonth,
    selectedDimension = 'service_group',
    selectedScenario = 'base',
    nineTabBundle,
    contracts,
    expenses,
    bankAccounts,
    bankStatementCheckpoints,
    transactions,
    receiptAllocations,
    cfoAnalytics,
    cfoSafetyBufferAmount,
    monthlyBctcRecords,
  } = params;

  const rbac = resolveRbacDataScope({
    user,
    requestedEntityFilter: entityFilter,
    entities,
  });

  const entitiesById = new Map(entities.map((e) => [e.id, e]));
  const selectedMonthKey =
    params.selectedMonthKey && /^\d{4}-\d{2}$/.test(params.selectedMonthKey)
      ? params.selectedMonthKey
      : referenceDateISO.slice(0, 7);
  const prevMonthKey = shiftMonth(selectedMonthKey, -1);

  const entityLabel =
    entityFilter !== 'ALL'
      ? entitiesById.get(entityFilter)?.shortName ?? entityFilter
      : rbac.isRestrictedScope
        ? rbac.effectiveEntityIds.map((id) => entitiesById.get(id)?.shortName ?? id).join(', ') ||
          'Không có phạm vi'
        : 'Hợp nhất KNA Group';

  // Chọn nguồn dữ liệu: nếu có nineTabBundle với dữ liệu live (bankTransactions hoặc contracts hoặc cashBalances), dùng 9-tab engine!
  // LƯU Ý: TUYỆT ĐỐI không bao giờ trộn DEMO_MONTHLY_BCTC vào Live Mode!
  const hasNineTabLive =
    mode === 'live' &&
    Boolean(nineTabBundle) &&
    ((nineTabBundle?.bankTransactions.length ?? 0) > 0 ||
      (nineTabBundle?.contracts.length ?? 0) > 0 ||
      (nineTabBundle?.cashBalances.length ?? 0) > 0 ||
      (nineTabBundle?.monthlyBctc.length ?? 0) > 0);

  const dataSourceMode: 'nine_tab_live' | 'workspace_ledger' = hasNineTabLive
    ? 'nine_tab_live'
    : 'workspace_ledger';

  const issues: DataQualityIssue[] = [];
  const schemaDiagnostics: SheetSchemaDiagnostic[] = [];
  if (nineTabBundle && mode === 'live') {
    issues.push(...nineTabBundle.rowIssues);
    schemaDiagnostics.push(...nineTabBundle.schemaDiagnostics);
  }

  // Chuẩn hóa lớp dữ liệu trung gian theo đúng RBAC scope
  const deptAllowed = (dept: string) => {
    if (rbac.effectiveDepartments.length === 0) return true;
    const a = stripVietnameseDiacritics(dept);
    return rbac.effectiveDepartments.some((d) => stripVietnameseDiacritics(d) === a);
  };

  const scopedWorkspaceContracts = contracts.filter(
    (c) =>
      c.syncStatus !== 'source_removed' &&
      rbac.effectiveEntityIds.includes(c.entityId) &&
      deptAllowed(c.department),
  );
  const scopedWorkspaceExpenses = expenses.filter(
    (e) =>
      e.syncStatus !== 'source_removed' &&
      e.status !== 'rejected' &&
      rbac.effectiveEntityIds.includes(e.entityId) &&
      deptAllowed(e.department),
  );
  const scopedWorkspaceTxs = transactions.filter(
    (t) =>
      t.syncStatus !== 'source_removed' &&
      rbac.effectiveEntityIds.includes(t.entityId) &&
      t.date <= referenceDateISO,
  );

  // 1) Hợp đồng chuẩn hóa (tách riêng Mã KH, Nhóm dịch vụ, Dịch vụ chi tiết, Loại HĐ)
  const normalizedContracts = hasNineTabLive
    ? nineTabBundle!.contracts.filter(
        (c) => rbac.effectiveEntityIds.includes(c.entityId) && (!c.department || deptAllowed(c.department)),
      )
    : scopedWorkspaceContracts.map<NineTabContractRow>((c, idx) => ({
        rowNumber: idx + 1,
        contractCode: c.code,
        customerCode: c.customerCode ?? '',
        customerName: c.counterparty,
        entityId: c.entityId,
        contractType: c.contractType === 'recurring' ? 'recurring' : 'project',
        owner: c.owner ?? '',
        collectionOwner: c.collectionOwner ?? c.owner ?? '',
        department: c.department,
        serviceGroup: c.serviceGroup ?? '',
        serviceDetail: c.serviceDetail ?? '',
        renewalStatus: c.renewalStatus ?? '',
        effectiveDate: c.effectiveDate ?? c.installments[0]?.dueDate ?? '',
        endDate: c.endDate ?? c.installments[c.installments.length - 1]?.dueDate ?? '',
        totalValue: c.totalValue,
        periodicAmount:
          c.periodicAmount ??
          (c.contractType === 'recurring' ? c.installments[0]?.expectedAmount ?? null : null),
        billingCycle:
          c.billingCycle ?? (c.contractType === 'recurring' ? 'Hằng tháng' : ''),
        commitmentPeriods: c.commitmentPeriods ?? c.installments.length,
        confirmedArRemaining: null,
        overdueAr: null,
        contractStatus: c.contractStatus ?? 'Đang hiệu lực',
        cfoControlStatus: c.cfoControlStatus ?? 'Đủ điều kiện',
        contractLockKey: c.contractLockKey ?? c.code,
      }));

  const contractsByCode = new Map(
    normalizedContracts.map((c) => [
      c.contractCode.trim().toUpperCase(),
      {
        contractCode: c.contractCode,
        customerCode: c.customerCode,
        customerName: c.customerName,
        entityId: c.entityId,
        contractType: c.contractType,
        serviceGroup: c.serviceGroup,
        serviceDetail: c.serviceDetail,
      },
    ]),
  );

  // 2) Cash Flow Bridge + Chuỗi lịch sử tháng
  let cashFlowBridge: CashFlowBridgeResult;
  const monthlySeriesMap = new Map<string, { inflow: number; outflow: number }>();

  // Helper xác định danh sách tháng trong khoảng chọn
  const rangeMonthKeys: string[] = [];
  if (selectedRange === 'custom' && customStartMonth && customEndMonth && customStartMonth <= customEndMonth) {
    let cursor = customStartMonth;
    let guard = 0;
    while (cursor <= customEndMonth && guard < 24) {
      rangeMonthKeys.push(cursor);
      cursor = shiftMonth(cursor, 1);
      guard += 1;
    }
  } else if (selectedRange === 'ytd') {
    const year = selectedMonthKey.slice(0, 4);
    const maxM = Number(selectedMonthKey.slice(5, 7));
    for (let m = 1; m <= maxM; m += 1) {
      rangeMonthKeys.push(`${year}-${String(m).padStart(2, '0')}`);
    }
  } else {
    const count = selectedRange === '3m' ? 3 : selectedRange === '12m' ? 12 : 6;
    for (let i = count - 1; i >= 0; i -= 1) {
      rangeMonthKeys.push(shiftMonth(selectedMonthKey, -i));
    }
  }

  // Luôn bao gồm 3 tháng hoàn thành gần nhất để tính Cash Runway
  const completedMonthsForRunwayCandidates = [
    shiftMonth(selectedMonthKey, -3),
    shiftMonth(selectedMonthKey, -2),
    shiftMonth(selectedMonthKey, -1),
  ];
  const allNeededMonths = new Set([...rangeMonthKeys, ...completedMonthsForRunwayCandidates, selectedMonthKey, prevMonthKey]);
  for (const mk of allNeededMonths) {
    monthlySeriesMap.set(mk, { inflow: 0, outflow: 0 });
  }

  if (hasNineTabLive) {
    cashFlowBridge = computeCashFlowBridgeFromNineTab({
      monthKey: selectedMonthKey,
      referenceDateISO,
      allowedEntityIds: rbac.effectiveEntityIds,
      bankTransactions: nineTabBundle!.bankTransactions,
      cashBalances: nineTabBundle!.cashBalances,
      fundJournal: nineTabBundle!.fundJournal,
      fundClosings: nineTabBundle!.fundClosings,
    });

    for (const mk of allNeededMonths) {
      const mBridge = computeCashFlowBridgeFromNineTab({
        monthKey: mk,
        referenceDateISO,
        allowedEntityIds: rbac.effectiveEntityIds,
        bankTransactions: nineTabBundle!.bankTransactions,
        cashBalances: nineTabBundle!.cashBalances,
        fundJournal: nineTabBundle!.fundJournal,
        fundClosings: nineTabBundle!.fundClosings,
      });
      const inflow =
        mBridge.operatingInflow +
        Math.max(0, mBridge.investingNet) +
        Math.max(0, mBridge.financingNet);
      const outflow =
        mBridge.operatingOutflowBank +
        mBridge.operatingOutflowFund +
        Math.max(0, -mBridge.investingNet) +
        Math.max(0, -mBridge.financingNet);
      monthlySeriesMap.set(mk, { inflow, outflow });
    }
  } else {
    // Tổng hợp từ sổ giao dịch workspace (Demo hoặc Live chưa nối 3 file mở rộng)
    const scopedAccounts = bankAccounts.filter((a) => rbac.effectiveEntityIds.includes(a.entityId));
    const openingBankCash =
      scopedAccounts.length > 0
        ? scopedAccounts.reduce((s, a) => s + a.openingBalance, 0)
        : null;
    const sharedFundClosing = cfoAnalytics.liquidity.standardized.sharedFundActualCash ?? 0;

    let opIn = 0;
    let opOut = 0;
    let invNet = 0;
    let finNet = 0;

    for (const tx of scopedWorkspaceTxs) {
      if (tx.flowGroup === 'internal_transfer') continue;
      const mk = tx.date.slice(0, 7);
      const bucket = monthlySeriesMap.get(mk);
      if (bucket) {
        if (tx.direction === 'inflow') bucket.inflow += tx.amount;
        else bucket.outflow += tx.amount;
      }
      if (mk !== selectedMonthKey) continue;
      if (tx.flowGroup === 'other_finance' || tx.investmentId) {
        if (tx.investmentId) {
          invNet += tx.direction === 'inflow' ? tx.amount : -tx.amount;
        } else {
          finNet += tx.direction === 'inflow' ? tx.amount : -tx.amount;
        }
      } else {
        if (tx.direction === 'inflow') opIn += tx.amount;
        else opOut += tx.amount;
      }
    }

    const opNet = opIn - opOut;
    const computedClose =
      openingBankCash !== null ? openingBankCash + opNet + invNet + finNet : null;
    const monthCheckpoints = bankStatementCheckpoints.filter(
      (cp) => cp.monthKey === selectedMonthKey && rbac.effectiveEntityIds.includes(cp.entityId),
    );
    const hasAllCheckpoints =
      scopedAccounts.length > 0 && monthCheckpoints.length >= scopedAccounts.length;
    const actualClosingBankCash = hasAllCheckpoints
      ? monthCheckpoints.reduce((s, cp) => s + cp.bankClosingBalance, 0)
      : null;

    const currentDay = Number(referenceDateISO.slice(8, 10));
    const isPartialMonth =
      selectedMonthKey === referenceDateISO.slice(0, 7) &&
      currentDay < getLastDayOfMonth(selectedMonthKey);
    const isMidMonthComparisonBlocked = isPartialMonth && actualClosingBankCash !== null;
    const varianceAmount =
      !isMidMonthComparisonBlocked && computedClose !== null && actualClosingBankCash !== null
        ? actualClosingBankCash - computedClose
        : null;

    const startVal = openingBankCash ?? 0;
    const afterOp = startVal + opNet;
    const afterInv = afterOp + invNet;
    const afterFin = afterInv + finNet;

    cashFlowBridge = {
      monthKey: selectedMonthKey,
      periodLabel: formatMonthShortVN(selectedMonthKey),
      isPartialMonth,
      isMidMonthComparisonBlocked,
      openingBankCash,
      openingFundCash: sharedFundClosing,
      openingTotalCash: openingBankCash !== null ? openingBankCash + sharedFundClosing : null,
      operatingInflow: opIn,
      operatingOutflowBank: opOut,
      operatingOutflowFund: 0,
      eliminatedBankToFundTransfer: 0,
      operatingNet: opNet,
      investingNet: invNet,
      financingNet: finNet,
      computedClosingCash: computedClose !== null ? computedClose + sharedFundClosing : null,
      actualClosingBankCash,
      actualClosingFundCash: sharedFundClosing,
      actualClosingTotalCash:
        actualClosingBankCash !== null ? actualClosingBankCash + sharedFundClosing : null,
      varianceAmount,
      unreimbursedPersonalAdvance: cfoAnalytics.liquidity.standardized.unreimbursedAdvances ?? 0,
      reconciliationStatus:
        openingBankCash === null
          ? 'no_data'
          : hasAllCheckpoints && varianceAmount !== null && Math.abs(varianceAmount) <= 1
            ? 'verified'
            : 'unverified',
      reconciliationLabel:
        openingBankCash === null
          ? 'Chưa có dữ liệu tài khoản'
          : hasAllCheckpoints && varianceAmount !== null && Math.abs(varianceAmount) <= 1
            ? 'Đã khớp sao kê ngân hàng'
            : isPartialMonth
              ? 'Đang chạy giữa kỳ (chờ chốt cuối tháng)'
              : 'Chưa đủ mốc sao kê đối chiếu cuối kỳ',
      discrepancyDrivers:
        varianceAmount !== null && Math.abs(varianceAmount) > 1
          ? [
              `Chênh lệch giữa số dư sao kê (${actualClosingBankCash?.toLocaleString('vi-VN')} đ) và sổ giao dịch (${computedClose?.toLocaleString('vi-VN')} đ) là ${varianceAmount.toLocaleString('vi-VN')} đ.`,
            ]
          : [],
      steps: [
        {
          id: 'opening',
          label: 'Tiền đầu kỳ',
          amount: startVal,
          base: 0,
          delta: startVal,
          tone: 'balance',
          detail: `Số dư tiền mặt đầu kỳ ${formatMonthShortVN(selectedMonthKey)}`,
        },
        {
          id: 'operating',
          label: 'Hoạt động KD',
          amount: opNet,
          base: opNet >= 0 ? startVal : afterOp,
          delta: Math.abs(opNet),
          tone: opNet >= 0 ? 'positive' : 'negative',
          detail: `Thực thu ${formatCompactMoneyVN(opIn)} − Thực chi ${formatCompactMoneyVN(opOut)}`,
        },
        {
          id: 'investing',
          label: 'Đầu tư',
          amount: invNet,
          base: invNet >= 0 ? afterOp : afterInv,
          delta: Math.abs(invNet),
          tone: invNet >= 0 ? 'positive' : 'negative',
          detail: 'Dòng tiền đầu tư / thu hồi gốc lãi',
        },
        {
          id: 'financing',
          label: 'Tài trợ',
          amount: finNet,
          base: finNet >= 0 ? afterInv : afterFin,
          delta: Math.abs(finNet),
          tone: finNet >= 0 ? 'positive' : 'negative',
          detail: 'Dòng tiền tài trợ khác',
        },
        {
          id: 'closing',
          label: 'Tiền cuối kỳ',
          amount: afterFin,
          base: 0,
          delta: afterFin,
          tone: 'balance',
          detail: 'Số dư cuối kỳ từ cầu dòng tiền',
        },
      ],
    };
  }

  if (cashFlowBridge.varianceAmount !== null && Math.abs(cashFlowBridge.varianceAmount) > 1) {
    issues.push({
      id: `cash-bridge-var-${selectedMonthKey}`,
      category: 'cash_bridge_variance',
      severity: 'high',
      source: 'Cầu dòng tiền (Cash Flow Bridge)',
      amount: Math.abs(cashFlowBridge.varianceAmount),
      message: `Lệch đối chiếu cầu dòng tiền kỳ ${selectedMonthKey}: ${cashFlowBridge.varianceAmount.toLocaleString('vi-VN')} đ.`,
    });
  }

  // 3) Chuỗi hiệu suất lịch sử (Historical Performance)
  const currentRefMonth = referenceDateISO.slice(0, 7);
  const currentDayOfMonth = Number(referenceDateISO.slice(8, 10));
  const historicalPerformance: HistoricalPerformancePoint[] = rangeMonthKeys.map((mk) => {
    const pt = monthlySeriesMap.get(mk) ?? { inflow: 0, outflow: 0 };
    const net = pt.inflow - pt.outflow;
    return {
      monthKey: mk,
      label: formatMonthShortVN(mk),
      inflow: pt.inflow,
      outflow: pt.outflow,
      netCashflow: net,
      isNegativeNet: net < 0,
      isPartialMonth: mk === currentRefMonth && currentDayOfMonth < getLastDayOfMonth(mk),
    };
  });

  // 4) Cash Source Analysis (hỗ trợ cả 9-tab live & workspace ledger)
  const bankInflowsForSource = hasNineTabLive
    ? nineTabBundle!.bankTransactions
        .filter(
          (tx) =>
            tx.isEligible &&
            rbac.effectiveEntityIds.includes(tx.entityId) &&
            tx.cfoNatureApplied === 'operating' &&
            tx.verifiedSignedAmount !== null &&
            (tx.direction === 'inflow' || stripVietnameseDiacritics(tx.flowGroup).includes('hoan')),
        )
        .map((tx) => ({
          statementKey: tx.statementKey,
          date: tx.date,
          entityId: tx.entityId,
          amount: tx.verifiedSignedAmount!,
        }))
    : scopedWorkspaceTxs
        .filter((tx) => tx.flowGroup !== 'internal_transfer' && tx.direction === 'inflow')
        .map((tx) => ({
          statementKey: tx.statementCode || tx.knaRowId || tx.id,
          date: tx.date,
          entityId: tx.entityId,
          amount: tx.amount,
        }));

  const allocsForSource = hasNineTabLive
    ? nineTabBundle!.receipts
        .filter((r) => (!r.entityId || rbac.effectiveEntityIds.includes(r.entityId)) && r.amount !== null)
        .map((r) => ({
          statementKey: r.statementKey,
          date: r.receiptDate,
          entityId: r.entityId,
          contractCode: r.contractCode,
          amount: r.amount!,
          rowNumber: r.rowNumber,
        }))
    : receiptAllocations
        .filter((r) => r.syncStatus !== 'source_removed' && rbac.effectiveEntityIds.includes(r.entityId))
        .map((r) => {
          const matchedTx = scopedWorkspaceTxs.find(
            (t) =>
              t.id === r.linkedTransactionId ||
              (r.statementCode && t.statementCode === r.statementCode) ||
              (r.linkedTransactionId && t.knaRowId === r.linkedTransactionId),
          );
          return {
            statementKey:
              matchedTx?.statementCode || matchedTx?.knaRowId || matchedTx?.id || r.statementCode || '',
            date: matchedTx?.date || r.receiptDate || '',
            entityId: r.entityId,
            contractCode: r.contractCode,
            amount: r.allocatedAmount,
          };
        });

  const cashSourceAnalysis = computeCashSourceAnalysis({
    dimension: selectedDimension,
    monthKey: selectedMonthKey,
    prevMonthKey,
    bankInflows: bankInflowsForSource,
    receiptAllocations: allocsForSource,
    contractsByCode,
    entitiesById,
  });

  for (const ov of cashSourceAnalysis.overAllocatedStatements) {
    issues.push({
      id: `over-alloc-${ov.statementKey}`,
      category: 'over_allocation',
      severity: 'high',
      source: 'Tiền thực nhận ↔ Giao dịch ngân hàng',
      recordCode: ov.statementKey,
      amount: ov.excessAmount,
      message: `Giao dịch "${ov.statementKey}" phân bổ vượt sao kê ${ov.excessAmount.toLocaleString('vi-VN')} đ (sao kê ${ov.bankAmount.toLocaleString('vi-VN')} đ, khai báo ${ov.declaredAllocatedTotal.toLocaleString('vi-VN')} đ).`,
    });
  }

  // 5) Financial Health Metrics (10 chỉ số chuẩn)
  let mrrTotal = 0;
  let mrrEligibleCount = 0;
  let mrrIncompleteContractCount = 0;
  for (const c of normalizedContracts) {
    if (c.contractType !== 'recurring') continue;
    const statusAscii = stripVietnameseDiacritics(c.contractStatus);
    if (statusAscii.includes('huy') || statusAscii.includes('thanh ly')) continue;
    if (c.effectiveDate && c.effectiveDate > referenceDateISO) continue;
    if (c.endDate && c.endDate < referenceDateISO) continue;
    const mrr = normalizeRecurringContractMrr(c.periodicAmount, c.billingCycle);
    if (mrr === null) {
      mrrIncompleteContractCount += 1;
    } else {
      mrrTotal += mrr;
      mrrEligibleCount += 1;
    }
  }
  const mrrValue = mrrEligibleCount > 0 ? mrrTotal : mrrIncompleteContractCount > 0 ? null : 0;
  const mrrStatus: FinancialOverviewDataStatus =
    mrrEligibleCount > 0 && mrrIncompleteContractCount === 0
      ? 'verified'
      : mrrEligibleCount > 0
        ? 'unverified'
        : mrrIncompleteContractCount > 0
          ? 'error'
          : 'zero';

  // Recurring Coverage
  const expensesForCoverage = hasNineTabLive
    ? [...nineTabBundle!.fixedExpenses, ...nineTabBundle!.adHocExpenses]
        .filter(
          (e) =>
            e.monthKey === selectedMonthKey &&
            rbac.effectiveEntityIds.includes(e.entityId),
        )
        .map((e) => ({
          code: e.expenseCode,
          costNature: e.costNature,
          amount: e.approvedAmount ?? e.incurredAmount ?? e.plannedAmount,
        }))
    : scopedWorkspaceExpenses
        .filter((e) => (e.dueDate || e.incurredDate || '').startsWith(selectedMonthKey))
        .map((e) => ({
          code: e.code,
          costNature: (e.costBehavior === 'fixed'
            ? 'fixed'
            : e.costBehavior === 'variable'
              ? 'variable'
              : 'unclassified') as ExpenseCostNatureNormalized,
          amount: e.incurredAmount ?? e.plannedAmount,
        }));

  const recurringCov = evaluateRecurringCoverage({
    mrr: mrrValue,
    expensesInMonth: expensesForCoverage,
    basisLabel: hasNineTabLive ? 'Số tiền duyệt / phát sinh trong kỳ' : 'Nghĩa vụ chi dự kiến/phát sinh trong kỳ',
  });

  // Cash Runway (CHỈ dùng tối đa 3 tháng đã hoàn thành gần nhất — KHÔNG dùng tháng đang chạy dở!)
  const completedMonthsForRunway = completedMonthsForRunwayCandidates.filter((mk) => {
    const pt = monthlySeriesMap.get(mk);
    return pt && pt.outflow > 0;
  });
  const avgMonthlyOutflow3m =
    completedMonthsForRunway.length > 0
      ? completedMonthsForRunway.reduce(
          (s, mk) => s + (monthlySeriesMap.get(mk)?.outflow ?? 0),
          0,
        ) / completedMonthsForRunway.length
      : null;

  const a1AvailableCash =
    hasNineTabLive && nineTabBundle!.cashBalances.length > 0
      ? (() => {
          const curBalances = nineTabBundle!.cashBalances.filter(
            (b) =>
              b.monthKey === selectedMonthKey &&
              rbac.effectiveEntityIds.includes(b.entityId) &&
              (b.currency || 'VND') === 'VND',
          );
          if (curBalances.length === 0) return null;
          if (!curBalances.every((b) => b.isReconciled && b.verifiedAvailableCash !== null)) {
            return null;
          }
          return curBalances.reduce((s, b) => s + (b.verifiedAvailableCash ?? 0), 0);
        })()
      : cfoAnalytics.liquidity.standardized.verifiedAvailableCash ??
        cfoAnalytics.liquidity.standardized.bookCashBalance;

  const a1IsVerified =
    hasNineTabLive
      ? a1AvailableCash !== null
      : cfoAnalytics.liquidity.standardized.verificationTier === 'verified';

  const cashRunwayMonths =
    a1AvailableCash !== null && avgMonthlyOutflow3m !== null && avgMonthlyOutflow3m > 0
      ? a1AvailableCash / avgMonthlyOutflow3m
      : null;

  // Collection Rate & Overdue Ratio
  const totalConfirmedAr = hasNineTabLive
    ? normalizedContracts.reduce((s, c) => s + (c.confirmedArRemaining ?? 0), 0)
    : cfoAnalytics.contracts.arAging.totalConfirmedAr;
  const totalOverdueAr = hasNineTabLive
    ? normalizedContracts.reduce((s, c) => s + (c.overdueAr ?? 0), 0)
    : cfoAnalytics.contracts.arAging.overdueAmount;
  const overdueRatioPct =
    totalConfirmedAr > 0 ? (totalOverdueAr / totalConfirmedAr) * 100 : null;

  // Collection Rate (cùng tập hợp nghĩa vụ đến hạn)
  let dueCohortExpected = 0;
  let dueCohortCollected = 0;
  if (!hasNineTabLive) {
    for (const c of scopedWorkspaceContracts) {
      for (const inst of c.installments) {
        if (inst.dueDate && inst.dueDate <= referenceDateISO) {
          dueCohortExpected += inst.expectedAmount;
        }
      }
    }
    dueCohortCollected = Math.max(0, dueCohortExpected - totalOverdueAr);
  } else {
    const collectedInPeriod = cashSourceAnalysis.totalNetInflow;
    dueCohortExpected = collectedInPeriod + totalOverdueAr;
    dueCohortCollected = collectedInPeriod;
  }
  const collectionRatePct =
    dueCohortExpected > 0 ? Math.min(100, (dueCohortCollected / dueCohortExpected) * 100) : null;

  // Cash Flow Coverage = Operating Inflow / Operating Outflow
  const totalOpOutflow = cashFlowBridge.operatingOutflowBank + cashFlowBridge.operatingOutflowFund;
  const cashFlowCoverageRatio =
    totalOpOutflow > 0 ? cashFlowBridge.operatingInflow / totalOpOutflow : null;

  // Customer Concentration (Top 5 strictly by customerCode)
  const customerSource = computeCashSourceAnalysis({
    dimension: 'customer',
    monthKey: selectedMonthKey,
    prevMonthKey,
    bankInflows: bankInflowsForSource,
    receiptAllocations: allocsForSource,
    contractsByCode,
    entitiesById,
  });
  const customerBucketsOnly = customerSource.buckets.filter(
    (b) => !b.isUnallocatedBucket && b.netAmount > 0,
  );
  const totalCustomerReceipts = customerBucketsOnly.reduce((s, b) => s + b.netAmount, 0);
  const top5Customers = customerBucketsOnly.slice(0, 5).map((b) => {
    const [codePart, ...nameParts] = b.label.split(' · ');
    return {
      customerCode: codePart || 'Chưa rõ mã KH',
      customerName: nameParts.join(' · ') || b.label,
      amount: b.netAmount,
      sharePct: totalCustomerReceipts > 0 ? (b.netAmount / totalCustomerReceipts) * 100 : 0,
    };
  });
  const customerConcentrationTop5Pct =
    totalCustomerReceipts > 0
      ? (top5Customers.reduce((s, c) => s + c.amount, 0) / totalCustomerReceipts) * 100
      : null;

  // Budget Utilization & Forecast Accuracy
  const budgetApproved = cfoAnalytics.accounting.totalBudget;
  const budgetActual = cfoAnalytics.accounting.totalActualSpent;
  const budgetUtilizationPct =
    budgetApproved > 0 ? (budgetActual / budgetApproved) * 100 : null;
  const forecastAccuracyPct =
    cfoAnalytics.forecastVsActual.periods.length > 0
      ? cfoAnalytics.forecastVsActual.avgInflowAccuracyPct
      : null;

  // Renewal Risk (0–30, 31–60, 61–90 không chồng lấn)
  const renewalRisk = computeRenewalRiskBuckets({
    contracts: normalizedContracts.map((c) => ({
      contractCode: c.contractCode,
      customerName: c.customerName,
      entityId: c.entityId,
      contractType: c.contractType,
      endDate: c.endDate,
      periodicAmount: c.periodicAmount,
      billingCycle: c.billingCycle,
      renewalStatus: c.renewalStatus,
      contractStatus: c.contractStatus,
    })),
    referenceDateISO,
  });

  const ratioCards: HealthRatioItem[] = [
    {
      id: 'cash_runway',
      label: 'Cash Runway',
      value: cashRunwayMonths,
      formattedValue:
        cashRunwayMonths !== null ? `${cashRunwayMonths.toFixed(1)} tháng` : 'Chưa đủ dữ liệu',
      unit: 'months',
      status: cashRunwayMonths !== null ? (a1IsVerified ? 'verified' : 'unverified') : 'no_data',
      tone:
        cashRunwayMonths === null
          ? 'neutral'
          : cashRunwayMonths >= 6
            ? 'positive'
            : cashRunwayMonths >= 3
              ? 'warning'
              : 'negative',
      basisNote:
        completedMonthsForRunway.length > 0
          ? `TB chi ${completedMonthsForRunway.length} tháng hoàn thành (${completedMonthsForRunway.join(', ')})`
          : 'Thiếu lịch sử tháng hoàn thành',
      formulaTooltip:
        'Cash Runway = Tiền khả dụng (A1) / Chi hoạt động bình quân 3 tháng đã hoàn thành gần nhất (không lấy tháng đang chạy dở).',
    },
    {
      id: 'recurring_coverage',
      label: 'Recurring Coverage',
      value: recurringCov.recurringCoverageRatio,
      formattedValue:
        recurringCov.recurringCoverageRatio !== null
          ? `${(recurringCov.recurringCoverageRatio * 100).toFixed(0)}%`
          : 'Chưa đủ dữ liệu',
      unit: 'ratio',
      status: recurringCov.hasUnsplitMixedOrUnclassifiedExpenses
        ? 'unverified'
        : recurringCov.recurringCoverageRatio !== null
          ? 'verified'
          : 'no_data',
      tone:
        recurringCov.recurringCoverageRatio === null
          ? 'warning'
          : recurringCov.recurringCoverageRatio >= 1
            ? 'positive'
            : recurringCov.recurringCoverageRatio >= 0.7
              ? 'warning'
              : 'negative',
      basisNote: recurringCov.basisNote,
      formulaTooltip:
        'Recurring Coverage = MRR hợp đồng định kỳ đủ điều kiện / Chi phí cố định tháng. Thiếu hụt = max(0, Chi cố định − MRR).',
      subDetail:
        recurringCov.recurringCoverageShortfall !== null && recurringCov.recurringCoverageShortfall > 0
          ? `Thiếu hụt: ${formatCompactMoneyVN(recurringCov.recurringCoverageShortfall)}/tháng`
          : recurringCov.recurringCoverageRatio !== null
            ? `MRR ${formatCompactMoneyVN(mrrValue)} / Cố định ${formatCompactMoneyVN(recurringCov.monthlyFixedCosts)}`
            : `Cố định xác minh: ${formatCompactMoneyVN(recurringCov.verifiedFixedSubtotal)}`,
    },
    {
      id: 'collection_rate',
      label: 'Tỷ lệ thu đúng hạn',
      value: collectionRatePct,
      formattedValue:
        collectionRatePct !== null ? `${collectionRatePct.toFixed(1)}%` : 'Chưa đủ dữ liệu',
      unit: 'pct',
      status: collectionRatePct !== null ? 'verified' : 'no_data',
      tone:
        collectionRatePct === null
          ? 'neutral'
          : collectionRatePct >= 85
            ? 'positive'
            : collectionRatePct >= 70
              ? 'warning'
              : 'negative',
      basisNote: 'Cùng tập nghĩa vụ đến hạn tại ngày chốt',
      formulaTooltip:
        'Collection Rate = Tiền đã thu thuộc tập nghĩa vụ đến hạn / Tổng nghĩa vụ đến hạn trong cùng tập.',
    },
    {
      id: 'overdue_ratio',
      label: 'Tỷ lệ nợ quá hạn',
      value: overdueRatioPct,
      formattedValue:
        overdueRatioPct !== null ? `${overdueRatioPct.toFixed(1)}%` : 'Chưa đủ dữ liệu',
      unit: 'pct',
      status: overdueRatioPct !== null ? 'verified' : 'no_data',
      tone:
        overdueRatioPct === null
          ? 'neutral'
          : overdueRatioPct <= 10
            ? 'positive'
            : overdueRatioPct <= 25
              ? 'warning'
              : 'negative',
      basisNote: `Quá hạn ${formatCompactMoneyVN(totalOverdueAr)} / AR ${formatCompactMoneyVN(totalConfirmedAr)}`,
      formulaTooltip: 'Overdue Ratio = Công nợ quá hạn đã xác nhận / Tổng công nợ phải thu đã xác nhận.',
    },
    {
      id: 'cashflow_coverage',
      label: 'Cash Flow Coverage',
      value: cashFlowCoverageRatio,
      formattedValue:
        cashFlowCoverageRatio !== null ? `${cashFlowCoverageRatio.toFixed(2)}x` : 'Chưa đủ dữ liệu',
      unit: 'ratio',
      status: cashFlowCoverageRatio !== null ? 'verified' : 'no_data',
      tone:
        cashFlowCoverageRatio === null
          ? 'neutral'
          : cashFlowCoverageRatio >= 1.15
            ? 'positive'
            : cashFlowCoverageRatio >= 0.95
              ? 'warning'
              : 'negative',
      basisNote: `Thu HĐKD / Chi HĐKD kỳ ${formatMonthShortVN(selectedMonthKey)}`,
      formulaTooltip: 'Cash Flow Coverage = Tổng dòng tiền thu hoạt động / Tổng dòng tiền chi hoạt động trong kỳ.',
    },
    {
      id: 'customer_concentration',
      label: 'Tập trung Top 5 KH',
      value: customerConcentrationTop5Pct,
      formattedValue:
        customerConcentrationTop5Pct !== null
          ? `${customerConcentrationTop5Pct.toFixed(1)}%`
          : 'Chưa đủ dữ liệu',
      unit: 'pct',
      status: customerConcentrationTop5Pct !== null ? 'verified' : 'no_data',
      tone:
        customerConcentrationTop5Pct === null
          ? 'neutral'
          : customerConcentrationTop5Pct <= 45
            ? 'positive'
            : customerConcentrationTop5Pct <= 65
              ? 'warning'
              : 'negative',
      basisNote: `Gộp theo Mã khách hàng (${top5Customers.length} KH lớn nhất)`,
      formulaTooltip:
        'Customer Concentration = Tổng thu từ Top 5 khách hàng (nhóm theo Mã khách hàng) / Tổng thu đã phân bổ khách hàng.',
    },
    {
      id: 'budget_utilization',
      label: 'Tỷ lệ dùng ngân sách',
      value: budgetUtilizationPct,
      formattedValue:
        budgetUtilizationPct !== null ? `${budgetUtilizationPct.toFixed(1)}%` : 'Chưa đủ dữ liệu',
      unit: 'pct',
      status: budgetUtilizationPct !== null ? 'verified' : 'no_data',
      tone:
        budgetUtilizationPct === null
          ? 'neutral'
          : budgetUtilizationPct <= 95
            ? 'positive'
            : budgetUtilizationPct <= 105
              ? 'warning'
              : 'negative',
      basisNote: `Thực chi ${formatCompactMoneyVN(budgetActual)} / NS ${formatCompactMoneyVN(budgetApproved)}`,
      formulaTooltip: 'Budget Utilization = Thực chi thuộc ngân sách / Ngân sách đã duyệt.',
    },
    {
      id: 'forecast_accuracy',
      label: 'Độ khớp dự báo',
      value: forecastAccuracyPct,
      formattedValue:
        forecastAccuracyPct !== null ? `${forecastAccuracyPct.toFixed(1)}%` : 'Chưa đủ dữ liệu',
      unit: 'pct',
      status: forecastAccuracyPct !== null ? 'verified' : 'no_data',
      tone:
        forecastAccuracyPct === null
          ? 'neutral'
          : forecastAccuracyPct >= 85
            ? 'positive'
            : forecastAccuracyPct >= 70
              ? 'warning'
              : 'negative',
      basisNote: `${cfoAnalytics.forecastVsActual.periods.length} kỳ đối chiếu FvA`,
      formulaTooltip: 'Forecast Accuracy kế thừa từ đối chiếu Dự báo vs Thực tế (Forecast vs Actual) các kỳ trước.',
    },
  ];

  // 6) 13-Week Liquidity Forecast Trajectory (3 Scenarios)
  const scenarioWeeks = cfoAnalytics.forecastComparison.weeks;
  const weeks13 = scenarioWeeks.map((w) => ({
    weekIndex: w.weekIndex,
    label: `T${w.weekIndex}`,
    baseClosing: w.baseClosing,
    conservativeClosing: w.conservativeClosing,
    optimisticClosing: w.optimisticClosing,
    safetyBuffer: cfoSafetyBufferAmount,
  }));
  const lowestPoint =
    selectedScenario === 'conservative'
      ? cfoAnalytics.forecastComparison.lowestConservative
      : selectedScenario === 'optimistic'
        ? cfoAnalytics.forecastComparison.lowestOptimistic
        : cfoAnalytics.forecastComparison.lowestBase;
  const lowestBalanceVal = scenarioWeeks.length > 0 ? lowestPoint.amount : null;
  const forecastTrajectory: ForecastTrajectorySummary = {
    scenario: selectedScenario,
    safetyBuffer: cfoSafetyBufferAmount,
    lowestWeekLabel: scenarioWeeks.length > 0 ? lowestPoint.weekLabel : null,
    lowestBalance: lowestBalanceVal,
    deficitGap:
      lowestBalanceVal !== null && lowestBalanceVal < cfoSafetyBufferAmount
        ? cfoSafetyBufferAmount - lowestBalanceVal
        : 0,
    weeks: weeks13,
  };

  // 7) BCTC Tháng (Live CHỈ dùng nineTabBundle.monthlyBctc; Demo dùng monthlyBctcRecords)
  const bctcSourceRows =
    mode === 'live'
      ? nineTabBundle?.monthlyBctc ?? []
      : monthlyBctcRecords ?? [];
  const bctc = evaluateMonthlyBctcStatements({
    statements: bctcSourceRows,
    entities,
    allowedEntityIds: rbac.effectiveEntityIds,
    selectedMonthKey,
  });
  for (const q of bctc.quarantined) {
    issues.push({
      id: `bctc-invalid-${q.monthKey}-${q.entityRaw}-${q.rowNumber ?? 0}`,
      category: 'invalid_bctc',
      severity: 'high',
      source: 'KNA_Ke_toan · BCTC tháng',
      rowNumber: q.rowNumber,
      recordCode: `${q.monthKey} · ${q.entityRaw}`,
      message: q.reasons.join(' '),
    });
  }

  // 8) 6 Executive KPI Cards (single-row desktop layout, sparklines only when >= 3 real points)
  const curMonthPoint = monthlySeriesMap.get(selectedMonthKey) ?? { inflow: 0, outflow: 0 };
  const prevMonthPoint = monthlySeriesMap.get(prevMonthKey) ?? { inflow: 0, outflow: 0 };
  const isPartialComparison = cashFlowBridge.isPartialMonth;
  const partialNote = isPartialComparison
    ? `So với ${formatMonthShortVN(prevMonthKey)} (kỳ hiện tại đang chạy tới ngày ${referenceDateISO.slice(8, 10)})`
    : `So với ${formatMonthShortVN(prevMonthKey)}`;

  const realInflowSpark =
    historicalPerformance.filter((p) => p.inflow > 0).length >= 3
      ? historicalPerformance.map((p) => p.inflow)
      : [];
  const realOutflowSpark =
    historicalPerformance.filter((p) => p.outflow > 0).length >= 3
      ? historicalPerformance.map((p) => p.outflow)
      : [];
  const realNetSpark =
    historicalPerformance.filter((p) => p.inflow > 0 || p.outflow > 0).length >= 3
      ? historicalPerformance.map((p) => p.netCashflow)
      : [];

  const pctChange = (curVal: number, prevVal: number): number | null =>
    prevVal > 0 ? ((curVal - prevVal) / prevVal) * 100 : null;

  const curNet = curMonthPoint.inflow - curMonthPoint.outflow;
  const prevNet = prevMonthPoint.inflow - prevMonthPoint.outflow;
  const inflowPct = pctChange(curMonthPoint.inflow, prevMonthPoint.inflow);
  const outflowPct = pctChange(curMonthPoint.outflow, prevMonthPoint.outflow);
  const netDelta = curNet - prevNet;

  const kpis: ExecutiveKpiCardData[] = [
    {
      id: 'available_cash_a1',
      label: 'Tiền khả dụng (A1)',
      value: a1AvailableCash,
      status: a1AvailableCash === null ? 'no_data' : a1IsVerified ? 'verified' : 'unverified',
      statusLabel:
        a1AvailableCash === null
          ? 'Chưa có dữ liệu'
          : a1IsVerified
            ? 'Đã xác minh sao kê'
            : 'Theo sổ (chờ xác minh 100%)',
      previousValue: cashFlowBridge.openingTotalCash,
      deltaAmount:
        a1AvailableCash !== null && cashFlowBridge.openingTotalCash !== null
          ? a1AvailableCash - cashFlowBridge.openingTotalCash
          : null,
      deltaPct:
        a1AvailableCash !== null &&
        cashFlowBridge.openingTotalCash !== null &&
        cashFlowBridge.openingTotalCash > 0
          ? ((a1AvailableCash - cashFlowBridge.openingTotalCash) / cashFlowBridge.openingTotalCash) *
            100
          : null,
      comparisonNote: 'So với tiền đầu kỳ (không cộng NAV đầu tư)',
      tone:
        a1AvailableCash === null
          ? 'neutral'
          : a1AvailableCash < cfoSafetyBufferAmount
            ? 'negative'
            : a1IsVerified
              ? 'positive'
              : 'warning',
      sparkline: weeks13.length >= 3 ? weeks13.slice(0, 6).map((w) => w.baseClosing) : [],
      formulaTooltip:
        'Tiền khả dụng (A1) = Số dư tiền đã đối chiếu sao kê − Tiền hạn chế sử dụng (không cộng NAV đầu tư và không cộng khoản ứng hộ cá nhân).',
      subLabel:
        a1AvailableCash !== null
          ? `Đệm an toàn CFO: ${formatCompactMoneyVN(cfoSafetyBufferAmount)}`
          : 'Cần đối chiếu tab Số dư tiền công ty',
      spotlight: a1AvailableCash !== null && a1AvailableCash < cfoSafetyBufferAmount,
      drilldownRows: bankAccounts
        .filter((a) => rbac.effectiveEntityIds.includes(a.entityId))
        .map((a) => ({
          code: a.accountCode,
          label: a.bankName,
          entityId: a.entityId,
          amount: a.openingBalance,
          note: `TK ${a.accountNumber}`,
        })),
    },
    {
      id: 'period_inflow',
      label: `Thực thu (${formatMonthShortVN(selectedMonthKey)})`,
      value: curMonthPoint.inflow,
      status: curMonthPoint.inflow === 0 ? 'zero' : 'verified',
      statusLabel: isPartialComparison ? 'Lũy kế giữa kỳ' : 'Đã xác minh',
      previousValue: prevMonthPoint.inflow,
      deltaAmount: curMonthPoint.inflow - prevMonthPoint.inflow,
      deltaPct: inflowPct,
      comparisonNote: partialNote,
      tone: inflowPct === null ? 'neutral' : inflowPct >= 0 ? 'positive' : 'negative',
      sparkline: realInflowSpark,
      formulaTooltip:
        'Tổng dòng tiền thực thu bên ngoài đã xác minh trong kỳ (đã loại trừ hoàn toàn chuyển khoản nội bộ và nạp quỹ).',
      subLabel: `Chưa ghép HĐ: ${formatCompactMoneyVN(cashSourceAnalysis.unallocatedCashAmount)}`,
      drilldownRows: cashSourceAnalysis.buckets.slice(0, 8).map((b) => ({
        code: b.label,
        label: `${b.allocationCount} chứng từ`,
        entityId: entityFilter,
        amount: b.netAmount,
        note: `Tỷ trọng ${b.sharePct.toFixed(1)}%`,
      })),
    },
    {
      id: 'period_outflow',
      label: `Thực chi (${formatMonthShortVN(selectedMonthKey)})`,
      value: curMonthPoint.outflow,
      status: curMonthPoint.outflow === 0 ? 'zero' : 'verified',
      statusLabel:
        cashFlowBridge.eliminatedBankToFundTransfer > 0
          ? `Đã khử ${formatCompactMoneyVN(cashFlowBridge.eliminatedBankToFundTransfer)} nạp quỹ`
          : 'Đã xác minh',
      previousValue: prevMonthPoint.outflow,
      deltaAmount: curMonthPoint.outflow - prevMonthPoint.outflow,
      deltaPct: outflowPct,
      comparisonNote: partialNote,
      // Chi tăng là tín hiệu tiêu cực (negative), chi giảm là tích cực (positive)!
      tone: outflowPct === null ? 'neutral' : outflowPct <= 0 ? 'positive' : 'negative',
      sparkline: realOutflowSpark,
      formulaTooltip:
        'Tổng dòng tiền thực chi ra bên ngoài qua Ngân hàng và Quỹ chi chung (đã loại trừ luân chuyển nội bộ Ngân hàng → Quỹ).',
      subLabel:
        cashFlowBridge.operatingOutflowFund > 0
          ? `NH ${formatCompactMoneyVN(cashFlowBridge.operatingOutflowBank)} · Quỹ ${formatCompactMoneyVN(cashFlowBridge.operatingOutflowFund)}`
          : `Chi hoạt động: ${formatCompactMoneyVN(cashFlowBridge.operatingOutflowBank)}`,
      drilldownRows: scopedWorkspaceExpenses.slice(0, 8).map((e) => ({
        code: e.code,
        label: `${e.vendor} — ${e.category}`,
        entityId: e.entityId,
        date: e.dueDate,
        amount: e.actualPaidAmount || e.incurredAmount || e.plannedAmount,
        note: e.costBehavior === 'fixed' ? 'Cố định' : 'Biến đổi',
      })),
    },
    {
      id: 'net_cashflow',
      label: 'Dòng tiền ròng',
      value: curNet,
      status: curNet === 0 && curMonthPoint.inflow === 0 ? 'zero' : 'verified',
      statusLabel: curNet >= 0 ? 'Thặng dư tiền mặt' : 'Thâm hụt dòng tiền',
      previousValue: prevNet,
      deltaAmount: netDelta,
      deltaPct: prevNet > 0 ? (netDelta / prevNet) * 100 : null,
      comparisonNote: partialNote,
      tone: curNet >= 0 ? 'positive' : 'negative',
      sparkline: realNetSpark,
      formulaTooltip: 'Dòng tiền ròng = Thực thu bên ngoài trong kỳ − Thực chi bên ngoài trong kỳ.',
      subLabel: `Cash Flow Coverage: ${
        cashFlowCoverageRatio !== null ? `${cashFlowCoverageRatio.toFixed(2)}x` : '—'
      }`,
      spotlight: curNet < 0,
      drilldownRows: cashFlowBridge.steps.map((s) => ({
        code: s.label,
        label: s.detail,
        entityId: entityFilter,
        amount: s.amount,
      })),
    },
    {
      id: 'overdue_ar',
      label: 'Công nợ quá hạn',
      value: totalOverdueAr,
      status: totalOverdueAr === 0 ? 'zero' : 'verified',
      statusLabel:
        overdueRatioPct !== null ? `Chiếm ${overdueRatioPct.toFixed(1)}% tổng AR` : 'Theo hạn gốc',
      previousValue: null,
      deltaAmount: null,
      deltaPct: null,
      comparisonNote: 'Giữ nguyên tuổi nợ theo hạn gốc hợp đồng',
      tone: totalOverdueAr === 0 ? 'positive' : overdueRatioPct !== null && overdueRatioPct > 20 ? 'negative' : 'warning',
      sparkline: [],
      formulaTooltip:
        'Tổng công nợ phải thu đã xác nhận quá hạn theo hạn gốc hợp đồng (không xóa tuổi nợ khi dời lịch dự kiến thu).',
      subLabel: `Tổng AR xác nhận: ${formatCompactMoneyVN(totalConfirmedAr)}`,
      spotlight: totalOverdueAr > 0 && (overdueRatioPct ?? 0) > 20,
      drilldownRows: cfoAnalytics.contracts.arAging.buckets
        .filter((b) => b.key !== 'current' && b.amount > 0)
        .map((b) => ({
          code: b.label,
          label: `${b.count} đợt quá hạn`,
          entityId: entityFilter,
          amount: b.amount,
        })),
    },
    {
      id: 'lowest_13w_cash',
      label: 'Đáy thanh khoản 13T',
      value: forecastTrajectory.lowestBalance,
      status: forecastTrajectory.lowestBalance !== null ? 'verified' : 'no_data',
      statusLabel: forecastTrajectory.lowestWeekLabel
        ? `Tại ${forecastTrajectory.lowestWeekLabel} (${
            selectedScenario === 'conservative'
              ? 'Thận trọng'
              : selectedScenario === 'optimistic'
                ? 'Tích cực'
                : 'Cơ sở'
          })`
        : 'Chưa có lịch 13 tuần',
      previousValue: cfoSafetyBufferAmount,
      deltaAmount:
        forecastTrajectory.lowestBalance !== null
          ? forecastTrajectory.lowestBalance - cfoSafetyBufferAmount
          : null,
      deltaPct: null,
      comparisonNote: `So với đệm an toàn ${formatCompactMoneyVN(cfoSafetyBufferAmount)}`,
      tone:
        forecastTrajectory.lowestBalance === null
          ? 'neutral'
          : forecastTrajectory.lowestBalance < 0
            ? 'negative'
            : forecastTrajectory.deficitGap > 0
              ? 'warning'
              : 'positive',
      sparkline: weeks13.length >= 3 ? weeks13.map((w) => w.baseClosing) : [],
      formulaTooltip:
        'Số dư tiền mặt cuối tuần thấp nhất trong chuỗi dự báo 13 tuần tới theo kịch bản đang chọn (chỉ tính dòng tiền đủ điều kiện).',
      subLabel:
        forecastTrajectory.deficitGap > 0
          ? `Thiếu hụt đệm: ${formatCompactMoneyVN(forecastTrajectory.deficitGap)}`
          : 'Đạt ngưỡng an toàn thanh khoản',
      spotlight:
        forecastTrajectory.lowestBalance !== null && forecastTrajectory.lowestBalance < cfoSafetyBufferAmount,
      drilldownRows: scenarioWeeks.slice(0, 6).map((w) => ({
        code: w.label,
        label: `${w.startDate} – ${w.endDate}`,
        entityId: entityFilter,
        amount:
          selectedScenario === 'conservative'
            ? w.conservativeClosing
            : selectedScenario === 'optimistic'
              ? w.optimisticClosing
              : w.baseClosing,
        note: `Chi trực tiếp ${formatCompactMoneyVN(w.directAccountingOutflow)} · Quỹ ${formatCompactMoneyVN(w.sharedFundPlannedOutflow)}`,
      })),
    },
  ];

  // 9) Key Insights & Recommended Actions (3–5 mục ưu tiên nhất theo tác động tài chính & hạn xử lý)
  const rawInsights: ExecutiveInsightItem[] = [];

  if (forecastTrajectory.lowestBalance !== null && forecastTrajectory.deficitGap > 0) {
    rawInsights.push({
      id: 'insight-liquidity-dip',
      category: 'risk',
      categoryLabel: 'Rủi ro cần xử lý',
      priorityScore: 100 + Math.round(forecastTrajectory.deficitGap / 1_000_000),
      title: `Đáy thanh khoản 13 tuần rơi dưới đệm an toàn tại ${forecastTrajectory.lowestWeekLabel}`,
      whatHappened: `Số dư dự báo chạm ${formatCompactMoneyVN(forecastTrajectory.lowestBalance)} tại ${forecastTrajectory.lowestWeekLabel}, thấp hơn đệm an toàn CFO (${formatCompactMoneyVN(cfoSafetyBufferAmount)}).`,
      verifiedCause: 'Chênh lệch giữa tiến độ thu công nợ dự báo và cụm nghĩa vụ chi lớn rơi vào cùng tuần.',
      financialImpact: `Thiếu hụt so với đệm an toàn: ${formatCompactMoneyVN(forecastTrajectory.deficitGap)}.`,
      recommendedAction:
        'Rà soát ngay kịch bản Thận trọng, đôn đốc thu các đợt quá hạn trọng yếu và dãn lịch chi không bắt buộc.',
      targetTab: 'forecast',
      actionLabel: 'Mở dự báo 13 tuần',
    });
  }

  if (totalOverdueAr > 0) {
    rawInsights.push({
      id: 'insight-overdue-ar',
      category: 'risk',
      categoryLabel: 'Rủi ro cần xử lý',
      priorityScore: 90 + Math.round(totalOverdueAr / 1_000_000),
      title: `Công nợ quá hạn đạt ${formatCompactMoneyVN(totalOverdueAr)}`,
      whatHappened: `Tỷ lệ quá hạn chiếm ${overdueRatioPct !== null ? `${overdueRatioPct.toFixed(1)}%` : 'mức đáng chú ý'} trên tổng công nợ xác nhận ${formatCompactMoneyVN(totalConfirmedAr)}.`,
      verifiedCause: 'Một số đợt thu đã quá hạn gốc theo lịch hợp đồng nhưng chưa có tiền thực nhận khớp sao kê.',
      financialImpact: `Ảnh hưởng trực tiếp ${formatCompactMoneyVN(totalOverdueAr)} vào dòng tiền khả dụng ngắn hạn.`,
      recommendedAction:
        'Đôn đốc thu hồi từng đợt quá hạn ưu tiên lớn nhất và đánh giá khả năng thu hồi trên Forecast.',
      owner: normalizedContracts.find((c) => (c.overdueAr ?? 0) > 0)?.collectionOwner || undefined,
      targetTab: 'archive',
      targetSubTab: 'contracts',
      actionLabel: 'Mở danh sách HĐ quá hạn',
    });
  }

  if (cashSourceAnalysis.overAllocatedStatements.length > 0 || cashSourceAnalysis.unallocatedCashAmount > 0) {
    const impactAmt =
      cashSourceAnalysis.overAllocatedStatements.reduce((s, o) => s + o.excessAmount, 0) +
      cashSourceAnalysis.unallocatedCashAmount;
    rawInsights.push({
      id: 'insight-allocation-gap',
      category: cashSourceAnalysis.overAllocatedStatements.length > 0 ? 'risk' : 'watch',
      categoryLabel:
        cashSourceAnalysis.overAllocatedStatements.length > 0
          ? 'Rủi ro cần xử lý'
          : 'Vấn đề cần theo dõi',
      priorityScore: 80 + Math.round(impactAmt / 1_000_000),
      title:
        cashSourceAnalysis.overAllocatedStatements.length > 0
          ? `${cashSourceAnalysis.overAllocatedStatements.length} sao kê phân bổ vượt mức & ${formatCompactMoneyVN(cashSourceAnalysis.unallocatedCashAmount)} chưa ghép`
          : `Còn ${formatCompactMoneyVN(cashSourceAnalysis.unallocatedCashAmount)} tiền thực thu chưa ghép hợp đồng`,
      whatHappened: `Hệ thống phát hiện khoản tiền đã về ngân hàng nhưng chưa phân bổ sạch về hợp đồng/nhóm dịch vụ.`,
      verifiedCause:
        cashSourceAnalysis.overAllocatedStatements.length > 0
          ? 'Tổng dòng phân bổ trên tab Tiền thực nhận lớn hơn số tiền giao dịch gốc trên sao kê ngân hàng.'
          : 'Chưa khai báo đủ dòng khớp Khóa sao kê gốc trên tab Tiền thực nhận.',
      financialImpact: `Làm sai lệch tỷ trọng nhóm dịch vụ & công nợ còn thu tới ${formatCompactMoneyVN(impactAmt)}.`,
      recommendedAction:
        'Mở phân hệ Tiền thực nhận để chuẩn hóa lại phân bổ khớp đúng 100% giá trị sao kê gốc.',
      targetTab: 'archive',
      targetSubTab: 'receipts',
      actionLabel: 'Xử lý Tiền thực nhận',
    });
  }

  if (
    recurringCov.hasUnsplitMixedOrUnclassifiedExpenses ||
    (recurringCov.recurringCoverageShortfall !== null && recurringCov.recurringCoverageShortfall > 0)
  ) {
    rawInsights.push({
      id: 'insight-recurring-coverage',
      category: 'watch',
      categoryLabel: 'Vấn đề cần theo dõi',
      priorityScore: 72,
      title: recurringCov.hasUnsplitMixedOrUnclassifiedExpenses
        ? 'Chưa thể khóa tỷ lệ Recurring Coverage do còn chi phí Hỗn hợp/Chưa phân loại'
        : `Doanh thu định kỳ (MRR) chưa phủ hết chi phí cố định tháng`,
      whatHappened: recurringCov.hasUnsplitMixedOrUnclassifiedExpenses
        ? recurringCov.basisNote
        : `MRR hiện đạt ${formatCompactMoneyVN(mrrValue)} so với chi cố định ${formatCompactMoneyVN(recurringCov.monthlyFixedCosts)}.`,
      verifiedCause: recurringCov.hasUnsplitMixedOrUnclassifiedExpenses
        ? 'Cột Tính chất áp dụng tự động còn dòng "Hỗn hợp" hoặc "Chưa phân loại".'
        : 'Tỷ trọng nguồn thu dự án cao hơn chi phí cố định định kỳ hằng tháng.',
      financialImpact:
        recurringCov.recurringCoverageShortfall && recurringCov.recurringCoverageShortfall > 0
          ? `Cần bù đắp ${formatCompactMoneyVN(recurringCov.recurringCoverageShortfall)}/tháng từ hợp đồng dự án hoặc mở rộng gói tư vấn định kỳ.`
          : 'Gây thiếu căn cứ chuẩn khi đánh giá ngưỡng an toàn doanh thu định kỳ.',
      recommendedAction: recurringCov.hasUnsplitMixedOrUnclassifiedExpenses
        ? 'Rà soát tab Chi phí cố định / Chi đột xuất để tách rõ phần Cố định và Biến đổi.'
        : 'Ưu tiên gia hạn các hợp đồng định kỳ sắp hết hạn và mở rộng gói tư vấn thường xuyên.',
      targetTab: 'archive',
      targetSubTab: 'expenses',
      actionLabel: 'Rà soát cơ cấu chi phí',
    });
  }

  const expiring60d = renewalRisk[0].contractCount + renewalRisk[1].contractCount;
  const expiring60dMrr = renewalRisk[0].atRiskMrr + renewalRisk[1].atRiskMrr;
  if (expiring60d > 0) {
    rawInsights.push({
      id: 'insight-renewal-risk',
      category: 'watch',
      categoryLabel: 'Vấn đề cần theo dõi',
      priorityScore: 68 + Math.round(expiring60dMrr / 1_000_000),
      title: `${expiring60d} hợp đồng định kỳ hết hạn trong 60 ngày tới`,
      whatHappened: `Tổng MRR rủi ro gia hạn đạt ${formatCompactMoneyVN(expiring60dMrr)}/tháng (0–30 ngày: ${renewalRisk[0].contractCount} HĐ; 31–60 ngày: ${renewalRisk[1].contractCount} HĐ).`,
      verifiedCause: 'Hợp đồng sắp chạm Ngày kết thúc nhưng Trạng thái gia hạn chưa xác nhận ký mới.',
      financialImpact: `Nếu không gia hạn kịp, doanh thu định kỳ giảm ${formatCompactMoneyVN(expiring60dMrr)}/tháng.`,
      recommendedAction:
        'Giao đầu mối phụ trách làm việc gia hạn trước ít nhất 30 ngày (chỉ đưa vào dự báo cam kết sau khi ký xác nhận).',
      targetTab: 'archive',
      targetSubTab: 'contracts',
      actionLabel: 'Xem HĐ sắp hết hạn',
    });
  }

  const idleCashDeployable = cfoAnalytics.forecastComparison.idleCashWindow.deployableAmount;
  if (
    cfoAnalytics.forecastComparison.idleCashWindow.hasIdleWindow &&
    idleCashDeployable !== null &&
    idleCashDeployable > 0
  ) {
    rawInsights.push({
      id: 'insight-idle-cash-opp',
      category: 'opportunity',
      categoryLabel: 'Cơ hội cải thiện',
      priorityScore: 55,
      title: `Cửa sổ tiền nhàn rỗi đủ điều kiện đầu tư: ${formatCompactMoneyVN(idleCashDeployable)}`,
      whatHappened: `Sau khi trừ đệm an toàn và giữ nguyên tách bạch từng pháp nhân, KNA có phần tiền nhàn rỗi đủ điều kiện xem xét tối ưu lợi suất.`,
      verifiedCause: 'Số dư khả dụng đã đối chiếu vượt mức đáy 13 tuần + đệm an toàn CFO.',
      financialImpact: `Tối ưu sinh lời ngắn hạn trên ${formatCompactMoneyVN(idleCashDeployable)} mà không ảnh hưởng thanh khoản.`,
      recommendedAction:
        'Kiểm tra kỳ hạn gửi tiết kiệm / trái phiếu thanh khoản cao phù hợp từng pháp nhân tại mục Đầu tư tài chính.',
      targetTab: 'investments',
      actionLabel: 'Mở danh mục Đầu tư',
    });
  } else if (rawInsights.length < 3) {
    rawInsights.push({
      id: 'insight-reconcile-discipline',
      category: 'opportunity',
      categoryLabel: 'Cơ hội cải thiện',
      priorityScore: 40,
      title: 'Duy trì kỷ luật đối chiếu 3 nguồn định kỳ trước khi ra quyết định phân bổ vốn',
      whatHappened: `Trạng thái cầu dòng tiền hiện tại: ${cashFlowBridge.reconciliationLabel}.`,
      verifiedCause: 'Hệ thống kiểm soát tự động tách bạch dòng tiền đã xác minh sao kê với dữ liệu chờ đối chiếu.',
      financialImpact: 'Giảm rủi ro quyết định sai dựa trên số dư chưa kiểm chứng.',
      recommendedAction:
        'Hoàn tất đối chiếu 100% tài khoản cuối tháng và cập nhật BCTC tháng có trạng thái "Khớp".',
      targetTab: 'archive',
      targetSubTab: 'reconciliation',
      actionLabel: 'Mở Đối soát giao dịch',
    });
  }

  const insights = rawInsights
    .sort((a, b) => b.priorityScore - a.priorityScore)
    .slice(0, 5);

  const highCount =
    issues.filter((i) => i.severity === 'high').length + schemaDiagnostics.length;
  const mediumCount = issues.filter((i) => i.severity === 'medium').length;

  return {
    generatedAt: new Date().toISOString(),
    mode,
    dataSourceMode,
    selectedMonthKey,
    selectedRange,
    selectedDimension,
    selectedScenario,
    scope: {
      entityFilter,
      entityLabel,
      isRestrictedScope: rbac.isRestrictedScope,
      allowedEntityIds: rbac.effectiveEntityIds,
      allowedDepartments: rbac.effectiveDepartments,
    },
    kpis,
    cashFlowBridge,
    historicalPerformance,
    cashSourceAnalysis,
    healthMetrics: {
      mrr: mrrValue,
      mrrStatus,
      mrrIncompleteContractCount,
      monthlyFixedCosts: recurringCov.monthlyFixedCosts,
      verifiedFixedSubtotal: recurringCov.verifiedFixedSubtotal,
      hasUnsplitMixedOrUnclassifiedExpenses: recurringCov.hasUnsplitMixedOrUnclassifiedExpenses,
      recurringCoverageRatio: recurringCov.recurringCoverageRatio,
      recurringCoverageShortfall: recurringCov.recurringCoverageShortfall,
      recurringCoverageBasisNote: recurringCov.basisNote,
      cashRunwayMonths,
      avgMonthlyOperatingOutflow3m: avgMonthlyOutflow3m,
      completedMonthsUsedForRunway: completedMonthsForRunway,
      collectionRatePct,
      overdueRatioPct,
      cashFlowCoverageRatio,
      customerConcentrationTop5Pct,
      top5Customers,
      budgetUtilizationPct,
      forecastAccuracyPct,
      renewalRisk,
      ratioCards,
    },
    forecastTrajectory,
    bctc,
    insights,
    dataQuality: {
      totalCount: issues.length + schemaDiagnostics.length,
      highCount,
      mediumCount,
      issues,
      schemaDiagnostics,
    },
  };
}
