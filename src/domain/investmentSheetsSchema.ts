// ============================================================================
// KNA FINANCE HUB V3.1.1 — DEDICATED 4-TAB SCHEMAS FOR KNA_Dau_tu
// Mỗi tab trong KNA_Dau_tu có cấu trúc cột, hàm kiểm định, đọc, ghi, chống trùng
// và đối chiếu sau ghi RIÊNG BIỆT. Không dùng formatter đầu tư chung cho 4 tab.
//
// LƯU Ý: Đây là cấu trúc đề xuất chuẩn hóa theo domain V3.0/V3.1.1 để xác nhận
// trước khi nối với Google Sheets đầu tư thật (chưa tự ý tạo/sửa file thật).
// ============================================================================

import {
  KNA_DAU_TU_TAB_NAMES,
  type InvestmentAccountRecord,
  type StockClosingPriceRecord,
  type StockTransactionRecord,
  type StockTransactionType,
} from './stockPortfolioEngine.ts';

export type InvestmentSheetTabKind =
  | 'stock_transactions'
  | 'term_deposits'
  | 'closing_prices'
  | 'investment_accounts';

export const INVESTMENT_TAB_DEFAULT_TITLES: Record<InvestmentSheetTabKind, string> = {
  stock_transactions: KNA_DAU_TU_TAB_NAMES.stockTransactions, // "Giao dịch cổ phiếu"
  term_deposits: KNA_DAU_TU_TAB_NAMES.termDeposits, // "Tiền gửi"
  closing_prices: KNA_DAU_TU_TAB_NAMES.closingPrices, // "Giá đóng cửa"
  investment_accounts: KNA_DAU_TU_TAB_NAMES.investmentAccounts, // "Danh mục tài khoản"
};

export const VALID_STOCK_TX_TYPES: readonly StockTransactionType[] = [
  'BUY',
  'SELL',
  'DIVIDEND_CASH',
  'DIVIDEND_STOCK',
  'FEE_TAX',
  'CASH_DEPOSIT',
  'CASH_WITHDRAW',
];

// ----------------------------------------------------------------------------
// 1. TAB "Giao dịch cổ phiếu" (13 cột A..M)
// ----------------------------------------------------------------------------
export const STOCK_TX_TAB_HEADERS = [
  'ID giao dịch web', // A (0) - Khóa định danh ổn định xuyên suốt các lần retry
  'Ngày GD', // B (1) - YYYY-MM-DD
  'Pháp nhân', // C (2) - entityId
  'Mã TK CK', // D (3) - accountId
  'Loại GD', // E (4) - BUY/SELL/DIVIDEND_CASH/DIVIDEND_STOCK/FEE_TAX/CASH_DEPOSIT/CASH_WITHDRAW
  'Mã CP', // F (5) - Ticker (VD: MBB, FPT)
  'Ngành', // G (6)
  'Khối lượng', // H (7) - Number
  'Đơn giá', // I (8) - Number
  'Giá trị gộp', // J (9) - Number
  'Phí', // K (10) - Number
  'Thuế', // L (11) - Number
  'Ghi chú', // M (12)
] as const;

// ----------------------------------------------------------------------------
// 2. TAB "Tiền gửi" (11 cột A..K)
// ----------------------------------------------------------------------------
export const TERM_DEPOSIT_TAB_HEADERS = [
  'ID giao dịch web', // A (0)
  'Mã khoản gửi', // B (1)
  'Ngày gửi', // C (2) - YYYY-MM-DD
  'Pháp nhân', // D (3)
  'Ngân hàng / Tổ chức', // E (4)
  'Tên khoản gửi', // F (5)
  'Số tiền gốc', // G (6) - Number
  'Lãi suất (%/năm)', // H (7) - Number
  'Ngày đáo hạn', // I (8) - YYYY-MM-DD
  'Trạng thái', // J (9) - Đang hiệu lực / Đã đáo hạn / Tất toán trước hạn
  'Ghi chú', // K (10)
] as const;

// ----------------------------------------------------------------------------
// 3. TAB "Giá đóng cửa" (7 cột A..G) — Upsert theo khóa (Mã CP) hoặc (Mã CP + Ngày giá)
// ----------------------------------------------------------------------------
export const CLOSING_PRICE_TAB_HEADERS = [
  'Mã CP', // A (0)
  'Tên công ty', // B (1)
  'Ngành', // C (2)
  'Giá đóng cửa', // D (3) - Number (hoặc trống nếu chưa có)
  'Ngày giá', // E (4) - YYYY-MM-DD
  'Nguồn dữ liệu', // F (5) - google_sheets | market_api
  'Ghi chú nguồn', // G (6)
] as const;

// ----------------------------------------------------------------------------
// 4. TAB "Danh mục tài khoản" (7 cột A..G) — Upsert theo khóa (Mã TK)
// ----------------------------------------------------------------------------
export const INVESTMENT_ACCOUNT_TAB_HEADERS = [
  'Mã TK', // A (0)
  'Pháp nhân', // B (1)
  'Công ty CK / Ngân hàng', // C (2)
  'Loại TK', // D (3) - stock_broker | term_deposit_bank
  'Số dư tiền mặt đầu kỳ', // E (4) - Number
  'Trạng thái', // F (5) - active | closed
  'Ghi chú', // G (6)
] as const;

export const INVESTMENT_TAB_HEADERS_BY_KIND: Record<InvestmentSheetTabKind, readonly string[]> = {
  stock_transactions: STOCK_TX_TAB_HEADERS,
  term_deposits: TERM_DEPOSIT_TAB_HEADERS,
  closing_prices: CLOSING_PRICE_TAB_HEADERS,
  investment_accounts: INVESTMENT_ACCOUNT_TAB_HEADERS,
};

export interface TermDepositSheetPayload {
  idempotencyKey: string;
  businessId: string;
  code: string;
  date: string;
  entityId: string;
  institution: string;
  name: string;
  principalAmount: number;
  expectedYieldPct: number;
  maturityDate?: string;
  status?: 'active' | 'matured' | 'closed';
  note?: string;
  sheetUrl?: string;
  tabName?: string;
}

export interface StockTransactionSheetPayload {
  idempotencyKey: string;
  businessId: string;
  record: StockTransactionRecord;
  sheetUrl?: string;
  tabName?: string;
}

export interface StockClosingPriceSheetPayload {
  idempotencyKey: string;
  businessId: string;
  record: StockClosingPriceRecord;
  entityId: string;
  sheetUrl?: string;
  tabName?: string;
}

export interface InvestmentAccountSheetPayload {
  idempotencyKey: string;
  businessId: string;
  record: InvestmentAccountRecord;
  sheetUrl?: string;
  tabName?: string;
}

function sanitizeSheetText(val: unknown): string {
  const s = String(val ?? '').replace(/[\r\n\t]+/g, ' ').trim();
  if (!s) return '';
  return /^[=+\-@]/.test(s) ? `'${s}` : s;
}

function normalizeHeader(raw: unknown): string {
  return String(raw ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function validateInvestmentTabHeaders(
  kind: InvestmentSheetTabKind,
  headerRow: readonly unknown[],
): { ok: boolean; code?: string; message?: string } {
  const expected = INVESTMENT_TAB_HEADERS_BY_KIND[kind];
  if (!headerRow || headerRow.length < expected.length) {
    return {
      ok: false,
      code: 'INVESTMENT_HEADER_MISMATCH',
      message: `Tab "${INVESTMENT_TAB_DEFAULT_TITLES[kind]}" cần đủ ${expected.length} cột chuẩn (${expected.join(' | ')}), nhưng chỉ đọc được ${headerRow?.length ?? 0} cột.`,
    };
  }
  const seen = new Set<string>();
  for (let i = 0; i < expected.length; i += 1) {
    const actualNorm = normalizeHeader(headerRow[i]);
    const expNorm = normalizeHeader(expected[i]);
    if (!actualNorm) {
      return {
        ok: false,
        code: 'INVESTMENT_MISSING_HEADER',
        message: `Tab "${INVESTMENT_TAB_DEFAULT_TITLES[kind]}" thiếu tiêu đề cột ${i + 1} (kỳ vọng "${expected[i]}").`,
      };
    }
    if (seen.has(actualNorm)) {
      return {
        ok: false,
        code: 'INVESTMENT_DUPLICATE_HEADER',
        message: `Tab "${INVESTMENT_TAB_DEFAULT_TITLES[kind]}" có tiêu đề cột bị trùng "${String(headerRow[i])}".`,
      };
    }
    seen.add(actualNorm);
    if (actualNorm !== expNorm && !actualNorm.includes(expNorm) && !expNorm.includes(actualNorm)) {
      return {
        ok: false,
        code: 'INVESTMENT_HEADER_MISMATCH',
        message: `Tab "${INVESTMENT_TAB_DEFAULT_TITLES[kind]}" lệch tiêu đề cột ${i + 1}: thực tế "${String(headerRow[i])}", kỳ vọng "${expected[i]}".`,
      };
    }
  }
  return { ok: true };
}

// ----------------------------------------------------------------------------
// Per-tab Formatters (4 hàm hoàn toàn tách biệt)
// ----------------------------------------------------------------------------

export function formatStockTransactionRow(
  businessId: string,
  rec: StockTransactionRecord,
): Array<string | number> {
  return [
    sanitizeSheetText(businessId),
    sanitizeSheetText(rec.date),
    sanitizeSheetText(rec.entityId),
    sanitizeSheetText(rec.accountId),
    sanitizeSheetText(rec.type),
    sanitizeSheetText(rec.ticker.trim().toUpperCase()),
    sanitizeSheetText(rec.sector || ''),
    Math.round(Number(rec.quantity) || 0),
    Math.round(Number(rec.price) || 0),
    Math.round(Number(rec.grossAmount) || 0),
    Math.round(Number(rec.feeAmount) || 0),
    Math.round(Number(rec.taxAmount) || 0),
    sanitizeSheetText(rec.note || ''),
  ];
}

export function formatTermDepositRow(payload: TermDepositSheetPayload): Array<string | number> {
  const statusLabel =
    payload.status === 'matured'
      ? 'Đã đáo hạn'
      : payload.status === 'closed'
        ? 'Tất toán trước hạn'
        : 'Đang hiệu lực';
  return [
    sanitizeSheetText(payload.businessId),
    sanitizeSheetText(payload.code),
    sanitizeSheetText(payload.date),
    sanitizeSheetText(payload.entityId),
    sanitizeSheetText(payload.institution),
    sanitizeSheetText(payload.name),
    Math.round(Number(payload.principalAmount) || 0),
    Number.isFinite(payload.expectedYieldPct) ? Number(payload.expectedYieldPct.toFixed(2)) : 0,
    sanitizeSheetText(payload.maturityDate || ''),
    statusLabel,
    sanitizeSheetText(payload.note || ''),
  ];
}

export function formatClosingPriceRow(rec: StockClosingPriceRecord): Array<string | number> {
  return [
    sanitizeSheetText(rec.ticker.trim().toUpperCase()),
    sanitizeSheetText(rec.companyName),
    sanitizeSheetText(rec.sector),
    rec.closePrice !== null && Number.isFinite(rec.closePrice) ? Math.round(rec.closePrice) : '',
    sanitizeSheetText(rec.priceDate),
    sanitizeSheetText(rec.source),
    sanitizeSheetText(rec.sourceLabel),
  ];
}

export function formatInvestmentAccountRow(rec: InvestmentAccountRecord): Array<string | number> {
  return [
    sanitizeSheetText(rec.accountCode.trim().toUpperCase()),
    sanitizeSheetText(rec.entityId),
    sanitizeSheetText(rec.brokerOrBank),
    sanitizeSheetText(rec.accountType),
    Math.round(Number(rec.openingCashBalance) || 0),
    sanitizeSheetText(rec.status),
    sanitizeSheetText(rec.note || ''),
  ];
}

// ----------------------------------------------------------------------------
// Per-tab Readers / Parsers (4 hàm đọc ngược để kiểm chứng & đồng bộ)
// ----------------------------------------------------------------------------

export function parseStockTransactionRowFromSheet(
  row: readonly unknown[],
): StockTransactionRecord | null {
  const businessId = String(row[0] ?? '').trim();
  const date = String(row[1] ?? '').trim();
  const type = String(row[4] ?? '').trim() as StockTransactionType;
  if (!businessId || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !VALID_STOCK_TX_TYPES.includes(type)) {
    return null;
  }
  return {
    id: businessId,
    knaRowId: businessId,
    date,
    entityId: String(row[2] ?? '').trim(),
    accountId: String(row[3] ?? '').trim(),
    type,
    ticker: String(row[5] ?? '').trim().toUpperCase(),
    sector: String(row[6] ?? '').trim() || undefined,
    quantity: Number(row[7] ?? 0) || 0,
    price: Number(row[8] ?? 0) || 0,
    grossAmount: Number(row[9] ?? 0) || 0,
    feeAmount: Number(row[10] ?? 0) || 0,
    taxAmount: Number(row[11] ?? 0) || 0,
    note: String(row[12] ?? '').trim() || undefined,
    updatedAt: new Date().toISOString(),
  };
}

export function parseClosingPriceRowFromSheet(
  row: readonly unknown[],
): StockClosingPriceRecord | null {
  const ticker = String(row[0] ?? '').trim().toUpperCase();
  if (!ticker) return null;
  const rawPrice = String(row[3] ?? '').trim();
  const parsedPrice = rawPrice === '' ? null : Number(rawPrice);
  return {
    ticker,
    companyName: String(row[1] ?? '').trim(),
    sector: String(row[2] ?? '').trim(),
    closePrice: parsedPrice !== null && Number.isFinite(parsedPrice) ? parsedPrice : null,
    priceDate: String(row[4] ?? '').trim(),
    source: String(row[5] ?? '').trim() === 'market_api' ? 'market_api' : 'google_sheets',
    sourceLabel: String(row[6] ?? '').trim() || 'Google Sheets (KNA_Dau_tu · Giá đóng cửa)',
  };
}

export function parseInvestmentAccountRowFromSheet(
  row: readonly unknown[],
): InvestmentAccountRecord | null {
  const accountCode = String(row[0] ?? '').trim().toUpperCase();
  if (!accountCode) return null;
  return {
    id: `inv-acc-${accountCode.toLowerCase()}`,
    accountCode,
    entityId: String(row[1] ?? '').trim(),
    brokerOrBank: String(row[2] ?? '').trim(),
    accountType:
      String(row[3] ?? '').trim() === 'term_deposit_bank' ? 'term_deposit_bank' : 'stock_broker',
    openingCashBalance: Number(row[4] ?? 0) || 0,
    status: String(row[5] ?? '').trim() === 'closed' ? 'closed' : 'active',
    note: String(row[6] ?? '').trim() || undefined,
    updatedAt: new Date().toISOString(),
  };
}

// ----------------------------------------------------------------------------
// Per-tab Validators & Deep Readback Verifiers
// ----------------------------------------------------------------------------

export function validateStockTransactionSheetPayload(
  payload: StockTransactionSheetPayload,
): { ok: boolean; code?: string; message?: string } {
  const rec = payload.record;
  if (!payload.businessId.trim() || !payload.idempotencyKey.trim()) {
    return { ok: false, code: 'MISSING_BUSINESS_ID', message: 'Thiếu ID nghiệp vụ ổn định của giao dịch cổ phiếu.' };
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(rec.date)) {
    return { ok: false, code: 'INVALID_DATE', message: 'Ngày giao dịch cổ phiếu không hợp lệ.' };
  }
  if (!VALID_STOCK_TX_TYPES.includes(rec.type)) {
    return { ok: false, code: 'INVALID_STOCK_TX_TYPE', message: `Loại giao dịch cổ phiếu "${rec.type}" không hợp lệ.` };
  }
  if ((rec.type === 'BUY' || rec.type === 'SELL') && (!rec.ticker.trim() || rec.quantity <= 0 || rec.price <= 0)) {
    return { ok: false, code: 'INVALID_STOCK_ORDER', message: 'Giao dịch Mua/Bán cổ phiếu phải có Mã CP, Khối lượng > 0 và Đơn giá > 0.' };
  }
  return { ok: true };
}

export function verifyStockTransactionReadback(
  expectedBusinessId: string,
  expectedRec: StockTransactionRecord,
  readRow: readonly unknown[],
): { ok: boolean; mismatches: string[] } {
  const mismatches: string[] = [];
  if (String(readRow[0] ?? '').trim() !== expectedBusinessId.trim()) mismatches.push('ID giao dịch web');
  if (String(readRow[1] ?? '').trim() !== expectedRec.date.trim()) mismatches.push('Ngày GD');
  if (String(readRow[4] ?? '').trim() !== expectedRec.type) mismatches.push('Loại GD');
  if (String(readRow[5] ?? '').trim().toUpperCase() !== expectedRec.ticker.trim().toUpperCase()) mismatches.push('Mã CP');
  if (Math.round(Number(readRow[7] ?? NaN)) !== Math.round(expectedRec.quantity)) mismatches.push('Khối lượng');
  if (Math.round(Number(readRow[8] ?? NaN)) !== Math.round(expectedRec.price)) mismatches.push('Đơn giá');
  if (Math.round(Number(readRow[9] ?? NaN)) !== Math.round(expectedRec.grossAmount)) mismatches.push('Giá trị gộp');
  if (Math.round(Number(readRow[10] ?? NaN)) !== Math.round(expectedRec.feeAmount)) mismatches.push('Phí');
  if (Math.round(Number(readRow[11] ?? NaN)) !== Math.round(expectedRec.taxAmount)) mismatches.push('Thuế');
  return { ok: mismatches.length === 0, mismatches };
}

export function verifyTermDepositReadback(
  expected: TermDepositSheetPayload,
  readRow: readonly unknown[],
): { ok: boolean; mismatches: string[] } {
  const mismatches: string[] = [];
  if (String(readRow[0] ?? '').trim() !== expected.businessId.trim()) mismatches.push('ID giao dịch web');
  if (String(readRow[1] ?? '').trim() !== expected.code.trim()) mismatches.push('Mã khoản gửi');
  if (String(readRow[2] ?? '').trim() !== expected.date.trim()) mismatches.push('Ngày gửi');
  if (Math.round(Number(readRow[6] ?? NaN)) !== Math.round(expected.principalAmount)) mismatches.push('Số tiền gốc');
  return { ok: mismatches.length === 0, mismatches };
}

export function verifyClosingPriceReadback(
  expected: StockClosingPriceRecord,
  readRow: readonly unknown[],
): { ok: boolean; mismatches: string[] } {
  const mismatches: string[] = [];
  if (String(readRow[0] ?? '').trim().toUpperCase() !== expected.ticker.trim().toUpperCase()) mismatches.push('Mã CP');
  const readPrice = String(readRow[3] ?? '').trim() === '' ? null : Math.round(Number(readRow[3]));
  const expPrice = expected.closePrice === null ? null : Math.round(expected.closePrice);
  if (readPrice !== expPrice) mismatches.push('Giá đóng cửa');
  if (String(readRow[4] ?? '').trim() !== expected.priceDate.trim()) mismatches.push('Ngày giá');
  return { ok: true && mismatches.length === 0, mismatches };
}

export function verifyInvestmentAccountReadback(
  expected: InvestmentAccountRecord,
  readRow: readonly unknown[],
): { ok: boolean; mismatches: string[] } {
  const mismatches: string[] = [];
  if (String(readRow[0] ?? '').trim().toUpperCase() !== expected.accountCode.trim().toUpperCase()) mismatches.push('Mã TK');
  if (String(readRow[1] ?? '').trim() !== expected.entityId.trim()) mismatches.push('Pháp nhân');
  if (String(readRow[3] ?? '').trim() !== expected.accountType) mismatches.push('Loại TK');
  if (Math.round(Number(readRow[4] ?? NaN)) !== Math.round(expected.openingCashBalance)) mismatches.push('Số dư đầu kỳ');
  return { ok: mismatches.length === 0, mismatches };
}
