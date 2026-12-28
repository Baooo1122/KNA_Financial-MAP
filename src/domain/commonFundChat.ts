// ============================================================================
// KNA FINANCE HUB — COMMON FUND CHAT ENTRY, PROPOSAL & 1-TICK REIMBURSEMENT
// Pure, deterministic domain logic for natural-language Vietnamese parsing,
// employee advance proposals, Chị A fund-status approval, and Sheet-derived
// reimbursement lists.
// ============================================================================

import {
  COMMON_FUND_BENEFICIARY_UNITS,
  COMMON_FUND_EXPENSE_GROUPS,
  computeRemainingAmountForOriginalTx,
  isValidFixedCommonFundId,
  normalizeCommonFundPaymentSource,
  type CommonFundBeneficiaryUnit,
  type CommonFundExpenseGroup,
  type CommonFundOperationKind,
  type OriginalTxReferenceRow,
} from './commonFundSchema.ts';
import type { NineTabFundJournalRow } from './financialOverview.ts';
import type { ExpenseRecord, LegalEntity, SheetWriteStatus } from './types.ts';

export type CommonFundProposalStatus =
  | 'pending_review'
  | 'approved_personal_advance'
  | 'approved_fund_cash'
  | 'reimbursed'
  | 'rejected';

export type CommonFundFundingNotice =
  | 'fund_empty_advance_first'
  | 'fund_available_pay_direct';

export interface CommonFundProposalRecord {
  id: string;
  code: string;
  requesterUid: string;
  requesterEmail: string;
  requesterName: string;
  rawChatMessage: string;
  date: string;
  entityId: string;
  description: string;
  amount: number;
  expenseGroup: CommonFundExpenseGroup;
  beneficiaryUnit: CommonFundBeneficiaryUnit;
  vendor: string;
  note?: string;
  voucherLink?: string;
  hasReceiptAttachment?: boolean;
  receiptFileName?: string;
  requestedFundingMode: 'personal_advance' | 'fund_cash';
  alreadyPaidByEmployee: boolean;
  status: CommonFundProposalStatus;
  fundAvailabilityNotice?: CommonFundFundingNotice;
  reviewNote?: string;
  reviewedByUid?: string;
  reviewedByEmail?: string;
  reviewedByName?: string;
  reviewedAt?: string;
  linkedExpenseId?: string;
  sheetFixedRowId?: string;
  sheetWriteStatus?: SheetWriteStatus;
  reimbursementExpenseId?: string;
  reimbursementSheetFixedRowId?: string;
  reimbursedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface CommonFundChatDraft {
  operationKind: CommonFundOperationKind;
  alreadyPaidByEmployee: boolean;
  date: string;
  entityId: string;
  description: string;
  amount: number | null;
  expenseGroup: CommonFundExpenseGroup;
  beneficiaryUnit: CommonFundBeneficiaryUnit;
  vendor: string;
  voucherLink: string;
  note: string;
  originalTxId: string;
  employeeNameHint: string;
}

export interface CommonFundChatParseResult {
  draft: CommonFundChatDraft;
  source: 'gemini_hybrid' | 'rules';
  assistantReply: string;
  missingFields: Array<'amount' | 'description'>;
  extractedHighlights: string[];
  warning?: string;
}

export interface PendingReimbursementItem {
  fixedId: string;
  date: string;
  description: string;
  employeeOrVendor: string;
  expenseGroup: CommonFundExpenseGroup;
  beneficiaryUnit: CommonFundBeneficiaryUnit;
  entityId: string;
  originalAmount: number;
  reimbursedAmount: number;
  remainingAmount: number;
  linkedProposalId?: string;
  requesterUid?: string;
  requesterEmail?: string;
  voucherLink?: string;
  sourceOrigin: 'google_sheet' | 'session_record';
}

export interface BatchReimbursementSelectionItem {
  fixedId: string;
  amount: number;
  description: string;
  employeeOrVendor: string;
  expenseGroup: CommonFundExpenseGroup;
  beneficiaryUnit: CommonFundBeneficiaryUnit;
  entityId: string;
  linkedProposalId?: string;
  requesterUid?: string;
  requesterEmail?: string;
  voucherLink?: string;
  note?: string;
}

function normalizeSearchToken(raw: string): string {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .trim();
}

function shiftDaysISO(baseISO: string, deltaDays: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(baseISO);
  if (!match) return baseISO;
  const dt = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function createDefaultCommonFundChatDraft(params: {
  referenceDateISO: string;
  defaultEntityId: string;
}): CommonFundChatDraft {
  return {
    // Mặc định theo thực tế công ty: nhân viên ứng trước là chủ yếu
    operationKind: 'personal_advance_expense',
    alreadyPaidByEmployee: true,
    date: params.referenceDateISO,
    entityId: params.defaultEntityId,
    description: '',
    amount: null,
    expenseGroup: 'Vận hành văn phòng',
    beneficiaryUnit: 'Chi phí chung',
    vendor: '',
    voucherLink: '',
    note: '',
    originalTxId: '',
    employeeNameHint: '',
  };
}

/**
 * Tách số tiền tiếng Việt từ câu chat tự nhiên:
 * VD: "350k", "1tr5", "1.5tr", "2,4 triệu", "1.250.000đ", "450000 vnd"
 */
export function extractVietnameseAmountVnd(text: string): number | null {
  const raw = String(text || '').trim();
  if (!raw) return null;

  // 1. Dạng ghép "1tr5", "2tr35", "1 triệu 5", "2 triệu 250"
  const compactMillion = /\b(\d+)\s*(?:tr|triệu|trieu)\s*(\d{1,3})\b/i.exec(raw);
  if (compactMillion) {
    const whole = Number(compactMillion[1]);
    const fracStr = compactMillion[2];
    const fracMultiplier =
      fracStr.length === 1 ? 100_000 : fracStr.length === 2 ? 10_000 : 1_000;
    const total = whole * 1_000_000 + Number(fracStr) * fracMultiplier;
    if (Number.isFinite(total) && total > 0) return Math.round(total);
  }

  // 2. Dạng thập phân "1.5tr", "2,5 triệu", "350k", "120 nghìn", "120 ngàn"
  const scaledUnit =
    /\b(\d+(?:[.,]\d+)?)\s*(tỷ|ty|triệu|trieu|tr|nghìn|nghin|ngàn|ngan|k)\b/i.exec(raw);
  if (scaledUnit) {
    const num = Number(scaledUnit[1].replace(',', '.'));
    const unit = normalizeSearchToken(scaledUnit[2]);
    if (Number.isFinite(num) && num > 0) {
      if (unit === 'ty') return Math.round(num * 1_000_000_000);
      if (unit === 'trieu' || unit === 'tr') return Math.round(num * 1_000_000);
      if (unit === 'nghin' || unit === 'ngan' || unit === 'k') return Math.round(num * 1_000);
    }
  }

  // 3. Dạng số đầy đủ có dấu chấm/phẩy hàng nghìn hoặc đuôi đ/vnd: "350.000đ", "1,250,000 vnd", "450000đ"
  const formattedVnd =
    /\b(\d{1,3}(?:[.,]\d{3})+|\d{4,10})\s*(?:₫|đ|d|vnd|vnđ)?\b/gi;
  let match: RegExpExecArray | null;
  while ((match = formattedVnd.exec(raw)) !== null) {
    const token = match[0];
    const digitsOnly = match[1].replace(/[.,]/g, '');
    // Tránh nhầm năm (2024..2035) hoặc mã cố định Q-000001
    if (digitsOnly.length === 4 && Number(digitsOnly) >= 2020 && Number(digitsOnly) <= 2035) {
      continue;
    }
    const idx = match.index;
    const prefix = raw.slice(Math.max(0, idx - 3), idx);
    if (/Q-$/i.test(prefix)) continue;
    const value = Number(digitsOnly);
    if (Number.isFinite(value) && value >= 1_000) {
      // Nếu chỉ là 4-6 chữ số không có dấu phân tách và không có đơn vị, vẫn nhận nếu >= 10000
      if (/[.,]|₫|đ|vnd|vnđ/i.test(token) || value >= 10_000) {
        return Math.round(value);
      }
    }
  }

  return null;
}

/**
 * Nhận diện ngày từ câu chat tiếng Việt ("hôm nay", "hôm qua", "hôm kia", "15/12", "15/12/2026", "2026-12-15")
 */
export function extractVietnameseDateISO(text: string, referenceDateISO: string): string | null {
  const norm = normalizeSearchToken(text);
  if (norm.includes('hom nay') || norm.includes('nay ')) return referenceDateISO;
  if (norm.includes('hom qua')) return shiftDaysISO(referenceDateISO, -1);
  if (norm.includes('hom kia')) return shiftDaysISO(referenceDateISO, -2);

  const isoMatch = /\b(20\d{2})-(\d{2})-(\d{2})\b/.exec(text);
  if (isoMatch) return `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;

  const dmyMatch = /\b(\d{1,2})[/-](\d{1,2})(?:[/-](20\d{2}))?\b/.exec(text);
  if (dmyMatch) {
    const day = Number(dmyMatch[1]);
    const month = Number(dmyMatch[2]);
    const year = dmyMatch[3] ? Number(dmyMatch[3]) : Number(referenceDateISO.slice(0, 4));
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      const mm = String(month).padStart(2, '0');
      const dd = String(day).padStart(2, '0');
      const testDate = new Date(Date.UTC(year, month - 1, day));
      if (
        testDate.getUTCFullYear() === year &&
        testDate.getUTCMonth() === month - 1 &&
        testDate.getUTCDate() === day
      ) {
        return `${year}-${mm}-${dd}`;
      }
    }
  }

  return null;
}

export function inferCommonFundExpenseGroup(text: string): CommonFundExpenseGroup | null {
  const norm = normalizeSearchToken(text);
  if (
    /(giay in|muc in|van phong pham|vpp|but|so tay|file ho so|kim bam|kep giay|in an|photocopy|photo)/.test(
      norm,
    )
  ) {
    return 'Văn phòng phẩm';
  }
  if (
    /(grab|taxi|be |xanh sm|di lai|xang|gui xe|ve may bay|ve tau|cong tac|chuyen phat|ship|giao hang)/.test(
      norm,
    )
  ) {
    return 'Đi lại';
  }
  if (
    /(tiep khach|ca phe|cafe|coffee|tra sua|an trua|an toi|nha hang|lien hoan|com trua|nuoc uong tiep khach|tiec)/.test(
      norm,
    )
  ) {
    return 'Tiếp khách';
  }
  if (
    /(sinh hoat|noi bo|lien hoan|team building|sinh nhat|qua tang|hoa tang|su kien|event)/.test(
      norm,
    )
  ) {
    return 'Sinh hoạt nội bộ';
  }
  if (
    /(van hanh|nuoc uong|binh nuoc|lavie|dien|nuoc|internet|wifi|ve sinh|sua chua|thiet bi|cap sac|o cam|lau don|van phong)/.test(
      norm,
    )
  ) {
    return 'Vận hành văn phòng';
  }
  return null;
}

export function inferCommonFundBeneficiaryUnit(text: string): CommonFundBeneficiaryUnit | null {
  const norm = normalizeSearchToken(text);
  if (/(phap ly|luat su|hop dong|tu van phap|legal)/.test(norm)) return 'Pháp lý';
  if (/(hanh chinh|le tan|van phong|admin|hr|nhan su)/.test(norm)) return 'Hành chính';
  if (/(ke toan|hoa don|chung tu|accounting)/.test(norm)) return 'Kế toán';
  if (/(thue|tax|quyet toan thue)/.test(norm)) return 'Thuế';
  if (/(tai chinh|cfo|ngan hang|finance|dong tien)/.test(norm)) return 'Tài chính';
  if (/(marketing|truyen thong|pr|doi ngoai|kinh doanh|sales)/.test(norm)) return 'Marketing';
  if (/(ai|cong nghe|it|phan mem|server|hosting|domain|chatgpt|claude|gemini)/.test(norm)) {
    return 'AI – Công nghệ';
  }
  if (/(chi phi chung|dung chung|toan cong ty|ca cong ty)/.test(norm)) return 'Chi phí chung';
  return null;
}

export function extractVoucherLink(text: string): string | null {
  const urlMatch = /(https?:\/\/[^\s]+)/i.exec(text);
  return urlMatch ? urlMatch[1].replace(/[),.;]+$/, '') : null;
}

export function extractVendorFromChat(text: string): string | null {
  const cleaned = text.replace(/https?:\/\/[^\s]+/gi, '').trim();
  const vendorMatch =
    /(?:ở|tại|tai|bên|ben|từ|tu|của|cua|ncc)\s+([A-Za-zÀ-ỹ0-9][A-Za-zÀ-ỹ0-9\s.&'-]{1,42}?)(?=(?:,|\.|;|\s+cho\s+|\s+phòng\s+|\s+phong\s+|\s+bộ phận|\s+ứng|\s+ung|\s+trả|\s+tra|\s+giá|\s+\d|$))/i.exec(
      cleaned,
    );
  if (vendorMatch && vendorMatch[1]) {
    const candidate = vendorMatch[1].trim();
    if (
      candidate.length >= 2 &&
      !/(hôm nay|hom nay|hôm qua|hom qua|quỹ|quy|tiền quỹ|tien quy)/i.test(candidate)
    ) {
      return candidate;
    }
  }
  const namedVendorMatch =
    /\b((?:VPP|Văn phòng phẩm|Nhà hàng|Quán|Công ty|Cty|Siêu thị|Cửa hàng|Shop|Tiệm|Grab|Be|Xanh SM|Viettel Post|GHTK|GHN)\s*[A-Za-zÀ-ỹ0-9\s.&'-]{0,34}?)(?=(?:,|\.|;|\s+cho\s+|\s+phòng\s+|\s+hôm\s+|\s+\d|$))/i.exec(
      cleaned,
    );
  if (namedVendorMatch && namedVendorMatch[1]) {
    const candidate = namedVendorMatch[1].trim();
    if (candidate.length >= 2) return candidate;
  }
  return null;
}

export function extractFixedIdFromChat(text: string): string | null {
  const m = /\b(Q-\d{6})\b/i.exec(text);
  return m ? m[1].toUpperCase() : null;
}

function buildConciseDescriptionFromChat(text: string): string {
  let cleaned = String(text || '')
    .replace(/https?:\/\/[^\s]+/gi, ' ')
    .replace(/\bQ-\d{6}\b/gi, ' ')
    .replace(/\b\d+\s*(?:tr|triệu|trieu)\s*\d{1,3}\b/gi, ' ')
    .replace(/\b\d+(?:[.,]\d+)?\s*(?:tỷ|ty|triệu|trieu|tr|nghìn|nghin|ngàn|ngan|k)\b/gi, ' ')
    .replace(/\b\d{1,3}(?:[.,]\d{3})+\s*(?:₫|đ|d|vnd|vnđ)?\b/gi, ' ')
    .replace(/\b\d{5,10}\s*(?:₫|đ|d|vnd|vnđ)?\b/gi, ' ')
    .replace(/\b(?:hôm nay|hom nay|hôm qua|hom qua|hôm kia|hom kia|nay)\b/gi, ' ')
    .replace(/\b\d{1,2}[/-]\d{1,2}(?:[/-]20\d{2})?\b/g, ' ')
    .replace(
      /\b(?:em|anh|chị|chi|mình|minh|tôi|toi)\s+(?:vừa|vua|đã|da|xin|muốn|muon)?\s*(?:ứng trước|ung truoc|ứng|ung|tự trả trước|tu tra truoc|trả trước|tra truoc|chi trước|chi truoc|đề xuất chi|de xuat chi|đề xuất|de xuat)\b/gi,
      ' ',
    )
    .replace(/\s+/g, ' ')
    .replace(/^[,.\-–:;]+|[,.\-–:;]+$/g, '')
    .trim();

  if (!cleaned) {
    cleaned = String(text || '').trim();
  }
  if (cleaned.length > 0) {
    cleaned = cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
  }
  return cleaned.slice(0, 180);
}

/**
 * Bộ phân tích quy tắc tiếng Việt tự nhiên cho Quỹ chi chung (tức thì & dùng làm fallback/merge với Gemini).
 */
export function parseCommonFundChatByRules(params: {
  message: string;
  currentDraft?: CommonFundChatDraft | null;
  entities: LegalEntity[];
  referenceDateISO: string;
  defaultEntityId: string;
  actorName?: string;
}): CommonFundChatParseResult {
  const { message, currentDraft, entities, referenceDateISO, defaultEntityId, actorName } = params;
  const trimmed = String(message || '').trim();
  const norm = normalizeSearchToken(trimmed);

  const base: CommonFundChatDraft = currentDraft
    ? { ...currentDraft }
    : createDefaultCommonFundChatDraft({ referenceDateISO, defaultEntityId });

  const highlights: string[] = [];

  // 1. Nhận diện ý định nghiệp vụ (mặc định giữ personal_advance_expense theo hiện trạng công ty)
  if (/(bu ung ho|hoan ung|tra lai tien ung|tra lai cho|hoan lai cho)/.test(norm)) {
    base.operationKind = 'advance_reimbursement';
    highlights.push('Nghiệp vụ: Bù ứng hộ');
  } else if (/(hoan chi|ncc hoan|hoan tien lai|tra hang hoan)/.test(norm)) {
    base.operationKind = 'expense_refund';
    highlights.push('Nghiệp vụ: Hoàn chi');
  } else if (/(du kien|chua chi|ke hoach chi|sap toi)/.test(norm) && !/(da mua|vua mua|da ung|vua ung|da tra)/.test(norm)) {
    base.operationKind = 'planned_unpaid';
    base.alreadyPaidByEmployee = false;
    highlights.push('Nghiệp vụ: Khoản dự kiến chưa chi');
  } else if (
    /(chi tu quy|tien quy|lay tien quy|quy chi truc tiep|quy thanh toan|quy tra)/.test(norm) &&
    !/(ung truoc|tu tra|ung ho)/.test(norm)
  ) {
    base.operationKind = 'actual_fund_expense';
    base.alreadyPaidByEmployee = false;
    highlights.push('Nguồn: Tiền quỹ');
  } else if (/(ung truoc|tu tra|ung ho|da ung|vua ung|xin hoan|tra truoc|chi truoc)/.test(norm)) {
    base.operationKind = 'personal_advance_expense';
    base.alreadyPaidByEmployee = true;
    highlights.push('Nguồn: Ứng hộ cá nhân');
  } else if (/(de xuat|xin chi|can mua|xin ung|duyet chi)/.test(norm)) {
    base.operationKind = 'personal_advance_expense';
    base.alreadyPaidByEmployee = false;
    highlights.push('Đề xuất chi (chờ chị A báo quỹ còn/hết)');
  }

  // 2. Số tiền
  const extractedAmount = extractVietnameseAmountVnd(trimmed);
  if (extractedAmount !== null) {
    base.amount = extractedAmount;
    highlights.push(`Số tiền: ${extractedAmount.toLocaleString('vi-VN')} ₫`);
  }

  // 3. Ngày
  const extractedDate = extractVietnameseDateISO(trimmed, referenceDateISO);
  if (extractedDate) {
    base.date = extractedDate;
    highlights.push(`Ngày: ${extractedDate}`);
  }

  // 4. Pháp nhân
  for (const ent of entities) {
    const tokens = [ent.code, ent.shortName, ent.name]
      .filter(Boolean)
      .map((t) => normalizeSearchToken(t));
    if (tokens.some((tok) => tok.length >= 2 && norm.includes(tok))) {
      base.entityId = ent.id;
      highlights.push(`Pháp nhân: ${ent.shortName}`);
      break;
    }
  }

  // 5. Nhóm chi (6 nhóm chuẩn)
  const inferredGroup = inferCommonFundExpenseGroup(trimmed);
  if (inferredGroup) {
    base.expenseGroup = inferredGroup;
    highlights.push(`Nhóm chi: ${inferredGroup}`);
  }

  // 6. Đơn vị hưởng chi (9 đơn vị chuẩn)
  const inferredUnit = inferCommonFundBeneficiaryUnit(trimmed);
  if (inferredUnit) {
    base.beneficiaryUnit = inferredUnit;
    highlights.push(`Đơn vị: ${inferredUnit}`);
  }

  // 7. NCC / Người nhận
  const vendor = extractVendorFromChat(trimmed);
  if (vendor) {
    base.vendor = vendor;
    highlights.push(`NCC / Người nhận: ${vendor}`);
  } else if (!base.vendor && actorName && base.operationKind === 'personal_advance_expense') {
    base.employeeNameHint = actorName;
  }

  // 8. Link chứng từ
  const link = extractVoucherLink(trimmed);
  if (link) {
    base.voucherLink = link;
    highlights.push('Có link chứng từ');
  }

  // 9. Mã giao dịch gốc Q-xxxxxx
  const fixedId = extractFixedIdFromChat(trimmed);
  if (fixedId) {
    base.originalTxId = fixedId;
    highlights.push(`Mã gốc: ${fixedId}`);
  }

  // 10. Nội dung chi (chỉ cập nhật khi tin nhắn có nội dung mô tả thực sự, không chỉ là số tiền bổ sung)
  const candidateDesc = buildConciseDescriptionFromChat(trimmed);
  if (candidateDesc.length >= 4 && (!base.description || !currentDraft)) {
    base.description = candidateDesc;
  } else if (candidateDesc.length >= 6 && currentDraft && !currentDraft.description) {
    base.description = candidateDesc;
  }

  const missingFields: Array<'amount' | 'description'> = [];
  if (!base.amount || base.amount <= 0) missingFields.push('amount');
  if (!base.description.trim()) missingFields.push('description');

  const assistantReply =
    missingFields.length === 0
      ? `Đã bóc tách xong: ${base.description} — ${base.amount?.toLocaleString('vi-VN')} ₫ (${base.expenseGroup} · ${base.beneficiaryUnit}). Anh/chị kiểm tra nhanh bên dưới rồi bấm gửi nhé.`
      : `Đã điền sẵn thông tin nhận diện được, anh/chị bổ sung thêm ${missingFields
          .map((f) => (f === 'amount' ? 'số tiền' : 'nội dung chi'))
          .join(' và ')} để hoàn tất.`;

  return {
    draft: base,
    source: 'rules',
    assistantReply,
    missingFields,
    extractedHighlights: highlights,
  };
}

/**
 * Chuẩn hóa kết quả từ danh sách nhóm chi & đơn vị chuẩn khi ghép output AI.
 */
export function coerceExpenseGroup(
  raw: string | null | undefined,
  fallback: CommonFundExpenseGroup,
): CommonFundExpenseGroup {
  if (!raw) return fallback;
  const trimmed = raw.trim();
  if ((COMMON_FUND_EXPENSE_GROUPS as readonly string[]).includes(trimmed)) {
    return trimmed as CommonFundExpenseGroup;
  }
  return inferCommonFundExpenseGroup(trimmed) ?? fallback;
}

export function coerceBeneficiaryUnit(
  raw: string | null | undefined,
  fallback: CommonFundBeneficiaryUnit,
): CommonFundBeneficiaryUnit {
  if (!raw) return fallback;
  const trimmed = raw.trim();
  if ((COMMON_FUND_BENEFICIARY_UNITS as readonly string[]).includes(trimmed)) {
    return trimmed as CommonFundBeneficiaryUnit;
  }
  return inferCommonFundBeneficiaryUnit(trimmed) ?? fallback;
}

/**
 * Tổng hợp danh sách "Chờ hoàn ứng" (nhân viên đã ứng trước, còn số dư > 0)
 * ưu tiên dữ liệu trực tiếp từ sổ Google Sheets `Nhật ký quỹ` + các bản ghi đã ghi nhận trong phiên.
 */
export function buildPendingReimbursementItems(params: {
  fundJournal?: NineTabFundJournalRow[];
  actualJournalRecords: ExpenseRecord[];
  proposals: CommonFundProposalRecord[];
  entityFilter: string;
}): PendingReimbursementItem[] {
  const { fundJournal = [], actualJournalRecords, proposals, entityFilter } = params;

  const proposalByFixedId = new Map<string, CommonFundProposalRecord>();
  const proposalByExpenseId = new Map<string, CommonFundProposalRecord>();
  for (const p of proposals) {
    if (p.sheetFixedRowId) proposalByFixedId.set(p.sheetFixedRowId.trim(), p);
    if (p.linkedExpenseId) proposalByExpenseId.set(p.linkedExpenseId, p);
  }

  // 1. Tập hợp toàn bộ dòng hợp lệ để tính số tiền đã bù & còn lại chuẩn theo Cột P
  const refByFixedId = new Map<string, OriginalTxReferenceRow>();
  const metaByFixedId = new Map<
    string,
    {
      date: string;
      description: string;
      vendor: string;
      expenseGroup: CommonFundExpenseGroup;
      beneficiaryUnit: CommonFundBeneficiaryUnit;
      entityId: string;
      voucherLink?: string;
      sourceOrigin: 'google_sheet' | 'session_record';
      linkedProposal?: CommonFundProposalRecord;
    }
  >();

  // Ưu tiên dữ liệu đọc từ Google Sheets (nguồn sự thật gốc)
  for (const row of fundJournal) {
    const fixedId = String(row.fixedId || '').trim();
    if (!fixedId) continue;
    if (entityFilter !== 'ALL' && row.entityId && row.entityId !== entityFilter) continue;

    const normalizedSource = normalizeCommonFundPaymentSource(row.paymentSource || 'Tiền quỹ');
    const amount = Math.abs(Number(row.amount) || 0);
    if (amount <= 0) continue;

    const linkedProposal = proposalByFixedId.get(fixedId);
    const matchingSessionExp = actualJournalRecords.find(
      (e) => (e.sheetFixedRowId || e.code || '').trim() === fixedId,
    );
    const resolvedDescription =
      linkedProposal?.description ||
      matchingSessionExp?.description ||
      `${row.expenseGroup || 'Khoản ứng trước'}${row.beneficiaryUnit ? ` (${row.beneficiaryUnit})` : ''}`;

    refByFixedId.set(fixedId, {
      fixedId,
      txType: row.txType || 'Chi',
      amount,
      paymentSource: normalizedSource,
      originalTxId: row.originalTxId?.trim() || '',
      description: resolvedDescription,
      date: row.date,
    });

    metaByFixedId.set(fixedId, {
      date: row.date || '',
      description: resolvedDescription,
      vendor:
        linkedProposal?.requesterName ||
        linkedProposal?.vendor ||
        matchingSessionExp?.vendor ||
        row.beneficiaryUnit ||
        'Nhân viên ứng trước',
      expenseGroup: coerceExpenseGroup(row.expenseGroup, 'Vận hành văn phòng'),
      beneficiaryUnit: coerceBeneficiaryUnit(row.beneficiaryUnit, 'Chi phí chung'),
      entityId: row.entityId || 'KNA-HOLDINGS',
      voucherLink: linkedProposal?.voucherLink || matchingSessionExp?.commonFundVoucherLink,
      sourceOrigin: 'google_sheet',
      linkedProposal,
    });
  }

  // Bổ sung các bản ghi vừa ghi trong phiên (chưa kịp kéo lại Sheet hoặc đang ở Demo mode)
  for (const exp of actualJournalRecords) {
    if (exp.commonFundOperationKind === 'planned_unpaid') continue;
    if (entityFilter !== 'ALL' && exp.entityId !== entityFilter) continue;
    const fixedId = (exp.sheetFixedRowId || exp.code || '').trim();
    if (!fixedId) continue;

    const normalizedSource = normalizeCommonFundPaymentSource(
      exp.commonFundPaymentSource ||
        (exp.commonFundOperationKind === 'personal_advance_expense' ? 'Ứng hộ cá nhân' : 'Tiền quỹ'),
    );
    const amount = Math.abs(Number(exp.plannedAmount) || 0);
    if (amount <= 0) continue;

    if (!refByFixedId.has(fixedId)) {
      refByFixedId.set(fixedId, {
        fixedId,
        txType: exp.commonFundTxType || 'Chi',
        amount,
        paymentSource: normalizedSource,
        originalTxId: exp.commonFundOriginalTxId?.trim() || '',
        description: exp.description,
        date: exp.incurredDate || exp.dueDate,
      });
    }

    if (!metaByFixedId.has(fixedId)) {
      metaByFixedId.set(fixedId, {
        date: exp.incurredDate || exp.dueDate,
        description: exp.description,
        vendor: exp.vendor || '',
        expenseGroup: coerceExpenseGroup(exp.category, 'Vận hành văn phòng'),
        beneficiaryUnit: coerceBeneficiaryUnit(exp.commonFundBeneficiaryUnit, 'Chi phí chung'),
        entityId: exp.entityId,
        voucherLink: exp.commonFundVoucherLink,
        sourceOrigin: exp.sheetReadbackVerified ? 'google_sheet' : 'session_record',
        linkedProposal: proposalByFixedId.get(fixedId) ?? proposalByExpenseId.get(exp.id),
      });
    }
  }

  // Bổ sung các đề xuất đã được chị A duyệt ứng trước (có mã Q-xxxxxx) nếu chưa kịp hiện trong danh sách trên
  for (const prop of proposals) {
    if (prop.status !== 'approved_personal_advance') continue;
    if (entityFilter !== 'ALL' && prop.entityId !== entityFilter) continue;
    const fixedId = prop.sheetFixedRowId?.trim();
    if (!fixedId || refByFixedId.has(fixedId)) continue;
    refByFixedId.set(fixedId, {
      fixedId,
      txType: 'Chi',
      amount: Math.abs(Number(prop.amount) || 0),
      paymentSource: 'Ứng hộ cá nhân',
      originalTxId: '',
      description: prop.description,
      date: prop.date,
    });
    metaByFixedId.set(fixedId, {
      date: prop.date,
      description: prop.description,
      vendor: prop.vendor || prop.requesterName,
      expenseGroup: prop.expenseGroup,
      beneficiaryUnit: prop.beneficiaryUnit,
      entityId: prop.entityId,
      voucherLink: prop.voucherLink,
      sourceOrigin: 'session_record',
      linkedProposal: prop,
    });
  }

  const allRefs = Array.from(refByFixedId.values());
  const pending: PendingReimbursementItem[] = [];

  for (const ref of allRefs) {
    if (ref.txType !== 'Chi') continue;
    if (normalizeCommonFundPaymentSource(ref.paymentSource) !== 'Ứng hộ cá nhân') continue;

    const balance = computeRemainingAmountForOriginalTx({
      originalFixedId: ref.fixedId,
      targetTxType: 'Bù ứng hộ',
      existingRows: allRefs,
    });
    if (!balance.found || balance.remainingAmount <= 0) continue;

    const meta = metaByFixedId.get(ref.fixedId);
    const linkedProposal = meta?.linkedProposal;
    const employeeOrVendor =
      linkedProposal?.requesterName ||
      meta?.vendor ||
      'Nhân viên ứng trước';

    pending.push({
      fixedId: ref.fixedId,
      date: meta?.date || ref.date || '',
      description: meta?.description || ref.description || 'Khoản nhân viên ứng trước',
      employeeOrVendor,
      expenseGroup: meta?.expenseGroup ?? 'Vận hành văn phòng',
      beneficiaryUnit: meta?.beneficiaryUnit ?? 'Chi phí chung',
      entityId: meta?.entityId ?? 'KNA-HOLDINGS',
      originalAmount: balance.originalAmount,
      reimbursedAmount: balance.usedAmount,
      remainingAmount: balance.remainingAmount,
      linkedProposalId: linkedProposal?.id,
      requesterUid: linkedProposal?.requesterUid,
      requesterEmail: linkedProposal?.requesterEmail,
      voucherLink: meta?.voucherLink,
      sourceOrigin: meta?.sourceOrigin ?? 'session_record',
    });
  }

  return pending.sort((a, b) => b.date.localeCompare(a.date) || a.fixedId.localeCompare(b.fixedId));
}

/**
 * Kiểm tra danh sách các khoản chị A đã tick trước khi ghi hàng loạt `Bù ứng hộ`.
 */
export function validateBatchReimbursementSelection(params: {
  selections: BatchReimbursementSelectionItem[];
  pendingItems: PendingReimbursementItem[];
}): { ok: true } | { ok: false; message: string } {
  const { selections, pendingItems } = params;
  if (selections.length === 0) {
    return { ok: false, message: 'Vui lòng tick chọn ít nhất một khoản ứng trước cần bù quỹ.' };
  }

  const pendingMap = new Map(pendingItems.map((item) => [item.fixedId, item]));
  const seen = new Set<string>();

  for (const sel of selections) {
    if (seen.has(sel.fixedId)) {
      return { ok: false, message: `Khoản ${sel.fixedId} bị chọn trùng trong cùng lượt bù ứng hộ.` };
    }
    seen.add(sel.fixedId);

    const target = pendingMap.get(sel.fixedId);
    if (!target) {
      return {
        ok: false,
        message: `Không tìm thấy khoản ứng trước còn dư "${sel.fixedId}" trong danh sách Chờ hoàn ứng.`,
      };
    }
    const amt = Math.round(Number(sel.amount) || 0);
    if (amt <= 0) {
      return {
        ok: false,
        message: `Số tiền hoàn ứng cho khoản ${sel.fixedId} phải lớn hơn 0.`,
      };
    }
    if (amt > target.remainingAmount) {
      return {
        ok: false,
        message: `Số tiền hoàn ứng cho ${sel.fixedId} (${amt.toLocaleString('vi-VN')} ₫) vượt quá số dư còn lại (${target.remainingAmount.toLocaleString('vi-VN')} ₫).`,
      };
    }
  }

  return { ok: true };
}

export function isSheetRowFixedIdFormat(id: string | undefined): boolean {
  return Boolean(id && isValidFixedCommonFundId(id.trim()));
}

/**
 * Tạo dữ liệu mẫu sát thực tế công ty cho chế độ Demo:
 * - 2 đề xuất nhân viên đang chờ chị A duyệt (báo quỹ còn hay tạm hết)
 * - 1 khoản nhân viên đã được duyệt ứng trước (đã có mã Q-000018 trên sổ, chờ chị A tick bù ứng hộ)
 */
export function buildDemoCommonFundProposals(referenceDateISO: string): CommonFundProposalRecord[] {
  const yesterday = shiftDaysISO(referenceDateISO, -1);
  const twoDaysAgo = shiftDaysISO(referenceDateISO, -2);
  return [
    {
      id: 'cfp-demo-001',
      code: 'DXQ-2612-001',
      requesterUid: 'demo-member-legal-lead',
      requesterEmail: 'minh.legal@kna.vn',
      requesterName: 'Nguyễn Minh (Pháp lý)',
      rawChatMessage:
        'Em vừa ứng trước 380k mua nước uống và trà tiếp khách hợp đồng ở Circle K cho phòng Pháp lý',
      date: referenceDateISO,
      entityId: 'KNA-HOLDINGS',
      description: 'Mua nước uống và trà tiếp khách hợp đồng',
      amount: 380_000,
      expenseGroup: 'Tiếp khách',
      beneficiaryUnit: 'Pháp lý',
      vendor: 'Circle K',
      note: 'Nhân viên Nguyễn Minh ứng trước',
      requestedFundingMode: 'personal_advance',
      alreadyPaidByEmployee: true,
      status: 'pending_review',
      createdAt: `${referenceDateISO}T08:45:00.000Z`,
      updatedAt: `${referenceDateISO}T08:45:00.000Z`,
    },
    {
      id: 'cfp-demo-002',
      code: 'DXQ-2612-002',
      requesterUid: 'demo-member-specialist',
      requesterEmail: 'linh.hanhchinh@kna.vn',
      requesterName: 'Trần Linh (Hành chính)',
      rawChatMessage:
        'Đề xuất chi 620k đặt giấy in A4 và mực in máy photo ở VPP Hồng Hà, hỏi chị A quỹ còn tiền hay em ứng trước ạ',
      date: referenceDateISO,
      entityId: 'KNA-HOLDINGS',
      description: 'Đặt giấy in A4 và mực in máy photo văn phòng',
      amount: 620_000,
      expenseGroup: 'Văn phòng phẩm',
      beneficiaryUnit: 'Hành chính',
      vendor: 'VPP Hồng Hà',
      note: 'Hỏi chị A xác nhận quỹ còn hay tạm hết',
      requestedFundingMode: 'personal_advance',
      alreadyPaidByEmployee: false,
      status: 'pending_review',
      createdAt: `${referenceDateISO}T09:15:00.000Z`,
      updatedAt: `${referenceDateISO}T09:15:00.000Z`,
    },
    {
      id: 'cfp-demo-003',
      code: 'DXQ-2612-003',
      requesterUid: 'demo-member-legal-lead',
      requesterEmail: 'minh.legal@kna.vn',
      requesterName: 'Nguyễn Minh (Pháp lý)',
      rawChatMessage: 'Hôm qua em ứng 240k đi Grab giao hồ sơ công chứng cho khách hàng',
      date: yesterday,
      entityId: 'KNA-HOLDINGS',
      description: 'Đi Grab giao hồ sơ công chứng cho khách hàng',
      amount: 240_000,
      expenseGroup: 'Đi lại',
      beneficiaryUnit: 'Pháp lý',
      vendor: 'Grab (Nguyễn Minh ứng)',
      note: 'Quỹ tạm hết — đã duyệt nhân viên ứng trước, chờ quỹ về hoàn lại',
      requestedFundingMode: 'personal_advance',
      alreadyPaidByEmployee: true,
      status: 'approved_personal_advance',
      fundAvailabilityNotice: 'fund_empty_advance_first',
      reviewNote: 'Quỹ hiện tạm hết, em ứng trước giúp chị — đầu tuần quỹ về chị tick bù ứng hộ ngay.',
      reviewedByUid: 'demo-fund-manager-a',
      reviewedByEmail: 'chia.quy@kna.vn',
      reviewedByName: 'Chị A (Quản lý Quỹ)',
      reviewedAt: `${yesterday}T10:30:00.000Z`,
      linkedExpenseId: 'exp-demo-cf-adv-018',
      sheetFixedRowId: 'Q-000018',
      sheetWriteStatus: 'synced',
      createdAt: `${twoDaysAgo}T16:20:00.000Z`,
      updatedAt: `${yesterday}T10:30:00.000Z`,
    },
  ];
}
