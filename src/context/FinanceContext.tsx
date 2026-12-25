import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  BOOTSTRAP_ADMIN_EMAIL,
  buildInitialDemoBusinessKeys,
  DASHBOARD_PRESETS,
  DEMO_ALLOWED_EMAILS,
  DEMO_AUDIT_LOGS,
  DEMO_BANK_ACCOUNTS,
  DEMO_BANK_STATEMENT_CHECKPOINTS,
  DEMO_CONTRACTS,
  DEMO_EXPENSES,
  DEMO_FEEDBACK,
  DEMO_INVESTMENTS,
  DEMO_INVESTMENT_CASHFLOWS,
  DEMO_OVERDUE_ASSESSMENTS,
  DEMO_RECEIPT_ALLOCATIONS,
  DEMO_REFERENCE_DATE,
  DEMO_SYNC_BATCHES,
  DEMO_TRANSACTIONS,
  DEMO_USERS,
  DEMO_WORKSPACE,
} from '../domain/demoData.ts';
import {
  isBootstrapAdminEmail,
  validateAdminAllowlistMutation,
} from '../domain/accessControl.ts';
import {
  analyzeReceiptAllocations,
  buildBankStatementCheckpointId,
  buildBusinessKeyDocId,
  buildEmailDocId,
  buildOverdueAssessmentKey,
  detectSuspectedDuplicates,
  evaluateDataFreshness,
  getVietnamTodayISO,
  isDateWithinActiveUnlockWindow,
  isSheetManagedRecord,
  isValidCalendarDate,
  normalizeCodeValue,
  normalizeEmail,
} from '../domain/engine.ts';
import {
  attachUnpublishedSyncNotice,
  computeReportAggregateSnapshot,
} from '../domain/reportAggregation.ts';
import {
  classifySyncError,
  computeNextSyncBackoff,
  deriveFourSyncIndicators,
  SyncHttpError,
  type FourSyncIndicators,
} from '../domain/syncReliability.ts';
import {
  computeCfoMasterAnalytics,
  createEmptyCfoExtensionBundle,
  DEMO_CFO_EXTENSIONS,
  type CfoMasterAnalyticsResult,
  type CfoSheetExtensionBundle,
} from '../domain/cfoExtensions.ts';
import {
  DEFAULT_IDLE_CASH_POLICY,
  type DynamicBufferWeeksOption,
  type IdleCashPolicyConfig,
  type InvestmentAssetLiquidityTier,
  type InvestmentHorizonWeeks,
} from '../domain/idleCashEngine.ts';
import type { NineTabReadOnlyBundle } from '../domain/financialOverview.ts';
import type { SheetSyncPlan } from '../domain/syncPlan.ts';
import type {
  AllowedEmailRecord,
  AuditLogAction,
  AuditLogRecord,
  BankAccountRecord,
  BankStatementCheckpoint,
  BusinessKeyRecord,
  CashflowDirection,
  CashflowGroup,
  CollectionCompletenessEntry,
  ContractRecord,
  DashboardPresetId,
  DashboardWidgetConfig,
  DataFreshnessInfo,
  ExpenseRecord,
  FeedbackCategory,
  FeedbackItem,
  FeedbackStatus,
  InvestmentCashflowEvent,
  InvestmentCashflowEventType,
  InvestmentCashflowHandling,
  InvestmentMaturityAction,
  InvestmentRecord,
  OverdueOutcomeType,
  OverdueReceivableAssessment,
  PaginatedLedgerCollection,
  ReceiptAllocationAnalysis,
  ReceiptAllocationRecord,
  ReportAggregateSnapshot,
  ServerSyncCapabilities,
  SheetRowValidationIssue,
  SheetTabGidMap,
  SuspectedDuplicateGroup,
  SyncBatchRecord,
  SyncStateRecord,
  SyncTriggerSource,
  TabDataQualityReport,
  TransactionRecord,
  UnpublishedSnapshotNotice,
  UserDashboardLayout,
  UserProfile,
  WorkspaceConfig,
} from '../domain/types.ts';
import {
  clearSheetsAccessToken,
  getCurrentFirebaseIdToken,
  getSheetsAccessToken,
  signInWithGoogleWorkspace,
  signOutGoogleWorkspace,
  subscribeAuthState,
  testFirestoreConnection,
} from '../lib/firebase.ts';
import {
  acquireLiveSyncLease,
  appendLiveAuditLog,
  appendLiveIamAuditLog,
  applyPreparedSyncPlanToFirestore,
  commitLiveSyncPublish,
  deleteLiveAllowedEmail,
  deleteLiveBankStatementCheckpoint,
  deleteLiveInvestment,
  deleteLiveInvestmentCashflow,
  deleteLiveOverdueAssessment,
  ensureLiveUserAndWorkspace,
  ensureLiveWorkspaceMemberBootstrap,
  fetchAllLiveLedgersPaginated,
  fetchLiveInvitationById,
  fetchSelfAccessRequests,
  LEDGER_COLLECTION_LABELS,
  markLiveNotificationRead,
  recordLiveSyncFailureOrPartial,
  saveLiveAccessRequest,
  saveLiveAllowedEmail,
  saveLiveApprovalPolicy,
  saveLiveApprovalRequest,
  saveLiveBankStatementCheckpoint,
  saveLiveCfoExtensions,
  saveLiveDashboardLayout,
  saveLiveExpenseWithBusinessKey,
  saveLiveFeedback,
  saveLiveInvestment,
  saveLiveInvestmentCashflow,
  saveLiveInvitation,
  saveLiveNotification,
  saveLiveOverdueAssessment,
  saveLiveReportAggregate,
  saveLiveTransaction,
  saveLiveWorkspaceConfig,
  saveLiveWorkspaceMember,
  subscribeLiveSessionAccess,
  subscribeLiveV22IamStreams,
  subscribeLiveWorkspaceStreams,
  updateLiveTransactionConfirmation,
} from '../lib/firestoreStore.ts';
import {
  buildDefaultKnaApprovalPolicies,
  buildDemoV22AccessRequests,
  buildDemoV22ApprovalRequests,
  buildDemoV22AuditLogs,
  buildDemoV22Members,
  buildDemoV22Notifications,
  evaluateEffectivePermissions,
  generateDisplayApprovalCode,
  generateOneTimeInviteToken,
  hashInvitationToken,
  hasModuleActionPermission,
  isDesignatedRootAdminEmail,
  isLegacyRemovedAdminEmail,
  processApprovalDecision,
  PRODUCTION_DOMAIN_URL,
  resolveMatchingApprovalPolicy,
  reviseApprovalRequestContent,
  sanitizeAuditPayload,
  validateAccessRequestSubmission,
  validateInvitationAcceptance,
  validateMemberGovernanceAction,
  type AccessRequestRecord,
  type ApprovalPolicyRecord,
  type ApprovalRequestGroup,
  type ApprovalRequestRecord,
  type ApprovalRequestType,
  type EffectiveMemberPermissions,
  type IamActionId,
  type IamAuditActionType,
  type IamAuditLogRecord,
  type IamModuleId,
  type IamNotificationRecord,
  type IamRoleId,
  type MemberInvitationRecord,
  type MemberStatus,
  type PermissionOverrideEntry,
  type WorkspaceMemberRecord,
} from '../domain/iamV22.ts';
import {
  buildDocIdFromKnaRowId,
  generateImmutableKnaRowId,
} from '../lib/googleSheetsSync.ts';
import {
  appendExpenseRowToGoogleSheet,
  appendInvestmentRowToGoogleSheet,
  type SheetAppendResult,
} from '../lib/googleSheetsQuickAppend.ts';
import {
  buildExpenseSheetRowForHeaders,
  buildInvestmentSheetRowForHeaders,
  sanitizeCodeToken,
  type QuickEntryMode,
  type QuickExpenseDraft,
  type QuickInvestmentDraft,
} from '../domain/quickEntryParser.ts';
import {
  getDefaultActiveEntryMonthKey,
  getMonthDateRange,
  isDateBlockedByPeriodClose,
  shiftMonthKey,
} from '../domain/managementReportEngine.ts';
import type { SerializedLiveSheetPayload } from '../server/syncOrchestrator.ts';

export type AppMode = 'demo' | 'live';

export type MainTabId =
  | 'dashboard'
  | 'archive'
  | 'investments'
  | 'forecast'
  | 'reports'
  | 'approvals'
  | 'workspace'
  | 'feedback'
  | 'admin';

export type ArchiveSubTab = 'contracts' | 'receipts' | 'expenses' | 'reconciliation';

export interface NavigationReturnContext {
  fromTab: MainTabId;
  fromLabel: string;
  note: string;
}

export interface ArchiveDrilldown {
  subTab: ArchiveSubTab;
  search?: string;
  onlyNeedsAttention?: boolean;
  returnContext?: NavigationReturnContext;
}

export interface ToastNotice {
  id: string;
  tone: 'success' | 'error' | 'info';
  message: string;
}

export interface QuickEntrySaveResult<T> {
  record: T;
  sheetResult: SheetAppendResult;
  createdCashflowEvent?: InvestmentCashflowEvent;
}

interface DemoPersistedSnapshot {
  workspace: WorkspaceConfig;
  contracts: ContractRecord[];
  expenses: ExpenseRecord[];
  bankAccounts: BankAccountRecord[];
  bankStatementCheckpoints: BankStatementCheckpoint[];
  transactions: TransactionRecord[];
  receiptAllocations: ReceiptAllocationRecord[];
  investments: InvestmentRecord[];
  investmentCashflows: InvestmentCashflowEvent[];
  overdueAssessments: OverdueReceivableAssessment[];
  auditLogs: AuditLogRecord[];
  feedbackItems: FeedbackItem[];
  allowedEmails: AllowedEmailRecord[];
  syncBatches: SyncBatchRecord[];
  businessKeys: BusinessKeyRecord[];
  users: UserProfile[];
  activeDemoUid: string;
  dashboardLayouts: Record<string, UserDashboardLayout>;
  v22Members?: WorkspaceMemberRecord[];
  v22Invitations?: MemberInvitationRecord[];
  v22AccessRequests?: AccessRequestRecord[];
  v22ApprovalRequests?: ApprovalRequestRecord[];
  v22ApprovalPolicies?: ApprovalPolicyRecord[];
  v22Notifications?: IamNotificationRecord[];
  v22AuditLogs?: IamAuditLogRecord[];
}

const DEMO_STORAGE_KEY = 'kna_finance_hub_v3_demo_snapshot';
const MODE_STORAGE_KEY = 'kna_finance_hub_mode_v1';
const FILTERS_STORAGE_KEY = 'kna_finance_hub_filters_v1';
const CFO_SAFETY_BUFFER_STORAGE_KEY = 'kna_finance_hub_cfo_safety_buffers_v1';
const IDLE_CASH_POLICY_STORAGE_KEY = 'kna_finance_hub_idle_cash_policy_v1';

interface StoredIdleCashPolicySlice {
  horizonWeeks: InvestmentHorizonWeeks;
  assetLiquidityTier: InvestmentAssetLiquidityTier;
  dynamicBufferWeeks: DynamicBufferWeeksOption;
}

function loadCfoSafetyBuffers(): Record<string, number> {
  try {
    const raw = window.localStorage.getItem(CFO_SAFETY_BUFFER_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const clean: Record<string, number> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === 'number' && Number.isFinite(v) && v >= 0) {
        clean[k] = Math.round(v);
      }
    }
    return clean;
  } catch {
    return {};
  }
}

function loadIdleCashPolicyMap(): Record<string, StoredIdleCashPolicySlice> {
  try {
    const raw = window.localStorage.getItem(IDLE_CASH_POLICY_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, Partial<StoredIdleCashPolicySlice>>;
    const clean: Record<string, StoredIdleCashPolicySlice> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (!v || typeof v !== 'object') continue;
      const horizonWeeks: InvestmentHorizonWeeks =
        v.horizonWeeks === 4 || v.horizonWeeks === 8 || v.horizonWeeks === 13
          ? v.horizonWeeks
          : DEFAULT_IDLE_CASH_POLICY.horizonWeeks;
      const assetLiquidityTier: InvestmentAssetLiquidityTier =
        v.assetLiquidityTier === 'liquid_t0' ||
        v.assetLiquidityTier === 'short_term_1m' ||
        v.assetLiquidityTier === 'locked_term_3m'
          ? v.assetLiquidityTier
          : DEFAULT_IDLE_CASH_POLICY.assetLiquidityTier;
      const dynamicBufferWeeks: DynamicBufferWeeksOption =
        v.dynamicBufferWeeks === 2 ||
        v.dynamicBufferWeeks === 4 ||
        v.dynamicBufferWeeks === 6 ||
        v.dynamicBufferWeeks === 8
          ? v.dynamicBufferWeeks
          : DEFAULT_IDLE_CASH_POLICY.dynamicBufferWeeks;
      clean[k] = { horizonWeeks, assetLiquidityTier, dynamicBufferWeeks };
    }
    return clean;
  } catch {
    return {};
  }
}

function loadInitialMode(): AppMode {
  try {
    const saved = window.localStorage.getItem(MODE_STORAGE_KEY);
    if (saved === 'live' || saved === 'demo') return saved;
  } catch {
    // ignore storage errors
  }
  return 'demo';
}

function loadInitialFilters(): {
  entityFilter: string;
  cutoffDateOverride: string | null;
  selectedYearOverride: number | null;
} {
  try {
    const raw = window.sessionStorage.getItem(FILTERS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as {
        entityFilter?: string;
        cutoffDateOverride?: string | null;
        selectedYearOverride?: number | null;
      };
      return {
        entityFilter:
          typeof parsed.entityFilter === 'string' && parsed.entityFilter.trim()
            ? parsed.entityFilter.trim()
            : 'ALL',
        cutoffDateOverride:
          typeof parsed.cutoffDateOverride === 'string' && isValidCalendarDate(parsed.cutoffDateOverride)
            ? parsed.cutoffDateOverride
            : null,
        selectedYearOverride:
          typeof parsed.selectedYearOverride === 'number' &&
          parsed.selectedYearOverride >= 2020 &&
          parsed.selectedYearOverride <= 2035
            ? parsed.selectedYearOverride
            : null,
      };
    }
  } catch {
    // ignore storage errors
  }
  return { entityFilter: 'ALL', cutoffDateOverride: null, selectedYearOverride: null };
}

const UNAUTHENTICATED_LIVE_USER: UserProfile = {
  uid: '',
  email: '',
  displayName: 'Chưa xác thực',
  role: 'department',
  entityScopes: [],
  departmentScopes: [],
  canExportMaster: false,
  active: false,
};

const EMPTY_LIVE_WORKSPACE: WorkspaceConfig = {
  id: 'kna-main',
  name: 'K Capital · KNA Group',
  openingBalanceDate: '2026-01-01',
  openingBalanceAmount: 0,
  closedThroughDate: '',
  recurringDateConvention: 'last_friday_of_month',
  periodUnlockWindow: null,
  lastSheetsSyncAt: '',
  masterTabTitle: 'KNA_Master_Output',
  masterSheetUrl: '',
  liveSheetUrl: '',
  autoSyncEnabled: false,
  autoSyncIntervalSec: 30,
  sheetSyncVersion: 0,
  sheetTabNames: {
    contracts: 'Danh mục hợp đồng',
    receipts: 'Tiền thực nhận',
    expenses: 'Chi phí',
    transactions: 'Giao dịch thu chi',
    investments: 'Đầu tư tài chính',
  },
  entities: [],
  driveLinks: {
    accounting: { label: 'Kế toán', url: '' },
    department: { label: 'Phòng ban', url: '' },
    finance: { label: 'Tài chính', url: '' },
    shared_fund: { label: 'Quỹ chung', url: '' },
  },
  updatedAt: '',
};

function createInitialCompleteness(
  isLoading: boolean,
): Record<PaginatedLedgerCollection, CollectionCompletenessEntry> {
  const keys: PaginatedLedgerCollection[] = [
    'contracts',
    'receipt_allocations',
    'expenses',
    'transactions',
    'investments',
  ];
  const map = {} as Record<PaginatedLedgerCollection, CollectionCompletenessEntry>;
  for (const k of keys) {
    map[k] = {
      collection: k,
      label: LEDGER_COLLECTION_LABELS[k],
      serverCount: null,
      loadedCount: 0,
      pagesFetched: 0,
      isLoading,
      isComplete: !isLoading,
    };
  }
  return map;
}

async function computeAggregateViaBackendOrFallback(params: {
  workspace: WorkspaceConfig;
  contracts: ContractRecord[];
  expenses: ExpenseRecord[];
  bankAccounts: BankAccountRecord[];
  transactions: TransactionRecord[];
  receiptAllocations: ReceiptAllocationRecord[];
  investments: InvestmentRecord[];
  referenceDateISO: string;
  syncVersion: number;
  sourceSpreadsheetTitle?: string;
  tabReports?: TabDataQualityReport[];
  validationIssues?: SheetRowValidationIssue[];
  unpublishedSync?: UnpublishedSnapshotNotice;
}): Promise<ReportAggregateSnapshot> {
  try {
    const res = await fetch('/api/reports/aggregate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });
    if (res.ok) {
      const json = (await res.json()) as { ok?: boolean; aggregate?: ReportAggregateSnapshot };
      if (json.ok && json.aggregate) {
        return json.aggregate;
      }
    }
  } catch (err) {
    console.warn('Fallback tổng hợp phía trình duyệt do không gọi được /api/reports/aggregate:', err);
  }
  return computeReportAggregateSnapshot({
    ...params,
    computedBy: 'client_fallback',
  });
}

function buildDefaultLayout(uid: string, preset: Exclude<DashboardPresetId, 'custom'> = 'executive'): UserDashboardLayout {
  return {
    uid,
    activePreset: preset,
    widgets: DASHBOARD_PRESETS[preset].widgets.map((w) => ({ ...w })),
    updatedAt: new Date().toISOString(),
  };
}

function loadInitialDemoSnapshot(): DemoPersistedSnapshot {
  try {
    const raw = window.localStorage.getItem(DEMO_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as DemoPersistedSnapshot;
      if (
        parsed?.workspace?.id &&
        Array.isArray(parsed.contracts) &&
        Array.isArray(parsed.investments) &&
        Array.isArray(parsed.receiptAllocations)
      ) {
        return {
          ...parsed,
          workspace: {
            ...parsed.workspace,
            recurringDateConvention:
              parsed.workspace.recurringDateConvention ?? 'last_friday_of_month',
            periodUnlockWindow: parsed.workspace.periodUnlockWindow ?? null,
          },
          bankStatementCheckpoints: Array.isArray(parsed.bankStatementCheckpoints)
            ? parsed.bankStatementCheckpoints
            : structuredClone(DEMO_BANK_STATEMENT_CHECKPOINTS),
          investmentCashflows: Array.isArray(parsed.investmentCashflows)
            ? parsed.investmentCashflows
            : structuredClone(DEMO_INVESTMENT_CASHFLOWS),
          overdueAssessments: Array.isArray(parsed.overdueAssessments)
            ? parsed.overdueAssessments
            : structuredClone(DEMO_OVERDUE_ASSESSMENTS),
          auditLogs: Array.isArray(parsed.auditLogs)
            ? parsed.auditLogs
            : structuredClone(DEMO_AUDIT_LOGS),
          // Bảo đảm không bao giờ hiển thị lịch sử mẫu giả mạo source='live_sheet'
          syncBatches: Array.isArray(parsed.syncBatches)
            ? parsed.syncBatches.map((b) =>
                b.source === 'live_sheet'
                  ? {
                      ...b,
                      source: 'demo_sample' as const,
                      summary:
                        b.summary?.includes('mẫu')
                          ? b.summary
                          : 'Khởi tạo bộ dữ liệu mẫu minh họa (không phải dữ liệu đồng bộ từ Google Sheet thực).',
                    }
                  : b,
              )
            : structuredClone(DEMO_SYNC_BATCHES),
          // Bảo đảm không bao giờ giữ đặc quyền của tài khoản cũ trong snapshot localStorage cũ
          allowedEmails: Array.isArray(parsed.allowedEmails)
            ? parsed.allowedEmails.filter((item) => !isLegacyRemovedAdminEmail(item.email))
            : structuredClone(DEMO_ALLOWED_EMAILS),
          users: Array.isArray(parsed.users)
            ? parsed.users.some((u) => isLegacyRemovedAdminEmail(u.email)) || parsed.users.length < 7
              ? structuredClone(DEMO_USERS)
              : parsed.users
            : structuredClone(DEMO_USERS),
          v22Members: Array.isArray(parsed.v22Members) && parsed.v22Members.length > 0
            ? parsed.v22Members.filter((m) => !isLegacyRemovedAdminEmail(m.email))
            : buildDemoV22Members(),
          v22Invitations: Array.isArray(parsed.v22Invitations) ? parsed.v22Invitations : [],
          v22AccessRequests: Array.isArray(parsed.v22AccessRequests)
            ? parsed.v22AccessRequests
            : buildDemoV22AccessRequests(),
          v22ApprovalRequests: Array.isArray(parsed.v22ApprovalRequests)
            ? parsed.v22ApprovalRequests
            : buildDemoV22ApprovalRequests(),
          v22ApprovalPolicies:
            Array.isArray(parsed.v22ApprovalPolicies) && parsed.v22ApprovalPolicies.length > 0
              ? parsed.v22ApprovalPolicies
              : buildDefaultKnaApprovalPolicies(),
          v22Notifications: Array.isArray(parsed.v22Notifications)
            ? parsed.v22Notifications
            : buildDemoV22Notifications(),
          v22AuditLogs: Array.isArray(parsed.v22AuditLogs)
            ? parsed.v22AuditLogs
            : buildDemoV22AuditLogs(),
        };
      }
    }
  } catch {
    // Ignore invalid storage
  }
  return {
    workspace: structuredClone(DEMO_WORKSPACE),
    contracts: structuredClone(DEMO_CONTRACTS),
    expenses: structuredClone(DEMO_EXPENSES),
    bankAccounts: structuredClone(DEMO_BANK_ACCOUNTS),
    bankStatementCheckpoints: structuredClone(DEMO_BANK_STATEMENT_CHECKPOINTS),
    transactions: structuredClone(DEMO_TRANSACTIONS),
    receiptAllocations: structuredClone(DEMO_RECEIPT_ALLOCATIONS),
    investments: structuredClone(DEMO_INVESTMENTS),
    investmentCashflows: structuredClone(DEMO_INVESTMENT_CASHFLOWS),
    overdueAssessments: structuredClone(DEMO_OVERDUE_ASSESSMENTS),
    auditLogs: structuredClone(DEMO_AUDIT_LOGS),
    feedbackItems: structuredClone(DEMO_FEEDBACK),
    allowedEmails: structuredClone(DEMO_ALLOWED_EMAILS),
    syncBatches: structuredClone(DEMO_SYNC_BATCHES),
    businessKeys: buildInitialDemoBusinessKeys(),
    users: structuredClone(DEMO_USERS),
    activeDemoUid: DEMO_USERS[0].uid,
    dashboardLayouts: {
      [DEMO_USERS[0].uid]: buildDefaultLayout(DEMO_USERS[0].uid, 'executive'),
    },
    v22Members: buildDemoV22Members(),
    v22Invitations: [],
    v22AccessRequests: buildDemoV22AccessRequests(),
    v22ApprovalRequests: buildDemoV22ApprovalRequests(),
    v22ApprovalPolicies: buildDefaultKnaApprovalPolicies(),
    v22Notifications: buildDemoV22Notifications(),
    v22AuditLogs: buildDemoV22AuditLogs(),
  };
}

interface FinanceContextValue {
  mode: AppMode;
  setMode: (mode: AppMode, options?: { skipConfirm?: boolean }) => void;
  pendingDemoSwitchConfirm: boolean;
  confirmSwitchToDemo: () => void;
  cancelSwitchToDemo: () => void;
  activeTab: MainTabId;
  setActiveTab: (tab: MainTabId) => void;
  archiveDrilldown: ArchiveDrilldown | null;
  openArchiveView: (drilldown: ArchiveDrilldown) => void;
  clearArchiveDrilldown: () => void;
  navigationReturnContext: NavigationReturnContext | null;
  clearNavigationReturnContext: () => void;
  returnToPreviousContext: () => void;
  pendingOverdueAssessmentKey: string | null;
  openForecastOverdueEvaluation: (
    assessmentKey: string,
    returnContext?: NavigationReturnContext,
  ) => void;
  clearPendingOverdueAssessmentKey: () => void;
  authReady: boolean;
  isLiveSignedIn: boolean;
  isLiveAuthorized: boolean;
  isLiveUnconfigured: boolean;
  liveAuthEmail: string | null;
  accessDeniedReason: string | null;
  sheetsTokenAvailable: boolean;
  isSyncingSheet: boolean;
  lastSyncError: string | null;
  lastSyncWarnings: string[];
  referenceDateISO: string;
  cutoffDateISO: string;
  isCustomCutoff: boolean;
  setCutoffDateISO: (dateISO: string) => void;
  resetCutoffDate: () => void;
  selectedYear: number;
  setSelectedYear: (year: number) => void;
  entityFilter: string;
  setEntityFilter: (entityId: string) => void;
  dataFreshness: DataFreshnessInfo;
  workspace: WorkspaceConfig;
  currentUser: UserProfile;
  users: UserProfile[];
  allowedEmails: AllowedEmailRecord[];
  contracts: ContractRecord[];
  expenses: ExpenseRecord[];
  bankAccounts: BankAccountRecord[];
  bankStatementCheckpoints: BankStatementCheckpoint[];
  transactions: TransactionRecord[];
  receiptAllocations: ReceiptAllocationRecord[];
  allocationAnalysis: ReceiptAllocationAnalysis;
  investments: InvestmentRecord[];
  investmentCashflows: InvestmentCashflowEvent[];
  overdueAssessments: OverdueReceivableAssessment[];
  auditLogs: AuditLogRecord[];
  feedbackItems: FeedbackItem[];
  syncBatches: SyncBatchRecord[];
  syncState: SyncStateRecord | null;
  syncIndicators: FourSyncIndicators;
  serverSyncCapabilities: ServerSyncCapabilities | null;
  nextScheduledPollAt: string | null;
  suspectedDuplicates: SuspectedDuplicateGroup[];
  reportAggregate: ReportAggregateSnapshot;
  collectionCompleteness: Record<PaginatedLedgerCollection, CollectionCompletenessEntry>;
  isLoadingLedgers: boolean;
  isDatasetComplete: boolean;
  dashboardLayout: UserDashboardLayout;
  toasts: ToastNotice[];
  dismissToast: (id: string) => void;
  notify: (tone: ToastNotice['tone'], message: string) => void;
  switchDemoUser: (uid: string) => void;
  resetDemoData: () => void;
  signInGoogle: () => Promise<void>;
  signOutGoogle: () => Promise<void>;
  cfoExtensions: CfoSheetExtensionBundle;
  cfoAnalytics: CfoMasterAnalyticsResult;
  cfoSafetyBufferAmount: number | null;
  setCfoSafetyBufferAmount: (amount: number | null) => void;
  idleCashPolicy: IdleCashPolicyConfig;
  updateIdleCashPolicy: (patch: Partial<IdleCashPolicyConfig>) => void;
  isSyncingCfoExtensions: boolean;
  syncCfoExtensionsNow: (silent?: boolean) => Promise<void>;
  nineTabBundle: NineTabReadOnlyBundle | null;
  isSyncingNineTab: boolean;
  nineTabSyncError: string | null;
  syncNineTabFinancialOverviewNow: (silent?: boolean) => Promise<void>;
  reloadFullLiveLedgers: (silent?: boolean) => Promise<void>;
  refreshServerSyncCapabilities: () => Promise<void>;
  syncLiveGoogleSheetNow: (silent?: boolean, trigger?: SyncTriggerSource) => Promise<void>;
  saveWorkspaceSettings: (next: WorkspaceConfig) => Promise<void>;
  updateDashboardWidgets: (widgets: DashboardWidgetConfig[], preset?: DashboardPresetId) => void;
  applyDashboardPreset: (preset: Exclude<DashboardPresetId, 'custom'>) => void;
  resetDashboardLayout: () => void;
  upsertAllowedEmail: (input: {
    email: string;
    displayName: string;
    role: 'admin' | 'member';
    active: boolean;
  }) => Promise<void>;
  removeAllowedEmail: (docId: string) => Promise<void>;
  upsertInvestment: (record: Omit<InvestmentRecord, 'updatedAt'>) => Promise<void>;
  removeInvestment: (id: string) => Promise<void>;
  updateInvestmentAppPolicy: (input: {
    investmentId: string;
    maturityAction: InvestmentMaturityAction;
    estimatedTaxFeePct: number;
    appEnrichmentNote?: string;
  }) => Promise<void>;
  retireLegacyManualInvestment: (investmentId: string, reason: string) => Promise<void>;
  acknowledgeSyncReview: (input: {
    recordType: 'transaction' | 'investment';
    recordId: string;
    note?: string;
  }) => Promise<void>;
  upsertInvestmentCashflow: (input: {
    id?: string;
    investmentId: string;
    eventType: InvestmentCashflowEventType;
    scheduledDate: string;
    grossAmount: number;
    taxAndFeeAmount: number;
    handling: InvestmentCashflowHandling;
    settledTransactionId?: string;
    note?: string;
  }) => Promise<void>;
  removeInvestmentCashflow: (id: string) => Promise<void>;
  upsertOverdueAssessment: (input: {
    contractId: string;
    contractCode: string;
    installmentCode: string;
    entityId: string;
    outcome: OverdueOutcomeType;
    discountPct?: number;
    expectedDate?: string;
    note?: string;
  }) => Promise<void>;
  removeOverdueAssessment: (id: string) => Promise<void>;
  submitFeedback: (input: {
    category: FeedbackCategory;
    title: string;
    referenceCode?: string;
    entityId?: string;
    details: string;
  }) => Promise<void>;
  updateFeedbackStatus: (id: string, status: FeedbackStatus, adminNote?: string) => Promise<void>;
  upsertBankStatementCheckpoint: (input: {
    accountId: string;
    monthKey: string;
    statementDate: string;
    bankClosingBalance: number;
    sourceLabel: string;
    sourceRef?: string;
  }) => Promise<void>;
  removeBankStatementCheckpoint: (id: string) => Promise<void>;
  updateTransactionConfirmation: (input: {
    transactionId: string;
    confirmedByAccounting: boolean;
    statementCode?: string;
    reason?: string;
  }) => Promise<void>;
  createAdjustmentTransaction: (input: {
    originalTransactionId: string;
    date: string;
    direction: CashflowDirection;
    amount: number;
    description: string;
    flowGroup?: CashflowGroup;
    statementCode?: string;
    reason: string;
  }) => Promise<void>;
  updateClosedThroughDateWithAudit: (nextClosedThroughDate: string, reason: string) => Promise<void>;
  openPeriodUnlockWindow: (input: {
    fromDate: string;
    throughDate: string;
    durationMinutes: number;
    reason: string;
  }) => Promise<void>;
  closePeriodUnlockWindow: (reason?: string) => Promise<void>;
  quickEntryOpen: boolean;
  quickEntryDefaultMode: QuickEntryMode;
  activeEntryMonthKey: string;
  setActiveEntryMonthKey: (monthKey: string) => void;
  closeMonthlyEntryPeriod: (monthKey: string, reason: string) => Promise<void>;
  openQuickEntry: (defaultMode?: QuickEntryMode) => void;
  closeQuickEntry: () => void;
  quickCreateExpense: (
    draft: QuickExpenseDraft,
    options: { pushToSheet: boolean },
  ) => Promise<QuickEntrySaveResult<ExpenseRecord>>;
  quickCreateInvestment: (
    draft: QuickInvestmentDraft,
    options: { pushToSheet: boolean },
  ) => Promise<QuickEntrySaveResult<InvestmentRecord>>;
  pushSavedExpenseToSheet: (record: ExpenseRecord) => Promise<SheetAppendResult>;
  pushSavedInvestmentToSheet: (record: InvestmentRecord) => Promise<SheetAppendResult>;
  // KNA Finance Hub V2.2 — IAM, Invitations, Access Requests, Approvals, Policies, Notifications, Audit
  liveAuthUid: string | null;
  liveAuthDisplayName: string | null;
  v22Members: WorkspaceMemberRecord[];
  v22Invitations: MemberInvitationRecord[];
  v22AccessRequests: AccessRequestRecord[];
  v22ApprovalRequests: ApprovalRequestRecord[];
  v22ApprovalPolicies: ApprovalPolicyRecord[];
  v22Notifications: IamNotificationRecord[];
  v22AuditLogs: IamAuditLogRecord[];
  activeV22Member: WorkspaceMemberRecord | null;
  effectivePermissions: EffectiveMemberPermissions;
  unreadNotificationsCount: number;
  canPerformModuleAction: (moduleId: IamModuleId, action: IamActionId, entityId?: string) => boolean;
  createMemberInvitation: (input: {
    email: string;
    fullName: string;
    department?: string;
    title?: string;
    roles: IamRoleId[];
    entityScopes: string[];
    allEntitiesAllowed: boolean;
    allowedModules?: IamModuleId[];
    canExportData: boolean;
    accessExpiresAt?: string | null;
    ttlHours?: number;
    notes?: string;
  }) => Promise<{ invitation: MemberInvitationRecord; inviteLink: string; rawToken?: string }>;
  revokeMemberInvitation: (invitationId: string, reason?: string) => Promise<void>;
  acceptMemberInvitation: (input: {
    invitationId: string;
    rawToken: string;
  }) => Promise<{ ok: boolean; message: string }>;
  updateMemberGovernance: (input: {
    targetUid: string;
    status?: MemberStatus;
    roles?: IamRoleId[];
    entityScopes?: string[];
    allEntitiesAllowed?: boolean;
    explicitAllows?: PermissionOverrideEntry[];
    explicitDenies?: PermissionOverrideEntry[];
    canExportData?: boolean;
    approvalLimitVnd?: number | null;
    accessExpiresAt?: string | null;
    department?: string;
    title?: string;
    reason?: string;
  }) => Promise<{ ok: boolean; message: string }>;
  submitAccessRequest: (input: {
    fullName: string;
    department: string;
    title: string;
    requestedRole: IamRoleId;
    requestedEntities: string[];
    reason: string;
    managerNote?: string;
  }) => Promise<{ ok: boolean; message: string; request?: AccessRequestRecord }>;
  reviewAccessRequest: (input: {
    requestId: string;
    decision: 'approve' | 'approve_with_changes' | 'reject' | 'request_more_info';
    assignedRoles?: IamRoleId[];
    assignedEntityScopes?: string[];
    allEntitiesAllowed?: boolean;
    canExportData?: boolean;
    approvalLimitVnd?: number | null;
    reason?: string;
  }) => Promise<{ ok: boolean; message: string }>;
  createApprovalRequest: (input: {
    requestGroup: ApprovalRequestGroup;
    requestType: ApprovalRequestType;
    title: string;
    content: string;
    reason?: string;
    entityId?: string;
    amount?: number | null;
    linkedActionId?: string;
    supportingDataSummary?: string;
    submitImmediately?: boolean;
  }) => Promise<ApprovalRequestRecord>;
  decideApprovalRequest: (input: {
    requestId: string;
    action: 'APPROVE' | 'REJECT' | 'REQUEST_MORE_INFO' | 'CANCEL';
    reason?: string;
  }) => Promise<{ ok: boolean; message: string }>;
  reviseApprovalRequest: (input: {
    requestId: string;
    nextTitle?: string;
    nextContent?: string;
    nextAmount?: number | null;
    nextReason?: string;
  }) => Promise<{ ok: boolean; message: string }>;
  saveApprovalPolicy: (policy: ApprovalPolicyRecord) => Promise<void>;
  markNotificationRead: (notificationId: string) => Promise<void>;
  markAllNotificationsRead: () => Promise<void>;
}

const FinanceContext = createContext<FinanceContextValue | null>(null);

export function FinanceProvider({ children }: { children: React.ReactNode }) {
  const initialDemo = useMemo(() => loadInitialDemoSnapshot(), []);
  const initialFilters = useMemo(() => loadInitialFilters(), []);

  const [mode, setModeState] = useState<AppMode>(() => loadInitialMode());
  const [pendingDemoSwitchConfirm, setPendingDemoSwitchConfirm] = useState(false);
  const [activeTab, setActiveTabState] = useState<MainTabId>('dashboard');
  const [archiveDrilldown, setArchiveDrilldown] = useState<ArchiveDrilldown | null>(null);
  const [navigationReturnContext, setNavigationReturnContext] =
    useState<NavigationReturnContext | null>(null);
  const [pendingOverdueAssessmentKey, setPendingOverdueAssessmentKey] = useState<string | null>(
    null,
  );
  const [quickEntryOpen, setQuickEntryOpen] = useState(false);
  const [quickEntryDefaultMode, setQuickEntryDefaultMode] = useState<QuickEntryMode>('expense');
  const [activeEntryMonthOverride, setActiveEntryMonthOverride] = useState<string | null>(null);

  const openQuickEntry = useCallback((defaultMode: QuickEntryMode = 'expense') => {
    setQuickEntryDefaultMode(defaultMode);
    setQuickEntryOpen(true);
  }, []);

  const closeQuickEntry = useCallback(() => {
    setQuickEntryOpen(false);
  }, []);

  const setActiveTab = useCallback((tab: MainTabId) => {
    setActiveTabState(tab);
    setArchiveDrilldown(null);
    setNavigationReturnContext(null);
    setPendingOverdueAssessmentKey(null);
  }, []);
  const [authReady, setAuthReady] = useState(false);
  const [isLiveSignedIn, setIsLiveSignedIn] = useState(false);
  const [accessDeniedReason, setAccessDeniedReason] = useState<string | null>(null);
  const [sheetsTokenAvailable, setSheetsTokenAvailable] = useState(false);
  const [isSyncingSheet, setIsSyncingSheet] = useState(false);
  const [lastSyncError, setLastSyncError] = useState<string | null>(null);
  const [lastSyncWarnings, setLastSyncWarnings] = useState<string[]>([]);
  const [entityFilter, setEntityFilter] = useState<string>(initialFilters.entityFilter);
  const [cutoffDateOverride, setCutoffDateOverride] = useState<string | null>(
    initialFilters.cutoffDateOverride,
  );
  const [selectedYearOverride, setSelectedYearOverride] = useState<number | null>(
    initialFilters.selectedYearOverride,
  );
  const [liveTodayVN, setLiveTodayVN] = useState<string>(() => getVietnamTodayISO());
  const [freshnessNowMs, setFreshnessNowMs] = useState<number>(() => Date.now());
  const [cfoSafetyBuffersMap, setCfoSafetyBuffersMap] = useState<Record<string, number>>(() =>
    loadCfoSafetyBuffers(),
  );
  const [idleCashPolicyMap, setIdleCashPolicyMap] = useState<
    Record<string, StoredIdleCashPolicySlice>
  >(() => loadIdleCashPolicyMap());

  // Demo state
  const [demoState, setDemoState] = useState<DemoPersistedSnapshot>(initialDemo);

  // Live state (populated ONLY when session is authorized via allowed_emails + Firestore Rules)
  const [liveWorkspace, setLiveWorkspace] = useState<WorkspaceConfig>(EMPTY_LIVE_WORKSPACE);
  const [liveAuthIdentity, setLiveAuthIdentity] = useState<{
    uid: string;
    email: string;
    displayName: string;
    emailVerified: boolean;
  } | null>(null);
  const [liveUser, setLiveUser] = useState<UserProfile | null>(null);
  const [liveAllowedEmails, setLiveAllowedEmails] = useState<AllowedEmailRecord[]>([]);
  const [liveContracts, setLiveContracts] = useState<ContractRecord[]>([]);
  const [liveExpenses, setLiveExpenses] = useState<ExpenseRecord[]>([]);
  const [liveBankAccounts, setLiveBankAccounts] = useState<BankAccountRecord[]>([]);
  const [liveBankStatementCheckpoints, setLiveBankStatementCheckpoints] = useState<
    BankStatementCheckpoint[]
  >([]);
  const [liveTransactions, setLiveTransactions] = useState<TransactionRecord[]>([]);
  const [liveReceiptAllocations, setLiveReceiptAllocations] = useState<ReceiptAllocationRecord[]>([]);
  const [liveInvestments, setLiveInvestments] = useState<InvestmentRecord[]>([]);
  const [liveInvestmentCashflows, setLiveInvestmentCashflows] = useState<InvestmentCashflowEvent[]>([]);
  const [liveOverdueAssessments, setLiveOverdueAssessments] = useState<OverdueReceivableAssessment[]>(
    [],
  );
  const [liveAuditLogs, setLiveAuditLogs] = useState<AuditLogRecord[]>([]);
  const [liveFeedback, setLiveFeedback] = useState<FeedbackItem[]>([]);
  const [liveSyncBatches, setLiveSyncBatches] = useState<SyncBatchRecord[]>([]);
  const [liveSyncState, setLiveSyncState] = useState<SyncStateRecord | null>(null);
  const [serverSyncCapabilities, setServerSyncCapabilities] = useState<ServerSyncCapabilities | null>(
    null,
  );
  const [localConsecutiveFailures, setLocalConsecutiveFailures] = useState(0);
  const [localAuthPaused, setLocalAuthPaused] = useState(false);
  const [nextScheduledPollAt, setNextScheduledPollAt] = useState<string | null>(null);
  const [liveDashboardLayout, setLiveDashboardLayout] = useState<UserDashboardLayout | null>(null);
  const [liveReportAggregate, setLiveReportAggregate] = useState<ReportAggregateSnapshot | null>(null);
  const [liveCfoExtensions, setLiveCfoExtensions] = useState<CfoSheetExtensionBundle>(() =>
    createEmptyCfoExtensionBundle('live_not_configured'),
  );
  const [isSyncingCfoExtensions, setIsSyncingCfoExtensions] = useState(false);
  const [liveNineTabBundle, setLiveNineTabBundle] = useState<NineTabReadOnlyBundle | null>(null);
  const [isSyncingNineTab, setIsSyncingNineTab] = useState(false);
  const [nineTabSyncError, setNineTabSyncError] = useState<string | null>(null);
  const [liveCompleteness, setLiveCompleteness] = useState<
    Record<PaginatedLedgerCollection, CollectionCompletenessEntry>
  >(() => createInitialCompleteness(false));
  const [isLoadingLedgers, setIsLoadingLedgers] = useState(false);

  // V2.2 Live IAM, Approval Center, Policy Engine, Notification & Audit state
  const [liveV22Members, setLiveV22Members] = useState<WorkspaceMemberRecord[]>([]);
  const [liveV22Invitations, setLiveV22Invitations] = useState<MemberInvitationRecord[]>([]);
  const [liveV22AccessRequests, setLiveV22AccessRequests] = useState<AccessRequestRecord[]>([]);
  const [liveV22ApprovalRequests, setLiveV22ApprovalRequests] = useState<ApprovalRequestRecord[]>([]);
  const [liveV22ApprovalPolicies, setLiveV22ApprovalPolicies] = useState<ApprovalPolicyRecord[]>(() =>
    buildDefaultKnaApprovalPolicies(),
  );
  const [liveV22Notifications, setLiveV22Notifications] = useState<IamNotificationRecord[]>([]);
  const [liveV22AuditLogs, setLiveV22AuditLogs] = useState<IamAuditLogRecord[]>([]);

  const [toasts, setToasts] = useState<ToastNotice[]>([]);
  const layoutSaveTimerRef = useRef<number | null>(null);
  const syncingRef = useRef(false);
  const loadingLedgersRef = useRef(false);
  const initialLiveSyncKeyRef = useRef<string | null>(null);
  const liveSessionSeqRef = useRef(0);
  const nineTabRequestSeqRef = useRef(0);
  const nineTabInFlightRef = useRef(false);
  const liveUserRoleRef = useRef<UserProfile['role'] | null>(null);

  useEffect(() => {
    liveUserRoleRef.current = liveUser?.role ?? null;
  }, [liveUser?.role]);

  const refreshServerSyncCapabilities = useCallback(async () => {
    try {
      const res = await fetch('/api/sync/capabilities');
      if (!res.ok) return;
      const json = (await res.json()) as {
        ok?: boolean;
        capabilities?: ServerSyncCapabilities;
      };
      if (json.ok && json.capabilities) {
        setServerSyncCapabilities(json.capabilities);
      }
    } catch {
      // ignore offline capabilities probe
    }
  }, []);

  useEffect(() => {
    refreshServerSyncCapabilities();
  }, [refreshServerSyncCapabilities]);

  const clearLiveState = useCallback(() => {
    liveSessionSeqRef.current += 1;
    nineTabRequestSeqRef.current += 1;
    nineTabInFlightRef.current = false;
    setLiveNineTabBundle(null);
    setIsSyncingNineTab(false);
    setNineTabSyncError(null);
    if (layoutSaveTimerRef.current) {
      window.clearTimeout(layoutSaveTimerRef.current);
      layoutSaveTimerRef.current = null;
    }
    initialLiveSyncKeyRef.current = null;
    syncingRef.current = false;
    loadingLedgersRef.current = false;
    setIsSyncingSheet(false);
    setLiveWorkspace(EMPTY_LIVE_WORKSPACE);
    setLiveAllowedEmails([]);
    setLiveContracts([]);
    setLiveExpenses([]);
    setLiveBankAccounts([]);
    setLiveBankStatementCheckpoints([]);
    setLiveTransactions([]);
    setLiveReceiptAllocations([]);
    setLiveInvestments([]);
    setLiveInvestmentCashflows([]);
    setLiveOverdueAssessments([]);
    setLiveAuditLogs([]);
    setLiveFeedback([]);
    setLiveSyncBatches([]);
    setLiveSyncState(null);
    setLocalConsecutiveFailures(0);
    setLocalAuthPaused(false);
    setNextScheduledPollAt(null);
    setLiveDashboardLayout(null);
    setLiveReportAggregate(null);
    setLiveCompleteness(createInitialCompleteness(false));
    setIsLoadingLedgers(false);
    setLastSyncError(null);
    setLastSyncWarnings([]);
    setLiveV22Members([]);
    setLiveV22Invitations([]);
    setLiveV22AccessRequests([]);
    setLiveV22ApprovalRequests([]);
    setLiveV22ApprovalPolicies(buildDefaultKnaApprovalPolicies());
    setLiveV22Notifications([]);
    setLiveV22AuditLogs([]);
  }, []);

  const notify = useCallback((tone: ToastNotice['tone'], message: string) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev.slice(-3), { id, tone, message }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 5000);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const openArchiveView = useCallback((drilldown: ArchiveDrilldown) => {
    setArchiveDrilldown(drilldown);
    setNavigationReturnContext(drilldown.returnContext ?? null);
    setPendingOverdueAssessmentKey(null);
    setActiveTabState('archive');
  }, []);

  const clearArchiveDrilldown = useCallback(() => {
    setArchiveDrilldown(null);
  }, []);

  const clearNavigationReturnContext = useCallback(() => {
    setNavigationReturnContext(null);
  }, []);

  const returnToPreviousContext = useCallback(() => {
    setNavigationReturnContext((prev) => {
      if (prev) {
        setActiveTabState(prev.fromTab);
      }
      return null;
    });
    setArchiveDrilldown(null);
    setPendingOverdueAssessmentKey(null);
  }, []);

  const openForecastOverdueEvaluation = useCallback(
    (assessmentKey: string, returnContext?: NavigationReturnContext) => {
      setPendingOverdueAssessmentKey(assessmentKey);
      setNavigationReturnContext(returnContext ?? null);
      setArchiveDrilldown(null);
      setActiveTabState('forecast');
    },
    [],
  );

  const clearPendingOverdueAssessmentKey = useCallback(() => {
    setPendingOverdueAssessmentKey(null);
  }, []);

  // Persist demo snapshot in browser localStorage
  useEffect(() => {
    try {
      window.localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(demoState));
    } catch {
      // Ignore quota errors
    }
  }, [demoState]);

  // Persist mode selection so Live users never get silently bounced back to Demo on reload
  useEffect(() => {
    try {
      window.localStorage.setItem(MODE_STORAGE_KEY, mode);
    } catch {
      // Ignore storage errors
    }
  }, [mode]);

  // Persist global entity / period filters across navigation & reload within session
  useEffect(() => {
    try {
      window.sessionStorage.setItem(
        FILTERS_STORAGE_KEY,
        JSON.stringify({
          entityFilter,
          cutoffDateOverride,
          selectedYearOverride,
        }),
      );
    } catch {
      // Ignore storage errors
    }
  }, [entityFilter, cutoffDateOverride, selectedYearOverride]);

  // Làm mới ngày Việt Nam & đồng hồ đánh giá dữ liệu cũ (>30 phút)
  useEffect(() => {
    const refreshClock = () => {
      const next = getVietnamTodayISO();
      setLiveTodayVN((prev) => (prev === next ? prev : next));
      setFreshnessNowMs(Date.now());
    };
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') refreshClock();
    };
    window.addEventListener('focus', refreshClock);
    document.addEventListener('visibilitychange', handleVisibility);
    const intervalId = window.setInterval(refreshClock, 60_000);
    return () => {
      window.removeEventListener('focus', refreshClock);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.clearInterval(intervalId);
    };
  }, []);

  const revokeLiveSession = useCallback(
    (reason: string, showToast = true) => {
      clearSheetsAccessToken();
      setSheetsTokenAvailable(false);
      setLiveUser(null);
      clearLiveState();
      setAccessDeniedReason(reason);
      setActiveTabState((prev) => (prev === 'admin' ? 'dashboard' : prev));
      if (showToast) {
        notify('error', reason);
      }
    },
    [clearLiveState, notify],
  );

  // Startup connection validation & Firebase Auth listener
  useEffect(() => {
    testFirestoreConnection();
    const unsub = subscribeAuthState(async (fbUser, token) => {
      setAuthReady(true);
      setSheetsTokenAvailable(Boolean(token || getSheetsAccessToken()));
      if (!fbUser) {
        setIsLiveSignedIn(false);
        setLiveAuthIdentity(null);
        setLiveUser(null);
        setAccessDeniedReason(null);
        clearLiveState();
        return;
      }
      const identity = {
        uid: fbUser.uid,
        email: normalizeEmail(fbUser.email || ''),
        displayName: fbUser.displayName || fbUser.email || 'Thành viên KNA',
        emailVerified: fbUser.emailVerified,
      };
      setIsLiveSignedIn(true);
      setLiveAuthIdentity(identity);
      try {
        const res = await ensureLiveUserAndWorkspace(identity);
        if (!res.allowed || !res.profile) {
          revokeLiveSession(
            res.reason || 'Email chưa nằm trong danh sách được phép truy cập (Lớp 2: Ứng dụng & Firestore).',
            false,
          );
          return;
        }
        setAccessDeniedReason(null);
        setLiveUser(res.profile);
        if (res.workspace) setLiveWorkspace(res.workspace);
      } catch (err) {
        console.error('Failed to initialize live user profile:', err);
        revokeLiveSession(
          'Không thể xác thực quyền truy cập trên Firestore. Phiên dữ liệu đã được đóng để đảm bảo an toàn.',
          false,
        );
      }
    });
    return () => {
      unsub();
      if (layoutSaveTimerRef.current) {
        window.clearTimeout(layoutSaveTimerRef.current);
        layoutSaveTimerRef.current = null;
      }
    };
  }, [clearLiveState, revokeLiveSession]);

  // Lắng nghe thời gian thực thay đổi quyền trên `allowed_emails` & `users/{uid}` để phiên đang mở
  // lập tức dừng listener và xóa sạch dữ liệu khi bị khóa/thu hồi hoặc tự cập nhật khi đổi vai trò.
  useEffect(() => {
    if (!isLiveSignedIn || !liveAuthIdentity || !liveAuthIdentity.uid || !liveAuthIdentity.email) {
      return;
    }
    const unsub = subscribeLiveSessionAccess(liveAuthIdentity, {
      onAccessGranted: (nextProfile) => {
        setAccessDeniedReason(null);
        const prevRole = liveUserRoleRef.current;
        if (prevRole === 'admin' && nextProfile.role !== 'admin') {
          setLiveAllowedEmails([]);
          setActiveTabState((prev) => (prev === 'admin' ? 'dashboard' : prev));
          notify(
            'info',
            'Vai trò tài khoản của bạn vừa được quản trị viên chuyển sang Thành viên (không còn quyền quản trị).',
          );
        } else if (prevRole && prevRole !== 'admin' && nextProfile.role === 'admin') {
          notify(
            'success',
            'Vai trò tài khoản của bạn vừa được quản trị viên nâng lên Quản trị viên (Admin).',
          );
        }
        setLiveUser((prev) => {
          if (
            prev &&
            prev.uid === nextProfile.uid &&
            prev.role === nextProfile.role &&
            prev.active === nextProfile.active &&
            prev.canExportMaster === nextProfile.canExportMaster &&
            prev.displayName === nextProfile.displayName &&
            prev.allowedEmailDocId === nextProfile.allowedEmailDocId
          ) {
            return prev;
          }
          return nextProfile;
        });
      },
      onAccessRevoked: (reason) => {
        revokeLiveSession(
          `${reason} Toàn bộ kết nối lắng nghe và dữ liệu hiển thị trong phiên đã được đóng và xóa an toàn.`,
          true,
        );
      },
    });
    return unsub;
  }, [isLiveSignedIn, liveAuthIdentity, notify, revokeLiveSession]);

  const reloadFullLiveLedgers = useCallback(
    async (silent = true) => {
      if (mode !== 'live' || !liveUser) return;
      if (loadingLedgersRef.current) return;
      const sessionSeq = liveSessionSeqRef.current;
      loadingLedgersRef.current = true;
      setIsLoadingLedgers(true);
      setLiveCompleteness((prev) => {
        const next = { ...prev };
        (Object.keys(next) as PaginatedLedgerCollection[]).forEach((k) => {
          next[k] = { ...next[k], isLoading: true };
        });
        return next;
      });
      try {
        const loaded = await fetchAllLiveLedgersPaginated();
        // Nếu phiên đã bị thu hồi hoặc đăng xuất trong lúc đang tải, hủy bỏ kết quả để không lộ dữ liệu.
        if (liveSessionSeqRef.current !== sessionSeq) return;
        const permDeniedEntry = Object.values(loaded.completeness).find(
          (c) => c.error && c.error.toLowerCase().includes('permission'),
        );
        if (permDeniedEntry) {
          revokeLiveSession(
            'Firestore từ chối truy cập dữ liệu sổ cái. Quyền tài khoản có thể vừa bị thu hồi hoặc tạm khóa.',
            true,
          );
          return;
        }
        setLiveContracts(loaded.contracts);
        setLiveExpenses(loaded.expenses);
        setLiveTransactions(loaded.transactions);
        setLiveReceiptAllocations(loaded.receiptAllocations);
        setLiveInvestments(loaded.investments);
        setLiveCompleteness(loaded.completeness);
        const incompleteEntries = Object.values(loaded.completeness).filter((c) => !c.isComplete);
        if (incompleteEntries.length > 0) {
          const msg = `Cảnh báo tải thiếu dữ liệu: ${incompleteEntries
            .map((e) => e.error || `${e.label} (${e.loadedCount}/${e.serverCount ?? '?'})`)
            .join('; ')}`;
          setLastSyncError(msg);
          if (!silent) notify('error', msg);
        } else if (!silent) {
          notify('success', 'Đã tải đầy đủ 100% dữ liệu từ Firestore qua phân trang con trỏ.');
        }
      } catch (err) {
        if (liveSessionSeqRef.current !== sessionSeq) return;
        const msg =
          err instanceof Error ? err.message : 'Không thể tải đầy đủ dữ liệu từ Firestore.';
        if (msg.toLowerCase().includes('permission')) {
          revokeLiveSession(
            'Firestore từ chối truy cập dữ liệu. Toàn bộ dữ liệu hiển thị đã được xóa khỏi phiên.',
            true,
          );
          return;
        }
        setLastSyncError(msg);
        setLiveCompleteness((prev) => {
          const next = { ...prev };
          (Object.keys(next) as PaginatedLedgerCollection[]).forEach((k) => {
            next[k] = { ...next[k], isLoading: false, isComplete: false, error: msg };
          });
          return next;
        });
        if (!silent) notify('error', msg);
      } finally {
        if (liveSessionSeqRef.current === sessionSeq) {
          loadingLedgersRef.current = false;
          setIsLoadingLedgers(false);
        }
      }
    },
    [mode, liveUser, notify, revokeLiveSession],
  );

  // Real-time lightweight Firestore onSnapshot streams for workspace metadata & report aggregate
  // Chỉ mở listener khi `liveUser` đang có hiệu lực; khi thu hồi quyền (`liveUser = null`), mọi listener dừng ngay lập tức.
  const liveUserUid = liveUser?.uid ?? '';
  const liveUserRole = liveUser?.role ?? '';
  const liveUserActive = Boolean(liveUser?.active);

  useEffect(() => {
    if (mode !== 'live' || !liveUser || !liveUserUid || !liveUserActive) return;
    const unsub = subscribeLiveWorkspaceStreams(liveUser, {
      onWorkspace: (ws) => setLiveWorkspace(ws),
      onReportAggregate: (agg) => setLiveReportAggregate(agg),
      onSyncState: (state) => {
        setLiveSyncState(state);
        if (state) {
          setLocalConsecutiveFailures(state.consecutiveFailures ?? 0);
          setLocalAuthPaused(Boolean(state.pausedDueToAuthError));
        }
      },
      onBankAccounts: (items) => setLiveBankAccounts(items),
      onBankStatementCheckpoints: (items) => setLiveBankStatementCheckpoints(items),
      onOverdueAssessments: (items) => setLiveOverdueAssessments(items),
      onInvestmentCashflows: (items) => setLiveInvestmentCashflows(items),
      onAuditLogs: (items) => setLiveAuditLogs(items),
      onFeedback: (items) => setLiveFeedback(items),
      onSyncBatches: (items) => setLiveSyncBatches(items),
      onAllowedEmails: (items) => setLiveAllowedEmails(items),
      onDashboardLayout: (layout) => setLiveDashboardLayout(layout),
      onCfoExtensions: (bundle) => {
        setLiveCfoExtensions(bundle ?? createEmptyCfoExtensionBundle('live_not_configured'));
      },
      onPermissionDenied: (path, msg) => {
        if (path === 'allowed_emails') {
          setLiveAllowedEmails([]);
          setActiveTabState((prev) => (prev === 'admin' ? 'dashboard' : prev));
          return;
        }
        revokeLiveSession(msg, true);
      },
      onError: (msg) => setLastSyncError(msg),
    });
    return unsub;
  }, [mode, liveUserUid, liveUserRole, liveUserActive, revokeLiveSession]);

  // V2.2 Live IAM + Approvals + Notifications streams & Root Admin bootstrap
  useEffect(() => {
    if (mode !== 'live' || !liveAuthIdentity?.uid) return;
    if (!liveUser || !liveUserActive) {
      // Người dùng đã đăng nhập Google nhưng chưa được cấp quyền: chỉ tải yêu cầu truy cập của chính họ
      void fetchSelfAccessRequests(liveAuthIdentity.uid).then((items) => {
        setLiveV22AccessRequests(items);
      });
      return;
    }
    void ensureLiveWorkspaceMemberBootstrap({
      uid: liveUser.uid,
      email: liveUser.email,
      displayName: liveUser.displayName,
      legacyRole: liveUser.role,
    });
    const unsub = subscribeLiveV22IamStreams(
      { uid: liveUser.uid, isAdmin: liveUser.role === 'admin' },
      {
        onMembers: (items) => setLiveV22Members(items),
        onInvitations: (items) => setLiveV22Invitations(items),
        onAccessRequests: (items) => setLiveV22AccessRequests(items),
        onApprovalRequests: (items) => setLiveV22ApprovalRequests(items),
        onApprovalPolicies: (items) => setLiveV22ApprovalPolicies(items),
        onNotifications: (items) => setLiveV22Notifications(items),
        onIamAuditLogs: (items) => setLiveV22AuditLogs(items),
      },
    );
    return unsub;
  }, [mode, liveAuthIdentity?.uid, liveUser, liveUserUid, liveUserRole, liveUserActive]);

  // Tự động tải đầy đủ 5 bảng sổ cái theo phân trang con trỏ khi vào Live Mode hoặc khi phiên bản đã công bố thay đổi
  useEffect(() => {
    if (mode !== 'live' || !liveUserUid || !liveUserActive) return;
    reloadFullLiveLedgers(true);
  }, [
    mode,
    liveUserUid,
    liveUserActive,
    liveSyncState?.publishedSyncVersion,
    liveWorkspace.sheetSyncVersion,
    liveReportAggregate?.updatedAt,
    reloadFullLiveLedgers,
  ]);

  const applyModeChange = useCallback(
    (nextMode: AppMode) => {
      nineTabRequestSeqRef.current += 1;
      nineTabInFlightRef.current = false;
      setNineTabSyncError(null);
      if (nextMode === 'demo') {
        setLiveNineTabBundle(null);
      }
      setPendingDemoSwitchConfirm(false);
      setCutoffDateOverride(null);
      setSelectedYearOverride(null);
      setModeState(nextMode);
    },
    [],
  );

  const setMode = useCallback(
    (nextMode: AppMode, options?: { skipConfirm?: boolean }) => {
      if (nextMode === mode) return;
      if (nextMode === 'live' && !isLiveSignedIn) {
        notify('info', 'Hãy đăng nhập bằng tài khoản Google đã được Admin cấp quyền để xem dữ liệu thực.');
        applyModeChange('live');
        return;
      }
      // Bảo vệ người dùng đang làm việc với dữ liệu thật: không chuyển về Dữ liệu mẫu khi chưa xác nhận rõ
      if (nextMode === 'demo' && mode === 'live' && !options?.skipConfirm) {
        setPendingDemoSwitchConfirm(true);
        return;
      }
      applyModeChange(nextMode);
      if (nextMode === 'demo') {
        notify(
          'info',
          'Đã chuyển sang chế độ Dữ liệu mẫu minh họa (không ảnh hưởng sổ dữ liệu thực).',
        );
      }
    },
    [applyModeChange, isLiveSignedIn, mode, notify],
  );

  const confirmSwitchToDemo = useCallback(() => {
    applyModeChange('demo');
    notify(
      'info',
      'Đã chuyển sang chế độ Dữ liệu mẫu.',
    );
  }, [applyModeChange, notify]);

  const cancelSwitchToDemo = useCallback(() => {
    setPendingDemoSwitchConfirm(false);
  }, []);

  const signInGoogle = useCallback(async () => {
    try {
      const res = await signInWithGoogleWorkspace();
      setSheetsTokenAvailable(Boolean(res.accessToken));
      const identity = {
        uid: res.user.uid,
        email: normalizeEmail(res.user.email || ''),
        displayName: res.user.displayName || res.user.email || 'Thành viên KNA',
        emailVerified: res.user.emailVerified,
      };
      setIsLiveSignedIn(true);
      setLiveAuthIdentity(identity);
      const init = await ensureLiveUserAndWorkspace(identity);
      if (!init.allowed || !init.profile) {
        revokeLiveSession(
          init.reason || 'Email chưa nằm trong danh sách cho phép (Lớp 2: Ứng dụng & Firestore).',
          true,
        );
        applyModeChange('live');
        return;
      }
      setAccessDeniedReason(null);
      setLiveUser(init.profile);
      if (init.workspace) setLiveWorkspace(init.workspace);
      applyModeChange('live');
      notify('success', `Đã đăng nhập Google (${init.profile.email}) · Kết nối dữ liệu thực sẵn sàng.`);
    } catch (err) {
      notify(
        'error',
        err instanceof Error ? `Đăng nhập Google thất bại: ${err.message}` : 'Đăng nhập Google thất bại.',
      );
    }
  }, [applyModeChange, notify, revokeLiveSession]);

  const signOutGoogle = useCallback(async () => {
    await signOutGoogleWorkspace();
    setIsLiveSignedIn(false);
    setLiveAuthIdentity(null);
    setSheetsTokenAvailable(false);
    setLiveUser(null);
    setAccessDeniedReason(null);
    clearLiveState();
    // KHÔNG tự đẩy người dùng đang làm việc với dữ liệu thật về Dữ liệu mẫu
    notify(
      'info',
      'Đã đăng xuất tài khoản Google. Bạn vẫn đang ở chế độ Dữ liệu thực — đăng nhập lại để tiếp tục hoặc chủ động chọn Dữ liệu mẫu.',
    );
  }, [clearLiveState, notify]);

  const activeDemoUser = useMemo(
    () => demoState.users.find((u) => u.uid === demoState.activeDemoUid) ?? demoState.users[0],
    [demoState.users, demoState.activeDemoUid],
  );

  const isLiveAuthorized = mode === 'live' && Boolean(liveUser?.active) && !accessDeniedReason;
  const currentUser = mode === 'live' ? (liveUser ?? UNAUTHENTICATED_LIVE_USER) : activeDemoUser;
  const workspace = mode === 'live' ? liveWorkspace : demoState.workspace;
  const users = mode === 'live' ? (liveUser ? [liveUser] : []) : demoState.users;
  const allowedEmails = mode === 'live' ? liveAllowedEmails : demoState.allowedEmails;
  const contracts = mode === 'live' ? liveContracts : demoState.contracts;
  const expenses = mode === 'live' ? liveExpenses : demoState.expenses;
  const bankAccounts = mode === 'live' ? liveBankAccounts : demoState.bankAccounts;
  const bankStatementCheckpoints =
    mode === 'live' ? liveBankStatementCheckpoints : demoState.bankStatementCheckpoints;
  const transactions = mode === 'live' ? liveTransactions : demoState.transactions;
  const receiptAllocations = mode === 'live' ? liveReceiptAllocations : demoState.receiptAllocations;
  const investments = mode === 'live' ? liveInvestments : demoState.investments;
  const investmentCashflows =
    mode === 'live' ? liveInvestmentCashflows : demoState.investmentCashflows;
  const overdueAssessments =
    mode === 'live' ? liveOverdueAssessments : demoState.overdueAssessments;
  const auditLogs = mode === 'live' ? liveAuditLogs : demoState.auditLogs;
  const feedbackItems = mode === 'live' ? liveFeedback : demoState.feedbackItems;
  const syncBatches = mode === 'live' ? liveSyncBatches : demoState.syncBatches;
  const referenceDateISO = mode === 'live' ? liveTodayVN : DEMO_REFERENCE_DATE;
  const cutoffDateISO =
    cutoffDateOverride && isValidCalendarDate(cutoffDateOverride)
      ? cutoffDateOverride
      : referenceDateISO;
  const isCustomCutoff = cutoffDateISO !== referenceDateISO;
  const defaultYearFromCutoff = Number(cutoffDateISO.slice(0, 4)) || 2026;
  const selectedYear = selectedYearOverride ?? defaultYearFromCutoff;

  const setCutoffDateISO = useCallback(
    (nextISO: string) => {
      if (!isValidCalendarDate(nextISO)) return;
      if (nextISO === referenceDateISO) {
        setCutoffDateOverride(null);
      } else {
        setCutoffDateOverride(nextISO);
      }
      const nextYear = Number(nextISO.slice(0, 4));
      if (Number.isFinite(nextYear) && nextYear >= 2020 && nextYear <= 2035) {
        setSelectedYearOverride(nextYear);
      }
    },
    [referenceDateISO],
  );

  const resetCutoffDate = useCallback(() => {
    setCutoffDateOverride(null);
    const refYear = Number(referenceDateISO.slice(0, 4)) || 2026;
    setSelectedYearOverride(refYear);
  }, [referenceDateISO]);

  const setSelectedYear = useCallback((year: number) => {
    if (!Number.isFinite(year) || year < 2020 || year > 2035) return;
    setSelectedYearOverride(year);
  }, []);

  // Tự đưa bộ lọc pháp nhân về 'ALL' nếu đổi chế độ mà mã pháp nhân không tồn tại trong workspace mới
  useEffect(() => {
    if (
      entityFilter !== 'ALL' &&
      workspace.entities.length > 0 &&
      !workspace.entities.some((e) => e.id === entityFilter)
    ) {
      setEntityFilter('ALL');
    }
  }, [entityFilter, workspace.entities]);

  const allocationAnalysis = useMemo(
    () =>
      analyzeReceiptAllocations({
        transactions,
        allocations: receiptAllocations,
        contracts,
      }),
    [transactions, receiptAllocations, contracts],
  );

  const suspectedDuplicates = useMemo(
    () => detectSuspectedDuplicates({ contracts, expenses, transactions }),
    [contracts, expenses, transactions],
  );

  const demoCompleteness = useMemo<
    Record<PaginatedLedgerCollection, CollectionCompletenessEntry>
  >(
    () => ({
      contracts: {
        collection: 'contracts',
        label: LEDGER_COLLECTION_LABELS.contracts,
        serverCount: demoState.contracts.length,
        loadedCount: demoState.contracts.length,
        pagesFetched: 1,
        isLoading: false,
        isComplete: true,
      },
      receipt_allocations: {
        collection: 'receipt_allocations',
        label: LEDGER_COLLECTION_LABELS.receipt_allocations,
        serverCount: demoState.receiptAllocations.length,
        loadedCount: demoState.receiptAllocations.length,
        pagesFetched: 1,
        isLoading: false,
        isComplete: true,
      },
      expenses: {
        collection: 'expenses',
        label: LEDGER_COLLECTION_LABELS.expenses,
        serverCount: demoState.expenses.length,
        loadedCount: demoState.expenses.length,
        pagesFetched: 1,
        isLoading: false,
        isComplete: true,
      },
      transactions: {
        collection: 'transactions',
        label: LEDGER_COLLECTION_LABELS.transactions,
        serverCount: demoState.transactions.length,
        loadedCount: demoState.transactions.length,
        pagesFetched: 1,
        isLoading: false,
        isComplete: true,
      },
      investments: {
        collection: 'investments',
        label: LEDGER_COLLECTION_LABELS.investments,
        serverCount: demoState.investments.length,
        loadedCount: demoState.investments.length,
        pagesFetched: 1,
        isLoading: false,
        isComplete: true,
      },
    }),
    [
      demoState.contracts.length,
      demoState.receiptAllocations.length,
      demoState.expenses.length,
      demoState.transactions.length,
      demoState.investments.length,
    ],
  );

  const collectionCompleteness = mode === 'live' ? liveCompleteness : demoCompleteness;

  const isDatasetComplete = useMemo(
    () =>
      Object.values(collectionCompleteness).every((c) => c.isComplete && !c.isLoading),
    [collectionCompleteness],
  );

  const reportAggregate = useMemo<ReportAggregateSnapshot>(() => {
    if (mode === 'live' && liveReportAggregate) {
      return liveReportAggregate;
    }
    return computeReportAggregateSnapshot({
      workspace,
      contracts,
      expenses,
      bankAccounts,
      transactions,
      receiptAllocations,
      investments,
      referenceDateISO,
      syncVersion: workspace.sheetSyncVersion ?? 0,
      computedBy: mode === 'live' ? 'client_fallback' : 'demo',
      nowISO: workspace.lastSheetsSyncAt || workspace.updatedAt || new Date().toISOString(),
    });
  }, [
    mode,
    liveReportAggregate,
    workspace,
    contracts,
    expenses,
    bankAccounts,
    transactions,
    receiptAllocations,
    investments,
    referenceDateISO,
  ]);

  const syncIndicators = useMemo<FourSyncIndicators>(() => {
    const effectiveSyncState: SyncStateRecord | null =
      mode === 'live'
        ? liveSyncState
          ? {
              ...liveSyncState,
              consecutiveFailures: Math.max(
                liveSyncState.consecutiveFailures ?? 0,
                localConsecutiveFailures,
              ),
              pausedDueToAuthError: Boolean(liveSyncState.pausedDueToAuthError || localAuthPaused),
              nextRetryAfterAt: nextScheduledPollAt || liveSyncState.nextRetryAfterAt,
            }
          : null
        : {
            id: 'demo_sheet',
            status: 'completed',
            publishedSyncVersion: Math.max(1, workspace.sheetSyncVersion ?? 1),
            lastAttemptAt: workspace.lastSheetsSyncAt || DEMO_REFERENCE_DATE,
            lastAttemptStatus: 'completed',
            lastSuccessAt: workspace.lastSheetsSyncAt || DEMO_REFERENCE_DATE,
            lastSuccessVersion: Math.max(1, workspace.sheetSyncVersion ?? 1),
            completenessStatus: 'complete',
            consecutiveFailures: 0,
            pausedDueToAuthError: false,
            updatedAt: workspace.lastSheetsSyncAt || DEMO_REFERENCE_DATE,
          };

    return deriveFourSyncIndicators({
      syncState: effectiveSyncState,
      workspace,
      reportAggregate,
      isSyncingLocal: isSyncingSheet,
      allFirestoreComplete: isDatasetComplete,
    });
  }, [
    mode,
    liveSyncState,
    localConsecutiveFailures,
    localAuthPaused,
    nextScheduledPollAt,
    workspace,
    reportAggregate,
    isSyncingSheet,
    isDatasetComplete,
  ]);

  const dataFreshness = useMemo<DataFreshnessInfo>(
    () =>
      evaluateDataFreshness({
        mode,
        liveSheetUrl: workspace.liveSheetUrl,
        publishedSyncVersion: syncIndicators.publishedVersion,
        lastSuccessAt: syncIndicators.lastSuccessAt,
        nowMs: freshnessNowMs,
      }),
    [
      mode,
      workspace.liveSheetUrl,
      syncIndicators.publishedVersion,
      syncIndicators.lastSuccessAt,
      freshnessNowMs,
    ],
  );

  const isLiveUnconfigured = useMemo(() => {
    if (mode !== 'live' || !isLiveAuthorized || isLoadingLedgers) return false;
    const hasSheetUrl = Boolean(workspace.liveSheetUrl && workspace.liveSheetUrl.trim().length > 0);
    const hasAnyData =
      contracts.length > 0 ||
      expenses.length > 0 ||
      transactions.length > 0 ||
      investments.length > 0;
    return !hasSheetUrl && syncIndicators.publishedVersion <= 0 && !hasAnyData;
  }, [
    mode,
    isLiveAuthorized,
    isLoadingLedgers,
    workspace.liveSheetUrl,
    syncIndicators.publishedVersion,
    contracts.length,
    expenses.length,
    transactions.length,
    investments.length,
  ]);

  const dashboardLayout = useMemo<UserDashboardLayout>(() => {
    const stored =
      mode === 'live'
        ? liveDashboardLayout
        : demoState.dashboardLayouts[currentUser.uid];
    const baseWidgets = DASHBOARD_PRESETS.executive.widgets;
    // Người dùng đang dùng bố cục mặc định 'executive' tự động nhận thứ tự ưu tiên mới
    if (!stored || stored.activePreset === 'executive') {
      return buildDefaultLayout(currentUser.uid, 'executive');
    }
    const existingIds = new Set(stored.widgets.map((w) => w.id));
    const missingWidgets = baseWidgets
      .filter((w) => !existingIds.has(w.id))
      .map((w) => ({ ...w }));
    if (missingWidgets.length === 0) return stored;
    return {
      ...stored,
      widgets: [...stored.widgets, ...missingWidgets],
    };
  }, [mode, liveDashboardLayout, demoState.dashboardLayouts, currentUser.uid]);

  const cfoExtensions = useMemo<CfoSheetExtensionBundle>(() => {
    return mode === 'live' ? liveCfoExtensions : DEMO_CFO_EXTENSIONS;
  }, [mode, liveCfoExtensions]);

  const cfoSafetyBufferScopeKey = `${mode}::${workspace.id}::${entityFilter}`;
  const cfoSafetyBufferAmount: number | null = Object.prototype.hasOwnProperty.call(
    cfoSafetyBuffersMap,
    cfoSafetyBufferScopeKey,
  )
    ? cfoSafetyBuffersMap[cfoSafetyBufferScopeKey]
    : null;

  const setCfoSafetyBufferAmount = useCallback(
    (amount: number | null) => {
      setCfoSafetyBuffersMap((prev) => {
        const next = { ...prev };
        if (amount === null || !Number.isFinite(amount) || amount < 0) {
          delete next[cfoSafetyBufferScopeKey];
        } else {
          next[cfoSafetyBufferScopeKey] = Math.round(amount);
        }
        try {
          window.localStorage.setItem(CFO_SAFETY_BUFFER_STORAGE_KEY, JSON.stringify(next));
        } catch {
          // ignore storage quota errors
        }
        return next;
      });
    },
    [cfoSafetyBufferScopeKey],
  );

  const storedPolicySlice = idleCashPolicyMap[cfoSafetyBufferScopeKey];
  const idleCashPolicy = useMemo<IdleCashPolicyConfig>(
    () => ({
      horizonWeeks: storedPolicySlice?.horizonWeeks ?? DEFAULT_IDLE_CASH_POLICY.horizonWeeks,
      assetLiquidityTier:
        storedPolicySlice?.assetLiquidityTier ?? DEFAULT_IDLE_CASH_POLICY.assetLiquidityTier,
      dynamicBufferWeeks:
        storedPolicySlice?.dynamicBufferWeeks ?? DEFAULT_IDLE_CASH_POLICY.dynamicBufferWeeks,
      cfoSafetyBufferAmount,
    }),
    [storedPolicySlice, cfoSafetyBufferAmount],
  );

  const updateIdleCashPolicy = useCallback(
    (patch: Partial<IdleCashPolicyConfig>) => {
      if (patch.cfoSafetyBufferAmount !== undefined) {
        setCfoSafetyBufferAmount(patch.cfoSafetyBufferAmount);
      }
      if (
        patch.horizonWeeks !== undefined ||
        patch.assetLiquidityTier !== undefined ||
        patch.dynamicBufferWeeks !== undefined
      ) {
        setIdleCashPolicyMap((prev) => {
          const current = prev[cfoSafetyBufferScopeKey] ?? {
            horizonWeeks: DEFAULT_IDLE_CASH_POLICY.horizonWeeks,
            assetLiquidityTier: DEFAULT_IDLE_CASH_POLICY.assetLiquidityTier,
            dynamicBufferWeeks: DEFAULT_IDLE_CASH_POLICY.dynamicBufferWeeks,
          };
          const next = {
            ...prev,
            [cfoSafetyBufferScopeKey]: {
              horizonWeeks: patch.horizonWeeks ?? current.horizonWeeks,
              assetLiquidityTier: patch.assetLiquidityTier ?? current.assetLiquidityTier,
              dynamicBufferWeeks: patch.dynamicBufferWeeks ?? current.dynamicBufferWeeks,
            },
          };
          try {
            window.localStorage.setItem(IDLE_CASH_POLICY_STORAGE_KEY, JSON.stringify(next));
          } catch {
            // ignore storage quota errors
          }
          return next;
        });
      }
    },
    [cfoSafetyBufferScopeKey, setCfoSafetyBufferAmount],
  );

  const cfoAnalytics = useMemo<CfoMasterAnalyticsResult>(() => {
    return computeCfoMasterAnalytics({
      workspace,
      contracts,
      expenses,
      bankAccounts,
      bankStatementCheckpoints,
      transactions,
      receiptAllocations,
      allocationAnalysis,
      investments,
      investmentCashflows,
      overdueAssessments,
      cfoExtensions,
      entityFilter,
      referenceDateISO,
      cutoffDateISO,
      selectedYear,
      cfoSafetyBufferAmount,
      idleCashPolicy,
      sharedFundIncludedInBookCash: true,
    });
  }, [
    workspace,
    contracts,
    expenses,
    bankAccounts,
    bankStatementCheckpoints,
    transactions,
    receiptAllocations,
    allocationAnalysis,
    investments,
    investmentCashflows,
    overdueAssessments,
    cfoExtensions,
    entityFilter,
    referenceDateISO,
    cutoffDateISO,
    selectedYear,
    cfoSafetyBufferAmount,
    idleCashPolicy,
  ]);

  const syncCfoExtensionsNow = useCallback(
    async (silent = false) => {
      if (mode === 'demo') {
        if (!silent) {
          notify(
            'info',
            'Đang ở chế độ dữ liệu mẫu: toàn bộ 11 sheet chức năng của 3 file (Quỹ chi chung · Kế toán · Hợp đồng) đã sẵn sàng.',
          );
        }
        return;
      }
      if (!liveUser) return;
      const sourceUrls = [
        { url: workspace.driveLinks?.shared_fund?.url, sourceHint: 'shared_fund' as const },
        { url: workspace.driveLinks?.accounting?.url, sourceHint: 'accounting' as const },
        { url: workspace.driveLinks?.department?.url, sourceHint: 'contracts' as const },
        { url: workspace.liveSheetUrl, sourceHint: undefined },
      ].filter((s) => Boolean(s.url?.trim()));

      if (sourceUrls.length === 0) return;
      const token = getSheetsAccessToken();
      const hasServerSa = Boolean(serverSyncCapabilities?.serverServiceAccountConfigured);
      if (!token && !hasServerSa) {
        if (!silent) {
          notify('error', 'Cần kết nối quyền Google Sheets để đọc 11 tab mở rộng.');
        }
        return;
      }

      setIsSyncingCfoExtensions(true);
      try {
        const res = await fetch('/api/sync/cfo-extensions', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          body: JSON.stringify({
            sourceUrls,
            workspace,
          }),
        });
        const json = (await res.json()) as {
          ok?: boolean;
          bundle?: CfoSheetExtensionBundle;
          warnings?: string[];
          error?: string;
        };
        if (!res.ok || !json.ok || !json.bundle) {
          if (!silent) {
            notify('error', json.error || 'Không thể đồng bộ các tab mở rộng CFO.');
          }
          return;
        }
        await saveLiveCfoExtensions(json.bundle);
        setLiveCfoExtensions(json.bundle);
        if (!silent) {
          const found = json.bundle.syncMeta.detectedTabs.filter((t) => t.detected).length;
          notify(
            found > 0 ? 'success' : 'info',
            found > 0
              ? `Đã đồng bộ thành công ${found}/11 sheet mở rộng CFO từ 3 file nguồn.`
              : 'Chưa phát hiện các tab mở rộng mới trong các link Google Sheet hiện cấu hình.',
          );
        }
      } catch (err) {
        if (!silent) {
          notify(
            'error',
            err instanceof Error ? err.message : 'Lỗi kết nối khi đồng bộ tab mở rộng CFO.',
          );
        }
      } finally {
        setIsSyncingCfoExtensions(false);
      }
    },
    [mode, liveUser, workspace, serverSyncCapabilities, notify],
  );

  const syncNineTabFinancialOverviewNow = useCallback(
    async (silent = false) => {
      if (mode === 'demo') {
        if (!silent) {
          notify(
            'info',
            'Đang ở chế độ Dữ liệu mẫu: toàn bộ dữ liệu Tổng quan tài chính (kèm BCTC tháng mẫu) đã sẵn sàng.',
          );
        }
        return;
      }
      if (!liveUser || !liveUser.active) return;
      if (nineTabInFlightRef.current) return;

      const contractsUrl = (workspace.driveLinks?.department?.url ?? '').trim();
      const accountingUrl = (workspace.driveLinks?.accounting?.url ?? '').trim();
      const sharedFundUrl = (workspace.driveLinks?.shared_fund?.url ?? '').trim();
      if (!contractsUrl && !accountingUrl && !sharedFundUrl) {
        if (!silent) {
          notify(
            'info',
            'Chưa cấu hình đường dẫn 3 file Google Sheets nguồn (Hợp đồng · Kế toán · Quỹ chung) trong Quản trị.',
          );
        }
        return;
      }

      const token = getSheetsAccessToken();
      const hasServerSa = Boolean(serverSyncCapabilities?.serverServiceAccountConfigured);
      if (!token && !hasServerSa) {
        const msg = 'Cần kết nối quyền Google Sheets (Read-only) để đồng bộ 3 file nguồn nâng cấp.';
        setNineTabSyncError(msg);
        if (!silent) notify('error', msg);
        return;
      }

      const requestSeq = ++nineTabRequestSeqRef.current;
      const sessionAtStart = liveSessionSeqRef.current;
      nineTabInFlightRef.current = true;
      setIsSyncingNineTab(true);
      setNineTabSyncError(null);

      try {
        const firebaseIdToken = await getCurrentFirebaseIdToken();
        const currentLiveMember =
          liveV22Members.find((m) => m.uid === liveUser.uid) ??
          liveV22Members.find((m) => normalizeEmail(m.email) === normalizeEmail(liveUser.email)) ??
          null;
        const res = await fetch('/api/financial-overview/read-sources', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
            ...(firebaseIdToken ? { 'x-firebase-id-token': firebaseIdToken } : {}),
          },
          body: JSON.stringify({
            sources: {
              contractsFileUrl: contractsUrl,
              accountingFileUrl: accountingUrl,
              sharedFundFileUrl: sharedFundUrl,
            },
            workspace,
            ...(currentLiveMember ? { memberScope: currentLiveMember } : {}),
          }),
        });
        const json = (await res.json()) as {
          ok?: boolean;
          bundle?: NineTabReadOnlyBundle;
          error?: string;
        };

        // Chặn stale response khi người dùng đã đổi tài khoản, đổi chế độ hoặc gửi yêu cầu mới hơn
        if (
          requestSeq !== nineTabRequestSeqRef.current ||
          sessionAtStart !== liveSessionSeqRef.current
        ) {
          return;
        }

        if (!res.ok || !json.ok || !json.bundle) {
          const errMsg = json.error || 'Không thể đọc 3 file Google Sheets nguồn cho Tổng quan tài chính.';
          setNineTabSyncError(errMsg);
          if (!silent) notify('error', errMsg);
          return;
        }

        const okSources = json.bundle.sources.filter((s) => s.ok).length;
        const failedSources = json.bundle.sources.filter((s) => s.configured && !s.ok);
        if (okSources > 0) {
          setLiveNineTabBundle(json.bundle);
        }
        if (failedSources.length > 0) {
          const warnMsg = failedSources
            .map((s) => `${s.label}: ${s.error || 'không đọc được'}`)
            .join(' · ');
          setNineTabSyncError(warnMsg);
          if (!silent) notify('info', `Đồng bộ ${okSources}/3 file nguồn thành công (${warnMsg}).`);
        } else if (!silent) {
          notify(
            'success',
            `Đã đồng bộ chỉ-đọc thành công ${okSources}/3 file Google Sheets nâng cấp.`,
          );
        }
      } catch (err) {
        if (
          requestSeq !== nineTabRequestSeqRef.current ||
          sessionAtStart !== liveSessionSeqRef.current
        ) {
          return;
        }
        const msg =
          err instanceof Error
            ? err.message
            : 'Lỗi kết nối khi đọc 3 file Google Sheets cho Tổng quan tài chính.';
        setNineTabSyncError(msg);
        if (!silent) notify('error', msg);
      } finally {
        if (requestSeq === nineTabRequestSeqRef.current) {
          nineTabInFlightRef.current = false;
          setIsSyncingNineTab(false);
        }
      }
    },
    [mode, liveUser, workspace, serverSyncCapabilities, notify],
  );

  // Đầu mối đồng bộ tin cậy:
  // 1) Chiếm khóa phân tán `sync_state/live_sheet` + kiểm tra lạc quan `expectedPublishedVersion` + ghi `sync_batches` (`in_progress`)
  // 2) Gọi đầu mối máy chủ `POST /api/sync/prepare` (single-flight + retry/backoff + kiểm định 5 tab + tính diff & KPI)
  // 3) Chỉ nâng `publishedSyncVersion` & công bố snapshot khi toàn bộ lô hoàn tất 0 lỗi ghi; mọi lỗi giữa lô đều ghi nhật ký và giữ nguyên bản công bố cũ.
  const syncLiveGoogleSheetNow = useCallback(
    async (silent = false, trigger: SyncTriggerSource = silent ? 'client_poll' : 'manual') => {
      if (syncingRef.current) return;
      if (mode === 'demo') {
        const now = new Date().toISOString();
        const totalDemoRows =
          demoState.contracts.length +
          demoState.expenses.length +
          demoState.transactions.length +
          demoState.receiptAllocations.length +
          demoState.investments.length;
        const batch: SyncBatchRecord = {
          id: `sync-${Date.now().toString(36)}`,
          source: 'live_sheet',
          status: 'completed',
          totalRows: totalDemoRows,
          processedRows: totalDemoRows,
          sourceRows: totalDemoRows,
          validRows: totalDemoRows,
          allRequiredTabsValid: true,
          errorCount: 0,
          trigger,
          basePublishedVersion: workspace.sheetSyncVersion ?? 1,
          targetVersion: workspace.sheetSyncVersion ?? 1,
          startedAt: now,
          finishedAt: now,
          actorEmail: currentUser.email,
          summary:
            'Làm mới dữ liệu mẫu chuẩn đủ 5/5 tab KNA thành công. Chuyển sang Chế độ thực và dán link Sheet để đồng bộ dữ liệu thật.',
          createdByUid: currentUser.uid,
          createdAt: now,
        };
        setDemoState((prev) => ({
          ...prev,
          workspace: { ...prev.workspace, lastSheetsSyncAt: now },
          syncBatches: [batch, ...prev.syncBatches.slice(0, 19)],
        }));
        if (!silent) notify('success', 'Đã làm mới dữ liệu đồng bộ (Chế độ dữ liệu mẫu).');
        return;
      }

      if (!liveUser || !liveUser.active) {
        if (!silent) {
          notify('error', 'Phiên tài khoản chưa được cấp quyền truy cập Chế độ thực.');
        }
        return;
      }

      const sheetUrl = (workspace.liveSheetUrl || '').trim();
      const hasServerSa = Boolean(serverSyncCapabilities?.serverServiceAccountConfigured);
      let accessToken = getSheetsAccessToken();

      if (!sheetUrl) {
        const msg = 'Chưa dán link Google Sheet trong mục Quản trị & Kết nối Sheet.';
        setLastSyncError(msg);
        if (!silent) notify('info', msg);
        return;
      }

      if (!hasServerSa && !accessToken) {
        if (silent) {
          setLocalAuthPaused(true);
          return;
        }
        try {
          const authRes = await signInWithGoogleWorkspace();
          accessToken = authRes.accessToken;
          setSheetsTokenAvailable(Boolean(accessToken));
          if (accessToken) {
            setLocalAuthPaused(false);
          }
        } catch {
          const msg = 'Cần cấp quyền đọc Google Sheets để đồng bộ trực tiếp dữ liệu.';
          setLastSyncError(msg);
          setLocalAuthPaused(true);
          notify('info', msg);
          return;
        }
        if (!accessToken) {
          const msg = 'Chưa nhận được quyền đọc Google Sheets từ phiên đăng nhập Google.';
          setLastSyncError(msg);
          setLocalAuthPaused(true);
          notify('info', msg);
          return;
        }
      }

      // Đánh dấu nhịp phối hợp đa tab để tránh hai tab trình duyệt cùng bấm giờ chạy trùng
      try {
        window.localStorage.setItem('kna-sync-tab-heartbeat', String(Date.now()));
      } catch {
        // ignore storage quota errors
      }

      syncingRef.current = true;
      setIsSyncingSheet(true);
      setLastSyncError(null);
      if (!silent) {
        setLocalAuthPaused(false);
      }

      const syncBatchId = `sync-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      const leaseId = `lease-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      const executionMode = serverSyncCapabilities?.activeExecutionMode ?? 'server_assisted_user_token';
      const expectedPublishedVersion = Math.max(
        Number(liveSyncState?.publishedSyncVersion ?? 0),
        Number(liveReportAggregate?.syncVersion ?? 0),
        Number(workspace.sheetSyncVersion ?? 0),
      );
      const baseIntervalSec = workspace.autoSyncIntervalSec ?? 30;

      let leaseAcquired = false;
      let startedAt = new Date().toISOString();
      let basePublishedVersion = expectedPublishedVersion;
      let targetVersion = expectedPublishedVersion + 1;
      let currentStage:
        | 'lease'
        | 'auth'
        | 'fetch_sheet'
        | 'validate_structure'
        | 'version_conflict'
        | 'write_firestore'
        | 'publish_snapshot'
        | 'unknown' = 'lease';
      let lastKnownSourceRows = 0;
      let lastKnownValidRows = 0;
      let lastKnownAllTabsValid = false;

      try {
        // BƯỚC 1: Chiếm khóa phân tán & kiểm tra phiên bản chống ghi đè trên Firestore
        const leaseResult = await acquireLiveSyncLease({
          leaseId,
          syncBatchId,
          actorUid: liveUser.uid,
          actorEmail: liveUser.email,
          trigger,
          expectedPublishedVersion,
          executionMode,
        });

        if (!leaseResult.ok) {
          if (leaseResult.reason === 'stale_version') {
            // Phiên trình duyệt đang giữ snapshot cũ hơn server -> tải lại toàn bộ dữ liệu mới từ Firestore, tuyệt đối không ghi đè
            await reloadFullLiveLedgers(true);
            setLastSyncError(leaseResult.message);
            if (!silent) notify('info', leaseResult.message);
          } else {
            // Phiên khác đang chạy hợp lệ -> bỏ qua êm để chống chạy trùng
            if (!silent) notify('info', leaseResult.message);
          }
          return;
        }

        leaseAcquired = true;
        startedAt = leaseResult.startedAt;
        basePublishedVersion = leaseResult.basePublishedVersion;
        targetVersion = leaseResult.targetVersion;

        // BƯỚC 2: Nạp đầy đủ 5 sổ cái hiện hành từ Firestore qua phân trang con trỏ làm baseline
        currentStage = 'fetch_sheet';
        const beforeSnapshot = await fetchAllLiveLedgersPaginated();
        setLiveContracts(beforeSnapshot.contracts);
        setLiveExpenses(beforeSnapshot.expenses);
        setLiveTransactions(beforeSnapshot.transactions);
        setLiveReceiptAllocations(beforeSnapshot.receiptAllocations);
        setLiveInvestments(beforeSnapshot.investments);
        setLiveCompleteness(beforeSnapshot.completeness);

        const incompleteBefore = Object.values(beforeSnapshot.completeness).filter(
          (c) => !c.isComplete,
        );
        const allBeforeFirestoreComplete = incompleteBefore.length === 0;

        // BƯỚC 3: Gọi đầu mối đồng bộ duy nhất phía máy chủ (POST /api/sync/prepare)
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (accessToken) {
          headers.Authorization = `Bearer ${accessToken}`;
        }

        const prepRes = await fetch('/api/sync/prepare', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            sheetUrl,
            actorEmail: liveUser.email,
            syncBatchId,
            targetVersion,
            workspace,
            referenceDateISO: liveTodayVN,
            existingContracts: beforeSnapshot.contracts,
            existingExpenses: beforeSnapshot.expenses,
            existingTransactions: beforeSnapshot.transactions,
            existingReceiptAllocations: beforeSnapshot.receiptAllocations,
            existingInvestments: beforeSnapshot.investments,
            existingBankAccounts: liveBankAccounts,
            allBeforeFirestoreComplete,
            incompleteFirestoreLabels: incompleteBefore.map((c) => c.label),
          }),
        });

        const prepJson = (await prepRes.json().catch(() => null)) as {
          ok?: boolean;
          code?: string;
          stage?: string;
          error?: string;
          prepared?: {
            executionMode: 'server_autonomous' | 'server_assisted_user_token';
            credentialSource: 'server_service_account' | 'user_bearer_token';
            spreadsheetId: string;
            spreadsheetTitle: string;
            resolvedTabGids?: SheetTabGidMap;
            targetVersion: number;
            parsed: SerializedLiveSheetPayload;
            syncPlan: SheetSyncPlan | null;
            projectedAggregate: ReportAggregateSnapshot | null;
            snapshotPublishable: boolean;
            unpublishedReason?: string;
          };
        } | null;

        if (!prepRes.ok || !prepJson?.ok || !prepJson.prepared) {
          throw new SyncHttpError(
            prepJson?.error || `Đầu mối đồng bộ máy chủ trả về lỗi (HTTP ${prepRes.status}).`,
            prepRes.status,
            prepJson?.code,
            (prepJson?.stage as typeof currentStage) || 'fetch_sheet',
          );
        }

        const { prepared } = prepJson;
        const parsed = prepared.parsed;
        lastKnownSourceRows = parsed.totalSourceRows;
        lastKnownValidRows = parsed.totalValidRows;
        lastKnownAllTabsValid = parsed.allRequiredTabsValid;

        // BƯỚC 4: Kiểm tra điều kiện công bố snapshot (đủ 5/5 tab + cấu trúc + Firestore nền đầy đủ)
        if (!prepared.snapshotPublishable || !prepared.syncPlan || !prepared.projectedAggregate) {
          currentStage = 'validate_structure';
          const attemptedAt = new Date().toISOString();
          const reasonText =
            prepared.unpublishedReason || 'Bản đồng bộ mới chưa đạt điều kiện đầy đủ để công bố.';

          const unpublishedNotice: UnpublishedSnapshotNotice = {
            attemptedAt,
            attemptedSyncVersion: targetVersion,
            sourceSpreadsheetTitle: parsed.spreadsheetTitle.slice(0, 180),
            reason: reasonText.slice(0, 320),
            missingTabKeys: parsed.missingTabKeys,
            invalidStructureTabKeys: parsed.invalidStructureTabKeys,
            totalSourceRows: parsed.totalSourceRows,
            totalValidRows: parsed.totalValidRows,
            totalErrorRows: parsed.totalErrorRows,
            tabReports: parsed.tabReports,
            validationIssues: parsed.validationIssues.slice(0, 100),
          };

          const baseLastValidAggregate =
            liveReportAggregate ??
            (await computeAggregateViaBackendOrFallback({
              workspace,
              contracts: beforeSnapshot.contracts,
              expenses: beforeSnapshot.expenses,
              bankAccounts: liveBankAccounts,
              transactions: beforeSnapshot.transactions,
              receiptAllocations: beforeSnapshot.receiptAllocations,
              investments: beforeSnapshot.investments,
              referenceDateISO: liveTodayVN,
              syncVersion: basePublishedVersion,
              sourceSpreadsheetTitle: parsed.spreadsheetTitle,
            }));

          const preservedAggregate = attachUnpublishedSyncNotice({
            lastValidAggregate: baseLastValidAggregate,
            notice: unpublishedNotice,
          });

          const summary =
            `CHƯA CÔNG BỐ v${targetVersion} "${parsed.spreadsheetTitle}": ${reasonText} Giữ nguyên bản hợp lệ gần nhất v${basePublishedVersion}.`.slice(
              0,
              480,
            );

          const failResult = await recordLiveSyncFailureOrPartial({
            leaseId,
            syncBatchId,
            actorUid: liveUser.uid,
            actorEmail: liveUser.email,
            trigger,
            executionMode: prepared.executionMode,
            basePublishedVersion,
            targetVersion,
            startedAt,
            status: 'failed',
            failedStage: 'validate_structure',
            totalRows: parsed.totalSourceRows,
            processedRows: 0,
            validRows: parsed.totalValidRows,
            errorCount: Math.max(1, parsed.totalErrorRows + parsed.warnings.length),
            allRequiredTabsValid: false,
            summary,
            errorDetails: reasonText,
            pauseDueToAuthError: false,
            baseIntervalSec,
            preservedAggregate,
          });

          setLocalConsecutiveFailures(failResult.consecutiveFailures);
          setNextScheduledPollAt(failResult.nextRetryAfterAt ?? null);
          setLiveReportAggregate(preservedAggregate);
          setLastSyncWarnings(parsed.warnings);
          setLastSyncError(summary);
          if (!silent) notify('error', summary);
          return;
        }

        // BƯỚC 5: Áp dụng diff đã tính sẵn trên máy chủ vào Firestore
        currentStage = 'write_firestore';
        const diff = await applyPreparedSyncPlanToFirestore(prepared.syncPlan);

        // BẢO VỆ QUAN TRỌNG: Nếu xảy ra lỗi ghi giữa lô -> KHÔNG công bố targetVersion như dữ liệu hoàn chỉnh!
        if (diff.syncErrors.length > 0) {
          const mutatedSucceeded =
            diff.addedCount + diff.updatedCount + diff.restoredCount + diff.removedCount;
          const summary =
            `THẤT BẠI GIỮA LÔ v${targetVersion} "${parsed.spreadsheetTitle}": ${diff.syncErrors.length} lỗi khi ghi Firestore (đã xử lý ${mutatedSucceeded} thay đổi). Giữ nguyên phiên bản công bố v${basePublishedVersion}.`.slice(
              0,
              480,
            );

          const failResult = await recordLiveSyncFailureOrPartial({
            leaseId,
            syncBatchId,
            actorUid: liveUser.uid,
            actorEmail: liveUser.email,
            trigger,
            executionMode: prepared.executionMode,
            basePublishedVersion,
            targetVersion,
            startedAt,
            status: 'partial_error',
            failedStage: 'write_firestore',
            totalRows: parsed.totalSourceRows,
            processedRows: mutatedSucceeded,
            validRows: parsed.totalValidRows,
            errorCount: diff.syncErrors.length + parsed.totalErrorRows,
            allRequiredTabsValid: parsed.allRequiredTabsValid,
            summary,
            errorDetails: diff.syncErrors.slice(0, 8).join(' | '),
            pauseDueToAuthError: false,
            baseIntervalSec,
          });

          setLocalConsecutiveFailures(failResult.consecutiveFailures);
          setNextScheduledPollAt(failResult.nextRetryAfterAt ?? null);
          setLastSyncWarnings([...parsed.warnings, ...diff.syncErrors]);
          setLastSyncError(summary);
          if (!silent) notify('error', summary);
          return;
        }

        // BƯỚC 6: Tải lại toàn tập sau ghi (nếu có thay đổi) & chốt công bố nguyên tử
        currentStage = 'publish_snapshot';
        const mutatedCount =
          diff.addedCount + diff.updatedCount + diff.restoredCount + diff.removedCount;

        let finalAggregate = prepared.projectedAggregate;
        let allFirestoreComplete = allBeforeFirestoreComplete;

        if (mutatedCount > 0 || prepared.syncPlan.bankAccountsToCreate.length > 0) {
          const afterSnapshot = await fetchAllLiveLedgersPaginated();
          setLiveContracts(afterSnapshot.contracts);
          setLiveExpenses(afterSnapshot.expenses);
          setLiveTransactions(afterSnapshot.transactions);
          setLiveReceiptAllocations(afterSnapshot.receiptAllocations);
          setLiveInvestments(afterSnapshot.investments);
          setLiveCompleteness(afterSnapshot.completeness);
          allFirestoreComplete = Object.values(afterSnapshot.completeness).every(
            (c) => c.isComplete,
          );

          const mergedBankAccounts = [...liveBankAccounts];
          for (const acc of parsed.discoveredBankAccounts) {
            if (!mergedBankAccounts.some((b) => b.id === acc.id)) {
              mergedBankAccounts.push(acc);
            }
          }

          finalAggregate = await computeAggregateViaBackendOrFallback({
            workspace: { ...workspace, sheetSyncVersion: targetVersion },
            contracts: afterSnapshot.contracts,
            expenses: afterSnapshot.expenses,
            bankAccounts: mergedBankAccounts,
            transactions: afterSnapshot.transactions,
            receiptAllocations: afterSnapshot.receiptAllocations,
            investments: afterSnapshot.investments,
            referenceDateISO: liveTodayVN,
            syncVersion: targetVersion,
            sourceSpreadsheetTitle: parsed.spreadsheetTitle,
            tabReports: parsed.tabReports,
            validationIssues: parsed.validationIssues.slice(0, 200),
            unpublishedSync: undefined,
          });
        }

        const shouldAdvanceVersion =
          mutatedCount > 0 ||
          parsed.initializedRowIdCount > 0 ||
          Boolean(liveReportAggregate?.unpublishedSync) ||
          basePublishedVersion === 0;

        const isFullySuccessful =
          parsed.allRequiredTabsValid &&
          allFirestoreComplete &&
          parsed.totalErrorRows === 0 &&
          parsed.warnings.length === 0;

        const details: string[] = [
          `nguồn ${parsed.totalSourceRows}`,
          `hợp lệ ${parsed.totalValidRows}`,
          ...(parsed.totalErrorRows > 0 ? [`cách ly lỗi ${parsed.totalErrorRows}`] : []),
          `thêm ${diff.addedCount}`,
          `cập nhật ${diff.updatedCount}`,
          ...(diff.restoredCount > 0 ? [`khôi phục ${diff.restoredCount}`] : []),
          ...(diff.removedCount > 0 ? [`vô hiệu mất nguồn ${diff.removedCount}`] : []),
          ...(parsed.initializedRowIdCount > 0
            ? [`gắn mới ${parsed.initializedRowIdCount} KNA_ROW_ID`]
            : []),
          ...(diff.lockedSkippedCount > 0
            ? [`bảo toàn ${diff.lockedSkippedCount} GD khóa sổ`]
            : []),
          ...(diff.reviewFlaggedCount > 0
            ? [`cần rà soát ${diff.reviewFlaggedCount} dòng có bổ sung Web`]
            : []),
        ];
        const effectiveVer = shouldAdvanceVersion ? targetVersion : basePublishedVersion;
        const summary = `${
          isFullySuccessful
            ? 'Đồng bộ đủ 5/5 tab qua máy chủ'
            : 'Đã công bố dòng hợp lệ (có dòng cần xử lý)'
        } v${effectiveVer} "${parsed.spreadsheetTitle}": ${details.join(', ')}.`.slice(0, 480);

        const resolvedTabGids: SheetTabGidMap = {
          ...(parsed.resolvedTabGids ?? {}),
          ...(prepared.resolvedTabGids ?? {}),
        };

        const commitRes = await commitLiveSyncPublish({
          leaseId,
          syncBatchId,
          targetVersion,
          actorUid: liveUser.uid,
          actorEmail: liveUser.email,
          trigger,
          executionMode: prepared.executionMode,
          startedAt,
          aggregate: finalAggregate,
          totalSourceRows: parsed.totalSourceRows,
          totalValidRows: parsed.totalValidRows,
          totalErrorRows: parsed.totalErrorRows,
          warningsCount: parsed.warnings.length,
          allRequiredTabsValid: parsed.allRequiredTabsValid && allFirestoreComplete,
          summary,
          shouldAdvanceVersion,
          resolvedTabGids,
        });

        if (!commitRes.ok) {
          throw new SyncHttpError(commitRes.message, 409, 'LEASE_LOST', 'publish_snapshot');
        }

        // Ghi nhật ký kiểm toán cho từng dòng có bổ sung/xác nhận trên Web bị Google Sheet thay đổi (tối đa 25 mục/lô)
        if (diff.preservedChangeEvents.length > 0) {
          const auditNow = new Date().toISOString();
          for (const ev of diff.preservedChangeEvents.slice(0, 25)) {
            const auditEntry: AuditLogRecord = {
              id: `audit-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
              action: 'sync_preserved_app_enrichment',
              targetType: ev.recordType,
              targetId: ev.recordId,
              ...(ev.entityId ? { entityId: ev.entityId.slice(0, 64) } : {}),
              reason: `Đồng bộ lô ${syncBatchId} phát hiện sổ gốc Google Sheet thay đổi trên dòng đã có xác nhận/bổ sung từ Web — đã giữ nguyên phần Web và gắn cờ rà soát.`.slice(
                0,
                500,
              ),
              summary: ev.summary.slice(0, 500),
              beforeSnapshot: ev.beforeSnapshot.slice(0, 1000),
              afterSnapshot: ev.afterSnapshot.slice(0, 1000),
              actorUid: liveUser.uid,
              actorEmail: liveUser.email,
              actorName: liveUser.displayName,
              createdAt: auditNow,
            };
            try {
              await appendLiveAuditLog(auditEntry);
            } catch (auditErr) {
              console.warn('Không thể ghi audit_log bảo toàn bổ sung Web:', auditErr);
            }
          }
        }

        if (Object.keys(resolvedTabGids).length > 0) {
          setLiveWorkspace((prev) => ({
            ...prev,
            sheetTabGids: {
              ...(prev.sheetTabGids ?? {}),
              ...resolvedTabGids,
            },
          }));
        }

        if (shouldAdvanceVersion) {
          setLiveReportAggregate({ ...finalAggregate, syncVersion: commitRes.publishedVersion });
        }
        setLocalConsecutiveFailures(0);
        setLocalAuthPaused(false);
        setNextScheduledPollAt(null);
        setLastSyncWarnings(parsed.warnings);
        if (parsed.warnings.length > 0) {
          setLastSyncError(parsed.warnings[0]);
        }
        if (!silent) {
          notify(
            isFullySuccessful && diff.reviewFlaggedCount === 0 ? 'success' : 'info',
            summary,
          );
        }
        // Chạy song song đồng bộ 11 tab mở rộng CFO & bộ 9 tab Tổng quan điều hành (chỉ đọc, không chặn 5 tab lõi)
        void syncCfoExtensionsNow(true);
        void syncNineTabFinancialOverviewNow(true);
      } catch (err) {
        const classified = classifySyncError(err, currentStage);
        setLastSyncError(classified.message);

        if (classified.shouldPausePolling) {
          setLocalAuthPaused(true);
          if (classified.kind === 'auth') {
            clearSheetsAccessToken();
            setSheetsTokenAvailable(false);
          }
        }

        if (leaseAcquired && liveUser) {
          try {
            const failRes = await recordLiveSyncFailureOrPartial({
              leaseId,
              syncBatchId,
              actorUid: liveUser.uid,
              actorEmail: liveUser.email,
              trigger,
              executionMode,
              basePublishedVersion,
              targetVersion,
              startedAt,
              status: 'failed',
              failedStage: classified.failedStage,
              totalRows: lastKnownSourceRows,
              processedRows: 0,
              validRows: lastKnownValidRows,
              errorCount: 1,
              allRequiredTabsValid: lastKnownAllTabsValid,
              summary: `LỖI ĐỒNG BỘ (${classified.failedStage}): ${classified.message}`.slice(0, 480),
              errorDetails: classified.message,
              pauseDueToAuthError: classified.shouldPausePolling,
              baseIntervalSec,
            });
            setLocalConsecutiveFailures(failRes.consecutiveFailures);
            setNextScheduledPollAt(failRes.nextRetryAfterAt ?? null);
          } catch {
            setLocalConsecutiveFailures((prev) => prev + 1);
          }
        } else {
          setLocalConsecutiveFailures((prev) => prev + 1);
        }

        if (!silent) notify('error', classified.message);
      } finally {
        syncingRef.current = false;
        setIsSyncingSheet(false);
      }
    },
    [
      mode,
      demoState.contracts.length,
      demoState.expenses.length,
      demoState.transactions.length,
      demoState.receiptAllocations.length,
      demoState.investments.length,
      currentUser.uid,
      currentUser.email,
      liveUser,
      workspace,
      liveBankAccounts,
      liveSyncState,
      liveReportAggregate,
      liveTodayVN,
      serverSyncCapabilities,
      reloadFullLiveLedgers,
      syncCfoExtensionsNow,
      syncNineTabFinancialOverviewNow,
      notify,
    ],
  );

  // Cơ chế cập nhật định kỳ tạm thời khi ứng dụng đang hoạt động (thay cho setInterval cố định):
  // - CHỈ chạy khi chưa có Scheduler phía máy chủ (`!serverSchedulerConfigured`), tab đang visible và KHÔNG bị tạm dừng do lỗi quyền.
  // - Tự giãn thời gian chờ tăng dần (exponential backoff + jitter) khi có lỗi liên tiếp.
  // - Phối hợp giữa nhiều tab trình duyệt bằng localStorage heartbeat + khóa lease Firestore + single-flight server.
  useEffect(() => {
    const canReadSheet =
      sheetsTokenAvailable || Boolean(serverSyncCapabilities?.serverServiceAccountConfigured);
    const serverAutonomous = Boolean(
      serverSyncCapabilities?.serverSchedulerConfigured &&
        serverSyncCapabilities?.serverServiceAccountConfigured &&
        serverSyncCapabilities?.firestoreServerWriterConfigured,
    );

    if (
      mode !== 'live' ||
      !liveUser ||
      !workspace.autoSyncEnabled ||
      !workspace.liveSheetUrl ||
      !canReadSheet ||
      serverAutonomous
    ) {
      initialLiveSyncKeyRef.current = null;
      setNextScheduledPollAt(null);
      return;
    }

    const pausedAuth = Boolean(localAuthPaused || liveSyncState?.pausedDueToAuthError);
    if (pausedAuth) {
      setNextScheduledPollAt(null);
      return;
    }

    const effectiveFailures = Math.max(
      localConsecutiveFailures,
      liveSyncState?.consecutiveFailures ?? 0,
    );
    const baseSec = workspace.autoSyncIntervalSec ?? 30;
    const syncSessionKey = `${liveUser.uid}::${workspace.liveSheetUrl}`;
    let timerId: number | null = null;
    let cancelled = false;

    const scheduleNextRun = (isInitial: boolean) => {
      if (cancelled) return;
      if (isInitial) {
        const delayMs = 2000;
        setNextScheduledPollAt(new Date(Date.now() + delayMs).toISOString());
        timerId = window.setTimeout(() => {
          if (cancelled) return;
          if (document.visibilityState === 'visible') {
            syncLiveGoogleSheetNow(true, 'client_poll');
          }
        }, delayMs);
        return;
      }

      const plan = computeNextSyncBackoff({
        baseIntervalSec: baseSec,
        consecutiveFailures: effectiveFailures,
        pausedDueToAuthError: false,
      });
      if (!plan.shouldSchedule) {
        setNextScheduledPollAt(null);
        return;
      }

      setNextScheduledPollAt(plan.nextRetryAfterAt ?? null);
      timerId = window.setTimeout(() => {
        if (cancelled) return;
        if (document.visibilityState !== 'visible') {
          scheduleNextRun(false);
          return;
        }
        // Kiểm tra nhịp giữa các tab cùng mở để không bắn trùng trong cùng cửa sổ thời gian
        try {
          const lastBeat = Number(window.localStorage.getItem('kna-sync-tab-heartbeat') || '0');
          if (Number.isFinite(lastBeat) && Date.now() - lastBeat < Math.min(plan.delayMs * 0.7, 12_000)) {
            scheduleNextRun(false);
            return;
          }
        } catch {
          // ignore storage access issues
        }
        void syncLiveGoogleSheetNow(true, 'client_poll');
      }, plan.delayMs);
    };

    const isInitial = initialLiveSyncKeyRef.current !== syncSessionKey && effectiveFailures === 0;
    if (isInitial) {
      initialLiveSyncKeyRef.current = syncSessionKey;
    }
    scheduleNextRun(isInitial);

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible' && !syncingRef.current && !cancelled) {
        if (timerId !== null) window.clearTimeout(timerId);
        scheduleNextRun(false);
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      cancelled = true;
      if (timerId !== null) window.clearTimeout(timerId);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [
    mode,
    liveUser,
    workspace.autoSyncEnabled,
    workspace.liveSheetUrl,
    workspace.autoSyncIntervalSec,
    sheetsTokenAvailable,
    serverSyncCapabilities,
    localAuthPaused,
    liveSyncState?.pausedDueToAuthError,
    localConsecutiveFailures,
    liveSyncState?.consecutiveFailures,
    liveSyncState?.lastAttemptAt,
    syncLiveGoogleSheetNow,
  ]);

  const switchDemoUser = useCallback(
    (uid: string) => {
      const target = demoState.users.find((u) => u.uid === uid);
      if (!target) return;
      setDemoState((prev) => ({ ...prev, activeDemoUid: uid }));
      notify('info', `Đang xem với tài khoản mẫu: ${target.displayName}`);
    },
    [demoState.users, notify],
  );

  const resetDemoData = useCallback(() => {
    window.localStorage.removeItem(DEMO_STORAGE_KEY);
    setDemoState({
      workspace: structuredClone(DEMO_WORKSPACE),
      contracts: structuredClone(DEMO_CONTRACTS),
      expenses: structuredClone(DEMO_EXPENSES),
      bankAccounts: structuredClone(DEMO_BANK_ACCOUNTS),
      bankStatementCheckpoints: structuredClone(DEMO_BANK_STATEMENT_CHECKPOINTS),
      transactions: structuredClone(DEMO_TRANSACTIONS),
      receiptAllocations: structuredClone(DEMO_RECEIPT_ALLOCATIONS),
      investments: structuredClone(DEMO_INVESTMENTS),
      investmentCashflows: structuredClone(DEMO_INVESTMENT_CASHFLOWS),
      overdueAssessments: structuredClone(DEMO_OVERDUE_ASSESSMENTS),
      auditLogs: structuredClone(DEMO_AUDIT_LOGS),
      feedbackItems: structuredClone(DEMO_FEEDBACK),
      allowedEmails: structuredClone(DEMO_ALLOWED_EMAILS),
      syncBatches: structuredClone(DEMO_SYNC_BATCHES),
      businessKeys: buildInitialDemoBusinessKeys(),
      users: structuredClone(DEMO_USERS),
      activeDemoUid: DEMO_USERS[0].uid,
      dashboardLayouts: {
        [DEMO_USERS[0].uid]: buildDefaultLayout(DEMO_USERS[0].uid, 'executive'),
      },
    });
    setEntityFilter('ALL');
    setCutoffDateOverride(null);
    setSelectedYearOverride(null);
    notify('success', 'Đã làm mới bộ dữ liệu mẫu KNA ban đầu.');
  }, [notify]);

  const recordAuditLog = useCallback(
    async (input: {
      action: AuditLogAction;
      targetType: 'workspace' | 'transaction' | 'investment';
      targetId: string;
      entityId?: string;
      summary: string;
      reason: string;
      beforeSnapshot?: string;
      afterSnapshot?: string;
    }) => {
      const cleanReason = input.reason.trim().slice(0, 500);
      const cleanSummary = input.summary.trim().slice(0, 500);
      const entry: AuditLogRecord = {
        id: `audit-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        action: input.action,
        targetType: input.targetType,
        targetId: input.targetId,
        ...(input.entityId ? { entityId: input.entityId.slice(0, 64) } : {}),
        reason: cleanReason,
        summary: cleanSummary,
        ...(input.beforeSnapshot ? { beforeSnapshot: input.beforeSnapshot.slice(0, 1000) } : {}),
        ...(input.afterSnapshot ? { afterSnapshot: input.afterSnapshot.slice(0, 1000) } : {}),
        actorUid: currentUser.uid,
        actorEmail: currentUser.email,
        actorName: currentUser.displayName,
        createdAt: new Date().toISOString(),
      };
      if (mode === 'live') {
        await appendLiveAuditLog(entry);
      } else {
        setDemoState((prev) => ({
          ...prev,
          auditLogs: [entry, ...prev.auditLogs],
        }));
      }
      return entry;
    },
    [currentUser.displayName, currentUser.email, currentUser.uid, mode],
  );

  const saveWorkspaceSettings = useCallback(
    async (next: WorkspaceConfig) => {
      if (currentUser.role !== 'admin') {
        throw new Error('Chỉ Quản trị viên (Admin) mới được phép thay đổi cấu hình quản trị và kết nối Sheet.');
      }
      if ((next.closedThroughDate || '') !== (workspace.closedThroughDate || '')) {
        throw new Error(
          'Không thể thay đổi ngày khóa sổ âm thầm. Hãy dùng thao tác Khóa/Mở khóa kỳ kèm lý do để ghi nhận audit log.',
        );
      }
      const updated: WorkspaceConfig = {
        ...next,
        closedThroughDate: workspace.closedThroughDate,
        periodUnlockWindow: workspace.periodUnlockWindow ?? null,
        updatedAt: new Date().toISOString(),
      };
      if (mode === 'live') {
        await saveLiveWorkspaceConfig(updated);
        setLiveWorkspace(updated);
      } else {
        setDemoState((prev) => ({ ...prev, workspace: updated }));
      }
      notify('success', 'Đã lưu cấu hình nguồn dữ liệu & vùng làm việc KNA.');
    },
    [currentUser.role, mode, notify, workspace.closedThroughDate, workspace.periodUnlockWindow],
  );

  const persistLayout = useCallback(
    (nextLayout: UserDashboardLayout) => {
      if (mode === 'live') {
        setLiveDashboardLayout(nextLayout);
        if (layoutSaveTimerRef.current) window.clearTimeout(layoutSaveTimerRef.current);
        layoutSaveTimerRef.current = window.setTimeout(() => {
          saveLiveDashboardLayout(nextLayout).catch((err) => {
            console.error('Failed to save dashboard layout:', err);
          });
        }, 1000);
      } else {
        setDemoState((prev) => ({
          ...prev,
          dashboardLayouts: {
            ...prev.dashboardLayouts,
            [nextLayout.uid]: nextLayout,
          },
        }));
      }
    },
    [mode],
  );

  const updateDashboardWidgets = useCallback(
    (widgets: DashboardWidgetConfig[], preset: DashboardPresetId = 'custom') => {
      const nextLayout: UserDashboardLayout = {
        uid: currentUser.uid,
        activePreset: preset,
        widgets,
        updatedAt: new Date().toISOString(),
      };
      persistLayout(nextLayout);
    },
    [currentUser.uid, persistLayout],
  );

  const applyDashboardPreset = useCallback(
    (preset: Exclude<DashboardPresetId, 'custom'>) => {
      const nextLayout = buildDefaultLayout(currentUser.uid, preset);
      persistLayout(nextLayout);
      notify('info', `Đã áp dụng bố cục "${DASHBOARD_PRESETS[preset].label}".`);
    },
    [currentUser.uid, persistLayout, notify],
  );

  const resetDashboardLayout = useCallback(() => {
    const nextLayout = buildDefaultLayout(currentUser.uid, 'executive');
    persistLayout(nextLayout);
    notify('success', 'Đã khôi phục bố cục Tổng quan tài chính mặc định.');
  }, [currentUser.uid, persistLayout, notify]);

  const upsertAllowedEmail = useCallback(
    async (input: {
      email: string;
      displayName: string;
      role: 'admin' | 'member';
      active: boolean;
    }) => {
      const cleanEmail = normalizeEmail(input.email);
      const guard = validateAdminAllowlistMutation({
        actorRole: currentUser.role,
        targetEmail: cleanEmail,
        action: 'upsert',
        nextRole: input.role,
        nextActive: input.active,
      });
      if (!guard.ok) {
        throw new Error(guard.message);
      }
      const isRoot = isBootstrapAdminEmail(cleanEmail);
      const record: AllowedEmailRecord = {
        id: buildEmailDocId(cleanEmail),
        email: cleanEmail,
        displayName: input.displayName.trim() || cleanEmail.split('@')[0],
        role: isRoot ? 'admin' : input.role,
        active: isRoot ? true : input.active,
        addedBy: currentUser.email,
        updatedAt: new Date().toISOString(),
      };
      if (mode === 'live') {
        const { syncedProfiles } = await saveLiveAllowedEmail(record);
        const profileNote =
          syncedProfiles > 0
            ? ` (đã đồng bộ ngay sang ${syncedProfiles} hồ sơ users/{uid} đang hoạt động)`
            : '';
        if (!record.active) {
          notify(
            'info',
            `Đã tạm khóa Lớp 2 (Ứng dụng & Firestore) cho ${cleanEmail}${profileNote}. Hãy gỡ thêm quyền ở Lớp 1 (AI Studio) và Lớp 3 (Drive/Sheet) nếu cần thu hồi toàn diện.`,
          );
        } else {
          notify(
            'success',
            `Đã cập nhật Lớp 2 (Ứng dụng & Firestore — ${record.role === 'admin' ? 'Admin' : 'Thành viên'}) cho ${cleanEmail}${profileNote}. Lưu ý kiểm tra riêng Lớp 1 (AI Studio) và Lớp 3 (Drive/Sheet).`,
          );
        }
      } else {
        setDemoState((prev) => {
          const exists = prev.allowedEmails.some((e) => e.id === record.id);
          const nextAllowed = exists
            ? prev.allowedEmails.map((e) => (e.id === record.id ? record : e))
            : [...prev.allowedEmails, record];
          const nextUsers = prev.users.map((u) =>
            normalizeEmail(u.email) === cleanEmail
              ? {
                  ...u,
                  role: (record.role === 'admin' ? 'admin' : 'finance') as UserProfile['role'],
                  canExportMaster: record.role === 'admin' && record.active,
                  active: record.active,
                }
              : u,
          );
          return {
            ...prev,
            allowedEmails: nextAllowed,
            users: nextUsers,
          };
        });
        notify(
          'success',
          `Đã cập nhật Lớp 2 (Ứng dụng & Firestore) cho ${cleanEmail} (mô phỏng). Nhớ kiểm tra riêng Lớp 1 (AI Studio) và Lớp 3 (Drive/Sheet) khi triển khai thực.`,
        );
      }
    },
    [currentUser.email, currentUser.role, mode, notify],
  );

  const removeAllowedEmail = useCallback(
    async (docId: string) => {
      const target = allowedEmails.find((e) => e.id === docId);
      const guard = validateAdminAllowlistMutation({
        actorRole: currentUser.role,
        targetEmail: target?.email || 'unknown@kna.local',
        action: 'delete',
      });
      if (!guard.ok) {
        throw new Error(guard.message);
      }
      if (mode === 'live') {
        const { syncedProfiles } = await deleteLiveAllowedEmail(docId, target?.email);
        const profileNote =
          syncedProfiles > 0 ? ` và vô hiệu hóa ${syncedProfiles} hồ sơ users/{uid}` : '';
        notify(
          'info',
          `Đã thu hồi Lớp 2 (Ứng dụng & Firestore) của ${target?.email || 'tài khoản'}${profileNote}. Hãy gỡ thêm quyền ở Lớp 1 (AI Studio) và Lớp 3 (Drive/Sheet) nếu cần.`,
        );
      } else {
        setDemoState((prev) => ({
          ...prev,
          allowedEmails: prev.allowedEmails.filter((e) => e.id !== docId),
          users: target
            ? prev.users.map((u) =>
                normalizeEmail(u.email) === normalizeEmail(target.email)
                  ? { ...u, active: false, role: 'finance', canExportMaster: false }
                  : u,
              )
            : prev.users,
        }));
        notify(
          'info',
          `Đã thu hồi Lớp 2 (Ứng dụng & Firestore) của ${target?.email || 'tài khoản'}.`,
        );
      }
    },
    [allowedEmails, currentUser.role, mode, notify],
  );

  const upsertInvestment = useCallback(
    async (input: Omit<InvestmentRecord, 'updatedAt'>) => {
      if (mode === 'live' && Boolean(liveWorkspace.liveSheetUrl?.trim())) {
        throw new Error(
          'Danh mục Đầu tư đang được quản lý tập trung tại Google Sheet (tab Đầu tư tài chính). Hãy mở tab nguồn trên Sheet để thêm hoặc sửa vị thế; trên Web chỉ cập nhật chính sách đáo hạn, thuế/phí và lịch cổ tức.',
        );
      }
      const record: InvestmentRecord = {
        ...input,
        updatedAt: new Date().toISOString(),
      };
      if (mode === 'live') {
        await saveLiveInvestment(record);
        const nextInvestments = liveInvestments.some((i) => i.id === record.id)
          ? liveInvestments.map((i) => (i.id === record.id ? record : i))
          : [record, ...liveInvestments];
        setLiveInvestments(nextInvestments);
        const nextAgg = await computeAggregateViaBackendOrFallback({
          workspace: liveWorkspace,
          contracts: liveContracts,
          expenses: liveExpenses,
          bankAccounts: liveBankAccounts,
          transactions: liveTransactions,
          receiptAllocations: liveReceiptAllocations,
          investments: nextInvestments,
          referenceDateISO: liveTodayVN,
          syncVersion: liveWorkspace.sheetSyncVersion ?? 0,
          sourceSpreadsheetTitle: liveReportAggregate?.sourceSpreadsheetTitle,
          tabReports: liveReportAggregate?.tabReports,
          validationIssues: liveReportAggregate?.validationIssues,
          unpublishedSync: liveReportAggregate?.unpublishedSync,
        });
        await saveLiveReportAggregate(nextAgg);
        setLiveReportAggregate(nextAgg);
      } else {
        setDemoState((prev) => {
          const exists = prev.investments.some((i) => i.id === record.id);
          return {
            ...prev,
            investments: exists
              ? prev.investments.map((i) => (i.id === record.id ? record : i))
              : [record, ...prev.investments],
          };
        });
      }
      notify('success', `Đã lưu danh mục đầu tư ${record.code}.`);
    },
    [
      mode,
      liveInvestments,
      liveWorkspace,
      liveContracts,
      liveExpenses,
      liveBankAccounts,
      liveTransactions,
      liveReceiptAllocations,
      liveTodayVN,
      liveReportAggregate,
      notify,
    ],
  );

  const removeInvestment = useCallback(
    async (id: string) => {
      if (mode === 'live') {
        await deleteLiveInvestment(id);
        const nextInvestments = liveInvestments.filter((i) => i.id !== id);
        setLiveInvestments(nextInvestments);
        const nextAgg = await computeAggregateViaBackendOrFallback({
          workspace: liveWorkspace,
          contracts: liveContracts,
          expenses: liveExpenses,
          bankAccounts: liveBankAccounts,
          transactions: liveTransactions,
          receiptAllocations: liveReceiptAllocations,
          investments: nextInvestments,
          referenceDateISO: liveTodayVN,
          syncVersion: liveWorkspace.sheetSyncVersion ?? 0,
          sourceSpreadsheetTitle: liveReportAggregate?.sourceSpreadsheetTitle,
          tabReports: liveReportAggregate?.tabReports,
          validationIssues: liveReportAggregate?.validationIssues,
          unpublishedSync: liveReportAggregate?.unpublishedSync,
        });
        await saveLiveReportAggregate(nextAgg);
        setLiveReportAggregate(nextAgg);
      } else {
        setDemoState((prev) => ({
          ...prev,
          investments: prev.investments.filter((i) => i.id !== id),
        }));
      }
      notify('info', 'Đã gỡ khoản đầu tư khỏi danh mục.');
    },
    [
      mode,
      liveInvestments,
      liveWorkspace,
      liveContracts,
      liveExpenses,
      liveBankAccounts,
      liveTransactions,
      liveReceiptAllocations,
      liveTodayVN,
      liveReportAggregate,
      notify,
    ],
  );

  const updateInvestmentAppPolicy = useCallback(
    async (input: {
      investmentId: string;
      maturityAction: InvestmentMaturityAction;
      estimatedTaxFeePct: number;
      appEnrichmentNote?: string;
    }) => {
      const target = investments.find((i) => i.id === input.investmentId);
      if (!target) {
        throw new Error('Không tìm thấy vị thế đầu tư cần cập nhật chính sách trên Web.');
      }
      const taxPct = Number(input.estimatedTaxFeePct);
      if (!Number.isFinite(taxPct) || taxPct < 0 || taxPct > 50) {
        throw new Error('Tỷ lệ thuế/phí ước tính phải nằm trong khoảng 0% đến 50%.');
      }
      const now = new Date().toISOString();
      const cleanNote = input.appEnrichmentNote?.trim().slice(0, 400);
      const resolvedAction: InvestmentMaturityAction = target.maturityDate
        ? input.maturityAction === 'none'
          ? 'rollover'
          : input.maturityAction
        : 'none';
      const updated: InvestmentRecord = {
        ...target,
        maturityAction: resolvedAction,
        estimatedTaxFeePct: Math.round(taxPct * 100) / 100,
        appEnrichedAt: now,
        appEnrichedByEmail: currentUser.email,
        updatedAt: now,
        ...(cleanNote ? { appEnrichmentNote: cleanNote } : {}),
      };
      if (!cleanNote) {
        delete updated.appEnrichmentNote;
      }

      if (mode === 'live') {
        await saveLiveInvestment(updated);
        setLiveInvestments((prev) => prev.map((i) => (i.id === updated.id ? updated : i)));
      } else {
        setDemoState((prev) => ({
          ...prev,
          investments: prev.investments.map((i) => (i.id === updated.id ? updated : i)),
        }));
      }

      await recordAuditLog({
        action: 'update_investment_app_policy',
        targetType: 'investment',
        targetId: updated.id,
        entityId: updated.entityId,
        summary: `Cập nhật chính sách vận hành Web cho vị thế ${updated.code}: ${resolvedAction}, thuế/phí ${updated.estimatedTaxFeePct}%`,
        reason:
          cleanNote && cleanNote.length >= 10
            ? cleanNote
            : `Cập nhật phần bổ sung vận hành trên Web cho ${updated.code} (giữ nguyên sổ gốc Google Sheet).`,
        beforeSnapshot: `maturityAction=${target.maturityAction ?? 'none'}, taxFeePct=${target.estimatedTaxFeePct ?? 0}%, note=${target.appEnrichmentNote || '(trống)'}`,
        afterSnapshot: `maturityAction=${resolvedAction}, taxFeePct=${updated.estimatedTaxFeePct}%, note=${cleanNote || '(trống)'}`,
      });

      notify(
        'success',
        `Đã lưu chính sách Web cho ${updated.code}. Các thiết lập này được giữ nguyên khi đồng bộ Google Sheet.`,
      );
    },
    [currentUser.email, investments, mode, notify, recordAuditLog],
  );

  const retireLegacyManualInvestment = useCallback(
    async (investmentId: string, reason: string) => {
      if (currentUser.role !== 'admin') {
        throw new Error('Chỉ Quản trị viên (Admin) mới được phép gỡ bản ghi đầu tư nội bộ cũ.');
      }
      const target = investments.find((i) => i.id === investmentId);
      if (!target) {
        throw new Error('Không tìm thấy vị thế đầu tư cần gỡ.');
      }
      if (isSheetManagedRecord(target, 'inv-sh-')) {
        throw new Error(
          'Vị thế này được đồng bộ từ Google Sheet. Hãy xóa hoặc cập nhật trực tiếp tại tab Đầu tư tài chính trên Sheet rồi bấm Đồng bộ.',
        );
      }
      const cleanReason = reason.trim();
      if (cleanReason.length < 10) {
        throw new Error('Vui lòng nhập lý do chuyển sang Google Sheet hoặc gỡ bản ghi (tối thiểu 10 ký tự).');
      }

      if (mode === 'live') {
        await deleteLiveInvestment(target.id);
        const nextInvestments = liveInvestments.filter((i) => i.id !== target.id);
        setLiveInvestments(nextInvestments);
        const nextAgg = await computeAggregateViaBackendOrFallback({
          workspace: liveWorkspace,
          contracts: liveContracts,
          expenses: liveExpenses,
          bankAccounts: liveBankAccounts,
          transactions: liveTransactions,
          receiptAllocations: liveReceiptAllocations,
          investments: nextInvestments,
          referenceDateISO: liveTodayVN,
          syncVersion: liveWorkspace.sheetSyncVersion ?? 0,
          sourceSpreadsheetTitle: liveReportAggregate?.sourceSpreadsheetTitle,
          tabReports: liveReportAggregate?.tabReports,
          validationIssues: liveReportAggregate?.validationIssues,
          unpublishedSync: liveReportAggregate?.unpublishedSync,
        });
        await saveLiveReportAggregate(nextAgg);
        setLiveReportAggregate(nextAgg);
      } else {
        setDemoState((prev) => ({
          ...prev,
          investments: prev.investments.filter((i) => i.id !== target.id),
        }));
      }

      await recordAuditLog({
        action: 'retire_legacy_manual_investment',
        targetType: 'investment',
        targetId: target.id,
        entityId: target.entityId,
        summary: `Gỡ bản ghi đầu tư nội bộ cũ ${target.code} (${target.name}) sau khi thống nhất nguồn Sheet`,
        reason: cleanReason,
        beforeSnapshot: `${target.code} | Vốn gốc ${target.principalAmount.toLocaleString('vi-VN')}đ | NAV ${target.currentValue.toLocaleString('vi-VN')}đ`,
        afterSnapshot: 'Đã gỡ khỏi danh mục nội bộ cũ',
      });

      notify('info', `Đã gỡ bản ghi nội bộ cũ ${target.code} và ghi nhật ký kiểm toán.`);
    },
    [
      currentUser.role,
      investments,
      liveBankAccounts,
      liveContracts,
      liveExpenses,
      liveInvestments,
      liveReceiptAllocations,
      liveReportAggregate,
      liveTodayVN,
      liveTransactions,
      liveWorkspace,
      mode,
      notify,
      recordAuditLog,
    ],
  );

  const acknowledgeSyncReview = useCallback(
    async (input: {
      recordType: 'transaction' | 'investment';
      recordId: string;
      note?: string;
    }) => {
      const now = new Date().toISOString();
      const cleanNote = input.note?.trim().slice(0, 400);
      if (input.recordType === 'transaction') {
        const target = transactions.find((t) => t.id === input.recordId);
        if (!target) {
          throw new Error('Không tìm thấy giao dịch cần xác nhận rà soát.');
        }
        const isLocked = Boolean(
          workspace.closedThroughDate && target.date <= workspace.closedThroughDate,
        );
        if (isLocked && !isDateWithinActiveUnlockWindow(target.date, workspace, currentUser.uid)) {
          throw new Error(
            `Giao dịch ngày ${target.date} thuộc kỳ khóa sổ (<= ${workspace.closedThroughDate}). Hãy nhờ Admin mở khóa tạm thời để cập nhật trạng thái rà soát.`,
          );
        }
        const updated: TransactionRecord = {
          ...target,
          syncReviewRequired: false,
          syncReviewedAt: now,
          syncReviewedByEmail: currentUser.email,
          updatedAt: now,
        };
        if (mode === 'live') {
          await saveLiveTransaction(updated);
          setLiveTransactions((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
        } else {
          setDemoState((prev) => ({
            ...prev,
            transactions: prev.transactions.map((t) => (t.id === updated.id ? updated : t)),
          }));
        }
        await recordAuditLog({
          action: 'acknowledge_sync_review',
          targetType: 'transaction',
          targetId: updated.id,
          entityId: updated.entityId,
          summary: `Xác nhận đã rà soát thay đổi Google Sheet trên giao dịch ${updated.knaRowId || updated.id}`,
          reason:
            cleanNote && cleanNote.length >= 10
              ? cleanNote
              : `Người dùng ${currentUser.email} xác nhận đã đối chiếu thay đổi từ Google Sheet và giữ nguyên xác nhận Web.`,
          beforeSnapshot: target.syncReviewSummary || 'syncReviewRequired=true',
          afterSnapshot: `syncReviewRequired=false (rà soát bởi ${currentUser.email})`,
        });
        notify('success', `Đã xác nhận rà soát cho giao dịch ${updated.knaRowId || updated.id}.`);
        return;
      }

      const targetInv = investments.find((i) => i.id === input.recordId);
      if (!targetInv) {
        throw new Error('Không tìm thấy vị thế đầu tư cần xác nhận rà soát.');
      }
      const updatedInv: InvestmentRecord = {
        ...targetInv,
        syncReviewRequired: false,
        syncReviewedAt: now,
        syncReviewedByEmail: currentUser.email,
        updatedAt: now,
      };
      if (mode === 'live') {
        await saveLiveInvestment(updatedInv);
        setLiveInvestments((prev) => prev.map((i) => (i.id === updatedInv.id ? updatedInv : i)));
      } else {
        setDemoState((prev) => ({
          ...prev,
          investments: prev.investments.map((i) => (i.id === updatedInv.id ? updatedInv : i)),
        }));
      }
      await recordAuditLog({
        action: 'acknowledge_sync_review',
        targetType: 'investment',
        targetId: updatedInv.id,
        entityId: updatedInv.entityId,
        summary: `Xác nhận đã rà soát thay đổi Google Sheet trên vị thế đầu tư ${updatedInv.code}`,
        reason:
          cleanNote && cleanNote.length >= 10
            ? cleanNote
            : `Người dùng ${currentUser.email} xác nhận đã kiểm tra thay đổi từ Google Sheet và giữ chính sách Web cho ${updatedInv.code}.`,
        beforeSnapshot: targetInv.syncReviewSummary || 'syncReviewRequired=true',
        afterSnapshot: `syncReviewRequired=false (rà soát bởi ${currentUser.email})`,
      });
      notify('success', `Đã xác nhận rà soát cho vị thế đầu tư ${updatedInv.code}.`);
    },
    [currentUser.email, currentUser.uid, investments, mode, notify, recordAuditLog, transactions, workspace],
  );

  const submitFeedback = useCallback(
    async (input: {
      category: FeedbackCategory;
      title: string;
      referenceCode?: string;
      entityId?: string;
      details: string;
    }) => {
      const trimmedTitle = input.title.trim();
      const trimmedDetails = input.details.trim();
      if (!trimmedTitle) throw new Error('Vui lòng nhập tiêu đề phản hồi.');
      if (trimmedTitle.length > 180) throw new Error('Tiêu đề phản hồi tối đa 180 ký tự.');
      if (!trimmedDetails) throw new Error('Vui lòng mô tả nội dung chi tiết.');
      if (trimmedDetails.length > 1200) throw new Error('Nội dung phản hồi tối đa 1.200 ký tự.');
      const now = new Date().toISOString();
      const cleanRef = input.referenceCode?.trim().slice(0, 100);
      const cleanEntity = input.entityId?.trim().slice(0, 64);
      const item: FeedbackItem = {
        id: `fb-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
        category: input.category,
        title: trimmedTitle,
        details: trimmedDetails,
        status: 'open',
        submittedByUid: currentUser.uid,
        submittedByName: currentUser.displayName,
        submittedByEmail: currentUser.email,
        createdAt: now,
        updatedAt: now,
        ...(cleanRef ? { referenceCode: cleanRef } : {}),
        ...(cleanEntity ? { entityId: cleanEntity } : {}),
      };
      if (mode === 'live') {
        await saveLiveFeedback(item);
      } else {
        setDemoState((prev) => ({
          ...prev,
          feedbackItems: [item, ...prev.feedbackItems],
        }));
      }
      notify('success', 'Đã gửi phản hồi thành công tới Admin.');
    },
    [currentUser, mode, notify],
  );

  const updateFeedbackStatus = useCallback(
    async (id: string, status: FeedbackStatus, adminNote?: string) => {
      if (currentUser.role !== 'admin') {
        throw new Error('Chỉ Quản trị viên (Admin) mới được cập nhật trạng thái xử lý phản hồi.');
      }
      const target = feedbackItems.find((f) => f.id === id);
      if (!target) return;
      const nextNote = adminNote !== undefined ? adminNote.trim().slice(0, 600) : target.adminNote;
      const updated: FeedbackItem = {
        ...target,
        status,
        updatedAt: new Date().toISOString(),
        ...(nextNote ? { adminNote: nextNote } : {}),
      };
      if (!nextNote) {
        delete updated.adminNote;
      }
      if (mode === 'live') {
        await saveLiveFeedback(updated);
      } else {
        setDemoState((prev) => ({
          ...prev,
          feedbackItems: prev.feedbackItems.map((f) => (f.id === id ? updated : f)),
        }));
      }
      notify('success', 'Đã cập nhật trạng thái phản hồi.');
    },
    [currentUser.role, feedbackItems, mode, notify],
  );

  const upsertBankStatementCheckpoint = useCallback(
    async (input: {
      accountId: string;
      monthKey: string;
      statementDate: string;
      bankClosingBalance: number;
      sourceLabel: string;
      sourceRef?: string;
    }) => {
      const account = bankAccounts.find((a) => a.id === input.accountId);
      if (!account) {
        throw new Error('Không tìm thấy tài khoản ngân hàng hợp lệ để lưu mốc sao kê.');
      }
      if (!/^\d{4}-\d{2}$/.test(input.monthKey)) {
        throw new Error('Kỳ tháng đối chiếu phải đúng định dạng YYYY-MM.');
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(input.statementDate)) {
        throw new Error('Ngày chốt sao kê phải đúng định dạng YYYY-MM-DD.');
      }
      if (!Number.isFinite(input.bankClosingBalance)) {
        throw new Error('Số dư cuối kỳ từ sao kê ngân hàng không hợp lệ.');
      }
      const cleanLabel = input.sourceLabel.trim().slice(0, 180);
      if (!cleanLabel) {
        throw new Error('Vui lòng nhập tên nguồn sao kê ngân hàng (VD: Sao kê Vietcombank T12/2026).');
      }
      const cleanRef = input.sourceRef?.trim().slice(0, 120);
      const checkpoint: BankStatementCheckpoint = {
        id: buildBankStatementCheckpointId(account.id, input.monthKey),
        accountId: account.id,
        accountCode: account.accountCode,
        entityId: account.entityId,
        monthKey: input.monthKey,
        statementDate: input.statementDate,
        bankClosingBalance: Math.round(input.bankClosingBalance),
        sourceLabel: cleanLabel,
        ...(cleanRef ? { sourceRef: cleanRef } : {}),
        recordedByUid: currentUser.uid,
        recordedByEmail: currentUser.email,
        updatedAt: new Date().toISOString(),
      };
      if (mode === 'live') {
        await saveLiveBankStatementCheckpoint(checkpoint);
      } else {
        setDemoState((prev) => {
          const exists = prev.bankStatementCheckpoints.some((c) => c.id === checkpoint.id);
          return {
            ...prev,
            bankStatementCheckpoints: exists
              ? prev.bankStatementCheckpoints.map((c) => (c.id === checkpoint.id ? checkpoint : c))
              : [checkpoint, ...prev.bankStatementCheckpoints],
          };
        });
      }
      notify(
        'success',
        `Đã lưu số dư sao kê ${account.accountCode} kỳ ${input.monthKey} (${cleanLabel}).`,
      );
    },
    [bankAccounts, currentUser.email, currentUser.uid, mode, notify],
  );

  const removeBankStatementCheckpoint = useCallback(
    async (id: string) => {
      if (currentUser.role !== 'admin') {
        throw new Error('Chỉ Quản trị viên (Admin) mới được phép xóa mốc sao kê ngân hàng.');
      }
      if (mode === 'live') {
        await deleteLiveBankStatementCheckpoint(id);
      } else {
        setDemoState((prev) => ({
          ...prev,
          bankStatementCheckpoints: prev.bankStatementCheckpoints.filter((c) => c.id !== id),
        }));
      }
      notify('info', 'Đã xóa mốc số dư sao kê ngân hàng.');
    },
    [currentUser.role, mode, notify],
  );

  const upsertInvestmentCashflow = useCallback(
    async (input: {
      id?: string;
      investmentId: string;
      eventType: InvestmentCashflowEventType;
      scheduledDate: string;
      grossAmount: number;
      taxAndFeeAmount: number;
      handling: InvestmentCashflowHandling;
      settledTransactionId?: string;
      note?: string;
    }) => {
      const inv = investments.find((i) => i.id === input.investmentId);
      if (!inv) {
        throw new Error('Không tìm thấy khoản đầu tư tương ứng để gắn lịch dòng tiền.');
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(input.scheduledDate)) {
        throw new Error('Ngày dự kiến dòng tiền đầu tư phải đúng định dạng YYYY-MM-DD.');
      }
      const grossAmount = Math.round(Number(input.grossAmount) || 0);
      const taxAndFeeAmount = Math.max(0, Math.round(Number(input.taxAndFeeAmount) || 0));
      if (grossAmount <= 0) {
        throw new Error('Giá trị gốc/cổ tức dự kiến phải lớn hơn 0.');
      }
      const cleanSettled = input.settledTransactionId?.trim().slice(0, 128);
      const cleanNote = input.note?.trim().slice(0, 400);
      const defaultTitle =
        input.eventType === 'dividend_or_interest'
          ? `Cổ tức / Lãi ${inv.code}`
          : input.eventType === 'planned_redemption'
            ? `Rút vốn / Bán CCQ ${inv.code}`
            : input.eventType === 'principal_maturity'
              ? `Đáo hạn gốc ${inv.code}`
              : `Thuế / Phí ${inv.code}`;
      const record: InvestmentCashflowEvent = {
        id:
          input.id ||
          `icf-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        investmentId: inv.id,
        investmentCode: inv.code,
        entityId: inv.entityId,
        eventType: input.eventType,
        title: (cleanNote || defaultTitle).slice(0, 200),
        scheduledDate: input.scheduledDate,
        grossAmount,
        taxAndFeeAmount,
        handling: input.handling,
        status: cleanSettled ? 'settled' : 'planned',
        ...(cleanSettled ? { settledTransactionId: cleanSettled } : {}),
        ...(cleanNote ? { note: cleanNote } : {}),
        createdByUid: currentUser.uid,
        updatedAt: new Date().toISOString(),
      };
      if (mode === 'live') {
        await saveLiveInvestmentCashflow(record);
      } else {
        setDemoState((prev) => {
          const exists = prev.investmentCashflows.some((c) => c.id === record.id);
          return {
            ...prev,
            investmentCashflows: exists
              ? prev.investmentCashflows.map((c) => (c.id === record.id ? record : c))
              : [...prev.investmentCashflows, record].sort((a, b) =>
                  a.scheduledDate.localeCompare(b.scheduledDate),
                ),
          };
        });
      }
      notify('success', `Đã lưu lịch dòng tiền đầu tư cho ${inv.code}.`);
    },
    [currentUser.uid, investments, mode, notify],
  );

  const removeInvestmentCashflow = useCallback(
    async (id: string) => {
      if (mode === 'live') {
        await deleteLiveInvestmentCashflow(id);
      } else {
        setDemoState((prev) => ({
          ...prev,
          investmentCashflows: prev.investmentCashflows.filter((c) => c.id !== id),
        }));
      }
      notify('info', 'Đã xóa sự kiện dòng tiền đầu tư dự kiến.');
    },
    [mode, notify],
  );

  const upsertOverdueAssessment = useCallback(
    async (input: {
      contractId: string;
      contractCode: string;
      installmentCode: string;
      entityId: string;
      outcome: OverdueOutcomeType;
      discountPct?: number;
      expectedDate?: string;
      note?: string;
    }) => {
      const cleanDate = (input.expectedDate || '').trim();
      if (cleanDate && !/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
        throw new Error('Ngày dự kiến thu phải đúng định dạng YYYY-MM-DD hoặc để trống.');
      }
      const rawDiscount = Number(input.discountPct ?? 0);
      const discountPct =
        input.outcome === 'discounted_settlement'
          ? Math.min(100, Math.max(0, Number.isFinite(rawDiscount) ? rawDiscount : 0))
          : input.outcome === 'written_off'
            ? 100
            : 0;
      if (input.outcome === 'discounted_settlement' && (discountPct <= 0 || discountPct >= 100)) {
        throw new Error('Tỷ lệ giảm nợ X% phải nằm trong khoảng từ 1% đến 99%.');
      }
      const id = buildOverdueAssessmentKey(input.contractId, input.installmentCode);
      const cleanNote = input.note?.trim().slice(0, 400);
      const record: OverdueReceivableAssessment = {
        id,
        contractId: input.contractId,
        contractCode: input.contractCode,
        installmentCode: input.installmentCode,
        entityId: input.entityId,
        outcome: input.outcome,
        discountPct,
        expectedDate: input.outcome !== 'written_off' ? cleanDate : '',
        ...(cleanNote ? { note: cleanNote } : {}),
        assessedByUid: currentUser.uid,
        assessedByName: currentUser.displayName,
        assessedByEmail: currentUser.email,
        updatedAt: new Date().toISOString(),
      };
      if (mode === 'live') {
        await saveLiveOverdueAssessment(record);
      } else {
        setDemoState((prev) => {
          const exists = prev.overdueAssessments.some((a) => a.id === record.id);
          return {
            ...prev,
            overdueAssessments: exists
              ? prev.overdueAssessments.map((a) => (a.id === record.id ? record : a))
              : [record, ...prev.overdueAssessments],
          };
        });
      }
      const label =
        input.outcome === 'full_collection'
          ? 'Thu đủ 100%'
          : input.outcome === 'discounted_settlement'
            ? `Giảm nợ ${discountPct}% để thu`
            : 'Mất tiền / Nợ xấu (0%)';
      notify(
        'success',
        `Đã lưu đánh giá khoản quá hạn ${input.contractCode} (${input.installmentCode}): ${label}.`,
      );
    },
    [currentUser.displayName, currentUser.email, currentUser.uid, mode, notify],
  );

  const removeOverdueAssessment = useCallback(
    async (id: string) => {
      if (mode === 'live') {
        await deleteLiveOverdueAssessment(id);
      } else {
        setDemoState((prev) => ({
          ...prev,
          overdueAssessments: prev.overdueAssessments.filter((a) => a.id !== id),
        }));
      }
      notify('info', 'Đã hoàn tác đánh giá khoản quá hạn về giả định kịch bản mặc định.');
    },
    [mode, notify],
  );

  const updateTransactionConfirmation = useCallback(
    async (input: {
      transactionId: string;
      confirmedByAccounting: boolean;
      statementCode?: string;
      reason?: string;
    }) => {
      const target = transactions.find((t) => t.id === input.transactionId);
      if (!target) {
        throw new Error('Không tìm thấy giao dịch cần cập nhật đối chiếu.');
      }
      const isLocked = Boolean(
        workspace.closedThroughDate && target.date <= workspace.closedThroughDate,
      );
      if (isLocked) {
        if (currentUser.role !== 'admin') {
          throw new Error(
            `Giao dịch ngày ${target.date} thuộc kỳ đã khóa sổ (<= ${workspace.closedThroughDate}). Hãy lập Bút toán điều chỉnh ở kỳ mở hoặc nhờ Admin mở khóa tạm thời có lý do.`,
          );
        }
        const canEditInUnlockWindow = isDateWithinActiveUnlockWindow(
          target.date,
          workspace,
          currentUser.uid,
        );
        if (!canEditInUnlockWindow) {
          throw new Error(
            `Kỳ ${target.date} đang khóa sổ (<= ${workspace.closedThroughDate}). Hệ thống chặn sửa âm thầm ngay cả với Admin — hãy lập Bút toán điều chỉnh ở kỳ mở hoặc Mở khóa tạm thời có lý do tại Quản trị.`,
          );
        }
        const cleanReason = (input.reason || '').trim();
        if (cleanReason.length < 10) {
          throw new Error(
            'Khi sửa giao dịch trong cửa sổ mở khóa kỳ đã khóa sổ, bắt buộc nhập lý do rõ ràng (tối thiểu 10 ký tự) để lưu audit log.',
          );
        }
      }

      if (mode === 'live') {
        const updated = await updateLiveTransactionConfirmation({
          transaction: target,
          confirmedByAccounting: input.confirmedByAccounting,
          statementCode: input.statementCode,
          adjustmentReason: isLocked ? input.reason : undefined,
          actorEmail: currentUser.email,
        });
        setLiveTransactions((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
      } else {
        const now = new Date().toISOString();
        const nextStatement =
          input.statementCode !== undefined
            ? input.statementCode.trim().slice(0, 100)
            : target.statementCode;
        const cleanReason = isLocked ? (input.reason || '').trim().slice(0, 400) : target.adjustmentReason;
        const updated: TransactionRecord = {
          ...target,
          confirmedByAccounting: input.confirmedByAccounting,
          appEnrichedAt: now,
          appEnrichedByEmail: currentUser.email,
          updatedAt: now,
          ...(nextStatement ? { statementCode: nextStatement } : {}),
          ...(cleanReason ? { adjustmentReason: cleanReason } : {}),
        };
        if (!nextStatement) {
          delete updated.statementCode;
        }
        setDemoState((prev) => ({
          ...prev,
          transactions: prev.transactions.map((t) => (t.id === updated.id ? updated : t)),
        }));
      }

      if (isLocked) {
        await recordAuditLog({
          action: 'update_locked_transaction',
          targetType: 'transaction',
          targetId: target.id,
          entityId: target.entityId,
          summary: `Cập nhật giao dịch kỳ khóa ${target.id} (ngày ${target.date})`,
          reason: (input.reason || '').trim(),
          beforeSnapshot: `confirmed=${target.confirmedByAccounting}, statement=${target.statementCode || 'N/A'}`,
          afterSnapshot: `confirmed=${input.confirmedByAccounting}, statement=${input.statementCode ?? target.statementCode ?? 'N/A'}`,
        });
      }

      notify(
        'success',
        isLocked
          ? 'Đã cập nhật giao dịch trong cửa sổ mở khóa và ghi nhật ký kiểm toán.'
          : input.confirmedByAccounting
            ? 'Đã xác nhận đối chiếu chứng từ cho giao dịch (tự động bảo toàn khi đồng bộ Sheet).'
            : 'Đã chuyển giao dịch về trạng thái chưa xác nhận đối chiếu.',
      );
    },
    [currentUser.email, currentUser.role, currentUser.uid, mode, notify, recordAuditLog, transactions, workspace],
  );

  const createAdjustmentTransaction = useCallback(
    async (input: {
      originalTransactionId: string;
      date: string;
      direction: CashflowDirection;
      amount: number;
      description: string;
      flowGroup?: CashflowGroup;
      statementCode?: string;
      reason: string;
    }) => {
      const original = transactions.find((t) => t.id === input.originalTransactionId);
      if (!original) {
        throw new Error('Không tìm thấy giao dịch gốc cần lập bút toán điều chỉnh.');
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date)) {
        throw new Error('Ngày ghi nhận bút toán điều chỉnh phải đúng định dạng YYYY-MM-DD.');
      }
      if (workspace.closedThroughDate && input.date <= workspace.closedThroughDate) {
        throw new Error(
          `Bút toán điều chỉnh phải ghi nhận vào kỳ đang mở (sau ngày khóa sổ ${workspace.closedThroughDate}).`,
        );
      }
      const cleanAmount = Math.round(Number(input.amount) || 0);
      if (cleanAmount <= 0) {
        throw new Error('Số tiền bút toán điều chỉnh phải lớn hơn 0.');
      }
      const cleanDesc = input.description.trim().slice(0, 300);
      if (!cleanDesc) {
        throw new Error('Vui lòng nhập diễn giải cho bút toán điều chỉnh.');
      }
      const cleanReason = input.reason.trim().slice(0, 600);
      if (cleanReason.length < 10) {
        throw new Error('Vui lòng nhập lý do điều chỉnh rõ ràng (tối thiểu 10 ký tự) để lưu audit log.');
      }

      const now = new Date().toISOString();
      const adjId = `tx-adj-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
      const cleanStmt = input.statementCode?.trim().slice(0, 100);
      const adjustmentTx: TransactionRecord = {
        id: adjId,
        knaRowId: `ADJ-${Date.now().toString(36).toUpperCase()}`,
        accountId: original.accountId,
        accountCode: original.accountCode,
        entityId: original.entityId,
        date: input.date,
        direction: input.direction,
        amount: cleanAmount,
        description: `[Điều chỉnh cho ${original.statementCode || original.id}] ${cleanDesc}`,
        flowGroup: input.flowGroup ?? original.flowGroup,
        ...(original.contractId ? { contractId: original.contractId } : {}),
        ...(original.installmentCode ? { installmentCode: original.installmentCode } : {}),
        ...(original.expenseId ? { expenseId: original.expenseId } : {}),
        ...(cleanStmt ? { statementCode: cleanStmt } : {}),
        confirmedByAccounting: false,
        adjustmentOfId: original.id,
        adjustmentReason: cleanReason,
        syncStatus: 'active',
        updatedAt: now,
      };

      if (mode === 'live') {
        await saveLiveTransaction(adjustmentTx);
        setLiveTransactions((prev) => [adjustmentTx, ...prev]);
      } else {
        setDemoState((prev) => ({
          ...prev,
          transactions: [adjustmentTx, ...prev.transactions],
        }));
      }

      await recordAuditLog({
        action: 'create_adjustment_transaction',
        targetType: 'transaction',
        targetId: adjId,
        entityId: original.entityId,
        summary: `Tạo bút toán điều chỉnh ${adjId} ở kỳ mở (${input.date}) cho GD gốc ${original.id}`,
        reason: cleanReason,
        beforeSnapshot: `Gốc: ${original.id} (${original.date}, ${original.direction} ${original.amount.toLocaleString('vi-VN')}đ)`,
        afterSnapshot: `Điều chỉnh: ${adjId} (${input.date}, ${input.direction} ${cleanAmount.toLocaleString('vi-VN')}đ)`,
      });

      notify('success', `Đã tạo bút toán điều chỉnh ${adjId} ở kỳ mở và lưu nhật ký kiểm toán.`);
    },
    [mode, notify, recordAuditLog, transactions, workspace.closedThroughDate],
  );

  const updateClosedThroughDateWithAudit = useCallback(
    async (nextClosedThroughDate: string, reason: string) => {
      if (currentUser.role !== 'admin') {
        throw new Error('Chỉ Quản trị viên (Admin) mới được phép thay đổi mốc khóa sổ kỳ.');
      }
      const cleanDate = nextClosedThroughDate.trim();
      if (cleanDate && !/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
        throw new Error('Ngày khóa sổ phải đúng định dạng YYYY-MM-DD hoặc để trống.');
      }
      const cleanReason = reason.trim();
      if (cleanReason.length < 10) {
        throw new Error('Vui lòng nhập lý do khóa/mở mốc khóa sổ tối thiểu 10 ký tự.');
      }
      const prevDate = workspace.closedThroughDate || '';
      if (cleanDate === prevDate) {
        throw new Error('Mốc ngày khóa sổ mới trùng với mốc hiện tại.');
      }
      const action: AuditLogAction =
        !cleanDate || (prevDate && cleanDate < prevDate) ? 'unlock_period' : 'lock_period';

      const updated: WorkspaceConfig = {
        ...workspace,
        closedThroughDate: cleanDate,
        periodUnlockWindow: null,
        updatedAt: new Date().toISOString(),
      };
      if (mode === 'live') {
        await saveLiveWorkspaceConfig(updated);
        setLiveWorkspace(updated);
      } else {
        setDemoState((prev) => ({ ...prev, workspace: updated }));
      }

      await recordAuditLog({
        action,
        targetType: 'workspace',
        targetId: workspace.id,
        summary:
          action === 'lock_period'
            ? `Khóa sổ kỳ kế toán đến ngày ${cleanDate}`
            : `Điều chỉnh mốc khóa sổ về ${cleanDate || 'chưa khóa'}`,
        reason: cleanReason,
        beforeSnapshot: `closedThroughDate = ${prevDate || '(chưa khóa)'}`,
        afterSnapshot: `closedThroughDate = ${cleanDate || '(chưa khóa)'}`,
      });

      notify(
        'success',
        action === 'lock_period'
          ? `Đã khóa sổ đến ngày ${cleanDate} và ghi nhận audit log.`
          : `Đã điều chỉnh mốc khóa sổ về ${cleanDate || 'chưa khóa'} và ghi nhận audit log.`,
      );
    },
    [currentUser.role, mode, notify, recordAuditLog, workspace],
  );

  const openPeriodUnlockWindow = useCallback(
    async (input: {
      fromDate: string;
      throughDate: string;
      durationMinutes: number;
      reason: string;
    }) => {
      if (currentUser.role !== 'admin') {
        throw new Error('Chỉ Quản trị viên (Admin) mới được mở khóa tạm thời kỳ đã khóa sổ.');
      }
      if (!workspace.closedThroughDate) {
        throw new Error('Hiện chưa có kỳ nào bị khóa sổ để mở khóa tạm thời.');
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(input.fromDate) || !/^\d{4}-\d{2}-\d{2}$/.test(input.throughDate)) {
        throw new Error('Khoảng ngày mở khóa phải đúng định dạng YYYY-MM-DD.');
      }
      if (input.fromDate > input.throughDate) {
        throw new Error('Ngày bắt đầu mở khóa không được lớn hơn ngày kết thúc.');
      }
      const cleanReason = input.reason.trim();
      if (cleanReason.length < 10) {
        throw new Error('Bắt buộc nhập lý do mở khóa tạm thời (tối thiểu 10 ký tự).');
      }
      const clampedMinutes = Math.min(120, Math.max(5, Math.round(input.durationMinutes || 30)));
      const nowMs = Date.now();
      const expiresAtMs = nowMs + clampedMinutes * 60_000;
      const unlockWindow = {
        unlockedFromDate: input.fromDate,
        unlockedThroughDate: input.throughDate,
        reason: cleanReason.slice(0, 500),
        unlockedByUid: currentUser.uid,
        unlockedByEmail: currentUser.email,
        unlockedAt: new Date(nowMs).toISOString(),
        expiresAt: new Date(expiresAtMs).toISOString(),
        expiresAtMs,
      };
      const updated: WorkspaceConfig = {
        ...workspace,
        periodUnlockWindow: unlockWindow,
        updatedAt: new Date(nowMs).toISOString(),
      };
      if (mode === 'live') {
        await saveLiveWorkspaceConfig(updated);
        setLiveWorkspace(updated);
      } else {
        setDemoState((prev) => ({ ...prev, workspace: updated }));
      }

      await recordAuditLog({
        action: 'unlock_period',
        targetType: 'workspace',
        targetId: workspace.id,
        summary: `Mở khóa tạm thời ${input.fromDate} → ${input.throughDate} (${clampedMinutes} phút)`,
        reason: cleanReason,
        beforeSnapshot: `closedThroughDate = ${workspace.closedThroughDate} (khóa hoàn toàn)`,
        afterSnapshot: `Mở khóa tạm thời ${input.fromDate} → ${input.throughDate} đến ${unlockWindow.expiresAt}`,
      });

      notify(
        'info',
        `Đã mở khóa tạm thời giai đoạn ${input.fromDate} → ${input.throughDate} trong ${clampedMinutes} phút và ghi audit log.`,
      );
    },
    [
      currentUser.email,
      currentUser.role,
      currentUser.uid,
      mode,
      notify,
      recordAuditLog,
      workspace,
    ],
  );

  const closePeriodUnlockWindow = useCallback(
    async (reason?: string) => {
      if (currentUser.role !== 'admin') {
        throw new Error('Chỉ Quản trị viên (Admin) mới được khóa lại cửa sổ mở khóa.');
      }
      const activeWin = workspace.periodUnlockWindow;
      const updated: WorkspaceConfig = {
        ...workspace,
        periodUnlockWindow: null,
        updatedAt: new Date().toISOString(),
      };
      if (mode === 'live') {
        await saveLiveWorkspaceConfig(updated);
        setLiveWorkspace(updated);
      } else {
        setDemoState((prev) => ({ ...prev, workspace: updated }));
      }

      if (activeWin) {
        await recordAuditLog({
          action: 'relock_period',
          targetType: 'workspace',
          targetId: workspace.id,
          summary: `Đóng cửa sổ mở khóa tạm thời (${activeWin.unlockedFromDate} → ${activeWin.unlockedThroughDate})`,
          reason:
            (reason || '').trim().length >= 10
              ? (reason || '').trim()
              : 'Quản trị viên chủ động đóng cửa sổ mở khóa tạm thời sau khi hoàn tất rà soát.',
          beforeSnapshot: `Đang mở khóa ${activeWin.unlockedFromDate} → ${activeWin.unlockedThroughDate}`,
          afterSnapshot: `Đã khóa lại hoàn toàn đến ${workspace.closedThroughDate}`,
        });
      }

      notify('success', 'Đã đóng cửa sổ mở khóa tạm thời và khóa lại kỳ kế toán.');
    },
    [currentUser.role, mode, notify, recordAuditLog, workspace],
  );

  const pushSavedExpenseToSheet = useCallback(
    async (record: ExpenseRecord): Promise<SheetAppendResult> => {
      const token = mode === 'live' ? getSheetsAccessToken() : null;
      if (mode === 'demo') {
        const fallback = buildExpenseSheetRowForHeaders([], record, workspace.entities);
        return {
          pushed: false,
          status: 'skipped',
          message:
            'Đang ở chế độ Dữ liệu mẫu nên không ghi ra Google Sheets thật. Bạn có thể sao chép dòng TSV hoặc chuyển sang Dữ liệu thực.',
          tabName: workspace.sheetTabNames?.expenses || 'Chi phí',
          mappedColumns: [],
          tsvLine: fallback.tsvLine,
        };
      }
      const res = await appendExpenseRowToGoogleSheet({
        workspace,
        record,
        entities: workspace.entities,
        accessToken: token,
      });
      if (res.pushed) {
        notify('success', res.message);
      } else {
        notify('info', res.message);
      }
      return res;
    },
    [mode, notify, workspace],
  );

  const pushSavedInvestmentToSheet = useCallback(
    async (record: InvestmentRecord): Promise<SheetAppendResult> => {
      const token = mode === 'live' ? getSheetsAccessToken() : null;
      if (mode === 'demo') {
        const fallback = buildInvestmentSheetRowForHeaders([], record, workspace.entities);
        return {
          pushed: false,
          status: 'skipped',
          message:
            'Đang ở chế độ Dữ liệu mẫu nên không ghi ra Google Sheets thật. Bạn có thể sao chép dòng TSV hoặc chuyển sang Dữ liệu thực.',
          tabName: workspace.sheetTabNames?.investments || 'Đầu tư tài chính',
          mappedColumns: [],
          tsvLine: fallback.tsvLine,
        };
      }
      const res = await appendInvestmentRowToGoogleSheet({
        workspace,
        record,
        entities: workspace.entities,
        accessToken: token,
      });
      if (res.pushed) {
        notify('success', res.message);
      } else {
        notify('info', res.message);
      }
      return res;
    },
    [mode, notify, workspace],
  );

  const quickCreateExpense = useCallback(
    async (
      draft: QuickExpenseDraft,
      options: { pushToSheet: boolean },
    ): Promise<QuickEntrySaveResult<ExpenseRecord>> => {
      if (!draft.entityId) {
        throw new Error('Thiếu pháp nhân chịu chi.');
      }
      if (draft.amount === null || !Number.isFinite(draft.amount) || draft.amount <= 0) {
        throw new Error('Số tiền khoản chi phải lớn hơn 0.');
      }
      const cleanVendor = (draft.vendor || draft.description || '').trim().slice(0, 150);
      if (!cleanVendor) {
        throw new Error('Thiếu nhà cung cấp hoặc nội dung khoản chi.');
      }

      const now = new Date().toISOString();
      const incurredDate = draft.incurredDate || referenceDateISO;
      const periodCheck = isDateBlockedByPeriodClose(incurredDate, workspace, currentUser.uid);
      if (periodCheck.blocked) {
        throw new Error(periodCheck.reason || 'Kỳ nhập liệu đã chốt sổ.');
      }
      const dueDate = draft.dueDate || incurredDate;
      const amount = Math.round(draft.amount);
      const knaRowId = generateImmutableKnaRowId('CP');
      const docId = buildDocIdFromKnaRowId('cp-sh', knaRowId);
      const code = sanitizeCodeToken(draft.code, 'CP-TX', incurredDate);

      const record: ExpenseRecord = {
        id: docId,
        knaRowId,
        sourceTabName: workspace.sheetTabNames?.expenses || 'Chi phí',
        syncStatus: 'active',
        code,
        entityId: draft.entityId,
        sourceRole: draft.sourceRole || 'shared_fund',
        department: (draft.department || 'Hành chính - Quỹ chi chung').trim().slice(0, 60),
        vendor: cleanVendor,
        category: (draft.category || 'Chi phí vận hành thường xuyên').trim().slice(0, 96),
        description: (draft.description || cleanVendor).trim().slice(0, 230),
        incurredDate,
        planType: draft.planType || 'planned',
        recurrenceType: draft.recurrenceType || 'recurring',
        recurrenceCycle:
          draft.recurrenceType === 'one_off' ? '' : (draft.recurrenceCycle || 'Hàng tháng').slice(0, 72),
        costBehavior: draft.costBehavior || 'fixed',
        ...(draft.unplannedReason?.trim()
          ? { unplannedReason: draft.unplannedReason.trim().slice(0, 230) }
          : {}),
        dueDate,
        plannedAmount: amount,
        incurredAmount: amount,
        confirmedUnpaid: !draft.paidNow,
        actualPaidAmount: draft.paidNow ? amount : 0,
        ...(draft.paidNow ? { latestPaymentDate: incurredDate } : {}),
        status: draft.paidNow ? 'paid' : 'approved',
        version: 1,
        updatedAt: now,
      };

      if (mode === 'live') {
        await saveLiveExpenseWithBusinessKey(record);
        const nextExpenses = [record, ...liveExpenses];
        setLiveExpenses(nextExpenses);
        const nextAgg = await computeAggregateViaBackendOrFallback({
          workspace: liveWorkspace,
          contracts: liveContracts,
          expenses: nextExpenses,
          bankAccounts: liveBankAccounts,
          transactions: liveTransactions,
          receiptAllocations: liveReceiptAllocations,
          investments: liveInvestments,
          referenceDateISO: liveTodayVN,
          syncVersion: liveWorkspace.sheetSyncVersion ?? 0,
          sourceSpreadsheetTitle: liveReportAggregate?.sourceSpreadsheetTitle,
          tabReports: liveReportAggregate?.tabReports,
          validationIssues: liveReportAggregate?.validationIssues,
          unpublishedSync: liveReportAggregate?.unpublishedSync,
        });
        await saveLiveReportAggregate(nextAgg);
        setLiveReportAggregate(nextAgg);
      } else {
        setDemoState((prev) => ({
          ...prev,
          expenses: [record, ...prev.expenses],
          businessKeys: [
            ...prev.businessKeys,
            {
              id: buildBusinessKeyDocId('expense', record.entityId, record.code),
              ledgerType: 'expense',
              entityId: record.entityId,
              normalizedCode: normalizeCodeValue(record.code),
              recordId: record.id,
              updatedAt: now,
            },
          ],
        }));
      }

      let sheetResult: SheetAppendResult;
      if (options.pushToSheet) {
        sheetResult = await pushSavedExpenseToSheet(record);
      } else {
        const fallback = buildExpenseSheetRowForHeaders([], record, workspace.entities);
        sheetResult = {
          pushed: false,
          status: 'skipped',
          message: 'Đã lưu khoản chi vào hệ thống web. Bạn có thể bấm "Đẩy sang Google Sheets" bất cứ lúc nào.',
          tabName: workspace.sheetTabNames?.expenses || 'Chi phí',
          mappedColumns: [],
          tsvLine: fallback.tsvLine,
        };
      }

      notify(
        'success',
        `Đã lưu khoản chi ${record.code} (${amount.toLocaleString('vi-VN')} đ) vào sổ Chi phí.`,
      );

      return { record, sheetResult };
    },
    [
      currentUser.uid,
      liveBankAccounts,
      liveContracts,
      liveExpenses,
      liveInvestments,
      liveReceiptAllocations,
      liveReportAggregate,
      liveTodayVN,
      liveTransactions,
      liveWorkspace,
      mode,
      notify,
      pushSavedExpenseToSheet,
      referenceDateISO,
      workspace,
    ],
  );

  const quickCreateInvestment = useCallback(
    async (
      draft: QuickInvestmentDraft,
      options: { pushToSheet: boolean },
    ): Promise<QuickEntrySaveResult<InvestmentRecord>> => {
      if (!draft.entityId) {
        throw new Error('Thiếu pháp nhân đầu tư.');
      }
      if (!draft.assetClass) {
        throw new Error('Thiếu loại tài sản đầu tư.');
      }
      if (
        draft.principalAmount === null ||
        !Number.isFinite(draft.principalAmount) ||
        draft.principalAmount <= 0
      ) {
        throw new Error('Số tiền vốn gốc phải lớn hơn 0.');
      }
      const cleanInstitution = draft.institution.trim().slice(0, 150);
      if (!cleanInstitution) {
        throw new Error('Thiếu tên ngân hàng / tổ chức phát hành.');
      }

      const now = new Date().toISOString();
      const startDate = draft.startDate || referenceDateISO;
      const periodCheck = isDateBlockedByPeriodClose(startDate, workspace, currentUser.uid);
      if (periodCheck.blocked) {
        throw new Error(periodCheck.reason || 'Kỳ nhập liệu đã chốt sổ.');
      }
      const principal = Math.round(draft.principalAmount);
      const yieldPct =
        draft.expectedYieldPct !== null && Number.isFinite(draft.expectedYieldPct)
          ? Math.round(draft.expectedYieldPct * 100) / 100
          : 0;
      const knaRowId = generateImmutableKnaRowId('DT');
      const docId = buildDocIdFromKnaRowId('inv-sh', knaRowId);
      const code = sanitizeCodeToken(draft.code, 'DT-NR', startDate);
      const maturityDate = draft.maturityDate || '';
      const resolvedAction: InvestmentMaturityAction = maturityDate
        ? draft.maturityAction === 'none'
          ? 'rollover'
          : draft.maturityAction
        : 'none';

      const record: InvestmentRecord = {
        id: docId,
        knaRowId,
        sourceTabName: workspace.sheetTabNames?.investments || 'Đầu tư tài chính',
        syncStatus: 'active',
        code,
        entityId: draft.entityId,
        assetClass: draft.assetClass,
        name: (draft.name || `${cleanInstitution} · ${code}`).trim().slice(0, 190),
        institution: cleanInstitution,
        principalAmount: principal,
        currentValue: principal,
        expectedYieldPct: yieldPct,
        realizedIncome: 0,
        startDate,
        maturityDate,
        maturityAction: resolvedAction,
        estimatedTaxFeePct: Math.max(0, Math.min(50, Number(draft.estimatedTaxFeePct) || 0)),
        status: 'active',
        ...(draft.note.trim() ? { note: draft.note.trim().slice(0, 380) } : {}),
        appEnrichedAt: now,
        appEnrichedByEmail: currentUser.email,
        appEnrichmentNote: 'Nhập nhanh qua khung chat tiền nhàn rỗi',
        updatedAt: now,
      };

      let createdCashflowEvent: InvestmentCashflowEvent | undefined;
      if (maturityDate && draft.createMaturityCashflow && resolvedAction === 'withdraw') {
        const cfId = `icf-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
        const daysApprox = draft.tenorDays
          ? draft.tenorDays
          : draft.tenorMonths
            ? draft.tenorMonths * 30
            : 90;
        const estInterest = Math.round((principal * (yieldPct / 100) * daysApprox) / 365);
        const grossAmount = principal + Math.max(0, estInterest);
        const taxAndFeeAmount = Math.round((Math.max(0, estInterest) * (record.estimatedTaxFeePct || 0)) / 100);
        createdCashflowEvent = {
          id: cfId,
          investmentId: record.id,
          investmentCode: record.code,
          entityId: record.entityId,
          eventType: 'principal_maturity',
          title: `Đáo hạn rút gốc & lãi · ${record.name}`.slice(0, 190),
          scheduledDate: maturityDate,
          grossAmount,
          taxAndFeeAmount,
          handling: 'withdraw_to_cash',
          status: 'planned',
          note: 'Tạo tự động từ Nhập liệu nhanh Đầu tư tiền nhàn rỗi',
          createdByUid: currentUser.uid,
          updatedAt: now,
        };
      }

      if (mode === 'live') {
        await saveLiveInvestment(record);
        const nextInvestments = [record, ...liveInvestments];
        setLiveInvestments(nextInvestments);
        if (createdCashflowEvent) {
          await saveLiveInvestmentCashflow(createdCashflowEvent);
          setLiveInvestmentCashflows((prev) => [createdCashflowEvent!, ...prev]);
        }
        const nextAgg = await computeAggregateViaBackendOrFallback({
          workspace: liveWorkspace,
          contracts: liveContracts,
          expenses: liveExpenses,
          bankAccounts: liveBankAccounts,
          transactions: liveTransactions,
          receiptAllocations: liveReceiptAllocations,
          investments: nextInvestments,
          referenceDateISO: liveTodayVN,
          syncVersion: liveWorkspace.sheetSyncVersion ?? 0,
          sourceSpreadsheetTitle: liveReportAggregate?.sourceSpreadsheetTitle,
          tabReports: liveReportAggregate?.tabReports,
          validationIssues: liveReportAggregate?.validationIssues,
          unpublishedSync: liveReportAggregate?.unpublishedSync,
        });
        await saveLiveReportAggregate(nextAgg);
        setLiveReportAggregate(nextAgg);
      } else {
        setDemoState((prev) => ({
          ...prev,
          investments: [record, ...prev.investments],
          investmentCashflows: createdCashflowEvent
            ? [createdCashflowEvent, ...prev.investmentCashflows]
            : prev.investmentCashflows,
        }));
      }

      let sheetResult: SheetAppendResult;
      if (options.pushToSheet) {
        sheetResult = await pushSavedInvestmentToSheet(record);
      } else {
        const fallback = buildInvestmentSheetRowForHeaders([], record, workspace.entities);
        sheetResult = {
          pushed: false,
          status: 'skipped',
          message: 'Đã lưu khoản đầu tư vào hệ thống web. Bạn có thể bấm "Đẩy sang Google Sheets" bất cứ lúc nào.',
          tabName: workspace.sheetTabNames?.investments || 'Đầu tư tài chính',
          mappedColumns: [],
          tsvLine: fallback.tsvLine,
        };
      }

      notify(
        'success',
        `Đã lưu khoản đầu tư ${record.code} (${principal.toLocaleString('vi-VN')} đ) vào danh mục K Capital.`,
      );

      return { record, sheetResult, createdCashflowEvent };
    },
    [
      currentUser.email,
      currentUser.uid,
      liveBankAccounts,
      liveContracts,
      liveExpenses,
      liveInvestments,
      liveReceiptAllocations,
      liveReportAggregate,
      liveTodayVN,
      liveTransactions,
      liveWorkspace,
      mode,
      notify,
      pushSavedInvestmentToSheet,
      referenceDateISO,
      workspace,
    ],
  );

  const activeEntryMonthKey = useMemo(
    () =>
      activeEntryMonthOverride && /^\d{4}-\d{2}$/.test(activeEntryMonthOverride)
        ? activeEntryMonthOverride
        : getDefaultActiveEntryMonthKey(workspace.closedThroughDate, referenceDateISO),
    [activeEntryMonthOverride, referenceDateISO, workspace.closedThroughDate],
  );

  const setActiveEntryMonthKey = useCallback((monthKey: string) => {
    if (/^\d{4}-\d{2}$/.test(monthKey)) {
      setActiveEntryMonthOverride(monthKey);
    }
  }, []);

  const closeMonthlyEntryPeriod = useCallback(
    async (monthKey: string, reason: string) => {
      const range = getMonthDateRange(monthKey);
      const cleanReason =
        reason.trim() || `Chốt kỳ nhập liệu ${range.label} và chuyển sang kỳ mới`;
      await updateClosedThroughDateWithAudit(range.endDate, cleanReason);
      const nextMonth = shiftMonthKey(range.monthKey, 1);
      setActiveEntryMonthOverride(nextMonth);
      notify(
        'success',
        `Đã chốt kỳ ${range.label} (khóa đến ${range.endDate}) và mở kỳ nhập ${getMonthDateRange(nextMonth).label}.`,
      );
    },
    [notify, updateClosedThroughDateWithAudit],
  );

  // ============================================================================
  // KNA FINANCE HUB V2.2 — DERIVED STATE, EFFECTIVE PERMISSIONS & ACTIONS
  // ============================================================================

  const v22Members = useMemo<WorkspaceMemberRecord[]>(() => {
    if (mode === 'live') return liveV22Members;
    return demoState.v22Members && demoState.v22Members.length > 0
      ? demoState.v22Members
      : buildDemoV22Members();
  }, [mode, liveV22Members, demoState.v22Members]);

  const v22Invitations = useMemo<MemberInvitationRecord[]>(() => {
    if (mode === 'live') return liveV22Invitations;
    return demoState.v22Invitations ?? [];
  }, [mode, liveV22Invitations, demoState.v22Invitations]);

  const v22AccessRequests = useMemo<AccessRequestRecord[]>(() => {
    if (mode === 'live') return liveV22AccessRequests;
    return demoState.v22AccessRequests ?? buildDemoV22AccessRequests();
  }, [mode, liveV22AccessRequests, demoState.v22AccessRequests]);

  const v22ApprovalRequests = useMemo<ApprovalRequestRecord[]>(() => {
    if (mode === 'live') return liveV22ApprovalRequests;
    return demoState.v22ApprovalRequests ?? buildDemoV22ApprovalRequests();
  }, [mode, liveV22ApprovalRequests, demoState.v22ApprovalRequests]);

  const v22ApprovalPolicies = useMemo<ApprovalPolicyRecord[]>(() => {
    if (mode === 'live') {
      return liveV22ApprovalPolicies.length > 0
        ? liveV22ApprovalPolicies
        : buildDefaultKnaApprovalPolicies();
    }
    return demoState.v22ApprovalPolicies && demoState.v22ApprovalPolicies.length > 0
      ? demoState.v22ApprovalPolicies
      : buildDefaultKnaApprovalPolicies();
  }, [mode, liveV22ApprovalPolicies, demoState.v22ApprovalPolicies]);

  const activeV22Member = useMemo<WorkspaceMemberRecord | null>(() => {
    if (mode === 'demo') {
      const found =
        v22Members.find((m) => m.uid === currentUser.uid) ??
        v22Members.find((m) => normalizeEmail(m.email) === normalizeEmail(currentUser.email));
      if (found) return found;
      return v22Members[0] ?? null;
    }
    if (!liveUser || !liveUser.active) return null;
    const found =
      liveV22Members.find((m) => m.uid === liveUser.uid) ??
      liveV22Members.find((m) => normalizeEmail(m.email) === normalizeEmail(liveUser.email));
    if (found) return found;
    // Fallback an toàn cho người dùng Live đã được phép trong allowed_emails nhưng chưa có doc workspace_members
    const now = new Date().toISOString();
    const isRoot = isDesignatedRootAdminEmail(liveUser.email);
    const derivedRoles: IamRoleId[] = isRoot
      ? ['ROOT_ADMIN']
      : liveUser.role === 'admin'
        ? ['ADMINISTRATOR']
        : liveUser.role === 'accounting'
          ? ['ACCOUNTANT']
          : liveUser.role === 'finance'
            ? ['FINANCE_MANAGER']
            : liveUser.role === 'shared_fund'
              ? ['FUND_MANAGER']
              : ['VIEWER'];
    return {
      uid: liveUser.uid,
      workspaceId: 'kna-main',
      email: normalizeEmail(liveUser.email),
      displayName: liveUser.displayName,
      department: isRoot ? 'Ban Quản trị Hệ thống KNA' : 'KNA Group',
      title: isRoot ? 'Root Admin · KNA Finance Hub' : 'Thành viên KNA',
      status: 'ACTIVE',
      roles: derivedRoles,
      entityScopes: liveUser.entityScopes ?? [],
      allEntitiesAllowed: isRoot || !liveUser.entityScopes || liveUser.entityScopes.length === 0,
      departmentScopes: liveUser.departmentScopes ?? [],
      explicitAllows: [],
      explicitDenies: [],
      canExportData: isRoot || Boolean(liveUser.canExportMaster),
      approvalLimitVnd: null,
      joinedAt: now,
      lastLoginAt: now,
      accessExpiresAt: null,
      updatedAt: now,
    };
  }, [mode, v22Members, currentUser.uid, currentUser.email, liveUser, liveV22Members]);

  const effectivePermissions = useMemo<EffectiveMemberPermissions>(
    () => evaluateEffectivePermissions(activeV22Member),
    [activeV22Member],
  );

  // Bảo đảm bộ lọc pháp nhân tự động nằm trong phạm vi pháp nhân được cấp của thành viên
  useEffect(() => {
    if (!activeV22Member || effectivePermissions.allEntitiesAllowed) return;
    const allowed = effectivePermissions.allowedEntityIds;
    if (allowed.length > 0 && (entityFilter === 'ALL' || !allowed.includes(entityFilter))) {
      setEntityFilter(allowed[0]);
    }
  }, [activeV22Member, effectivePermissions.allEntitiesAllowed, effectivePermissions.allowedEntityIds, entityFilter]);

  const v22Notifications = useMemo<IamNotificationRecord[]>(() => {
    const uid = activeV22Member?.uid || currentUser.uid;
    const raw =
      mode === 'live'
        ? liveV22Notifications
        : demoState.v22Notifications ?? buildDemoV22Notifications();
    // Luôn cô lập thông báo theo đúng recipientUid
    return raw.filter((n) => n.recipientUid === uid);
  }, [mode, liveV22Notifications, demoState.v22Notifications, activeV22Member?.uid, currentUser.uid]);

  const unreadNotificationsCount = useMemo(
    () => v22Notifications.filter((n) => !n.read).length,
    [v22Notifications],
  );

  const v22AuditLogs = useMemo<IamAuditLogRecord[]>(() => {
    if (mode === 'live') return liveV22AuditLogs;
    return demoState.v22AuditLogs ?? buildDemoV22AuditLogs();
  }, [mode, liveV22AuditLogs, demoState.v22AuditLogs]);

  const canPerformModuleAction = useCallback(
    (moduleId: IamModuleId, action: IamActionId, entityId?: string): boolean => {
      if (!activeV22Member) return false;
      return hasModuleActionPermission(effectivePermissions, moduleId, action, entityId);
    },
    [activeV22Member, effectivePermissions],
  );

  const recordIamAudit = useCallback(
    async (params: {
      action: IamAuditActionType;
      targetType: IamAuditLogRecord['targetType'];
      targetId: string;
      entityId?: string;
      reason?: string;
      before?: Record<string, unknown>;
      after?: Record<string, unknown>;
      outcome?: IamAuditLogRecord['outcome'];
    }) => {
      const now = new Date().toISOString();
      const entry: IamAuditLogRecord = {
        eventId: `iam-aud-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
        serverTime: now,
        actorUid: activeV22Member?.uid || liveAuthIdentity?.uid || currentUser.uid || 'system',
        actorEmail: activeV22Member?.email || liveAuthIdentity?.email || currentUser.email || 'system',
        actorName:
          activeV22Member?.displayName ||
          liveAuthIdentity?.displayName ||
          currentUser.displayName ||
          'System',
        action: params.action,
        targetType: params.targetType,
        targetId: params.targetId,
        workspaceId: 'kna-main',
        entityId: params.entityId || 'ALL',
        beforeSanitized: params.before ? sanitizeAuditPayload(params.before) : null,
        afterSanitized: params.after ? sanitizeAuditPayload(params.after) : null,
        reason: params.reason ? params.reason.slice(0, 380) : undefined,
        outcome: params.outcome ?? 'success',
      };
      if (mode === 'live') {
        try {
          await appendLiveIamAuditLog(entry);
        } catch (err) {
          console.warn('Không thể ghi iam_audit_logs live:', err);
        }
      } else {
        setDemoState((prev) => ({
          ...prev,
          v22AuditLogs: [entry, ...(prev.v22AuditLogs ?? buildDemoV22AuditLogs())].slice(0, 400),
        }));
      }
    },
    [activeV22Member, liveAuthIdentity, currentUser.uid, currentUser.email, currentUser.displayName, mode],
  );

  const pushIamNotification = useCallback(
    async (item: Omit<IamNotificationRecord, 'id' | 'workspaceId' | 'read' | 'channel' | 'createdAt'>) => {
      const notif: IamNotificationRecord = {
        ...item,
        id: `notif-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
        workspaceId: 'kna-main',
        read: false,
        channel: 'in_app',
        createdAt: new Date().toISOString(),
      };
      if (mode === 'live') {
        try {
          await saveLiveNotification(notif);
        } catch (err) {
          console.warn('Không thể lưu thông báo live:', err);
        }
      } else {
        setDemoState((prev) => ({
          ...prev,
          v22Notifications: [notif, ...(prev.v22Notifications ?? buildDemoV22Notifications())].slice(
            0,
            200,
          ),
        }));
      }
    },
    [mode],
  );

  const createMemberInvitation = useCallback(
    async (input: {
      email: string;
      fullName: string;
      department?: string;
      title?: string;
      roles: IamRoleId[];
      entityScopes: string[];
      allEntitiesAllowed: boolean;
      allowedModules?: IamModuleId[];
      canExportData: boolean;
      accessExpiresAt?: string | null;
      ttlHours?: number;
      notes?: string;
    }) => {
      if (!activeV22Member) {
        throw new Error('Không xác định được phiên quản trị viên hiện tại.');
      }
      const cleanEmail = normalizeEmail(input.email);
      if (!cleanEmail || !cleanEmail.includes('@')) {
        throw new Error('Vui lòng nhập email Google hợp lệ để tạo lời mời.');
      }
      if (
        isLegacyRemovedAdminEmail(cleanEmail) &&
        (input.roles.includes('ROOT_ADMIN') || input.roles.includes('ADMINISTRATOR'))
      ) {
        throw new Error('Tài khoản cũ không được phép gán vai trò quản trị theo quy định V2.2.');
      }
      const govCheck = validateMemberGovernanceAction({
        actor: activeV22Member,
        target: null,
        action: 'invite',
        nextRoles: input.roles,
        allMembers: v22Members,
      });
      if (!govCheck.ok) {
        throw new Error(govCheck.message);
      }

      const ttlHours = Math.max(1, Math.min(336, Number(input.ttlHours) || 72));
      const now = new Date();
      const baseOrigin =
        typeof window !== 'undefined' && window.location.origin
          ? window.location.origin
          : PRODUCTION_DOMAIN_URL;

      let invitation: MemberInvitationRecord | null = null;
      let inviteLink = '';
      let rawToken: string | undefined;

      try {
        const res = await fetch('/api/iam/invitations/create', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            actor: activeV22Member,
            allMembers: v22Members,
            email: cleanEmail,
            fullName: input.fullName,
            title: input.title,
            department: input.department,
            roles: input.roles,
            entityScopes: input.allEntitiesAllowed ? [] : input.entityScopes,
            allEntitiesAllowed: input.allEntitiesAllowed,
            allowedModules: input.allowedModules ?? [],
            canExportData: input.canExportData,
            accessExpiresAt: input.accessExpiresAt ?? null,
            ttlHours,
            notes: input.notes,
            originUrl: baseOrigin,
          }),
        });
        if (res.ok) {
          const data = (await res.json()) as {
            ok?: boolean;
            invitation?: MemberInvitationRecord;
            inviteLink?: string;
          };
          if (data.ok && data.invitation && data.inviteLink) {
            invitation = data.invitation;
            inviteLink = data.inviteLink;
          }
        }
      } catch {
        // Fallback cục bộ vẫn dùng SHA-256 hash, không lưu raw token vào DB
      }

      if (!invitation) {
        const invitationId = `inv-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
        rawToken = generateOneTimeInviteToken();
        const tokenHash = hashInvitationToken(rawToken);
        const expiresAt = new Date(now.getTime() + ttlHours * 3600 * 1000).toISOString();
        inviteLink = `${baseOrigin}/?invite=${encodeURIComponent(rawToken)}&inviteId=${encodeURIComponent(invitationId)}`;
        invitation = {
          id: invitationId,
          workspaceId: 'kna-main',
          email: cleanEmail,
          fullName: input.fullName.trim() || cleanEmail.split('@')[0],
          department: input.department?.trim() || 'KNA Group',
          title: input.title?.trim() || 'Thành viên KNA',
          roles: input.roles,
          entityScopes: input.allEntitiesAllowed ? [] : input.entityScopes,
          allEntitiesAllowed: input.allEntitiesAllowed,
          allowedModules: input.allowedModules ?? [],
          canExportData: input.canExportData,
          accessExpiresAt: input.accessExpiresAt ?? null,
          notes: input.notes?.trim() || undefined,
          tokenHash,
          ttlHours,
          expiresAt,
          status: 'pending',
          emailDeliveryStatus: 'not_configured_copy_link',
          invitedByUid: activeV22Member.uid,
          invitedByEmail: activeV22Member.email,
          createdAt: now.toISOString(),
          updatedAt: now.toISOString(),
        };
      }

      if (mode === 'live') {
        await saveLiveInvitation(invitation);
        const emailDocId = buildEmailDocId(cleanEmail);
        const legacyRole =
          input.roles.includes('ROOT_ADMIN') || input.roles.includes('ADMINISTRATOR')
            ? 'admin'
            : 'member';
        await saveLiveAllowedEmail({
          id: emailDocId,
          email: cleanEmail,
          displayName: invitation.fullName,
          role: legacyRole,
          active: true,
          addedBy: activeV22Member.email,
          updatedAt: now.toISOString(),
        });
      } else {
        setDemoState((prev) => ({
          ...prev,
          v22Invitations: [invitation!, ...(prev.v22Invitations ?? [])],
        }));
      }

      await recordIamAudit({
        action: 'member_invited',
        targetType: 'invitation',
        targetId: invitation.id,
        reason: `Tạo lời mời ${cleanEmail} (${input.roles.join(', ')}) · Hết hạn ${invitation.expiresAt.slice(0, 16)} · Kênh: copy link nội bộ.`,
        after: {
          email: cleanEmail,
          roles: input.roles,
          allEntitiesAllowed: input.allEntitiesAllowed,
          entityScopes: invitation.entityScopes,
          expiresAt: invitation.expiresAt,
          emailDeliveryStatus: invitation.emailDeliveryStatus,
        },
      });

      notify(
        'success',
        `Đã tạo lời mời cho ${cleanEmail}. Chưa có dịch vụ gửi email tự động — hãy sao chép liên kết lời mời và gửi qua kênh nội bộ KNA.`,
      );
      return { invitation, inviteLink, rawToken };
    },
    [activeV22Member, v22Members, mode, recordIamAudit, notify],
  );

  const revokeMemberInvitation = useCallback(
    async (invitationId: string, reason = '') => {
      const target = v22Invitations.find((inv) => inv.id === invitationId);
      if (!target) return;
      const now = new Date().toISOString();
      const updated: MemberInvitationRecord = {
        ...target,
        status: 'revoked',
        revokedAt: now,
        revokedByUid: activeV22Member?.uid,
        notes: reason.trim() || target.notes,
        updatedAt: now,
      };
      if (mode === 'live') {
        await saveLiveInvitation(updated);
      } else {
        setDemoState((prev) => ({
          ...prev,
          v22Invitations: (prev.v22Invitations ?? []).map((i) =>
            i.id === invitationId ? updated : i,
          ),
        }));
      }
      await recordIamAudit({
        action: 'invitation_revoked',
        targetType: 'invitation',
        targetId: invitationId,
        reason: `Thu hồi lời mời ${target.email}${reason ? ` · Lý do: ${reason}` : ''}`,
      });
      notify('info', `Đã thu hồi lời mời của ${target.email}.`);
    },
    [v22Invitations, activeV22Member?.uid, mode, recordIamAudit, notify],
  );

  const acceptMemberInvitation = useCallback(
    async (input: { invitationId: string; rawToken: string }) => {
      const authUid = mode === 'live' ? liveAuthIdentity?.uid || '' : currentUser.uid;
      const authEmail = mode === 'live' ? liveAuthIdentity?.email || '' : currentUser.email;
      const authVerified = mode === 'live' ? Boolean(liveAuthIdentity?.emailVerified) : true;
      if (!authUid || !authEmail) {
        return { ok: false, message: 'Vui lòng đăng nhập Google trước khi chấp nhận lời mời.' };
      }

      let invitation: MemberInvitationRecord | null =
        v22Invitations.find((i) => i.id === input.invitationId) ?? null;
      if (!invitation && mode === 'live') {
        invitation = await fetchLiveInvitationById(input.invitationId);
      }
      if (!invitation) {
        return { ok: false, message: 'Không tìm thấy lời mời hợp lệ hoặc liên kết đã bị hủy.' };
      }

      const check = validateInvitationAcceptance({
        invitation,
        rawToken: input.rawToken,
        callerUid: authUid,
        callerEmail: authEmail,
        emailVerified: authVerified,
      });
      if (!check.ok) {
        return { ok: false, message: check.message };
      }

      const now = new Date().toISOString();
      const usedInvitation: MemberInvitationRecord = {
        ...invitation,
        status: 'accepted',
        acceptedAt: now,
        acceptedByUid: authUid,
        updatedAt: now,
      };
      const newMember: WorkspaceMemberRecord = {
        uid: authUid,
        workspaceId: 'kna-main',
        email: normalizeEmail(authEmail),
        displayName: invitation.fullName || liveAuthIdentity?.displayName || authEmail.split('@')[0],
        department: invitation.department,
        title: invitation.title,
        status: 'ACTIVE',
        roles: invitation.roles,
        entityScopes: invitation.entityScopes,
        allEntitiesAllowed: invitation.allEntitiesAllowed,
        departmentScopes: [],
        allowedModules: invitation.allowedModules,
        explicitAllows: [],
        explicitDenies: [],
        canExportData: invitation.canExportData,
        approvalLimitVnd: null,
        joinedAt: now,
        lastLoginAt: now,
        accessExpiresAt: invitation.accessExpiresAt ?? null,
        invitedByUid: invitation.invitedByUid,
        invitedByEmail: invitation.invitedByEmail,
        updatedAt: now,
      };

      if (mode === 'live') {
        await saveLiveInvitation(usedInvitation);
        await saveLiveWorkspaceMember(newMember);
      } else {
        setDemoState((prev) => ({
          ...prev,
          v22Invitations: (prev.v22Invitations ?? []).map((i) =>
            i.id === invitation!.id ? usedInvitation : i,
          ),
          v22Members: [
            ...(prev.v22Members ?? buildDemoV22Members()).filter((m) => m.uid !== authUid),
            newMember,
          ],
        }));
      }

      await recordIamAudit({
        action: 'invitation_accepted',
        targetType: 'invitation',
        targetId: invitation.id,
        reason: `${authEmail} đã chấp nhận lời mời và kích hoạt vai trò ${invitation.roles.join(', ')}.`,
      });
      notify('success', `Đã kích hoạt quyền truy cập KNA Finance Hub cho ${authEmail}.`);
      return { ok: true, message: 'Chấp nhận lời mời thành công.' };
    },
    [mode, liveAuthIdentity, currentUser.uid, currentUser.email, v22Invitations, recordIamAudit, notify],
  );

  const updateMemberGovernance = useCallback(
    async (input: {
      targetUid: string;
      status?: MemberStatus;
      roles?: IamRoleId[];
      entityScopes?: string[];
      allEntitiesAllowed?: boolean;
      explicitAllows?: PermissionOverrideEntry[];
      explicitDenies?: PermissionOverrideEntry[];
      canExportData?: boolean;
      approvalLimitVnd?: number | null;
      accessExpiresAt?: string | null;
      department?: string;
      title?: string;
      reason?: string;
    }) => {
      if (!activeV22Member) {
        return { ok: false, message: 'Không xác định được quản trị viên thực hiện thao tác.' };
      }
      const target = v22Members.find((m) => m.uid === input.targetUid);
      if (!target) {
        return { ok: false, message: 'Không tìm thấy hồ sơ thành viên cần cập nhật.' };
      }
      const actionType: 'suspend' | 'revoke' | 'restore' | 'update_roles' | 'update_scope' =
        input.status === 'SUSPENDED'
          ? 'suspend'
          : input.status === 'REVOKED'
            ? 'revoke'
            : input.status === 'ACTIVE' && target.status !== 'ACTIVE'
              ? 'restore'
              : input.roles
                ? 'update_roles'
                : 'update_scope';

      const guard = validateMemberGovernanceAction({
        actor: activeV22Member,
        target,
        action: actionType,
        nextRoles: input.roles,
        allMembers: v22Members,
      });
      if (!guard.ok) {
        notify('error', guard.message);
        return { ok: false, message: guard.message };
      }

      const now = new Date().toISOString();
      const updated: WorkspaceMemberRecord = {
        ...target,
        status: input.status ?? target.status,
        roles: input.roles ?? target.roles,
        entityScopes:
          input.allEntitiesAllowed === true
            ? []
            : input.entityScopes ?? target.entityScopes,
        allEntitiesAllowed: input.allEntitiesAllowed ?? target.allEntitiesAllowed,
        explicitAllows: input.explicitAllows ?? target.explicitAllows,
        explicitDenies: input.explicitDenies ?? target.explicitDenies,
        canExportData: input.canExportData ?? target.canExportData,
        approvalLimitVnd:
          input.approvalLimitVnd !== undefined ? input.approvalLimitVnd : target.approvalLimitVnd,
        accessExpiresAt:
          input.accessExpiresAt !== undefined ? input.accessExpiresAt : target.accessExpiresAt,
        department: input.department ?? target.department,
        title: input.title ?? target.title,
        sessionRevokedAfterMs:
          input.status === 'REVOKED' || input.status === 'SUSPENDED'
            ? Date.now()
            : target.sessionRevokedAfterMs,
        updatedAt: now,
      };

      if (mode === 'live') {
        await saveLiveWorkspaceMember(updated);
        const emailDocId = buildEmailDocId(updated.email);
        const isActive = updated.status === 'ACTIVE';
        const isLegacyAdmin =
          updated.roles.includes('ROOT_ADMIN') || updated.roles.includes('ADMINISTRATOR');
        await saveLiveAllowedEmail({
          id: emailDocId,
          email: updated.email,
          displayName: updated.displayName,
          role: isLegacyAdmin ? 'admin' : 'member',
          active: isActive,
          addedBy: activeV22Member.email,
          updatedAt: now,
        });
      } else {
        setDemoState((prev) => ({
          ...prev,
          v22Members: (prev.v22Members ?? buildDemoV22Members()).map((m) =>
            m.uid === updated.uid ? updated : m,
          ),
        }));
      }

      const auditAction: IamAuditActionType =
        input.status === 'REVOKED'
          ? 'member_revoked'
          : input.status === 'SUSPENDED'
            ? 'member_suspended'
            : input.status === 'ACTIVE' && target.status !== 'ACTIVE'
              ? 'member_restored'
              : input.roles
                ? 'role_changed'
                : 'scope_changed';

      await recordIamAudit({
        action: auditAction,
        targetType: 'member',
        targetId: updated.uid,
        reason: `Cập nhật thành viên ${updated.email}: trạng thái ${updated.status}, vai trò [${updated.roles.join(', ')}]${input.reason ? ` · ${input.reason}` : ''}`,
        before: {
          status: target.status,
          roles: target.roles,
          entityScopes: target.entityScopes,
          canExportData: target.canExportData,
          approvalLimitVnd: target.approvalLimitVnd,
        },
        after: {
          status: updated.status,
          roles: updated.roles,
          entityScopes: updated.entityScopes,
          canExportData: updated.canExportData,
          approvalLimitVnd: updated.approvalLimitVnd,
        },
      });

      await pushIamNotification({
        recipientUid: updated.uid,
        eventType: 'role_changed',
        priority: updated.status === 'REVOKED' || updated.status === 'SUSPENDED' ? 'high' : 'medium',
        title:
          updated.status === 'REVOKED'
            ? 'Quyền truy cập KNA Finance Hub đã bị thu hồi'
            : updated.status === 'SUSPENDED'
              ? 'Tài khoản KNA Finance Hub đang tạm khóa'
              : 'Phân quyền KNA Finance Hub vừa được cập nhật',
        summary: `Vai trò: ${updated.roles.join(', ')} · Trạng thái: ${updated.status}${input.reason ? ` · ${input.reason}` : ''}`,
        targetTab: 'workspace',
      });

      notify('success', `Đã cập nhật thành viên ${updated.displayName} (${updated.status}).`);
      return { ok: true, message: 'Cập nhật thành viên thành công.' };
    },
    [activeV22Member, v22Members, mode, recordIamAudit, pushIamNotification, notify],
  );

  const submitAccessRequest = useCallback(
    async (input: {
      fullName: string;
      department: string;
      title: string;
      requestedRole: IamRoleId;
      requestedEntities: string[];
      reason: string;
      managerNote?: string;
    }) => {
      const requesterUid = mode === 'live' ? liveAuthIdentity?.uid || '' : currentUser.uid;
      const verifiedEmail = mode === 'live' ? liveAuthIdentity?.email || '' : currentUser.email;
      const emailVerified = mode === 'live' ? Boolean(liveAuthIdentity?.emailVerified) : true;
      if (!requesterUid || !verifiedEmail) {
        return { ok: false, message: 'Cần đăng nhập Google trước khi gửi yêu cầu quyền truy cập.' };
      }

      const check = validateAccessRequestSubmission({
        requesterUid,
        verifiedEmail,
        emailVerified,
        fullName: input.fullName,
        department: input.department,
        title: input.title,
        requestedRole: input.requestedRole,
        reason: input.reason,
        existingRequests: v22AccessRequests,
      });
      if (!check.ok) {
        notify('error', check.message);
        return { ok: false, message: check.message };
      }

      const now = new Date().toISOString();
      const year = now.slice(0, 4);
      const nextSeq = String(v22AccessRequests.length + 1).padStart(4, '0');
      const fullReason = input.managerNote?.trim()
        ? `${input.reason.trim()} (Ghi chú quản lý: ${input.managerNote.trim()})`
        : input.reason.trim();
      const requestRecord: AccessRequestRecord = {
        id: `acc-req-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        displayCode: `ACC-${year}-${nextSeq}`,
        workspaceId: 'kna-main',
        requesterUid,
        verifiedEmail: normalizeEmail(verifiedEmail),
        fullName: input.fullName.trim() || liveAuthIdentity?.displayName || verifiedEmail.split('@')[0],
        department: input.department.trim() || 'KNA Group',
        title: input.title.trim() || 'Nhân sự KNA',
        requestedRole: input.requestedRole,
        requestedEntityScopes: input.requestedEntities,
        requestedModules: [],
        reason: fullReason,
        status: 'PENDING',
        submittedAt: now,
        updatedAt: now,
      };

      if (mode === 'live') {
        await saveLiveAccessRequest(requestRecord);
      } else {
        setDemoState((prev) => ({
          ...prev,
          v22AccessRequests: [requestRecord, ...(prev.v22AccessRequests ?? buildDemoV22AccessRequests())],
        }));
      }

      await recordIamAudit({
        action: 'access_request_submitted',
        targetType: 'access_request',
        targetId: requestRecord.id,
        reason: `${requestRecord.verifiedEmail} gửi yêu cầu cấp quyền vai trò ${requestRecord.requestedRole} (${requestRecord.displayCode}).`,
      });

      const admins = v22Members.filter(
        (m) => m.status === 'ACTIVE' && (m.roles.includes('ROOT_ADMIN') || m.roles.includes('ADMINISTRATOR')),
      );
      for (const adm of admins) {
        await pushIamNotification({
          recipientUid: adm.uid,
          eventType: 'member_join_request',
          priority: 'high',
          title: `Yêu cầu truy cập mới ${requestRecord.displayCode}`,
          summary: `${requestRecord.fullName} (${requestRecord.verifiedEmail}) đề xuất vai trò ${requestRecord.requestedRole}.`,
          targetTab: 'admin',
          targetRecordId: requestRecord.id,
          requiredModule: 'user_management',
        });
      }

      notify('success', `Đã gửi yêu cầu truy cập ${requestRecord.displayCode}. Ban quản trị sẽ xem xét.`);
      return { ok: true, message: 'Đã gửi yêu cầu thành công.', request: requestRecord };
    },
    [mode, liveAuthIdentity, currentUser.uid, currentUser.email, v22AccessRequests, v22Members, recordIamAudit, pushIamNotification, notify],
  );

  const reviewAccessRequest = useCallback(
    async (input: {
      requestId: string;
      decision: 'approve' | 'approve_with_changes' | 'reject' | 'request_more_info';
      assignedRoles?: IamRoleId[];
      assignedEntityScopes?: string[];
      allEntitiesAllowed?: boolean;
      canExportData?: boolean;
      approvalLimitVnd?: number | null;
      reason?: string;
    }) => {
      if (!activeV22Member) {
        return { ok: false, message: 'Không xác định được quản trị viên xét duyệt.' };
      }
      const reqItem = v22AccessRequests.find((r) => r.id === input.requestId);
      if (!reqItem) {
        return { ok: false, message: 'Không tìm thấy yêu cầu truy cập.' };
      }
      if (reqItem.requesterUid === activeV22Member.uid) {
        const msg = 'Nguyên tắc tách biệt quyền: không được tự phê duyệt yêu cầu truy cập của chính mình.';
        notify('error', msg);
        return { ok: false, message: msg };
      }
      if (
        (input.decision === 'reject' || input.decision === 'request_more_info') &&
        (!input.reason || input.reason.trim().length < 5)
      ) {
        const msg = 'Bắt buộc nhập lý do rõ ràng (tối thiểu 5 ký tự) khi từ chối hoặc yêu cầu bổ sung.';
        notify('error', msg);
        return { ok: false, message: msg };
      }

      const now = new Date().toISOString();
      const rolesToAssign =
        input.assignedRoles && input.assignedRoles.length > 0
          ? input.assignedRoles
          : [reqItem.requestedRole];

      if (input.decision === 'approve' || input.decision === 'approve_with_changes') {
        const govCheck = validateMemberGovernanceAction({
          actor: activeV22Member,
          target: null,
          action: 'invite',
          nextRoles: rolesToAssign,
          allMembers: v22Members,
        });
        if (!govCheck.ok) {
          notify('error', govCheck.message);
          return { ok: false, message: govCheck.message };
        }
      }

      const nextStatus: AccessRequestRecord['status'] =
        input.decision === 'reject'
          ? 'REJECTED'
          : input.decision === 'request_more_info'
            ? 'NEED_MORE_INFORMATION'
            : 'APPROVED';

      const finalScopes = input.allEntitiesAllowed
        ? []
        : input.assignedEntityScopes ?? reqItem.requestedEntityScopes;

      const updatedReq: AccessRequestRecord = {
        ...reqItem,
        status: nextStatus,
        reviewedByUid: activeV22Member.uid,
        reviewedByEmail: activeV22Member.email,
        reviewedAt: now,
        rejectionReason: nextStatus === 'REJECTED' ? input.reason?.trim() : reqItem.rejectionReason,
        moreInfoNote:
          nextStatus === 'NEED_MORE_INFORMATION' ? input.reason?.trim() : reqItem.moreInfoNote,
        finalGrantedRoles: nextStatus === 'APPROVED' ? rolesToAssign : undefined,
        finalEntityScopes: nextStatus === 'APPROVED' ? finalScopes : undefined,
        updatedAt: now,
      };

      const createdMember: WorkspaceMemberRecord | null =
        nextStatus === 'APPROVED'
          ? {
              uid: reqItem.requesterUid,
              workspaceId: 'kna-main',
              email: normalizeEmail(reqItem.verifiedEmail),
              displayName: reqItem.fullName,
              department: reqItem.department,
              title: reqItem.title,
              status: 'ACTIVE',
              roles: rolesToAssign,
              entityScopes: finalScopes,
              allEntitiesAllowed: Boolean(input.allEntitiesAllowed ?? finalScopes.length === 0),
              departmentScopes: [],
              explicitAllows: [],
              explicitDenies: [],
              canExportData: Boolean(input.canExportData),
              approvalLimitVnd: input.approvalLimitVnd ?? null,
              joinedAt: now,
              accessExpiresAt: null,
              invitedByUid: activeV22Member.uid,
              invitedByEmail: activeV22Member.email,
              updatedAt: now,
            }
          : null;

      if (mode === 'live') {
        await saveLiveAccessRequest(updatedReq);
        if (createdMember) {
          await saveLiveWorkspaceMember(createdMember);
          const emailDocId = buildEmailDocId(createdMember.email);
          const isLegacyAdmin =
            createdMember.roles.includes('ROOT_ADMIN') ||
            createdMember.roles.includes('ADMINISTRATOR');
          await saveLiveAllowedEmail({
            id: emailDocId,
            email: createdMember.email,
            displayName: createdMember.displayName,
            role: isLegacyAdmin ? 'admin' : 'member',
            active: true,
            addedBy: activeV22Member.email,
            updatedAt: now,
          });
        }
      } else {
        setDemoState((prev) => ({
          ...prev,
          v22AccessRequests: (prev.v22AccessRequests ?? buildDemoV22AccessRequests()).map((r) =>
            r.id === updatedReq.id ? updatedReq : r,
          ),
          ...(createdMember
            ? {
                v22Members: [
                  ...(prev.v22Members ?? buildDemoV22Members()).filter(
                    (m) => m.uid !== createdMember.uid,
                  ),
                  createdMember,
                ],
              }
            : {}),
        }));
      }

      await recordIamAudit({
        action: nextStatus === 'APPROVED' ? 'access_request_approved' : 'access_request_rejected',
        targetType: 'access_request',
        targetId: updatedReq.id,
        reason: `Xét duyệt yêu cầu truy cập ${updatedReq.displayCode} (${updatedReq.verifiedEmail}): ${nextStatus}${input.reason ? ` · ${input.reason}` : ''}`,
      });

      await pushIamNotification({
        recipientUid: updatedReq.requesterUid,
        eventType: nextStatus === 'APPROVED' ? 'approval_approved' : nextStatus === 'REJECTED' ? 'approval_rejected' : 'approval_more_info',
        priority: 'high',
        title:
          nextStatus === 'APPROVED'
            ? `Yêu cầu truy cập ${updatedReq.displayCode} đã được duyệt`
            : nextStatus === 'REJECTED'
              ? `Yêu cầu truy cập ${updatedReq.displayCode} bị từ chối`
              : `Yêu cầu truy cập ${updatedReq.displayCode} cần bổ sung thông tin`,
        summary:
          nextStatus === 'APPROVED'
            ? `Vai trò được cấp: ${rolesToAssign.join(', ')}.`
            : input.reason || 'Vui lòng kiểm tra ghi chú từ quản trị viên.',
        targetTab: 'workspace',
        targetRecordId: updatedReq.id,
      });

      notify('success', `Đã xử lý yêu cầu ${updatedReq.displayCode} (${nextStatus}).`);
      return { ok: true, message: 'Xử lý yêu cầu truy cập thành công.' };
    },
    [activeV22Member, v22AccessRequests, v22Members, mode, recordIamAudit, pushIamNotification, notify],
  );

  const createApprovalRequest = useCallback(
    async (input: {
      requestGroup: ApprovalRequestGroup;
      requestType: ApprovalRequestType;
      title: string;
      content: string;
      reason?: string;
      entityId?: string;
      amount?: number | null;
      linkedActionId?: string;
      supportingDataSummary?: string;
      submitImmediately?: boolean;
    }): Promise<ApprovalRequestRecord> => {
      if (!activeV22Member) {
        throw new Error('Không xác định được người tạo đề xuất.');
      }
      const now = new Date().toISOString();
      const entityId = input.entityId || 'ALL';
      const resolved = resolveMatchingApprovalPolicy({
        requestType: input.requestType,
        entityId,
        amount: input.amount ?? null,
        currency: 'VND',
        policies: v22ApprovalPolicies,
        referenceDateISO: now.slice(0, 10),
      });

      const matchedPolicy = resolved.policy;
      const isAwaitingConfig = !matchedPolicy;

      const status: ApprovalRequestRecord['status'] =
        input.submitImmediately === false ? 'DRAFT' : 'PENDING_APPROVAL';

      const displayCode = generateDisplayApprovalCode(input.requestType, v22ApprovalRequests);
      const firstStep = matchedPolicy?.steps[0];
      const assignedApproverRoles: IamRoleId[] = firstStep?.approverRoles ?? (
        input.requestGroup === 'FINANCIAL'
          ? ['FINANCE_MANAGER', 'EXECUTIVE']
          : ['ROOT_ADMIN', 'ADMINISTRATOR']
      );
      const totalStepLevels = matchedPolicy?.steps.length ?? 1;
      const slaHours = matchedPolicy?.slaHours ?? 48;
      const dueAt = new Date(Date.now() + slaHours * 3600 * 1000).toISOString();

      const record: ApprovalRequestRecord = {
        id: `apr-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
        displayCode,
        workspaceId: 'kna-main',
        requestGroup: input.requestGroup,
        requestType: input.requestType,
        title: input.title.trim(),
        requesterUid: activeV22Member.uid,
        requesterEmail: activeV22Member.email,
        requesterName: activeV22Member.displayName,
        requesterRoles: activeV22Member.roles,
        entityId,
        createdAt: now,
        submittedAt: status !== 'DRAFT' ? now : undefined,
        content: input.content.trim(),
        reason: (input.reason || input.content).trim(),
        amount: input.amount ?? null,
        currency: 'VND',
        supportingDataSummary: input.supportingDataSummary?.trim() || undefined,
        policyId: matchedPolicy?.id ?? null,
        routingStatus: isAwaitingConfig ? 'awaiting_policy_config' : 'routed',
        assignedApproverRoles,
        currentStepLevel: 1,
        totalStepLevels,
        dueAt,
        status,
        comments: [],
        decisions: [],
        contentVersion: 1,
        decisionVersion: 1,
        linkedActionId: input.linkedActionId || null,
        executionMode:
          input.requestGroup === 'FINANCIAL'
            ? 'governance_decision_only'
            : 'access_grant_after_approval',
        executesExternalMoneyMovement: false,
        updatedAt: now,
      };

      if (mode === 'live') {
        await saveLiveApprovalRequest(record);
      } else {
        setDemoState((prev) => ({
          ...prev,
          v22ApprovalRequests: [
            record,
            ...(prev.v22ApprovalRequests ?? buildDemoV22ApprovalRequests()),
          ],
        }));
      }

      await recordIamAudit({
        action: 'approval_submitted',
        targetType: 'approval_request',
        targetId: record.id,
        entityId: record.entityId,
        reason: `Tạo đề xuất ${record.displayCode} (${record.title}) · Định tuyến: ${record.routingStatus}`,
      });

      if (isAwaitingConfig) {
        const owners = v22Members.filter(
          (m) => m.status === 'ACTIVE' && m.roles.includes('ROOT_ADMIN'),
        );
        for (const owner of owners) {
          await pushIamNotification({
            recipientUid: owner.uid,
            eventType: 'policy_config_needed',
            priority: 'high',
            title: `Cần cấu hình hạn mức phê duyệt cho ${record.displayCode}`,
            summary: `Đề xuất tài chính "${record.title}" đang chờ Owner thiết lập ngưỡng VND — hệ thống không tự động phê duyệt.`,
            targetTab: 'admin',
            targetRecordId: record.id,
            requiredModule: 'system_settings',
          });
        }
      } else if (status === 'PENDING_APPROVAL') {
        const approvers = v22Members.filter(
          (m) =>
            m.status === 'ACTIVE' &&
            m.uid !== record.requesterUid &&
            m.roles.some((r) => assignedApproverRoles.includes(r)),
        );
        for (const ap of approvers) {
          await pushIamNotification({
            recipientUid: ap.uid,
            eventType: 'approval_pending',
            priority: 'high',
            title: `Chờ bạn phê duyệt: ${record.displayCode}`,
            summary: `${record.requesterName} đã gửi "${record.title}".`,
            targetTab: 'approvals',
            targetRecordId: record.id,
            requiredModule: 'approval_center',
          });
        }
      }

      notify(
        isAwaitingConfig ? 'info' : 'success',
        isAwaitingConfig
          ? `Đã tạo đề xuất ${record.displayCode} (Chờ Owner cấu hình hạn mức phê duyệt — hệ thống không tự động duyệt).`
          : `Đã gửi đề xuất ${record.displayCode} vào Trung tâm Phê duyệt.`,
      );
      return record;
    },
    [activeV22Member, v22ApprovalPolicies, v22ApprovalRequests, v22Members, mode, recordIamAudit, pushIamNotification, notify],
  );

  const decideApprovalRequest = useCallback(
    async (input: {
      requestId: string;
      action: 'APPROVE' | 'REJECT' | 'REQUEST_MORE_INFO' | 'CANCEL';
      reason?: string;
    }) => {
      if (!activeV22Member) {
        return { ok: false, message: 'Không xác định được phiên người phê duyệt.' };
      }
      const target = v22ApprovalRequests.find((r) => r.id === input.requestId);
      if (!target) {
        return { ok: false, message: 'Không tìm thấy đề xuất phê duyệt.' };
      }

      let result: ReturnType<typeof processApprovalDecision>;
      try {
        const res = await fetch('/api/iam/approvals/decide', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            request: target,
            actor: activeV22Member,
            action: input.action,
            reason: input.reason,
            expectedDecisionVersion: target.decisionVersion,
            policies: v22ApprovalPolicies,
          }),
        });
        const data = (await res.json()) as {
          ok?: boolean;
          updatedRequest?: ApprovalRequestRecord;
          shouldCreateLinkedAction?: boolean;
          shouldAlertOwnerForConfig?: boolean;
          error?: string;
          message?: string;
          code?: string;
        };
        if (res.ok && data.ok && data.updatedRequest) {
          result = {
            ok: true,
            updatedRequest: data.updatedRequest,
            shouldCreateLinkedAction: Boolean(data.shouldCreateLinkedAction),
            shouldAlertOwnerForConfig: Boolean(data.shouldAlertOwnerForConfig),
          };
        } else {
          result = {
            ok: false,
            code: (data.code as 'SELF_APPROVAL_FORBIDDEN' | 'CONFLICT_ALREADY_DECIDED') || 'INVALID_STATE',
            message: data.message || data.error || 'Không thể xử lý quyết định phê duyệt trên máy chủ.',
          };
        }
      } catch {
        result = processApprovalDecision({
          request: target,
          actor: activeV22Member,
          action: input.action,
          reason: input.reason,
          expectedDecisionVersion: target.decisionVersion,
          policies: v22ApprovalPolicies,
        });
      }

      if (!result.ok) {
        notify('error', result.message);
        return { ok: false, message: result.message };
      }

      const updated = result.updatedRequest;
      if (mode === 'live') {
        await saveLiveApprovalRequest(updated);
      } else {
        setDemoState((prev) => ({
          ...prev,
          v22ApprovalRequests: (prev.v22ApprovalRequests ?? buildDemoV22ApprovalRequests()).map(
            (r) => (r.id === updated.id ? updated : r),
          ),
        }));
      }

      const auditAction: IamAuditActionType =
        input.action === 'APPROVE'
          ? 'approval_approved'
          : input.action === 'REJECT'
            ? 'approval_rejected'
            : input.action === 'REQUEST_MORE_INFO'
              ? 'approval_more_info'
              : 'approval_rejected';

      await recordIamAudit({
        action: auditAction,
        targetType: 'approval_request',
        targetId: updated.id,
        entityId: updated.entityId,
        reason: `${activeV22Member.email} thực hiện "${input.action}" trên ${updated.displayCode} → ${updated.status}${input.reason ? ` · ${input.reason}` : ''}`,
      });

      await pushIamNotification({
        recipientUid: updated.requesterUid,
        eventType:
          updated.status === 'APPROVED'
            ? 'approval_approved'
            : updated.status === 'REJECTED'
              ? 'approval_rejected'
              : updated.status === 'NEED_MORE_INFORMATION'
                ? 'approval_more_info'
                : 'approval_pending',
        priority: 'high',
        title: `Cập nhật đề xuất ${updated.displayCode}: ${updated.status}`,
        summary: `${activeV22Member.displayName} đã xử lý đề xuất "${updated.title}".${input.reason ? ` Ghi chú: ${input.reason}` : ''}`,
        targetTab: 'approvals',
        targetRecordId: updated.id,
        requiredModule: 'approval_center',
      });

      if (
        updated.status === 'PENDING_APPROVAL' &&
        updated.currentStepLevel > target.currentStepLevel
      ) {
        const nextApprovers = v22Members.filter(
          (m) =>
            m.status === 'ACTIVE' &&
            m.uid !== updated.requesterUid &&
            m.roles.some((r) => updated.assignedApproverRoles.includes(r)),
        );
        for (const ap of nextApprovers) {
          await pushIamNotification({
            recipientUid: ap.uid,
            eventType: 'approval_pending',
            priority: 'high',
            title: `Chuyển cấp ${updated.currentStepLevel}: ${updated.displayCode}`,
            summary: `Đề xuất "${updated.title}" đã qua cấp trước và đang chờ bạn duyệt.`,
            targetTab: 'approvals',
            targetRecordId: updated.id,
            requiredModule: 'approval_center',
          });
        }
      }

      notify(
        'success',
        `Đã cập nhật ${updated.displayCode} → ${updated.status}${updated.executionMode === 'governance_decision_only' && updated.status === 'APPROVED' ? ' (Phê duyệt quản trị nội bộ — không tự động chuyển tiền hay sửa Google Sheets).' : ''}`,
      );
      return { ok: true, message: 'Xử lý phê duyệt thành công.' };
    },
    [activeV22Member, v22ApprovalRequests, v22ApprovalPolicies, v22Members, mode, recordIamAudit, pushIamNotification, notify],
  );

  const reviseApprovalRequest = useCallback(
    async (input: {
      requestId: string;
      nextTitle?: string;
      nextContent?: string;
      nextAmount?: number | null;
      nextReason?: string;
    }) => {
      if (!activeV22Member) {
        return { ok: false, message: 'Không xác định được người chỉnh sửa đề xuất.' };
      }
      const target = v22ApprovalRequests.find((r) => r.id === input.requestId);
      if (!target) {
        return { ok: false, message: 'Không tìm thấy đề xuất cần chỉnh sửa.' };
      }
      const revised = reviseApprovalRequestContent({
        request: target,
        actorUid: activeV22Member.uid,
        nextTitle: input.nextTitle,
        nextContent: input.nextContent,
        nextAmount: input.nextAmount,
        nextReason: input.nextReason,
        policies: v22ApprovalPolicies,
      });
      if (!revised.ok) {
        notify('error', revised.message);
        return { ok: false, message: revised.message };
      }

      if (mode === 'live') {
        await saveLiveApprovalRequest(revised.updatedRequest);
      } else {
        setDemoState((prev) => ({
          ...prev,
          v22ApprovalRequests: (prev.v22ApprovalRequests ?? buildDemoV22ApprovalRequests()).map(
            (r) => (r.id === revised.updatedRequest.id ? revised.updatedRequest : r),
          ),
        }));
      }

      await recordIamAudit({
        action: 'approval_submitted',
        targetType: 'approval_request',
        targetId: revised.updatedRequest.id,
        entityId: revised.updatedRequest.entityId,
        reason: `Cập nhật nội dung ${revised.updatedRequest.displayCode} lên phiên bản v${revised.updatedRequest.contentVersion} — toàn bộ bước phê duyệt được đặt lại để duyệt lại.`,
      });
      notify(
        'info',
        `Đã cập nhật ${revised.updatedRequest.displayCode} (v${revised.updatedRequest.contentVersion}) và khởi động lại quy trình phê duyệt.`,
      );
      return { ok: true, message: 'Đã cập nhật đề xuất và gửi duyệt lại.' };
    },
    [activeV22Member, v22ApprovalRequests, v22ApprovalPolicies, mode, recordIamAudit, notify],
  );

  const saveApprovalPolicy = useCallback(
    async (policy: ApprovalPolicyRecord) => {
      const nextPolicy: ApprovalPolicyRecord = {
        ...policy,
        updatedByEmail: activeV22Member?.email || currentUser.email,
        updatedAt: new Date().toISOString(),
      };
      if (mode === 'live') {
        await saveLiveApprovalPolicy(nextPolicy);
      } else {
        setDemoState((prev) => {
          const list = prev.v22ApprovalPolicies ?? buildDefaultKnaApprovalPolicies();
          const exists = list.some((p) => p.id === nextPolicy.id);
          return {
            ...prev,
            v22ApprovalPolicies: exists
              ? list.map((p) => (p.id === nextPolicy.id ? nextPolicy : p))
              : [nextPolicy, ...list],
          };
        });
      }
      await recordIamAudit({
        action: 'approval_policy_changed',
        targetType: 'approval_policy',
        targetId: nextPolicy.id,
        reason: `Cập nhật chính sách phê duyệt "${nextPolicy.name}" · Trạng thái: ${nextPolicy.status}.`,
        after: {
          status: nextPolicy.status,
          thresholdConfigured: nextPolicy.thresholdConfigured,
          minAmount: nextPolicy.minAmount,
          maxAmount: nextPolicy.maxAmount,
        },
      });
      notify('success', `Đã lưu chính sách phê duyệt "${nextPolicy.name}".`);
    },
    [activeV22Member?.email, currentUser.email, mode, recordIamAudit, notify],
  );

  const markNotificationRead = useCallback(
    async (notificationId: string) => {
      if (mode === 'live') {
        await markLiveNotificationRead(notificationId);
      } else {
        setDemoState((prev) => ({
          ...prev,
          v22Notifications: (prev.v22Notifications ?? buildDemoV22Notifications()).map((n) =>
            n.id === notificationId ? { ...n, read: true } : n,
          ),
        }));
      }
    },
    [mode],
  );

  const markAllNotificationsRead = useCallback(async () => {
    const unread = v22Notifications.filter((n) => !n.read);
    if (unread.length === 0) return;
    if (mode === 'live') {
      await Promise.all(unread.map((n) => markLiveNotificationRead(n.id)));
    } else {
      const uid = activeV22Member?.uid || currentUser.uid;
      setDemoState((prev) => ({
        ...prev,
        v22Notifications: (prev.v22Notifications ?? buildDemoV22Notifications()).map((n) =>
          n.recipientUid === uid ? { ...n, read: true } : n,
        ),
      }));
    }
  }, [v22Notifications, mode, activeV22Member?.uid, currentUser.uid]);

  const value: FinanceContextValue = {
    mode,
    setMode,
    pendingDemoSwitchConfirm,
    confirmSwitchToDemo,
    cancelSwitchToDemo,
    activeTab,
    setActiveTab,
    archiveDrilldown,
    openArchiveView,
    clearArchiveDrilldown,
    navigationReturnContext,
    clearNavigationReturnContext,
    returnToPreviousContext,
    pendingOverdueAssessmentKey,
    openForecastOverdueEvaluation,
    clearPendingOverdueAssessmentKey,
    authReady,
    isLiveSignedIn,
    isLiveAuthorized,
    isLiveUnconfigured,
    liveAuthEmail: liveAuthIdentity?.email ?? null,
    liveAuthUid: liveAuthIdentity?.uid ?? null,
    liveAuthDisplayName: liveAuthIdentity?.displayName ?? null,
    accessDeniedReason,
    sheetsTokenAvailable,
    isSyncingSheet,
    lastSyncError,
    lastSyncWarnings,
    referenceDateISO,
    cutoffDateISO,
    isCustomCutoff,
    setCutoffDateISO,
    resetCutoffDate,
    selectedYear,
    setSelectedYear,
    entityFilter,
    setEntityFilter,
    dataFreshness,
    workspace,
    currentUser,
    users,
    allowedEmails,
    contracts,
    expenses,
    bankAccounts,
    bankStatementCheckpoints,
    transactions,
    receiptAllocations,
    allocationAnalysis,
    investments,
    investmentCashflows,
    overdueAssessments,
    auditLogs,
    feedbackItems,
    syncBatches,
    syncState: mode === 'live' ? liveSyncState : null,
    syncIndicators,
    serverSyncCapabilities,
    nextScheduledPollAt,
    suspectedDuplicates,
    reportAggregate,
    collectionCompleteness,
    isLoadingLedgers,
    isDatasetComplete,
    dashboardLayout,
    toasts,
    dismissToast,
    notify,
    switchDemoUser,
    resetDemoData,
    signInGoogle,
    signOutGoogle,
    cfoExtensions,
    cfoAnalytics,
    cfoSafetyBufferAmount,
    setCfoSafetyBufferAmount,
    idleCashPolicy,
    updateIdleCashPolicy,
    isSyncingCfoExtensions,
    syncCfoExtensionsNow,
    nineTabBundle: mode === 'live' ? liveNineTabBundle : null,
    isSyncingNineTab,
    nineTabSyncError: mode === 'live' ? nineTabSyncError : null,
    syncNineTabFinancialOverviewNow,
    reloadFullLiveLedgers,
    refreshServerSyncCapabilities,
    syncLiveGoogleSheetNow,
    saveWorkspaceSettings,
    updateDashboardWidgets,
    applyDashboardPreset,
    resetDashboardLayout,
    upsertAllowedEmail,
    removeAllowedEmail,
    upsertInvestment,
    removeInvestment,
    updateInvestmentAppPolicy,
    retireLegacyManualInvestment,
    acknowledgeSyncReview,
    upsertInvestmentCashflow,
    removeInvestmentCashflow,
    upsertOverdueAssessment,
    removeOverdueAssessment,
    submitFeedback,
    updateFeedbackStatus,
    upsertBankStatementCheckpoint,
    removeBankStatementCheckpoint,
    updateTransactionConfirmation,
    createAdjustmentTransaction,
    updateClosedThroughDateWithAudit,
    openPeriodUnlockWindow,
    closePeriodUnlockWindow,
    quickEntryOpen,
    quickEntryDefaultMode,
    activeEntryMonthKey,
    setActiveEntryMonthKey,
    closeMonthlyEntryPeriod,
    openQuickEntry,
    closeQuickEntry,
    quickCreateExpense,
    quickCreateInvestment,
    pushSavedExpenseToSheet,
    pushSavedInvestmentToSheet,
    v22Members,
    v22Invitations,
    v22AccessRequests,
    v22ApprovalRequests,
    v22ApprovalPolicies,
    v22Notifications,
    v22AuditLogs,
    activeV22Member,
    effectivePermissions,
    unreadNotificationsCount,
    canPerformModuleAction,
    createMemberInvitation,
    revokeMemberInvitation,
    acceptMemberInvitation,
    updateMemberGovernance,
    submitAccessRequest,
    reviewAccessRequest,
    createApprovalRequest,
    decideApprovalRequest,
    reviseApprovalRequest,
    saveApprovalPolicy,
    markNotificationRead,
    markAllNotificationsRead,
  };

  return <FinanceContext.Provider value={value}>{children}</FinanceContext.Provider>;
}

export function useFinance(): FinanceContextValue {
  const ctx = useContext(FinanceContext);
  if (!ctx) throw new Error('useFinance must be used inside FinanceProvider');
  return ctx;
}
