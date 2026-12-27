import type {
  AccountCutoffBalance,
  AccountMonthlyReconciliation,
  AllocationCandidateSuggestion,
  AllocationResolutionStatus,
  ApprovedReceivableReduction,
  BankAccountRecord,
  BankStatementCheckpoint,
  BusinessKeyRecord,
  CashBalanceBridge,
  CashflowGroup,
  ComputedContractSummary,
  ComputedExpenseMetrics,
  ComputedInstallmentState,
  ContractRecord,
  ExpenseRecord,
  ForecastInstallmentLineItem,
  ForecastScenarioPreset,
  InstallmentReconciliationContext,
  InternalTransferGroupStatus,
  InternalTransferStatus,
  InvestmentCashflowEvent,
  InvestmentForecastItemDetail,
  InvestmentRecord,
  LedgerCategory,
  LongTermReceivableItem,
  MonthlyReconciliationRow,
  OverdueForecastItemDetail,
  OverdueReceivableAssessment,
  PendingReconciliationBasis,
  PendingReconciliationForecastItem,
  ProjectForecastScheduleInput,
  ReceiptAllocationAnalysis,
  ReceiptAllocationRecord,
  ReceiptTimelinessRow,
  ReconciliationAllocationOverride,
  ReconciliationAllocationSplit,
  ReconciliationConflictWarning,
  ReconciliationStatus,
  RecurringDateConvention,
  ResolvedReceiptAllocation,
  SheetValidationIssue,
  StrictDateCellResult,
  StrictNumberCellResult,
  SubmissionRecord,
  SuspectedDuplicateGroup,
  SyncRecordStatus,
  TransactionAllocationSummary,
  TransactionRecord,
  UnifiedPaymentStatus,
  UnifiedPaymentStatusTone,
  UnmatchedInstallmentWarning,
  UnscheduledForecastItem,
  UserProfile,
  WeeklyForecastBucket,
  WorkspaceConfig,
} from './types.ts';

export const UNIFIED_PAYMENT_STATUS_META: Record<
  UnifiedPaymentStatus,
  { label: string; tone: UnifiedPaymentStatusTone }
> = {
  upcoming: { label: 'Chưa đến hạn', tone: 'neutral' },
  unpaid: { label: 'Chưa thu', tone: 'neutral' },
  partial: { label: 'Thu một phần', tone: 'info' },
  paid: { label: 'Đã thu đủ', tone: 'success' },
  overpaid: { label: 'Thu thừa', tone: 'info' },
  overdue_unpaid: { label: 'Quá hạn chưa thu', tone: 'danger' },
  overdue_partial: { label: 'Quá hạn còn thiếu', tone: 'danger' },
  pending_reconciliation: { label: 'Chờ đối soát', tone: 'warning' },
  pending_allocation: { label: 'Chờ phân bổ', tone: 'warning' },
  reduction_settled: { label: 'Đã xử lý giảm trừ', tone: 'success' },
};

export function resolveUnifiedPaymentStatusMeta(status: UnifiedPaymentStatus): {
  label: string;
  tone: UnifiedPaymentStatusTone;
} {
  return UNIFIED_PAYMENT_STATUS_META[status];
}

export function buildReconciliationOverrideId(sourceRecordId: string): string {
  return `recon__${sourceRecordId.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
}

export interface ContractSummaryOptions {
  reconciliationOverrides?: readonly ReconciliationAllocationOverride[];
  approvedReductions?: readonly ApprovedReceivableReduction[];
}

/**
 * Chuẩn hóa mã nghiệp vụ theo đặc tả KNA:
 * bỏ khoảng trắng đầu/cuối, chuẩn Unicode NFC và không phân biệt hoa/thường (IN HOA).
 */
export function normalizeCodeValue(raw: string): string {
  return raw.trim().normalize('NFC').toUpperCase();
}

/**
 * Chuẩn hóa email Google viết thường để đối chiếu danh sách cho phép (Allowlist).
 */
export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

/**
 * Kiểm tra đường dẫn ngoài an toàn (chỉ cho phép giao thức http: hoặc https:, chặn javascript:/data:).
 */
export function safeExternalUrl(raw?: string): string | null {
  const trimmed = (raw || '').trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Xác định bản ghi còn hiệu lực tính vào số liệu tài chính (loại trừ bản ghi `source_removed`).
 */
export function isActiveRecord(record?: { syncStatus?: SyncRecordStatus } | null): boolean {
  return Boolean(record && record.syncStatus !== 'source_removed');
}

function resolveAccountForTransaction(
  tx: TransactionRecord,
  accountsById: Map<string, BankAccountRecord>,
  accountsByEntityCode: Map<string, BankAccountRecord>,
): BankAccountRecord | undefined {
  const byId = accountsById.get(tx.accountId);
  if (byId) return byId;
  if (tx.accountCode) {
    return accountsByEntityCode.get(`${tx.entityId}::${normalizeCodeValue(tx.accountCode)}`);
  }
  return undefined;
}

function resolveAccountOpeningDate(
  tx: TransactionRecord,
  accountsById: Map<string, BankAccountRecord>,
  accountsByEntityCode: Map<string, BankAccountRecord>,
  fallbackDate: string,
): string {
  const acc = resolveAccountForTransaction(tx, accountsById, accountsByEntityCode);
  if (acc?.openingBalanceDate) return acc.openingBalanceDate;
  return fallbackDate;
}

/**
 * Tạo ID tài liệu tất định cho đánh giá khoản quá hạn theo hợp đồng & mã đợt.
 */
export function buildOverdueAssessmentKey(contractId: string, installmentCode: string): string {
  const safeContract = contractId.trim().replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 110);
  const safeInst = normalizeCodeValue(installmentCode).replace(/[^A-Z0-9_-]/g, '_').slice(0, 60);
  return `${safeContract}__${safeInst}`;
}

/**
 * Số ngày cuối cùng của một tháng (xử lý chính xác tháng 28/29/30/31 và năm nhuận).
 */
export function getLastDayOfMonth(year: number, month1Based: number): number {
  return new Date(Date.UTC(year, month1Based, 0)).getUTCDate();
}

/**
 * Trả về ngày Thứ Sáu cuối cùng của tháng theo định dạng YYYY-MM-DD (UTC, không lệch múi giờ).
 */
export function getLastFridayOfMonthISO(year: number, month1Based: number): string {
  const lastDay = getLastDayOfMonth(year, month1Based);
  const dow = new Date(Date.UTC(year, month1Based - 1, lastDay)).getUTCDay(); // 0=CN..5=T6, 6=T7
  const offset = (dow - 5 + 7) % 7;
  const fridayDay = lastDay - offset;
  return `${String(year).padStart(4, '0')}-${String(month1Based).padStart(2, '0')}-${String(fridayDay).padStart(2, '0')}`;
}

/**
 * Cộng tháng an toàn không bao giờ tràn ngày sang tháng sau (ví dụ 31/01/2027 + 1 tháng KHÔNG tràn thành 03/03/2027).
 * Hỗ trợ 2 quy ước minh bạch:
 * - `last_friday_of_month` (mặc định KNA): chốt Thứ Sáu cuối cùng của tháng đích (31/01/2027 + 1 tháng -> 26/02/2027).
 * - `end_of_month_clamp`: kẹp đúng ngày cuối tháng thực tế và giữ ngày gốc (31/01/2027 + 1 tháng -> 28/02/2027, + 2 tháng -> 31/03/2027).
 */
export function addMonthsISO(
  baseISO: string,
  monthsToAdd: number,
  convention: RecurringDateConvention = 'last_friday_of_month',
): string {
  if (!isValidCalendarDate(baseISO)) return '';
  const [y, m, d] = baseISO.split('-').map(Number);
  if (monthsToAdd === 0) return baseISO;

  const totalMonths = y * 12 + (m - 1) + monthsToAdd;
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonth = (((totalMonths % 12) + 12) % 12) + 1;

  if (convention === 'last_friday_of_month') {
    return getLastFridayOfMonthISO(targetYear, targetMonth);
  }

  const targetLastDay = getLastDayOfMonth(targetYear, targetMonth);
  const clampedDay = Math.min(d, targetLastDay);
  return `${String(targetYear).padStart(4, '0')}-${String(targetMonth).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}`;
}

/**
 * Kiểm tra một ngày giao dịch có nằm trong cửa sổ mở khóa kỳ tạm thời còn hiệu lực hay không.
 */
export function isDateWithinActiveUnlockWindow(
  dateISO: string,
  workspace: Pick<WorkspaceConfig, 'periodUnlockWindow'>,
  actorUid?: string,
  nowMs: number = Date.now(),
): boolean {
  const win = workspace.periodUnlockWindow;
  if (!win) return false;
  if (actorUid && win.unlockedByUid !== actorUid) return false;
  if (!win.reason || win.reason.trim().length < 10) return false;
  if (!isValidCalendarDate(win.unlockedFromDate) || !isValidCalendarDate(win.unlockedThroughDate)) {
    return false;
  }
  if (typeof win.expiresAtMs !== 'number' || nowMs > win.expiresAtMs) return false;
  return dateISO >= win.unlockedFromDate && dateISO <= win.unlockedThroughDate;
}

/**
 * Tạo ID tài liệu tất định cho mốc đối chiếu sao kê ngân hàng theo tài khoản & tháng.
 */
export function buildBankStatementCheckpointId(accountId: string, monthKey: string): string {
  const safeAcc = accountId.trim().replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 96);
  const safeMonth = monthKey.trim().replace(/[^0-9-]/g, '').slice(0, 7);
  return `${safeAcc}__${safeMonth}`;
}

/**
 * Kiểm tra giao dịch có đủ căn cứ chứng từ sao kê + xác nhận kế toán hay chưa.
 * - KHÔNG coi "đã nhập từ Sheet" là đã có chứng từ đối chiếu.
 */
export function hasTransactionVoucherEvidence(tx: TransactionRecord): boolean {
  return Boolean(tx.confirmedByAccounting && tx.statementCode?.trim());
}

/**
 * Vế THU chuyển nội bộ chưa có chứng từ / chưa xác nhận tuyệt đối KHÔNG được tính là tiền đang khả dụng.
 */
export function isExcludedUnverifiedInternalInflow(tx: TransactionRecord): boolean {
  return (
    resolveTransactionFlowGroup(tx) === 'internal_transfer' &&
    tx.direction === 'inflow' &&
    !hasTransactionVoucherEvidence(tx)
  );
}

/**
 * Tính số dư tiền mặt thực tế khả dụng của một pháp nhân tính đến trước mốc `referenceDateISO`:
 * - Tính riêng từng tài khoản theo ĐÚNG `openingBalanceDate` của chính tài khoản đó trước khi cộng gộp.
 * - KHÔNG dùng `openingBalanceDate` của tài khoản đầu tiên áp cho tài khoản khác.
 * - KHÔNG tính vế THU chuyển nội bộ chưa có chứng từ vào tiền đang khả dụng.
 */
export function computeEntityCurrentCash(params: {
  entityId: string;
  bankAccounts: BankAccountRecord[];
  transactions: TransactionRecord[];
  referenceDateISO: string;
  fallbackOpeningDate: string;
}): number {
  const { entityId, bankAccounts, transactions, referenceDateISO, fallbackOpeningDate } = params;
  const entityAccounts = bankAccounts.filter((a) => a.entityId === entityId);

  const accountsById = new Map<string, BankAccountRecord>();
  const accountsByEntityCode = new Map<string, BankAccountRecord>();
  const balanceByAccountId = new Map<string, number>();

  for (const acc of entityAccounts) {
    accountsById.set(acc.id, acc);
    accountsByEntityCode.set(`${acc.entityId}::${normalizeCodeValue(acc.accountCode)}`, acc);
    balanceByAccountId.set(acc.id, acc.openingBalance);
  }

  let unassignedActivity = 0;
  for (const tx of transactions) {
    if (!isActiveRecord(tx)) continue;
    if (tx.entityId !== entityId) continue;
    if (isExcludedUnverifiedInternalInflow(tx)) continue;
    const matchedAcc = resolveAccountForTransaction(tx, accountsById, accountsByEntityCode);
    const txOpeningDate = matchedAcc?.openingBalanceDate || fallbackOpeningDate;
    if (tx.date >= txOpeningDate && tx.date < referenceDateISO) {
      const signed = tx.direction === 'inflow' ? tx.amount : -tx.amount;
      if (matchedAcc) {
        balanceByAccountId.set(matchedAcc.id, (balanceByAccountId.get(matchedAcc.id) ?? 0) + signed);
      } else {
        unassignedActivity += signed;
      }
    }
  }

  let total = unassignedActivity;
  for (const bal of balanceByAccountId.values()) {
    total += bal;
  }
  return total;
}

/**
 * Tạo Firestore Document ID an toàn (^[a-zA-Z0-9_-]+$, <= 128 ký tự) từ địa chỉ email.
 */
export function buildEmailDocId(rawEmail: string): string {
  const email = normalizeEmail(rawEmail);
  const safePrefix = email.replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 48);
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < email.length; i += 1) {
    const c = email.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= c + i;
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  const hash = `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
  return `em_${safePrefix || 'user'}_${hash}`.slice(0, 120);
}

/**
 * Tạo khóa chuẩn hóa duy nhất gồm: loại sổ + pháp nhân + mã đã trim/NFC/IN HOA.
 */
export function buildNormalizedBusinessKey(
  ledgerType: LedgerCategory,
  entityId: string,
  rawCode: string,
): string {
  const normEntity = entityId.trim().normalize('NFC').toUpperCase();
  const normCode = normalizeCodeValue(rawCode);
  return `${ledgerType}::${normEntity}::${normCode}`;
}

/**
 * Chuẩn hóa đoạn khóa nghiệp vụ an toàn (`^[A-Z0-9_-]+$`) dùng chung 1-1 giữa client và Firestore Rules.
 */
export function canonicalBusinessKeySegment(raw: string): string {
  return raw
    .trim()
    .normalize('NFC')
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '_');
}

/**
 * Tạo Firestore Document ID tất định (không cần hàm băm ngoài Rules) để Firestore Rules
 * có thể trực tiếp kiểm tra tính duy nhất của mã hợp đồng / khoản chi bằng `existsAfter` + `getAfter`.
 */
export function buildBusinessKeyDocId(
  ledgerType: LedgerCategory,
  entityId: string,
  rawCode: string,
): string {
  const safeEntity = canonicalBusinessKeySegment(entityId).slice(0, 64);
  const safeCode = canonicalBusinessKeySegment(rawCode).slice(0, 100);
  return `${ledgerType}__${safeEntity}__${safeCode}`.slice(0, 200);
}

/**
 * Phân tích số tiền có hỗ trợ dấu phân cách hàng nghìn (dấu phẩy, dấu chấm hoặc khoảng trắng).
 * Báo lỗi (trả về null) nếu chuỗi không hợp lệ.
 */
export function parseFinancialNumber(input: string | number): number | null {
  if (typeof input === 'number') {
    return Number.isFinite(input) ? input : null;
  }
  const trimmed = input.trim().replace(/[₫đVNDvnd%]/g, '').trim();
  if (!trimmed || trimmed.toUpperCase() === 'NA') return null;

  if (!/^-?[\d.,\s]+$/.test(trimmed)) return null;

  const compact = trimmed.replace(/\s+/g, '');
  const hasComma = compact.includes(',');
  const hasDot = compact.includes('.');

  let normalized = compact;
  if (hasComma && hasDot) {
    const lastComma = compact.lastIndexOf(',');
    const lastDot = compact.lastIndexOf('.');
    if (lastComma > lastDot) {
      normalized = compact.replace(/\./g, '').replace(',', '.');
    } else {
      normalized = compact.replace(/,/g, '');
    }
  } else if (hasComma) {
    if (/^-?\d{1,3}(,\d{3})+$/.test(compact)) {
      normalized = compact.replace(/,/g, '');
    } else if (/^-?\d+,\d{1,2}$/.test(compact)) {
      normalized = compact.replace(',', '.');
    } else {
      return null;
    }
  } else if (hasDot) {
    if (/^-?\d{1,3}(\.\d{3})+$/.test(compact)) {
      normalized = compact.replace(/\./g, '');
    } else if (/^-?\d+\.\d{1,2}$/.test(compact)) {
      normalized = compact;
    } else {
      return null;
    }
  }

  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Kiểm tra ngày lịch hợp lệ (chặn tuyệt đối các ngày vô lý như 31/02, 2026-02-31, 31/04...).
 * Hỗ trợ đầu vào YYYY-MM-DD hoặc DD/MM/YYYY và trả về chuỗi chuẩn YYYY-MM-DD nếu hợp lệ.
 */
export function parseAndValidateCalendarDate(input: string): string | null {
  const raw = input.trim();
  if (!raw || raw === '-' || raw.toUpperCase() === 'NA') return null;

  let year: number;
  let month: number;
  let day: number;

  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  const vnMatch = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(raw);

  if (isoMatch) {
    year = Number(isoMatch[1]);
    month = Number(isoMatch[2]);
    day = Number(isoMatch[3]);
  } else if (vnMatch) {
    day = Number(vnMatch[1]);
    month = Number(vnMatch[2]);
    year = Number(vnMatch[3]);
  } else {
    return null;
  }

  if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }

  const probe = new Date(Date.UTC(year, month - 1, day));
  if (
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() !== month - 1 ||
    probe.getUTCDate() !== day
  ) {
    return null;
  }

  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function isValidCalendarDate(input: string): boolean {
  return parseAndValidateCalendarDate(input) !== null;
}

/**
 * Phân tích nghiêm ngặt một ô số tài chính, phân biệt rõ:
 * - 'empty': ô để trống (hoặc chỉ có khoảng trắng)
 * - 'zero': người dùng nhập tường minh số 0 (ví dụ "0", "0,00", "0 đ")
 * - 'valid': số hợp lệ khác 0
 * - 'invalid': có nội dung nhưng không phải số hợp lệ (ví dụ "abc", "12tr", "12,34,56", "NA")
 */
export function parseStrictFinancialCell(input: unknown): StrictNumberCellResult {
  if (input === null || input === undefined) {
    return { kind: 'empty', value: null, raw: '' };
  }
  if (typeof input === 'number') {
    if (!Number.isFinite(input)) {
      return { kind: 'invalid', value: null, raw: String(input) };
    }
    if (input === 0) {
      return { kind: 'zero', value: 0, raw: '0' };
    }
    return { kind: 'valid', value: input, raw: String(input) };
  }
  const raw = String(input).trim();
  if (raw === '') {
    return { kind: 'empty', value: null, raw: '' };
  }
  const parsed = parseFinancialNumber(raw);
  if (parsed === null) {
    return { kind: 'invalid', value: null, raw };
  }
  if (parsed === 0) {
    return { kind: 'zero', value: 0, raw };
  }
  return { kind: 'valid', value: parsed, raw };
}

/**
 * Phân tích nghiêm ngặt một ô ngày lịch, phân biệt rõ:
 * - 'empty': ô để trống
 * - 'valid': ngày lịch hợp lệ (YYYY-MM-DD hoặc DD/MM/YYYY)
 * - 'invalid': ô có nội dung nhưng sai định dạng hoặc ngày không tồn tại (vd 31/02/2026)
 */
export function parseStrictDateCell(input: unknown): StrictDateCellResult {
  if (input === null || input === undefined) {
    return { kind: 'empty', value: null, raw: '' };
  }
  const raw = String(input).trim();
  if (raw === '') {
    return { kind: 'empty', value: null, raw: '' };
  }
  const parsed = parseAndValidateCalendarDate(raw);
  if (!parsed) {
    return { kind: 'invalid', value: null, raw };
  }
  return { kind: 'valid', value: parsed, raw };
}

/**
 * Cộng số ngày lịch hoặc số ngày làm việc (tính Thứ 2 đến Thứ 6, theo quy tắc `7LV` của file KNA).
 */
export function addPaymentTermToDate(baseISO: string, termRule: string): string {
  const validBase = parseAndValidateCalendarDate(baseISO);
  if (!validBase) return '';
  const cleaned = termRule.trim().toUpperCase();
  if (!cleaned) return validBase;

  const workingMatch = /^(\d+)\s*LV$/.exec(cleaned);
  if (workingMatch) {
    return addWorkingDaysISO(validBase, Number(workingMatch[1]));
  }
  const calDays = Number(cleaned);
  if (Number.isFinite(calDays) && calDays >= 0) {
    return addDaysISO(validBase, Math.round(calDays));
  }
  return validBase;
}

export function addWorkingDaysISO(isoDate: string, workingDays: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  let remaining = Math.max(0, Math.round(workingDays));
  while (remaining > 0) {
    dt.setUTCDate(dt.getUTCDate() + 1);
    const dayOfWeek = dt.getUTCDay(); // 0 = Sun, 6 = Sat
    if (dayOfWeek !== 0 && dayOfWeek !== 6) {
      remaining -= 1;
    }
  }
  return dt.toISOString().slice(0, 10);
}

export function diffDaysISO(laterISO: string, earlierISO: string): number | null {
  const a = parseAndValidateCalendarDate(laterISO);
  const b = parseAndValidateCalendarDate(earlierISO);
  if (!a || !b) return null;
  const [ay, am, ad] = a.split('-').map(Number);
  const [by, bm, bd] = b.split('-').map(Number);
  const tA = Date.UTC(ay, am - 1, ad);
  const tB = Date.UTC(by, bm - 1, bd);
  return Math.round((tA - tB) / 86_400_000);
}

/**
 * Lấy ngày hiện tại theo múi giờ Việt Nam (Asia/Ho_Chi_Minh) dạng YYYY-MM-DD.
 */
export function getVietnamTodayISO(now: Date = new Date()): string {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return formatter.format(now);
}

/**
 * Kiểm tra giao dịch thực tế có rơi vào kỳ đã khóa sổ hay không (txDate <= closedThroughDate).
 */
export function isDateLocked(txDate: string, closedThroughDate: string): boolean {
  if (!closedThroughDate || !txDate) return false;
  return txDate <= closedThroughDate;
}

/**
 * Kiểm tra quyền thao tác theo vai trò (Action-Gated UI & Policy).
 */
export function canUserPerformAction(
  user: UserProfile | null,
  action:
    | 'create_contract'
    | 'edit_contract'
    | 'approve_due_date'
    | 'create_expense'
    | 'edit_expense'
    | 'confirm_actual'
    | 'create_adjustment'
    | 'submit_draft'
    | 'approve_submission'
    | 'export_master'
    | 'manage_workspace'
    | 'manage_users',
  entityId?: string,
): boolean {
  if (!user || !user.active) return false;
  if (
    entityId &&
    user.entityScopes.length > 0 &&
    user.role !== 'admin' &&
    !user.entityScopes.includes(entityId)
  ) {
    return false;
  }

  switch (action) {
    case 'manage_workspace':
    case 'manage_users':
      return user.role === 'admin';
    case 'export_master':
      return user.role === 'admin' || (user.role === 'finance' && user.canExportMaster);
    case 'approve_due_date':
    case 'approve_submission':
      return user.role === 'admin' || user.role === 'finance';
    case 'confirm_actual':
    case 'create_adjustment':
      return user.role === 'admin' || user.role === 'accounting';
    case 'create_contract':
    case 'edit_contract':
      return user.role === 'admin' || user.role === 'finance';
    case 'create_expense':
    case 'edit_expense':
      return (
        user.role === 'admin' ||
        user.role === 'finance' ||
        user.role === 'accounting' ||
        user.role === 'department' ||
        user.role === 'shared_fund' ||
        user.role === 'legal'
      );
    case 'submit_draft':
      return true;
    default:
      return false;
  }
}

/**
 * Bộ lọc hồ sơ theo phạm vi pháp nhân và phòng ban (giữ tương thích đầy đủ với bộ kiểm thử).
 */
export function filterSubmissionsForUser(
  submissions: SubmissionRecord[],
  user: UserProfile | null,
): SubmissionRecord[] {
  if (!user || !user.active) return [];
  if (user.role === 'admin') return submissions;

  if (
    user.role === 'department' ||
    user.role === 'shared_fund' ||
    user.role === 'legal'
  ) {
    return submissions.filter((s) => s.submittedByUid === user.uid);
  }

  const hasEntityScope = user.entityScopes.length > 0;
  const hasDeptScope = user.departmentScopes.length > 0;
  const isScopedApprover = hasEntityScope || hasDeptScope;

  if (!isScopedApprover) {
    return submissions;
  }

  return submissions.filter((sub) => {
    if (!Array.isArray(sub.lines) || sub.lines.length === 0) {
      return false;
    }

    return sub.lines.every((line) => {
      const entityOk = !hasEntityScope || user.entityScopes.includes(line.entityId);
      const deptOk = !hasDeptScope || user.departmentScopes.includes(line.department);
      return entityOk && deptOk;
    });
  });
}

/**
 * Bộ máy đối chiếu Sổ Tiền Thực Duy Nhất & Phân bổ Tiền thực nhận (N–N):
 * - Giao dịch thu chi (`transactions`) là nguồn tiền thực DUY NHẤT.
 * - Tiền thực nhận (`allocations`) là lớp phân bổ vào hợp đồng & đợt thu, liên kết qua ID giao dịch / KNA_ROW_ID hoặc Mã sao kê duy nhất.
 * - Khoản chưa ghép được (hoặc sai pháp nhân / chiều chi / trùng mã sao kê / sai hợp đồng): KHÔNG tính vào tiền thực, KHÔNG trừ công nợ và sinh gợi ý ghép giao dịch.
 * - Tổng phân bổ trỏ về cùng 1 giao dịch vượt quá `tx.amount`: chặn phần vượt (tổng hiệu lực <= tx.amount) và đưa vào danh sách cảnh báo.
 * - Theo dõi đầy đủ phần tiền thực thu hoạt động chưa được phân bổ hết (`unallocatedOperatingTransactions`).
 */
export function analyzeReceiptAllocations(params: {
  transactions: TransactionRecord[];
  allocations: ReceiptAllocationRecord[];
  contracts: ContractRecord[];
  entityFilter?: string;
  asOfDateISO?: string;
}): ReceiptAllocationAnalysis {
  const { transactions, allocations, contracts, entityFilter, asOfDateISO } = params;
  const isAll = !entityFilter || entityFilter === 'ALL';
  const hasCutoff = Boolean(asOfDateISO && isValidCalendarDate(asOfDateISO));

  const activeTxs = transactions.filter(
    (t) =>
      isActiveRecord(t) &&
      (isAll || t.entityId === entityFilter) &&
      (!hasCutoff || t.date <= asOfDateISO!),
  );
  const activeAllTxs = transactions.filter(
    (t) => isActiveRecord(t) && (!hasCutoff || t.date <= asOfDateISO!),
  );
  const activeAllocations = allocations.filter(
    (a) =>
      isActiveRecord(a) &&
      (isAll || a.entityId === entityFilter) &&
      (!hasCutoff || !a.receiptDate || !isValidCalendarDate(a.receiptDate) || a.receiptDate <= asOfDateISO!),
  );
  const activeContracts = contracts.filter(isActiveRecord);

  // Lookup maps trên toàn bộ giao dịch hiệu lực (để phát hiện chính xác lỗi lệch pháp nhân)
  const txById = new Map<string, TransactionRecord>();
  const txByKnaRowId = new Map<string, TransactionRecord[]>();
  const txByEntityStatement = new Map<string, TransactionRecord[]>();
  const txByGlobalStatement = new Map<string, TransactionRecord[]>();

  for (const tx of activeAllTxs) {
    txById.set(tx.id, tx);
    if (tx.knaRowId?.trim()) {
      const k = normalizeCodeValue(tx.knaRowId);
      const list = txByKnaRowId.get(k) ?? [];
      list.push(tx);
      txByKnaRowId.set(k, list);
    }
    if (tx.statementCode?.trim()) {
      const normStmt = normalizeCodeValue(tx.statementCode);
      const entKey = `${tx.entityId}::${normStmt}`;
      const entList = txByEntityStatement.get(entKey) ?? [];
      entList.push(tx);
      txByEntityStatement.set(entKey, entList);

      const globalList = txByGlobalStatement.get(normStmt) ?? [];
      globalList.push(tx);
      txByGlobalStatement.set(normStmt, globalList);
    }
  }

  const contractById = new Map<string, ContractRecord>();
  const contractByEntityCode = new Map<string, ContractRecord>();
  const contractByGlobalCode = new Map<string, ContractRecord[]>();

  for (const c of activeContracts) {
    contractById.set(c.id, c);
    const normCode = normalizeCodeValue(c.code);
    contractByEntityCode.set(`${c.entityId}::${normCode}`, c);
    const list = contractByGlobalCode.get(normCode) ?? [];
    list.push(c);
    contractByGlobalCode.set(normCode, list);
  }

  interface ProvisionalResolution {
    allocation: ReceiptAllocationRecord;
    status: AllocationResolutionStatus;
    matchedTransaction?: TransactionRecord;
    matchedBy?: 'transaction_id' | 'kna_row_id' | 'statement_code';
    matchedContract?: ContractRecord;
    reasonMessage?: string;
    eligibleForBudget: boolean;
    hasInvalidInstallment: boolean;
  }

  const provisionalList: ProvisionalResolution[] = [];

  for (const alloc of activeAllocations) {
    const rawTxLink = alloc.linkedTransactionId?.trim() || '';
    const rawStmt = alloc.statementCode?.trim() || '';

    let matchedTx: TransactionRecord | undefined;
    let matchedBy: ProvisionalResolution['matchedBy'];
    let linkFailureStatus: AllocationResolutionStatus | null = null;
    let linkFailureReason = '';

    if (rawTxLink) {
      const directById = txById.get(rawTxLink);
      if (directById) {
        matchedTx = directById;
        matchedBy = 'transaction_id';
      } else {
        const byKna = txByKnaRowId.get(normalizeCodeValue(rawTxLink)) ?? [];
        if (byKna.length === 1) {
          matchedTx = byKna[0];
          matchedBy = 'kna_row_id';
        } else if (byKna.length > 1) {
          linkFailureStatus = 'unmatched_ambiguous_statement';
          linkFailureReason = `Mã liên kết "${rawTxLink}" khớp tới ${byKna.length} giao dịch khác nhau — không thể tự ghép.`;
        }
      }
      if (!matchedTx && !linkFailureStatus && !rawStmt) {
        linkFailureStatus = 'unmatched_tx_not_found';
        linkFailureReason = `Không tìm thấy giao dịch gốc có ID/KNA_ROW_ID "${rawTxLink}" trên tab Giao dịch thu chi.`;
      }
    }

    if (!matchedTx && !linkFailureStatus && rawStmt) {
      const normStmt = normalizeCodeValue(rawStmt);
      const sameEntityMatches = txByEntityStatement.get(`${alloc.entityId}::${normStmt}`) ?? [];
      const sameEntityInflows = sameEntityMatches.filter((t) => t.direction === 'inflow');

      if (sameEntityInflows.length === 1) {
        matchedTx = sameEntityInflows[0];
        matchedBy = 'statement_code';
      } else if (sameEntityInflows.length > 1) {
        linkFailureStatus = 'unmatched_ambiguous_statement';
        linkFailureReason = `Mã sao kê "${rawStmt}" xuất hiện trên ${sameEntityInflows.length} giao dịch thu cùng pháp nhân ${alloc.entityId} — hãy điền cột ID giao dịch để ghép đích danh.`;
      } else if (sameEntityMatches.length > 0) {
        linkFailureStatus = 'unmatched_tx_not_inflow';
        linkFailureReason = `Mã sao kê "${rawStmt}" chỉ khớp giao dịch CHI (outflow), không thể phân bổ vào Tiền thực nhận.`;
      } else {
        const globalMatches = txByGlobalStatement.get(normStmt) ?? [];
        if (globalMatches.length > 0) {
          linkFailureStatus = 'unmatched_entity_mismatch';
          linkFailureReason = `Mã sao kê "${rawStmt}" thuộc pháp nhân ${globalMatches[0].entityId}, khác pháp nhân ${alloc.entityId} (tuyệt đối không cấn tiền chéo pháp nhân).`;
        } else {
          linkFailureStatus = 'unmatched_tx_not_found';
          linkFailureReason = rawTxLink
            ? `Không tìm thấy giao dịch khớp ID "${rawTxLink}" hoặc mã sao kê "${rawStmt}".`
            : `Không tìm thấy giao dịch thu có mã sao kê "${rawStmt}" trên tab Giao dịch thu chi.`;
        }
      }
    }

    if (!matchedTx && !linkFailureStatus) {
      linkFailureStatus = 'unmatched_missing_link';
      linkFailureReason =
        'Dòng Tiền thực nhận chưa điền ID giao dịch hoặc Mã sao kê để liên kết với sổ Giao dịch thu chi.';
    }

    // Kiểm tra pháp nhân và chiều dòng tiền của giao dịch khớp được
    if (matchedTx && !linkFailureStatus) {
      if (matchedTx.entityId !== alloc.entityId) {
        linkFailureStatus = 'unmatched_entity_mismatch';
        linkFailureReason = `Giao dịch gốc (${matchedTx.statementCode || matchedTx.knaRowId || matchedTx.id}) thuộc pháp nhân ${matchedTx.entityId}, không khớp pháp nhân ${alloc.entityId} — chặn cấn tiền chéo pháp nhân.`;
        matchedTx = undefined;
      } else if (matchedTx.direction !== 'inflow') {
        linkFailureStatus = 'unmatched_tx_not_inflow';
        linkFailureReason = `Giao dịch gốc (${matchedTx.statementCode || matchedTx.knaRowId || matchedTx.id}) là khoản CHI (outflow), không thể ghi nhận Tiền thực nhận.`;
        matchedTx = undefined;
      }
    }

    // Tìm hợp đồng hợp lệ trong CÙNG pháp nhân
    let matchedContract: ContractRecord | undefined;
    if (alloc.contractId) {
      const candidate = contractById.get(alloc.contractId);
      if (candidate && candidate.entityId === alloc.entityId) {
        matchedContract = candidate;
      }
    }
    if (!matchedContract && alloc.contractCode?.trim()) {
      matchedContract = contractByEntityCode.get(
        `${alloc.entityId}::${normalizeCodeValue(alloc.contractCode)}`,
      );
    }

    if (linkFailureStatus || !matchedTx) {
      provisionalList.push({
        allocation: alloc,
        status: linkFailureStatus || 'unmatched_tx_not_found',
        matchedContract,
        reasonMessage: linkFailureReason,
        eligibleForBudget: false,
        hasInvalidInstallment: false,
      });
      continue;
    }

    if (!matchedContract) {
      const otherEntityContracts = alloc.contractCode?.trim()
        ? contractByGlobalCode.get(normalizeCodeValue(alloc.contractCode)) ?? []
        : [];
      const crossEntityHint =
        otherEntityContracts.length > 0
          ? ` (mã "${alloc.contractCode}" chỉ tồn tại ở pháp nhân ${otherEntityContracts[0].entityId} — không cấn chéo pháp nhân)`
          : '';
      provisionalList.push({
        allocation: alloc,
        status: 'invalid_contract',
        matchedTransaction: matchedTx,
        matchedBy,
        reasonMessage: `Không tìm thấy hợp đồng "${alloc.contractCode || '(trống)'}" thuộc pháp nhân ${alloc.entityId}${crossEntityHint}.`,
        eligibleForBudget: false,
        hasInvalidInstallment: false,
      });
      continue;
    }

    const rawInst = alloc.installmentCode?.trim() || '';
    const hasInvalidInstallment =
      Boolean(rawInst) &&
      !matchedContract.installments.some(
        (inst) => normalizeCodeValue(inst.code) === normalizeCodeValue(rawInst),
      );

    provisionalList.push({
      allocation: alloc,
      status: hasInvalidInstallment ? 'invalid_installment' : 'matched',
      matchedTransaction: matchedTx,
      matchedBy,
      matchedContract,
      reasonMessage: hasInvalidInstallment
        ? `Mã đợt "${rawInst}" không nằm trong lịch đợt của hợp đồng ${matchedContract.code}.`
        : undefined,
      eligibleForBudget: true,
      hasInvalidInstallment,
    });
  }

  // Áp trần phân bổ theo từng giao dịch gốc (tổng appliedAmount <= tx.amount) theo thứ tự xác định
  const eligibleByTxId = new Map<string, ProvisionalResolution[]>();
  for (const item of provisionalList) {
    if (!item.eligibleForBudget || !item.matchedTransaction) continue;
    const list = eligibleByTxId.get(item.matchedTransaction.id) ?? [];
    list.push(item);
    eligibleByTxId.set(item.matchedTransaction.id, list);
  }

  const appliedMap = new Map<
    string,
    {
      status: AllocationResolutionStatus;
      appliedAmount: number;
      blockedExcessAmount: number;
      reasonMessage?: string;
    }
  >();

  for (const [txId, items] of eligibleByTxId.entries()) {
    const tx = txById.get(txId)!;
    const ordered = [...items].sort((a, b) => {
      const dateA = a.allocation.receiptDate || tx.date;
      const dateB = b.allocation.receiptDate || tx.date;
      if (dateA !== dateB) return dateA.localeCompare(dateB);
      const idA = a.allocation.knaRowId || a.allocation.id;
      const idB = b.allocation.knaRowId || b.allocation.id;
      return idA.localeCompare(idB);
    });

    let remainingBudget = Math.max(0, tx.amount);
    for (const item of ordered) {
      const declared = Math.max(0, item.allocation.allocatedAmount);
      if (declared <= remainingBudget) {
        remainingBudget -= declared;
        appliedMap.set(item.allocation.id, {
          status: item.hasInvalidInstallment ? 'invalid_installment' : 'matched',
          appliedAmount: declared,
          blockedExcessAmount: 0,
          reasonMessage: item.reasonMessage,
        });
      } else if (remainingBudget > 0) {
        const applied = remainingBudget;
        const blocked = declared - applied;
        remainingBudget = 0;
        appliedMap.set(item.allocation.id, {
          status: 'capped_over_allocation',
          appliedAmount: applied,
          blockedExcessAmount: blocked,
          reasonMessage: `Tổng phân bổ vượt số tiền giao dịch gốc (${formatVND(tx.amount)}): chỉ ghi nhận ${formatVND(applied)}, chặn phần vượt ${formatVND(blocked)}.`,
        });
      } else {
        appliedMap.set(item.allocation.id, {
          status: 'blocked_over_allocation',
          appliedAmount: 0,
          blockedExcessAmount: declared,
          reasonMessage: `Giao dịch gốc (${formatVND(tx.amount)}) đã phân bổ đủ 100% — chặn toàn bộ phần vượt ${formatVND(declared)}.`,
        });
      }
    }
  }

  // Xây dựng kết quả tạm cho từng phân bổ (chưa gắn suggestions)
  const resolvedAllocations: ResolvedReceiptAllocation[] = provisionalList.map((item) => {
    const alloc = item.allocation;
    const budgetOutcome = appliedMap.get(alloc.id);
    const status = budgetOutcome?.status ?? item.status;
    const appliedAmount = budgetOutcome?.appliedAmount ?? 0;
    const blockedExcessAmount = budgetOutcome?.blockedExcessAmount ?? 0;
    const isApplied = appliedAmount > 0;
    const effectiveDate = item.matchedTransaction?.date || alloc.receiptDate || '';

    const normInst = alloc.installmentCode ? normalizeCodeValue(alloc.installmentCode) : '';
    const matchedInst = item.matchedContract?.installments.find(
      (i) => normalizeCodeValue(i.code) === normInst,
    );
    const expectedDueDate = alloc.expectedDueDate || matchedInst?.dueDate || '';
    const delayDays =
      effectiveDate && expectedDueDate ? diffDaysISO(effectiveDate, expectedDueDate) : null;

    return {
      allocation: alloc,
      status,
      isApplied,
      appliedAmount,
      blockedExcessAmount,
      matchedTransaction: item.matchedTransaction,
      matchedBy: item.matchedBy,
      matchedContract: item.matchedContract,
      reasonMessage: budgetOutcome?.reasonMessage ?? item.reasonMessage,
      suggestions: [],
      effectiveDate,
      expectedDueDate,
      delayDays,
    };
  });

  // Tổng hợp theo từng giao dịch thu (inflow) trong phạm vi
  const resolvedByTxId = new Map<string, ResolvedReceiptAllocation[]>();
  for (const res of resolvedAllocations) {
    if (!res.matchedTransaction) continue;
    const list = resolvedByTxId.get(res.matchedTransaction.id) ?? [];
    list.push(res);
    resolvedByTxId.set(res.matchedTransaction.id, list);
  }

  const remainingByTxId = new Map<string, number>();
  const transactionSummaries: TransactionAllocationSummary[] = [];

  for (const tx of activeTxs) {
    if (tx.direction !== 'inflow') continue;
    const linked = resolvedByTxId.get(tx.id) ?? [];
    const totalDeclaredAllocated = linked
      .filter((r) => r.status !== 'invalid_contract')
      .reduce((s, r) => s + Math.max(0, r.allocation.allocatedAmount), 0);
    const totalAppliedAllocated = linked.reduce((s, r) => s + r.appliedAmount, 0);
    const blockedExcessAmount = linked.reduce((s, r) => s + r.blockedExcessAmount, 0);
    const unallocatedAmount = Math.max(0, tx.amount - totalAppliedAllocated);
    remainingByTxId.set(tx.id, unallocatedAmount);

    transactionSummaries.push({
      transaction: tx,
      totalDeclaredAllocated,
      totalAppliedAllocated,
      blockedExcessAmount,
      unallocatedAmount,
      isOverAllocated: blockedExcessAmount > 0,
      allocationCount: linked.length,
      allocations: linked,
    });
  }

  // Sinh gợi ý giao dịch sao kê tiềm năng cho các dòng Tiền thực nhận chưa ghép được
  const unmatchedStatuses = new Set<AllocationResolutionStatus>([
    'unmatched_missing_link',
    'unmatched_tx_not_found',
    'unmatched_tx_not_inflow',
    'unmatched_entity_mismatch',
    'unmatched_ambiguous_statement',
  ]);

  const inflowTxsByEntity = new Map<string, TransactionRecord[]>();
  for (const tx of activeAllTxs) {
    if (tx.direction !== 'inflow') continue;
    const list = inflowTxsByEntity.get(tx.entityId) ?? [];
    list.push(tx);
    inflowTxsByEntity.set(tx.entityId, list);
  }

  for (const res of resolvedAllocations) {
    if (!unmatchedStatuses.has(res.status)) continue;
    const alloc = res.allocation;
    const entityCandidates = inflowTxsByEntity.get(alloc.entityId) ?? [];
    const scored: AllocationCandidateSuggestion[] = [];

    for (const tx of entityCandidates) {
      const rem = remainingByTxId.get(tx.id) ?? tx.amount;
      let score = 0;
      const reasons: string[] = [];

      if (Math.round(rem) === Math.round(alloc.allocatedAmount)) {
        score += 55;
        reasons.push('Khớp đúng số dư chưa phân bổ');
      } else if (Math.round(tx.amount) === Math.round(alloc.allocatedAmount)) {
        score += 45;
        reasons.push('Khớp đúng số tiền giao dịch');
      } else if (rem >= alloc.allocatedAmount) {
        score += 20;
        reasons.push('Đủ số dư chưa phân bổ');
      }

      if (alloc.receiptDate) {
        const diff = diffDaysISO(tx.date, alloc.receiptDate);
        if (diff !== null) {
          const absDiff = Math.abs(diff);
          if (absDiff === 0) {
            score += 35;
            reasons.push('Cùng ngày sao kê');
          } else if (absDiff <= 3) {
            score += 20;
            reasons.push(`Chênh ${absDiff} ngày`);
          } else if (absDiff <= 7) {
            score += 10;
            reasons.push(`Trong vòng ${absDiff} ngày`);
          }
        }
      }

      const normDesc = tx.description.toLowerCase();
      if (alloc.contractCode && normDesc.includes(alloc.contractCode.trim().toLowerCase())) {
        score += 25;
        reasons.push('Diễn giải chứa mã HĐ');
      }
      if (
        alloc.statementCode &&
        tx.statementCode &&
        normalizeCodeValue(tx.statementCode).includes(
          normalizeCodeValue(alloc.statementCode).slice(0, 6),
        )
      ) {
        score += 15;
        reasons.push('Gần giống mã sao kê');
      }

      if (resolveTransactionFlowGroup(tx) === 'operating') {
        score += 10;
      }

      if (score >= 30 && rem > 0) {
        scored.push({
          transactionId: tx.id,
          knaRowId: tx.knaRowId,
          statementCode: tx.statementCode,
          date: tx.date,
          amount: tx.amount,
          remainingUnallocated: rem,
          description: tx.description,
          score,
          matchReason: reasons.join(' · ') || 'Cùng pháp nhân, còn dư chưa phân bổ',
        });
      }
    }

    res.suggestions = scored.sort((a, b) => b.score - a.score || b.date.localeCompare(a.date)).slice(0, 3);
  }

  const appliedAllocations = resolvedAllocations.filter((r) => r.isApplied);
  const unmatchedAllocations = resolvedAllocations.filter(
    (r) => unmatchedStatuses.has(r.status) || r.status === 'invalid_contract',
  );
  const overAllocatedAllocations = resolvedAllocations.filter(
    (r) => r.status === 'capped_over_allocation' || r.status === 'blocked_over_allocation',
  );

  const operatingInflowSummaries = transactionSummaries.filter(
    (s) => resolveTransactionFlowGroup(s.transaction) === 'operating',
  );
  const overAllocatedTransactions = transactionSummaries.filter((s) => s.isOverAllocated);
  const unallocatedOperatingTransactions = operatingInflowSummaries
    .filter((s) => s.unallocatedAmount > 0)
    .sort((a, b) => b.transaction.date.localeCompare(a.transaction.date));

  const totalOperatingInflowCash = operatingInflowSummaries.reduce(
    (s, item) => s + item.transaction.amount,
    0,
  );
  const totalAppliedAllocatedCash = operatingInflowSummaries.reduce(
    (s, item) => s + item.totalAppliedAllocated,
    0,
  );
  const totalUnallocatedOperatingCash = operatingInflowSummaries.reduce(
    (s, item) => s + item.unallocatedAmount,
    0,
  );
  const totalBlockedExcessAmount = overAllocatedTransactions.reduce(
    (s, item) => s + item.blockedExcessAmount,
    0,
  );
  const totalUnmatchedDeclaredAmount = unmatchedAllocations.reduce(
    (s, r) => s + Math.max(0, r.allocation.allocatedAmount),
    0,
  );

  return {
    resolvedAllocations,
    appliedAllocations,
    unmatchedAllocations,
    overAllocatedAllocations,
    transactionSummaries,
    overAllocatedTransactions,
    unallocatedOperatingTransactions,
    totalOperatingInflowCash,
    totalAppliedAllocatedCash,
    totalUnallocatedOperatingCash,
    totalBlockedExcessAmount,
    totalUnmatchedDeclaredAmount,
  };
}

/**
 * Nguồn sự thật duy nhất về Trạng thái thanh toán & Đối soát công nợ hợp đồng / từng đợt thu:
 * - Khi có lớp phân bổ `receiptAllocations` (hoặc `precomputedAnalysis`), CHỈ trừ công nợ từ các phân bổ đã ghép xác thực với giao dịch thực và đã khống chế trần <= số tiền giao dịch gốc.
 * - Khi không truyền `receiptAllocations` (tương thích ngược), đọc trực tiếp `tx.contractId`.
 * - TUYỆT ĐỐI KHÔNG tự động gán ngầm khoản thu có mã đợt sai (VD: DOT-99) vào DOT-1 hay bất kỳ đợt nào! Khoản sai mã đợt được tách riêng vào `invalidInstallmentAmount` + `unmatchedWarnings` (trạng thái `Chờ phân bổ`), và đợt mở bị ảnh hưởng mang trạng thái `Chờ đối soát` cho đến khi Admin xử lý phân bổ nội bộ (có Audit Log, không ghi đè Google Sheets).
 * - Chỉ cấn trừ tự động phần thu vượt (overpayment) của một đợt HỢP LỆ sang các đợt còn thiếu TRONG CÙNG HỢP ĐỒNG theo hạn thu sớm nhất.
 * - Chỉ đánh dấu đợt `Đã thu đủ` (`isPaid = true`) khi `remaining === 0` và `totalApplied + approvedReductionAmount >= expectedAmount`.
 * - Phần vượt toàn bộ hợp đồng theo dõi riêng vào `contractOverpayment`, tuyệt đối KHÔNG cấn sang hợp đồng hoặc pháp nhân khác.
 */
export function computeContractSummary(
  contract: ContractRecord,
  allTransactions: TransactionRecord[],
  referenceDateISO: string,
  receiptAllocations?: ReceiptAllocationRecord[],
  precomputedAnalysis?: ReceiptAllocationAnalysis,
  options?: ContractSummaryOptions,
): ComputedContractSummary {
  const scheduleCodeSet = new Set(
    contract.installments.map((inst) => normalizeCodeValue(inst.code)),
  );

  // Lớp đối soát nội bộ do Admin xác nhận (không làm thay đổi dữ liệu gốc Google Sheets)
  const resolveOverrideSplits = (
    ov: ReconciliationAllocationOverride,
  ): ReconciliationAllocationSplit[] => {
    if (Array.isArray(ov.allocations) && ov.allocations.length > 0) {
      return ov.allocations.filter(
        (s) => s.amount > 0 && scheduleCodeSet.has(normalizeCodeValue(s.installmentCode)),
      );
    }
    if (
      ov.reconciledAmount > 0 &&
      scheduleCodeSet.has(normalizeCodeValue(ov.targetInstallmentCode))
    ) {
      return [{ installmentCode: ov.targetInstallmentCode, amount: ov.reconciledAmount }];
    }
    return [];
  };

  const activeOverrides = (options?.reconciliationOverrides ?? []).filter(
    (ov) =>
      ov.status === 'active' &&
      ov.contractId === contract.id &&
      ov.entityId === contract.entityId &&
      resolveOverrideSplits(ov).length > 0,
  );
  const overrideBySourceId = new Map<string, ReconciliationAllocationOverride>();
  const overrideByStatementAndOrigCode = new Map<string, ReconciliationAllocationOverride>();
  const overrideByStatementAnyCode = new Map<string, ReconciliationAllocationOverride>();
  for (const ov of activeOverrides) {
    overrideBySourceId.set(ov.sourceRecordId, ov);
    if (ov.statementCode) {
      const normStmt = normalizeCodeValue(ov.statementCode);
      overrideByStatementAnyCode.set(normStmt, ov);
      overrideByStatementAndOrigCode.set(
        `${normStmt}::${normalizeCodeValue(ov.originalInstallmentCode)}`,
        ov,
      );
    }
  }

  const findActiveOverride = (params: {
    allocationId?: string;
    transactionId?: string;
    statementCode?: string;
    rawInstCode: string;
  }): ReconciliationAllocationOverride | undefined => {
    if (params.allocationId && overrideBySourceId.has(params.allocationId)) {
      return overrideBySourceId.get(params.allocationId);
    }
    if (params.transactionId && overrideBySourceId.has(params.transactionId)) {
      return overrideBySourceId.get(params.transactionId);
    }
    if (params.statementCode && params.rawInstCode) {
      const key = `${normalizeCodeValue(params.statementCode)}::${normalizeCodeValue(params.rawInstCode)}`;
      if (overrideByStatementAndOrigCode.has(key)) {
        return overrideByStatementAndOrigCode.get(key);
      }
    }
    if (params.statementCode) {
      const normStmt = normalizeCodeValue(params.statementCode);
      if (overrideByStatementAnyCode.has(normStmt)) {
        return overrideByStatementAnyCode.get(normStmt);
      }
    }
    return undefined;
  };

  // Quyết định giảm trừ công nợ chính thức đã được phê duyệt (tách biệt với kịch bản thu hồi 95% của dự báo)
  const approvedReductionByCode = new Map<string, number>();
  for (const red of options?.approvedReductions ?? []) {
    if (
      red.status !== 'active' ||
      red.contractId !== contract.id ||
      red.entityId !== contract.entityId ||
      red.approvedReductionAmount <= 0
    ) {
      continue;
    }
    const normCode = normalizeCodeValue(red.installmentCode);
    if (scheduleCodeSet.has(normCode)) {
      approvedReductionByCode.set(
        normCode,
        (approvedReductionByCode.get(normCode) ?? 0) + red.approvedReductionAmount,
      );
    }
  }

  const directByCode = new Map<string, number>();
  const latestValidDateByCode = new Map<string, string>();
  let unallocatedReceiptPool = 0; // Chỉ chứa: (1) khoản vượt của đợt hợp lệ để cấn trừ cùng HĐ, (2) chứng từ tổng HĐ không ghi mã đợt (tương thích ngược)
  let invalidInstallmentAmount = 0; // Khoản thu có mã đợt SAI (VD: DOT-99) — TUYỆT ĐỐI KHÔNG tự cấn trừ vào DOT-1!
  let totalDirectReceived = 0;
  const unmatchedWarnings: UnmatchedInstallmentWarning[] = [];
  const reconciliationConflicts: ReconciliationConflictWarning[] = [];

  const recordValidReceiptDate = (normCode: string, dateISO: string) => {
    if (!dateISO || !isValidCalendarDate(dateISO)) return;
    const prev = latestValidDateByCode.get(normCode) || '';
    if (!prev || dateISO > prev) {
      latestValidDateByCode.set(normCode, dateISO);
    }
  };

  const applyReceiptItem = (params: {
    sourceKind: 'receipt_allocation' | 'transaction';
    transactionId: string;
    allocationId?: string;
    statementCode?: string;
    date: string;
    expectedDueDate?: string;
    amount: number;
    rawInstCode: string;
    description: string;
  }) => {
    const {
      sourceKind,
      transactionId,
      allocationId,
      statementCode,
      date,
      expectedDueDate,
      amount,
      rawInstCode,
      description,
    } = params;

    totalDirectReceived += amount;
    const rawNormCode = rawInstCode ? normalizeCodeValue(rawInstCode) : '';
    const override = findActiveOverride({
      allocationId,
      transactionId,
      statementCode,
      rawInstCode,
    });

    // PHÁT HIỆN XUNG ĐỘT KHI KẾ TOÁN ĐÃ SỬA ĐÚNG GOOGLE SHEETS:
    // Nếu chứng từ gốc trên Google Sheets nay đã mang mã đợt HỢP LỆ nhưng vẫn còn override nội bộ,
    // ưu tiên dữ liệu chuẩn từ Google Sheets (KHÔNG phân bổ trùng!) và phát cảnh báo xung đột cho Admin.
    if (rawNormCode && scheduleCodeSet.has(rawNormCode)) {
      if (override) {
        const splits = resolveOverrideSplits(override);
        reconciliationConflicts.push({
          overrideId: override.id,
          sourceRecordId: override.sourceRecordId,
          statementCode: statementCode || override.statementCode,
          contractId: contract.id,
          contractCode: contract.code,
          conflictType: 'sheet_source_already_fixed',
          sheetInstallmentCode: rawInstCode,
          overrideTargetCodes: splits.map((s) => s.installmentCode),
          sheetAmount: amount,
          overrideAmount: splits.reduce((s, x) => s + x.amount, 0),
          message: `Chứng từ ${statementCode || override.sourceRecordId} đã được kế toán sửa đúng thành ${rawInstCode} trên Google Sheets. Hệ thống tự động bỏ qua override nội bộ cũ để tránh phân bổ trùng — Admin có thể hoàn tất lưu trữ/gỡ override.`,
        });
      }
      directByCode.set(rawNormCode, (directByCode.get(rawNormCode) ?? 0) + amount);
      recordValidReceiptDate(rawNormCode, date);
      return;
    }

    if (!rawInstCode && !override) {
      unallocatedReceiptPool += amount;
      return;
    }

    if (override) {
      const splits = resolveOverrideSplits(override);
      const totalRequested = splits.reduce((sum, s) => sum + s.amount, 0);

      // Kiểm soát chống phân bổ vượt số tiền thực nhận trên nguồn (VD: kế toán giảm số tiền chứng từ sau khi Admin đối soát)
      let remainingBudget = amount;
      if (totalRequested > amount) {
        reconciliationConflicts.push({
          overrideId: override.id,
          sourceRecordId: override.sourceRecordId,
          statementCode: statementCode || override.statementCode,
          contractId: contract.id,
          contractCode: contract.code,
          conflictType: 'source_amount_reduced',
          sheetInstallmentCode: rawInstCode,
          overrideTargetCodes: splits.map((s) => s.installmentCode),
          sheetAmount: amount,
          overrideAmount: totalRequested,
          message: `Số tiền nguồn của ${statementCode || override.sourceRecordId} (${amount.toLocaleString('vi-VN')} VNĐ) nhỏ hơn tổng phân bổ nội bộ (${totalRequested.toLocaleString('vi-VN')} VNĐ). Hệ thống đã giới hạn theo số tiền thực nhận.`,
        });
      }

      for (const split of splits) {
        if (remainingBudget <= 0) break;
        const normTarget = normalizeCodeValue(split.installmentCode);
        if (!scheduleCodeSet.has(normTarget)) continue;
        const appliedPart = Math.min(split.amount, remainingBudget);
        if (appliedPart <= 0) continue;
        directByCode.set(normTarget, (directByCode.get(normTarget) ?? 0) + appliedPart);
        recordValidReceiptDate(normTarget, date);
        remainingBudget -= appliedPart;
      }

      // Nếu Admin chỉ mới phân bổ một phần giao dịch, phần còn lại tiếp tục nằm ở chờ đối soát (không mất, không trùng)
      if (remainingBudget > 0) {
        unmatchedWarnings.push({
          transactionId,
          allocationId,
          sourceKind,
          statementCode,
          date,
          expectedDueDate,
          amount: remainingBudget,
          originalReceiptAmount: amount,
          installmentCode: rawInstCode,
          description,
        });
        invalidInstallmentAmount += remainingBudget;
      }
      return;
    }

    // Không có override và mã đợt không hợp lệ -> giữ riêng ở invalidInstallmentAmount (tuyệt đối không tự cấn trừ!)
    unmatchedWarnings.push({
      transactionId,
      allocationId,
      sourceKind,
      statementCode,
      date,
      expectedDueDate,
      amount,
      originalReceiptAmount: amount,
      installmentCode: rawInstCode,
      description,
    });
    invalidInstallmentAmount += amount;
  };

  const useAllocationModel =
    Boolean(precomputedAnalysis) ||
    (Array.isArray(receiptAllocations) &&
      (receiptAllocations.length > 0 ||
        !allTransactions.some((t) => isActiveRecord(t) && t.contractId === contract.id)));

  const hasCutoff = Boolean(referenceDateISO && isValidCalendarDate(referenceDateISO));

  if (useAllocationModel) {
    const analysis =
      precomputedAnalysis ??
      analyzeReceiptAllocations({
        transactions: allTransactions,
        allocations: receiptAllocations ?? [],
        contracts: [contract],
        asOfDateISO: hasCutoff ? referenceDateISO : undefined,
      });

    // Áp dụng ngày chốt rõ ràng: khoản thu sau ngày chốt KHÔNG được trừ ngược công nợ tại ngày chốt
    const contractApplied = analysis.appliedAllocations.filter(
      (r) =>
        r.matchedContract?.id === contract.id &&
        r.allocation.entityId === contract.entityId &&
        r.appliedAmount > 0 &&
        (!hasCutoff || !r.effectiveDate || r.effectiveDate <= referenceDateISO),
    );

    for (const item of contractApplied) {
      applyReceiptItem({
        sourceKind: 'receipt_allocation',
        transactionId: item.matchedTransaction?.id || item.allocation.id,
        allocationId: item.allocation.id,
        statementCode: item.allocation.statementCode || item.matchedTransaction?.statementCode,
        date: item.effectiveDate,
        expectedDueDate: item.allocation.expectedDueDate || item.matchedTransaction?.expectedDueDate,
        amount: item.appliedAmount,
        rawInstCode: item.allocation.installmentCode?.trim() || '',
        description: item.allocation.description || item.matchedTransaction?.description || '',
      });
    }
  } else {
    const contractReceipts = allTransactions.filter(
      (tx) =>
        isActiveRecord(tx) &&
        tx.direction === 'inflow' &&
        tx.contractId === contract.id &&
        tx.entityId === contract.entityId &&
        tx.amount > 0 &&
        (!hasCutoff || tx.date <= referenceDateISO),
    );

    for (const tx of contractReceipts) {
      applyReceiptItem({
        sourceKind: 'transaction',
        transactionId: tx.id,
        statementCode: tx.statementCode,
        date: tx.date,
        expectedDueDate: tx.expectedDueDate,
        amount: tx.amount,
        rawInstCode: tx.installmentCode?.trim() || '',
        description: tx.description,
      });
    }
  }

  const working = contract.installments.map((inst, originalIndex) => {
    const normCode = normalizeCodeValue(inst.code);
    const direct = directByCode.get(normCode) ?? 0;
    const appliedDirect = Math.min(direct, inst.expectedAmount);
    const excessFromInstallment = Math.max(0, direct - inst.expectedAmount);
    unallocatedReceiptPool += excessFromInstallment;

    return {
      originalIndex,
      normCode,
      inst,
      directReceived: direct,
      appliedDirect,
      overpaymentOffset: 0,
      approvedReductionAmount: 0,
      remaining: Math.max(0, inst.expectedAmount - appliedDirect),
    };
  });

  const allocationOrder = [...working].sort((a, b) => {
    const aHasDate = Boolean(a.inst.dueDate && isValidCalendarDate(a.inst.dueDate));
    const bHasDate = Boolean(b.inst.dueDate && isValidCalendarDate(b.inst.dueDate));
    if (aHasDate && !bHasDate) return -1;
    if (!aHasDate && bHasDate) return 1;
    if (aHasDate && bHasDate && a.inst.dueDate !== b.inst.dueDate) {
      return a.inst.dueDate.localeCompare(b.inst.dueDate);
    }
    return a.originalIndex - b.originalIndex;
  });

  for (const slot of allocationOrder) {
    if (unallocatedReceiptPool <= 0) break;
    if (slot.remaining <= 0) continue;
    const offset = Math.min(slot.remaining, unallocatedReceiptPool);
    slot.overpaymentOffset += offset;
    slot.remaining -= offset;
    unallocatedReceiptPool -= offset;
  }

  // Áp dụng quyết định giảm trừ công nợ chính thức (nếu đã phê duyệt)
  for (const slot of working) {
    const rawReduction = approvedReductionByCode.get(slot.normCode) ?? 0;
    if (rawReduction > 0 && slot.remaining > 0) {
      const appliedReduction = Math.min(slot.remaining, rawReduction);
      slot.approvedReductionAmount = appliedReduction;
      slot.remaining = Math.max(0, slot.remaining - appliedReduction);
    }
  }

  // Xác định phạm vi đợt bị ảnh hưởng dựa trên CĂN CỨ NGHIỆP VỤ (KHÔNG gắn tùy tiện theo thứ tự danh sách!):
  // 1) Khớp ngày dự kiến/hạn gốc (`expectedDueDate`) ghi trên chứng từ sai mã đợt với `dueDate` đợt mở.
  // 2) Các đợt mở đã đến/quá hạn tại ngày chốt (`dueDate <= referenceDateISO`).
  // 3) Nếu thực sự mơ hồ (chưa rõ thuộc đợt nào, mọi đợt mở đều ở tương lai): đánh dấu phạm vi toàn bộ các đợt mở
  //    cấp hợp đồng (`contract_wide_ambiguous`) thay vì đổ lỗi riêng cho đợt đầu tiên theo index.
  const pendingReconciliationSlotIndexes = new Set<number>();
  let pendingReconciliationBasis: PendingReconciliationBasis | undefined;
  if (invalidInstallmentAmount > 0) {
    const openSlots = allocationOrder.filter((s) => s.remaining > 0);
    const warningExpectedDates = new Set(
      unmatchedWarnings
        .map((w) => w.expectedDueDate)
        .filter((d): d is string => Boolean(d && isValidCalendarDate(d))),
    );

    const exactDueMatches = openSlots.filter(
      (s) => s.inst.dueDate && warningExpectedDates.has(s.inst.dueDate),
    );
    if (exactDueMatches.length > 0) {
      pendingReconciliationBasis = 'expected_due_date_match';
      for (const slot of exactDueMatches) {
        pendingReconciliationSlotIndexes.add(slot.originalIndex);
      }
    } else {
      const dueOrOverdueOpen = openSlots.filter(
        (s) =>
          Boolean(s.inst.dueDate && isValidCalendarDate(s.inst.dueDate)) &&
          hasCutoff &&
          s.inst.dueDate <= referenceDateISO,
      );
      if (dueOrOverdueOpen.length > 0) {
        pendingReconciliationBasis = 'overdue_open_installment';
        for (const slot of dueOrOverdueOpen) {
          pendingReconciliationSlotIndexes.add(slot.originalIndex);
        }
      } else if (openSlots.length > 0) {
        pendingReconciliationBasis = 'contract_wide_ambiguous';
        for (const slot of openSlots) {
          pendingReconciliationSlotIndexes.add(slot.originalIndex);
        }
      }
    }
  }

  const invalidInstallmentCodes = Array.from(
    new Set(unmatchedWarnings.map((w) => w.installmentCode).filter(Boolean)),
  );
  const unmatchedStatementCodes = Array.from(
    new Set(unmatchedWarnings.map((w) => w.statementCode).filter((s): s is string => Boolean(s))),
  );

  const installmentStates: ComputedInstallmentState[] = working.map((slot) => {
    const totalApplied = slot.appliedDirect + slot.overpaymentOffset;
    const hasDate = Boolean(slot.inst.dueDate && isValidCalendarDate(slot.inst.dueDate));
    const isOverdue = slot.remaining > 0 && hasDate && slot.inst.dueDate < referenceDateISO;
    const isPaid =
      slot.remaining === 0 &&
      totalApplied + slot.approvedReductionAmount >= slot.inst.expectedAmount;
    const hasPendingReconciliation =
      slot.remaining > 0 && pendingReconciliationSlotIndexes.has(slot.originalIndex);

    let unifiedStatus: UnifiedPaymentStatus;
    if (isPaid) {
      if (slot.approvedReductionAmount > 0 && totalApplied < slot.inst.expectedAmount) {
        unifiedStatus = 'reduction_settled';
      } else if (slot.directReceived > slot.inst.expectedAmount) {
        unifiedStatus = 'overpaid';
      } else {
        unifiedStatus = 'paid';
      }
    } else if (hasPendingReconciliation) {
      unifiedStatus = 'pending_reconciliation';
    } else if (isOverdue) {
      unifiedStatus = totalApplied > 0 ? 'overdue_partial' : 'overdue_unpaid';
    } else if (!hasDate) {
      unifiedStatus = totalApplied > 0 ? 'partial' : 'unpaid';
    } else if (totalApplied > 0) {
      unifiedStatus = 'partial';
    } else if (slot.inst.dueDate === referenceDateISO) {
      unifiedStatus = 'unpaid';
    } else {
      unifiedStatus = 'upcoming';
    }

    const unifiedMeta = UNIFIED_PAYMENT_STATUS_META[unifiedStatus];

    // Giữ nguyên thuộc tính `status` ngắn gọn cho tương thích ngược với các module cũ
    let status: ComputedInstallmentState['status'] = 'upcoming';
    if (isPaid) {
      status = 'paid';
    } else if (isOverdue) {
      status = 'overdue';
    } else if (!hasDate) {
      status = 'unscheduled';
    } else if (totalApplied > 0) {
      status = 'partial';
    }

    const reconciliationContext: InstallmentReconciliationContext | undefined =
      hasPendingReconciliation
        ? {
            code: 'PENDING_RECONCILIATION_INVALID_INSTALLMENT',
            unallocatedAmount: invalidInstallmentAmount,
            invalidInstallmentCodes,
            statementCodes: unmatchedStatementCodes,
            basis: pendingReconciliationBasis ?? 'contract_wide_ambiguous',
          }
        : undefined;

    return {
      code: slot.inst.code,
      label: slot.inst.label,
      dueDate: slot.inst.dueDate,
      expectedAmount: slot.inst.expectedAmount,
      pendingDueDate: slot.inst.pendingDueDate,
      directReceived: slot.directReceived,
      overpaymentOffset: slot.overpaymentOffset,
      approvedReductionAmount: slot.approvedReductionAmount,
      totalApplied,
      remaining: slot.remaining,
      isOverdue,
      isPaid,
      validReceiptDate: latestValidDateByCode.get(slot.normCode) || '',
      hasPendingReconciliation,
      // Bảo mật P0-01: KHÔNG bao giờ nhúng số tiền vào chuỗi mặc định `reconciliationNote`!
      // Nội dung có số tiền chỉ được tạo theo quyền thông qua `formatReconciliationNoticeForAudience`.
      reconciliationNote: hasPendingReconciliation
        ? 'Khoản thanh toán đang chờ bộ phận tài chính đối soát.'
        : undefined,
      reconciliationContext,
      unifiedStatus,
      unifiedStatusLabel: unifiedMeta.label,
      unifiedStatusTone: unifiedMeta.tone,
      status,
    };
  });

  const totalScheduledExpected = contract.installments.reduce(
    (sum, inst) => sum + inst.expectedAmount,
    0,
  );
  const effectiveContractCeiling = Math.max(contract.totalValue, totalScheduledExpected);
  const allocatedToValidInstallments = installmentStates.reduce((sum, s) => sum + s.totalApplied, 0);
  const approvedReductionTotal = installmentStates.reduce(
    (sum, s) => sum + s.approvedReductionAmount,
    0,
  );
  const totalAppliedToSchedule = allocatedToValidInstallments;
  const totalInstallmentUnpaid = installmentStates.reduce((sum, s) => sum + s.remaining, 0);
  const unallocatedContractAmount = invalidInstallmentAmount;

  const netContractObligationAfterReductions = Math.max(
    0,
    effectiveContractCeiling - approvedReductionTotal,
  );
  const totalRemaining = Math.max(
    0,
    netContractObligationAfterReductions -
      Math.min(totalDirectReceived, netContractObligationAfterReductions),
  );
  const contractOverpayment = Math.max(
    0,
    totalDirectReceived - netContractObligationAfterReductions,
  );

  const scheduledRemainingNet = Math.max(0, totalInstallmentUnpaid - invalidInstallmentAmount);
  const unscheduledGapRemaining = Math.max(0, totalRemaining - scheduledRemainingNet);

  const hasUnscheduledBalance =
    unscheduledGapRemaining > 0 ||
    installmentStates.some(
      (s) => s.remaining > 0 && (!s.dueDate || !isValidCalendarDate(s.dueDate)),
    );
  const isOverdue = installmentStates.some((s) => s.isOverdue);
  const hasPendingReconciliation = invalidInstallmentAmount > 0;

  const openDates = installmentStates
    .filter((s) => s.remaining > 0 && s.dueDate && isValidCalendarDate(s.dueDate))
    .map((s) => s.dueDate)
    .sort();
  const nextOpenDueDate = openDates[0] || '';

  let status: ComputedContractSummary['status'] = 'in_progress';
  if (totalRemaining === 0 && installmentStates.every((s) => s.remaining === 0)) {
    status = 'completed';
  } else if (isOverdue) {
    status = 'overdue';
  } else if (hasUnscheduledBalance) {
    status = 'missing_date';
  }

  let unifiedStatus: UnifiedPaymentStatus;
  if (contractOverpayment > 0 && totalRemaining === 0) {
    unifiedStatus = 'overpaid';
  } else if (totalRemaining === 0 && installmentStates.every((s) => s.remaining === 0)) {
    unifiedStatus = approvedReductionTotal > 0 ? 'reduction_settled' : 'paid';
  } else if (hasPendingReconciliation) {
    unifiedStatus = 'pending_reconciliation';
  } else if (isOverdue) {
    unifiedStatus = allocatedToValidInstallments > 0 ? 'overdue_partial' : 'overdue_unpaid';
  } else if (allocatedToValidInstallments > 0) {
    unifiedStatus = 'partial';
  } else if (hasUnscheduledBalance) {
    unifiedStatus = 'unpaid';
  } else {
    unifiedStatus = 'upcoming';
  }
  const contractUnifiedMeta = UNIFIED_PAYMENT_STATUS_META[unifiedStatus];

  return {
    contract,
    installmentStates,
    totalDirectReceived,
    allocatedToValidInstallments,
    invalidInstallmentAmount,
    unallocatedContractAmount,
    approvedReductionTotal,
    totalAppliedToSchedule,
    totalInstallmentUnpaid,
    totalRemaining,
    contractOverpayment,
    hasUnscheduledBalance,
    hasPendingReconciliation,
    pendingReconciliationBasis,
    isOverdue,
    nextOpenDueDate,
    unifiedStatus,
    unifiedStatusLabel: contractUnifiedMeta.label,
    unifiedStatusTone: contractUnifiedMeta.tone,
    status,
    unmatchedWarnings,
    reconciliationConflicts,
  };
}

/**
 * Tính các cột tự động của tab Chi phí theo đúng đặc tả file KNA:
 * - Chênh lệch (X) = Số phát sinh (O) - Số dự kiến (N)
 * - Còn dự kiến chi (Y) = ưu tiên Số phát sinh (O) nếu có, trừ Đã chi lũy kế (V)
 */
export function computeExpenseMetrics(
  expense: ExpenseRecord,
  referenceDateISO: string,
): ComputedExpenseMetrics {
  const hasIncurred =
    typeof expense.incurredAmount === 'number' &&
    Number.isFinite(expense.incurredAmount) &&
    expense.incurredAmount > 0;
  const effectiveObligation = hasIncurred ? expense.incurredAmount! : expense.plannedAmount;
  const variance = hasIncurred ? expense.incurredAmount! - expense.plannedAmount : 0;
  const remainingExpected = Math.max(0, effectiveObligation - expense.actualPaidAmount);
  const hasValidDue = Boolean(expense.dueDate && isValidCalendarDate(expense.dueDate));
  const isOverdue =
    expense.status !== 'rejected' &&
    remainingExpected > 0 &&
    hasValidDue &&
    expense.dueDate < referenceDateISO;
  const missingUnplannedReason =
    expense.planType === 'unplanned' && !(expense.unplannedReason || '').trim();
  const needsAttention =
    isOverdue ||
    missingUnplannedReason ||
    (!hasValidDue && remainingExpected > 0);

  return {
    effectiveObligation,
    variance,
    remainingExpected,
    isOverdue,
    needsAttention,
  };
}

/**
 * Tính Lệch ngày thu cho tab Tiền thực nhận:
 * Lệch ngày thu = ngày tiền thực nhận (theo sao kê giao dịch gốc) - ngày dự báo (số dương = thu sau ngày dự báo).
 */
export function computeReceiptTimeliness(
  contracts: ContractRecord[],
  transactions: TransactionRecord[],
  receiptAllocations?: ReceiptAllocationRecord[],
  precomputedAnalysis?: ReceiptAllocationAnalysis,
): ReceiptTimelinessRow[] {
  const contractMap = new Map(contracts.filter(isActiveRecord).map((c) => [c.id, c]));
  const rows: ReceiptTimelinessRow[] = [];

  const useAllocationModel =
    Boolean(precomputedAnalysis) ||
    (Array.isArray(receiptAllocations) &&
      (receiptAllocations.length > 0 ||
        !transactions.some((t) => isActiveRecord(t) && Boolean(t.contractId))));

  if (useAllocationModel) {
    const analysis =
      precomputedAnalysis ??
      analyzeReceiptAllocations({
        transactions,
        allocations: receiptAllocations ?? [],
        contracts,
      });

    for (const item of analysis.appliedAllocations) {
      const contract = item.matchedContract
        ? contractMap.get(item.matchedContract.id)
        : undefined;
      if (!contract || !item.matchedTransaction) continue;

      let bucket: ReceiptTimelinessRow['bucket'] = 'no_due_date';
      if (item.delayDays !== null) {
        if (item.delayDays <= 0) bucket = 'early_or_ontime';
        else if (item.delayDays <= 7) bucket = 'late_1_7';
        else bucket = 'late_over_7';
      }

      rows.push({
        transactionId: item.matchedTransaction.id,
        allocationId: item.allocation.id,
        linkedTxKnaRowId: item.matchedTransaction.knaRowId,
        date: item.effectiveDate,
        expectedDueDate: item.expectedDueDate,
        delayDays: item.delayDays,
        bucket,
        amount: item.appliedAmount,
        declaredAmount: item.allocation.allocatedAmount,
        blockedExcessAmount: item.blockedExcessAmount,
        status: item.status,
        contractId: contract.id,
        contractCode: contract.code,
        counterparty: contract.counterparty,
        installmentCode: item.allocation.installmentCode || '—',
        entityId: item.allocation.entityId,
        statementCode: item.matchedTransaction.statementCode || item.allocation.statementCode,
      });
    }

    return rows.sort((a, b) => b.date.localeCompare(a.date));
  }

  for (const tx of transactions) {
    if (!isActiveRecord(tx)) continue;
    if (tx.direction !== 'inflow' || !tx.contractId) continue;
    const contract = contractMap.get(tx.contractId);
    if (!contract) continue;

    const normInst = tx.installmentCode ? normalizeCodeValue(tx.installmentCode) : '';
    const inst = contract.installments.find((i) => normalizeCodeValue(i.code) === normInst);
    const expectedDueDate = tx.expectedDueDate || inst?.dueDate || '';
    const delayDays = expectedDueDate ? diffDaysISO(tx.date, expectedDueDate) : null;

    let bucket: ReceiptTimelinessRow['bucket'] = 'no_due_date';
    if (delayDays !== null) {
      if (delayDays <= 0) bucket = 'early_or_ontime';
      else if (delayDays <= 7) bucket = 'late_1_7';
      else bucket = 'late_over_7';
    }

    rows.push({
      transactionId: tx.id,
      date: tx.date,
      expectedDueDate,
      delayDays,
      bucket,
      amount: tx.amount,
      contractId: contract.id,
      contractCode: contract.code,
      counterparty: contract.counterparty,
      installmentCode: tx.installmentCode || '—',
      entityId: tx.entityId,
      statementCode: tx.statementCode,
    });
  }

  return rows.sort((a, b) => b.date.localeCompare(a.date));
}

/**
 * Xác định nhóm dòng tiền theo quy tắc Đối chiếu theo tháng của KNA:
 * - Hoạt động (operating)
 * - Dòng tiền khác (other_finance)
 * - Chuyển nội bộ (internal_transfer)
 */
export function resolveTransactionFlowGroup(tx: TransactionRecord): CashflowGroup {
  if (tx.flowGroup) return tx.flowGroup;
  if (tx.transferGroupCode?.trim()) return 'internal_transfer';
  return 'operating';
}

function getMonthEndISO(year: number, month1Based: number): string {
  const lastDay = new Date(Date.UTC(year, month1Based, 0)).getUTCDate();
  return `${year}-${String(month1Based).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
}

function txMatchesBankAccount(tx: TransactionRecord, acc: BankAccountRecord): boolean {
  if (tx.accountId && tx.accountId === acc.id) return true;
  if (tx.entityId !== acc.entityId) return false;
  if (!tx.accountCode || !acc.accountCode) return false;
  return normalizeCodeValue(tx.accountCode) === normalizeCodeValue(acc.accountCode);
}

const RECONCILIATION_STATUS_LABELS: Record<ReconciliationStatus, string> = {
  no_data: 'Chưa có dữ liệu',
  unreconciled: 'Chưa đối chiếu',
  discrepancy: 'Có chênh lệch',
  reconciled: 'Đã đối chiếu',
};

const INTERNAL_TRANSFER_STATUS_LABELS: Record<InternalTransferStatus, string> = {
  matched: 'Đã khớp cùng kỳ & đủ chứng từ',
  cross_period: 'Khác kỳ (tiền chuyển qua tháng)',
  missing_leg: 'Thiếu vế đối ứng',
  amount_mismatch: 'Lệch số tiền',
  missing_code: 'Thiếu mã ghép nội bộ',
  unverified_leg: 'Vế chưa có chứng từ / chưa xác nhận',
};

/**
 * Bảng Đối chiếu Thu – Chi theo tháng:
 * - Tách rạch ròi (1) Kiểm tra nhất quán nội bộ khỏi (2) Đối chiếu sao kê ngân hàng theo tài khoản (Đầu + Thu − Chi = Cuối NH).
 * - KHÔNG dùng tổng chênh bằng 0 làm bằng chứng mọi giao dịch đã khớp.
 * - Tháng không có dữ liệu hiện "Chưa có dữ liệu"; thiếu nguồn sao kê hoặc còn giao dịch chưa xác nhận/thiếu mã sao kê hiện "Chưa đối chiếu".
 * - Chỉ hiện "Đã đối chiếu" khi đủ 100% căn cứ.
 * - Áp dụng cùng quy tắc chuyển nội bộ thống nhất: chỉ loại khỏi dòng tiền hợp nhất các cặp đã khớp cùng kỳ & đủ chứng từ;
 *   tách riêng thiếu vế, lệch tiền, khác kỳ và vế chưa có chứng từ.
 */
export function computeMonthlyReconciliation(params: {
  year: number;
  transactions: TransactionRecord[];
  entityFilter: string;
  bankAccounts?: BankAccountRecord[];
  bankStatementCheckpoints?: BankStatementCheckpoint[];
}): MonthlyReconciliationRow[] {
  const {
    year,
    transactions,
    entityFilter,
    bankAccounts = [],
    bankStatementCheckpoints = [],
  } = params;
  const isAll = entityFilter === 'ALL';
  const activeTransactions = transactions.filter(isActiveRecord);
  const scoped = isAll
    ? activeTransactions
    : activeTransactions.filter((t) => t.entityId === entityFilter);
  const scopedAccounts = isAll
    ? bankAccounts
    : bankAccounts.filter((a) => a.entityId === entityFilter);

  const transferGroups = computeInternalTransferGroups(activeTransactions);
  const groupByTxId = new Map<string, InternalTransferGroupStatus>();
  for (const g of transferGroups) {
    for (const tx of [...g.outflows, ...g.inflows]) {
      groupByTxId.set(tx.id, g);
    }
  }

  const checkpointsByAccMonth = new Map<string, BankStatementCheckpoint>();
  for (const cp of bankStatementCheckpoints) {
    checkpointsByAccMonth.set(`${cp.accountId}::${cp.monthKey}`, cp);
    if (cp.entityId && cp.accountCode) {
      checkpointsByAccMonth.set(
        `${cp.entityId}::${normalizeCodeValue(cp.accountCode)}::${cp.monthKey}`,
        cp,
      );
    }
  }

  const months: MonthlyReconciliationRow[] = Array.from({ length: 12 }, (_, idx) => {
    const m = idx + 1;
    const monthKey = `${year}-${String(m).padStart(2, '0')}`;
    return {
      monthIndex: m,
      monthKey,
      label: `T${m}`,
      operatingIn: 0,
      operatingOut: 0,
      otherIn: 0,
      otherOut: 0,
      internalIn: 0,
      internalOut: 0,
      netFlow: 0,
      unreconciledDelta: 0,
      transactionCount: 0,
      unconfirmedCount: 0,
      unconfirmedGrossVolume: 0,
      missingStatementCodeCount: 0,
      matchedInternalEliminatedVolume: 0,
      crossPeriodInternalNet: 0,
      unmatchedInternalNet: 0,
      unverifiedInternalInflowExcluded: 0,
      transferExceptionCount: 0,
      internalConsistencyStatus: 'no_data',
      internalConsistencyReason: 'Chưa có giao dịch phát sinh trong tháng.',
      accountsInScopeCount: scopedAccounts.length,
      accountsActiveInMonthCount: 0,
      accountsWithCheckpointCount: 0,
      accountsReconciledCount: 0,
      totalAbsoluteBankVariance: 0,
      bankReconciliationStatus: 'no_data',
      bankReconciliationReason: 'Chưa có dữ liệu giao dịch và nguồn sao kê ngân hàng.',
      reconciliationStatus: 'no_data',
      reconciliationStatusLabel: RECONCILIATION_STATUS_LABELS.no_data,
      accountReconciliations: [],
    };
  });

  const exceptionGroupCodesByMonth: Array<Set<string>> = Array.from({ length: 12 }, () => new Set());
  const unmatchedInternalDeltaForLegacyByMonth = Array.from({ length: 12 }, () => 0);

  for (const tx of scoped) {
    if (!tx.date.startsWith(`${year}-`)) continue;
    const monthIdx = Number(tx.date.slice(5, 7)) - 1;
    if (monthIdx < 0 || monthIdx > 11) continue;
    const row = months[monthIdx];
    row.transactionCount += 1;
    const group = resolveTransactionFlowGroup(tx);

    if (!tx.confirmedByAccounting) {
      row.unconfirmedCount += 1;
      row.unconfirmedGrossVolume += tx.amount;
      row.unreconciledDelta += tx.direction === 'inflow' ? tx.amount : -tx.amount;
    }
    if (!tx.statementCode?.trim()) {
      row.missingStatementCodeCount += 1;
    }

    if (group === 'operating') {
      if (tx.direction === 'inflow') row.operatingIn += tx.amount;
      else row.operatingOut += tx.amount;
    } else if (group === 'other_finance') {
      if (tx.direction === 'inflow') row.otherIn += tx.amount;
      else row.otherOut += tx.amount;
    } else {
      if (tx.direction === 'inflow') row.internalIn += tx.amount;
      else row.internalOut += tx.amount;

      const tg = groupByTxId.get(tx.id);
      if (tg?.status === 'matched') {
        if (tx.direction === 'outflow') {
          row.matchedInternalEliminatedVolume += tx.amount;
        }
      } else {
        const exKey = tg ? `${tg.status}:${tg.groupCode}` : `missing_code:${tx.id}`;
        exceptionGroupCodesByMonth[monthIdx].add(exKey);

        if (isExcludedUnverifiedInternalInflow(tx)) {
          row.unverifiedInternalInflowExcluded += tx.amount;
        } else if (tg?.status === 'cross_period') {
          row.crossPeriodInternalNet += tx.direction === 'inflow' ? tx.amount : -tx.amount;
        } else {
          const signed = tx.direction === 'inflow' ? tx.amount : -tx.amount;
          row.unmatchedInternalNet += signed;
          if (tx.confirmedByAccounting) {
            unmatchedInternalDeltaForLegacyByMonth[monthIdx] += signed;
          }
        }
      }
    }
  }

  for (let idx = 0; idx < 12; idx += 1) {
    const row = months[idx];
    const monthNum = idx + 1;
    const monthStart = `${year}-${String(monthNum).padStart(2, '0')}-01`;
    const monthEnd = getMonthEndISO(year, monthNum);

    row.transferExceptionCount = exceptionGroupCodesByMonth[idx].size;

    const internalNetForAvailableFlow = isAll
      ? row.crossPeriodInternalNet + row.unmatchedInternalNet
      : row.internalIn - row.unverifiedInternalInflowExcluded - row.internalOut;

    row.netFlow =
      row.operatingIn -
      row.operatingOut +
      (row.otherIn - row.otherOut) +
      internalNetForAvailableFlow;

    if (isAll && unmatchedInternalDeltaForLegacyByMonth[idx] !== 0) {
      row.unreconciledDelta += unmatchedInternalDeltaForLegacyByMonth[idx];
    }
    if (isAll && row.crossPeriodInternalNet !== 0) {
      row.unreconciledDelta += row.crossPeriodInternalNet;
    }

    // 1) Kết luận Kiểm tra nhất quán nội bộ (tách biệt với đối chiếu sao kê)
    if (row.transactionCount === 0) {
      row.internalConsistencyStatus = 'no_data';
      row.internalConsistencyReason = 'Không có giao dịch phát sinh trong tháng.';
    } else if (
      row.unconfirmedCount > 0 ||
      row.missingStatementCodeCount > 0 ||
      row.transferExceptionCount > 0
    ) {
      row.internalConsistencyStatus = 'issues';
      const parts: string[] = [];
      if (row.unconfirmedCount > 0) {
        parts.push(`${row.unconfirmedCount} GD chưa xác nhận`);
      }
      if (row.missingStatementCodeCount > 0) {
        parts.push(`${row.missingStatementCodeCount} GD thiếu mã sao kê`);
      }
      if (row.transferExceptionCount > 0) {
        parts.push(`${row.transferExceptionCount} ngoại lệ chuyển nội bộ`);
      }
      row.internalConsistencyReason = parts.join(' · ');
    } else {
      row.internalConsistencyStatus = 'ok';
      row.internalConsistencyReason = 'Tất cả giao dịch đã có mã sao kê, xác nhận & khớp cặp nội bộ.';
    }

    // 2) Đối chiếu sao kê theo từng tài khoản: Số dư đầu + Thu − Chi = Số dư cuối nguồn ngân hàng
    const accRows: AccountMonthlyReconciliation[] = scopedAccounts.map((acc) => {
      const accTxsAll = activeTransactions.filter((t) => txMatchesBankAccount(t, acc));
      const monthTxs = accTxsAll.filter((t) => {
        if (t.date < monthStart || t.date > monthEnd) return false;
        if (acc.openingBalanceDate > monthStart && acc.openingBalanceDate <= monthEnd) {
          return t.date >= acc.openingBalanceDate;
        }
        return true;
      });

      const totalInflow = monthTxs
        .filter((t) => t.direction === 'inflow')
        .reduce((s, t) => s + t.amount, 0);
      const totalOutflow = monthTxs
        .filter((t) => t.direction === 'outflow')
        .reduce((s, t) => s + t.amount, 0);

      let openingBalance = acc.openingBalance;
      let openingBasisNote = `Nối tiếp từ ngày đầu kỳ ${formatDateVN(acc.openingBalanceDate)}`;

      if (acc.openingBalanceDate <= monthStart) {
        let running = acc.openingBalance;
        for (const tx of accTxsAll) {
          if (tx.date >= acc.openingBalanceDate && tx.date < monthStart) {
            running += tx.direction === 'inflow' ? tx.amount : -tx.amount;
          }
        }
        openingBalance = running;
      } else if (acc.openingBalanceDate <= monthEnd) {
        openingBalance = acc.openingBalance;
        openingBasisNote = `Tính từ ngày mở sổ ${formatDateVN(acc.openingBalanceDate)} trong tháng`;
      } else {
        // Quy hồi từ ngày đầu kỳ về cuối tháng này để giữ tính liên tục số dư
        let closingAtMonthEnd = acc.openingBalance;
        for (const tx of accTxsAll) {
          if (tx.date > monthEnd && tx.date < acc.openingBalanceDate) {
            closingAtMonthEnd -= tx.direction === 'inflow' ? tx.amount : -tx.amount;
          }
        }
        openingBalance = closingAtMonthEnd - (totalInflow - totalOutflow);
        openingBasisNote = `Quy hồi từ mốc đầu kỳ ${formatDateVN(acc.openingBalanceDate)}`;
      }

      const ledgerClosingBalance = openingBalance + totalInflow - totalOutflow;
      const checkpoint =
        checkpointsByAccMonth.get(`${acc.id}::${row.monthKey}`) ||
        checkpointsByAccMonth.get(
          `${acc.entityId}::${normalizeCodeValue(acc.accountCode)}::${row.monthKey}`,
        );
      const bankClosingBalance = checkpoint ? checkpoint.bankClosingBalance : null;
      const bankVariance =
        bankClosingBalance !== null ? ledgerClosingBalance - bankClosingBalance : null;

      let unconfirmedCount = 0;
      let missingStatementCodeCount = 0;
      let unconfirmedGrossVolume = 0;
      for (const tx of monthTxs) {
        if (!tx.confirmedByAccounting) {
          unconfirmedCount += 1;
          unconfirmedGrossVolume += tx.amount;
        }
        if (!tx.statementCode?.trim()) {
          missingStatementCodeCount += 1;
        }
      }

      let status: ReconciliationStatus;
      let statusReason: string;
      if (monthTxs.length === 0 && bankClosingBalance === null) {
        status = 'no_data';
        statusReason = 'Không có giao dịch và chưa nhập số dư sao kê ngân hàng.';
      } else if (bankClosingBalance === null) {
        status = 'unreconciled';
        statusReason = 'Chưa có số dư cuối kỳ từ nguồn sao kê ngân hàng để đối chiếu.';
      } else if (bankVariance !== 0) {
        status = 'discrepancy';
        statusReason = `Lệch ${formatVND(bankVariance ?? 0)} giữa sổ sách và sao kê ngân hàng.`;
      } else if (unconfirmedCount > 0 || missingStatementCodeCount > 0) {
        status = 'unreconciled';
        statusReason = `Khớp số dư cuối nhưng còn ${unconfirmedCount} GD chưa xác nhận / ${missingStatementCodeCount} GD thiếu mã sao kê.`;
      } else {
        status = 'reconciled';
        statusReason = `Khớp số dư cuối theo ${checkpoint?.sourceLabel || 'sao kê ngân hàng'} & đủ chứng từ.`;
      }

      return {
        accountId: acc.id,
        accountCode: acc.accountCode,
        entityId: acc.entityId,
        bankName: acc.bankName,
        monthKey: row.monthKey,
        openingBalance,
        openingBasisNote,
        totalInflow,
        totalOutflow,
        ledgerClosingBalance,
        bankClosingBalance,
        bankVariance,
        checkpoint,
        transactionCount: monthTxs.length,
        unconfirmedCount,
        missingStatementCodeCount,
        unconfirmedGrossVolume,
        status,
        statusLabel: RECONCILIATION_STATUS_LABELS[status],
        statusReason,
      };
    });

    row.accountReconciliations = accRows;
    const activeAccounts = accRows.filter(
      (a) => a.transactionCount > 0 || a.bankClosingBalance !== null,
    );
    row.accountsActiveInMonthCount = activeAccounts.length;
    row.accountsWithCheckpointCount = accRows.filter((a) => a.bankClosingBalance !== null).length;
    row.accountsReconciledCount = accRows.filter((a) => a.status === 'reconciled').length;
    row.totalAbsoluteBankVariance = accRows.reduce(
      (sum, a) => sum + (a.bankVariance !== null ? Math.abs(a.bankVariance) : 0),
      0,
    );

    const anyAccountBankDiscrepancy = accRows.some(
      (a) => a.bankVariance !== null && a.bankVariance !== 0,
    );
    const allRequiredAccountsHaveCheckpoint =
      activeAccounts.length > 0 && activeAccounts.every((a) => a.bankClosingBalance !== null);

    // Trạng thái đối chiếu sao kê ngân hàng (tách riêng)
    if (row.transactionCount === 0 && row.accountsWithCheckpointCount === 0) {
      row.bankReconciliationStatus = 'no_data';
      row.bankReconciliationReason = 'Chưa có dữ liệu giao dịch và chưa có nguồn sao kê.';
    } else if (anyAccountBankDiscrepancy) {
      row.bankReconciliationStatus = 'discrepancy';
      row.bankReconciliationReason = `Tổng lệch tuyệt đối theo tài khoản: ${formatVND(row.totalAbsoluteBankVariance)}.`;
    } else if (!allRequiredAccountsHaveCheckpoint) {
      row.bankReconciliationStatus = 'unreconciled';
      row.bankReconciliationReason =
        row.accountsWithCheckpointCount === 0
          ? 'Chưa nhập số dư cuối kỳ từ nguồn ngân hàng.'
          : `Mới có nguồn sao kê cho ${row.accountsWithCheckpointCount}/${activeAccounts.length} tài khoản phát sinh.`;
    } else if (row.unconfirmedCount > 0 || row.missingStatementCodeCount > 0) {
      row.bankReconciliationStatus = 'unreconciled';
      row.bankReconciliationReason =
        'Số dư cuối khớp sao kê nhưng vẫn còn giao dịch chưa xác nhận hoặc thiếu mã sao kê.';
    } else {
      row.bankReconciliationStatus = 'reconciled';
      row.bankReconciliationReason = `Đã khớp 100% sao kê cho ${row.accountsWithCheckpointCount}/${activeAccounts.length} tài khoản.`;
    }

    // Trạng thái đối chiếu tổng hợp của tháng — CHỈ 'reconciled' khi ĐỦ cả đối chiếu sao kê VÀ nhất quán nội bộ!
    if (row.transactionCount === 0 && row.accountsWithCheckpointCount === 0) {
      row.reconciliationStatus = 'no_data';
    } else if (anyAccountBankDiscrepancy || row.transferExceptionCount > 0) {
      row.reconciliationStatus = 'discrepancy';
    } else if (
      row.bankReconciliationStatus !== 'reconciled' ||
      row.unconfirmedCount > 0 ||
      row.missingStatementCodeCount > 0
    ) {
      row.reconciliationStatus = 'unreconciled';
    } else {
      row.reconciliationStatus = 'reconciled';
    }
    row.reconciliationStatusLabel = RECONCILIATION_STATUS_LABELS[row.reconciliationStatus];
  }

  return months;
}

/**
 * Ghép cặp chuyển nội bộ thống nhất dùng chung trên MỌI báo cáo:
 * - Cặp `matched`: có mã ghép, đủ 2 vế, khớp số tiền, ĐỦ CHỨNG TỪ cả 2 vế và CÙNG KỲ THÁNG.
 * - Phân tách rõ: `cross_period` (khác kỳ), `missing_leg` (thiếu vế), `amount_mismatch` (lệch tiền),
 *   `unverified_leg` (vế chưa có chứng từ / chưa xác nhận), `missing_code` (gắn chuyển nội bộ nhưng thiếu mã ghép).
 */
export function computeInternalTransferGroups(
  transactions: TransactionRecord[],
): InternalTransferGroupStatus[] {
  const byCode = new Map<string, TransactionRecord[]>();
  const missingCodeTxs: TransactionRecord[] = [];

  for (const tx of transactions) {
    if (!isActiveRecord(tx)) continue;
    const flowGroup = resolveTransactionFlowGroup(tx);
    const code = tx.transferGroupCode?.trim();
    if (code) {
      const norm = normalizeCodeValue(code);
      const list = byCode.get(norm) ?? [];
      list.push(tx);
      byCode.set(norm, list);
    } else if (flowGroup === 'internal_transfer') {
      missingCodeTxs.push(tx);
    }
  }

  const results: InternalTransferGroupStatus[] = [];

  for (const [groupCode, list] of byCode.entries()) {
    const outflows = list.filter((t) => t.direction === 'outflow');
    const inflows = list.filter((t) => t.direction === 'inflow');
    const totalOutflow = outflows.reduce((s, t) => s + t.amount, 0);
    const totalInflow = inflows.reduce((s, t) => s + t.amount, 0);
    const difference = totalInflow - totalOutflow;
    const monthsSpan = Array.from(new Set(list.map((t) => t.date.slice(0, 7)))).sort();
    const isSameMonth = monthsSpan.length <= 1;
    const unverifiedLegs = list.filter((t) => !hasTransactionVoucherEvidence(t));
    const hasAllVouchers = unverifiedLegs.length === 0;
    const unverifiedInflowAmount = inflows
      .filter((t) => !hasTransactionVoucherEvidence(t))
      .reduce((s, t) => s + t.amount, 0);

    let status: InternalTransferStatus;
    if (outflows.length === 0 || inflows.length === 0) {
      status = 'missing_leg';
    } else if (difference !== 0) {
      status = 'amount_mismatch';
    } else if (!hasAllVouchers) {
      status = 'unverified_leg';
    } else if (!isSameMonth) {
      status = 'cross_period';
    } else {
      status = 'matched';
    }

    const inTransitOutflowAmount =
      status === 'missing_leg' && outflows.length > 0 && inflows.length === 0
        ? totalOutflow
        : status === 'unverified_leg' && unverifiedInflowAmount > 0
          ? Math.min(totalOutflow, unverifiedInflowAmount)
          : 0;

    results.push({
      groupCode,
      outflows,
      inflows,
      totalOutflow,
      totalInflow,
      isMatched: status === 'matched',
      status,
      statusLabel: INTERNAL_TRANSFER_STATUS_LABELS[status],
      monthsSpan,
      isSameMonth,
      hasAllVouchers,
      unverifiedLegCount: unverifiedLegs.length,
      unverifiedInflowAmount,
      inTransitOutflowAmount,
      difference,
    });
  }

  for (const tx of missingCodeTxs) {
    const outflows = tx.direction === 'outflow' ? [tx] : [];
    const inflows = tx.direction === 'inflow' ? [tx] : [];
    const totalOutflow = tx.direction === 'outflow' ? tx.amount : 0;
    const totalInflow = tx.direction === 'inflow' ? tx.amount : 0;
    const hasVoucher = hasTransactionVoucherEvidence(tx);
    results.push({
      groupCode: `THIẾU-MÃ (${tx.knaRowId || tx.id})`,
      outflows,
      inflows,
      totalOutflow,
      totalInflow,
      isMatched: false,
      status: 'missing_code',
      statusLabel: INTERNAL_TRANSFER_STATUS_LABELS.missing_code,
      monthsSpan: [tx.date.slice(0, 7)],
      isSameMonth: true,
      hasAllVouchers: hasVoucher,
      unverifiedLegCount: hasVoucher ? 0 : 1,
      unverifiedInflowAmount: !hasVoucher && tx.direction === 'inflow' ? tx.amount : 0,
      inTransitOutflowAmount: tx.direction === 'outflow' ? tx.amount : 0,
      difference: totalInflow - totalOutflow,
    });
  }

  return results.sort((a, b) => a.groupCode.localeCompare(b.groupCode));
}

export function addDaysISO(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

/**
 * Xác định xem một nhóm chuyển nội bộ có được triệt tiêu hoàn toàn trong một cửa sổ ngày [fromISO, toISO] hay không:
 * Chỉ triệt tiêu khi: đủ 2 vế, khớp số tiền, ĐỦ CHỨNG TỪ mọi vế, và TOÀN BỘ các vế đều nằm gọn trong cửa sổ đó.
 */
function isTransferGroupEliminatedInWindow(
  group: InternalTransferGroupStatus,
  getCutoff: (tx: TransactionRecord) => string,
  windowCheck: (tx: TransactionRecord, cutoff: string) => boolean,
): boolean {
  if (!group.hasAllVouchers) return false;
  if (group.outflows.length === 0 || group.inflows.length === 0) return false;
  if (group.difference !== 0) return false;
  const allLegs = [...group.outflows, ...group.inflows];
  return allLegs.every((leg) => windowCheck(leg, getCutoff(leg)));
}

/**
 * Cầu nối số dư giải thích từng đồng giữa Báo cáo tháng / Sổ quỹ từng tài khoản và Số dư đầu Dự báo 13 tuần:
 * - Mỗi tài khoản tính riêng từ ĐÚNG `openingBalanceDate` của chính tài khoản đó trước khi hợp nhất (KHÔNG dùng ngày của TK đầu tiên áp cho tất cả).
 * - Tách riêng biến động trước mốc openingBalanceDate (đã nằm trong số dư đầu kỳ) khỏi biến động trong cửa sổ [accountOpeningDate, referenceDateISO).
 * - Áp dụng cùng quy tắc chuyển nội bộ: triệt tiêu cặp đã khớp đủ chứng từ trong cùng cửa sổ, trình bày riêng
 *   ngoại lệ chuyển nội bộ và loại trừ vế thu nội bộ chưa có chứng từ khỏi tiền đang khả dụng.
 */
export function computeCashBalanceBridge(params: {
  openingBalanceAmount: number;
  openingBalanceDate: string;
  referenceDateISO: string;
  entityFilter: string;
  bankAccounts: BankAccountRecord[];
  transactions: TransactionRecord[];
}): CashBalanceBridge {
  const {
    openingBalanceAmount,
    openingBalanceDate,
    referenceDateISO,
    entityFilter,
    bankAccounts,
    transactions,
  } = params;

  const isConsolidated = entityFilter === 'ALL';
  const activeTransactions = transactions.filter(isActiveRecord);
  const filteredAccounts = isConsolidated
    ? bankAccounts
    : bankAccounts.filter((a) => a.entityId === entityFilter);
  const filteredTx = isConsolidated
    ? activeTransactions
    : activeTransactions.filter((t) => t.entityId === entityFilter);

  const cashbookOpeningTotal = filteredAccounts.reduce((s, a) => s + a.openingBalance, 0);
  const forecastBaseOpening = isConsolidated ? openingBalanceAmount : cashbookOpeningTotal;
  const workspaceOpeningAdjustment = forecastBaseOpening - cashbookOpeningTotal;

  // Tổng hợp danh sách mốc ngày đầu kỳ thực tế của các tài khoản (không mượn ngày TK đầu tiên gán cho TK khác)
  const accountDates = Array.from(
    new Set(filteredAccounts.map((a) => a.openingBalanceDate).filter(Boolean)),
  ).sort();
  const effectiveOpeningDate = accountDates[0] || openingBalanceDate;
  const accountOpeningDateSummary =
    accountDates.length === 0
      ? formatDateVN(openingBalanceDate)
      : accountDates.length === 1
        ? formatDateVN(accountDates[0])
        : `Đa mốc theo TK (${formatDateVN(accountDates[0])} → ${formatDateVN(accountDates[accountDates.length - 1])})`;

  const accountsById = new Map<string, BankAccountRecord>();
  const accountsByEntityCode = new Map<string, BankAccountRecord>();
  const perAccountState = new Map<string, AccountCutoffBalance>();
  for (const acc of filteredAccounts) {
    accountsById.set(acc.id, acc);
    accountsByEntityCode.set(`${acc.entityId}::${normalizeCodeValue(acc.accountCode)}`, acc);
    perAccountState.set(acc.id, {
      accountId: acc.id,
      accountCode: acc.accountCode,
      entityId: acc.entityId,
      bankName: acc.bankName,
      openingBalanceDate: acc.openingBalanceDate || openingBalanceDate,
      openingBalance: acc.openingBalance,
      netActivityToCutoff: 0,
      excludedUnverifiedInternalInflow: 0,
      closingBalanceAtCutoff: acc.openingBalance,
      transactionCount: 0,
    });
  }

  // Mỗi tài khoản dùng ĐÚNG openingBalanceDate của riêng mình trước khi hợp nhất
  const getTxCutoffDate = (tx: TransactionRecord): string =>
    resolveAccountOpeningDate(tx, accountsById, accountsByEntityCode, openingBalanceDate);

  const transferGroups = computeInternalTransferGroups(activeTransactions);
  const groupByTxId = new Map<string, InternalTransferGroupStatus>();
  for (const g of transferGroups) {
    for (const leg of [...g.outflows, ...g.inflows]) {
      groupByTxId.set(leg.id, g);
    }
  }

  const inPreWindow = (tx: TransactionRecord, cutoff: string) =>
    tx.date >= cutoff && tx.date < referenceDateISO;

  const eliminatedGroupCodes = new Set<string>();
  if (isConsolidated) {
    for (const g of transferGroups) {
      if (isTransferGroupEliminatedInWindow(g, getTxCutoffDate, inPreWindow)) {
        eliminatedGroupCodes.add(g.groupCode);
      }
    }
  }

  let priorMonthsNetBeforeOpeningDate = 0;
  let operatingNetInWindow = 0;
  let otherFinanceNetInWindow = 0;
  let eliminatedMatchedInternalVolume = 0;
  let internalExceptionNetInWindow = 0;
  let excludedUnverifiedInternalInflow = 0;
  let inTransitInternalOutflow = 0;
  let sameOrFutureDayNet = 0;
  let unassignedAccountTxCount = 0;

  for (const tx of filteredTx) {
    const matchedAcc = resolveAccountForTransaction(tx, accountsById, accountsByEntityCode);
    const cutoff = matchedAcc?.openingBalanceDate || openingBalanceDate;
    const signed = tx.direction === 'inflow' ? tx.amount : -tx.amount;
    const flowGroup = resolveTransactionFlowGroup(tx);

    if (tx.date < cutoff) {
      if (!isConsolidated || flowGroup !== 'internal_transfer') {
        priorMonthsNetBeforeOpeningDate += signed;
      } else {
        const tg = groupByTxId.get(tx.id);
        if (!tg?.isMatched) {
          priorMonthsNetBeforeOpeningDate += signed;
        }
      }
      continue;
    }

    if (tx.date >= referenceDateISO) {
      if (!isExcludedUnverifiedInternalInflow(tx)) {
        sameOrFutureDayNet += signed;
      }
      continue;
    }

    // Trong cửa sổ [accountOpeningDate, referenceDateISO)
    // 1) Cập nhật sổ từng tài khoản độc lập trước khi hợp nhất
    if (matchedAcc) {
      const accRow = perAccountState.get(matchedAcc.id)!;
      accRow.transactionCount += 1;
      if (isExcludedUnverifiedInternalInflow(tx)) {
        accRow.excludedUnverifiedInternalInflow += tx.amount;
      } else {
        accRow.netActivityToCutoff += signed;
        accRow.closingBalanceAtCutoff += signed;
      }
    } else {
      unassignedAccountTxCount += 1;
    }

    // 2) Phân loại hợp nhất cho cầu nối dòng tiền
    if (flowGroup === 'operating') {
      operatingNetInWindow += signed;
    } else if (flowGroup === 'other_finance') {
      otherFinanceNetInWindow += signed;
    } else {
      const tg = groupByTxId.get(tx.id);
      if (isConsolidated && tg && eliminatedGroupCodes.has(tg.groupCode)) {
        if (tx.direction === 'outflow') {
          eliminatedMatchedInternalVolume += tx.amount;
        }
        continue;
      }
      if (isExcludedUnverifiedInternalInflow(tx)) {
        excludedUnverifiedInternalInflow += tx.amount;
        continue;
      }
      internalExceptionNetInWindow += signed;
      if (tx.direction === 'outflow' && tg && !tg.isMatched) {
        inTransitInternalOutflow += tx.amount;
      }
    }
  }

  const reconciledForecastOpeningCash =
    forecastBaseOpening +
    operatingNetInWindow +
    otherFinanceNetInWindow +
    internalExceptionNetInWindow;

  return {
    entityFilter,
    referenceDateISO,
    effectiveOpeningDate,
    accountOpeningDateSummary,
    accountBalances: Array.from(perAccountState.values()),
    unassignedAccountTxCount,
    cashbookOpeningTotal,
    workspaceOpeningAdjustment,
    forecastBaseOpening,
    priorMonthsNetBeforeOpeningDate,
    operatingNetInWindow,
    otherFinanceNetInWindow,
    eliminatedMatchedInternalVolume,
    internalExceptionNetInWindow,
    excludedUnverifiedInternalInflow,
    inTransitInternalOutflow,
    sameOrFutureDayNet,
    reconciledForecastOpeningCash,
    ledgerCashIncludingUnverified: reconciledForecastOpeningCash + excludedUnverifiedInternalInflow,
  };
}

/**
 * Tính dự báo dòng tiền kỳ 13 tuần (chuẩn KNA — Mục 9):
 * - Áp dụng ngày chốt rõ ràng (`cutoffDateISO`, mặc định `referenceDateISO`) cho mọi số thực tế & công nợ:
 *   khoản thu/chi sau ngày chốt không trừ ngược công nợ tại ngày chốt và không cộng làm số thực tế.
 * - Tính riêng từng tài khoản theo ĐÚNG `openingBalanceDate` của chính tài khoản đó trước khi hợp nhất.
 * - Khoản quá hạn: KHÔNG mặc định thu 100% ở Tuần 1; áp dụng đánh giá 3 trường hợp trên web (Thu đủ / Giảm nợ X% / Mất tiền)
 *   kết hợp kịch bản Cơ sở / Thận trọng và tách riêng danh sách + tổng các khoản chưa có ngày.
 * - Đầu tư: phân biệt rạch ròi NAV với tiền khả dụng; kết nối cổ tức/rút vốn/đáo hạn sau thuế phí; mặc định tái tục gốc nếu không chọn rút;
 *   tự động loại trừ khoản đã có giao dịch thực để chống cộng trùng.
 */
export function compute13WeekForecast(params: {
  openingBalanceAmount: number;
  openingBalanceDate: string;
  startDateISO: string;
  entityFilter: string; // 'ALL' or specific entityId
  contracts: ContractRecord[];
  expenses: ExpenseRecord[];
  transactions: TransactionRecord[];
  receiptAllocations?: ReceiptAllocationRecord[];
  allocationAnalysis?: ReceiptAllocationAnalysis;
  bankAccounts: BankAccountRecord[];
  referenceDateISO: string;
  cutoffDateISO?: string;
  overdueAssessments?: OverdueReceivableAssessment[];
  projectCollectionSchedules?: ProjectForecastScheduleInput[];
  reconciliationOverrides?: readonly ReconciliationAllocationOverride[];
  approvedReductions?: readonly ApprovedReceivableReduction[];
  investments?: InvestmentRecord[];
  investmentCashflows?: InvestmentCashflowEvent[];
  scenario?: {
    preset?: ForecastScenarioPreset;
    overdueCollectionPct?: number; // 0..100 áp dụng cho khoản quá hạn CHƯA đánh giá
    unassessedOverdueDelayWeeks?: number; // Số tuần dời cho khoản chưa đánh giá (mặc định 1 = từ Tuần 2..4)
    conservativeAssessedDelayWeeks?: number; // Số tuần dời an toàn cho khoản đã đánh giá ở kịch bản Thận trọng (mặc định 1)
    expenseShiftWeeks?: number; // 0..4, default 0
  };
}): {
  cutoffDateISO: string;
  effectiveOpeningBalance: number;
  effectiveOpeningDate: string;
  accountOpeningDateSummary: string;
  accountBalances: AccountCutoffBalance[];
  scenarioPreset: ForecastScenarioPreset;
  unassessedOverdueAssumptionPct: number;
  unassessedOverdueSpreadLabel: string;
  buckets: WeeklyForecastBucket[];
  totalForecastInflow: number;
  totalForecastOperatingInflow: number;
  totalForecastOverdueInflow: number;
  totalForecastInvestmentInflow: number;
  totalForecastOutflow: number;
  totalForecastInvestmentOutflow: number;
  totalContractOverpayment: number;
  unscheduledReceivableTotal: number;
  unscheduledExpenseTotal: number;
  unscheduledItems: UnscheduledForecastItem[];
  pendingReconciliationReceivableTotal: number;
  pendingReconciliationItems: PendingReconciliationForecastItem[];
  forecastLineItems: ForecastInstallmentLineItem[];
  longTermReceivableTotal: number;
  longTermReceivables: LongTermReceivableItem[];
  overdueDetails: OverdueForecastItemDetail[];
  overdueTotalRemaining: number;
  overdueProjectedCashTotal: number;
  overdueProjectedLossOrDiscountTotal: number;
  overdueUnassessedTotal: number;
  overdueAssessedCount: number;
  overdueUnassessedCount: number;
  investmentNavTotal: number;
  investmentPrincipalTotal: number;
  investmentDetails: InvestmentForecastItemDetail[];
  excludedUnverifiedInternalInflow: number;
} {
  const {
    openingBalanceAmount,
    openingBalanceDate,
    startDateISO,
    entityFilter,
    contracts,
    expenses,
    transactions,
    receiptAllocations,
    allocationAnalysis,
    bankAccounts,
    referenceDateISO,
    cutoffDateISO,
    overdueAssessments = [],
    projectCollectionSchedules = [],
    reconciliationOverrides = [],
    approvedReductions = [],
    investments = [],
    investmentCashflows = [],
    scenario,
  } = params;

  const effectiveCutoffISO =
    cutoffDateISO && isValidCalendarDate(cutoffDateISO) ? cutoffDateISO : referenceDateISO;
  const scenarioPreset: ForecastScenarioPreset = scenario?.preset ?? 'base';
  const unassessedOverdueAssumptionPct =
    scenario?.overdueCollectionPct !== undefined
      ? Math.max(0, Math.min(100, scenario.overdueCollectionPct))
      : scenarioPreset === 'conservative'
        ? 0
        : scenarioPreset === 'optimistic'
          ? 85
          : 50;
  const unassessedStartWeekOffset = Math.max(
    0,
    Math.min(
      6,
      Math.round(
        scenario?.unassessedOverdueDelayWeeks ?? (scenarioPreset === 'optimistic' ? 0 : 1),
      ),
    ),
  );
  const conservativeAssessedDelayDays =
    scenarioPreset === 'conservative'
      ? Math.max(0, Math.round(scenario?.conservativeAssessedDelayWeeks ?? 1)) * 7
      : 0;
  const expenseShiftDays = Math.max(0, Math.round(scenario?.expenseShiftWeeks ?? 0)) * 7;

  const activeContracts = contracts.filter(isActiveRecord);
  const activeExpenses = expenses.filter(isActiveRecord);
  // Chỉ lấy giao dịch thực đến HẾT ngày chốt `effectiveCutoffISO`
  const activeTransactionsToCutoff = transactions.filter(
    (tx) => isActiveRecord(tx) && tx.date <= effectiveCutoffISO,
  );
  const activeInvestments = investments.filter(isActiveRecord);

  const isConsolidated = entityFilter === 'ALL';
  const filteredAccounts = isConsolidated
    ? bankAccounts
    : bankAccounts.filter((a) => a.entityId === entityFilter);
  const filteredContracts = isConsolidated
    ? activeContracts
    : activeContracts.filter((c) => c.entityId === entityFilter);
  const filteredExpenses = isConsolidated
    ? activeExpenses
    : activeExpenses.filter((e) => e.entityId === entityFilter);
  const filteredTxToCutoff = isConsolidated
    ? activeTransactionsToCutoff
    : activeTransactionsToCutoff.filter((t) => t.entityId === entityFilter);
  const filteredInvestments = isConsolidated
    ? activeInvestments
    : activeInvestments.filter((inv) => inv.entityId === entityFilter);
  const filteredInvCashflows = isConsolidated
    ? investmentCashflows
    : investmentCashflows.filter((ev) => ev.entityId === entityFilter);

  const effectiveOpeningBalance = isConsolidated
    ? openingBalanceAmount
    : filteredAccounts.reduce((sum, acc) => sum + acc.openingBalance, 0);

  const accountDates = Array.from(
    new Set(filteredAccounts.map((a) => a.openingBalanceDate).filter(Boolean)),
  ).sort();
  const effectiveOpeningDate = accountDates[0] || openingBalanceDate;
  const accountOpeningDateSummary =
    accountDates.length === 0
      ? formatDateVN(openingBalanceDate)
      : accountDates.length === 1
        ? formatDateVN(accountDates[0])
        : `Đa mốc theo TK (${formatDateVN(accountDates[0])} → ${formatDateVN(accountDates[accountDates.length - 1])})`;

  const transferGroups = computeInternalTransferGroups(activeTransactionsToCutoff);
  const groupByTxId = new Map<string, InternalTransferGroupStatus>();
  for (const g of transferGroups) {
    for (const leg of [...g.outflows, ...g.inflows]) {
      groupByTxId.set(leg.id, g);
    }
  }

  const accountsById = new Map<string, BankAccountRecord>();
  const accountsByEntityCode = new Map<string, BankAccountRecord>();
  const perAccountState = new Map<string, AccountCutoffBalance>();
  for (const acc of filteredAccounts) {
    accountsById.set(acc.id, acc);
    accountsByEntityCode.set(`${acc.entityId}::${normalizeCodeValue(acc.accountCode)}`, acc);
    perAccountState.set(acc.id, {
      accountId: acc.id,
      accountCode: acc.accountCode,
      entityId: acc.entityId,
      bankName: acc.bankName,
      openingBalanceDate: acc.openingBalanceDate || openingBalanceDate,
      openingBalance: acc.openingBalance,
      netActivityToCutoff: 0,
      excludedUnverifiedInternalInflow: 0,
      closingBalanceAtCutoff: acc.openingBalance,
      transactionCount: 0,
    });
  }

  // Mỗi tài khoản dùng ĐÚNG openingBalanceDate của riêng mình (KHÔNG ép bằng workspace hay TK đầu tiên)
  const getTxCutoffDate = (tx: TransactionRecord): string =>
    resolveAccountOpeningDate(tx, accountsById, accountsByEntityCode, openingBalanceDate);

  const eliminatedInPreWindow = new Set<string>();
  if (isConsolidated) {
    for (const g of transferGroups) {
      if (
        isTransferGroupEliminatedInWindow(
          g,
          getTxCutoffDate,
          (leg, cutoff) => leg.date >= cutoff && leg.date < startDateISO,
        )
      ) {
        eliminatedInPreWindow.add(g.groupCode);
      }
    }
  }

  let excludedUnverifiedInternalInflow = 0;
  let runningBalance = effectiveOpeningBalance;
  for (const tx of filteredTxToCutoff) {
    const matchedAcc = resolveAccountForTransaction(tx, accountsById, accountsByEntityCode);
    const cutoff = matchedAcc?.openingBalanceDate || openingBalanceDate;
    if (tx.date < cutoff || tx.date >= startDateISO) continue;
    const signed = tx.direction === 'inflow' ? tx.amount : -tx.amount;

    if (matchedAcc) {
      const accRow = perAccountState.get(matchedAcc.id)!;
      accRow.transactionCount += 1;
      if (isExcludedUnverifiedInternalInflow(tx)) {
        accRow.excludedUnverifiedInternalInflow += tx.amount;
      } else {
        accRow.netActivityToCutoff += signed;
        accRow.closingBalanceAtCutoff += signed;
      }
    }

    const tg = groupByTxId.get(tx.id);
    if (isConsolidated && tg && eliminatedInPreWindow.has(tg.groupCode)) continue;
    if (isExcludedUnverifiedInternalInflow(tx)) {
      excludedUnverifiedInternalInflow += tx.amount;
      continue;
    }
    runningBalance += signed;
  }

  // Nếu có allocationAnalysis truyền sẵn nhưng cutoffDateISO khác referenceDateISO hoặc có giao dịch sau cutoff,
  // tự tính lại theo đúng ngày chốt để chặn khoản thu sau ngày chốt làm giảm công nợ.
  const hasPostCutoffTx = transactions.some(
    (tx) => isActiveRecord(tx) && tx.date > effectiveCutoffISO,
  );
  const globalAnalysis =
    !hasPostCutoffTx && allocationAnalysis
      ? allocationAnalysis
      : Array.isArray(receiptAllocations)
        ? analyzeReceiptAllocations({
            transactions: activeTransactionsToCutoff,
            allocations: receiptAllocations,
            contracts,
            asOfDateISO: effectiveCutoffISO,
          })
        : undefined;

  const summaries = filteredContracts.map((c) =>
    computeContractSummary(
      c,
      activeTransactionsToCutoff,
      effectiveCutoffISO,
      receiptAllocations,
      globalAnalysis,
      { reconciliationOverrides, approvedReductions },
    ),
  );
  const totalContractOverpayment = summaries.reduce((s, c) => s + c.contractOverpayment, 0);

  const assessmentMap = new Map<string, OverdueReceivableAssessment>();
  for (const a of overdueAssessments) {
    assessmentMap.set(a.id, a);
    assessmentMap.set(buildOverdueAssessmentKey(a.contractId, a.installmentCode), a);
  }

  const unassessedSpreadLabel =
    unassessedOverdueAssumptionPct === 0
      ? '0% (loại trừ đến khi có đánh giá)'
      : `${unassessedOverdueAssumptionPct}% giãn đều Tuần ${unassessedStartWeekOffset + 1}–${Math.min(13, unassessedStartWeekOffset + 3)}`;

  const projectScheduleMap = new Map<string, ProjectForecastScheduleInput>();
  for (const ps of projectCollectionSchedules) {
    projectScheduleMap.set(`${ps.contractId}::${normalizeCodeValue(ps.installmentCode)}`, ps);
  }

  let unscheduledReceivableTotal = 0;
  const unscheduledItems: UnscheduledForecastItem[] = [];
  let pendingReconciliationReceivableTotal = 0;
  const pendingReconciliationItems: PendingReconciliationForecastItem[] = [];
  const forecastLineItems: ForecastInstallmentLineItem[] = [];
  let longTermReceivableTotal = 0;
  const longTermReceivables: LongTermReceivableItem[] = [];
  const scheduledOperatingReceivables: { date: string; amount: number }[] = [];
  const scheduledOverdueReceivables: { date: string; amount: number }[] = [];
  const overdueDetails: OverdueForecastItemDetail[] = [];

  let overdueTotalRemaining = 0;
  let overdueProjectedCashTotal = 0;
  let overdueProjectedLossOrDiscountTotal = 0;
  let overdueUnassessedTotal = 0;
  let overdueAssessedCount = 0;
  let overdueUnassessedCount = 0;

  const endOfWeek13 = addDaysISO(startDateISO, 13 * 7 - 1);
  const processedInstallmentKeys = new Set<string>();
  const resolveBucketWeekIndex = (dateISO: string): number | null => {
    if (!dateISO || !isValidCalendarDate(dateISO)) return null;
    const diff = diffDaysISO(dateISO, startDateISO);
    if (diff === null || diff < 0) return null;
    const wIdx = Math.floor(diff / 7) + 1;
    return wIdx >= 1 && wIdx <= 13 ? wIdx : null;
  };

  for (const sum of summaries) {
    let scheduledRem = 0;
    let remainingUnallocatedContractCash = sum.invalidInstallmentAmount;
    const contractWarningCodes = Array.from(
      new Set(sum.unmatchedWarnings.map((w) => w.installmentCode).filter(Boolean)),
    );

    for (const inst of sum.installmentStates) {
      if (inst.remaining <= 0) continue;
      const instDedupKey = `${sum.contract.id}::${normalizeCodeValue(inst.code)}`;
      if (processedInstallmentKeys.has(instDedupKey)) continue;
      processedInstallmentKeys.add(instDedupKey);

      scheduledRem += inst.remaining;
      const projSch = projectScheduleMap.get(instDedupKey);
      const effectiveOperatingDate =
        projSch !== undefined ? projSch.effectiveForecastDate : inst.dueDate;

      // CHẶN SUY DIỄN & CHỐNG CỘNG TRÙNG:
      // Khi hợp đồng có tiền thu sai mã đợt chưa phân bổ (VD: DOT-99 = 45tr) khiến đợt này ở trạng thái "Chờ đối soát",
      // KHÔNG tự gán ngầm vào dự báo tự động và KHÔNG cộng trùng phần tiền đã vào ngân hàng!
      if (inst.hasPendingReconciliation && sum.invalidInstallmentAmount > 0) {
        const appliedUnallocatedCredit = Math.min(inst.remaining, remainingUnallocatedContractCash);
        remainingUnallocatedContractCash = Math.max(
          0,
          remainingUnallocatedContractCash - appliedUnallocatedCredit,
        );
        const netRemainingAfterCash = Math.max(0, inst.remaining - appliedUnallocatedCredit);
        pendingReconciliationReceivableTotal += netRemainingAfterCash;

        const pendingReason = `Hợp đồng có ${sum.invalidInstallmentAmount.toLocaleString('vi-VN')} VNĐ sai mã đợt (${contractWarningCodes.join(', ') || 'ngoài lịch'}) chưa được Admin phân bổ — tách ngoài dòng tiền dự báo tự động để không suy diễn và không cộng trùng tiền đã thu.`;
        pendingReconciliationItems.push({
          id: `pending-recon-${sum.contract.id}-${inst.code}`,
          contractId: sum.contract.id,
          contractCode: sum.contract.code,
          entityId: sum.contract.entityId,
          counterparty: sum.contract.counterparty,
          installmentCode: inst.code,
          originalDueDate: inst.dueDate,
          installmentRemainingAmount: inst.remaining,
          unallocatedContractCash: appliedUnallocatedCredit,
          netRemainingAfterUnallocatedCash: netRemainingAfterCash,
          warningCodes: contractWarningCodes,
          reason: pendingReason,
        });
        forecastLineItems.push({
          id: `fc-line-${sum.contract.id}-${inst.code}`,
          contractId: sum.contract.id,
          contractCode: sum.contract.code,
          entityId: sum.contract.entityId,
          counterparty: sum.contract.counterparty,
          installmentCode: inst.code,
          originalDueDate: inst.dueDate,
          forecastDate: '',
          weekIndex: null,
          placement: 'pending_reconciliation',
          contractualRemainingAmount: inst.remaining,
          projectedCashAmount: 0,
          assumedRecoveryPct: 0,
          unifiedStatus: inst.unifiedStatus,
          source: projSch !== undefined ? 'project_schedule' : 'contract_installment',
        });

        if (inst.isOverdue) {
          overdueTotalRemaining += inst.remaining;
          const assessmentKey = buildOverdueAssessmentKey(sum.contract.id, inst.code);
          overdueDetails.push({
            assessmentKey,
            contractId: sum.contract.id,
            contractCode: sum.contract.code,
            entityId: sum.contract.entityId,
            counterparty: sum.contract.counterparty,
            owner: sum.contract.owner,
            installmentCode: inst.code,
            originalDueDate: inst.dueDate,
            remainingAmount: inst.remaining,
            contractualRemainingAmount: inst.remaining,
            assessment: assessmentMap.get(assessmentKey),
            effectiveOutcome: 'pending_reconciliation',
            assumedRecoveryPct: 0,
            projectedCashAmount: 0,
            projectedLossOrDiscountAmount: 0,
            projectedDate: '',
            assumptionLabel: `Chờ đối soát (${contractWarningCodes.join(', ') || 'sai mã đợt'} · ${appliedUnallocatedCredit.toLocaleString('vi-VN')} VNĐ đã thu chưa phân bổ) — chưa đưa vào dự báo tự động`,
            includedIn13Week: false,
            isPendingReconciliation: true,
            unallocatedContractCash: appliedUnallocatedCredit,
          });
        }
        continue;
      }

      // Bảo toàn tuyệt đối hạn thanh toán gốc (`inst.dueDate`) và trạng thái quá hạn gốc (`inst.isOverdue`).
      // Chỉ dùng `effectiveOperatingDate` cho vị trí dự báo dòng tiền.
      if (!inst.isOverdue) {
        if (!effectiveOperatingDate || !isValidCalendarDate(effectiveOperatingDate)) {
          unscheduledReceivableTotal += inst.remaining;
          unscheduledItems.push({
            id: `unsched-rc-${sum.contract.id}-${inst.code}`,
            kind: 'receivable_missing_date',
            entityId: sum.contract.entityId,
            code: sum.contract.code,
            subCode: inst.code,
            party: sum.contract.counterparty,
            amount: inst.remaining,
            reason:
              projSch !== undefined
                ? 'Thiếu ngày dự báo thu tiền từ Project Lead'
                : 'Đợt thu hợp đồng chưa có ngày dự kiến thu',
          });
          forecastLineItems.push({
            id: `fc-line-${sum.contract.id}-${inst.code}`,
            contractId: sum.contract.id,
            contractCode: sum.contract.code,
            entityId: sum.contract.entityId,
            counterparty: sum.contract.counterparty,
            installmentCode: inst.code,
            originalDueDate: inst.dueDate,
            forecastDate: '',
            weekIndex: null,
            placement: 'unscheduled',
            contractualRemainingAmount: inst.remaining,
            projectedCashAmount: 0,
            assumedRecoveryPct: 100,
            unifiedStatus: inst.unifiedStatus,
            source: projSch !== undefined ? 'project_schedule' : 'contract_installment',
          });
          continue;
        }
        if (effectiveOperatingDate > endOfWeek13) {
          longTermReceivableTotal += inst.remaining;
          longTermReceivables.push({
            id: `lt-rc-${sum.contract.id}-${inst.code}`,
            contractId: sum.contract.id,
            contractCode: sum.contract.code,
            entityId: sum.contract.entityId,
            counterparty: sum.contract.counterparty,
            installmentCode: inst.code,
            expectedDate: effectiveOperatingDate,
            originalDueDate: inst.dueDate,
            remainingAmount: inst.remaining,
            source: projSch !== undefined ? 'project_schedule' : 'contract_installment',
          });
          forecastLineItems.push({
            id: `fc-line-${sum.contract.id}-${inst.code}`,
            contractId: sum.contract.id,
            contractCode: sum.contract.code,
            entityId: sum.contract.entityId,
            counterparty: sum.contract.counterparty,
            installmentCode: inst.code,
            originalDueDate: inst.dueDate,
            forecastDate: effectiveOperatingDate,
            weekIndex: null,
            placement: 'long_term',
            contractualRemainingAmount: inst.remaining,
            projectedCashAmount: inst.remaining,
            assumedRecoveryPct: 100,
            unifiedStatus: inst.unifiedStatus,
            source: projSch !== undefined ? 'project_schedule' : 'contract_installment',
          });
          continue;
        }
        const effectiveDateInWindow =
          effectiveOperatingDate < startDateISO ? startDateISO : effectiveOperatingDate;
        scheduledOperatingReceivables.push({
          date: effectiveDateInWindow,
          amount: inst.remaining,
        });
        forecastLineItems.push({
          id: `fc-line-${sum.contract.id}-${inst.code}`,
          contractId: sum.contract.id,
          contractCode: sum.contract.code,
          entityId: sum.contract.entityId,
          counterparty: sum.contract.counterparty,
          installmentCode: inst.code,
          originalDueDate: inst.dueDate,
          forecastDate: effectiveDateInWindow,
          weekIndex: resolveBucketWeekIndex(effectiveDateInWindow),
          placement: 'in_13w_operating',
          contractualRemainingAmount: inst.remaining,
          projectedCashAmount: inst.remaining,
          assumedRecoveryPct: 100,
          unifiedStatus: inst.unifiedStatus,
          source: projSch !== undefined ? 'project_schedule' : 'contract_installment',
        });
        continue;
      }

      // Xử lý khoản quá hạn theo đánh giá 3 trường hợp + Ngày dự kiến của Project Lead (KHÔNG làm mất tuổi nợ gốc!)
      overdueTotalRemaining += inst.remaining;
      const assessmentKey = buildOverdueAssessmentKey(sum.contract.id, inst.code);
      const assessment = assessmentMap.get(assessmentKey);

      if (assessment) {
        overdueAssessedCount += 1;
        if (assessment.outcome === 'written_off') {
          overdueProjectedLossOrDiscountTotal += inst.remaining;
          overdueDetails.push({
            assessmentKey,
            contractId: sum.contract.id,
            contractCode: sum.contract.code,
            entityId: sum.contract.entityId,
            counterparty: sum.contract.counterparty,
            owner: sum.contract.owner,
            installmentCode: inst.code,
            originalDueDate: inst.dueDate,
            remainingAmount: inst.remaining,
            contractualRemainingAmount: inst.remaining,
            assessment,
            effectiveOutcome: 'written_off',
            assumedRecoveryPct: 0,
            projectedCashAmount: 0,
            projectedLossOrDiscountAmount: inst.remaining,
            projectedDate: '',
            assumptionLabel: 'Đánh giá: Mất tiền (0% vào dự báo)',
            includedIn13Week: false,
          });
          forecastLineItems.push({
            id: `fc-line-${sum.contract.id}-${inst.code}`,
            contractId: sum.contract.id,
            contractCode: sum.contract.code,
            entityId: sum.contract.entityId,
            counterparty: sum.contract.counterparty,
            installmentCode: inst.code,
            originalDueDate: inst.dueDate,
            forecastDate: '',
            weekIndex: null,
            placement: 'written_off',
            contractualRemainingAmount: inst.remaining,
            projectedCashAmount: 0,
            assumedRecoveryPct: 0,
            unifiedStatus: inst.unifiedStatus,
            source: 'overdue_assessment',
          });
          continue;
        }

        const recoveryPct =
          assessment.outcome === 'full_collection'
            ? 100
            : Math.max(0, Math.min(100, 100 - assessment.discountPct));
        const projectedCash = Math.round((inst.remaining * recoveryPct) / 100);
        const discountLoss = inst.remaining - projectedCash;
        overdueProjectedLossOrDiscountTotal += discountLoss;

        if (!assessment.expectedDate || !isValidCalendarDate(assessment.expectedDate)) {
          // Đã đánh giá thu được nhưng chưa chốt ngày hẹn mới -> TÁCH RIÊNG sang danh sách chưa có ngày!
          unscheduledReceivableTotal += projectedCash;
          unscheduledItems.push({
            id: `unsched-od-${assessmentKey}`,
            kind: 'overdue_missing_expected_date',
            entityId: sum.contract.entityId,
            code: sum.contract.code,
            subCode: inst.code,
            party: sum.contract.counterparty,
            amount: projectedCash,
            reason: `Quá hạn đã đánh giá thu ${recoveryPct}% nhưng chưa nhập ngày dự kiến thu mới`,
          });
          overdueDetails.push({
            assessmentKey,
            contractId: sum.contract.id,
            contractCode: sum.contract.code,
            entityId: sum.contract.entityId,
            counterparty: sum.contract.counterparty,
            owner: sum.contract.owner,
            installmentCode: inst.code,
            originalDueDate: inst.dueDate,
            remainingAmount: inst.remaining,
            contractualRemainingAmount: inst.remaining,
            assessment,
            effectiveOutcome: assessment.outcome,
            assumedRecoveryPct: recoveryPct,
            projectedCashAmount: projectedCash,
            projectedLossOrDiscountAmount: discountLoss,
            projectedDate: '',
            assumptionLabel:
              assessment.outcome === 'full_collection'
                ? 'Thu đủ 100% · Thiếu ngày hẹn mới (tách ngoài 13 tuần)'
                : `Giảm nợ ${assessment.discountPct}% (thu ${recoveryPct}%) · Thiếu ngày hẹn mới`,
            includedIn13Week: false,
          });
          forecastLineItems.push({
            id: `fc-line-${sum.contract.id}-${inst.code}`,
            contractId: sum.contract.id,
            contractCode: sum.contract.code,
            entityId: sum.contract.entityId,
            counterparty: sum.contract.counterparty,
            installmentCode: inst.code,
            originalDueDate: inst.dueDate,
            forecastDate: '',
            weekIndex: null,
            placement: 'unscheduled',
            contractualRemainingAmount: inst.remaining,
            projectedCashAmount: projectedCash,
            assumedRecoveryPct: recoveryPct,
            unifiedStatus: inst.unifiedStatus,
            source: 'overdue_assessment',
          });
          continue;
        }

        const rawTargetDate =
          conservativeAssessedDelayDays > 0
            ? addDaysISO(assessment.expectedDate, conservativeAssessedDelayDays)
            : assessment.expectedDate;
        const effectiveDate = rawTargetDate < startDateISO ? startDateISO : rawTargetDate;
        const in13W = effectiveDate >= startDateISO && effectiveDate <= endOfWeek13;
        if (in13W && projectedCash > 0) {
          scheduledOverdueReceivables.push({ date: effectiveDate, amount: projectedCash });
          overdueProjectedCashTotal += projectedCash;
        } else if (effectiveDate > endOfWeek13 && projectedCash > 0) {
          longTermReceivableTotal += projectedCash;
          longTermReceivables.push({
            id: `lt-od-assessed-${sum.contract.id}-${inst.code}`,
            contractId: sum.contract.id,
            contractCode: sum.contract.code,
            entityId: sum.contract.entityId,
            counterparty: sum.contract.counterparty,
            installmentCode: inst.code,
            expectedDate: effectiveDate,
            originalDueDate: inst.dueDate,
            remainingAmount: projectedCash,
            source: 'contract_installment',
          });
        }

        const outcomeText =
          assessment.outcome === 'full_collection'
            ? 'Thu đủ 100%'
            : `Kịch bản thu hồi ${recoveryPct}% (giảm dự kiến ${assessment.discountPct}% — công nợ HĐ gốc giữ nguyên)`;
        const delayNote =
          conservativeAssessedDelayDays > 0
            ? ` · Thận trọng lùi +${Math.round(conservativeAssessedDelayDays / 7)} tuần`
            : '';

        overdueDetails.push({
          assessmentKey,
          contractId: sum.contract.id,
          contractCode: sum.contract.code,
          entityId: sum.contract.entityId,
          counterparty: sum.contract.counterparty,
          owner: sum.contract.owner,
          installmentCode: inst.code,
          originalDueDate: inst.dueDate,
          remainingAmount: inst.remaining,
          contractualRemainingAmount: inst.remaining,
          assessment,
          effectiveOutcome: assessment.outcome,
          assumedRecoveryPct: recoveryPct,
          projectedCashAmount: projectedCash,
          projectedLossOrDiscountAmount: discountLoss,
          projectedDate: effectiveDate,
          assumptionLabel: `${outcomeText} · Dự kiến ${formatDateVN(effectiveDate)}${delayNote}`,
          includedIn13Week: in13W && projectedCash > 0,
        });
        forecastLineItems.push({
          id: `fc-line-${sum.contract.id}-${inst.code}`,
          contractId: sum.contract.id,
          contractCode: sum.contract.code,
          entityId: sum.contract.entityId,
          counterparty: sum.contract.counterparty,
          installmentCode: inst.code,
          originalDueDate: inst.dueDate,
          forecastDate: effectiveDate,
          weekIndex: in13W ? resolveBucketWeekIndex(effectiveDate) : null,
          placement: in13W ? 'in_13w_overdue' : 'long_term',
          contractualRemainingAmount: inst.remaining,
          projectedCashAmount: projectedCash,
          assumedRecoveryPct: recoveryPct,
          unifiedStatus: inst.unifiedStatus,
          source: 'overdue_assessment',
        });
      } else if (projSch && projSch.effectiveForecastDate && isValidCalendarDate(projSch.effectiveForecastDate)) {
        // Khoản quá hạn có ngày dự kiến thu mới do Project Lead cập nhật:
        // Giữ nguyên hạn gốc (`originalDueDate: inst.dueDate`) và trạng thái quá hạn, chỉ dời ngày dự báo!
        overdueAssessedCount += 1;
        const rawTargetDate =
          conservativeAssessedDelayDays > 0
            ? addDaysISO(projSch.effectiveForecastDate, conservativeAssessedDelayDays)
            : projSch.effectiveForecastDate;
        const effectiveDate = rawTargetDate < startDateISO ? startDateISO : rawTargetDate;
        const in13W = effectiveDate >= startDateISO && effectiveDate <= endOfWeek13;
        if (in13W) {
          scheduledOverdueReceivables.push({ date: effectiveDate, amount: inst.remaining });
          overdueProjectedCashTotal += inst.remaining;
        } else if (effectiveDate > endOfWeek13) {
          longTermReceivableTotal += inst.remaining;
          longTermReceivables.push({
            id: `lt-od-${sum.contract.id}-${inst.code}`,
            contractId: sum.contract.id,
            contractCode: sum.contract.code,
            entityId: sum.contract.entityId,
            counterparty: sum.contract.counterparty,
            installmentCode: inst.code,
            expectedDate: effectiveDate,
            originalDueDate: inst.dueDate,
            remainingAmount: inst.remaining,
            source: 'project_schedule',
          });
        }
        overdueDetails.push({
          assessmentKey,
          contractId: sum.contract.id,
          contractCode: sum.contract.code,
          entityId: sum.contract.entityId,
          counterparty: sum.contract.counterparty,
          owner: sum.contract.owner,
          installmentCode: inst.code,
          originalDueDate: inst.dueDate,
          remainingAmount: inst.remaining,
          contractualRemainingAmount: inst.remaining,
          effectiveOutcome: 'full_collection',
          assumedRecoveryPct: 100,
          projectedCashAmount: inst.remaining,
          projectedLossOrDiscountAmount: 0,
          projectedDate: effectiveDate,
          assumptionLabel: `Project Lead hẹn thu ${formatDateVN(effectiveDate)} (giữ nguyên hạn gốc ${formatDateVN(inst.dueDate)})`,
          includedIn13Week: in13W,
        });
        forecastLineItems.push({
          id: `fc-line-${sum.contract.id}-${inst.code}`,
          contractId: sum.contract.id,
          contractCode: sum.contract.code,
          entityId: sum.contract.entityId,
          counterparty: sum.contract.counterparty,
          installmentCode: inst.code,
          originalDueDate: inst.dueDate,
          forecastDate: effectiveDate,
          weekIndex: in13W ? resolveBucketWeekIndex(effectiveDate) : null,
          placement: in13W ? 'in_13w_overdue' : 'long_term',
          contractualRemainingAmount: inst.remaining,
          projectedCashAmount: inst.remaining,
          assumedRecoveryPct: 100,
          unifiedStatus: inst.unifiedStatus,
          source: 'project_schedule',
        });
      } else {
        // CHƯA ĐƯỢC NGƯỜI PHỤ TRÁCH ĐÁNH GIÁ TRÊN WEB -> Không mặc định thu 100% ở Tuần 1!
        overdueUnassessedCount += 1;
        overdueUnassessedTotal += inst.remaining;
        const projectedCash = Math.round((inst.remaining * unassessedOverdueAssumptionPct) / 100);
        const haircut = inst.remaining - projectedCash;
        overdueProjectedLossOrDiscountTotal += haircut;

        const targetStartDate = addDaysISO(startDateISO, unassessedStartWeekOffset * 7);
        if (projectedCash > 0) {
          // Phân bổ đều sang 3 tuần (mặc định Tuần 2, Tuần 3, Tuần 4) thay vì dồn 100% vào Tuần 1
          const trancheDates = [
            targetStartDate,
            addDaysISO(targetStartDate, 7),
            addDaysISO(targetStartDate, 14),
          ];
          const basePart = Math.floor(projectedCash / 3);
          const remainder = projectedCash - basePart * 3;
          trancheDates.forEach((d, idx) => {
            const amt = basePart + (idx === 0 ? remainder : 0);
            if (amt > 0 && d <= endOfWeek13) {
              scheduledOverdueReceivables.push({ date: d, amount: amt });
            }
          });
          overdueProjectedCashTotal += projectedCash;
        }

        overdueDetails.push({
          assessmentKey,
          contractId: sum.contract.id,
          contractCode: sum.contract.code,
          entityId: sum.contract.entityId,
          counterparty: sum.contract.counterparty,
          owner: sum.contract.owner,
          installmentCode: inst.code,
          originalDueDate: inst.dueDate,
          remainingAmount: inst.remaining,
          contractualRemainingAmount: inst.remaining,
          effectiveOutcome: 'unassessed',
          assumedRecoveryPct: unassessedOverdueAssumptionPct,
          projectedCashAmount: projectedCash,
          projectedLossOrDiscountAmount: haircut,
          projectedDate: projectedCash > 0 ? targetStartDate : '',
          assumptionLabel:
            unassessedOverdueAssumptionPct === 0
              ? 'Chưa đánh giá · Kịch bản Thận trọng: 0% (chờ người phụ trách xác nhận)'
              : `Chưa đánh giá · Giả định ${scenarioPreset === 'conservative' ? 'Thận trọng' : 'Cơ sở'}: ${unassessedSpreadLabel}`,
          includedIn13Week: projectedCash > 0,
        });
        forecastLineItems.push({
          id: `fc-line-${sum.contract.id}-${inst.code}`,
          contractId: sum.contract.id,
          contractCode: sum.contract.code,
          entityId: sum.contract.entityId,
          counterparty: sum.contract.counterparty,
          installmentCode: inst.code,
          originalDueDate: inst.dueDate,
          forecastDate: projectedCash > 0 ? targetStartDate : '',
          weekIndex: projectedCash > 0 ? resolveBucketWeekIndex(targetStartDate) : null,
          placement: projectedCash > 0 ? 'in_13w_overdue' : 'unscheduled',
          contractualRemainingAmount: inst.remaining,
          projectedCashAmount: projectedCash,
          assumedRecoveryPct: unassessedOverdueAssumptionPct,
          unifiedStatus: inst.unifiedStatus,
          source: 'contract_installment',
        });
      }
    }

    const unscheduledGap = Math.max(0, sum.totalRemaining - scheduledRem);
    if (unscheduledGap > 0) {
      unscheduledReceivableTotal += unscheduledGap;
      unscheduledItems.push({
        id: `unsched-gap-${sum.contract.id}`,
        kind: 'contract_unallocated_gap',
        entityId: sum.contract.entityId,
        code: sum.contract.code,
        party: sum.contract.counterparty,
        amount: unscheduledGap,
        reason: 'Giá trị hợp đồng còn lại chưa phân bổ vào các đợt lịch thu',
      });
    }
  }

  let unscheduledExpenseTotal = 0;
  const scheduledExpenses: { date: string; amount: number }[] = [];
  for (const exp of filteredExpenses) {
    if (exp.status === 'rejected') continue;
    const metrics = computeExpenseMetrics(exp, effectiveCutoffISO);
    if (metrics.remainingExpected <= 0) continue;
    if (!exp.dueDate || !isValidCalendarDate(exp.dueDate)) {
      unscheduledExpenseTotal += metrics.remainingExpected;
      unscheduledItems.push({
        id: `unsched-exp-${exp.id}`,
        kind: 'expense_missing_date',
        entityId: exp.entityId,
        code: exp.code,
        party: exp.vendor,
        amount: metrics.remainingExpected,
        reason: 'Khoản chi dự kiến chưa có ngày dự kiến chi',
      });
      continue;
    }
    const effectiveDue =
      expenseShiftDays > 0 ? addDaysISO(exp.dueDate, expenseShiftDays) : exp.dueDate;
    scheduledExpenses.push({ date: effectiveDue, amount: metrics.remainingExpected });
  }

  // ==================== ĐẦU TƯ -> DỰ BÁO 13 TUẦN (TÁCH NAV KHỎI TIỀN KHẢ DỤNG) ====================
  const investmentNavTotal = filteredInvestments.reduce((s, i) => s + i.currentValue, 0);
  const investmentPrincipalTotal = filteredInvestments.reduce((s, i) => s + i.principalAmount, 0);
  const invById = new Map(filteredInvestments.map((i) => [i.id, i]));
  const txByIdToCutoff = new Map(activeTransactionsToCutoff.map((t) => [t.id, t]));

  const scheduledInvestmentInflows: { date: string; amount: number }[] = [];
  const scheduledInvestmentOutflows: { date: string; amount: number }[] = [];
  const investmentDetails: InvestmentForecastItemDetail[] = [];
  const investmentsWithExplicitMaturityEvent = new Set<string>();

  for (const ev of filteredInvCashflows) {
    if (ev.status === 'cancelled') continue;
    const inv = invById.get(ev.investmentId);
    if (ev.eventType === 'principal_maturity') {
      investmentsWithExplicitMaturityEvent.add(ev.investmentId);
    }

    // Kiểm tra giao dịch thực đã ghi nhận đến ngày chốt để chống cộng trùng
    let alreadySettled = 0;
    if (ev.status === 'settled') {
      alreadySettled =
        typeof ev.settledAmount === 'number'
          ? ev.settledAmount
          : ev.eventType === 'tax_or_fee'
            ? ev.taxAndFeeAmount || ev.grossAmount
            : Math.max(0, ev.grossAmount - ev.taxAndFeeAmount);
    } else {
      if (ev.settledTransactionId) {
        const linkedTx = txByIdToCutoff.get(ev.settledTransactionId);
        if (linkedTx) {
          alreadySettled += linkedTx.amount;
        }
      }
      for (const tx of activeTransactionsToCutoff) {
        if (
          tx.investmentCashflowId === ev.id &&
          tx.id !== ev.settledTransactionId
        ) {
          alreadySettled += tx.amount;
        }
      }
    }

    const isOutflowEvent = ev.eventType === 'tax_or_fee';
    const netPlanned = isOutflowEvent
      ? Math.max(0, ev.taxAndFeeAmount > 0 ? ev.taxAndFeeAmount : ev.grossAmount)
      : Math.max(0, ev.grossAmount - ev.taxAndFeeAmount);

    let forecastNetCash = 0;
    let includedIn13Week = false;
    let exclusionReason: string | undefined;

    if (ev.handling === 'rollover') {
      exclusionReason = 'Tái tục gốc/lãi — không rút tiền về số dư tiền theo sổ';
    } else if (ev.handling === 'reinvest') {
      exclusionReason = 'Tái đầu tư cổ tức/lãi — không rút về số dư tiền theo sổ';
    } else {
      forecastNetCash = Math.max(0, netPlanned - alreadySettled);
      if (forecastNetCash <= 0) {
        exclusionReason = 'Đã ghi nhận đủ giao dịch thực — loại trừ để chống cộng trùng';
      } else if (ev.scheduledDate < startDateISO || ev.scheduledDate > endOfWeek13) {
        exclusionReason =
          ev.scheduledDate < startDateISO
            ? 'Ngày dự kiến trước kỳ 13 tuần (cần kiểm tra hoặc cập nhật ngày mới)'
            : 'Ngày dự kiến nằm sau cửa sổ 13 tuần';
      } else {
        includedIn13Week = true;
        if (isOutflowEvent) {
          scheduledInvestmentOutflows.push({ date: ev.scheduledDate, amount: forecastNetCash });
        } else {
          scheduledInvestmentInflows.push({ date: ev.scheduledDate, amount: forecastNetCash });
        }
      }
    }

    investmentDetails.push({
      id: ev.id,
      investmentId: ev.investmentId,
      investmentCode: ev.investmentCode || inv?.code || ev.investmentId,
      investmentName: inv?.name || ev.title,
      assetClass: inv?.assetClass || 'equity_fund',
      entityId: ev.entityId,
      eventType: ev.eventType,
      title: ev.title,
      scheduledDate: ev.scheduledDate,
      grossAmount: ev.grossAmount,
      taxAndFeeAmount: ev.taxAndFeeAmount,
      netPlannedAmount: netPlanned,
      alreadySettledAmount: alreadySettled,
      forecastNetCashAmount: forecastNetCash,
      handling: ev.handling,
      includedIn13Week,
      exclusionReason,
    });
  }

  // Các khoản đầu tư có ngày đáo hạn (kỳ hạn/trái phiếu) trong 13 tuần mà chưa khai báo sự kiện riêng:
  // - Cổ phiếu & chứng chỉ quỹ (equity_fund) hoặc không có maturityDate: KHÔNG tự tạo đáo hạn rút tiền!
  // - Khoản có maturityDate: MẶC ĐỊNH TÁI TỤC (`rollover`), CHỈ cộng rút tiền khi đánh dấu `maturityAction === 'withdraw'`!
  for (const inv of filteredInvestments) {
    if (inv.status !== 'active') continue;
    if (inv.assetClass === 'equity_fund') continue;
    if (!inv.maturityDate || !isValidCalendarDate(inv.maturityDate)) continue;
    if (inv.maturityDate < startDateISO || inv.maturityDate > endOfWeek13) continue;
    if (investmentsWithExplicitMaturityEvent.has(inv.id)) continue;

    const action = inv.maturityAction || 'rollover';
    const taxPct = Math.max(0, Math.min(50, inv.estimatedTaxFeePct ?? 0));
    const estTaxFee = Math.round((inv.principalAmount * taxPct) / 100);
    const netPlanned = Math.max(0, inv.principalAmount - estTaxFee);

    // Chống cộng trùng với giao dịch thực rút gốc đã ghi nhận theo investmentId
    const alreadySettled = activeTransactionsToCutoff
      .filter(
        (tx) =>
          tx.direction === 'inflow' &&
          tx.investmentId === inv.id &&
          tx.date >= inv.startDate,
      )
      .reduce((s, tx) => s + tx.amount, 0);

    if (action !== 'withdraw') {
      investmentDetails.push({
        id: `auto-mat-${inv.id}`,
        investmentId: inv.id,
        investmentCode: inv.code,
        investmentName: inv.name,
        assetClass: inv.assetClass,
        entityId: inv.entityId,
        eventType: 'principal_maturity',
        title: `Đáo hạn ${inv.name} (Mặc định tái tục)`,
        scheduledDate: inv.maturityDate,
        grossAmount: inv.principalAmount,
        taxAndFeeAmount: estTaxFee,
        netPlannedAmount: netPlanned,
        alreadySettledAmount: alreadySettled,
        forecastNetCashAmount: 0,
        handling: 'rollover',
        includedIn13Week: false,
        exclusionReason: 'Đáo hạn mặc định tái tục gốc — không tự cộng tiền rút về quỹ',
      });
      continue;
    }

    const forecastNetCash = Math.max(0, netPlanned - alreadySettled);
    const included = forecastNetCash > 0;
    if (included) {
      scheduledInvestmentInflows.push({ date: inv.maturityDate, amount: forecastNetCash });
    }
    investmentDetails.push({
      id: `auto-mat-${inv.id}`,
      investmentId: inv.id,
      investmentCode: inv.code,
      investmentName: inv.name,
      assetClass: inv.assetClass,
      entityId: inv.entityId,
      eventType: 'principal_maturity',
      title: `Đáo hạn rút gốc ${inv.name}`,
      scheduledDate: inv.maturityDate,
      grossAmount: inv.principalAmount,
      taxAndFeeAmount: estTaxFee,
      netPlannedAmount: netPlanned,
      alreadySettledAmount: alreadySettled,
      forecastNetCashAmount: forecastNetCash,
      handling: 'withdraw_to_cash',
      includedIn13Week: included,
      exclusionReason: included
        ? undefined
        : 'Đã ghi nhận giao dịch thực thu hồi vốn — loại trừ để chống cộng trùng',
    });
  }

  const buckets: WeeklyForecastBucket[] = [];
  let totalForecastInflow = 0;
  let totalForecastOperatingInflow = 0;
  let totalForecastOverdueInflow = 0;
  let totalForecastInvestmentInflow = 0;
  let totalForecastOutflow = 0;
  let totalForecastInvestmentOutflow = 0;

  for (let w = 0; w < 13; w += 1) {
    const startDate = addDaysISO(startDateISO, w * 7);
    const endDate = addDaysISO(startDate, 6);
    const opening = runningBalance;

    const eliminatedInWeek = new Set<string>();
    if (isConsolidated) {
      for (const g of transferGroups) {
        if (
          isTransferGroupEliminatedInWindow(
            g,
            getTxCutoffDate,
            (leg, cutoff) => leg.date >= cutoff && leg.date >= startDate && leg.date <= endDate,
          )
        ) {
          eliminatedInWeek.add(g.groupCode);
        }
      }
    }

    let actualInflow = 0;
    let actualOutflow = 0;
    for (const tx of filteredTxToCutoff) {
      if (tx.date < getTxCutoffDate(tx)) continue;
      if (tx.date < startDate || tx.date > endDate) continue;
      const tg = groupByTxId.get(tx.id);
      if (isConsolidated && tg && eliminatedInWeek.has(tg.groupCode)) continue;
      if (isExcludedUnverifiedInternalInflow(tx)) {
        excludedUnverifiedInternalInflow += tx.amount;
        continue;
      }
      if (tx.direction === 'inflow') actualInflow += tx.amount;
      else actualOutflow += tx.amount;
    }

    let forecastOperatingInflow = 0;
    for (const r of scheduledOperatingReceivables) {
      if (r.date >= startDate && r.date <= endDate) {
        forecastOperatingInflow += r.amount;
      }
    }

    let forecastOverdueInflow = 0;
    for (const r of scheduledOverdueReceivables) {
      if (r.date >= startDate && r.date <= endDate) {
        forecastOverdueInflow += r.amount;
      }
    }

    let forecastInvestmentInflow = 0;
    for (const invIn of scheduledInvestmentInflows) {
      if (invIn.date >= startDate && invIn.date <= endDate) {
        forecastInvestmentInflow += invIn.amount;
      }
    }

    let forecastExpenseOutflow = 0;
    for (const e of scheduledExpenses) {
      const bucketHit =
        w === 0 ? e.date <= endDate : e.date >= startDate && e.date <= endDate;
      if (bucketHit) forecastExpenseOutflow += e.amount;
    }

    let forecastInvestmentOutflow = 0;
    for (const invOut of scheduledInvestmentOutflows) {
      if (invOut.date >= startDate && invOut.date <= endDate) {
        forecastInvestmentOutflow += invOut.amount;
      }
    }

    const forecastInflow =
      forecastOperatingInflow + forecastOverdueInflow + forecastInvestmentInflow;
    const forecastOutflow = forecastExpenseOutflow + forecastInvestmentOutflow;

    const netFlow = actualInflow + forecastInflow - actualOutflow - forecastOutflow;
    const closingBalance = opening + netFlow;
    runningBalance = closingBalance;

    totalForecastInflow += forecastInflow;
    totalForecastOperatingInflow += forecastOperatingInflow;
    totalForecastOverdueInflow += forecastOverdueInflow;
    totalForecastInvestmentInflow += forecastInvestmentInflow;
    totalForecastOutflow += forecastOutflow;
    totalForecastInvestmentOutflow += forecastInvestmentOutflow;

    buckets.push({
      weekIndex: w + 1,
      label: `Tuần ${w + 1}`,
      startDate,
      endDate,
      openingBalance: opening,
      actualInflow,
      actualOutflow,
      forecastInflow,
      forecastOperatingInflow,
      forecastOverdueInflow,
      forecastInvestmentInflow,
      forecastOutflow,
      forecastInvestmentOutflow,
      netFlow,
      closingBalance,
    });
  }

  return {
    cutoffDateISO: effectiveCutoffISO,
    effectiveOpeningBalance,
    effectiveOpeningDate,
    accountOpeningDateSummary,
    accountBalances: Array.from(perAccountState.values()),
    scenarioPreset,
    unassessedOverdueAssumptionPct,
    unassessedOverdueSpreadLabel: unassessedSpreadLabel,
    buckets,
    totalForecastInflow,
    totalForecastOperatingInflow,
    totalForecastOverdueInflow,
    totalForecastInvestmentInflow,
    totalForecastOutflow,
    totalForecastInvestmentOutflow,
    totalContractOverpayment,
    unscheduledReceivableTotal,
    unscheduledExpenseTotal,
    unscheduledItems,
    pendingReconciliationReceivableTotal,
    pendingReconciliationItems,
    forecastLineItems,
    longTermReceivableTotal,
    longTermReceivables,
    overdueDetails,
    overdueTotalRemaining,
    overdueProjectedCashTotal,
    overdueProjectedLossOrDiscountTotal,
    overdueUnassessedTotal,
    overdueAssessedCount,
    overdueUnassessedCount,
    investmentNavTotal,
    investmentPrincipalTotal,
    investmentDetails,
    excludedUnverifiedInternalInflow,
  };
}

/**
 * Kiểm tra chống trùng mã nghiệp vụ trên cả tập khóa `business_keys` lẫn dữ liệu sổ cũ.
 */
export function detectDuplicateBusinessKey(params: {
  ledgerType: LedgerCategory;
  entityId: string;
  rawCode: string;
  currentRecordId?: string;
  existingKeys: BusinessKeyRecord[];
  existingRecords: Array<{ id: string; entityId: string; code: string }>;
}): { isDuplicate: boolean; conflictRecordId?: string; message?: string } {
  const { ledgerType, entityId, rawCode, currentRecordId, existingKeys, existingRecords } = params;
  const normCode = normalizeCodeValue(rawCode);
  if (!normCode) {
    return { isDuplicate: true, message: 'Mã nghiệp vụ không được để trống.' };
  }

  const keyId = buildBusinessKeyDocId(ledgerType, entityId, normCode);
  const keyMatch = existingKeys.find(
    (k) =>
      (k.id === keyId ||
        (k.ledgerType === ledgerType &&
          k.entityId === entityId &&
          normalizeCodeValue(k.normalizedCode) === normCode)) &&
      k.recordId !== currentRecordId,
  );
  if (keyMatch) {
    return {
      isDuplicate: true,
      conflictRecordId: keyMatch.recordId,
      message: `Mã "${rawCode.trim()}" đã tồn tại trong pháp nhân ${entityId} (khóa chống trùng bản ghi ${keyMatch.recordId}).`,
    };
  }

  const legacyMatch = existingRecords.find(
    (rec) =>
      rec.id !== currentRecordId &&
      rec.entityId === entityId &&
      normalizeCodeValue(rec.code) === normCode,
  );
  if (legacyMatch) {
    return {
      isDuplicate: true,
      conflictRecordId: legacyMatch.id,
      message: `Mã "${rawCode.trim()}" trùng với dữ liệu sổ hiện có (${legacyMatch.id}) trong cùng pháp nhân ${entityId}.`,
    };
  }

  return { isDuplicate: false };
}

/**
 * Phân tích URL Google Sheets để trích xuất spreadsheetId và gid (nếu có).
 */
export function parseGoogleSheetUrl(
  rawUrl: string,
): { spreadsheetId: string; gid?: string } | null {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:' || parsed.hostname !== 'docs.google.com') {
      return null;
    }
    const idMatch = /^\/spreadsheets\/d\/([a-zA-Z0-9_-]{10,})/.exec(parsed.pathname);
    if (!idMatch) return null;

    const queryGid = parsed.searchParams.get('gid');
    const hashGidMatch = /gid=(\d+)/.exec(parsed.hash || '');
    const gid = queryGid || hashGidMatch?.[1] || undefined;

    return { spreadsheetId: idMatch[1], gid };
  } catch {
    return null;
  }
}

/**
 * Dựng đường dẫn mở thẳng đúng tab nguồn trên Google Sheet (`#gid=<sheetId>`).
 * - Nếu đã nhận diện được `gid` cho tab mục tiêu: trả về URL trỏ chính xác tới tab đó (`isExactTab = true`).
 * - Nếu chưa có `gid` nhưng có URL bảng tính hợp lệ: mở trang bảng tính gốc (`isExactTab = false`).
 * - Tuyệt đối lọc giao thức an toàn, không cho phép javascript:/data:.
 */
export function buildGoogleSheetTabUrl(params: {
  sheetUrl?: string;
  tabKey: import('./types.ts').RequiredSheetTabKey;
  tabGids?: import('./types.ts').SheetTabGidMap;
  fallbackUrl?: string;
}): {
  url: string | null;
  isExactTab: boolean;
  gid?: string;
  spreadsheetId?: string;
} {
  const parsed = params.sheetUrl ? parseGoogleSheetUrl(params.sheetUrl) : null;
  const rawGid = params.tabGids?.[params.tabKey];
  const cleanGid =
    typeof rawGid === 'string' && /^\d{1,20}$/.test(rawGid.trim()) ? rawGid.trim() : undefined;

  if (parsed) {
    if (cleanGid) {
      return {
        url: `https://docs.google.com/spreadsheets/d/${parsed.spreadsheetId}/edit#gid=${cleanGid}`,
        isExactTab: true,
        gid: cleanGid,
        spreadsheetId: parsed.spreadsheetId,
      };
    }
    return {
      url: `https://docs.google.com/spreadsheets/d/${parsed.spreadsheetId}/edit`,
      isExactTab: false,
      spreadsheetId: parsed.spreadsheetId,
    };
  }

  const safeFallback = safeExternalUrl(params.fallbackUrl);
  return {
    url: safeFallback,
    isExactTab: false,
  };
}

/**
 * Xác định một bản ghi có đang thuộc nguồn quản lý trực tiếp bởi Google Sheet hay là bản ghi tạo cục bộ trên web.
 */
export function isSheetManagedRecord(
  record: { id: string; sourceSpreadsheetId?: string; knaRowId?: string },
  legacyPrefix: 'hd-sh-' | 'cp-sh-' | 'rcpt-sh-' | 'tx-rcpt-' | 'tx-sh-' | 'inv-sh-',
): boolean {
  if (record.sourceSpreadsheetId && record.sourceSpreadsheetId.trim().length > 0) {
    return true;
  }
  return record.id.startsWith(legacyPrefix);
}

export interface DataEditGovernanceRule {
  id: string;
  domainLabel: string;
  tabKey?: import('./types.ts').RequiredSheetTabKey;
  primarySource: 'google_sheet' | 'web_enrichment';
  sheetOwnedFields: string;
  webOwnedFields: string;
  syncConflictPolicy: string;
}

/**
 * Quy tắc quản trị nguồn sửa dữ liệu thống nhất trên toàn ứng dụng:
 * Google Sheet giữ sổ gốc tài chính; Web giữ phần bổ sung vận hành và tự động bảo toàn + gắn cờ rà soát nếu sổ gốc đổi.
 */
export const DATA_EDIT_GOVERNANCE_RULES: DataEditGovernanceRule[] = [
  {
    id: 'investments',
    domainLabel: 'Danh mục Đầu tư tài chính',
    tabKey: 'investments',
    primarySource: 'google_sheet',
    sheetOwnedFields:
      'Mã khoản, Pháp nhân, Loại tài sản, Tên khoản, Tổ chức, Vốn gốc, Giá trị NAV, Lợi suất, Lãi thực nhận, Ngày giải ngân, Ngày đáo hạn',
    webOwnedFields:
      'Chính sách đáo hạn (Tái tục / Rút tiền / Mở), Thuế & phí ước tính (%), Ghi chú vận hành Web & Lịch dòng tiền đầu tư dự kiến (cổ tức, rút vốn)',
    syncConflictPolicy:
      'Sửa số liệu gốc luôn mở thẳng tab Đầu tư trên Google Sheet. Nếu Sheet đổi vốn gốc/NAV/ngày trên dòng đã cài chính sách Web -> giữ phần Web, ghi lịch sử và gắn cờ Cần rà soát.',
  },
  {
    id: 'transactions',
    domainLabel: 'Sổ Giao dịch thu chi & Đối chiếu',
    tabKey: 'transactions',
    primarySource: 'google_sheet',
    sheetOwnedFields:
      'Ngày giao dịch, Chiều Thu/Chi, Số tiền, Tài khoản ngân hàng, Pháp nhân, Diễn giải, Nhóm dòng tiền, Mã chuyển nội bộ, Mã sao kê gốc',
    webOwnedFields:
      'Xác nhận đối chiếu kế toán, Mã sao kê gắn bổ sung (khi Sheet trống), Mốc số dư sao kê cuối tháng & Bút toán điều chỉnh kỳ khóa',
    syncConflictPolicy:
      'Bảo toàn xác nhận đối chiếu và mã sao kê bổ sung của Web trong mọi lần đồng bộ. Nếu Sheet thay đổi số tiền/ngày/tài khoản/diễn giải hoặc gỡ dòng đã đối chiếu -> giữ dấu vết Web, ghi audit log và gắn cờ Cần rà soát.',
  },
  {
    id: 'contracts',
    domainLabel: 'Danh mục Hợp đồng & Lịch thu',
    tabKey: 'contracts',
    primarySource: 'google_sheet',
    sheetOwnedFields:
      'Toàn bộ mã hợp đồng, pháp nhân, khách hàng, tổng phải thu, % thu trước, lịch đợt nghiệm thu và chu kỳ định kỳ',
    webOwnedFields:
      'Đánh giá thu hồi khoản quá hạn 3 trường hợp (Thu đủ / Giảm nợ X% / Mất tiền) trên Dự báo 13 tuần (lưu độc lập, không bị Sheet ghi đè)',
    syncConflictPolicy:
      'Mọi chỉnh sửa hợp đồng mở thẳng tab Danh mục hợp đồng trên Google Sheet. Đánh giá quá hạn tách bộ sưu tập riêng và luôn tự giữ nguyên khi đồng bộ.',
  },
  {
    id: 'receipts',
    domainLabel: 'Tiền thực nhận (Phân bổ công nợ)',
    tabKey: 'receipts',
    primarySource: 'google_sheet',
    sheetOwnedFields:
      'Toàn bộ liên kết ID giao dịch, mã sao kê, mã hợp đồng, mã đợt và số tiền phân bổ N-N',
    webOwnedFields: 'Không tạo dữ liệu cạnh tranh trên Web (chỉ đối chiếu và cảnh báo dòng lệch)',
    syncConflictPolicy: 'Mọi chỉnh sửa phân bổ mở thẳng tab Tiền thực nhận trên Google Sheet.',
  },
  {
    id: 'expenses',
    domainLabel: 'Chi phí dự kiến & phát sinh',
    tabKey: 'expenses',
    primarySource: 'google_sheet',
    sheetOwnedFields:
      'Toàn bộ mã khoản chi, nhà cung cấp, số dự kiến, số phát sinh hóa đơn, hạn chi và đã chi lũy kế',
    webOwnedFields: 'Không tạo dữ liệu cạnh tranh trên Web',
    syncConflictPolicy: 'Mọi chỉnh sửa chi phí mở thẳng tab Chi phí trên Google Sheet.',
  },
];

/**
 * Kiểm tra cấu trúc hàng tiêu đề & từng dòng dữ liệu bảng tính nhập vào (bắt buộc có cột Pháp nhân).
 */
export function validateSheetMatrix(
  headers: string[],
  rows: string[][],
  validEntityIds: Set<string>,
): {
  issues: SheetValidationIssue[];
  parsedRows: Array<{
    rowNumber: number;
    knaRowId?: string;
    entityId: string;
    code: string;
    counterparty: string;
    amount: number;
    dueDate: string;
    description: string;
  }>;
} {
  const issues: SheetValidationIssue[] = [];
  const parsedRows: Array<{
    rowNumber: number;
    knaRowId?: string;
    entityId: string;
    code: string;
    counterparty: string;
    amount: number;
    dueDate: string;
    description: string;
  }> = [];

  const normHeaders = headers.map((h) => h.trim().normalize('NFC').toLowerCase());
  const findCol = (candidates: string[]) =>
    normHeaders.findIndex((h) => candidates.some((c) => h.includes(c)));

  const entityCol = findCol(['pháp nhân', 'phap nhan', 'entity']);
  const codeCol = findCol(['mã hợp đồng', 'mã khoản chi', 'mã chứng từ', 'mã sao kê', 'mã', 'code']);
  const amountCol = findCol(['số tiền', 'giá trị', 'amount', 'dự chi', 'thực thu', 'tổng phải thu']);
  const dateCol = findCol(['ngày', 'hạn', 'due']);
  const partyCol = findCol(['đối tác', 'nhà cung cấp', 'khách hàng', 'vendor', 'counterparty']);
  const descCol = findCol(['nội dung', 'diễn giải', 'mô tả', 'description']);
  const rowIdCol = findCol(['kna_row_id', 'row_id']);

  if (entityCol === -1) {
    issues.push({
      rowNumber: 1,
      field: 'Pháp nhân',
      message: 'Thiếu cột tiêu đề bắt buộc "Pháp nhân".',
    });
  }
  if (codeCol === -1) {
    issues.push({
      rowNumber: 1,
      field: 'Mã nghiệp vụ',
      message: 'Thiếu cột mã nghiệp vụ (Mã hợp đồng / Mã khoản chi / Mã sao kê).',
    });
  }
  if (amountCol === -1) {
    issues.push({
      rowNumber: 1,
      field: 'Số tiền',
      message: 'Thiếu cột Số tiền / Giá trị.',
    });
  }
  if (issues.length > 0) {
    return { issues, parsedRows };
  }

  rows.forEach((cells, idx) => {
    const rowNumber = idx + 2;
    const isCompletelyEmpty = cells.every((c) => !String(c ?? '').trim());
    if (isCompletelyEmpty) return;

    const entityId = String(cells[entityCol] ?? '').trim().toUpperCase();
    const code = String(cells[codeCol] ?? '').trim();
    const rawAmount = String(cells[amountCol] ?? '').trim();
    const rawDate = dateCol >= 0 ? String(cells[dateCol] ?? '').trim() : '';
    const counterparty = partyCol >= 0 ? String(cells[partyCol] ?? '').trim() : '';
    const description = descCol >= 0 ? String(cells[descCol] ?? '').trim() : '';
    const knaRowId = rowIdCol >= 0 ? String(cells[rowIdCol] ?? '').trim() : undefined;

    let rowValid = true;
    if (!entityId || !validEntityIds.has(entityId)) {
      issues.push({
        rowNumber,
        field: 'Pháp nhân',
        message: `Pháp nhân "${entityId || '(trống)'}" không nằm trong danh sách pháp nhân KNA.`,
      });
      rowValid = false;
    }
    if (!code) {
      issues.push({
        rowNumber,
        field: 'Mã nghiệp vụ',
        message: 'Thiếu mã nghiệp vụ.',
      });
      rowValid = false;
    }
    const amount = parseFinancialNumber(rawAmount);
    if (amount === null || amount <= 0) {
      issues.push({
        rowNumber,
        field: 'Số tiền',
        message: `Giá trị số tiền "${rawAmount}" không hợp lệ.`,
      });
      rowValid = false;
    }
    let normalizedDate = '';
    if (rawDate) {
      const parsed = parseAndValidateCalendarDate(rawDate);
      if (!parsed) {
        issues.push({
          rowNumber,
          field: 'Ngày',
          message: `Ngày "${rawDate}" không hợp lệ theo lịch thực.`,
        });
        rowValid = false;
      } else {
        normalizedDate = parsed;
      }
    }

    if (rowValid && amount !== null) {
      parsedRows.push({
        rowNumber,
        knaRowId: knaRowId || undefined,
        entityId,
        code,
        counterparty: counterparty || 'Chưa xác định',
        amount,
        dueDate: normalizedDate,
        description: description || `Đồng bộ dòng #${rowNumber}`,
      });
    }
  });

  return { issues, parsedRows };
}

/**
 * Định dạng tiền tệ VND ngắn gọn hoặc đầy đủ dùng tabular-nums.
 */
export function formatVND(amount: number, compact = false): string {
  const sign = amount < 0 ? '-' : '';
  const abs = Math.abs(amount);
  if (compact) {
    if (abs >= 1_000_000_000) {
      return `${sign}${(abs / 1_000_000_000).toFixed(2).replace(/\.00$/, '')} tỷ`;
    }
    if (abs >= 1_000_000) {
      return `${sign}${(abs / 1_000_000).toFixed(1).replace(/\.0$/, '')} tr`;
    }
  }
  return `${sign}${new Intl.NumberFormat('vi-VN').format(Math.round(abs))} ₫`;
}

export function formatDateVN(isoDate?: string): string {
  if (!isoDate) return 'Chưa có ngày';
  const parts = isoDate.split('-');
  if (parts.length !== 3) return isoDate;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

function isLegacyRowId(knaRowId?: string): boolean {
  if (!knaRowId || !knaRowId.trim()) return true;
  return knaRowId.trim().toUpperCase().startsWith('SHEET-');
}

/**
 * Phát hiện & báo cáo bản ghi nghi trùng trong dữ liệu hiện có (chỉ đọc, tuyệt đối KHÔNG tự gộp hay tự xóa).
 * - Giao dịch: phát hiện nhóm có cùng pháp nhân + ngày + chiều dòng tiền + số tiền.
 * - Hợp đồng & Chi phí: phát hiện nhóm bản ghi hiệu lực trùng mã nghiệp vụ trong cùng pháp nhân.
 */
export function detectSuspectedDuplicates(params: {
  contracts: ContractRecord[];
  expenses: ExpenseRecord[];
  transactions: TransactionRecord[];
}): SuspectedDuplicateGroup[] {
  const groups: SuspectedDuplicateGroup[] = [];

  // 1. Giao dịch nghi trùng (cùng pháp nhân, ngày, chiều dòng tiền, số tiền)
  const txBuckets = new Map<string, TransactionRecord[]>();
  for (const tx of params.transactions) {
    if (!isActiveRecord(tx)) continue;
    const key = `${tx.entityId}::${tx.date}::${tx.direction}::${Math.round(tx.amount)}`;
    const list = txBuckets.get(key) ?? [];
    list.push(tx);
    txBuckets.set(key, list);
  }
  for (const [key, list] of txBuckets.entries()) {
    if (list.length < 2) continue;
    // Bỏ qua nếu là các vế đối ứng khác mã ghép hoặc chứng từ điều chỉnh hợp lệ của bản ghi gốc
    const allAdjustments = list.every((t) => Boolean(t.adjustmentOfId));
    if (allAdjustments) continue;

    const hasLegacy = list.some((t) => isLegacyRowId(t.knaRowId));
    const hasImmutable = list.some((t) => !isLegacyRowId(t.knaRowId));
    const sample = list[0];
    groups.push({
      id: `dup-tx-${key}`,
      recordType: 'transaction',
      entityId: sample.entityId,
      severity: hasLegacy && hasImmutable ? 'high' : 'medium',
      reason:
        hasLegacy && hasImmutable
          ? 'Nghi trùng giữa dữ liệu cũ chưa có KNA_ROW_ID bất biến và bản ghi đồng bộ mới (cùng pháp nhân, ngày và số tiền).'
          : 'Nhiều giao dịch cùng pháp nhân, ngày, chiều dòng tiền và số tiền — cần đối soát thủ công, không tự gộp.',
      summaryLabel: `${sample.direction === 'inflow' ? 'Thu' : 'Chi'} ${formatVND(sample.amount)} ngày ${formatDateVN(sample.date)} (${list.length} bản ghi)`,
      entries: list.map((t) => ({
        id: t.id,
        codeOrDesc: t.statementCode ? `${t.statementCode} — ${t.description}` : t.description,
        date: t.date,
        amount: t.amount,
        knaRowId: t.knaRowId,
        sourceTabName: t.sourceTabName,
        syncStatus: t.syncStatus,
      })),
    });
  }

  // 2. Hợp đồng trùng mã nghiệp vụ trong cùng pháp nhân
  const contractBuckets = new Map<string, ContractRecord[]>();
  for (const c of params.contracts) {
    if (!isActiveRecord(c)) continue;
    const key = `${c.entityId}::${normalizeCodeValue(c.code)}`;
    const list = contractBuckets.get(key) ?? [];
    list.push(c);
    contractBuckets.set(key, list);
  }
  for (const [key, list] of contractBuckets.entries()) {
    if (list.length < 2) continue;
    const sample = list[0];
    groups.push({
      id: `dup-hd-${key}`,
      recordType: 'contract',
      entityId: sample.entityId,
      severity: 'high',
      reason: 'Nhiều bản ghi hợp đồng cùng mã trong cùng pháp nhân (có thể do chuyển từ ID cũ sang KNA_ROW_ID).',
      summaryLabel: `Hợp đồng ${sample.code} (${list.length} bản ghi)`,
      entries: list.map((c) => ({
        id: c.id,
        codeOrDesc: `${c.code} — ${c.counterparty}`,
        date: c.updatedAt.slice(0, 10),
        amount: c.totalValue,
        knaRowId: c.knaRowId,
        sourceTabName: c.sourceTabName,
        syncStatus: c.syncStatus,
      })),
    });
  }

  // 3. Khoản chi trùng mã nghiệp vụ trong cùng pháp nhân
  const expenseBuckets = new Map<string, ExpenseRecord[]>();
  for (const e of params.expenses) {
    if (!isActiveRecord(e)) continue;
    const key = `${e.entityId}::${normalizeCodeValue(e.code)}`;
    const list = expenseBuckets.get(key) ?? [];
    list.push(e);
    expenseBuckets.set(key, list);
  }
  for (const [key, list] of expenseBuckets.entries()) {
    if (list.length < 2) continue;
    const sample = list[0];
    groups.push({
      id: `dup-cp-${key}`,
      recordType: 'expense',
      entityId: sample.entityId,
      severity: 'high',
      reason: 'Nhiều bản ghi khoản chi cùng mã trong cùng pháp nhân — cần kiểm tra để tránh tính trùng nghĩa vụ chi.',
      summaryLabel: `Khoản chi ${sample.code} (${list.length} bản ghi)`,
      entries: list.map((e) => ({
        id: e.id,
        codeOrDesc: `${e.code} — ${e.vendor}`,
        date: e.dueDate || e.incurredDate || '',
        amount: e.incurredAmount ?? e.plannedAmount,
        knaRowId: e.knaRowId,
        sourceTabName: e.sourceTabName,
        syncStatus: e.syncStatus,
      })),
    });
  }

  return groups.sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'high' ? -1 : 1));
}

/** Ngưỡng cảnh báo dữ liệu cũ ở chế độ Sheet thực (phút). */
export const LIVE_STALE_THRESHOLD_MINUTES = 30;

/**
 * Đánh giá trạng thái độ tươi dữ liệu hiện hành:
 * - Chế độ mẫu -> 'demo'
 * - Chế độ Sheet thực chưa gắn link Google Sheet và chưa có phiên bản đồng bộ -> 'unconnected'
 * - Chế độ Sheet thực chưa có mốc thành công hoặc đã quá ngưỡng 30 phút -> 'stale'
 * - Còn lại -> 'fresh'
 */
export function evaluateDataFreshness(params: {
  mode: 'demo' | 'live';
  liveSheetUrl?: string;
  publishedSyncVersion: number;
  lastSuccessAt?: string | null;
  nowMs?: number;
  staleThresholdMinutes?: number;
}): import('./types.ts').DataFreshnessInfo {
  const threshold = params.staleThresholdMinutes ?? LIVE_STALE_THRESHOLD_MINUTES;
  if (params.mode === 'demo') {
    return {
      status: 'demo',
      minutesSinceSuccess: null,
      staleThresholdMinutes: threshold,
      label: 'Đang xem Dữ liệu mẫu minh họa',
    };
  }

  const hasSheetLink = Boolean(params.liveSheetUrl && params.liveSheetUrl.trim().length > 0);
  if (!hasSheetLink && params.publishedSyncVersion <= 0) {
    return {
      status: 'unconnected',
      minutesSinceSuccess: null,
      staleThresholdMinutes: threshold,
      label: 'Chưa kết nối Google Sheet nguồn',
    };
  }

  if (!params.lastSuccessAt) {
    return {
      status: 'stale',
      minutesSinceSuccess: null,
      staleThresholdMinutes: threshold,
      label: 'Chưa có lần đồng bộ thành công — cần đồng bộ ngay',
    };
  }

  const parsedMs = Date.parse(params.lastSuccessAt);
  if (Number.isNaN(parsedMs)) {
    return {
      status: 'stale',
      minutesSinceSuccess: null,
      staleThresholdMinutes: threshold,
      label: 'Không xác định thời điểm đồng bộ gần nhất',
    };
  }

  const nowMs = params.nowMs ?? Date.now();
  const diffMin = Math.max(0, Math.floor((nowMs - parsedMs) / 60_000));
  if (diffMin >= threshold) {
    const durationText =
      diffMin >= 1440
        ? `${Math.floor(diffMin / 1440)} ngày`
        : diffMin >= 60
          ? `${Math.floor(diffMin / 60)} giờ ${diffMin % 60 > 0 ? `${diffMin % 60} phút` : ''}`.trim()
          : `${diffMin} phút`;
    return {
      status: 'stale',
      minutesSinceSuccess: diffMin,
      staleThresholdMinutes: threshold,
      label: `Dữ liệu cũ (${durationText} chưa đồng bộ mới)`,
    };
  }

  return {
    status: 'fresh',
    minutesSinceSuccess: diffMin,
    staleThresholdMinutes: threshold,
    label: diffMin === 0 ? 'Vừa đồng bộ' : `Cập nhật ${diffMin} phút trước`,
  };
}

/**
 * Xác định điểm số dư tiền theo sổ thấp nhất trong 13 tuần dự báo và tuần xảy ra.
 * Nếu nhiều tuần có cùng mức đáy, ưu tiên tuần xảy ra sớm nhất để cảnh báo kịp thời.
 */
export function findLowest13WeekBalance(
  buckets: import('./types.ts').WeeklyForecastBucket[],
): import('./types.ts').LowestBalancePoint | null {
  if (!buckets || buckets.length === 0) return null;
  let lowest = buckets[0];
  for (let i = 1; i < buckets.length; i += 1) {
    if (buckets[i].closingBalance < lowest.closingBalance) {
      lowest = buckets[i];
    }
  }
  return {
    amount: lowest.closingBalance,
    weekIndex: lowest.weekIndex,
    weekLabel: lowest.label,
    startDate: lowest.startDate,
    endDate: lowest.endDate,
  };
}

