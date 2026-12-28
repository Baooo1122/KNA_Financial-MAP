// ============================================================================
// KNA FINANCE HUB — CONTRACT CLASSIFICATION, PROJECT MANAGEMENT &
// PROJECT-BASED CASH FLOW FORECAST ENGINE
// Pure, deterministic domain logic shared across Frontend, Backend & Tests.
// ============================================================================

import {
  addDaysISO,
  addMonthsISO,
  addPaymentTermToDate,
  buildReconciliationOverrideId,
  compute13WeekForecast,
  computeContractSummary,
  diffDaysISO,
  isActiveRecord,
  isValidCalendarDate,
  normalizeCodeValue,
  safeExternalUrl,
} from './engine.ts';
import {
  evaluateEffectivePermissions,
  hasModuleActionPermission,
  isDesignatedRootAdminEmail,
  ROOT_ADMIN_EMAIL,
  type IamAuditLogRecord,
  type IamNotificationRecord,
  type WorkspaceMemberRecord,
} from './iamV22.ts';
import type {
  ApprovedReceivableReduction,
  AuditLogRecord,
  BankAccountRecord,
  ComputedContractSummary,
  ContractInstallment,
  ContractRecord,
  ExpenseRecord,
  InstallmentReconciliationContext,
  InvestmentCashflowEvent,
  InvestmentRecord,
  OverdueReceivableAssessment,
  ProjectForecastScheduleInput,
  ReceiptAllocationAnalysis,
  ReceiptAllocationRecord,
  ReconciliationAllocationOverride,
  ReconciliationAllocationSplit,
  RecurringDateConvention,
  TransactionRecord,
  UnifiedPaymentStatus,
  UnifiedPaymentStatusTone,
} from './types.ts';

// ============================================================================
// 1. CONTRACT CLASSIFICATION (SECTION 01)
// ============================================================================

export type NormalizedContractClass = 'RETAINER' | 'PROJECT' | 'UNCLASSIFIED';

export interface ContractTypeOverrideRecord {
  contractId: string;
  contractCode: string;
  classifiedAs: 'RETAINER' | 'PROJECT';
  verifiedByUid: string;
  verifiedByEmail: string;
  verifiedAt: string;
  reason?: string;
}

const RETAINER_SYNONYMS = new Set([
  'retainer',
  'recurring',
  'tu van thuong xuyen',
  'tư vấn thường xuyên',
  'tu van dinh ky',
  'tư vấn định kỳ',
  'dinh ky',
  'định kỳ',
  'hang thang',
  'hằng tháng',
  'thuong xuyen',
  'thường xuyên',
]);

const PROJECT_SYNONYMS = new Set([
  'project',
  'theo du an',
  'theo dự án',
  'du an',
  'dự án',
  'one_off',
  'one-off',
  'goi dich vu',
  'gói dịch vụ',
]);

function normalizeTextForMatch(raw?: string | null): string {
  return (raw || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/\s+/g, ' ');
}

/**
 * Phân loại hợp đồng thành RETAINER | PROJECT | UNCLASSIFIED.
 * - Ưu tiên xác minh thủ công của Admin (không làm thay đổi contract.id).
 * - Hỗ trợ mapping toàn bộ giá trị cũ: Tư vấn thường xuyên, Tư vấn định kỳ, Recurring, Theo dự án, Dự án, Project.
 * - KHÔNG tự ý đoán nếu thiếu dữ liệu (trả về UNCLASSIFIED để đưa vào danh sách Admin xác minh).
 */
export function classifyContractRecord(
  contract: Pick<ContractRecord, 'id' | 'contractType'>,
  rawSourceTypeLabel?: string | null,
  overrides?: ReadonlyMap<string, ContractTypeOverrideRecord> | readonly ContractTypeOverrideRecord[],
): NormalizedContractClass {
  if (overrides) {
    const found = Array.isArray(overrides)
      ? overrides.find((o: ContractTypeOverrideRecord) => o.contractId === contract.id)
      : (overrides as ReadonlyMap<string, ContractTypeOverrideRecord>).get(contract.id);
    if (found && (found.classifiedAs === 'RETAINER' || found.classifiedAs === 'PROJECT')) {
      return found.classifiedAs;
    }
  }

  const candidate = rawSourceTypeLabel ?? contract.contractType ?? '';
  const trimmed = String(candidate).trim();
  if (!trimmed) return 'UNCLASSIFIED';

  const upper = trimmed.toUpperCase();
  if (upper === 'RETAINER' || upper === 'RECURRING') return 'RETAINER';
  if (upper === 'PROJECT') return 'PROJECT';

  const norm = normalizeTextForMatch(trimmed);
  if (RETAINER_SYNONYMS.has(norm) || RETAINER_SYNONYMS.has(trimmed.toLowerCase())) {
    return 'RETAINER';
  }
  if (PROJECT_SYNONYMS.has(norm) || PROJECT_SYNONYMS.has(trimmed.toLowerCase())) {
    return 'PROJECT';
  }
  return 'UNCLASSIFIED';
}

export function getContractClassLabelVi(cls: NormalizedContractClass): string {
  switch (cls) {
    case 'RETAINER':
      return 'Tư vấn thường xuyên';
    case 'PROJECT':
      return 'Project';
    case 'UNCLASSIFIED':
    default:
      return 'Chưa xác định loại';
  }
}

// ============================================================================
// 2. RETAINER CONTRACTS SCHEDULE & KPI ENGINE (SECTION 02)
// ============================================================================

export interface RetainerPeriodException {
  id: string; // `${contractId}__${periodMonthKey}`
  contractId: string;
  periodMonthKey: string; // YYYY-MM
  overrideDueDate?: string; // YYYY-MM-DD
  overrideAmount?: number;
  status: 'active' | 'paused' | 'waived';
  reason: string;
  updatedByUid: string;
  updatedByEmail: string;
  updatedAt: string;
}

export interface RetainerRenewalRecord {
  contractId: string;
  renewedEndDate: string; // YYYY-MM-DD
  renewedPeriodicAmount?: number;
  note?: string;
  confirmedByUid: string;
  confirmedByEmail: string;
  confirmedAt: string;
}

export interface ComputedRetainerPeriod {
  code: string;
  periodMonthKey: string; // YYYY-MM
  label: string;
  dueDate: string;
  expectedAmount: number;
  source: 'google_sheet' | 'system_generated';
  exceptionStatus?: 'active' | 'paused' | 'waived';
  exceptionReason?: string;
}

function billingCycleToMonths(billingCycle?: string): number {
  const norm = normalizeTextForMatch(billingCycle);
  if (!norm || norm.includes('thang')) return 1;
  if (norm.includes('quy')) return 3;
  if (norm.includes('nua nam') || norm.includes('6 thang')) return 6;
  if (norm.includes('nam') || norm.includes('12 thang')) return 12;
  return 1;
}

/**
 * Sinh lịch dự báo cho hợp đồng Tư vấn thường xuyên (RETAINER):
 * - KHÔNG cộng trùng với các kỳ đã tồn tại trong Google Sheets (`contract.installments`).
 * - KHÔNG tiếp tục dự báo ngoài `endDate` khi chưa có gia hạn hợp lệ (`renewal`).
 * - Hỗ trợ ngoại lệ từng kỳ (`exceptions`: đổi ngày, đổi số tiền, tạm hoãn, miễn thu).
 */
export function buildRetainerForecastSchedule(params: {
  contract: ContractRecord;
  convention?: RecurringDateConvention;
  exceptions?: readonly RetainerPeriodException[];
  renewal?: RetainerRenewalRecord | null;
}): ComputedRetainerPeriod[] {
  const {
    contract,
    convention = 'end_of_month_clamp',
    exceptions = [],
    renewal = null,
  } = params;

  const exceptionByMonth = new Map<string, RetainerPeriodException>();
  for (const ex of exceptions) {
    if (ex.contractId === contract.id) {
      exceptionByMonth.set(ex.periodMonthKey, ex);
    }
  }

  const sheetPeriods: ComputedRetainerPeriod[] = [];
  const existingMonthKeys = new Set<string>();
  const existingCodes = new Set<string>();

  for (const inst of contract.installments) {
    const codeNorm = normalizeCodeValue(inst.code);
    existingCodes.add(codeNorm);
    const monthKey = isValidCalendarDate(inst.dueDate) ? inst.dueDate.slice(0, 7) : '';
    if (monthKey) existingMonthKeys.add(monthKey);

    const ex = monthKey ? exceptionByMonth.get(monthKey) : undefined;
    sheetPeriods.push({
      code: inst.code,
      periodMonthKey: monthKey,
      label: inst.label,
      dueDate: ex?.overrideDueDate && isValidCalendarDate(ex.overrideDueDate) ? ex.overrideDueDate : inst.dueDate,
      expectedAmount:
        ex?.status === 'paused' || ex?.status === 'waived'
          ? 0
          : typeof ex?.overrideAmount === 'number'
            ? ex.overrideAmount
            : inst.expectedAmount,
      source: 'google_sheet',
      exceptionStatus: ex?.status,
      exceptionReason: ex?.reason,
    });
  }

  // Không tự sinh nếu không có ngày hiệu lực, ngày hết hạn hoặc phí định kỳ
  const effectiveEnd =
    renewal?.renewedEndDate && isValidCalendarDate(renewal.renewedEndDate)
      ? renewal.renewedEndDate
      : contract.endDate || '';
  const periodicAmount =
    typeof renewal?.renewedPeriodicAmount === 'number' && renewal.renewedPeriodicAmount > 0
      ? renewal.renewedPeriodicAmount
      : contract.periodicAmount ?? 0;

  if (!isValidCalendarDate(contract.effectiveDate || '') || !isValidCalendarDate(effectiveEnd) || periodicAmount <= 0) {
    return sheetPeriods.sort((a, b) => (a.dueDate || '9999-99-99').localeCompare(b.dueDate || '9999-99-99'));
  }

  const stepMonths = billingCycleToMonths(contract.billingCycle);
  const firstSheetDate = contract.installments.find((i) => isValidCalendarDate(i.dueDate))?.dueDate;
  const anchorDate = firstSheetDate || contract.effectiveDate!;

  const generated: ComputedRetainerPeriod[] = [];
  let cursor = anchorDate;
  let guard = 0;
  let seq = contract.installments.length + 1;

  while (cursor && cursor <= effectiveEnd && guard < 120) {
    guard += 1;
    const monthKey = cursor.slice(0, 7);
    if (!existingMonthKeys.has(monthKey)) {
      const code = `R${String(seq).padStart(2, '0')}`;
      seq += 1;
      if (!existingCodes.has(code)) {
        const ex = exceptionByMonth.get(monthKey);
        generated.push({
          code,
          periodMonthKey: monthKey,
          label: `Kỳ định kỳ ${monthKey.slice(5)}/${monthKey.slice(0, 4)}`,
          dueDate:
            ex?.overrideDueDate && isValidCalendarDate(ex.overrideDueDate)
              ? ex.overrideDueDate
              : cursor,
          expectedAmount:
            ex?.status === 'paused' || ex?.status === 'waived'
              ? 0
              : typeof ex?.overrideAmount === 'number'
                ? ex.overrideAmount
                : periodicAmount,
          source: 'system_generated',
          exceptionStatus: ex?.status,
          exceptionReason: ex?.reason,
        });
        existingMonthKeys.add(monthKey);
        existingCodes.add(code);
      }
    }
    const nextCursor = addMonthsISO(anchorDate, guard * stepMonths, convention);
    if (!nextCursor || nextCursor <= cursor) break;
    cursor = nextCursor;
  }

  return [...sheetPeriods, ...generated].sort((a, b) =>
    (a.dueDate || '9999-99-99').localeCompare(b.dueDate || '9999-99-99'),
  );
}

export interface RetainerKpiSummary {
  activeCount: number;
  mrr: number;
  expectedThisMonth: number;
  actualCollectedThisMonth: number;
  overdueAmount: number;
  expiringSoonCount: number; // Hết hạn trong <= 60 ngày tới
}

export function computeRetainerKpis(params: {
  summaries: readonly ComputedContractSummary[];
  transactions: readonly TransactionRecord[];
  receiptAllocations?: readonly ReceiptAllocationRecord[];
  referenceDateISO: string;
}): RetainerKpiSummary {
  const { summaries, transactions, receiptAllocations = [], referenceDateISO } = params;
  const monthPrefix = referenceDateISO.slice(0, 7);

  let activeCount = 0;
  let mrr = 0;
  let expectedThisMonth = 0;
  let overdueAmount = 0;
  let expiringSoonCount = 0;

  const retainerIds = new Set<string>();

  for (const s of summaries) {
    const c = s.contract;
    if (!isActiveRecord(c)) continue;
    retainerIds.add(c.id);

    const isEnded = Boolean(c.endDate && isValidCalendarDate(c.endDate) && c.endDate < referenceDateISO);
    const statusLower = (c.contractStatus || '').toLowerCase();
    const isEffectivelyActive = !isEnded && !statusLower.includes('hết') && !statusLower.includes('hủy');

    if (isEffectivelyActive) {
      activeCount += 1;
      const step = billingCycleToMonths(c.billingCycle);
      const periodic = c.periodicAmount ?? (c.installments[0]?.expectedAmount || 0);
      if (periodic > 0) {
        mrr += Math.round(periodic / step);
      }
    }

    if (c.endDate && isValidCalendarDate(c.endDate)) {
      const daysLeft = diffDaysISO(c.endDate, referenceDateISO);
      if (daysLeft !== null && daysLeft >= 0 && daysLeft <= 60) {
        expiringSoonCount += 1;
      }
    }

    for (const inst of s.installmentStates) {
      if (inst.dueDate && inst.dueDate.startsWith(monthPrefix)) {
        expectedThisMonth += inst.expectedAmount;
      }
      if (inst.isOverdue && inst.remaining > 0) {
        overdueAmount += inst.remaining;
      }
    }
  }

  let actualCollectedThisMonth = 0;
  if (receiptAllocations.length > 0) {
    for (const alloc of receiptAllocations) {
      if (!isActiveRecord(alloc)) continue;
      if (alloc.contractId && retainerIds.has(alloc.contractId)) {
        if ((alloc.receiptDate || '').startsWith(monthPrefix)) {
          actualCollectedThisMonth += alloc.allocatedAmount;
        }
      }
    }
  } else {
    for (const tx of transactions) {
      if (!isActiveRecord(tx) || tx.direction !== 'inflow') continue;
      if (tx.contractId && retainerIds.has(tx.contractId) && tx.date.startsWith(monthPrefix)) {
        actualCollectedThisMonth += tx.amount;
      }
    }
  }

  return {
    activeCount,
    mrr,
    expectedThisMonth,
    actualCollectedThisMonth,
    overdueAmount,
    expiringSoonCount,
  };
}

// ============================================================================
// 3. PROJECT-LEVEL AUTHORIZATION & DATA MODELS (SECTIONS 03–15)
// ============================================================================

export type AccountTier = 'ADMIN' | 'MEMBER';
export type FunctionalPermissionCode = 'P01' | 'P02' | 'P03' | 'P04';
export type ProjectRole = 'PROJECT_LEAD' | 'PROJECT_ASSIGNEE';

export type ProjectStatus =
  | 'PLANNING'
  | 'IN_PROGRESS'
  | 'AT_RISK'
  | 'WAITING_ACCEPTANCE'
  | 'COMPLETED'
  | 'ON_HOLD'
  | 'CANCELLED';

export type ProjectTaskStatus =
  | 'ASSIGNED'
  | 'ACCEPTED'
  | 'IN_PROGRESS'
  | 'WAITING_CLIENT'
  | 'WAITING_AUTHORITY'
  | 'WAITING_INTERNAL'
  | 'BLOCKED'
  | 'SUBMITTED_FOR_REVIEW'
  | 'REVISION_REQUIRED'
  | 'COMPLETED'
  | 'ON_HOLD'
  | 'CANCELLED';

export type TaskPriority = 'LOW' | 'NORMAL' | 'HIGH' | 'URGENT';

export type CollectionForecastPolicy =
  | 'DIRECT_UPDATE_WITH_NOTIFICATION'
  | 'ADMIN_APPROVAL_REQUIRED';

export type ClientAcceptanceStatus = 'NOT_STARTED' | 'PENDING_CLIENT' | 'ACCEPTED' | 'REJECTED';
export type PaymentEligibilityStatus = 'NOT_ELIGIBLE' | 'ELIGIBLE' | 'INVOICED';
export type FinancialCollectionStatus = 'UNPAID' | 'PARTIAL' | 'PAID';
export type CollectionCertaintyLevel = 'HIGH' | 'MEDIUM' | 'LOW';

export interface ProjectReminderSettings {
  upcomingDeadlineDays: number; // default 3
  unacceptedTaskDays: number; // default 2
  waitingClientDays: number; // default 5
  staleUpdateDays: number; // default 4
  externalNotificationsEnabled: false; // Không gửi ra bên ngoài khi chưa cấp phép
}

export const DEFAULT_PROJECT_REMINDER_SETTINGS: ProjectReminderSettings = {
  upcomingDeadlineDays: 3,
  unacceptedTaskDays: 2,
  waitingClientDays: 5,
  staleUpdateDays: 4,
  externalNotificationsEnabled: false,
};

export const DEFAULT_COLLECTION_FORECAST_POLICY: CollectionForecastPolicy =
  'ADMIN_APPROVAL_REQUIRED';

export type ContractLeadAcceptanceStatus =
  | 'PENDING_LEAD_ACCEPTANCE'
  | 'ACCEPTED'
  | 'MISASSIGNED_REPORTED'
  | 'NEEDS_ADMIN_CONFIRMATION';

export interface ProjectRecord {
  id: string; // Stable ID, e.g., `proj_${contractId}`
  workspaceId: string;
  contractId: string;
  contractCode: string;
  /** Phân loại hợp đồng chuẩn hóa: áp dụng workflow tiếp nhận cho cả RETAINER và PROJECT */
  contractClass?: 'RETAINER' | 'PROJECT';
  entityId: string;
  department: string;
  customerName: string;
  serviceName: string;
  title: string;
  status: ProjectStatus;
  startDate: string; // YYYY-MM-DD
  targetDeadline: string; // YYYY-MM-DD or ''
  leadUid: string | null;
  leadEmail?: string | null;
  leadName?: string | null;
  /** Trạng thái tiếp nhận Lead từ Google Sheets (Section 4 — V3.0) */
  leadAcceptanceStatus?: ContractLeadAcceptanceStatus;
  invitedLeadUid?: string | null;
  invitedLeadEmail?: string | null;
  invitedLeadName?: string | null;
  /** Giá trị gốc cột Người phụ trách trên Google Sheets dùng để đối khớp chính xác */
  matchedOwnerText?: string;
  leadAcceptedAt?: string;
  leadMisassignedReason?: string;
  leadMisassignedAt?: string;
  leadMisassignedByUid?: string;
  /** Khóa cập nhật từ Admin */
  isLockedByAdmin: boolean;
  /** Chính sách cập nhật ngày dự kiến thu của Lead (mặc định ADMIN_APPROVAL_REQUIRED) */
  forecastUpdatePolicy: CollectionForecastPolicy;
  /** Tách bạch 4 trạng thái nghiệp vụ */
  clientAcceptanceStatus: ClientAcceptanceStatus;
  paymentEligibilityStatus: PaymentEligibilityStatus;
  /** Đường dẫn tài liệu dự án (chỉ đọc, không sửa quyền Google Drive) */
  driveFolderUrl?: string;
  notes?: string;
  createdByUid: string;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectMembership {
  id: string; // Deterministic `${projectId}__${uid}`
  workspaceId: string;
  projectId: string;
  contractId: string;
  uid: string;
  email: string;
  displayName: string;
  role: ProjectRole;
  /** Ghi chú ngắn phần việc phụ trách do Lead ghi khi lập nhóm (Section 5) */
  workScopeNote?: string;
  /** Quyền tài chính tùy chọn cho Lead (mặc định false — Lead chỉ cần nhập ngày dự kiến thu) */
  canViewInstallmentAmounts: boolean;
  canViewContractTotal: boolean;
  active: boolean;
  assignedByUid: string;
  assignedByEmail: string;
  assignedAt: string;
  revokedAt?: string;
  revokedByUid?: string;
  updatedAt: string;
}

export interface ProjectMilestone {
  id: string;
  projectId: string;
  contractId: string;
  code: string;
  title: string;
  description?: string;
  targetDate: string; // YYYY-MM-DD
  status: 'pending' | 'in_progress' | 'completed' | 'delayed';
  linkedInstallmentCode?: string;
  clientAcceptanceStatus: ClientAcceptanceStatus;
  orderIndex: number;
  updatedAt: string;
}

export interface TaskBrief {
  objective: string;
  scope: string;
  deliverables: string;
  referenceLinks: Array<{ label: string; url: string }>;
  leadNotes: string;
}

export interface TaskChecklistItem {
  id: string;
  label: string;
  completed: boolean;
  completedByUid?: string;
  completedAt?: string;
}

export interface ProjectSubtask {
  id: string;
  title: string;
  assigneeUid?: string;
  completed: boolean;
  dueDate?: string;
}

export interface TaskComment {
  id: string;
  authorUid: string;
  authorEmail: string;
  authorName: string;
  authorRoleLabel: string;
  message: string;
  kind: 'comment' | 'clarification' | 'blocker' | 'review' | 'system';
  createdAt: string;
}

export interface TaskDeliverable {
  id: string;
  title: string;
  url?: string;
  summary: string;
  submittedByUid: string;
  submittedByName: string;
  submittedAt: string;
  reviewStatus: 'pending_review' | 'approved' | 'revision_required';
  reviewNote?: string;
  reviewedByUid?: string;
  reviewedAt?: string;
}

export interface DeadlineHistoryEntry {
  id: string;
  previousDeadline: string;
  newDeadline: string;
  reason: string;
  changedByUid: string;
  changedByName: string;
  changedAt: string;
}

export interface ProjectTask {
  id: string; // Immutable DB ID
  displayCode: string; // Stable display code e.g. HD-2026-001-T01
  workspaceId: string;
  projectId: string;
  contractId: string;
  contractCode: string;
  milestoneId?: string;
  installmentCode?: string;
  dependencyTaskIds: string[];
  title: string;
  assigneeUid: string; // Một người chịu trách nhiệm chính
  assigneeName: string;
  assigneeEmail: string;
  collaboratorUids: string[];
  priority: TaskPriority;
  status: ProjectTaskStatus;
  /** Trọng số tùy chọn do Lead cấu hình (mặc định 1) */
  weight: number;
  startDate: string; // YYYY-MM-DD
  originalWorkDeadline: string; // Bất biến sau khi tạo
  currentWorkDeadline: string; // Chỉ Admin/Lead được thay đổi (có lưu lý do)
  assignedAt: string;
  acceptedAt?: string;
  submittedForReviewAt?: string;
  completedAt?: string; // Chỉ ghi khi Lead xác nhận hoàn thành chuyên môn
  completedByLeadUid?: string;
  progressPct: number; // 0..100 cập nhật tác nghiệp bởi chuyên viên
  brief: TaskBrief;
  checklist: TaskChecklistItem[];
  subtasks: ProjectSubtask[];
  deliverables: TaskDeliverable[];
  comments: TaskComment[];
  deadlineHistory: DeadlineHistoryEntry[];
  blockerNote?: string;
  archived: boolean;
  createdByUid: string;
  createdAt: string;
  updatedAt: string;
}

export type DeadlineExtensionDecision =
  | 'PENDING'
  | 'APPROVED'
  | 'REJECTED'
  | 'COUNTER_PROPOSED'
  | 'MORE_INFO_REQUIRED';

export interface DeadlineChangeRequest {
  id: string;
  workspaceId: string;
  projectId: string;
  taskId: string;
  taskDisplayCode: string;
  taskTitle: string;
  requesterUid: string;
  requesterName: string;
  currentDeadline: string;
  proposedDeadline: string;
  reason: string;
  blockerDetails: string;
  supportNeeded?: string;
  status: DeadlineExtensionDecision;
  decidedByUid?: string;
  decidedByName?: string;
  decidedDeadline?: string;
  decisionNote?: string;
  createdAt: string;
  decidedAt?: string;
  updatedAt: string;
}

export type PaymentMilestoneLinkType =
  | 'CONTRACT_SIGNING'
  | 'TASK'
  | 'MULTI_TASK'
  | 'MILESTONE'
  | 'DELIVERY'
  | 'ACCEPTANCE'
  | 'CUSTOM_TERM';

/**
 * Lịch thu từng đợt của hợp đồng Project — tách biệt ĐẦY ĐỦ 11 trường ngày bắt buộc (Section 12).
 * Tuyệt đối KHÔNG dùng 1 trường ngày cho nhiều mục đích.
 */
export interface ContractCollectionSchedule {
  id: string; // Deterministic `${contractId}__${canonicalInstallmentCode}`
  workspaceId: string;
  projectId: string;
  contractId: string;
  contractCode: string;
  entityId: string;
  installmentCode: string;
  installmentLabel: string;
  linkType: PaymentMilestoneLinkType;
  linkedTaskIds: string[];
  linkedMilestoneIds: string[];
  paymentConditionNote?: string;
  // 11 trường ngày tách biệt hoàn toàn (Section 12):
  originalWorkDeadline: string;
  currentWorkDeadline: string;
  estimatedCompletionDate: string;
  actualCompletionDate: string;
  estimatedAcceptanceDate: string;
  actualAcceptanceDate: string;
  /** Hạn thanh toán gốc từ hợp đồng/Google Sheets — Lead KHÔNG ĐƯỢC SỬA */
  originalPaymentDueDate: string;
  /** Ngày dự kiến thu do Lead nhập */
  leadExpectedCollectionDate: string;
  /** Ngày được Admin duyệt khi bật ADMIN_APPROVAL_REQUIRED */
  approvedCollectionDate: string;
  /** Ngày có hiệu lực đưa vào Forecast 13 tuần (chưa duyệt thì giữ ngày hiệu lực cũ) */
  effectiveForecastDate: string;
  /** Ngày thực nhận tiền từ đối chiếu sao kê */
  actualReceiptDate: string;
  // Trạng thái phân tách:
  clientAcceptanceStatus: ClientAcceptanceStatus;
  paymentEligibilityStatus: PaymentEligibilityStatus;
  certaintyLevel: CollectionCertaintyLevel;
  impactNote?: string;
  lastChangeReason?: string;
  pendingApprovalChangeId?: string | null;
  pendingProposedCollectionDate?: string | null;
  updatedByUid: string;
  updatedByEmail: string;
  updatedAt: string;
}

export interface CollectionForecastChange {
  id: string;
  workspaceId: string;
  projectId: string;
  contractId: string;
  contractCode: string;
  entityId: string;
  installmentCode: string;
  previousEffectiveDate: string;
  proposedNewDate: string;
  deltaDays: number | null;
  remainingReceivableAmount: number;
  oldForecastWeek: number | null; // 1..13, or null if outside/unscheduled
  newForecastWeek: number | null; // 1..13, or null if outside/unscheduled
  impactSummary: string;
  reason: string;
  policyApplied: CollectionForecastPolicy;
  approvalStatus: 'AUTO_APPLIED' | 'PENDING_ADMIN_APPROVAL' | 'APPROVED' | 'REJECTED';
  actorUid: string;
  actorEmail: string;
  actorName: string;
  reviewedByUid?: string;
  reviewedByEmail?: string;
  reviewedAt?: string;
  reviewNote?: string;
  createdAt: string;
}

export interface ProjectProgressHistory {
  id: string;
  workspaceId: string;
  projectId: string;
  contractId: string;
  eventType:
    | 'project_created'
    | 'lead_invited'
    | 'lead_accepted'
    | 'lead_misassigned_reported'
    | 'lead_assigned'
    | 'lead_revoked'
    | 'member_added'
    | 'task_created'
    | 'tasks_batch_created'
    | 'task_status_changed'
    | 'task_deadline_changed'
    | 'extension_requested'
    | 'extension_decided'
    | 'deliverable_submitted'
    | 'deliverable_reviewed'
    | 'collection_date_updated'
    | 'collection_date_approved'
    | 'sync_conflict_detected'
    | 'admin_lock_changed';
  actorUid: string;
  actorName: string;
  summary: string;
  targetId?: string;
  createdAt: string;
}

export interface MemberInviteRequestByLead {
  id: string;
  workspaceId: string;
  projectId: string;
  contractCode: string;
  requestedEmail: string;
  requestedFullName: string;
  requestedRoleInProject: 'PROJECT_ASSIGNEE';
  reason: string;
  requestedByUid: string;
  requestedByEmail: string;
  requestedByName: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  reviewedByUid?: string;
  reviewedAt?: string;
  reviewNote?: string;
  createdAt: string;
}

// ============================================================================
// 4. AUTHORIZATION GUARDS & STRICT FIELD PROJECTIONS (SECTIONS 04, 05, 16)
// ============================================================================

export function isSoleSystemAdmin(
  member?: Pick<WorkspaceMemberRecord, 'email' | 'roles' | 'status'> | null,
): boolean {
  if (!member || member.status !== 'ACTIVE') return false;
  return isDesignatedRootAdminEmail(member.email) && member.roles.includes('ROOT_ADMIN');
}

export function getAccountTier(
  member?: Pick<WorkspaceMemberRecord, 'email' | 'roles' | 'status'> | null,
): AccountTier {
  return isSoleSystemAdmin(member) ? 'ADMIN' : 'MEMBER';
}

/**
 * Suy ra tập quyền chức năng P01–P04 từ hồ sơ thành viên V2.2 hiện có:
 * - ADMIN (baophamgia.work@gmail.com): P01, P02, P03, P04.
 * - P01: Xem Dashboard tài chính (executive_dashboard / cfo_dashboard).
 * - P02: Nhập chi tiêu quỹ chung (common_fund create/edit).
 * - P03: Nhập dòng tiền đầu tư tài chính (investment_portfolio create/edit).
 * - P04: Tham gia quản lý/thực hiện hợp đồng Project (explicitly enabled or assigned to any active ProjectMembership).
 */
export function resolveFunctionalPermissions(
  member: WorkspaceMemberRecord | null | undefined,
  memberships: readonly ProjectMembership[] = [],
): FunctionalPermissionCode[] {
  if (!member || member.status !== 'ACTIVE') return [];
  if (isSoleSystemAdmin(member)) return ['P01', 'P02', 'P03', 'P04'];

  const perms = new Set<FunctionalPermissionCode>();
  const hasExplicitP04 = member.explicitAllows.some(
    (e) => e.module === 'contracts' && (e.action === 'view' || e.action === 'edit'),
  );
  const hasProjectMembership = memberships.some((m) => m.uid === member.uid && m.active);

  const isP04OnlyLegal =
    member.roles.length === 1 &&
    member.roles[0] === 'VIEWER' &&
    member.allowedModules &&
    member.allowedModules.length > 0 &&
    !member.allowedModules.includes('executive_dashboard') &&
    !member.allowedModules.includes('cfo_dashboard');

  if (
    !isP04OnlyLegal &&
    (member.roles.includes('EXECUTIVE') ||
      member.roles.includes('FINANCE_MANAGER') ||
      member.roles.includes('ACCOUNTANT') ||
      (member.roles.includes('VIEWER') &&
        (!member.allowedModules || member.allowedModules.includes('executive_dashboard'))))
  ) {
    perms.add('P01');
  }
  if (
    member.roles.includes('FUND_MANAGER') ||
    member.roles.includes('FINANCE_MANAGER') ||
    member.explicitAllows.some((e) => e.module === 'common_fund' && e.action === 'create')
  ) {
    perms.add('P02');
  }
  if (
    member.roles.includes('FINANCE_MANAGER') ||
    member.explicitAllows.some((e) => e.module === 'investment_portfolio' && e.action === 'create')
  ) {
    perms.add('P03');
  }
  if (hasExplicitP04 || hasProjectMembership || member.roles.includes('FINANCE_MANAGER')) {
    perms.add('P04');
  }

  return Array.from(perms);
}

export function isP04OnlyMember(
  member: WorkspaceMemberRecord | null | undefined,
  memberships: readonly ProjectMembership[] = [],
): boolean {
  if (!member || member.status !== 'ACTIVE' || isSoleSystemAdmin(member)) return false;
  const perms = resolveFunctionalPermissions(member, memberships);
  return perms.includes('P04') && !perms.includes('P01');
}

export function getMemberProjectRole(
  uid: string,
  projectId: string,
  memberships: readonly ProjectMembership[],
): ProjectRole | null {
  const match = memberships.find((m) => m.projectId === projectId && m.uid === uid && m.active);
  return match?.role ?? null;
}

export function getMemberProjectMembership(
  uid: string,
  projectId: string,
  memberships: readonly ProjectMembership[],
): ProjectMembership | null {
  return memberships.find((m) => m.projectId === projectId && m.uid === uid && m.active) ?? null;
}

export function canAccessProject(
  actor: WorkspaceMemberRecord | null | undefined,
  projectId: string,
  memberships: readonly ProjectMembership[],
): boolean {
  if (!actor || actor.status !== 'ACTIVE') return false;
  if (isSoleSystemAdmin(actor)) return true;
  return getMemberProjectRole(actor.uid, projectId, memberships) !== null;
}

export function canAssignProjectLead(actor: WorkspaceMemberRecord | null | undefined): boolean {
  return isSoleSystemAdmin(actor);
}

export function canManageProjectTasks(
  actor: WorkspaceMemberRecord | null | undefined,
  project: ProjectRecord,
  memberships: readonly ProjectMembership[],
): boolean {
  if (!actor || actor.status !== 'ACTIVE') return false;
  if (isSoleSystemAdmin(actor)) return true;
  if (project.isLockedByAdmin) return false;
  return getMemberProjectRole(actor.uid, project.id, memberships) === 'PROJECT_LEAD';
}

export function canUpdateExpectedCollectionDate(
  actor: WorkspaceMemberRecord | null | undefined,
  project: ProjectRecord,
  memberships: readonly ProjectMembership[],
): boolean {
  if (!actor || actor.status !== 'ACTIVE') return false;
  if (isSoleSystemAdmin(actor)) return true;
  if (project.isLockedByAdmin) return false;
  return getMemberProjectRole(actor.uid, project.id, memberships) === 'PROJECT_LEAD';
}

export function canViewProjectFinancialAmounts(
  actor: WorkspaceMemberRecord | null | undefined,
  projectId: string,
  memberships: readonly ProjectMembership[],
  scope: 'contract_total' | 'installment_amounts',
): boolean {
  if (!actor || actor.status !== 'ACTIVE') return false;
  if (isSoleSystemAdmin(actor)) return true;
  const mem = getMemberProjectMembership(actor.uid, projectId, memberships);
  if (!mem || mem.role !== 'PROJECT_LEAD') return false;
  return scope === 'contract_total' ? mem.canViewContractTotal : mem.canViewInstallmentAmounts;
}

export type ProjectWorkspaceTabId =
  | 'overview'
  | 'tasks'
  | 'progress'
  | 'collection_plan'
  | 'documents'
  | 'activity';

/**
 * Trả về các tab được phép hiển thị trong Project Workspace theo đúng vai trò thực tế:
 * - ADMIN & PROJECT_LEAD: đủ 6 tab (Tổng quan, Công việc, Tiến độ, Kế hoạch thu tiền, Tài liệu, Hoạt động).
 * - PROJECT_ASSIGNEE: ẨN tab "Kế hoạch thu tiền" (chỉ thấy Tổng quan tối thiểu, Công việc, Tiến độ, Tài liệu, Hoạt động).
 */
export function getVisibleProjectWorkspaceTabs(
  actor: WorkspaceMemberRecord | null | undefined,
  projectId: string,
  memberships: readonly ProjectMembership[],
): ProjectWorkspaceTabId[] {
  if (!actor || actor.status !== 'ACTIVE') return [];
  if (isSoleSystemAdmin(actor)) {
    return ['overview', 'tasks', 'progress', 'collection_plan', 'documents', 'activity'];
  }
  const role = getMemberProjectRole(actor.uid, projectId, memberships);
  if (role === 'PROJECT_LEAD') {
    return ['overview', 'tasks', 'progress', 'collection_plan', 'documents', 'activity'];
  }
  if (role === 'PROJECT_ASSIGNEE') {
    return ['overview', 'tasks', 'progress', 'documents', 'activity'];
  }
  return [];
}

/**
 * Projection an toàn (Section 16): KHÔNG trả ContractRecord chứa dữ liệu tài chính nhạy cảm
 * cho chuyên viên pháp lý (PROJECT_ASSIGNEE) hoặc Lead chưa được cấp quyền xem giá trị.
 */
export interface SafeProjectedContract {
  id: string;
  code: string;
  entityId: string;
  department: string;
  counterparty: string;
  title: string;
  serviceGroup?: string;
  serviceDetail?: string;
  effectiveDate?: string;
  endDate?: string;
  paymentTermsRule?: string;
  folderUrl?: string;
  contractClass: NormalizedContractClass;
  financialFieldsRedacted: boolean;
  totalValue: number | null;
  installments: Array<{
    code: string;
    label: string;
    dueDate: string;
    expectedAmount: number | null;
  }>;
}

export function projectSafeContractForMember(params: {
  actor: WorkspaceMemberRecord | null | undefined;
  contract: ContractRecord;
  projectId?: string;
  memberships: readonly ProjectMembership[];
  typeOverrides?: readonly ContractTypeOverrideRecord[];
}): SafeProjectedContract | null {
  const { actor, contract, projectId, memberships, typeOverrides } = params;
  if (!actor || actor.status !== 'ACTIVE') return null;

  const contractClass = classifyContractRecord(contract, undefined, typeOverrides);

  // Admin hoặc nhân sự tài chính có P01 (không phải P04-only) trong phạm vi pháp nhân
  const isAdmin = isSoleSystemAdmin(actor);
  const perms = resolveFunctionalPermissions(actor, memberships);
  const entityAllowed = actor.allEntitiesAllowed || actor.entityScopes.includes(contract.entityId);

  if (isAdmin || (perms.includes('P01') && entityAllowed && actor.roles.some((r) => ['EXECUTIVE', 'FINANCE_MANAGER', 'ACCOUNTANT'].includes(r)))) {
    return {
      id: contract.id,
      code: contract.code,
      entityId: contract.entityId,
      department: contract.department,
      counterparty: contract.counterparty,
      title: contract.title,
      serviceGroup: contract.serviceGroup,
      serviceDetail: contract.serviceDetail,
      effectiveDate: contract.effectiveDate,
      endDate: contract.endDate,
      paymentTermsRule: contract.paymentTermsRule,
      folderUrl: contract.folderUrl,
      contractClass,
      financialFieldsRedacted: false,
      totalValue: contract.totalValue,
      installments: contract.installments.map((inst) => ({
        code: inst.code,
        label: inst.label,
        dueDate: inst.dueDate,
        expectedAmount: inst.expectedAmount,
      })),
    };
  }

  // P04 member: chỉ thấy hợp đồng Project mình có membership đang hoạt động
  const targetProjectId = projectId || `proj_${contract.id}`;
  const membership = getMemberProjectMembership(actor.uid, targetProjectId, memberships);
  if (!membership) return null;

  const canSeeTotal = membership.role === 'PROJECT_LEAD' && membership.canViewContractTotal;
  const canSeeInstallments =
    membership.role === 'PROJECT_LEAD' && membership.canViewInstallmentAmounts;

  return {
    id: contract.id,
    code: contract.code,
    entityId: contract.entityId,
    department: contract.department,
    counterparty: contract.counterparty,
    title: contract.title,
    serviceGroup: contract.serviceGroup,
    serviceDetail: contract.serviceDetail,
    effectiveDate: contract.effectiveDate,
    endDate: contract.endDate,
    paymentTermsRule: contract.paymentTermsRule,
    folderUrl: contract.folderUrl,
    contractClass,
    financialFieldsRedacted: !canSeeTotal || !canSeeInstallments,
    totalValue: canSeeTotal ? contract.totalValue : null,
    installments:
      membership.role === 'PROJECT_LEAD'
        ? contract.installments.map((inst) => ({
            code: inst.code,
            label: inst.label,
            dueDate: inst.dueDate,
            expectedAmount: canSeeInstallments ? inst.expectedAmount : null,
          }))
        : [],
  };
}

/**
 * Lọc danh sách hợp đồng theo quyền truy cập thực tế để đếm đúng số lượng từng tab (Section 01 & Test 02).
 */
export function filterContractsByMemberAccess(params: {
  actor: WorkspaceMemberRecord | null | undefined;
  contracts: readonly ContractRecord[];
  memberships: readonly ProjectMembership[];
  projects: readonly ProjectRecord[];
}): ContractRecord[] {
  const { actor, contracts, memberships, projects } = params;
  if (!actor || actor.status !== 'ACTIVE') return [];
  const activeContracts = contracts.filter(isActiveRecord);

  if (isSoleSystemAdmin(actor)) return activeContracts;

  const perms = resolveFunctionalPermissions(actor, memberships);
  const hasFinancialContractRead =
    perms.includes('P01') &&
    actor.roles.some((r) => ['EXECUTIVE', 'FINANCE_MANAGER', 'ACCOUNTANT'].includes(r));

  if (hasFinancialContractRead) {
    if (actor.allEntitiesAllowed) return activeContracts;
    const allowedEntities = new Set(actor.entityScopes);
    return activeContracts.filter((c) => allowedEntities.has(c.entityId));
  }

  // P04-only member: chỉ thấy các hợp đồng Project mình là Lead hoặc Assignee active
  const myProjectIds = new Set(
    memberships.filter((m) => m.uid === actor.uid && m.active).map((m) => m.projectId),
  );
  const myContractIds = new Set(
    projects.filter((p) => myProjectIds.has(p.id)).map((p) => p.contractId),
  );
  // Also allow matching by membership.contractId directly
  for (const m of memberships) {
    if (m.uid === actor.uid && m.active) myContractIds.add(m.contractId);
  }
  return activeContracts.filter((c) => myContractIds.has(c.id));
}

// ============================================================================
// 5. TASK CODE GENERATION, WORKFLOW TRANSITIONS & PROGRESS ENGINE (SECTIONS 06–10)
// ============================================================================

export const TASK_STATUS_META: Record<
  ProjectTaskStatus,
  { labelVi: string; tone: 'neutral' | 'info' | 'success' | 'warning' | 'danger' | 'brand' }
> = {
  ASSIGNED: { labelVi: 'Mới giao', tone: 'info' },
  ACCEPTED: { labelVi: 'Đã nhận việc', tone: 'brand' },
  IN_PROGRESS: { labelVi: 'Đang thực hiện', tone: 'brand' },
  WAITING_CLIENT: { labelVi: 'Chờ khách hàng', tone: 'warning' },
  WAITING_AUTHORITY: { labelVi: 'Chờ cơ quan nhà nước', tone: 'warning' },
  WAITING_INTERNAL: { labelVi: 'Chờ nội bộ', tone: 'warning' },
  BLOCKED: { labelVi: 'Đang vướng mắc', tone: 'danger' },
  SUBMITTED_FOR_REVIEW: { labelVi: 'Chờ Lead duyệt', tone: 'info' },
  REVISION_REQUIRED: { labelVi: 'Cần chỉnh sửa', tone: 'warning' },
  COMPLETED: { labelVi: 'Hoàn thành (Lead duyệt)', tone: 'success' },
  ON_HOLD: { labelVi: 'Tạm dừng', tone: 'neutral' },
  CANCELLED: { labelVi: 'Đã hủy', tone: 'neutral' },
};

export const TASK_PRIORITY_META: Record<
  TaskPriority,
  { labelVi: string; tone: 'neutral' | 'info' | 'warning' | 'danger' }
> = {
  LOW: { labelVi: 'Thấp', tone: 'neutral' },
  NORMAL: { labelVi: 'Bình thường', tone: 'info' },
  HIGH: { labelVi: 'Cao', tone: 'warning' },
  URGENT: { labelVi: 'Khẩn cấp', tone: 'danger' },
};

/**
 * Tự động sinh mã công việc ổn định theo mã hợp đồng: HD-2026-001-T01, T02, T03...
 * Mã hiển thị KHÔNG thay thế DB primary key (`id`).
 */
export function generateTaskDisplayCode(
  contractCode: string,
  existingTasksForContract: readonly Pick<ProjectTask, 'displayCode'>[],
): string {
  const prefix = `${normalizeCodeValue(contractCode)}-T`;
  let maxNum = 0;
  for (const t of existingTasksForContract) {
    const match = /-T(\d+)$/i.exec(t.displayCode || '');
    if (match) {
      const n = Number(match[1]);
      if (Number.isFinite(n) && n > maxNum) maxNum = n;
    }
  }
  return `${prefix}${String(maxNum + 1).padStart(2, '0')}`;
}

export function sanitizeTaskBrief(brief: TaskBrief): TaskBrief {
  return {
    objective: (brief.objective || '').trim().slice(0, 1500),
    scope: (brief.scope || '').trim().slice(0, 3000),
    deliverables: (brief.deliverables || '').trim().slice(0, 1500),
    referenceLinks: (brief.referenceLinks || [])
      .map((item) => {
        const cleanUrl = safeExternalUrl(item.url);
        if (!cleanUrl) return null;
        return {
          label: (item.label || cleanUrl).trim().slice(0, 160),
          url: cleanUrl,
        };
      })
      .filter((x): x is { label: string; url: string } => x !== null)
      .slice(0, 20),
    leadNotes: (brief.leadNotes || '').trim().slice(0, 1500),
  };
}

/**
 * Kiểm tra chuyển trạng thái công việc theo quyền thực tế (Section 09):
 * - Chuyên viên (ASSIGNEE) KHÔNG được tự chuyển sang `COMPLETED` (phải gửi `SUBMITTED_FOR_REVIEW` để Lead duyệt).
 * - Chỉ ADMIN hoặc PROJECT_LEAD của đúng dự án mới được duyệt `COMPLETED`, yêu cầu `REVISION_REQUIRED`, `ON_HOLD` hoặc `CANCELLED`.
 */
export function validateTaskStatusTransition(params: {
  actor: WorkspaceMemberRecord | null | undefined;
  project: ProjectRecord;
  task: ProjectTask;
  nextStatus: ProjectTaskStatus;
  memberships: readonly ProjectMembership[];
}): { ok: true } | { ok: false; code: string; message: string } {
  const { actor, project, task, nextStatus, memberships } = params;
  if (!actor || actor.status !== 'ACTIVE') {
    return { ok: false, code: 'UNAUTHENTICATED', message: 'Tài khoản không hợp lệ.' };
  }
  const isAdmin = isSoleSystemAdmin(actor);
  if (project.isLockedByAdmin && !isAdmin) {
    return { ok: false, code: 'PROJECT_LOCKED', message: 'Project đang bị Admin khóa cập nhật.' };
  }

  const role = isAdmin ? 'ADMIN' : getMemberProjectRole(actor.uid, project.id, memberships);
  if (!role) {
    return { ok: false, code: 'FORBIDDEN_PROJECT', message: 'Bạn không thuộc phạm vi Project này.' };
  }

  if (role === 'PROJECT_ASSIGNEE') {
    const isTaskOwner =
      task.assigneeUid === actor.uid || task.collaboratorUids.includes(actor.uid);
    if (!isTaskOwner) {
      return {
        ok: false,
        code: 'NOT_TASK_ASSIGNEE',
        message: 'Bạn chỉ được cập nhật các công việc được giao cho mình.',
      };
    }
    const assigneeAllowedStatuses: ProjectTaskStatus[] = [
      'ACCEPTED',
      'IN_PROGRESS',
      'WAITING_CLIENT',
      'WAITING_AUTHORITY',
      'WAITING_INTERNAL',
      'BLOCKED',
      'SUBMITTED_FOR_REVIEW',
    ];
    if (!assigneeAllowedStatuses.includes(nextStatus)) {
      return {
        ok: false,
        code: 'ASSIGNEE_CANNOT_SELF_APPROVE',
        message:
          nextStatus === 'COMPLETED'
            ? 'Chuyên viên không được tự xác nhận hoàn thành. Vui lòng Gửi kết quả để Lead kiểm tra duyệt.'
            : 'Chỉ Lead hoặc Admin mới được thực hiện chuyển trạng thái này.',
      };
    }
  }

  return { ok: true };
}

export interface ProjectProgressMetrics {
  validTaskCount: number;
  completedTaskCount: number;
  cancelledTaskCount: number;
  submittedForReviewCount: number;
  overdueTaskCount: number;
  blockedTaskCount: number;
  unacceptedTaskCount: number;
  /** Tiến độ công việc (%) tính trên task đã được Lead xác nhận COMPLETED / tổng task hợp lệ (có hỗ trợ trọng số). 0 task hợp lệ = 0%. */
  workProgressPct: number;
  totalWeight: number;
  completedWeight: number;
}

/**
 * Tính tiến độ công việc Project (Section 10):
 * - Chỉ tính task đã được Lead xác nhận `COMPLETED`.
 * - KHÔNG tính task `CANCELLED` vào mẫu số.
 * - KHÔNG mặc định Project chưa có task là hoàn thành (0 task => 0%).
 * - KHÔNG suy ra tỷ lệ doanh thu hay đã thu tiền từ workProgressPct.
 */
export function computeProjectProgress(
  tasks: readonly ProjectTask[],
  referenceDateISO: string,
): ProjectProgressMetrics {
  let validTaskCount = 0;
  let completedTaskCount = 0;
  let cancelledTaskCount = 0;
  let submittedForReviewCount = 0;
  let overdueTaskCount = 0;
  let blockedTaskCount = 0;
  let unacceptedTaskCount = 0;
  let totalWeight = 0;
  let completedWeight = 0;

  for (const t of tasks) {
    if (t.archived) continue;
    if (t.status === 'CANCELLED') {
      cancelledTaskCount += 1;
      continue;
    }
    const w = typeof t.weight === 'number' && t.weight > 0 ? t.weight : 1;
    validTaskCount += 1;
    totalWeight += w;

    if (t.status === 'COMPLETED') {
      completedTaskCount += 1;
      completedWeight += w;
    } else {
      if (t.status === 'SUBMITTED_FOR_REVIEW') submittedForReviewCount += 1;
      if (t.status === 'BLOCKED') blockedTaskCount += 1;
      if (t.status === 'ASSIGNED') unacceptedTaskCount += 1;
      if (
        t.currentWorkDeadline &&
        isValidCalendarDate(t.currentWorkDeadline) &&
        t.currentWorkDeadline < referenceDateISO &&
        t.status !== 'ON_HOLD'
      ) {
        overdueTaskCount += 1;
      }
    }
  }

  const workProgressPct =
    validTaskCount === 0 || totalWeight === 0
      ? 0
      : Math.round((completedWeight / totalWeight) * 100);

  return {
    validTaskCount,
    completedTaskCount,
    cancelledTaskCount,
    submittedForReviewCount,
    overdueTaskCount,
    blockedTaskCount,
    unacceptedTaskCount,
    workProgressPct,
    totalWeight,
    completedWeight,
  };
}

export type FinancialMessageAudience =
  | 'financial_authorized'
  | 'lead_no_amounts'
  | 'assignee'
  | 'unauthorized';

export type ProjectAlertVisibilityScope =
  | 'all_project_members'
  | 'lead_and_admin'
  | 'financial_authorized_only';

export type ProjectAlertCode =
  | 'PROJECT_MISSING_LEAD'
  | 'TASK_MISSING_ASSIGNEE'
  | 'TASK_OVERDUE'
  | 'TASK_DEADLINE_UPCOMING'
  | 'TASK_UNACCEPTED'
  | 'TASK_WAITING_CLIENT_LONG'
  | 'TASK_STALE_UPDATE'
  | 'PAYMENT_PENDING_RECONCILIATION'
  | 'COLLECTION_MISSING_DATE'
  | 'COLLECTION_IMPACTED_BY_TASK';

export interface ProjectOperationalAlert {
  id: string;
  alertCode?: ProjectAlertCode;
  visibilityScope?: ProjectAlertVisibilityScope;
  projectId: string;
  contractCode: string;
  severity: 'danger' | 'warning' | 'info';
  kind:
    | 'deadline_upcoming'
    | 'task_overdue'
    | 'task_unaccepted'
    | 'waiting_client_long'
    | 'missing_assignee'
    | 'stale_update'
    | 'milestone_at_risk'
    | 'collection_impacted'
    | 'missing_collection_date';
  title: string;
  detail: string;
  targetTaskId?: string;
  targetInstallmentCode?: string;
  structuredParams?: Record<string, string | number | boolean>;
}

const FINANCIAL_VIEW_MODULES_FOR_MESSAGES = [
  'executive_dashboard',
  'cfo_dashboard',
  'accounts_receivable',
  'accounts_payable',
  'bank_transactions',
  'cash_flow',
  'financial_statements',
  'forecast',
  'management_reports',
] as const;

/**
 * Xác định phạm vi quyền hiển thị thông tin tài chính cho một người dùng cụ thể trong dự án.
 * - Root Admin hoặc người được cấp quyền xem số tiền đợt / quyền tài chính hợp lệ => 'financial_authorized'
 * - Project Lead KHÔNG được cấp quyền xem tiền => 'lead_no_amounts'
 * - Project Assignee => 'assignee' (tuyệt đối không hiển thị thông tin thanh toán / đối soát)
 * - Tài khoản bị khóa / thu hồi / không thuộc dự án => 'unauthorized'
 */
export function resolveFinancialMessageAudience(
  actor: WorkspaceMemberRecord | null | undefined,
  projectId: string,
  memberships: readonly ProjectMembership[],
  nowISO: string = new Date().toISOString(),
): FinancialMessageAudience {
  if (!actor || actor.status !== 'ACTIVE') return 'unauthorized';
  if (isSoleSystemAdmin(actor)) return 'financial_authorized';
  const eff = evaluateEffectivePermissions(actor, nowISO);
  if (!eff.isActive) return 'unauthorized';
  if (eff.isOwner || eff.roles.includes('ADMINISTRATOR')) return 'financial_authorized';

  // Nếu thành viên có quyền đọc module tài chính (không phải P04-only) -> được phép xem số tiền
  if (
    !isP04OnlyMember(actor) &&
    FINANCIAL_VIEW_MODULES_FOR_MESSAGES.some((mod) =>
      hasModuleActionPermission(eff, mod, 'view'),
    )
  ) {
    return 'financial_authorized';
  }

  const projectRole = getMemberProjectRole(actor.uid, projectId, memberships);
  if (projectRole === 'PROJECT_LEAD') {
    const canSeeAmounts = canViewProjectFinancialAmounts(
      actor,
      projectId,
      memberships,
      'installment_amounts',
    );
    return canSeeAmounts ? 'financial_authorized' : 'lead_no_amounts';
  }
  if (projectRole === 'PROJECT_ASSIGNEE') {
    return 'assignee';
  }
  return 'unauthorized';
}

/**
 * Cơ chế tạo nội dung cảnh báo đối soát theo đúng quyền người nhận (KHÔNG tạo sẵn chuỗi chứa số tiền rồi che CSS).
 */
export function formatReconciliationNoticeForAudience(
  context: InstallmentReconciliationContext | undefined,
  audience: FinancialMessageAudience,
): string | null {
  if (!context) return null;
  if (audience === 'financial_authorized') {
    const codes = context.invalidInstallmentCodes.join(', ') || 'không tồn tại';
    return `Hợp đồng có ${context.unallocatedAmount.toLocaleString('vi-VN')} VNĐ sai mã đợt ${codes}, chờ đối soát phân bổ.`;
  }
  if (audience === 'lead_no_amounts') {
    return 'Khoản thanh toán đang chờ bộ phận tài chính đối soát.';
  }
  return null;
}

export const PROJECT_HISTORY_EVENT_LABELS: Record<ProjectProgressHistory['eventType'], string> = {
  project_created: 'Khởi tạo hồ sơ hợp đồng',
  lead_invited: 'Mời nhận phụ trách (Lead)',
  lead_accepted: 'Lead xác nhận nhận phụ trách',
  lead_misassigned_reported: 'Báo giao nhầm Lead',
  lead_assigned: 'Chỉ định Lead',
  lead_revoked: 'Thu hồi quyền Lead',
  member_added: 'Thêm chuyên viên vào nhóm',
  task_created: 'Giao công việc',
  tasks_batch_created: 'Giao nhiều việc cùng lúc',
  task_status_changed: 'Cập nhật trạng thái việc',
  task_deadline_changed: 'Điều chỉnh hạn công việc',
  deliverable_submitted: 'Gửi kết quả bàn giao',
  deliverable_reviewed: 'Duyệt kết quả bàn giao',
  extension_requested: 'Đề xuất gia hạn',
  extension_decided: 'Duyệt gia hạn',
  collection_date_updated: 'Đề xuất / cập nhật ngày dự kiến thu',
  collection_date_approved: 'Admin duyệt ngày dự kiến thu',
  sync_conflict_detected: 'Cảnh báo xung đột đồng bộ',
  admin_lock_changed: 'Thay đổi khóa quản trị',
};

const CURRENCY_TEXT_PATTERN =
  /\b\d[\d.,\s]*(?:vnđ|vnd|trđ|triệu|tỷ|đ|₫)(?=$|[\s).,;:!?/\-—–\]])/gi;

/**
 * Lọc & làm sạch lịch sử hoạt động dự án theo quyền người xem (không rò rỉ tiền hay thông tin thu tiền cho Assignee / Lead không được xem tiền).
 */
export function projectSafeProgressHistoryForMember(
  history: readonly ProjectProgressHistory[],
  actor: WorkspaceMemberRecord | null | undefined,
  projectId: string,
  memberships: readonly ProjectMembership[],
): ProjectProgressHistory[] {
  const audience = resolveFinancialMessageAudience(actor, projectId, memberships);
  if (audience === 'unauthorized') return [];
  if (audience === 'financial_authorized') return [...history];

  return history
    .filter((item) => {
      if (
        audience === 'assignee' &&
        (item.eventType === 'collection_date_updated' ||
          item.eventType === 'collection_date_approved')
      ) {
        return false;
      }
      return true;
    })
    .map((item) => ({
      ...item,
      summary: item.summary.replace(CURRENCY_TEXT_PATTERN, '[ẩn theo quyền]'),
    }));
}

/**
 * Lọc & làm sạch danh sách thông báo theo quyền hiện tại (áp dụng ngay lập tức khi thu hồi quyền trong phiên đang mở).
 */
export function projectSafeNotificationsForMember(
  notifications: readonly IamNotificationRecord[],
  actor: WorkspaceMemberRecord | null | undefined,
  memberships: readonly ProjectMembership[],
  nowISO: string = new Date().toISOString(),
): IamNotificationRecord[] {
  if (!actor || actor.status !== 'ACTIVE') return [];
  if (isSoleSystemAdmin(actor)) return [...notifications];
  const eff = evaluateEffectivePermissions(actor, nowISO);
  if (!eff.isActive) return [];
  if (eff.isOwner || eff.roles.includes('ADMINISTRATOR')) return [...notifications];

  const hasFinancialModule =
    !isP04OnlyMember(actor) &&
    FINANCIAL_VIEW_MODULES_FOR_MESSAGES.some((mod) => hasModuleActionPermission(eff, mod, 'view'));

  const isLeadOfAnyProject = memberships.some(
    (m) => m.uid === actor.uid && m.active && m.role === 'PROJECT_LEAD',
  );
  const canSeeAnyProjectMoney = memberships.some(
    (m) =>
      m.uid === actor.uid &&
      m.active &&
      Boolean(m.canViewInstallmentAmounts || m.canViewContractTotal),
  );
  const RECONCILIATION_TEXT_PATTERN = /(sai mã đợt|chờ\s*(?:admin\s*)?đối soát|DOT-99|phân bổ nội bộ)/i;
  const COLLECTION_TEXT_PATTERN = /(dự báo thu|kế hoạch thu tiền|cập nhật ngày thu|đợt\s+DOT-\d+|đối soát)/i;

  return notifications
    .filter((n) => {
      if (n.recipientUid !== actor.uid) return false;
      if (n.requiredModule && !hasFinancialModule) {
        const financialTabs = new Set([
          'executive_dashboard',
          'cfo_dashboard',
          'accounts_receivable',
          'accounts_payable',
          'bank_transactions',
          'common_fund',
          'cash_flow',
          'financial_statements',
          'forecast',
          'management_reports',
          'investment_portfolio',
          'liquidity_a1',
          'idle_cash_a2',
        ]);
        if (financialTabs.has(n.requiredModule)) return false;
      }
      if (!hasFinancialModule && !isLeadOfAnyProject) {
        const combined = `${n.title ?? ''} ${n.summary ?? ''}`;
        if (
          n.targetTab === 'forecast' ||
          n.targetTab === 'archive' ||
          n.targetTab === 'reports' ||
          n.targetTab === 'project_control' ||
          COLLECTION_TEXT_PATTERN.test(combined) ||
          RECONCILIATION_TEXT_PATTERN.test(combined)
        ) {
          return false;
        }
      }
      return true;
    })
    .map((n) => {
      if (hasFinancialModule || canSeeAnyProjectMoney) return n;
      const rawTitle = n.title ?? '';
      const rawSummary = n.summary ?? '';
      const isReconNotice =
        RECONCILIATION_TEXT_PATTERN.test(rawTitle) || RECONCILIATION_TEXT_PATTERN.test(rawSummary);
      return {
        ...n,
        title: rawTitle
          .replace(CURRENCY_TEXT_PATTERN, '[ẩn theo quyền]')
          .replace(/\bDOT-99\b/gi, '[mã đợt chờ đối soát]'),
        summary: isReconNotice
          ? 'Khoản thanh toán đang chờ bộ phận tài chính đối soát.'
          : rawSummary
              .replace(CURRENCY_TEXT_PATTERN, '[ẩn theo quyền]')
              .replace(/\bDOT-99\b/gi, '[mã đợt chờ đối soát]'),
      };
    });
}

export function computeProjectOperationalAlerts(params: {
  project: ProjectRecord;
  tasks: readonly ProjectTask[];
  schedules: readonly ContractCollectionSchedule[];
  contractSummary?: ComputedContractSummary;
  referenceDateISO: string;
  settings?: ProjectReminderSettings;
  viewer?: WorkspaceMemberRecord | null;
  memberships?: readonly ProjectMembership[];
  audience?: FinancialMessageAudience;
}): ProjectOperationalAlert[] {
  const {
    project,
    tasks,
    schedules,
    contractSummary,
    referenceDateISO,
    settings = DEFAULT_PROJECT_REMINDER_SETTINGS,
    viewer,
    memberships = [],
    audience: explicitAudience,
  } = params;
  // Mặc định fail-safe ('lead_no_amounts') nếu không truyền viewer/audience — không bao giờ tự động nhúng số tiền!
  const resolvedAudience: FinancialMessageAudience =
    explicitAudience ??
    (viewer !== undefined
      ? resolveFinancialMessageAudience(viewer, project.id, memberships)
      : 'lead_no_amounts');

  if (resolvedAudience === 'unauthorized') return [];

  const alerts: ProjectOperationalAlert[] = [];

  if (!project.leadUid && resolvedAudience !== 'assignee') {
    alerts.push({
      id: `alt-nolead-${project.id}`,
      alertCode: 'PROJECT_MISSING_LEAD',
      visibilityScope: 'lead_and_admin',
      projectId: project.id,
      contractCode: project.contractCode,
      severity: 'warning',
      kind: 'missing_assignee',
      title: 'Chưa chỉ định Project Lead',
      detail: `Hợp đồng ${project.contractCode} chưa có người phụ trách điều phối.`,
      structuredParams: { contractCode: project.contractCode },
    });
  }

  for (const t of tasks) {
    if (t.archived || t.status === 'COMPLETED' || t.status === 'CANCELLED') continue;
    // Project Assignee chỉ nhận cảnh báo của đầu việc mình phụ trách
    if (resolvedAudience === 'assignee' && viewer && t.assigneeUid !== viewer.uid) continue;

    if (!t.assigneeUid && resolvedAudience !== 'assignee') {
      alerts.push({
        id: `alt-noassignee-${t.id}`,
        alertCode: 'TASK_MISSING_ASSIGNEE',
        visibilityScope: 'lead_and_admin',
        projectId: project.id,
        contractCode: project.contractCode,
        severity: 'warning',
        kind: 'missing_assignee',
        title: `${t.displayCode} thiếu người thực hiện`,
        detail: `Công việc "${t.title}" chưa có chuyên viên phụ trách chính.`,
        targetTaskId: t.id,
        structuredParams: { displayCode: t.displayCode },
      });
    }

    if (t.currentWorkDeadline && isValidCalendarDate(t.currentWorkDeadline)) {
      const daysToDue = diffDaysISO(t.currentWorkDeadline, referenceDateISO);
      if (daysToDue !== null && daysToDue < 0) {
        alerts.push({
          id: `alt-overdue-${t.id}`,
          alertCode: 'TASK_OVERDUE',
          visibilityScope: 'all_project_members',
          projectId: project.id,
          contractCode: project.contractCode,
          severity: 'danger',
          kind: 'task_overdue',
          title: `${t.displayCode} quá hạn ${Math.abs(daysToDue)} ngày`,
          detail: `"${t.title}" (${t.assigneeName}) đã quá deadline ${t.currentWorkDeadline}.`,
          targetTaskId: t.id,
          structuredParams: { displayCode: t.displayCode, overdueDays: Math.abs(daysToDue) },
        });
      } else if (daysToDue !== null && daysToDue <= settings.upcomingDeadlineDays) {
        alerts.push({
          id: `alt-upcoming-${t.id}`,
          alertCode: 'TASK_DEADLINE_UPCOMING',
          visibilityScope: 'all_project_members',
          projectId: project.id,
          contractCode: project.contractCode,
          severity: 'warning',
          kind: 'deadline_upcoming',
          title: `${t.displayCode} sắp đến hạn (${daysToDue} ngày)`,
          detail: `"${t.title}" đến hạn vào ${t.currentWorkDeadline}.`,
          targetTaskId: t.id,
          structuredParams: { displayCode: t.displayCode, daysToDue },
        });
      }
    }

    if (t.status === 'ASSIGNED' && t.assignedAt) {
      const daysUnaccepted = diffDaysISO(referenceDateISO, t.assignedAt.slice(0, 10));
      if (daysUnaccepted !== null && daysUnaccepted >= settings.unacceptedTaskDays) {
        alerts.push({
          id: `alt-unacc-${t.id}`,
          alertCode: 'TASK_UNACCEPTED',
          visibilityScope: 'all_project_members',
          projectId: project.id,
          contractCode: project.contractCode,
          severity: 'warning',
          kind: 'task_unaccepted',
          title: `${t.displayCode} chưa được nhận việc`,
          detail: `${t.assigneeName} chưa xác nhận nhận việc sau ${daysUnaccepted} ngày kể từ khi giao.`,
          targetTaskId: t.id,
          structuredParams: { displayCode: t.displayCode, daysUnaccepted },
        });
      }
    }

    if (t.status === 'WAITING_CLIENT' && t.updatedAt) {
      const daysWait = diffDaysISO(referenceDateISO, t.updatedAt.slice(0, 10));
      if (daysWait !== null && daysWait >= settings.waitingClientDays) {
        alerts.push({
          id: `alt-waitcli-${t.id}`,
          alertCode: 'TASK_WAITING_CLIENT_LONG',
          visibilityScope: 'all_project_members',
          projectId: project.id,
          contractCode: project.contractCode,
          severity: 'warning',
          kind: 'waiting_client_long',
          title: `${t.displayCode} chờ khách hàng quá lâu (${daysWait} ngày)`,
          detail: `Cần Lead đôn đốc phản hồi khách hàng cho "${t.title}".`,
          targetTaskId: t.id,
          structuredParams: { displayCode: t.displayCode, daysWait },
        });
      }
    }

    if (t.updatedAt && t.status === 'IN_PROGRESS') {
      const staleDays = diffDaysISO(referenceDateISO, t.updatedAt.slice(0, 10));
      if (staleDays !== null && staleDays >= settings.staleUpdateDays) {
        alerts.push({
          id: `alt-stale-${t.id}`,
          alertCode: 'TASK_STALE_UPDATE',
          visibilityScope: 'all_project_members',
          projectId: project.id,
          contractCode: project.contractCode,
          severity: 'info',
          kind: 'stale_update',
          title: `${t.displayCode} chưa có cập nhật ${staleDays} ngày`,
          detail: `Công việc "${t.title}" đang thực hiện nhưng chưa có cập nhật mới.`,
          targetTaskId: t.id,
          structuredParams: { displayCode: t.displayCode, staleDays },
        });
      }
    }
  }

  // Project Assignee KHÔNG hiển thị thông tin thanh toán & đối soát tài chính!
  if (resolvedAudience === 'assignee') {
    return alerts;
  }

  const installmentStateByNormCode = new Map(
    (contractSummary?.installmentStates ?? []).map((inst) => [
      normalizeCodeValue(inst.code),
      inst,
    ]),
  );

  for (const sch of schedules) {
    if (sch.projectId !== project.id) continue;
    const matchedInst = installmentStateByNormCode.get(normalizeCodeValue(sch.installmentCode));
    // TUYỆT ĐỐI KHÔNG dựa vào `sch.actualReceiptDate` để kết luận đã thu đủ!
    // Chỉ bỏ qua khi nguồn tính toán duy nhất xác nhận `isPaid === true`.
    if (matchedInst?.isPaid) continue;
    if (matchedInst?.hasPendingReconciliation) {
      const scopedDetail =
        formatReconciliationNoticeForAudience(
          matchedInst.reconciliationContext,
          resolvedAudience,
        ) ?? 'Khoản thanh toán đang chờ bộ phận tài chính đối soát.';
      alerts.push({
        id: `alt-recon-${sch.id}`,
        alertCode: 'PAYMENT_PENDING_RECONCILIATION',
        visibilityScope:
          resolvedAudience === 'financial_authorized'
            ? 'financial_authorized_only'
            : 'lead_and_admin',
        projectId: project.id,
        contractCode: project.contractCode,
        severity: 'warning',
        kind: 'collection_impacted',
        title: `Đợt ${sch.installmentCode} chờ đối soát thanh toán`,
        detail: scopedDetail,
        targetInstallmentCode: sch.installmentCode,
        structuredParams:
          resolvedAudience === 'financial_authorized' && matchedInst.reconciliationContext
            ? {
                installmentCode: sch.installmentCode,
                unallocatedAmount: matchedInst.reconciliationContext.unallocatedAmount,
                invalidCodes: matchedInst.reconciliationContext.invalidInstallmentCodes.join(', '),
              }
            : { installmentCode: sch.installmentCode },
      });
    }
    if (!sch.effectiveForecastDate) {
      alerts.push({
        id: `alt-nodate-${sch.id}`,
        alertCode: 'COLLECTION_MISSING_DATE',
        visibilityScope: 'lead_and_admin',
        projectId: project.id,
        contractCode: project.contractCode,
        severity: 'warning',
        kind: 'missing_collection_date',
        title: `Đợt ${sch.installmentCode} thiếu ngày dự kiến thu`,
        detail: `Cần Lead cập nhật ngày dự kiến thu cho ${sch.installmentLabel} để đồng bộ Forecast 13 tuần.`,
        targetInstallmentCode: sch.installmentCode,
        structuredParams: { installmentCode: sch.installmentCode },
      });
    }
    const impactedByOverdueTask = sch.linkedTaskIds.some((tid) => {
      const linked = tasks.find((t) => t.id === tid);
      return Boolean(
        linked &&
          linked.status !== 'COMPLETED' &&
          linked.status !== 'CANCELLED' &&
          linked.currentWorkDeadline &&
          linked.currentWorkDeadline < referenceDateISO,
      );
    });
    if (impactedByOverdueTask) {
      alerts.push({
        id: `alt-impact-${sch.id}`,
        alertCode: 'COLLECTION_IMPACTED_BY_TASK',
        visibilityScope: 'lead_and_admin',
        projectId: project.id,
        contractCode: project.contractCode,
        severity: 'danger',
        kind: 'collection_impacted',
        title: `Đợt thu ${sch.installmentCode} bị ảnh hưởng bởi công việc trễ hạn`,
        detail: `Có đầu việc liên kết với ${sch.installmentLabel} đang trễ deadline — cần rà soát ngày dự kiến thu.`,
        targetInstallmentCode: sch.installmentCode,
        structuredParams: { installmentCode: sch.installmentCode },
      });
    }
  }

  return alerts;
}

// ============================================================================
// 6. COLLECTION SCHEDULE & 13-WEEK FORECAST INTEGRATION (SECTIONS 11–12)
// ============================================================================

export function buildCollectionScheduleId(contractId: string, installmentCode: string): string {
  const safeC = contractId.trim().replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 100);
  const safeI = normalizeCodeValue(installmentCode).replace(/[^A-Z0-9_-]/g, '_').slice(0, 60);
  return `${safeC}__${safeI}`;
}

/**
 * Tính tuần Forecast (1..13) tương ứng với một ngày YYYY-MM-DD tính từ mốc startDateISO.
 * Trả về null nếu trống, quá khứ trước startDateISO, hoặc nằm ngoài 13 tuần (> 90 ngày).
 */
export function computeForecastWeekIndex(dateISO: string, startDateISO: string): number | null {
  if (!isValidCalendarDate(dateISO) || !isValidCalendarDate(startDateISO)) return null;
  const diff = diffDaysISO(dateISO, startDateISO);
  if (diff === null || diff < 0) return null;
  const week = Math.floor(diff / 7) + 1;
  return week >= 1 && week <= 13 ? week : null;
}

/**
 * Gợi ý ngày dự kiến thu từ ngày nghiệm thu dự kiến + điều khoản thanh toán hợp đồng (VD: 7LV, 14 ngày).
 * Lead hoàn toàn chủ động xác định ngày cuối cùng, không bị ép dùng ngày gợi ý.
 */
export function suggestCollectionDateFromTerms(
  acceptanceOrCompletionDateISO: string,
  paymentTermsRule?: string,
): string {
  if (!isValidCalendarDate(acceptanceOrCompletionDateISO)) return '';
  const rule = (paymentTermsRule || '').trim();
  if (!rule) return acceptanceOrCompletionDateISO;
  const matchLV = /(\d+)\s*LV/i.exec(rule);
  if (matchLV) {
    return addPaymentTermToDate(acceptanceOrCompletionDateISO, `${matchLV[1]}LV`);
  }
  const matchDays = /(\d+)\s*(?:ngày|ngay|day)/i.exec(rule);
  if (matchDays) {
    return addDaysISO(acceptanceOrCompletionDateISO, Number(matchDays[1]));
  }
  return acceptanceOrCompletionDateISO;
}

export interface LeadCollectionUpdateResult {
  ok: true;
  updatedSchedule: ContractCollectionSchedule;
  changeRecord: CollectionForecastChange;
  adminNotification: IamNotificationRecord;
  auditLog: IamAuditLogRecord;
}

export function applyLeadCollectionDateUpdate(params: {
  actor: WorkspaceMemberRecord;
  project: ProjectRecord;
  contract: ContractRecord;
  schedule: ContractCollectionSchedule;
  remainingReceivableAmount: number;
  memberships: readonly ProjectMembership[];
  nextLeadExpectedDate: string;
  nextEstimatedCompletionDate?: string;
  nextEstimatedAcceptanceDate?: string;
  nextCertaintyLevel?: CollectionCertaintyLevel;
  nextImpactNote?: string;
  reason: string;
  forecastStartDateISO: string;
  adminRecipientUid: string;
  nowISO?: string;
}): LeadCollectionUpdateResult | { ok: false; code: string; message: string } {
  const {
    actor,
    project,
    contract,
    schedule,
    remainingReceivableAmount,
    memberships,
    nextLeadExpectedDate,
    nextEstimatedCompletionDate,
    nextEstimatedAcceptanceDate,
    nextCertaintyLevel,
    nextImpactNote,
    reason,
    forecastStartDateISO,
    adminRecipientUid,
    nowISO = new Date().toISOString(),
  } = params;

  if (!canUpdateExpectedCollectionDate(actor, project, memberships)) {
    return {
      ok: false,
      code: 'FORBIDDEN_COLLECTION_DATE_UPDATE',
      message: 'Chỉ Admin hoặc Project Lead của dự án này mới được cập nhật ngày dự kiến thu.',
    };
  }

  if (nextLeadExpectedDate && !isValidCalendarDate(nextLeadExpectedDate)) {
    return {
      ok: false,
      code: 'INVALID_DATE',
      message: 'Ngày dự kiến thu tiền không hợp lệ (định dạng YYYY-MM-DD).',
    };
  }

  const trimmedReason = reason.trim();
  if (trimmedReason.length < 3) {
    return {
      ok: false,
      code: 'REASON_REQUIRED',
      message: 'Vui lòng nhập lý do thay đổi ngày dự kiến thu (tối thiểu 3 ký tự).',
    };
  }

  const prevEffective = schedule.effectiveForecastDate || schedule.originalPaymentDueDate || '';
  const deltaDays =
    prevEffective && nextLeadExpectedDate
      ? diffDaysISO(nextLeadExpectedDate, prevEffective)
      : null;
  const oldWeek = computeForecastWeekIndex(prevEffective, forecastStartDateISO);
  const newWeek = computeForecastWeekIndex(nextLeadExpectedDate, forecastStartDateISO);

  const policy = project.forecastUpdatePolicy || DEFAULT_COLLECTION_FORECAST_POLICY;
  const requiresApproval =
    policy === 'ADMIN_APPROVAL_REQUIRED' && !isSoleSystemAdmin(actor);

  const changeId = `cfc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;

  const weekShiftLabel =
    oldWeek !== null && newWeek !== null
      ? oldWeek === newWeek
        ? `Giữ nguyên Tuần ${newWeek}`
        : `Dịch chuyển Tuần ${oldWeek} → Tuần ${newWeek}`
      : newWeek !== null
        ? `Đưa vào Tuần ${newWeek} (trước đó: ${prevEffective ? 'ngoài 13T' : 'chưa có ngày'})`
        : nextLeadExpectedDate
          ? 'Dời sang kế hoạch dài hạn (> 13 tuần)'
          : 'Đánh dấu Thiếu ngày dự báo';

  const impactSummary = `${contract.code} (${schedule.installmentCode}): ${prevEffective || 'Chưa có ngày'} → ${nextLeadExpectedDate || 'Thiếu ngày'}${
    deltaDays !== null ? ` (${deltaDays >= 0 ? '+' : ''}${deltaDays} ngày)` : ''
  } · ${weekShiftLabel}`;

  const changeRecord: CollectionForecastChange = {
    id: changeId,
    workspaceId: project.workspaceId,
    projectId: project.id,
    contractId: contract.id,
    contractCode: contract.code,
    entityId: contract.entityId,
    installmentCode: schedule.installmentCode,
    previousEffectiveDate: prevEffective,
    proposedNewDate: nextLeadExpectedDate,
    deltaDays,
    remainingReceivableAmount: Math.max(0, remainingReceivableAmount),
    oldForecastWeek: oldWeek,
    newForecastWeek: newWeek,
    impactSummary,
    reason: trimmedReason,
    policyApplied: policy,
    approvalStatus: requiresApproval ? 'PENDING_ADMIN_APPROVAL' : 'AUTO_APPLIED',
    actorUid: actor.uid,
    actorEmail: actor.email,
    actorName: actor.displayName,
    createdAt: nowISO,
  };

  // CRITICAL: Không bao giờ thay đổi `originalPaymentDueDate` hay giá trị hợp đồng gốc!
  // Nếu cần Admin duyệt -> giữ nguyên `effectiveForecastDate` cũ cho đến khi Admin duyệt!
  const updatedSchedule: ContractCollectionSchedule = {
    ...schedule,
    estimatedCompletionDate:
      nextEstimatedCompletionDate !== undefined
        ? nextEstimatedCompletionDate
        : schedule.estimatedCompletionDate,
    estimatedAcceptanceDate:
      nextEstimatedAcceptanceDate !== undefined
        ? nextEstimatedAcceptanceDate
        : schedule.estimatedAcceptanceDate,
    leadExpectedCollectionDate: nextLeadExpectedDate,
    approvedCollectionDate: requiresApproval
      ? schedule.approvedCollectionDate
      : nextLeadExpectedDate,
    effectiveForecastDate: requiresApproval
      ? schedule.effectiveForecastDate
      : nextLeadExpectedDate,
    certaintyLevel: nextCertaintyLevel ?? schedule.certaintyLevel,
    impactNote: nextImpactNote !== undefined ? nextImpactNote.trim() : schedule.impactNote,
    lastChangeReason: trimmedReason,
    pendingApprovalChangeId: requiresApproval ? changeId : null,
    pendingProposedCollectionDate: requiresApproval ? nextLeadExpectedDate : null,
    updatedByUid: actor.uid,
    updatedByEmail: actor.email,
    updatedAt: nowISO,
  };

  const adminNotification: IamNotificationRecord = {
    id: `notif_cfc_${changeId}`,
    workspaceId: project.workspaceId,
    recipientUid: adminRecipientUid,
    eventType: 'data_quality_alert',
    title: requiresApproval
      ? `Chờ duyệt dời ngày thu ${contract.code} (${schedule.installmentCode})`
      : `Lead cập nhật ngày thu ${contract.code} (${schedule.installmentCode})`,
    summary: `${actor.displayName}: ${impactSummary}. Lý do: ${trimmedReason}`,
    priority: Math.abs(deltaDays ?? 0) >= 7 || !nextLeadExpectedDate ? 'high' : 'medium',
    read: false,
    targetTab: 'forecast',
    targetRecordId: project.id,
    requiredModule: 'forecast',
    channel: 'in_app',
    createdAt: nowISO,
  };

  const auditLog: IamAuditLogRecord = {
    eventId: `evt_cfc_${changeId}`,
    serverTime: nowISO,
    actorUid: actor.uid,
    actorEmail: actor.email,
    actorName: actor.displayName,
    action: 'approval_submitted',
    targetType: 'contract_collection_schedule',
    targetId: schedule.id,
    workspaceId: project.workspaceId,
    entityId: contract.entityId,
    beforeSanitized: {
      originalPaymentDueDate: schedule.originalPaymentDueDate,
      effectiveForecastDate: schedule.effectiveForecastDate,
      leadExpectedCollectionDate: schedule.leadExpectedCollectionDate,
      oldForecastWeek: oldWeek,
    },
    afterSanitized: {
      originalPaymentDueDate: schedule.originalPaymentDueDate,
      effectiveForecastDate: updatedSchedule.effectiveForecastDate,
      leadExpectedCollectionDate: updatedSchedule.leadExpectedCollectionDate,
      newForecastWeek: newWeek,
      deltaDays,
      remainingReceivableAmount,
      policyApplied: policy,
      approvalStatus: changeRecord.approvalStatus,
    },
    reason: trimmedReason,
    outcome: 'success',
  };

  return {
    ok: true,
    updatedSchedule,
    changeRecord,
    adminNotification,
    auditLog,
  };
}

/**
 * Admin phê duyệt hoặc từ chối thay đổi ngày thu khi Project bật chế độ ADMIN_APPROVAL_REQUIRED.
 */
export function reviewPendingCollectionForecastChange(params: {
  admin: WorkspaceMemberRecord;
  schedule: ContractCollectionSchedule;
  change: CollectionForecastChange;
  decision: 'APPROVED' | 'REJECTED';
  reviewNote: string;
  nowISO?: string;
}):
  | {
      ok: true;
      updatedSchedule: ContractCollectionSchedule;
      updatedChange: CollectionForecastChange;
      auditLog: IamAuditLogRecord;
    }
  | { ok: false; message: string } {
  const { admin, schedule, change, decision, reviewNote, nowISO = new Date().toISOString() } = params;
  if (!isSoleSystemAdmin(admin)) {
    return { ok: false, message: 'Chỉ Admin duy nhất mới có quyền duyệt thay đổi ngày dự báo thu tiền.' };
  }
  if (change.approvalStatus !== 'PENDING_ADMIN_APPROVAL') {
    return { ok: false, message: 'Thay đổi này không ở trạng thái chờ phê duyệt.' };
  }

  const updatedChange: CollectionForecastChange = {
    ...change,
    approvalStatus: decision,
    reviewedByUid: admin.uid,
    reviewedByEmail: admin.email,
    reviewedAt: nowISO,
    reviewNote: reviewNote.trim() || undefined,
  };

  const updatedSchedule: ContractCollectionSchedule =
    decision === 'APPROVED'
      ? {
          ...schedule,
          approvedCollectionDate: change.proposedNewDate,
          effectiveForecastDate: change.proposedNewDate,
          pendingApprovalChangeId: null,
          pendingProposedCollectionDate: null,
          updatedByUid: admin.uid,
          updatedByEmail: admin.email,
          updatedAt: nowISO,
        }
      : {
          ...schedule,
          pendingApprovalChangeId: null,
          pendingProposedCollectionDate: null,
          updatedByUid: admin.uid,
          updatedByEmail: admin.email,
          updatedAt: nowISO,
        };

  const auditLog: IamAuditLogRecord = {
    eventId: `evt_rev_${change.id}_${Date.now().toString(36)}`,
    serverTime: nowISO,
    actorUid: admin.uid,
    actorEmail: admin.email,
    actorName: admin.displayName,
    action: decision === 'APPROVED' ? 'approval_approved' : 'approval_rejected',
    targetType: 'contract_collection_schedule',
    targetId: schedule.id,
    workspaceId: schedule.workspaceId,
    entityId: schedule.entityId,
    beforeSanitized: { effectiveForecastDate: schedule.effectiveForecastDate },
    afterSanitized: {
      effectiveForecastDate: updatedSchedule.effectiveForecastDate,
      decision,
    },
    reason: reviewNote.trim() || `Admin ${decision === 'APPROVED' ? 'phê duyệt' : 'từ chối'} ngày dự báo thu.`,
    outcome: 'success',
  };

  return { ok: true, updatedSchedule, updatedChange, auditLog };
}

// ============================================================================
// 7. ADMIN PROJECT CONTROL CENTER ANALYTICS (SECTION 13)
// ============================================================================

export interface AdminProjectControlRow {
  projectId: string;
  contractId: string;
  contractCode: string;
  entityId: string;
  customerName: string;
  leadUid: string | null;
  leadName: string;
  installmentCode: string;
  milestoneOrInstallment: string;
  assigneeNames: string;
  workProgressPct: number;
  originalDeadline: string;
  currentDeadline: string;
  oldExpectedCollectionDate: string;
  newExpectedCollectionDate: string;
  deltaDays: number | null;
  impactedAmount: number;
  contractRemainingAmount: number;
  unallocatedContractCash: number;
  unifiedPaymentStatus: UnifiedPaymentStatus;
  unifiedPaymentStatusLabel: string;
  unifiedPaymentStatusTone: UnifiedPaymentStatusTone;
  hasPendingReconciliation: boolean;
  cause: string;
  handlingStatus:
    | 'on_track'
    | 'needs_lead'
    | 'missing_date'
    | 'delayed'
    | 'pending_approval'
    | 'pending_reconciliation'
    | 'waiting_acceptance'
    | 'completed_uncollected';
  handlingLabel: string;
  pendingApprovalChangeId?: string | null;
}

export interface AdminProjectControlSummary {
  totalActiveProjects: number;
  projectsWithoutLead: number;
  projectsWithoutTasks: number;
  projectsMissingDeadline: number;
  projectsMissingCollectionDate: number;
  atRiskProjects: number;
  pendingReconciliationProjects: number;
  waitingAcceptanceProjects: number;
  completedNotCollectedProjects: number;
  // 6 chỉ tiêu tài chính phân tách minh bạch (P0-02):
  totalUnmatchedInstallmentObligation: number; // 1. Tổng nghĩa vụ theo đợt chưa khớp
  totalUnallocatedReceivedCash: number; // 2. Tổng tiền đã nhận chưa phân bổ
  totalActualReceivableRemaining: number; // 3. Tổng phải thu thực tế còn lại cấp hợp đồng
  totalAtRiskReceivableAmount: number; // 4. Tổng phải thu có rủi ro (trần theo phải thu thực tế cấp hợp đồng, KHÔNG cộng trùng tiền chưa phân bổ!)
  totalHeldOutsideForecastAmount: number; // 6. Tổng khoản tạm giữ ngoài dự báo vì chờ đối soát
  shiftedWithinWeekAmount: number;
  shiftedToNextMonthAmount: number;
  rows: AdminProjectControlRow[];
}

export function computeAdminProjectControlSummary(params: {
  projects: readonly ProjectRecord[];
  contracts: readonly ContractRecord[];
  tasks: readonly ProjectTask[];
  schedules: readonly ContractCollectionSchedule[];
  forecastChanges: readonly CollectionForecastChange[];
  transactions: readonly TransactionRecord[];
  receiptAllocations?: readonly ReceiptAllocationRecord[];
  allocationAnalysis?: ReceiptAllocationAnalysis;
  reconciliationOverrides?: readonly ReconciliationAllocationOverride[];
  approvedReductions?: readonly ApprovedReceivableReduction[];
  referenceDateISO: string;
  entityFilter?: string;
}): AdminProjectControlSummary {
  const {
    projects,
    contracts,
    tasks,
    schedules,
    forecastChanges,
    transactions,
    receiptAllocations = [],
    allocationAnalysis,
    reconciliationOverrides = [],
    approvedReductions = [],
    referenceDateISO,
    entityFilter = 'ALL',
  } = params;

  const contractById = new Map<string, ContractRecord>();
  for (const c of contracts) contractById.set(c.id, c);

  const scopedProjects = projects.filter(
    (p) =>
      p.status !== 'CANCELLED' &&
      (entityFilter === 'ALL' || p.entityId === entityFilter),
  );

  let totalActiveProjects = 0;
  let projectsWithoutLead = 0;
  let projectsWithoutTasks = 0;
  let projectsMissingDeadline = 0;
  let projectsMissingCollectionDate = 0;
  let atRiskProjects = 0;
  let pendingReconciliationProjects = 0;
  let waitingAcceptanceProjects = 0;
  let completedNotCollectedProjects = 0;
  let totalUnmatchedInstallmentObligation = 0;
  let totalUnallocatedReceivedCash = 0;
  let totalActualReceivableRemaining = 0;
  let totalAtRiskReceivableAmount = 0;
  let totalHeldOutsideForecastAmount = 0;
  let shiftedWithinWeekAmount = 0;
  let shiftedToNextMonthAmount = 0;

  const rows: AdminProjectControlRow[] = [];

  for (const proj of scopedProjects) {
    const contract = contractById.get(proj.contractId);
    if (!contract || !isActiveRecord(contract)) continue;

    if (proj.status !== 'COMPLETED') totalActiveProjects += 1;
    if (!proj.leadUid) projectsWithoutLead += 1;

    const projTasks = tasks.filter((t) => t.projectId === proj.id && !t.archived);
    const progress = computeProjectProgress(projTasks, referenceDateISO);
    if (progress.validTaskCount === 0) projectsWithoutTasks += 1;
    if (!proj.targetDeadline) projectsMissingDeadline += 1;

    const contractSummary = computeContractSummary(
      contract,
      [...transactions],
      referenceDateISO,
      [...receiptAllocations],
      allocationAnalysis,
      { reconciliationOverrides, approvedReductions },
    );

    totalUnmatchedInstallmentObligation += contractSummary.totalInstallmentUnpaid;
    totalUnallocatedReceivedCash += contractSummary.unallocatedContractAmount;
    totalActualReceivableRemaining += contractSummary.totalRemaining;

    if (contractSummary.hasPendingReconciliation) {
      pendingReconciliationProjects += 1;
      const heldGross = contractSummary.installmentStates
        .filter((i) => i.hasPendingReconciliation && i.remaining > 0)
        .reduce((s, i) => s + i.remaining, 0);
      totalHeldOutsideForecastAmount += Math.max(
        0,
        heldGross - contractSummary.unallocatedContractAmount,
      );
    }

    const projSchedules = schedules.filter((s) => s.projectId === proj.id);
    const hasMissingCollDate = contractSummary.installmentStates.some((inst) => {
      if (inst.remaining <= 0) return false;
      const sch = projSchedules.find(
        (s) => normalizeCodeValue(s.installmentCode) === normalizeCodeValue(inst.code),
      );
      const eff = sch ? sch.effectiveForecastDate : inst.dueDate;
      return !eff || !isValidCalendarDate(eff);
    });
    if (hasMissingCollDate) projectsMissingCollectionDate += 1;

    const isAtRisk =
      proj.status === 'AT_RISK' ||
      progress.overdueTaskCount > 0 ||
      progress.blockedTaskCount > 0 ||
      contractSummary.isOverdue ||
      contractSummary.hasPendingReconciliation;
    if (isAtRisk) atRiskProjects += 1;

    const isWaitingAcc =
      proj.status === 'WAITING_ACCEPTANCE' ||
      proj.clientAcceptanceStatus === 'PENDING_CLIENT';
    if (isWaitingAcc) waitingAcceptanceProjects += 1;

    const isCompletedUncollected =
      progress.validTaskCount > 0 &&
      progress.workProgressPct === 100 &&
      contractSummary.totalRemaining > 0;
    if (isCompletedUncollected) completedNotCollectedProjects += 1;

    const latestChangeByInst = new Map<string, CollectionForecastChange>();
    for (const ch of forecastChanges) {
      if (ch.projectId !== proj.id) continue;
      const key = normalizeCodeValue(ch.installmentCode);
      const prev = latestChangeByInst.get(key);
      if (!prev || ch.createdAt > prev.createdAt) {
        latestChangeByInst.set(key, ch);
      }
    }

    const assignees = Array.from(
      new Set(
        projTasks
          .filter((t) => t.status !== 'CANCELLED')
          .map((t) => t.assigneeName)
          .filter(Boolean),
      ),
    ).join(', ');

    const openInstallments = contractSummary.installmentStates.filter((i) => i.remaining > 0);
    const installmentsToShow =
      openInstallments.length > 0 ? openInstallments : contractSummary.installmentStates.slice(0, 1);

    let projectRiskyInstallmentGross = 0;

    for (const inst of installmentsToShow) {
      const instNorm = normalizeCodeValue(inst.code);
      const sch = projSchedules.find((s) => normalizeCodeValue(s.installmentCode) === instNorm);
      const latestChange = latestChangeByInst.get(instNorm);

      const oldDate = latestChange?.previousEffectiveDate || sch?.originalPaymentDueDate || inst.dueDate || '';
      const newDate = sch?.pendingProposedCollectionDate || sch?.effectiveForecastDate || inst.dueDate || '';
      const deltaDays =
        oldDate && newDate && isValidCalendarDate(oldDate) && isValidCalendarDate(newDate)
          ? diffDaysISO(newDate, oldDate)
          : null;

      if (inst.remaining > 0 && (isAtRisk || !newDate || (deltaDays !== null && deltaDays > 0))) {
        projectRiskyInstallmentGross += inst.remaining;
      }
      if (latestChange && inst.remaining > 0 && latestChange.deltaDays && latestChange.deltaDays > 0) {
        if (latestChange.deltaDays <= 7) {
          shiftedWithinWeekAmount += inst.remaining;
        }
        if (
          oldDate &&
          newDate &&
          oldDate.slice(0, 7) !== newDate.slice(0, 7) &&
          newDate > oldDate
        ) {
          shiftedToNextMonthAmount += inst.remaining;
        }
      }

      let handlingStatus: AdminProjectControlRow['handlingStatus'] = 'on_track';
      let handlingLabel = 'Đúng tiến độ';
      let cause = sch?.lastChangeReason || 'Theo kế hoạch';

      if (inst.hasPendingReconciliation) {
        handlingStatus = 'pending_reconciliation';
        handlingLabel = 'Chờ đối soát thanh toán';
        cause =
          formatReconciliationNoticeForAudience(
            inst.reconciliationContext,
            'financial_authorized',
          ) || 'Hợp đồng có khoản thu sai mã đợt chờ Admin phân bổ lại.';
      } else if (sch?.pendingApprovalChangeId) {
        handlingStatus = 'pending_approval';
        handlingLabel = 'Chờ Admin duyệt ngày thu';
        cause = latestChange?.reason || 'Lead đề xuất dời ngày dự kiến thu';
      } else if (!proj.leadUid) {
        handlingStatus = 'needs_lead';
        handlingLabel = 'Chưa có Lead';
        cause = 'Chưa chỉ định Project Lead';
      } else if (inst.remaining > 0 && !newDate) {
        handlingStatus = 'missing_date';
        handlingLabel = 'Thiếu ngày dự báo';
        cause = 'Chưa xác định ngày dự kiến thu';
      } else if (isCompletedUncollected) {
        handlingStatus = 'completed_uncollected';
        handlingLabel = 'Xong việc · Chưa thu tiền';
        cause = 'Đã hoàn thành chuyên môn, chờ nghiệm thu / thanh toán';
      } else if (isWaitingAcc) {
        handlingStatus = 'waiting_acceptance';
        handlingLabel = 'Chờ nghiệm thu';
        cause = 'Đang chờ khách hàng ký biên bản nghiệm thu';
      } else if (progress.overdueTaskCount > 0 || (deltaDays !== null && deltaDays > 0)) {
        handlingStatus = 'delayed';
        handlingLabel = 'Có nguy cơ trễ / Đã dời lịch';
        cause =
          latestChange?.reason ||
          (progress.overdueTaskCount > 0
            ? `${progress.overdueTaskCount} đầu việc quá hạn`
            : 'Chậm tiến độ dự kiến');
      }

      rows.push({
        projectId: proj.id,
        contractId: contract.id,
        contractCode: contract.code,
        entityId: contract.entityId,
        customerName: contract.counterparty,
        leadUid: proj.leadUid,
        leadName: proj.leadName || 'Chưa chỉ định',
        installmentCode: inst.code,
        milestoneOrInstallment: `${inst.code} — ${inst.label}`,
        assigneeNames: assignees || 'Chưa giao việc',
        workProgressPct: progress.workProgressPct,
        originalDeadline: sch?.originalWorkDeadline || proj.targetDeadline || '',
        currentDeadline: sch?.currentWorkDeadline || proj.targetDeadline || '',
        oldExpectedCollectionDate: oldDate,
        newExpectedCollectionDate: newDate,
        deltaDays,
        impactedAmount: inst.remaining,
        contractRemainingAmount: contractSummary.totalRemaining,
        unallocatedContractCash: inst.hasPendingReconciliation
          ? contractSummary.invalidInstallmentAmount
          : 0,
        unifiedPaymentStatus: inst.unifiedStatus,
        unifiedPaymentStatusLabel: inst.unifiedStatusLabel,
        unifiedPaymentStatusTone: inst.unifiedStatusTone,
        hasPendingReconciliation: inst.hasPendingReconciliation,
        cause,
        handlingStatus,
        handlingLabel,
        pendingApprovalChangeId: sch?.pendingApprovalChangeId,
      });
    }

    // P0-02: Phải thu rủi ro cấp hợp đồng KHÔNG bao giờ vượt quá phải thu thực tế còn lại cấp hợp đồng
    // (loại trừ triệt để việc cộng trùng khoản tiền đã nhận hợp lệ cấp HĐ nhưng chưa khớp mã đợt!).
    if (projectRiskyInstallmentGross > 0) {
      totalAtRiskReceivableAmount += Math.min(
        projectRiskyInstallmentGross,
        contractSummary.totalRemaining,
      );
    }
  }

  return {
    totalActiveProjects,
    projectsWithoutLead,
    projectsWithoutTasks,
    projectsMissingDeadline,
    projectsMissingCollectionDate,
    atRiskProjects,
    pendingReconciliationProjects,
    waitingAcceptanceProjects,
    completedNotCollectedProjects,
    totalUnmatchedInstallmentObligation,
    totalUnallocatedReceivedCash,
    totalActualReceivableRemaining,
    totalAtRiskReceivableAmount,
    totalHeldOutsideForecastAmount,
    shiftedWithinWeekAmount,
    shiftedToNextMonthAmount,
    rows,
  };
}

/**
 * Quy trình Root Admin đối soát & phân bổ lại nội bộ khoản thu sai mã đợt (VD: SK-TCB-1206-09 DOT-99 -> DOT-1):
 * - Chỉ Root Admin duy nhất (`baophamgia.work@gmail.com`) được phép xác nhận / hoàn tác.
 * - Hỗ trợ phân bổ 1 giao dịch cho 1 hoặc nhiều đợt hợp lệ (`allocations`).
 * - Kiểm soát tổng phân bổ <= số tiền còn được phép phân bổ của giao dịch nguồn; chống trùng & chống ghi đè đợt đã hợp lệ.
 * - Tuyệt đối KHÔNG sửa hay ghi đè dữ liệu gốc trên Google Sheets.
 * - Yêu cầu lý do tối thiểu 10 ký tự và sinh Audit Log bất biến trước/sau.
 */
export function createInternalReceiptReconciliationOverride(params: {
  actor: WorkspaceMemberRecord;
  contract: ContractRecord;
  sourceKind: 'receipt_allocation' | 'transaction';
  sourceRecordId: string;
  statementCode?: string;
  originalInstallmentCode: string;
  targetInstallmentCode: string;
  reconciledAmount: number;
  allocations?: ReconciliationAllocationSplit[];
  maxAllocatableAmount?: number;
  existingActiveOverrides?: readonly ReconciliationAllocationOverride[];
  sourceSyncVersion?: number;
  reason: string;
  nowISO?: string;
}):
  | {
      ok: true;
      override: ReconciliationAllocationOverride;
      auditLog: AuditLogRecord;
      iamAuditLog: IamAuditLogRecord;
    }
  | { ok: false; error: string } {
  const {
    actor,
    contract,
    sourceKind,
    sourceRecordId,
    statementCode,
    originalInstallmentCode,
    targetInstallmentCode,
    reconciledAmount,
    allocations,
    maxAllocatableAmount,
    existingActiveOverrides = [],
    sourceSyncVersion,
    reason,
    nowISO = new Date().toISOString(),
  } = params;

  if (!isSoleSystemAdmin(actor)) {
    return {
      ok: false,
      error: 'Chỉ Root Admin đang hoạt động mới có quyền đối soát và phân bổ nội bộ khoản thu sai mã đợt.',
    };
  }

  const trimmedReason = reason.trim();
  if (trimmedReason.length < 10) {
    return {
      ok: false,
      error: 'Vui lòng nhập lý do đối soát tối thiểu 10 ký tự để lưu Nhật ký kiểm toán.',
    };
  }

  // Không cho phép tạo đè override khi mã đợt nguồn trên Google Sheets vốn đã hợp lệ
  const origNorm = normalizeCodeValue(originalInstallmentCode);
  if (
    origNorm &&
    contract.installments.some((inst) => normalizeCodeValue(inst.code) === origNorm)
  ) {
    return {
      ok: false,
      error: `Mã đợt nguồn "${originalInstallmentCode}" đã hợp lệ trên hợp đồng ${contract.code} — không cần tạo phân bổ nội bộ.`,
    };
  }

  // Chống xác nhận trùng / xung đột dữ liệu đồng thời cho cùng 1 giao dịch nguồn
  const duplicateActive = existingActiveOverrides.find(
    (ov) => ov.status === 'active' && ov.sourceRecordId === sourceRecordId,
  );
  if (duplicateActive) {
    return {
      ok: false,
      error: `Chứng từ ${statementCode || sourceRecordId} đã có bản ghi đối soát nội bộ đang hiệu lực. Hãy hoàn tác bản ghi cũ trước khi phân bổ lại.`,
    };
  }

  const rawSplits: ReconciliationAllocationSplit[] =
    Array.isArray(allocations) && allocations.length > 0
      ? allocations
      : [{ installmentCode: targetInstallmentCode, amount: reconciledAmount }];

  const normalizedSplits: ReconciliationAllocationSplit[] = [];
  const seenTargets = new Set<string>();
  let totalSplitAmount = 0;

  for (const sp of rawSplits) {
    const tNorm = normalizeCodeValue(sp.installmentCode);
    const matched = contract.installments.find((inst) => normalizeCodeValue(inst.code) === tNorm);
    if (!matched) {
      return {
        ok: false,
        error: `Mã đợt đích "${sp.installmentCode}" không tồn tại trong lịch thanh toán hợp đồng ${contract.code}.`,
      };
    }
    if (seenTargets.has(tNorm)) {
      return {
        ok: false,
        error: `Mã đợt đích "${matched.code}" bị lặp lại trong cùng một lần phân bổ.`,
      };
    }
    if (!Number.isFinite(sp.amount) || sp.amount <= 0) {
      return {
        ok: false,
        error: `Số tiền phân bổ cho đợt ${matched.code} phải lớn hơn 0.`,
      };
    }
    seenTargets.add(tNorm);
    normalizedSplits.push({ installmentCode: matched.code, amount: Math.round(sp.amount) });
    totalSplitAmount += Math.round(sp.amount);
  }

  if (normalizedSplits.length === 0 || totalSplitAmount <= 0) {
    return {
      ok: false,
      error: 'Vui lòng chọn ít nhất một đợt hợp lệ và nhập số tiền phân bổ lớn hơn 0.',
    };
  }

  const budgetCeiling =
    typeof maxAllocatableAmount === 'number' && Number.isFinite(maxAllocatableAmount)
      ? Math.round(maxAllocatableAmount)
      : Math.round(reconciledAmount);
  if (totalSplitAmount > budgetCeiling) {
    return {
      ok: false,
      error: `Tổng số tiền phân bổ (${totalSplitAmount.toLocaleString('vi-VN')} VNĐ) vượt quá số tiền được phép phân bổ (${budgetCeiling.toLocaleString('vi-VN')} VNĐ).`,
    };
  }

  const primaryTargetCode = normalizedSplits[0].installmentCode;
  const targetSummaryText = normalizedSplits
    .map((s) => `${s.installmentCode}: ${s.amount.toLocaleString('vi-VN')} VNĐ`)
    .join(', ');

  const id = buildReconciliationOverrideId(sourceRecordId);
  const override: ReconciliationAllocationOverride = {
    id,
    sourceKind,
    sourceRecordId,
    statementCode: statementCode?.trim() || undefined,
    entityId: contract.entityId,
    contractId: contract.id,
    contractCode: contract.code,
    originalInstallmentCode: originalInstallmentCode.trim(),
    targetInstallmentCode: primaryTargetCode,
    reconciledAmount: totalSplitAmount,
    allocations: normalizedSplits,
    sourceReceiptAmount: budgetCeiling,
    sourceSyncVersion,
    reason: trimmedReason,
    reconciledByUid: actor.uid,
    reconciledByEmail: actor.email,
    reconciledByName: actor.displayName,
    reconciledAt: nowISO,
    status: 'active',
  };

  const logId = `audit_recon_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const summary = `Đối soát nội bộ ${statementCode || sourceRecordId} (${totalSplitAmount.toLocaleString('vi-VN')} VNĐ) trên ${contract.code}: ${originalInstallmentCode} → ${targetSummaryText} (giữ nguyên sổ gốc Google Sheets).`;

  const auditLog: AuditLogRecord = {
    id: logId,
    action: 'reconcile_receipt_allocation',
    targetType: 'receipt_allocation',
    targetId: sourceRecordId,
    entityId: contract.entityId,
    reason: trimmedReason,
    summary,
    beforeSnapshot: JSON.stringify({
      contractCode: contract.code,
      sourceRecordId,
      statementCode: statementCode || null,
      installmentCode: originalInstallmentCode,
      sourceReceiptAmount: budgetCeiling,
      status: 'pending_allocation',
    }),
    afterSnapshot: JSON.stringify({
      contractCode: contract.code,
      sourceRecordId,
      statementCode: statementCode || null,
      installmentCode: primaryTargetCode,
      allocations: normalizedSplits,
      originalPreservedInSheet: originalInstallmentCode,
      reconciledAmount: totalSplitAmount,
      status: 'reconciled_internal',
    }),
    actorUid: actor.uid,
    actorEmail: actor.email,
    actorName: actor.displayName,
    createdAt: nowISO,
  };

  const iamAuditLog: IamAuditLogRecord = {
    eventId: `iam_${logId}`,
    serverTime: nowISO,
    actorUid: actor.uid,
    actorEmail: actor.email,
    actorName: actor.displayName,
    action: 'reconcile_receipt_allocation',
    targetType: 'receipt_allocation',
    targetId: sourceRecordId,
    workspaceId: 'kna-main',
    entityId: contract.entityId,
    beforeSanitized: {
      contractCode: contract.code,
      installmentCode: originalInstallmentCode,
      sourceReceiptAmount: budgetCeiling,
    },
    afterSanitized: {
      contractCode: contract.code,
      targetInstallmentCode: primaryTargetCode,
      allocations: normalizedSplits,
      reconciledAmount: totalSplitAmount,
    },
    reason: trimmedReason,
    outcome: 'success',
  };

  return { ok: true, override, auditLog, iamAuditLog };
}

// ============================================================================
// 8. GOOGLE SHEETS SYNC PRESERVATION & CONFLICT DETECTION (SECTION 15 & TEST 33)
// ============================================================================

export interface ProjectSyncPreservationResult {
  preservedProjects: ProjectRecord[];
  preservedMemberships: ProjectMembership[];
  preservedTasks: ProjectTask[];
  preservedSchedules: ContractCollectionSchedule[];
  conflicts: Array<{
    contractId: string;
    contractCode: string;
    severity: 'warning' | 'danger';
    summary: string;
  }>;
}

/**
 * Bảo toàn toàn bộ dữ liệu tác nghiệp Project khi đồng bộ lại hợp đồng từ Google Sheets:
 * - KHÔNG xóa mất Lead, Task, Brief, Deadline cập nhật, Ghi chú, Lịch sử tiến độ hay Ngày thu dự kiến do Lead cập nhật.
 * - Đồng bộ `originalPaymentDueDate` mới nhất từ Google Sheets (sổ gốc) nhưng GIỮ NGUYÊN `leadExpectedCollectionDate` & `effectiveForecastDate` do Lead cập nhật; nếu khác nhau -> báo xung đột cho Admin!
 */
export function preserveProjectOperationalDataOnSheetSync(params: {
  syncedContracts: readonly ContractRecord[];
  existingProjects: readonly ProjectRecord[];
  existingMemberships: readonly ProjectMembership[];
  existingTasks: readonly ProjectTask[];
  existingSchedules: readonly ContractCollectionSchedule[];
}): ProjectSyncPreservationResult {
  const {
    syncedContracts,
    existingProjects,
    existingMemberships,
    existingTasks,
    existingSchedules,
  } = params;

  const contractById = new Map<string, ContractRecord>();
  for (const c of syncedContracts) contractById.set(c.id, c);

  const conflicts: ProjectSyncPreservationResult['conflicts'] = [];

  // 1. Bảo toàn tất cả projects (chỉ cập nhật tiêu đề/khách hàng nếu còn tồn tại, cảnh báo nếu Sheet gỡ bỏ)
  const preservedProjects = existingProjects.map((proj) => {
    const synced = contractById.get(proj.contractId);
    if (!synced || !isActiveRecord(synced)) {
      conflicts.push({
        contractId: proj.contractId,
        contractCode: proj.contractCode,
        severity: 'danger',
        summary: `Hợp đồng ${proj.contractCode} đã bị gỡ/ẩn trên Google Sheets nhưng đang có Project vận hành. Hệ thống giữ nguyên toàn bộ dữ liệu Project để Admin rà soát.`,
      });
      return proj;
    }
    return {
      ...proj,
      customerName: synced.counterparty,
      title: synced.title || proj.title,
      department: synced.department || proj.department,
    };
  });

  // 2. Bảo toàn 100% schedules + cập nhật `originalPaymentDueDate` nếu Sheet thay đổi, phát hiện xung đột
  const preservedSchedules = existingSchedules.map((sch) => {
    const synced = contractById.get(sch.contractId);
    if (!synced) return sch;
    const matchedInst = synced.installments.find(
      (i) => normalizeCodeValue(i.code) === normalizeCodeValue(sch.installmentCode),
    );
    if (!matchedInst) {
      conflicts.push({
        contractId: sch.contractId,
        contractCode: sch.contractCode,
        severity: 'warning',
        summary: `Đợt thu ${sch.installmentCode} trên hợp đồng ${sch.contractCode} không còn khớp mã trên Google Sheets. Ngày dự kiến thu của Lead (${sch.leadExpectedCollectionDate || 'chưa có'}) vẫn được bảo toàn.`,
      });
      return sch;
    }

    if (
      matchedInst.dueDate &&
      sch.originalPaymentDueDate &&
      matchedInst.dueDate !== sch.originalPaymentDueDate
    ) {
      conflicts.push({
        contractId: sch.contractId,
        contractCode: sch.contractCode,
        severity: 'warning',
        summary: `Google Sheets thay đổi hạn thanh toán gốc đợt ${sch.installmentCode} (${sch.originalPaymentDueDate} → ${matchedInst.dueDate}). Ngày dự báo của Lead (${sch.leadExpectedCollectionDate || 'giữ nguyên'}) được bảo toàn theo chính sách ưu tiên.`,
      });
      return {
        ...sch,
        originalPaymentDueDate: matchedInst.dueDate,
        // Giữ nguyên leadExpectedCollectionDate & effectiveForecastDate nếu Lead đã chủ động nhập!
        effectiveForecastDate: sch.leadExpectedCollectionDate
          ? sch.effectiveForecastDate
          : matchedInst.dueDate,
      };
    }
    return sch;
  });

  return {
    preservedProjects,
    preservedMemberships: [...existingMemberships],
    preservedTasks: [...existingTasks],
    preservedSchedules,
    conflicts,
  };
}

/**
 * Đảm bảo chỉ gửi thông báo có mục tiêu (Section 14):
 * - KHÔNG gửi thông báo tác nghiệp nhỏ (ví dụ đổi checklist, comment bình thường) cho Admin.
 * - Chỉ thông báo Admin khi sự kiện có ảnh hưởng tài chính / dòng tiền / trạng thái trọng yếu.
 */
export function shouldNotifyAdminForProjectEvent(
  eventKind:
    | 'collection_date_changed'
    | 'cashflow_risk'
    | 'missing_forecast_date'
    | 'project_on_hold'
    | 'project_waiting_acceptance'
    | 'payment_eligible'
    | 'sync_conflict'
    | 'invite_request'
    | 'task_comment'
    | 'task_checklist_toggle'
    | 'task_accepted',
): boolean {
  return ![
    'task_comment',
    'task_checklist_toggle',
    'task_accepted',
  ].includes(eventKind);
}

// ============================================================================
// 9. V3.0 PART 2: CONTRACT INTAKE (RETAINER & PROJECT), EXACT OWNER MATCH,
//    TEAM FORMATION GUARD & 13-WEEK MIN-BALANCE IMPACT CALCULATOR
// ============================================================================

export interface ExactOwnerMatchResult {
  matched: boolean;
  member: WorkspaceMemberRecord | null;
  matchBy: 'exact_email' | 'exact_full_name' | 'none';
  reason:
    | 'MATCHED'
    | 'EMPTY_OWNER'
    | 'NO_EXACT_MATCH'
    | 'AMBIGUOUS_DUPLICATE_NAME';
}

function normalizeExactText(raw?: string | null): string {
  return String(raw || '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLocaleLowerCase('vi-VN');
}

/**
 * Đối khớp CHÍNH XÁC trường "Người phụ trách" trên Google Sheets với tài khoản đang hoạt động:
 * - Chỉ khớp email chính xác hoặc họ tên đầy đủ chính xác (duy nhất 1 tài khoản ACTIVE).
 * - TUYỆT ĐỐI KHÔNG ghép gần đúng (fuzzy / substring / bỏ dấu).
 * - Nếu trống, không khớp hoặc trùng tên -> chuyển Admin xác nhận (`NEEDS_ADMIN_CONFIRMATION`).
 */
export function matchContractOwnerExactly(
  ownerText: string | undefined | null,
  members: readonly WorkspaceMemberRecord[],
): ExactOwnerMatchResult {
  const normOwner = normalizeExactText(ownerText);
  if (!normOwner) {
    return { matched: false, member: null, matchBy: 'none', reason: 'EMPTY_OWNER' };
  }

  const activeMembers = members.filter((m) => m.status === 'ACTIVE');

  // 1. Exact email match
  const emailMatches = activeMembers.filter(
    (m) => normalizeExactText(m.email) === normOwner,
  );
  if (emailMatches.length === 1) {
    return {
      matched: true,
      member: emailMatches[0],
      matchBy: 'exact_email',
      reason: 'MATCHED',
    };
  }

  // 2. Exact full name match (preserving Vietnamese diacritics — no fuzzy/partial match)
  const nameMatches = activeMembers.filter(
    (m) => normalizeExactText(m.displayName) === normOwner,
  );
  if (nameMatches.length === 1) {
    return {
      matched: true,
      member: nameMatches[0],
      matchBy: 'exact_full_name',
      reason: 'MATCHED',
    };
  }
  if (nameMatches.length > 1) {
    return {
      matched: false,
      member: null,
      matchBy: 'none',
      reason: 'AMBIGUOUS_DUPLICATE_NAME',
    };
  }

  return {
    matched: false,
    member: null,
    matchBy: 'none',
    reason: 'NO_EXACT_MATCH',
  };
}

export interface ContractIntakeSyncResult {
  projects: ProjectRecord[];
  newlyCreatedProjects: ProjectRecord[];
  pendingLeadInvites: ProjectRecord[];
  needsAdminConfirmation: ProjectRecord[];
}

/**
 * Đồng bộ hợp đồng từ Google Sheets vào danh sách hồ sơ triển khai (ÁP DỤNG CHO CẢ RETAINER VÀ PROJECT):
 * - Idempotent theo `contractId` (`proj_${contract.id}`): TUYỆT ĐỐI không tạo trùng hợp đồng sau nhiều lần đồng bộ.
 * - Dùng `matchContractOwnerExactly` để mời đúng Lead (`PENDING_LEAD_ACCEPTANCE`), hoặc chuyển Admin xác nhận (`NEEDS_ADMIN_CONFIRMATION`).
 * - Chính sách dự báo ngày thu mặc định cho mọi hợp đồng mới là `ADMIN_APPROVAL_REQUIRED`.
 */
export function reconcileContractsToIntakeProjects(params: {
  contracts: readonly ContractRecord[];
  existingProjects: readonly ProjectRecord[];
  members: readonly WorkspaceMemberRecord[];
  contractTypeOverrides?: readonly ContractTypeOverrideRecord[];
  actorUid?: string;
  nowISO?: string;
}): ContractIntakeSyncResult {
  const {
    contracts,
    existingProjects,
    members,
    contractTypeOverrides = [],
    actorUid = 'system-sync',
    nowISO = new Date().toISOString(),
  } = params;

  const byContractId = new Map<string, ProjectRecord>();
  for (const p of existingProjects) {
    if (!byContractId.has(p.contractId)) {
      byContractId.set(p.contractId, p);
    }
  }

  const newlyCreatedProjects: ProjectRecord[] = [];
  const pendingLeadInvites: ProjectRecord[] = [];
  const needsAdminConfirmation: ProjectRecord[] = [];

  for (const contract of contracts) {
    if (!isActiveRecord(contract)) continue;
    const normClass = classifyContractRecord(contract, undefined, contractTypeOverrides);
    const contractClass: 'RETAINER' | 'PROJECT' =
      normClass === 'RETAINER' ? 'RETAINER' : 'PROJECT';

    const existing = byContractId.get(contract.id);
    if (existing) {
      // Bảo toàn toàn bộ trạng thái Lead / chấp nhận / chính sách; chỉ đồng bộ metadata mới nhất từ Sheet
      byContractId.set(contract.id, {
        ...existing,
        contractCode: contract.code,
        contractClass: existing.contractClass ?? contractClass,
        customerName: contract.counterparty,
        title: contract.title || existing.title,
        department: contract.department || existing.department,
        driveFolderUrl: existing.driveFolderUrl || contract.folderUrl,
        matchedOwnerText: contract.owner || existing.matchedOwnerText,
      });
      continue;
    }

    const match = matchContractOwnerExactly(contract.owner, members);
    const created: ProjectRecord = {
      id: `proj_${contract.id}`,
      workspaceId: 'kna-main',
      contractId: contract.id,
      contractCode: contract.code,
      contractClass,
      entityId: contract.entityId,
      department: contract.department || 'Pháp lý',
      customerName: contract.counterparty,
      serviceName: contract.serviceDetail || contract.serviceGroup || contract.title,
      title: contract.title,
      status: 'PLANNING',
      startDate: contract.effectiveDate || nowISO.slice(0, 10),
      targetDeadline: contract.endDate || '',
      leadUid: null,
      leadEmail: null,
      leadName: null,
      leadAcceptanceStatus: match.matched
        ? 'PENDING_LEAD_ACCEPTANCE'
        : 'NEEDS_ADMIN_CONFIRMATION',
      invitedLeadUid: match.matched && match.member ? match.member.uid : null,
      invitedLeadEmail: match.matched && match.member ? match.member.email : null,
      invitedLeadName: match.matched && match.member ? match.member.displayName : null,
      matchedOwnerText: contract.owner || '',
      isLockedByAdmin: false,
      forecastUpdatePolicy: DEFAULT_COLLECTION_FORECAST_POLICY,
      clientAcceptanceStatus: 'NOT_STARTED',
      paymentEligibilityStatus: 'NOT_ELIGIBLE',
      driveFolderUrl: contract.folderUrl,
      notes:
        match.matched && match.member
          ? `Đồng bộ từ KNA_hop_dong (Người phụ trách: ${contract.owner}). Đang chờ ${match.member.displayName} xác nhận nhận phụ trách.`
          : `Đồng bộ từ KNA_hop_dong (Người phụ trách: "${contract.owner || 'Trống'}"). Chưa khớp chính xác tài khoản — chuyển Admin xác nhận Lead.`,
      createdByUid: actorUid,
      createdAt: nowISO,
      updatedAt: nowISO,
    };

    byContractId.set(contract.id, created);
    newlyCreatedProjects.push(created);
    if (created.leadAcceptanceStatus === 'PENDING_LEAD_ACCEPTANCE') {
      pendingLeadInvites.push(created);
    } else {
      needsAdminConfirmation.push(created);
    }
  }

  return {
    projects: Array.from(byContractId.values()),
    newlyCreatedProjects,
    pendingLeadInvites,
    needsAdminConfirmation,
  };
}

export interface ContractTeamCompliance {
  leadCount: number;
  assigneeCount: number;
  hasAcceptedLead: boolean;
  hasAtLeastOneAssignee: boolean;
  isCompliant: boolean;
  missingLabel: string | null;
}

/**
 * Quy tắc Section 4: Mỗi hợp đồng đang triển khai phải có đúng 1 Lead và ít nhất 1 chuyên viên pháp lý.
 */
export function evaluateContractTeamCompliance(
  project: ProjectRecord,
  memberships: readonly ProjectMembership[],
): ContractTeamCompliance {
  const active = memberships.filter((m) => m.projectId === project.id && m.active);
  const leadCount = active.filter((m) => m.role === 'PROJECT_LEAD').length;
  const assigneeCount = active.filter((m) => m.role === 'PROJECT_ASSIGNEE').length;
  const hasAcceptedLead =
    leadCount === 1 &&
    Boolean(project.leadUid) &&
    project.leadAcceptanceStatus !== 'PENDING_LEAD_ACCEPTANCE' &&
    project.leadAcceptanceStatus !== 'MISASSIGNED_REPORTED' &&
    project.leadAcceptanceStatus !== 'NEEDS_ADMIN_CONFIRMATION';
  const hasAtLeastOneAssignee = assigneeCount >= 1;
  const isCompliant = hasAcceptedLead && hasAtLeastOneAssignee;

  let missingLabel: string | null = null;
  if (!hasAcceptedLead) {
    missingLabel =
      project.leadAcceptanceStatus === 'PENDING_LEAD_ACCEPTANCE'
        ? 'Đang chờ Lead xác nhận nhận phụ trách'
        : project.leadAcceptanceStatus === 'MISASSIGNED_REPORTED'
          ? 'Đã báo giao nhầm — chờ Admin gán lại Lead'
          : 'Chưa xác nhận đúng 1 Lead phụ trách';
  } else if (!hasAtLeastOneAssignee) {
    missingLabel = 'Chưa có chuyên viên pháp lý (cần tối thiểu 1 người)';
  }

  return {
    leadCount,
    assigneeCount,
    hasAcceptedLead,
    hasAtLeastOneAssignee,
    isCompliant,
    missingLabel,
  };
}

/**
 * Kiểm tra xem thành viên hiện tại có được mời nhận phụ trách (Chờ tôi nhận) hợp đồng này không.
 */
export function isPendingLeadInvitationForMember(
  project: ProjectRecord,
  member?: Pick<WorkspaceMemberRecord, 'uid' | 'status'> | null,
): boolean {
  if (!member || member.status !== 'ACTIVE') return false;
  return (
    project.leadAcceptanceStatus === 'PENDING_LEAD_ACCEPTANCE' &&
    project.invitedLeadUid === member.uid
  );
}

/**
 * Quyền Lead thêm chuyên viên đã có tài khoản vào nhóm triển khai (Section 5):
 * - Chỉ Admin duy nhất HOẶC Lead đang phụ trách (và không bị Admin khóa) của đúng hợp đồng đó.
 * - Lead TUYỆT ĐỐI không được cấp vai trò hệ thống, không được đổi Lead, không được bật quyền xem tiền.
 */
export function canLeadManageProjectTeam(
  actor: WorkspaceMemberRecord | null | undefined,
  project: ProjectRecord,
  memberships: readonly ProjectMembership[],
): boolean {
  return canManageProjectTasks(actor, project, memberships);
}

export function buildLeadAddedAssigneeMemberships(params: {
  actor: WorkspaceMemberRecord;
  project: ProjectRecord;
  existingMemberships: readonly ProjectMembership[];
  workspaceMembers: readonly WorkspaceMemberRecord[];
  additions: ReadonlyArray<{ uid: string; workScopeNote?: string }>;
  nowISO?: string;
}):
  | { ok: true; createdOrUpdated: ProjectMembership[]; skippedCount: number }
  | { ok: false; code: string; message: string } {
  const {
    actor,
    project,
    existingMemberships,
    workspaceMembers,
    additions,
    nowISO = new Date().toISOString(),
  } = params;

  if (!canLeadManageProjectTeam(actor, project, existingMemberships)) {
    return {
      ok: false,
      code: 'FORBIDDEN_TEAM_FORMATION',
      message: 'Chỉ Lead phụ trách hợp đồng này hoặc Admin mới được thêm chuyên viên vào nhóm.',
    };
  }

  if (!additions || additions.length === 0) {
    return {
      ok: false,
      code: 'EMPTY_SELECTION',
      message: 'Vui lòng chọn ít nhất một thành viên đang hoạt động.',
    };
  }

  const createdOrUpdated: ProjectMembership[] = [];
  let skippedCount = 0;

  for (const item of additions) {
    const member = workspaceMembers.find(
      (m) => m.uid === item.uid && m.status === 'ACTIVE',
    );
    if (!member) {
      skippedCount += 1;
      continue;
    }
    // Không hạ cấp hoặc ghi đè Lead hiện tại thành Assignee
    if (project.leadUid && member.uid === project.leadUid) {
      skippedCount += 1;
      continue;
    }
    const existing = existingMemberships.find(
      (m) => m.projectId === project.id && m.uid === member.uid,
    );
    createdOrUpdated.push({
      id: `${project.id}__${member.uid}`,
      workspaceId: project.workspaceId,
      projectId: project.id,
      contractId: project.contractId,
      uid: member.uid,
      email: member.email,
      displayName: member.displayName,
      // HARD SECURITY BOUNDARY: Lead chỉ có thể gán PROJECT_ASSIGNEE và KHÔNG BAO GIỜ cấp quyền tài chính/hệ thống
      role: 'PROJECT_ASSIGNEE',
      workScopeNote: item.workScopeNote?.trim() || existing?.workScopeNote || undefined,
      canViewInstallmentAmounts: false,
      canViewContractTotal: false,
      active: true,
      assignedByUid: actor.uid,
      assignedByEmail: actor.email,
      assignedAt: existing?.assignedAt ?? nowISO,
      updatedAt: nowISO,
    });
  }

  if (createdOrUpdated.length === 0) {
    return {
      ok: false,
      code: 'NO_VALID_MEMBERS',
      message: 'Không có thành viên hợp lệ mới để thêm vào nhóm.',
    };
  }

  return { ok: true, createdOrUpdated, skippedCount };
}

/**
 * Pure transition: Chị X (invited Lead) bấm "Nhận phụ trách".
 */
export function acceptContractLeadInvitation(params: {
  actor: WorkspaceMemberRecord;
  project: ProjectRecord;
  nowISO?: string;
}):
  | {
      ok: true;
      updatedProject: ProjectRecord;
      leadMembership: ProjectMembership;
    }
  | { ok: false; code: string; message: string } {
  const { actor, project, nowISO = new Date().toISOString() } = params;
  if (!isPendingLeadInvitationForMember(project, actor)) {
    return {
      ok: false,
      code: 'NOT_INVITED_LEAD',
      message: 'Bạn không phải tài khoản đang được mời nhận phụ trách hợp đồng này.',
    };
  }

  const updatedProject: ProjectRecord = {
    ...project,
    leadUid: actor.uid,
    leadEmail: actor.email,
    leadName: actor.displayName,
    leadAcceptanceStatus: 'ACCEPTED',
    leadAcceptedAt: nowISO,
    status: project.status === 'PLANNING' ? 'IN_PROGRESS' : project.status,
    updatedAt: nowISO,
  };

  const leadMembership: ProjectMembership = {
    id: `${project.id}__${actor.uid}`,
    workspaceId: project.workspaceId,
    projectId: project.id,
    contractId: project.contractId,
    uid: actor.uid,
    email: actor.email,
    displayName: actor.displayName,
    role: 'PROJECT_LEAD',
    // Mặc định Lead không xem tiền hợp đồng trừ khi Admin bật riêng
    canViewInstallmentAmounts: false,
    canViewContractTotal: false,
    active: true,
    assignedByUid: project.createdByUid || actor.uid,
    assignedByEmail: ROOT_ADMIN_EMAIL,
    assignedAt: nowISO,
    updatedAt: nowISO,
  };

  return { ok: true, updatedProject, leadMembership };
}

/**
 * Pure transition: Chị X (invited Lead) bấm "Báo giao nhầm" -> chuyển về Admin xác nhận.
 */
export function reportContractLeadMisassigned(params: {
  actor: WorkspaceMemberRecord;
  project: ProjectRecord;
  reason: string;
  nowISO?: string;
}):
  | { ok: true; updatedProject: ProjectRecord }
  | { ok: false; code: string; message: string } {
  const { actor, project, reason, nowISO = new Date().toISOString() } = params;
  if (!isPendingLeadInvitationForMember(project, actor)) {
    return {
      ok: false,
      code: 'NOT_INVITED_LEAD',
      message: 'Bạn không phải tài khoản đang được mời nhận phụ trách hợp đồng này.',
    };
  }
  const cleanReason = reason.trim();
  if (cleanReason.length < 3) {
    return {
      ok: false,
      code: 'REASON_REQUIRED',
      message: 'Vui lòng nhập ngắn gọn lý do báo giao nhầm (tối thiểu 3 ký tự).',
    };
  }

  return {
    ok: true,
    updatedProject: {
      ...project,
      leadUid: null,
      leadEmail: null,
      leadName: null,
      invitedLeadUid: null,
      invitedLeadEmail: null,
      invitedLeadName: null,
      leadAcceptanceStatus: 'MISASSIGNED_REPORTED',
      leadMisassignedReason: cleanReason,
      leadMisassignedAt: nowISO,
      leadMisassignedByUid: actor.uid,
      updatedAt: nowISO,
    },
  };
}

export interface ForecastChangeMinBalanceImpact {
  changeId: string;
  oldDate: string;
  newDate: string;
  deltaDays: number | null;
  amount: number;
  oldForecastWeek: number | null;
  newForecastWeek: number | null;
  beforeMinBalanceVnd: number;
  beforeMinBalanceWeek: number | null;
  beforeMinBalanceLabel: string;
  afterMinBalanceVnd: number;
  afterMinBalanceWeek: number | null;
  afterMinBalanceLabel: string;
  minBalanceDeltaVnd: number;
  beforeNegativeWeeks: number;
  afterNegativeWeeks: number;
}

/**
 * Section 8 (V3.0): Tính chính xác tác động của một đề xuất đổi ngày dự kiến thu
 * đến SỐ DƯ THẤP NHẤT TRONG 13 TUẦN (trước và sau khi duyệt) cho màn hình Admin phê duyệt.
 */
export function computeForecastChangeMinBalanceImpact(params: {
  change: CollectionForecastChange;
  openingBalanceAmount: number;
  openingBalanceDate: string;
  startDateISO: string;
  contracts: ContractRecord[];
  expenses: ExpenseRecord[];
  transactions: TransactionRecord[];
  receiptAllocations?: ReceiptAllocationRecord[];
  bankAccounts: BankAccountRecord[];
  referenceDateISO: string;
  cutoffDateISO?: string;
  overdueAssessments?: OverdueReceivableAssessment[];
  collectionSchedules: readonly ContractCollectionSchedule[];
  reconciliationOverrides?: readonly ReconciliationAllocationOverride[];
  approvedReductions?: readonly ApprovedReceivableReduction[];
  investments?: InvestmentRecord[];
  investmentCashflows?: InvestmentCashflowEvent[];
}): ForecastChangeMinBalanceImpact {
  const {
    change,
    openingBalanceAmount,
    openingBalanceDate,
    startDateISO,
    contracts,
    expenses,
    transactions,
    receiptAllocations,
    bankAccounts,
    referenceDateISO,
    cutoffDateISO,
    overdueAssessments,
    collectionSchedules,
    reconciliationOverrides,
    approvedReductions,
    investments,
    investmentCashflows,
  } = params;

  const toForecastInputs = (
    list: readonly ContractCollectionSchedule[],
  ): ProjectForecastScheduleInput[] =>
    list.map((s) => ({
      contractId: s.contractId,
      installmentCode: s.installmentCode,
      effectiveForecastDate: s.effectiveForecastDate,
      originalPaymentDueDate: s.originalPaymentDueDate,
      leadExpectedCollectionDate: s.leadExpectedCollectionDate,
      certaintyLevel: s.certaintyLevel,
      pendingApprovalChangeId: s.pendingApprovalChangeId ?? null,
    }));

  const targetScheduleId = buildCollectionScheduleId(change.contractId, change.installmentCode);
  const existingTarget = collectionSchedules.find((s) => s.id === targetScheduleId);

  const beforeSchedules = collectionSchedules;
  const afterSchedules: ContractCollectionSchedule[] = existingTarget
    ? collectionSchedules.map((s) =>
        s.id === targetScheduleId
          ? {
              ...s,
              approvedCollectionDate: change.proposedNewDate,
              effectiveForecastDate: change.proposedNewDate,
              pendingApprovalChangeId: null,
              pendingProposedCollectionDate: null,
            }
          : s,
      )
    : [
        ...collectionSchedules,
        {
          id: targetScheduleId,
          workspaceId: change.workspaceId,
          projectId: change.projectId,
          contractId: change.contractId,
          contractCode: change.contractCode,
          entityId: change.entityId,
          installmentCode: change.installmentCode,
          installmentLabel: change.installmentCode,
          linkType: 'ACCEPTANCE',
          linkedTaskIds: [],
          linkedMilestoneIds: [],
          originalWorkDeadline: '',
          currentWorkDeadline: '',
          estimatedCompletionDate: '',
          actualCompletionDate: '',
          estimatedAcceptanceDate: '',
          actualAcceptanceDate: '',
          originalPaymentDueDate: change.previousEffectiveDate,
          leadExpectedCollectionDate: change.proposedNewDate,
          approvedCollectionDate: change.proposedNewDate,
          effectiveForecastDate: change.proposedNewDate,
          actualReceiptDate: '',
          clientAcceptanceStatus: 'NOT_STARTED',
          paymentEligibilityStatus: 'NOT_ELIGIBLE',
          certaintyLevel: 'MEDIUM',
          updatedByUid: change.actorUid,
          updatedByEmail: change.actorEmail,
          updatedAt: change.createdAt,
        },
      ];

  const commonParams = {
    openingBalanceAmount,
    openingBalanceDate,
    startDateISO,
    entityFilter: 'ALL',
    contracts,
    expenses,
    transactions,
    receiptAllocations,
    bankAccounts,
    referenceDateISO,
    cutoffDateISO,
    overdueAssessments,
    reconciliationOverrides,
    approvedReductions,
    investments,
    investmentCashflows,
  };

  const beforeForecast = compute13WeekForecast({
    ...commonParams,
    projectCollectionSchedules: toForecastInputs(beforeSchedules),
  });
  const afterForecast = compute13WeekForecast({
    ...commonParams,
    projectCollectionSchedules: toForecastInputs(afterSchedules),
  });

  const beforeBuckets = beforeForecast.buckets;
  const afterBuckets = afterForecast.buckets;

  const beforeMinWeekObj =
    beforeBuckets.length > 0
      ? beforeBuckets.reduce(
          (minW, w) => (w.closingBalance < minW.closingBalance ? w : minW),
          beforeBuckets[0],
        )
      : null;
  const afterMinWeekObj =
    afterBuckets.length > 0
      ? afterBuckets.reduce(
          (minW, w) => (w.closingBalance < minW.closingBalance ? w : minW),
          afterBuckets[0],
        )
      : null;

  const beforeMin = beforeMinWeekObj
    ? beforeMinWeekObj.closingBalance
    : beforeForecast.effectiveOpeningBalance;
  const afterMin = afterMinWeekObj
    ? afterMinWeekObj.closingBalance
    : afterForecast.effectiveOpeningBalance;

  return {
    changeId: change.id,
    oldDate: change.previousEffectiveDate,
    newDate: change.proposedNewDate,
    deltaDays: change.deltaDays,
    amount: change.remainingReceivableAmount,
    oldForecastWeek: change.oldForecastWeek,
    newForecastWeek: change.newForecastWeek,
    beforeMinBalanceVnd: beforeMin,
    beforeMinBalanceWeek: beforeMinWeekObj ? beforeMinWeekObj.weekIndex : null,
    beforeMinBalanceLabel: beforeMinWeekObj
      ? `Tuần ${beforeMinWeekObj.weekIndex} (${beforeMinWeekObj.startDate})`
      : '—',
    afterMinBalanceVnd: afterMin,
    afterMinBalanceWeek: afterMinWeekObj ? afterMinWeekObj.weekIndex : null,
    afterMinBalanceLabel: afterMinWeekObj
      ? `Tuần ${afterMinWeekObj.weekIndex} (${afterMinWeekObj.startDate})`
      : '—',
    minBalanceDeltaVnd: afterMin - beforeMin,
    beforeNegativeWeeks: beforeBuckets.filter((w) => w.closingBalance < 0).length,
    afterNegativeWeeks: afterBuckets.filter((w) => w.closingBalance < 0).length,
  };
}

export interface ForecastPolicyMigrationCandidate {
  projectId: string;
  contractCode: string;
  customerName: string;
  currentPolicy: CollectionForecastPolicy;
  targetPolicy: 'ADMIN_APPROVAL_REQUIRED';
  actionRequired: 'MIGRATE_TO_DEFAULT' | 'KEEP_EXPLICIT_EXCEPTION';
}

export interface ForecastPolicyMigrationPlan {
  generatedAtISO: string;
  totalProjectsScanned: number;
  alreadyCompliantCount: number;
  candidatesToMigrate: ForecastPolicyMigrationCandidate[];
  checklistSteps: string[];
  mutatedProduction: false;
}

/**
 * V3.1.1 Section 9 — Lập kế hoạch migration chính sách Lead đề xuất -> Root Admin phê duyệt
 * một cách có kiểm soát (chỉ đọc & lập danh sách đối tượng cần chuyển, TUYỆT ĐỐI không tự ghi Production).
 */
export function buildForecastPolicyMigrationPlan(
  projects: readonly ProjectRecord[],
  nowISO: string = new Date().toISOString(),
): ForecastPolicyMigrationPlan {
  const candidatesToMigrate: ForecastPolicyMigrationCandidate[] = [];
  let alreadyCompliantCount = 0;

  for (const project of projects) {
    if (project.forecastUpdatePolicy === 'ADMIN_APPROVAL_REQUIRED') {
      alreadyCompliantCount += 1;
      continue;
    }
    candidatesToMigrate.push({
      projectId: project.id,
      contractCode: project.contractCode,
      customerName: project.customerName,
      currentPolicy: project.forecastUpdatePolicy || 'DIRECT_UPDATE_WITH_NOTIFICATION',
      targetPolicy: 'ADMIN_APPROVAL_REQUIRED',
      actionRequired: 'MIGRATE_TO_DEFAULT',
    });
  }

  return {
    generatedAtISO: nowISO,
    totalProjectsScanned: projects.length,
    alreadyCompliantCount,
    candidatesToMigrate,
    checklistSteps: [
      '1. Chụp snapshot Firestore collection projects (trường forecastUpdatePolicy & updatedAt) trước khi chạy.',
      '2. Rà soát danh sách hợp đồng đang đặt DIRECT_UPDATE_WITH_NOTIFICATION cùng Root Admin (baophamgia.work@gmail.com).',
      '3. Đánh dấu rõ các hợp đồng cần giữ ngoại lệ (nếu có); phần còn lại cập nhật có kiểm soát sang ADMIN_APPROVAL_REQUIRED.',
      '4. Ghi nhật ký kiểm toán (audit_logs) cho từng hợp đồng chuyển đổi và lưu tệp rollback JSON.',
      '5. Kiểm tra xác nhận: Lead không thể tự đẩy thay đổi vào Forecast 13 tuần cho các hợp đồng mặc định.',
    ],
    mutatedProduction: false,
  };
}

export { ROOT_ADMIN_EMAIL };

