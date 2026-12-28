// ============================================================================
// KNA FINANCE HUB V3.1.1 — CANONICAL SCHEMA FOR KNA_Quy_chi_chung · Nhật ký quỹ
// Khớp 100% cấu trúc sổ vận hành thực tế:
// - Header hàng 7 (index 6)
// - Dữ liệu hàng 8..757 (750 dòng đã có sẵn ID cố định Q-000001..Q-000750 tại cột K)
// - 21 cột A..U (indices 0..20)
// - Cột công thức KHÔNG ĐƯỢC GHI ĐÈ: C(2), J(9), R(17), S(18), T(19), U(20)
// - Cột ID cố định KHÔNG ĐƯỢC GHI ĐÈ: K(10)
// ============================================================================

export const COMMON_FUND_HEADER_ROW_NUMBER = 7;
export const COMMON_FUND_DATA_START_ROW = 8;
export const COMMON_FUND_DATA_END_ROW = 757;
export const COMMON_FUND_MAX_CAPACITY_ROWS = 750;

export const COMMON_FUND_COLUMNS = {
  BLANK_A: 0, // A: Trống
  DATE: 1, // B: Ngày tiền vào/ra (INPUT)
  FUND_TX_CODE: 2, // C: Mã giao dịch quỹ (FORMULA)
  TX_TYPE: 3, // D: Loại giao dịch (INPUT - Dropdown)
  DESCRIPTION: 4, // E: Nội dung (INPUT)
  EXPENSE_GROUP: 5, // F: Nhóm chi (INPUT - Dropdown)
  AMOUNT: 6, // G: Số tiền (VND) (INPUT - Number)
  VENDOR: 7, // H: Người nhận / NCC (INPUT)
  NOTE: 8, // I: Ghi chú (INPUT)
  CHECK_STATUS: 9, // J: Kiểm tra (FORMULA -> "Hợp lệ")
  FIXED_ID: 10, // K: ID cố định (PRE-FILLED Q-000001..Q-000750 — DO NOT OVERWRITE)
  PAYMENT_SOURCE: 11, // L: Nguồn thanh toán (INPUT - Dropdown)
  COUNTER_STATEMENT_KEY: 12, // M: Khóa sao kê đối ứng (INPUT)
  VOUCHER_LINK: 13, // N: Chứng từ / link (INPUT)
  BENEFICIARY_UNIT: 14, // O: Đơn vị hưởng chi / dự án (INPUT - Dropdown)
  ORIGINAL_TX_ID: 15, // P: ID giao dịch gốc (INPUT - Required for Bù ứng hộ & Hoàn chi)
  VOUCHER_CONFIRMATION: 16, // Q: Xác nhận chứng từ (INPUT - Dropdown)
  TX_CONTROL: 17, // R: Kiểm soát giao dịch (FORMULA)
  FUND_CASH_DELTA: 18, // S: Biến động tiền quỹ (VND) (FORMULA)
  PERSONAL_ADVANCE_DELTA: 19, // T: Biến động ứng hộ (VND) (FORMULA)
  NET_EXPENSE: 20, // U: Chi ròng (VND) (FORMULA)
} as const;

export const COMMON_FUND_TOTAL_COLUMNS = 21; // A..U

export const COMMON_FUND_FORMULA_COLUMN_INDICES: readonly number[] = [
  COMMON_FUND_COLUMNS.FUND_TX_CODE, // C
  COMMON_FUND_COLUMNS.CHECK_STATUS, // J
  COMMON_FUND_COLUMNS.TX_CONTROL, // R
  COMMON_FUND_COLUMNS.FUND_CASH_DELTA, // S
  COMMON_FUND_COLUMNS.PERSONAL_ADVANCE_DELTA, // T
  COMMON_FUND_COLUMNS.NET_EXPENSE, // U
];

export const COMMON_FUND_PROTECTED_NON_INPUT_INDICES: readonly number[] = [
  COMMON_FUND_COLUMNS.BLANK_A, // A
  COMMON_FUND_COLUMNS.FUND_TX_CODE, // C
  COMMON_FUND_COLUMNS.CHECK_STATUS, // J
  COMMON_FUND_COLUMNS.FIXED_ID, // K
  COMMON_FUND_COLUMNS.TX_CONTROL, // R
  COMMON_FUND_COLUMNS.FUND_CASH_DELTA, // S
  COMMON_FUND_COLUMNS.PERSONAL_ADVANCE_DELTA, // T
  COMMON_FUND_COLUMNS.NET_EXPENSE, // U
];

export const COMMON_FUND_INPUT_COLUMN_INDICES: readonly number[] = [
  COMMON_FUND_COLUMNS.DATE, // B
  COMMON_FUND_COLUMNS.TX_TYPE, // D
  COMMON_FUND_COLUMNS.DESCRIPTION, // E
  COMMON_FUND_COLUMNS.EXPENSE_GROUP, // F
  COMMON_FUND_COLUMNS.AMOUNT, // G
  COMMON_FUND_COLUMNS.VENDOR, // H
  COMMON_FUND_COLUMNS.NOTE, // I
  COMMON_FUND_COLUMNS.PAYMENT_SOURCE, // L
  COMMON_FUND_COLUMNS.COUNTER_STATEMENT_KEY, // M
  COMMON_FUND_COLUMNS.VOUCHER_LINK, // N
  COMMON_FUND_COLUMNS.BENEFICIARY_UNIT, // O
  COMMON_FUND_COLUMNS.ORIGINAL_TX_ID, // P
  COMMON_FUND_COLUMNS.VOUCHER_CONFIRMATION, // Q
];

export const COMMON_FUND_CANONICAL_HEADERS: readonly string[] = [
  '', // A
  'Ngày tiền vào/ra', // B
  'Mã giao dịch quỹ', // C
  'Loại giao dịch', // D
  'Nội dung', // E
  'Nhóm chi', // F
  'Số tiền (VND)', // G
  'Người nhận / NCC', // H
  'Ghi chú', // I
  'Kiểm tra', // J
  'ID cố định', // K
  'Nguồn thanh toán', // L
  'Khóa sao kê đối ứng', // M
  'Chứng từ / link', // N
  'Đơn vị hưởng chi / dự án', // O
  'ID giao dịch gốc', // P
  'Xác nhận chứng từ', // Q
  'Kiểm soát giao dịch', // R
  'Biến động tiền quỹ (VND)', // S
  'Biến động ứng hộ (VND)', // T
  'Chi ròng (VND)', // U
];

export const COMMON_FUND_TX_TYPES = [
  'Cấp quỹ',
  'Bổ sung quỹ',
  'Chi',
  'Hoàn quỹ',
  'Bù ứng hộ',
  'Hoàn chi',
] as const;
export type CommonFundTxType = (typeof COMMON_FUND_TX_TYPES)[number];

export const COMMON_FUND_EXPENSE_GROUPS = [
  'Văn phòng phẩm',
  'Tiếp khách',
  'Đi lại',
  'Sinh hoạt nội bộ',
  'Vận hành văn phòng',
  'Khác',
] as const;
export type CommonFundExpenseGroup = (typeof COMMON_FUND_EXPENSE_GROUPS)[number];

export const COMMON_FUND_PAYMENT_SOURCES = [
  'Tiền quỹ',
  'Ứng hộ cá nhân',
] as const;
export type CommonFundPaymentSource = (typeof COMMON_FUND_PAYMENT_SOURCES)[number];

export const COMMON_FUND_BENEFICIARY_UNITS = [
  'Pháp lý',
  'Thuế',
  'Kế toán',
  'Tài chính',
  'AI – Công nghệ',
  'Marketing',
  'Hành chính',
  'Chi phí chung',
  'Khác',
] as const;
export type CommonFundBeneficiaryUnit = (typeof COMMON_FUND_BENEFICIARY_UNITS)[number];

export const COMMON_FUND_VOUCHER_STATUSES = [
  'Chờ kiểm tra',
  'Đã xác nhận',
  'Từ chối',
] as const;
export type CommonFundVoucherStatus = (typeof COMMON_FUND_VOUCHER_STATUSES)[number];

export type CommonFundOperationKind =
  | 'actual_fund_expense' // Ghi nhận chi thực tế (D=Chi, L=Tiền quỹ)
  | 'personal_advance_expense' // Cá nhân ứng hộ (D=Chi, L=Ứng hộ cá nhân; UI: Tôi ứng trước)
  | 'advance_reimbursement' // Bù ứng hộ (D=Bù ứng hộ, L=Tiền quỹ, P=ID giao dịch gốc)
  | 'expense_refund' // Hoàn chi (D=Hoàn chi, L=Tiền quỹ | Ứng hộ cá nhân, P=ID giao dịch gốc)
  | 'planned_unpaid'; // Khoản dự kiến chưa chi (CHỈ lưu dự kiến, KHÔNG tự ghi Nhật ký quỹ)

export interface CommonFundValidationLists {
  txTypes: readonly string[];
  expenseGroups: readonly string[];
  paymentSources: readonly string[];
  beneficiaryUnits: readonly string[];
  voucherStatuses: readonly string[];
}

export const DEFAULT_COMMON_FUND_VALIDATION_LISTS: CommonFundValidationLists = {
  txTypes: COMMON_FUND_TX_TYPES,
  expenseGroups: COMMON_FUND_EXPENSE_GROUPS,
  paymentSources: COMMON_FUND_PAYMENT_SOURCES,
  beneficiaryUnits: COMMON_FUND_BENEFICIARY_UNITS,
  voucherStatuses: COMMON_FUND_VOUCHER_STATUSES,
};

export interface CommonFundJournalEntryInput {
  date: string; // B: YYYY-MM-DD
  txType: CommonFundTxType | string; // D
  description: string; // E
  expenseGroup: CommonFundExpenseGroup | string; // F
  amount: number; // G (> 0)
  vendor: string; // H
  note?: string; // I
  paymentSource: CommonFundPaymentSource | string; // L ("Tiền quỹ" | "Ứng hộ cá nhân")
  counterStatementKey?: string; // M
  voucherLink?: string; // N
  beneficiaryUnit: CommonFundBeneficiaryUnit | string; // O
  originalTxId?: string; // P (bắt buộc cho Bù ứng hộ & Hoàn chi)
  voucherStatus?: CommonFundVoucherStatus | string; // Q (mặc định "Chờ kiểm tra")
}

export interface ExpectedCommonFundDeltas {
  fundCashDelta: number; // S
  personalAdvanceDelta: number; // T
  netExpense: number; // U
}

/**
 * Quy đổi nhãn thân thiện trên giao diện Chị A ("Tôi ứng trước") sang giá trị chuẩn của cột L ("Ứng hộ cá nhân").
 */
export function normalizeCommonFundPaymentSource(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed === 'Tôi ứng trước' || trimmed === 'Ứng hộ cá nhân') {
    return 'Ứng hộ cá nhân';
  }
  if (trimmed === 'Tiền quỹ') {
    return 'Tiền quỹ';
  }
  return trimmed;
}

export function formatFixedCommonFundId(dataIndex1Based: number): string {
  return `Q-${String(dataIndex1Based).padStart(6, '0')}`;
}

export function isValidFixedCommonFundId(value: unknown): boolean {
  return /^Q-\d{6}$/.test(String(value ?? '').trim());
}

export function expectedFixedIdForRowNumber(rowNumber: number): string | null {
  if (rowNumber < COMMON_FUND_DATA_START_ROW || rowNumber > COMMON_FUND_DATA_END_ROW) {
    return null;
  }
  return formatFixedCommonFundId(rowNumber - COMMON_FUND_DATA_START_ROW + 1);
}

/**
 * Kiểm tra một dòng trong vùng hàng 8..757 có đang TRỐNG NGHIỆP VỤ hay không.
 * Bỏ qua cột A (trống), cột công thức (C, J, R, S, T, U) và cột ID chuẩn bị sẵn K (Q-000001..Q-000750).
 */
export function isCommonFundRowBusinessEmpty(row: readonly unknown[]): boolean {
  const fixedId = String(row[COMMON_FUND_COLUMNS.FIXED_ID] ?? '').trim();
  if (!isValidFixedCommonFundId(fixedId)) {
    return false;
  }
  const businessInputCols = [
    COMMON_FUND_COLUMNS.DATE,
    COMMON_FUND_COLUMNS.TX_TYPE,
    COMMON_FUND_COLUMNS.DESCRIPTION,
    COMMON_FUND_COLUMNS.EXPENSE_GROUP,
    COMMON_FUND_COLUMNS.AMOUNT,
    COMMON_FUND_COLUMNS.VENDOR,
    COMMON_FUND_COLUMNS.NOTE,
    COMMON_FUND_COLUMNS.PAYMENT_SOURCE,
    COMMON_FUND_COLUMNS.COUNTER_STATEMENT_KEY,
    COMMON_FUND_COLUMNS.VOUCHER_LINK,
    COMMON_FUND_COLUMNS.BENEFICIARY_UNIT,
    COMMON_FUND_COLUMNS.ORIGINAL_TX_ID,
  ];
  return businessInputCols.every((colIdx) => String(row[colIdx] ?? '').trim() === '');
}

/**
 * Tính biến động kỳ vọng ở các cột công thức S (Biến động tiền quỹ), T (Biến động ứng hộ), U (Chi ròng)
 * theo đúng quy tắc kế toán của sổ KNA_Quy_chi_chung · Nhật ký quỹ.
 */
export function computeExpectedCommonFundDeltas(params: {
  txType: string;
  paymentSource: string;
  amount: number;
}): ExpectedCommonFundDeltas | null {
  const amt = Math.round(Number(params.amount) || 0);
  if (amt <= 0) return null;
  const txType = params.txType.trim();
  const source = normalizeCommonFundPaymentSource(params.paymentSource);

  switch (txType) {
    case 'Chi':
      if (source === 'Tiền quỹ') {
        return { fundCashDelta: -amt, personalAdvanceDelta: 0, netExpense: amt };
      }
      if (source === 'Ứng hộ cá nhân') {
        return { fundCashDelta: 0, personalAdvanceDelta: amt, netExpense: amt };
      }
      return null;

    case 'Bù ứng hộ':
      // Quỹ chi tiền hoàn trả cho người đã ứng hộ -> tiền quỹ giảm, dư nợ ứng hộ giảm, chi ròng = 0 (đã tính lúc chi)
      return { fundCashDelta: -amt, personalAdvanceDelta: -amt, netExpense: 0 };

    case 'Hoàn chi':
      if (source === 'Ứng hộ cá nhân') {
        return { fundCashDelta: 0, personalAdvanceDelta: -amt, netExpense: -amt };
      }
      return { fundCashDelta: amt, personalAdvanceDelta: 0, netExpense: -amt };

    case 'Cấp quỹ':
    case 'Bổ sung quỹ':
      return { fundCashDelta: amt, personalAdvanceDelta: 0, netExpense: 0 };

    case 'Hoàn quỹ':
      return { fundCashDelta: -amt, personalAdvanceDelta: 0, netExpense: 0 };

    default:
      return null;
  }
}

export interface OriginalTxReferenceRow {
  fixedId: string;
  txType: string;
  paymentSource: string;
  amount: number;
  originalTxId?: string;
  description?: string;
  date?: string;
}

/**
 * Tính số tiền còn lại được phép Bù ứng hộ hoặc Hoàn chi cho một giao dịch gốc (cột K -> liên kết cột P).
 */
export function computeRemainingAmountForOriginalTx(params: {
  originalFixedId: string;
  targetTxType: 'Bù ứng hộ' | 'Hoàn chi';
  existingRows: readonly OriginalTxReferenceRow[];
}): {
  found: boolean;
  originalAmount: number;
  usedAmount: number;
  remainingAmount: number;
  eligible: boolean;
  reason?: string;
} {
  const targetId = params.originalFixedId.trim();
  const orig = params.existingRows.find((r) => r.fixedId.trim() === targetId);
  if (!orig) {
    return {
      found: false,
      originalAmount: 0,
      usedAmount: 0,
      remainingAmount: 0,
      eligible: false,
      reason: `Không tìm thấy giao dịch gốc ${targetId} trong Nhật ký quỹ.`,
    };
  }

  if (params.targetTxType === 'Bù ứng hộ') {
    if (orig.txType !== 'Chi' || normalizeCommonFundPaymentSource(orig.paymentSource) !== 'Ứng hộ cá nhân') {
      return {
        found: true,
        originalAmount: orig.amount,
        usedAmount: 0,
        remainingAmount: 0,
        eligible: false,
        reason: `Giao dịch gốc ${targetId} không phải khoản Chi bằng Ứng hộ cá nhân nên không thể Bù ứng hộ.`,
      };
    }
  } else if (params.targetTxType === 'Hoàn chi') {
    if (orig.txType !== 'Chi') {
      return {
        found: true,
        originalAmount: orig.amount,
        usedAmount: 0,
        remainingAmount: 0,
        eligible: false,
        reason: `Giao dịch gốc ${targetId} không phải khoản Chi nên không thể Hoàn chi.`,
      };
    }
  }

  const usedAmount = params.existingRows
    .filter(
      (r) =>
        (r.originalTxId ?? '').trim() === targetId &&
        (r.txType === 'Bù ứng hộ' || r.txType === 'Hoàn chi'),
    )
    .reduce((sum, r) => sum + Math.max(0, Math.round(Number(r.amount) || 0)), 0);

  const originalAmount = Math.max(0, Math.round(Number(orig.amount) || 0));
  const remainingAmount = Math.max(0, originalAmount - usedAmount);

  return {
    found: true,
    originalAmount,
    usedAmount,
    remainingAmount,
    eligible: remainingAmount > 0,
    reason:
      remainingAmount <= 0
        ? `Giao dịch gốc ${targetId} đã được bù/hoàn đủ (${originalAmount.toLocaleString('vi-VN')} đ).`
        : undefined,
  };
}

export function validateCommonFundEntryInput(params: {
  input: CommonFundJournalEntryInput;
  validationLists?: CommonFundValidationLists;
  canConfirmVoucher?: boolean;
  existingRows?: readonly OriginalTxReferenceRow[];
}): {
  ok: boolean;
  code?: string;
  message?: string;
  normalizedPaymentSource: string;
  normalizedVoucherStatus: CommonFundVoucherStatus;
} {
  const lists = params.validationLists ?? DEFAULT_COMMON_FUND_VALIDATION_LISTS;
  const { input } = params;
  const txType = String(input.txType ?? '').trim();
  const expenseGroup = String(input.expenseGroup ?? '').trim();
  const paymentSource = normalizeCommonFundPaymentSource(String(input.paymentSource ?? ''));
  const beneficiaryUnit = String(input.beneficiaryUnit ?? '').trim();
  const voucherStatusRaw = String(input.voucherStatus ?? 'Chờ kiểm tra').trim() || 'Chờ kiểm tra';
  const amount = Math.round(Number(input.amount) || 0);

  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(input.date ?? '').trim())) {
    return {
      ok: false,
      code: 'INVALID_DATE',
      message: 'Ngày tiền vào/ra không hợp lệ (cần định dạng YYYY-MM-DD).',
      normalizedPaymentSource: paymentSource,
      normalizedVoucherStatus: 'Chờ kiểm tra',
    };
  }

  if (!txType || !lists.txTypes.includes(txType)) {
    return {
      ok: false,
      code: 'INVALID_TX_TYPE',
      message: `Loại giao dịch "${txType || '(trống)'}" không hợp lệ. Sổ Nhật ký quỹ chỉ chấp nhận: ${lists.txTypes.join(', ')}.`,
      normalizedPaymentSource: paymentSource,
      normalizedVoucherStatus: 'Chờ kiểm tra',
    };
  }

  if (!String(input.description ?? '').trim()) {
    return {
      ok: false,
      code: 'MISSING_DESCRIPTION',
      message: 'Vui lòng nhập nội dung giao dịch.',
      normalizedPaymentSource: paymentSource,
      normalizedVoucherStatus: 'Chờ kiểm tra',
    };
  }

  if (!Number.isFinite(amount) || amount <= 0) {
    return {
      ok: false,
      code: 'INVALID_AMOUNT',
      message: 'Số tiền phải lớn hơn 0.',
      normalizedPaymentSource: paymentSource,
      normalizedVoucherStatus: 'Chờ kiểm tra',
    };
  }

  const requiresExpenseGroup = txType === 'Chi' || txType === 'Hoàn chi';
  if (requiresExpenseGroup) {
    if (!expenseGroup || !lists.expenseGroups.includes(expenseGroup)) {
      return {
        ok: false,
        code: 'INVALID_EXPENSE_GROUP',
        message: `Nhóm chi "${expenseGroup || '(trống)'}" không khớp danh mục chuẩn của sổ (${lists.expenseGroups.join(', ')}).`,
        normalizedPaymentSource: paymentSource,
        normalizedVoucherStatus: 'Chờ kiểm tra',
      };
    }
  } else if (expenseGroup && !lists.expenseGroups.includes(expenseGroup)) {
    return {
      ok: false,
      code: 'INVALID_EXPENSE_GROUP',
      message: `Nhóm chi "${expenseGroup}" không thuộc danh mục hợp lệ của sổ.`,
      normalizedPaymentSource: paymentSource,
      normalizedVoucherStatus: 'Chờ kiểm tra',
    };
  }

  if (!paymentSource || !lists.paymentSources.includes(paymentSource)) {
    return {
      ok: false,
      code: 'INVALID_PAYMENT_SOURCE',
      message: `Thiếu hoặc sai Nguồn thanh toán ("${paymentSource || '(trống)'}"). Chỉ chấp nhận: ${lists.paymentSources.join(', ')}.`,
      normalizedPaymentSource: paymentSource,
      normalizedVoucherStatus: 'Chờ kiểm tra',
    };
  }

  if (txType === 'Bù ứng hộ' && paymentSource !== 'Tiền quỹ') {
    return {
      ok: false,
      code: 'INVALID_REIMBURSEMENT_SOURCE',
      message: 'Nghiệp vụ Bù ứng hộ phải sử dụng Nguồn thanh toán là "Tiền quỹ".',
      normalizedPaymentSource: paymentSource,
      normalizedVoucherStatus: 'Chờ kiểm tra',
    };
  }

  if (beneficiaryUnit && !lists.beneficiaryUnits.includes(beneficiaryUnit)) {
    return {
      ok: false,
      code: 'INVALID_BENEFICIARY_UNIT',
      message: `Đơn vị hưởng chi "${beneficiaryUnit}" không thuộc danh mục hợp lệ (${lists.beneficiaryUnits.join(', ')}).`,
      normalizedPaymentSource: paymentSource,
      normalizedVoucherStatus: 'Chờ kiểm tra',
    };
  }
  if (txType === 'Chi' && !beneficiaryUnit) {
    return {
      ok: false,
      code: 'MISSING_BENEFICIARY_UNIT',
      message: 'Vui lòng chọn Đơn vị hưởng chi / dự án.',
      normalizedPaymentSource: paymentSource,
      normalizedVoucherStatus: 'Chờ kiểm tra',
    };
  }

  if (!lists.voucherStatuses.includes(voucherStatusRaw)) {
    return {
      ok: false,
      code: 'INVALID_VOUCHER_STATUS',
      message: `Trạng thái Xác nhận chứng từ "${voucherStatusRaw}" không hợp lệ.`,
      normalizedPaymentSource: paymentSource,
      normalizedVoucherStatus: 'Chờ kiểm tra',
    };
  }

  if (voucherStatusRaw !== 'Chờ kiểm tra' && !params.canConfirmVoucher) {
    return {
      ok: false,
      code: 'FORBIDDEN_VOUCHER_CONFIRMATION',
      message: 'Chỉ người có quyền xác nhận chứng từ mới được chuyển trạng thái cột Q sang "Đã xác nhận" hoặc "Từ chối".',
      normalizedPaymentSource: paymentSource,
      normalizedVoucherStatus: 'Chờ kiểm tra',
    };
  }

  if (txType === 'Bù ứng hộ' || txType === 'Hoàn chi') {
    const origId = String(input.originalTxId ?? '').trim();
    if (!origId) {
      return {
        ok: false,
        code: 'MISSING_ORIGINAL_TX_ID',
        message: `Nghiệp vụ "${txType}" bắt buộc phải liên kết ID giao dịch gốc ở cột P (VD: Q-000001).`,
        normalizedPaymentSource: paymentSource,
        normalizedVoucherStatus: voucherStatusRaw as CommonFundVoucherStatus,
      };
    }
    if (!isValidFixedCommonFundId(origId)) {
      return {
        ok: false,
        code: 'INVALID_ORIGINAL_TX_ID',
        message: `ID giao dịch gốc "${origId}" không đúng định dạng ID cố định của sổ (Q-000001..Q-000750).`,
        normalizedPaymentSource: paymentSource,
        normalizedVoucherStatus: voucherStatusRaw as CommonFundVoucherStatus,
      };
    }
    if (params.existingRows && params.existingRows.length > 0) {
      const check = computeRemainingAmountForOriginalTx({
        originalFixedId: origId,
        targetTxType: txType,
        existingRows: params.existingRows,
      });
      if (!check.found || !check.eligible) {
        return {
          ok: false,
          code: 'INVALID_ORIGINAL_TX_REFERENCE',
          message: check.reason ?? `Không thể đối chiếu giao dịch gốc ${origId}.`,
          normalizedPaymentSource: paymentSource,
          normalizedVoucherStatus: voucherStatusRaw as CommonFundVoucherStatus,
        };
      }
      if (amount > check.remainingAmount) {
        return {
          ok: false,
          code: 'EXCEEDS_ORIGINAL_TX_REMAINING',
          message: `Số tiền ${txType} (${amount.toLocaleString('vi-VN')} đ) vượt quá số tiền còn lại của giao dịch gốc ${origId} (${check.remainingAmount.toLocaleString('vi-VN')} đ).`,
          normalizedPaymentSource: paymentSource,
          normalizedVoucherStatus: voucherStatusRaw as CommonFundVoucherStatus,
        };
      }
    }
  }

  return {
    ok: true,
    normalizedPaymentSource: paymentSource,
    normalizedVoucherStatus: voucherStatusRaw as CommonFundVoucherStatus,
  };
}

/**
 * Kiểm tra tính toàn vẹn của hàng tiêu đề 7 (21 cột A..U) trên tab Nhật ký quỹ.
 * Nếu thiếu cột bắt buộc, trùng tên cột hoặc lệch vị trí cột chuẩn -> dừng ghi ngay!
 */
export function validateCommonFundHeaderRow(headerRow: readonly unknown[]): {
  ok: boolean;
  code?: string;
  message?: string;
} {
  if (!headerRow || headerRow.length < COMMON_FUND_TOTAL_COLUMNS) {
    return {
      ok: false,
      code: 'HEADER_SCHEMA_MISMATCH',
      message: `Hàng tiêu đề 7 của Nhật ký quỹ phải có đủ ${COMMON_FUND_TOTAL_COLUMNS} cột (A..U), nhưng chỉ tìm thấy ${headerRow?.length ?? 0} cột. Đã dừng ghi để bảo vệ sổ.`,
    };
  }

  const normalize = (val: unknown) =>
    String(val ?? '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/g, 'd')
      .replace(/Đ/g, 'D')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();

  // Phát hiện trùng tên cột (bỏ qua cột A trống)
  const seen = new Map<string, number>();
  for (let i = 1; i < COMMON_FUND_TOTAL_COLUMNS; i += 1) {
    const token = normalize(headerRow[i]);
    if (!token) {
      return {
        ok: false,
        code: 'MISSING_HEADER_COLUMN',
        message: `Thiếu tiêu đề bắt buộc tại cột ${String.fromCharCode(65 + i)} (kỳ vọng "${COMMON_FUND_CANONICAL_HEADERS[i]}"). Đã dừng ghi.`,
      };
    }
    if (seen.has(token)) {
      return {
        ok: false,
        code: 'DUPLICATE_HEADER_COLUMN',
        message: `Phát hiện trùng tiêu đề cột "${String(headerRow[i])}" tại cột ${String.fromCharCode(65 + seen.get(token)!)} và ${String.fromCharCode(65 + i)}. Đã dừng ghi.`,
      };
    }
    seen.set(token, i);
  }

  const expectedKeywords: Array<{ col: number; label: string; patterns: string[] }> = [
    { col: COMMON_FUND_COLUMNS.DATE, label: 'B - Ngày tiền vào/ra', patterns: ['ngay'] },
    { col: COMMON_FUND_COLUMNS.FUND_TX_CODE, label: 'C - Mã giao dịch quỹ', patterns: ['ma giao dich'] },
    { col: COMMON_FUND_COLUMNS.TX_TYPE, label: 'D - Loại giao dịch', patterns: ['loai giao dich'] },
    { col: COMMON_FUND_COLUMNS.DESCRIPTION, label: 'E - Nội dung', patterns: ['noi dung'] },
    { col: COMMON_FUND_COLUMNS.EXPENSE_GROUP, label: 'F - Nhóm chi', patterns: ['nhom chi'] },
    { col: COMMON_FUND_COLUMNS.AMOUNT, label: 'G - Số tiền (VND)', patterns: ['so tien'] },
    { col: COMMON_FUND_COLUMNS.VENDOR, label: 'H - Người nhận / NCC', patterns: ['nguoi nhan', 'ncc'] },
    { col: COMMON_FUND_COLUMNS.NOTE, label: 'I - Ghi chú', patterns: ['ghi chu'] },
    { col: COMMON_FUND_COLUMNS.CHECK_STATUS, label: 'J - Kiểm tra', patterns: ['kiem tra'] },
    { col: COMMON_FUND_COLUMNS.FIXED_ID, label: 'K - ID cố định', patterns: ['id co dinh'] },
    { col: COMMON_FUND_COLUMNS.PAYMENT_SOURCE, label: 'L - Nguồn thanh toán', patterns: ['nguon thanh toan'] },
    { col: COMMON_FUND_COLUMNS.COUNTER_STATEMENT_KEY, label: 'M - Khóa sao kê đối ứng', patterns: ['khoa sao ke'] },
    { col: COMMON_FUND_COLUMNS.VOUCHER_LINK, label: 'N - Chứng từ / link', patterns: ['chung tu'] },
    { col: COMMON_FUND_COLUMNS.BENEFICIARY_UNIT, label: 'O - Đơn vị hưởng chi / dự án', patterns: ['don vi huong'] },
    { col: COMMON_FUND_COLUMNS.ORIGINAL_TX_ID, label: 'P - ID giao dịch gốc', patterns: ['id giao dich goc'] },
    { col: COMMON_FUND_COLUMNS.VOUCHER_CONFIRMATION, label: 'Q - Xác nhận chứng từ', patterns: ['xac nhan chung tu'] },
    { col: COMMON_FUND_COLUMNS.TX_CONTROL, label: 'R - Kiểm soát giao dịch', patterns: ['kiem soat'] },
    { col: COMMON_FUND_COLUMNS.FUND_CASH_DELTA, label: 'S - Biến động tiền quỹ', patterns: ['bien dong tien quy'] },
    { col: COMMON_FUND_COLUMNS.PERSONAL_ADVANCE_DELTA, label: 'T - Biến động ứng hộ', patterns: ['bien dong ung ho'] },
    { col: COMMON_FUND_COLUMNS.NET_EXPENSE, label: 'U - Chi ròng', patterns: ['chi rong'] },
  ];

  for (const req of expectedKeywords) {
    const token = normalize(headerRow[req.col]);
    const matched = req.patterns.some((p) => token.includes(p));
    if (!matched) {
      return {
        ok: false,
        code: 'HEADER_COLUMN_POSITION_MISMATCH',
        message: `Cấu trúc sổ khác chuẩn tại ${req.label}: tiêu đề thực tế là "${String(headerRow[req.col] ?? '')}". Đã dừng ghi để tránh lệch cột.`,
      };
    }
  }

  return { ok: true };
}
