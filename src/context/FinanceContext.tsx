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
import {
  createEmptyNineTabBundle,
  type NineTabReadOnlyBundle,
  type NineTabSourceKey,
} from '../domain/financialOverview.ts';
import {
  buildSourceRegistrySummary,
  createInitialSourceRegistryItem,
  DATA_SOURCE_ORDER,
  normalizeLiveWorkspaceEntities,
  normalizeWorkspaceDriveLinksWithVerifiedDefaults,
  validateGoogleSheetSourceUrl,
  type DataSourceKey,
  type DataSourceRegistryItem,
  type SourceRegistrySummary,
} from '../domain/sourceRegistry.ts';
import {
  apiRequest,
  BACKEND_UNAVAILABLE_MESSAGE_VI,
  type ApiTechnicalDetails,
} from '../lib/apiClient.ts';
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
  ReconciliationAllocationOverride,
  ReconciliationAllocationSplit,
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
  classifyFirebaseGoogleSignInError,
  type GoogleSignInErrorInfo,
} from '../domain/firebaseAuthErrors.ts';
import {
  buildCopiedPermissionsPatch,
  buildPermissionsFromTabMatrix,
  isOnboardingActivationCode,
  isSessionRevokedByTimestamp,
  validatePersonalPassword,
} from '../domain/centralizedAuth.ts';
import {
  changeCurrentEmployeePassword,
  clearSheetsAccessToken,
  FIREBASE_AUTH_RUNTIME_META,
  getCurrentAuthProviderType,
  getCurrentAuthSessionTimeMs,
  getCurrentFirebaseIdToken,
  getSheetsAccessToken,
  provisionEmployeeAuthAccountByAdmin,
  sendEmployeeActivationOrResetEmail,
  signInWithEmailPasswordWorkspace,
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
  subscribeLiveProjectStreams,
  saveLiveProject,
  saveLiveProjectMembership,
  saveLiveProjectMilestone,
  saveLiveProjectTask,
  saveLiveDeadlineChangeRequest,
  saveLiveCollectionSchedule,
  saveLiveCollectionForecastChange,
  appendLiveProjectProgressHistory,
  saveLiveContractTypeOverride,
  saveLiveRetainerPeriodException,
  saveLiveRetainerRenewal,
  saveLiveMemberInviteRequest,
  saveLiveReconciliationOverride,
  subscribeLiveStockPortfolio,
  saveLiveStockTransaction,
  saveLiveStockClosingPrice,
  saveLiveInvestmentAccount,
  upsertLiveSheetSyncLedgerRecord,
  subscribeLiveCommonFundProposals,
  saveLiveCommonFundProposal,
  clearSelfMemberMustChangePassword,
} from '../lib/firestoreStore.ts';
import {
  COMMON_FUND_TX_TYPES,
  COMMON_FUND_EXPENSE_GROUPS,
  COMMON_FUND_BENEFICIARY_UNITS,
  COMMON_FUND_VOUCHER_STATUSES,
  normalizeCommonFundPaymentSource,
  type CommonFundBeneficiaryUnit,
  type CommonFundExpenseGroup,
  type CommonFundOperationKind,
  type CommonFundPaymentSource,
  type CommonFundTxType,
  type CommonFundVoucherStatus,
} from '../domain/commonFundSchema.ts';
import {
  buildDemoCommonFundProposals,
  type BatchReimbursementSelectionItem,
  type CommonFundFundingNotice,
  type CommonFundProposalRecord,
} from '../domain/commonFundChat.ts';
import { INVESTMENT_TAB_DEFAULT_TITLES } from '../domain/investmentSheetsSchema.ts';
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
import {
  DEMO_INVESTMENT_ACCOUNTS,
  DEMO_PORTFOLIO_HISTORY_SNAPSHOTS,
  DEMO_STOCK_CLOSING_PRICES,
  DEMO_STOCK_TRANSACTIONS,
  validateStockTransactionDraft,
  type InvestmentAccountRecord,
  type PortfolioHistorySnapshot,
  type StockClosingPriceRecord,
  type StockTransactionRecord,
} from '../domain/stockPortfolioEngine.ts';
import {
  acceptContractLeadInvitation,
  applyLeadCollectionDateUpdate,
  buildCollectionScheduleId,
  buildLeadAddedAssigneeMemberships,
  canAssignProjectLead,
  canManageProjectTasks,
  classifyContractRecord,
  computeForecastChangeMinBalanceImpact,
  createInternalReceiptReconciliationOverride,
  DEFAULT_COLLECTION_FORECAST_POLICY,
  DEFAULT_PROJECT_REMINDER_SETTINGS,
  generateTaskDisplayCode,
  isP04OnlyMember,
  isSoleSystemAdmin,
  preserveProjectOperationalDataOnSheetSync,
  projectSafeNotificationsForMember,
  reconcileContractsToIntakeProjects,
  reportContractLeadMisassigned,
  TASK_STATUS_META,
  resolveFunctionalPermissions,
  reviewPendingCollectionForecastChange,
  sanitizeTaskBrief,
  shouldNotifyAdminForProjectEvent,
  validateTaskStatusTransition,
  type ClientAcceptanceStatus,
  type CollectionCertaintyLevel,
  type CollectionForecastChange,
  type CollectionForecastPolicy,
  type ContractCollectionSchedule,
  type ContractTypeOverrideRecord,
  type DeadlineChangeRequest,
  type DeadlineExtensionDecision,
  type ForecastChangeMinBalanceImpact,
  type FunctionalPermissionCode,
  type MemberInviteRequestByLead,
  type PaymentEligibilityStatus,
  type ProjectMembership,
  type ProjectMilestone,
  type ProjectProgressHistory,
  type ProjectRecord,
  type ProjectReminderSettings,
  type ProjectStatus,
  type ProjectTask,
  type ProjectTaskStatus,
  type ProjectWorkspaceTabId,
  type RetainerPeriodException,
  type RetainerRenewalRecord,
  type TaskBrief,
  type TaskChecklistItem,
  type TaskPriority,
} from '../domain/projectManagement.ts';
import {
  buildDemoProjectBundle,
  buildDemoProjectV22Members,
  DEMO_PROJECT_USERS,
} from '../domain/projectDemoData.ts';
import type { ProjectForecastScheduleInput } from '../domain/types.ts';
import {
  applyTabCheckboxChange,
  evaluateMemberTabAccess,
  resolveMemberDataIsolation,
  SIDEBAR_TAB_MAP,
  type MemberDataIsolationFlags,
  type SidebarTabId,
  type TabAccessResult,
  type TabGranularActionId,
} from '../domain/tabAccessControl.ts';

export type AppMode = 'demo' | 'live';

export type MainTabId =
  | 'dashboard'
  | 'archive'
  | 'common_fund'
  | 'investments'
  | 'forecast'
  | 'reports'
  | 'approvals'
  | 'my_tasks'
  | 'my_projects'
  | 'project_control'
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
  projects?: ProjectRecord[];
  projectMemberships?: ProjectMembership[];
  projectMilestones?: ProjectMilestone[];
  projectTasks?: ProjectTask[];
  deadlineChangeRequests?: DeadlineChangeRequest[];
  collectionSchedules?: ContractCollectionSchedule[];
  collectionForecastChanges?: CollectionForecastChange[];
  projectProgressHistory?: ProjectProgressHistory[];
  contractTypeOverrides?: ContractTypeOverrideRecord[];
  retainerPeriodExceptions?: RetainerPeriodException[];
  retainerRenewals?: RetainerRenewalRecord[];
  memberInviteRequests?: MemberInviteRequestByLead[];
  projectReminderSettings?: ProjectReminderSettings;
  reconciliationOverrides?: ReconciliationAllocationOverride[];
  stockTransactions?: StockTransactionRecord[];
  stockClosingPrices?: StockClosingPriceRecord[];
  investmentAccounts?: InvestmentAccountRecord[];
  portfolioHistorySnapshots?: PortfolioHistorySnapshot[];
  commonFundProposals?: CommonFundProposalRecord[];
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
  dataSourceMode: 'MULTI_SOURCE',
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
  entities: normalizeLiveWorkspaceEntities([]),
  driveLinks: normalizeWorkspaceDriveLinksWithVerifiedDefaults({
    accounting: { label: 'Kế toán', url: '' },
    department: { label: 'Phòng ban', url: '' },
    finance: { label: 'Tài chính', url: '' },
    shared_fund: { label: 'Quỹ chung', url: '' },
    investment: { label: 'Đầu tư tài chính', url: '' },
  }),
  updatedAt: '',
};

function normalizeWorkspaceSources(
  ws: WorkspaceConfig,
  mode: 'demo' | 'live' = 'live',
): WorkspaceConfig {
  return {
    ...ws,
    dataSourceMode: ws.dataSourceMode ?? 'MULTI_SOURCE',
    entities: mode === 'live' ? normalizeLiveWorkspaceEntities(ws.entities) : ws.entities,
    driveLinks: normalizeWorkspaceDriveLinksWithVerifiedDefaults(ws.driveLinks),
  };
}

function mergeNineTabBundleForSources(
  previous: NineTabReadOnlyBundle | null,
  incoming: NineTabReadOnlyBundle | null,
  syncedKeys: DataSourceKey[],
): NineTabReadOnlyBundle | null {
  if (!incoming) return previous;
  const base = previous ?? createEmptyNineTabBundle();
  const syncedSet = new Set(syncedKeys);

  const sourceKeyMap: Record<NineTabSourceKey, DataSourceKey> = {
    contracts_file: 'department',
    accounting_file: 'accounting',
    shared_fund_file: 'shared_fund',
  };

  const mergedSources = (['contracts_file', 'accounting_file', 'shared_fund_file'] as NineTabSourceKey[])
    .map((nineKey) => {
      const dsKey = sourceKeyMap[nineKey];
      const inc = incoming.sources.find((s) => s.sourceKey === nineKey);
      const prev = base.sources.find((s) => s.sourceKey === nineKey);
      if (syncedSet.has(dsKey) && inc) return inc;
      return prev ?? inc ?? null;
    })
    .filter((item): item is NonNullable<typeof item> => Boolean(item));

  const replacedFileHints: string[] = [];
  if (syncedSet.has('department')) replacedFileHints.push('hợp đồng', 'hop_dong', 'contracts', 'danh mục hợp đồng', 'tiền thực nhận');
  if (syncedSet.has('accounting')) replacedFileHints.push('kế toán', 'ke_toan', 'accounting', 'giao dịch ngân hàng', 'chi phí', 'chi đột xuất', 'số dư', 'bctc');
  if (syncedSet.has('shared_fund')) replacedFileHints.push('quỹ', 'quy_chi', 'shared_fund', 'nhật ký quỹ', 'chốt quỹ');

  const belongsToReplacedSource = (label: string): boolean => {
    const lower = label.toLowerCase();
    return replacedFileHints.some((hint) => lower.includes(hint));
  };

  const mergedDiagnostics = [
    ...base.schemaDiagnostics.filter((d) => !belongsToReplacedSource(d.file)),
    ...incoming.schemaDiagnostics.filter((d) => belongsToReplacedSource(d.file)),
  ];

  const mergedRowIssues = [
    ...base.rowIssues.filter((issue) => !belongsToReplacedSource(issue.source)),
    ...incoming.rowIssues.filter((issue) => belongsToReplacedSource(issue.source)),
  ];

  return {
    fetchedAt: incoming.fetchedAt || base.fetchedAt || new Date().toISOString(),
    sources: mergedSources,
    schemaDiagnostics: mergedDiagnostics,
    contracts: syncedSet.has('department') ? incoming.contracts : base.contracts,
    receipts: syncedSet.has('department') ? incoming.receipts : base.receipts,
    bankTransactions: syncedSet.has('accounting') ? incoming.bankTransactions : base.bankTransactions,
    cashBalances: syncedSet.has('accounting') ? incoming.cashBalances : base.cashBalances,
    fixedExpenses: syncedSet.has('accounting') ? incoming.fixedExpenses : base.fixedExpenses,
    adHocExpenses: syncedSet.has('accounting') ? incoming.adHocExpenses : base.adHocExpenses,
    monthlyBctc: syncedSet.has('accounting') ? incoming.monthlyBctc : base.monthlyBctc,
    fundJournal: syncedSet.has('shared_fund') ? incoming.fundJournal : base.fundJournal,
    fundClosings: syncedSet.has('shared_fund') ? incoming.fundClosings : base.fundClosings,
    rowIssues: mergedRowIssues,
  };
}

function projectNineTabBundleToLiveLedgers(
  bundle: NineTabReadOnlyBundle | null,
  defaultEntityId = 'KNA-LAW',
): {
  contracts: ContractRecord[];
  expenses: ExpenseRecord[];
  bankAccounts: BankAccountRecord[];
  transactions: TransactionRecord[];
  receiptAllocations: ReceiptAllocationRecord[];
} {
  if (!bundle) {
    return { contracts: [], expenses: [], bankAccounts: [], transactions: [], receiptAllocations: [] };
  }
  const updatedAt = bundle.fetchedAt || new Date().toISOString();

  const contracts: ContractRecord[] = bundle.contracts.map((row) => ({
    id: `nt-contract-${row.contractCode || row.rowNumber}`,
    code: row.contractCode || `HD-${row.rowNumber}`,
    entityId: row.entityId || defaultEntityId,
    department: row.department || 'Kinh doanh',
    counterparty: row.customerName || row.customerCode || 'Khách hàng',
    customerCode: row.customerCode || undefined,
    serviceGroup: row.serviceGroup || undefined,
    serviceDetail: row.serviceDetail || undefined,
    renewalStatus: row.renewalStatus || undefined,
    collectionOwner: row.collectionOwner || undefined,
    effectiveDate: row.effectiveDate || undefined,
    endDate: row.endDate || undefined,
    periodicAmount: row.periodicAmount ?? undefined,
    billingCycle: row.billingCycle || undefined,
    commitmentPeriods: row.commitmentPeriods ?? undefined,
    cfoControlStatus: row.cfoControlStatus || undefined,
    contractStatus: row.contractStatus || undefined,
    contractLockKey: row.contractLockKey || undefined,
    title: row.serviceDetail || row.serviceGroup || row.contractCode || `Hợp đồng #${row.rowNumber}`,
    contractType: row.contractType,
    owner: row.owner || undefined,
    totalValue: row.totalValue ?? 0,
    installments:
      (row.confirmedArRemaining ?? 0) > 0 || (row.totalValue ?? 0) > 0
        ? [
            {
              code: 'D01',
              label: 'Đợt thu theo hợp đồng',
              dueDate: row.endDate || row.effectiveDate || '',
              expectedAmount: row.confirmedArRemaining ?? row.totalValue ?? 0,
            },
          ]
        : [],
    version: 1,
    updatedAt,
  }));

  const mapNineTabExpense = (row: NineTabReadOnlyBundle['fixedExpenses'][number], idx: number): ExpenseRecord => {
    const planned = row.plannedAmount ?? row.incurredAmount ?? row.approvedAmount ?? 0;
    const paid = row.actualPaidAmount ?? 0;
    const statusLower = (row.approvalStatus || '').toLowerCase();
    const status: ExpenseRecord['status'] =
      paid > 0 && paid >= planned && planned > 0
        ? 'paid'
        : statusLower.includes('từ chối') || statusLower.includes('tu choi')
          ? 'rejected'
          : statusLower.includes('duyệt') || statusLower.includes('duyet') || statusLower.includes('approved')
            ? 'approved'
            : 'pending';
    return {
      id: `nt-exp-${row.sourceTab}-${row.expenseCode || row.rowNumber}-${idx}`,
      code: row.expenseCode || `CP-${row.rowNumber}`,
      entityId: row.entityId || defaultEntityId,
      sourceRole: 'accounting',
      department: row.requestingDepartment || row.costBearingUnit || 'Kế toán',
      vendor: row.costBearingUnit || row.requestingDepartment || 'Nhà cung cấp',
      category: row.expenseGroup || (row.sourceTab === 'chi_phi_co_dinh' ? 'Chi phí cố định' : 'Chi đột xuất'),
      description: `${row.expenseGroup || 'Chi phí'} (${row.monthKey || row.plannedDate || ''})`.trim(),
      incurredDate: row.plannedDate || undefined,
      planType: row.sourceTab === 'chi_phi_co_dinh' ? 'planned' : 'unplanned',
      recurrenceType: row.sourceTab === 'chi_phi_co_dinh' ? 'recurring' : 'one_off',
      costBehavior:
        row.costNature === 'fixed'
          ? 'fixed'
          : row.costNature === 'variable'
            ? 'variable'
            : undefined,
      dueDate: row.plannedDate || (row.monthKey ? `${row.monthKey}-28` : ''),
      plannedAmount: planned,
      incurredAmount: row.incurredAmount ?? undefined,
      actualPaidAmount: paid,
      status,
      version: 1,
      updatedAt,
    };
  };

  const fundExpenses: ExpenseRecord[] = bundle.fundJournal
    .filter((row) => row.isEligible && (row.amount ?? 0) > 0)
    .map((row, idx) => ({
      id: `nt-fund-${row.fixedId || row.fundTxCode || row.rowNumber}-${idx}`,
      code: row.fundTxCode || row.fixedId || `Q-${row.rowNumber}`,
      entityId: row.entityId || defaultEntityId,
      sourceRole: 'shared_fund',
      department: row.beneficiaryUnit || 'Quỹ chi chung',
      vendor: row.beneficiaryUnit || 'Quỹ chi chung',
      category: row.expenseGroup || row.txType || 'Chi quỹ chung',
      description: `${row.txType || 'Giao dịch quỹ'} · ${row.expenseGroup || ''}`.trim(),
      incurredDate: row.date || undefined,
      dueDate: row.date || '',
      plannedAmount: Math.abs(row.amount ?? 0),
      actualPaidAmount: Math.abs(row.amount ?? 0),
      commonFundTxType: row.txType || undefined,
      commonFundPaymentSource: row.paymentSource || undefined,
      commonFundCounterStatementKey: row.counterStatementKey || undefined,
      commonFundBeneficiaryUnit: row.beneficiaryUnit || undefined,
      commonFundOriginalTxId: row.originalTxId || undefined,
      commonFundVoucherStatus: row.voucherConfirmed ? 'Đã xác nhận' : 'Chờ kiểm tra',
      status: row.voucherConfirmed ? 'paid' : 'approved',
      version: 1,
      updatedAt,
    }));

  const expenses: ExpenseRecord[] = [
    ...bundle.fixedExpenses.map(mapNineTabExpense),
    ...bundle.adHocExpenses.map(mapNineTabExpense),
    ...fundExpenses,
  ];

  const transactions: TransactionRecord[] = bundle.bankTransactions
    .filter((row) => row.isEligible && row.direction !== 'unknown' && (row.amount ?? 0) > 0)
    .map((row, idx) => {
      const entityId = row.entityId || defaultEntityId;
      const accountCode = row.accountCode || 'MAIN';
      return {
        id: `nt-tx-${row.statementKey || row.statementCode || row.rowNumber}-${idx}`,
        statementCode: row.statementCode || row.statementKey || undefined,
        accountId: `acc-${entityId}-${accountCode}`,
        accountCode,
        entityId,
        date: row.date || '',
        direction: row.direction === 'inflow' ? 'inflow' : 'outflow',
        amount: Math.abs(row.amount ?? 0),
        description: `${row.flowGroup || 'Giao dịch ngân hàng'} ${row.statementCode || ''}`.trim(),
        confirmedByAccounting: true,
        updatedAt,
      };
    });

  // Chiếu danh mục tài khoản ngân hàng từ tab Số dư tiền công ty (ưu tiên kỳ sớm nhất cho số dư đầu kỳ)
  // và bổ sung các mã tài khoản xuất hiện trên tab Giao dịch ngân hàng để Cash Bridge & KPI hiển thị đúng.
  const bankAccountMap = new Map<string, BankAccountRecord>();
  const sortedCashBalances = [...bundle.cashBalances].sort((a, b) =>
    a.monthKey.localeCompare(b.monthKey),
  );
  for (const row of sortedCashBalances) {
    const entityId = row.entityId || defaultEntityId;
    const accountCode = row.accountCode || 'MAIN';
    const key = `${entityId}::${accountCode}`;
    if (!bankAccountMap.has(key)) {
      bankAccountMap.set(key, {
        id: `acc-${entityId}-${accountCode}`,
        accountCode,
        entityId,
        bankName: accountCode,
        accountNumber: accountCode,
        openingBalance: row.openingBalance ?? row.closingBalance ?? 0,
        openingBalanceDate: row.monthKey ? `${row.monthKey}-01` : '2026-01-01',
      });
    }
  }
  for (const tx of transactions) {
    const key = `${tx.entityId}::${tx.accountCode}`;
    if (!bankAccountMap.has(key)) {
      bankAccountMap.set(key, {
        id: tx.accountId,
        accountCode: tx.accountCode,
        entityId: tx.entityId,
        bankName: tx.accountCode,
        accountNumber: tx.accountCode,
        openingBalance: 0,
        openingBalanceDate: tx.date || '2026-01-01',
      });
    }
  }
  const bankAccounts = Array.from(bankAccountMap.values());

  const receiptAllocations: ReceiptAllocationRecord[] = bundle.receipts
    .filter((row) => (row.amount ?? 0) > 0 && Boolean(row.contractCode))
    .map((row, idx) => ({
      id: `nt-rcpt-${row.installmentKey || row.statementKey || row.rowNumber}-${idx}`,
      entityId: row.entityId || defaultEntityId,
      statementCode: row.statementCode || row.statementKey || undefined,
      contractCode: row.contractCode,
      installmentCode: row.installmentCode || undefined,
      allocatedAmount: Math.abs(row.amount ?? 0),
      receiptDate: row.receiptDate || undefined,
      updatedAt,
    }));

  return { contracts, expenses, bankAccounts, transactions, receiptAllocations };
}

function mergeCfoBundleForSources(
  previous: CfoSheetExtensionBundle,
  incoming: CfoSheetExtensionBundle | null,
  syncedKeys: DataSourceKey[],
): CfoSheetExtensionBundle {
  if (!incoming) return previous;
  const syncedSet = new Set(syncedKeys);

  const replacedFileKeys = new Set<string>();
  if (syncedSet.has('shared_fund')) replacedFileKeys.add('shared_fund');
  if (syncedSet.has('accounting')) replacedFileKeys.add('accounting');
  if (syncedSet.has('department')) replacedFileKeys.add('contracts');

  const mergedDetectedTabs = [
    ...previous.syncMeta.detectedTabs.filter((t) => !replacedFileKeys.has(t.sourceFile)),
    ...incoming.syncMeta.detectedTabs.filter((t) => replacedFileKeys.has(t.sourceFile)),
  ];
  const mergedSpreadsheetIds = Array.from(
    new Set([
      ...(previous.syncMeta.sourceSpreadsheetIds ?? []),
      ...(incoming.syncMeta.sourceSpreadsheetIds ?? []),
    ]),
  );
  const detectedCount = mergedDetectedTabs.filter((t) => t.detected).length;

  return {
    id: previous.id || incoming.id || 'kna-main',
    fundHandovers: syncedSet.has('shared_fund') ? incoming.fundHandovers : previous.fundHandovers,
    fundPlans: syncedSet.has('shared_fund') ? incoming.fundPlans : previous.fundPlans,
    expenseAllocations: syncedSet.has('accounting')
      ? incoming.expenseAllocations
      : previous.expenseAllocations,
    fundReconciliations: syncedSet.has('accounting')
      ? incoming.fundReconciliations
      : previous.fundReconciliations,
    expenseBudgets: syncedSet.has('accounting')
      ? incoming.expenseBudgets
      : previous.expenseBudgets,
    restrictedCashItems: syncedSet.has('accounting')
      ? incoming.restrictedCashItems
      : previous.restrictedCashItems,
    receiptAdjustments: syncedSet.has('department')
      ? incoming.receiptAdjustments
      : previous.receiptAdjustments,
    handoverReconciliations: syncedSet.has('department')
      ? incoming.handoverReconciliations
      : previous.handoverReconciliations,
    forecastHistory: syncedSet.has('department')
      ? incoming.forecastHistory
      : previous.forecastHistory,
    contractPipelineSupplements: syncedSet.has('department')
      ? incoming.contractPipelineSupplements
      : previous.contractPipelineSupplements,
    syncMeta: {
      mode:
        detectedCount >= 11
          ? 'live_detected'
          : detectedCount > 0
            ? 'live_partial'
            : previous.syncMeta.mode,
      syncedAt: incoming.syncMeta.syncedAt || new Date().toISOString(),
      sourceSpreadsheetIds: mergedSpreadsheetIds,
      detectedTabs: mergedDetectedTabs,
    },
    updatedAt: incoming.updatedAt || new Date().toISOString(),
  };
}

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
  const apiRes = await apiRequest<{ aggregate?: ReportAggregateSnapshot }>(
    '/api/reports/aggregate',
    {
      method: 'POST',
      body: params,
      timeoutMs: 20_000,
    },
  );
  if (apiRes.ok && apiRes.data?.aggregate) {
    return apiRes.data.aggregate;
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
          users: (() => {
            const base =
              Array.isArray(parsed.users) &&
              !parsed.users.some((u) => isLegacyRemovedAdminEmail(u.email)) &&
              parsed.users.length >= 7
                ? parsed.users
                : structuredClone(DEMO_USERS);
            const merged = [...base];
            for (const pu of DEMO_PROJECT_USERS) {
              if (!merged.some((u) => u.uid === pu.uid)) merged.push(structuredClone(pu));
            }
            return merged;
          })(),
          v22Members: (() => {
            const base =
              Array.isArray(parsed.v22Members) && parsed.v22Members.length > 0
                ? parsed.v22Members.filter((m) => !isLegacyRemovedAdminEmail(m.email))
                : buildDemoV22Members();
            const merged = [...base];
            for (const pm of buildDemoProjectV22Members()) {
              if (!merged.some((m) => m.uid === pm.uid)) merged.push(pm);
            }
            return merged;
          })(),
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
          v22Notifications: (() => {
            const base = Array.isArray(parsed.v22Notifications)
              ? parsed.v22Notifications
              : buildDemoV22Notifications();
            const projNotifs = buildDemoProjectBundle().projectDemoNotifications;
            const merged = [...base];
            for (const pn of projNotifs) {
              if (!merged.some((n) => n.id === pn.id)) merged.push(pn);
            }
            return merged;
          })(),
          v22AuditLogs: Array.isArray(parsed.v22AuditLogs)
            ? parsed.v22AuditLogs
            : buildDemoV22AuditLogs(),
          ...(() => {
            const bundle = buildDemoProjectBundle();
            return {
              projects: Array.isArray(parsed.projects) && parsed.projects.length > 0 ? parsed.projects : bundle.projects,
              projectMemberships:
                Array.isArray(parsed.projectMemberships) && parsed.projectMemberships.length > 0
                  ? parsed.projectMemberships
                  : bundle.projectMemberships,
              projectMilestones:
                Array.isArray(parsed.projectMilestones) && parsed.projectMilestones.length > 0
                  ? parsed.projectMilestones
                  : bundle.projectMilestones,
              projectTasks:
                Array.isArray(parsed.projectTasks) && parsed.projectTasks.length > 0
                  ? parsed.projectTasks
                  : bundle.projectTasks,
              deadlineChangeRequests: Array.isArray(parsed.deadlineChangeRequests)
                ? parsed.deadlineChangeRequests
                : bundle.deadlineChangeRequests,
              collectionSchedules:
                Array.isArray(parsed.collectionSchedules) && parsed.collectionSchedules.length > 0
                  ? parsed.collectionSchedules
                  : bundle.collectionSchedules,
              collectionForecastChanges: Array.isArray(parsed.collectionForecastChanges)
                ? parsed.collectionForecastChanges
                : bundle.collectionForecastChanges,
              projectProgressHistory: Array.isArray(parsed.projectProgressHistory)
                ? parsed.projectProgressHistory
                : bundle.projectProgressHistory,
              contractTypeOverrides: Array.isArray(parsed.contractTypeOverrides)
                ? parsed.contractTypeOverrides
                : bundle.contractTypeOverrides,
              retainerPeriodExceptions: Array.isArray(parsed.retainerPeriodExceptions)
                ? parsed.retainerPeriodExceptions
                : bundle.retainerPeriodExceptions,
              retainerRenewals: Array.isArray(parsed.retainerRenewals)
                ? parsed.retainerRenewals
                : bundle.retainerRenewals,
              memberInviteRequests: Array.isArray(parsed.memberInviteRequests)
                ? parsed.memberInviteRequests
                : bundle.memberInviteRequests,
              projectReminderSettings: parsed.projectReminderSettings ?? bundle.projectReminderSettings,
              stockTransactions: Array.isArray(parsed.stockTransactions)
                ? parsed.stockTransactions
                : structuredClone(DEMO_STOCK_TRANSACTIONS),
              stockClosingPrices: Array.isArray(parsed.stockClosingPrices)
                ? parsed.stockClosingPrices
                : structuredClone(DEMO_STOCK_CLOSING_PRICES),
              investmentAccounts: Array.isArray(parsed.investmentAccounts)
                ? parsed.investmentAccounts
                : structuredClone(DEMO_INVESTMENT_ACCOUNTS),
              portfolioHistorySnapshots: Array.isArray(parsed.portfolioHistorySnapshots)
                ? parsed.portfolioHistorySnapshots
                : structuredClone(DEMO_PORTFOLIO_HISTORY_SNAPSHOTS),
              commonFundProposals: Array.isArray(parsed.commonFundProposals)
                ? parsed.commonFundProposals
                : buildDemoCommonFundProposals(DEMO_REFERENCE_DATE),
            };
          })(),
        };
      }
    }
  } catch {
    // Ignore invalid storage
  }
  const demoProjectBundle = buildDemoProjectBundle();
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
    users: [...structuredClone(DEMO_USERS), ...structuredClone(DEMO_PROJECT_USERS)],
    activeDemoUid: DEMO_USERS[0].uid,
    dashboardLayouts: {
      [DEMO_USERS[0].uid]: buildDefaultLayout(DEMO_USERS[0].uid, 'executive'),
    },
    v22Members: [...buildDemoV22Members(), ...buildDemoProjectV22Members()],
    v22Invitations: [],
    v22AccessRequests: buildDemoV22AccessRequests(),
    v22ApprovalRequests: buildDemoV22ApprovalRequests(),
    v22ApprovalPolicies: buildDefaultKnaApprovalPolicies(),
    v22Notifications: [
      ...demoProjectBundle.projectDemoNotifications,
      ...buildDemoV22Notifications(),
    ],
    v22AuditLogs: buildDemoV22AuditLogs(),
    projects: demoProjectBundle.projects,
    projectMemberships: demoProjectBundle.projectMemberships,
    projectMilestones: demoProjectBundle.projectMilestones,
    projectTasks: demoProjectBundle.projectTasks,
    deadlineChangeRequests: demoProjectBundle.deadlineChangeRequests,
    collectionSchedules: demoProjectBundle.collectionSchedules,
    collectionForecastChanges: demoProjectBundle.collectionForecastChanges,
    projectProgressHistory: demoProjectBundle.projectProgressHistory,
    contractTypeOverrides: demoProjectBundle.contractTypeOverrides,
    retainerPeriodExceptions: demoProjectBundle.retainerPeriodExceptions,
    retainerRenewals: demoProjectBundle.retainerRenewals,
    memberInviteRequests: demoProjectBundle.memberInviteRequests,
    projectReminderSettings: demoProjectBundle.projectReminderSettings,
    stockTransactions: structuredClone(DEMO_STOCK_TRANSACTIONS),
    stockClosingPrices: structuredClone(DEMO_STOCK_CLOSING_PRICES),
    investmentAccounts: structuredClone(DEMO_INVESTMENT_ACCOUNTS),
    portfolioHistorySnapshots: structuredClone(DEMO_PORTFOLIO_HISTORY_SNAPSHOTS),
    commonFundProposals: buildDemoCommonFundProposals(DEMO_REFERENCE_DATE),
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
  liveAuthProvider: 'google' | 'password' | null;
  accessDeniedReason: string | null;
  googleSignInError: GoogleSignInErrorInfo | null;
  clearGoogleSignInError: () => void;
  authNotice: { tone: 'success' | 'info' | 'error'; title: string; message: string } | null;
  clearAuthNotice: () => void;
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
  signInWithEmailPassword: (input: {
    email: string;
    password: string;
    rememberMe: boolean;
  }) => Promise<{ ok: boolean; activatedFlow?: boolean; message: string }>;
  requestPasswordResetEmail: (email: string) => Promise<{ ok: boolean; message: string }>;
  changeMyPassword: (input: {
    currentPassword: string;
    newPassword: string;
    confirmPassword: string;
  }) => Promise<{ ok: boolean; message: string }>;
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
  createMemberAccount: (input: {
    displayName: string;
    email: string;
    department: string;
    title?: string;
    roles: IamRoleId[];
    entityScopes: string[];
    allEntitiesAllowed: boolean;
    accessTabs: SidebarTabId[];
    entryTabs: SidebarTabId[];
    canExportData?: boolean;
    mustChangePassword?: boolean;
    accessExpiresAt?: string | null;
    notes?: string;
  }) => Promise<{ ok: boolean; member?: WorkspaceMemberRecord; message: string }>;
  copyMemberPermissionsFromSource: (
    targetUid: string,
    sourceUid: string,
  ) => Promise<{ ok: boolean; message: string }>;
  resendMemberActivationLink: (targetUid: string) => Promise<{ ok: boolean; message: string }>;
  requireMemberPasswordReset: (targetUid: string) => Promise<{ ok: boolean; message: string }>;
  forceLogoutMemberAllDevices: (targetUid: string) => Promise<{ ok: boolean; message: string }>;
  updateMemberGovernance: (input: {
    targetUid: string;
    displayName?: string;
    status?: MemberStatus;
    roles?: IamRoleId[];
    entityScopes?: string[];
    allEntitiesAllowed?: boolean;
    allowedModules?: IamModuleId[];
    allowedTabs?: string[];
    editableTabs?: string[];
    explicitAllows?: PermissionOverrideEntry[];
    explicitDenies?: PermissionOverrideEntry[];
    canExportData?: boolean;
    approvalLimitVnd?: number | null;
    accessExpiresAt?: string | null;
    department?: string;
    title?: string;
    notes?: string;
    mustChangePassword?: boolean;
    forceLogoutAllDevices?: boolean;
    reason?: string;
  }) => Promise<{ ok: boolean; message: string }>;
  submitAccessRequest: (input: {
    fullName: string;
    department: string;
    title: string;
    requestedRole: IamRoleId;
    requestedEntities: string[];
    requestedTabs?: SidebarTabId[];
    requestedActions?: IamActionId[];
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
  // V3.0 Part 1 — Tab-based Access Control, Strict Data Isolation & Dedicated Sheets Writeback
  dataIsolation: MemberDataIsolationFlags;
  evaluateTabAccess: (tabId: SidebarTabId) => TabAccessResult;
  personalWorkspaceInitialSubTab: 'profile' | 'notifications' | 'feedback' | null;
  openPersonalFeedbackTab: () => void;
  clearPersonalWorkspaceInitialSubTab: () => void;
  submitTabAccessRequest: (input: {
    tabId: SidebarTabId;
    requestedActions: TabGranularActionId[];
    requestedEntities: string[];
    reason: string;
  }) => Promise<{ ok: boolean; message: string; request?: AccessRequestRecord }>;
  createCommonFundExpenseWithSheetSync: (input: {
    date: string;
    entityId: string;
    operationKind?: CommonFundOperationKind;
    txType?: CommonFundTxType;
    expenseGroup?: CommonFundExpenseGroup;
    category?: string;
    vendor: string;
    description: string;
    amount: number;
    paymentSource?: CommonFundPaymentSource | 'Tôi ứng trước';
    beneficiaryUnit?: CommonFundBeneficiaryUnit;
    voucherLink?: string;
    counterStatementKey?: string;
    originalTxId?: string;
    voucherStatus?: CommonFundVoucherStatus;
    paymentStatus?: 'paid' | 'pending';
    note?: string;
  }) => Promise<{
    ok: boolean;
    record?: ExpenseRecord;
    sheetFixedRowId?: string;
    status?: ExpenseRecord['sheetWriteStatus'];
    message: string;
  }>;
  retryCommonFundSheetWrite: (expenseId: string) => Promise<{
    ok: boolean;
    sheetFixedRowId?: string;
    status?: ExpenseRecord['sheetWriteStatus'];
    message: string;
  }>;
  canConfirmCommonFundVoucher: boolean;
  updateCommonFundVoucherStatus: (
    expenseId: string,
    nextStatus: CommonFundVoucherStatus,
  ) => Promise<{ ok: boolean; message: string }>;
  commonFundProposals: CommonFundProposalRecord[];
  submitCommonFundProposal: (input: {
    rawChatMessage: string;
    date: string;
    entityId: string;
    description: string;
    amount: number;
    expenseGroup: CommonFundExpenseGroup;
    beneficiaryUnit: CommonFundBeneficiaryUnit;
    vendor?: string;
    note?: string;
    voucherLink?: string;
    hasReceiptAttachment?: boolean;
    receiptFileName?: string;
    alreadyPaidByEmployee: boolean;
    requestedFundingMode?: 'personal_advance' | 'fund_cash';
  }) => Promise<{ ok: boolean; proposal?: CommonFundProposalRecord; message: string }>;
  reviewCommonFundProposal: (input: {
    proposalId: string;
    decision: 'approve_personal_advance' | 'approve_fund_cash' | 'reject';
    reviewNote?: string;
    overrides?: {
      date?: string;
      entityId?: string;
      description?: string;
      amount?: number;
      expenseGroup?: CommonFundExpenseGroup;
      beneficiaryUnit?: CommonFundBeneficiaryUnit;
      vendor?: string;
      voucherLink?: string;
      note?: string;
      voucherStatus?: CommonFundVoucherStatus;
    };
  }) => Promise<{
    ok: boolean;
    proposal?: CommonFundProposalRecord;
    sheetFixedRowId?: string;
    message: string;
  }>;
  reimburseCommonFundAdvances: (
    selections: BatchReimbursementSelectionItem[],
    options?: {
      reimbursementDate?: string;
      note?: string;
    },
  ) => Promise<{
    ok: boolean;
    succeededCount: number;
    failedCount: number;
    results: Array<{
      fixedId: string;
      ok: boolean;
      reimbursementFixedId?: string;
      message: string;
    }>;
    message: string;
  }>;
  createInvestmentWithSheetSync: (input: {
    date: string;
    entityId: string;
    assetClass: InvestmentRecord['assetClass'];
    name: string;
    institution: string;
    principalAmount: number;
    expectedYieldPct: number;
    maturityDate?: string;
    note?: string;
  }) => Promise<{ ok: boolean; record?: InvestmentRecord; message: string }>;
  retryInvestmentSheetWrite: (investmentId: string) => Promise<{ ok: boolean; message: string }>;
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
  // Contract Classification, Retainer & Project Management (P04 + Cash Flow Forecast)
  projects: ProjectRecord[];
  projectMemberships: ProjectMembership[];
  projectMilestones: ProjectMilestone[];
  projectTasks: ProjectTask[];
  deadlineChangeRequests: DeadlineChangeRequest[];
  collectionSchedules: ContractCollectionSchedule[];
  collectionForecastChanges: CollectionForecastChange[];
  projectProgressHistory: ProjectProgressHistory[];
  contractTypeOverrides: ContractTypeOverrideRecord[];
  retainerPeriodExceptions: RetainerPeriodException[];
  retainerRenewals: RetainerRenewalRecord[];
  memberInviteRequests: MemberInviteRequestByLead[];
  projectReminderSettings: ProjectReminderSettings;
  projectForecastInputs: ProjectForecastScheduleInput[];
  activeFunctionalPermissions: FunctionalPermissionCode[];
  isActiveMemberP04Only: boolean;
  activeProjectWorkspace: { projectId: string; initialTab?: ProjectWorkspaceTabId } | null;
  openProjectWorkspace: (projectId: string, initialTab?: ProjectWorkspaceTabId) => void;
  closeProjectWorkspace: () => void;
  classifyContractManually: (input: {
    contractId: string;
    classifiedAs: 'RETAINER' | 'PROJECT';
    reason?: string;
  }) => Promise<{ ok: boolean; message: string }>;
  upsertRetainerPeriodException: (input: {
    contractId: string;
    periodMonthKey: string;
    overrideDueDate?: string;
    overrideAmount?: number;
    status: 'active' | 'paused' | 'waived';
    reason: string;
  }) => Promise<{ ok: boolean; message: string }>;
  confirmRetainerRenewal: (input: {
    contractId: string;
    renewedEndDate: string;
    renewedPeriodicAmount?: number;
    note?: string;
  }) => Promise<{ ok: boolean; message: string }>;
  assignProjectLead: (input: {
    contractId: string;
    leadUid: string;
    memberUids?: string[];
    startDate?: string;
    targetDeadline?: string;
    canViewInstallmentAmounts?: boolean;
    canViewContractTotal?: boolean;
    notes?: string;
  }) => Promise<{ ok: boolean; message: string; project?: ProjectRecord }>;
  revokeProjectMembership: (input: {
    projectId: string;
    targetUid: string;
    reason?: string;
  }) => Promise<{ ok: boolean; message: string }>;
  toggleProjectAdminLock: (projectId: string, locked: boolean, reason?: string) => Promise<void>;
  updateProjectForecastPolicy: (
    projectId: string,
    policy: CollectionForecastPolicy,
  ) => Promise<void>;
  updateProjectReminderSettings: (settings: ProjectReminderSettings) => void;
  updateProjectStatuses: (input: {
    projectId: string;
    status?: ProjectStatus;
    clientAcceptanceStatus?: ClientAcceptanceStatus;
    paymentEligibilityStatus?: PaymentEligibilityStatus;
  }) => Promise<void>;
  requestMemberInviteFromLead: (input: {
    projectId: string;
    requestedEmail: string;
    requestedFullName?: string;
    reason: string;
  }) => Promise<{ ok: boolean; message: string }>;
  reviewMemberInviteRequest: (input: {
    requestId: string;
    decision: 'APPROVED' | 'REJECTED';
    reviewNote?: string;
  }) => Promise<{ ok: boolean; message: string }>;
  acceptContractLeadInvite: (
    projectId: string,
  ) => Promise<{ ok: boolean; message: string; project?: ProjectRecord }>;
  reportMisassignedContractLead: (input: {
    projectId: string;
    reason: string;
  }) => Promise<{ ok: boolean; message: string }>;
  addProjectTeamMembersByLead: (input: {
    projectId: string;
    additions: Array<{ uid: string; workScopeNote?: string }>;
  }) => Promise<{ ok: boolean; message: string; addedCount?: number }>;
  createProjectTasksBatch: (input: {
    projectId: string;
    items: Array<{
      title: string;
      assigneeUid: string;
      deadline: string;
      deliverables?: string;
      installmentCode?: string;
      priority?: TaskPriority;
      weight?: number;
      collaboratorUids?: string[];
    }>;
  }) => Promise<{ ok: boolean; message: string; createdCount?: number }>;
  getForecastChangeMinBalanceImpact: (
    change: CollectionForecastChange,
  ) => ForecastChangeMinBalanceImpact;
  // V3.0 Section 11: KNA_Dau_tu Stock Portfolio & Accounts
  stockTransactions: StockTransactionRecord[];
  stockClosingPrices: StockClosingPriceRecord[];
  investmentAccounts: InvestmentAccountRecord[];
  portfolioHistorySnapshots: PortfolioHistorySnapshot[];
  addStockTransaction: (
    draft: Omit<StockTransactionRecord, 'id' | 'knaRowId' | 'updatedAt'>,
  ) => Promise<{ ok: boolean; message: string }>;
  retryStockTransactionSheetWrite: (txId: string) => Promise<{ ok: boolean; message: string }>;
  upsertStockClosingPrice: (
    price: StockClosingPriceRecord,
  ) => Promise<{ ok: boolean; message: string }>;
  retryClosingPriceSheetWrite: (ticker: string) => Promise<{ ok: boolean; message: string }>;
  addInvestmentAccount: (
    draft: Omit<InvestmentAccountRecord, 'id' | 'updatedAt'>,
  ) => Promise<{ ok: boolean; message: string }>;
  retryInvestmentAccountSheetWrite: (accountId: string) => Promise<{ ok: boolean; message: string }>;
  createProjectTask: (input: {
    projectId: string;
    title: string;
    assigneeUid: string;
    collaboratorUids?: string[];
    priority: TaskPriority;
    startDate: string;
    deadline: string;
    weight?: number;
    milestoneId?: string;
    installmentCode?: string;
    dependencyTaskIds?: string[];
    brief: TaskBrief;
    checklistLabels?: string[];
  }) => Promise<{ ok: boolean; message: string; task?: ProjectTask }>;
  duplicateProjectTask: (taskId: string) => Promise<{ ok: boolean; message: string }>;
  updateProjectTask: (input: {
    taskId: string;
    title?: string;
    assigneeUid?: string;
    priority?: TaskPriority;
    weight?: number;
    brief?: TaskBrief;
    progressPct?: number;
    blockerNote?: string;
    archived?: boolean;
    installmentCode?: string;
    subtasks?: ProjectTask['subtasks'];
  }) => Promise<{ ok: boolean; message: string }>;
  transitionProjectTaskStatus: (input: {
    taskId: string;
    nextStatus: ProjectTaskStatus;
    note?: string;
    progressPct?: number;
  }) => Promise<{ ok: boolean; message: string }>;
  toggleTaskChecklistItem: (taskId: string, itemId: string) => Promise<void>;
  addTaskComment: (input: {
    taskId: string;
    message: string;
    kind?: 'comment' | 'clarification' | 'blocker' | 'review';
  }) => Promise<void>;
  submitTaskDeliverable: (input: {
    taskId: string;
    title: string;
    url?: string;
    summary: string;
  }) => Promise<{ ok: boolean; message: string }>;
  reviewTaskDeliverable: (input: {
    taskId: string;
    deliverableId: string;
    decision: 'approved' | 'revision_required';
    reviewNote: string;
  }) => Promise<{ ok: boolean; message: string }>;
  updateTaskDeadlineByLead: (input: {
    taskId: string;
    newDeadline: string;
    reason: string;
  }) => Promise<{ ok: boolean; message: string }>;
  submitDeadlineExtensionRequest: (input: {
    taskId: string;
    proposedDeadline: string;
    reason: string;
    blockerDetails: string;
    supportNeeded?: string;
  }) => Promise<{ ok: boolean; message: string }>;
  decideDeadlineExtensionRequest: (input: {
    requestId: string;
    decision: Exclude<DeadlineExtensionDecision, 'PENDING'>;
    decidedDeadline?: string;
    decisionNote: string;
  }) => Promise<{ ok: boolean; message: string }>;
  updateProjectCollectionSchedule: (input: {
    projectId: string;
    contractId: string;
    installmentCode: string;
    nextLeadExpectedDate: string;
    nextEstimatedCompletionDate?: string;
    nextEstimatedAcceptanceDate?: string;
    nextCertaintyLevel?: CollectionCertaintyLevel;
    nextImpactNote?: string;
    reason: string;
    linkedTaskIds?: string[];
  }) => Promise<{ ok: boolean; message: string }>;
  reviewCollectionForecastChange: (input: {
    changeId: string;
    decision: 'APPROVED' | 'REJECTED';
    reviewNote: string;
  }) => Promise<{ ok: boolean; message: string }>;
  reconciliationOverrides: ReconciliationAllocationOverride[];
  activeReconciliationTarget: {
    contractId: string;
    sourceKind?: 'receipt_allocation' | 'transaction';
    sourceRecordId?: string;
    statementCode?: string;
  } | null;
  openReconciliationModal: (target: {
    contractId: string;
    sourceKind?: 'receipt_allocation' | 'transaction';
    sourceRecordId?: string;
    statementCode?: string;
  }) => void;
  closeReconciliationModal: () => void;
  reconcileReceiptAllocationInternal: (input: {
    sourceKind: 'receipt_allocation' | 'transaction';
    sourceId: string;
    contractId: string;
    originalInstallmentCode: string;
    targetInstallmentCode: string;
    amount: number;
    allocations?: ReconciliationAllocationSplit[];
    maxAllocatableAmount?: number;
    sourceSyncVersion?: number;
    statementCode?: string;
    reason: string;
  }) => Promise<{ ok: boolean; message: string }>;
  revertReceiptReconciliationInternal: (input: {
    overrideId: string;
    reason: string;
  }) => Promise<{ ok: boolean; message: string }>;

  // V4.2 — Production Backend Health & 4-Source Independent Google Sheets Registry
  backendHealth: {
    checked: boolean;
    available: boolean;
    version?: string;
    environment?: string;
    runtime?: string;
    checkedAt?: string;
    technicalError?: ApiTechnicalDetails | null;
  };
  lastApiTechnicalError: ApiTechnicalDetails | null;
  sourceRegistry: SourceRegistrySummary;
  isInspectingSources: boolean;
  syncingSourceKeys: DataSourceKey[];
  refreshBackendHealth: () => Promise<void>;
  inspectDataSourcesNow: (sourceKeys?: DataSourceKey[], silent?: boolean) => Promise<boolean>;
  syncDataSourceNow: (sourceKey: DataSourceKey, silent?: boolean) => Promise<boolean>;
  syncAllDataSourcesNow: (silent?: boolean) => Promise<boolean>;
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
  const [activeReconciliationTarget, setActiveReconciliationTarget] = useState<{
    contractId: string;
    sourceKind?: 'receipt_allocation' | 'transaction';
    sourceRecordId?: string;
    statementCode?: string;
  } | null>(null);
  const reconcilingSourceLocksRef = useRef<Set<string>>(new Set());

  const openReconciliationModal = useCallback(
    (target: {
      contractId: string;
      sourceKind?: 'receipt_allocation' | 'transaction';
      sourceRecordId?: string;
      statementCode?: string;
    }) => {
      setActiveReconciliationTarget(target);
    },
    [],
  );

  const closeReconciliationModal = useCallback(() => {
    setActiveReconciliationTarget(null);
  }, []);

  const canWriteInvestmentsRef = useRef(false);
  const canWriteCommonFundRef = useRef(false);

  const openQuickEntry = useCallback((defaultMode: QuickEntryMode = 'expense') => {
    const safeMode: QuickEntryMode =
      defaultMode === 'investment' && !canWriteInvestmentsRef.current
        ? 'expense'
        : defaultMode;
    if (defaultMode === 'investment' && !canWriteInvestmentsRef.current && !canWriteCommonFundRef.current) {
      setToasts((prev) => [
        ...prev,
        {
          id: `t-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          tone: 'error',
          message: 'Tài khoản của bạn không có quyền nhập liệu Đầu tư tài chính.',
        },
      ]);
      return;
    }
    setQuickEntryDefaultMode(safeMode);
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
  const [liveAuthProvider, setLiveAuthProvider] = useState<'google' | 'password' | null>(null);
  const [liveSessionAuthTimeMs, setLiveSessionAuthTimeMs] = useState<number | null>(null);
  const [accessDeniedReason, setAccessDeniedReason] = useState<string | null>(null);
  const [googleSignInError, setGoogleSignInError] = useState<GoogleSignInErrorInfo | null>(null);
  const clearGoogleSignInError = useCallback(() => {
    setGoogleSignInError(null);
  }, []);
  const [authNotice, setAuthNotice] = useState<{
    tone: 'success' | 'info' | 'error';
    title: string;
    message: string;
  } | null>(null);
  const clearAuthNotice = useCallback(() => {
    setAuthNotice(null);
  }, []);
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
  const [backendHealth, setBackendHealth] = useState<{
    checked: boolean;
    available: boolean;
    version?: string;
    environment?: string;
    runtime?: string;
    checkedAt?: string;
    technicalError?: ApiTechnicalDetails | null;
  }>({ checked: false, available: true });
  const [lastApiTechnicalError, setLastApiTechnicalError] = useState<ApiTechnicalDetails | null>(
    null,
  );
  const [liveSourceRegistryItems, setLiveSourceRegistryItems] = useState<
    Partial<Record<DataSourceKey, DataSourceRegistryItem>>
  >({});
  const [isInspectingSources, setIsInspectingSources] = useState(false);
  const [syncingSourceKeys, setSyncingSourceKeys] = useState<DataSourceKey[]>([]);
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

  // Contract Classification, Retainer & Project Management state
  const [liveProjects, setLiveProjects] = useState<ProjectRecord[]>([]);
  const [liveProjectMemberships, setLiveProjectMemberships] = useState<ProjectMembership[]>([]);
  const [liveProjectMilestones, setLiveProjectMilestones] = useState<ProjectMilestone[]>([]);
  const [liveProjectTasks, setLiveProjectTasks] = useState<ProjectTask[]>([]);
  const [liveDeadlineRequests, setLiveDeadlineRequests] = useState<DeadlineChangeRequest[]>([]);
  const [liveCollectionSchedules, setLiveCollectionSchedules] = useState<ContractCollectionSchedule[]>([]);
  const [liveForecastChanges, setLiveForecastChanges] = useState<CollectionForecastChange[]>([]);
  const [liveProgressHistory, setLiveProgressHistory] = useState<ProjectProgressHistory[]>([]);
  const [liveTypeOverrides, setLiveTypeOverrides] = useState<ContractTypeOverrideRecord[]>([]);
  const [liveRetainerExceptions, setLiveRetainerExceptions] = useState<RetainerPeriodException[]>([]);
  const [liveRetainerRenewals, setLiveRetainerRenewals] = useState<RetainerRenewalRecord[]>([]);
  const [liveMemberInviteRequests, setLiveMemberInviteRequests] = useState<MemberInviteRequestByLead[]>([]);
  const [liveReconciliationOverrides, setLiveReconciliationOverrides] = useState<
    ReconciliationAllocationOverride[]
  >([]);
  const [liveReminderSettings, setLiveReminderSettings] = useState<ProjectReminderSettings>(
    DEFAULT_PROJECT_REMINDER_SETTINGS,
  );
  const [activeProjectWorkspace, setActiveProjectWorkspace] = useState<{
    projectId: string;
    initialTab?: ProjectWorkspaceTabId;
  } | null>(null);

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

  const refreshBackendHealth = useCallback(async () => {
    const res = await apiRequest<{
      status?: string;
      service?: string;
      version?: string;
      environment?: string;
      runtime?: string;
      timestamp?: string;
    }>('/api/health', { method: 'GET', timeoutMs: 10_000 });
    const checkedAt = new Date().toISOString();
    if (res.ok) {
      setBackendHealth({
        checked: true,
        available: true,
        version: res.data?.version || '4.2.0',
        environment: res.data?.environment || 'production',
        runtime: res.data?.runtime,
        checkedAt,
        technicalError: null,
      });
    } else {
      setBackendHealth({
        checked: true,
        available: false,
        checkedAt,
        technicalError: res.technical,
      });
      if (res.backendUnavailable) {
        setLastApiTechnicalError(res.technical);
      }
    }
  }, []);

  const refreshServerSyncCapabilities = useCallback(async () => {
    const res = await apiRequest<{ capabilities?: ServerSyncCapabilities }>(
      '/api/sync/capabilities',
      { method: 'GET', timeoutMs: 10_000 },
    );
    if (res.ok && res.data?.capabilities) {
      setServerSyncCapabilities(res.data.capabilities);
    }
  }, []);

  useEffect(() => {
    void refreshBackendHealth();
    void refreshServerSyncCapabilities();
  }, [refreshBackendHealth, refreshServerSyncCapabilities]);

  const clearLiveState = useCallback(() => {
    liveSessionSeqRef.current += 1;
    nineTabRequestSeqRef.current += 1;
    nineTabInFlightRef.current = false;
    setLiveNineTabBundle(null);
    setIsSyncingNineTab(false);
    setNineTabSyncError(null);
    setLiveSourceRegistryItems({});
    setIsInspectingSources(false);
    setSyncingSourceKeys([]);
    setLastApiTechnicalError(null);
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
    setLiveProjects([]);
    setLiveProjectMemberships([]);
    setLiveProjectMilestones([]);
    setLiveProjectTasks([]);
    setLiveDeadlineRequests([]);
    setLiveCollectionSchedules([]);
    setLiveForecastChanges([]);
    setLiveProgressHistory([]);
    setLiveTypeOverrides([]);
    setLiveRetainerExceptions([]);
    setLiveRetainerRenewals([]);
    setLiveMemberInviteRequests([]);
    setLiveReconciliationOverrides([]);
    setActiveProjectWorkspace(null);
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
        setLiveAuthProvider(null);
        setLiveSessionAuthTimeMs(null);
        setLiveAuthIdentity(null);
        setLiveUser(null);
        setAccessDeniedReason(null);
        clearLiveState();
        return;
      }
      const providerType = getCurrentAuthProviderType();
      const authTimeMs = await getCurrentAuthSessionTimeMs();
      setLiveAuthProvider(providerType);
      setLiveSessionAuthTimeMs(authTimeMs);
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

  // Xác định quyền đọc sổ tài chính cốt lõi & phạm vi sổ cái trong Live Mode:
  // TUYỆT ĐỐI không đăng ký listener hay tải sổ cái/sao kê/tiền thực nhận cho P04 hoặc FUND_MANAGER!
  const liveMemberIsolation = useMemo(() => {
    if (mode !== 'live' || !liveUser || !liveUser.active) return null;
    if (liveUser.role === 'admin' || isDesignatedRootAdminEmail(liveUser.email)) {
      return {
        canReadContractsAndReceipts: true,
        canReadBankLedgers: true,
        canReadOperatingExpenses: true,
        canReadCommonFund: true,
        canReadInvestments: true,
        canReadExecutiveAndReports: true,
      };
    }
    const matchedMember =
      liveV22Members.find((m) => m.uid === liveUser.uid) ??
      liveV22Members.find((m) => normalizeEmail(m.email) === normalizeEmail(liveUser.email)) ??
      null;
    if (!matchedMember) return null;
    if (isP04OnlyMember(matchedMember, liveProjectMemberships)) {
      return {
        canReadContractsAndReceipts: false,
        canReadBankLedgers: false,
        canReadOperatingExpenses: false,
        canReadCommonFund: false,
        canReadInvestments: false,
        canReadExecutiveAndReports: false,
      };
    }
    return resolveMemberDataIsolation(matchedMember);
  }, [mode, liveUser, liveV22Members, liveProjectMemberships]);

  const liveFinancialReadAllowed = useMemo<boolean>(() => {
    if (!liveMemberIsolation) return false;
    return (
      liveMemberIsolation.canReadContractsAndReceipts ||
      liveMemberIsolation.canReadBankLedgers ||
      liveMemberIsolation.canReadExecutiveAndReports
    );
  }, [liveMemberIsolation]);

  const liveAnyLedgerReadAllowed = useMemo<boolean>(() => {
    if (!liveMemberIsolation) return false;
    return (
      liveFinancialReadAllowed ||
      liveMemberIsolation.canReadCommonFund ||
      liveMemberIsolation.canReadInvestments
    );
  }, [liveFinancialReadAllowed, liveMemberIsolation]);

  const reloadFullLiveLedgers = useCallback(
    async (silent = true) => {
      if (mode !== 'live' || !liveUser || !liveAnyLedgerReadAllowed) return;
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
        const matchedLiveMember = liveUser
          ? liveV22Members.find((m) => m.uid === liveUser.uid) ??
            liveV22Members.find((m) => normalizeEmail(m.email) === normalizeEmail(liveUser.email)) ??
            null
          : null;
        const liveIso = matchedLiveMember ? resolveMemberDataIsolation(matchedLiveMember) : null;
        const loaded = await fetchAllLiveLedgersPaginated(
          liveIso
            ? {
                contracts: liveIso.canReadContractsAndReceipts,
                receipt_allocations: liveIso.canReadContractsAndReceipts,
                expenses: liveIso.canReadOperatingExpenses || liveIso.canReadCommonFund,
                expensesOnlySharedFund:
                  !liveIso.canReadOperatingExpenses && liveIso.canReadCommonFund,
                transactions: liveIso.canReadBankLedgers,
                investments: liveIso.canReadInvestments,
              }
            : undefined,
        );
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
    [mode, liveUser, liveAnyLedgerReadAllowed, liveV22Members, notify, revokeLiveSession],
  );

  // Real-time lightweight Firestore onSnapshot streams for workspace metadata & report aggregate
  // Chỉ mở listener khi `liveUser` đang có hiệu lực; khi thu hồi quyền (`liveUser = null`), mọi listener dừng ngay lập tức.
  const liveUserUid = liveUser?.uid ?? '';
  const liveUserRole = liveUser?.role ?? '';
  const liveUserActive = Boolean(liveUser?.active);

  useEffect(() => {
    if (mode !== 'live' || !liveUser || !liveUserUid || !liveUserActive) return;
    if (!liveFinancialReadAllowed) {
      // Đảm bảo dữ liệu sổ cái/hợp đồng/tiền thực nhận không tồn lưu trong bộ nhớ khi user là P04 hoặc FUND_MANAGER
      setLiveContracts([]);
      if (!liveMemberIsolation?.canReadCommonFund) {
        setLiveExpenses([]);
      }
      setLiveTransactions([]);
      setLiveReceiptAllocations([]);
      if (!liveMemberIsolation?.canReadInvestments) {
        setLiveInvestments([]);
        setLiveInvestmentCashflows([]);
      }
      setLiveBankAccounts([]);
      setLiveBankStatementCheckpoints([]);
      setLiveOverdueAssessments([]);
      setLiveReportAggregate(null);
      setLiveReconciliationOverrides([]);
      setLiveCfoExtensions(createEmptyCfoExtensionBundle('live_not_configured'));
    }
    const unsub = subscribeLiveWorkspaceStreams(
      liveUser,
      {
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
        onReconciliationOverrides: (items) => setLiveReconciliationOverrides(items),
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
      },
      { financialReadAllowed: liveFinancialReadAllowed },
    );
    return unsub;
  }, [mode, liveUserUid, liveUserRole, liveUserActive, liveFinancialReadAllowed, revokeLiveSession]);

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
    const unsubIam = subscribeLiveV22IamStreams(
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
    const unsubProjects = subscribeLiveProjectStreams(
      {
        uid: liveUser.uid,
        isAdmin: liveUser.role === 'admin',
        includeFinancialCollections: liveFinancialReadAllowed,
        includeCollectionSchedules: liveUser.role === 'admin' || liveFinancialReadAllowed || true,
      },
      {
        onProjects: (items) => setLiveProjects(items),
        onMemberships: (items) => setLiveProjectMemberships(items),
        onMilestones: (items) => setLiveProjectMilestones(items),
        onTasks: (items) => setLiveProjectTasks(items),
        onDeadlineRequests: (items) => setLiveDeadlineRequests(items),
        onCollectionSchedules: (items) => setLiveCollectionSchedules(items),
        onForecastChanges: (items) => setLiveForecastChanges(items),
        onProgressHistory: (items) => setLiveProgressHistory(items),
        onTypeOverrides: (items) => setLiveTypeOverrides(items),
        onRetainerExceptions: (items) => setLiveRetainerExceptions(items),
        onRetainerRenewals: (items) => setLiveRetainerRenewals(items),
        onMemberInviteRequests: (items) => setLiveMemberInviteRequests(items),
      },
    );
    return () => {
      unsubIam();
      unsubProjects();
    };
  }, [mode, liveAuthIdentity?.uid, liveUser, liveUserUid, liveUserRole, liveUserActive, liveFinancialReadAllowed]);

  // Tự động tải đầy đủ các bảng sổ cái thuộc phạm vi quyền qua phân trang con trỏ khi vào Live Mode hoặc khi phiên bản đã công bố thay đổi
  useEffect(() => {
    if (mode !== 'live' || !liveUserUid || !liveUserActive || !liveAnyLedgerReadAllowed) return;
    reloadFullLiveLedgers(true);
  }, [
    mode,
    liveUserUid,
    liveUserActive,
    liveAnyLedgerReadAllowed,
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
      setGoogleSignInError(null);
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
    setGoogleSignInError(null);
    setAuthNotice(null);
    try {
      const res = await signInWithGoogleWorkspace();
      setSheetsTokenAvailable(Boolean(res.accessToken));
      const authTimeMs = await getCurrentAuthSessionTimeMs();
      setLiveAuthProvider('google');
      setLiveSessionAuthTimeMs(authTimeMs ?? Date.now());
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
      setGoogleSignInError(null);
      setLiveUser(init.profile);
      if (init.workspace) setLiveWorkspace(init.workspace);
      applyModeChange('live');
      notify('success', `Đã đăng nhập Google (${init.profile.email}) · Kết nối dữ liệu thực sẵn sàng.`);
    } catch (err) {
      const classified = classifyFirebaseGoogleSignInError(err, {
        projectId: FIREBASE_AUTH_RUNTIME_META.projectId,
        authDomain: FIREBASE_AUTH_RUNTIME_META.authDomain,
      });
      setGoogleSignInError(classified);
      notify(classified.severity, classified.toastMessage);
    }
  }, [applyModeChange, notify, revokeLiveSession]);

  const signInWithEmailPassword = useCallback(
    async (input: { email: string; password: string; rememberMe: boolean }) => {
      setGoogleSignInError(null);
      setAuthNotice(null);
      const cleanEmail = normalizeEmail(input.email);
      if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        const msg = 'Vui lòng nhập địa chỉ email hợp lệ đã được Quản trị viên cấp.';
        setAuthNotice({ tone: 'error', title: 'Email chưa hợp lệ', message: msg });
        return { ok: false, message: msg };
      }
      if (!input.password.trim()) {
        const msg = 'Vui lòng nhập mật khẩu hoặc mã khởi tạo lần đầu.';
        setAuthNotice({ tone: 'error', title: 'Thiếu mật khẩu', message: msg });
        return { ok: false, message: msg };
      }

      // LỚP BẢO VỆ: Mã 11223344 CHỈ dùng để khởi tạo gửi liên kết xác minh 1 lần tới Gmail thật,
      // TUYỆT ĐỐI không được dùng trực tiếp để truy cập dữ liệu công ty.
      if (isOnboardingActivationCode(input.password)) {
        try {
          await sendEmployeeActivationOrResetEmail(cleanEmail);
          const msg = `Mã khởi tạo 11223344 chỉ dùng để kích hoạt tài khoản. Hệ thống đã gửi liên kết xác minh và thiết lập mật khẩu cá nhân một lần tới hộp thư ${cleanEmail}. Vui lòng mở Gmail, nhấn liên kết để đặt mật khẩu riêng rồi quay lại đăng nhập.`;
          setAuthNotice({
            tone: 'info',
            title: 'Đã gửi liên kết xác minh kích hoạt tài khoản',
            message: msg,
          });
          notify('info', `Đã gửi liên kết kích hoạt một lần đến ${cleanEmail}.`);
          return { ok: true, activatedFlow: true, message: msg };
        } catch (err) {
          const classified = classifyFirebaseGoogleSignInError(err, {
            projectId: FIREBASE_AUTH_RUNTIME_META.projectId,
            authDomain: FIREBASE_AUTH_RUNTIME_META.authDomain,
          });
          setGoogleSignInError(classified);
          notify(classified.severity, classified.toastMessage);
          return { ok: false, message: classified.summary };
        }
      }

      try {
        const res = await signInWithEmailPasswordWorkspace(
          cleanEmail,
          input.password,
          input.rememberMe,
        );
        if (!res.user.emailVerified) {
          await signOutGoogleWorkspace();
          try {
            await sendEmployeeActivationOrResetEmail(cleanEmail);
          } catch {
            // ignore resend failure
          }
          const msg = `Tài khoản ${cleanEmail} chưa hoàn tất bước xác minh email lần đầu. Hệ thống đã gửi lại liên kết xác minh & đặt mật khẩu cá nhân vào hộp thư của bạn.`;
          setAuthNotice({
            tone: 'info',
            title: 'Cần xác minh email trước khi truy cập dữ liệu',
            message: msg,
          });
          notify('info', 'Vui lòng mở Gmail xác minh liên kết kích hoạt trước khi đăng nhập.');
          return { ok: false, activatedFlow: true, message: msg };
        }

        setSheetsTokenAvailable(false);
        setLiveAuthProvider('password');
        setLiveSessionAuthTimeMs(res.authTimeMs);
        const identity = {
          uid: res.user.uid,
          email: normalizeEmail(res.user.email || cleanEmail),
          displayName: res.user.displayName || cleanEmail,
          emailVerified: res.user.emailVerified,
        };
        setIsLiveSignedIn(true);
        setLiveAuthIdentity(identity);
        const init = await ensureLiveUserAndWorkspace(identity);
        if (!init.allowed || !init.profile) {
          revokeLiveSession(
            init.reason || 'Tài khoản chưa được cấp quyền hoặc đang tạm khóa. Vui lòng liên hệ Quản trị viên.',
            true,
          );
          applyModeChange('live');
          return { ok: false, message: init.reason || 'Tài khoản chưa có quyền truy cập.' };
        }
        setAccessDeniedReason(null);
        setGoogleSignInError(null);
        setAuthNotice(null);
        setLiveUser(init.profile);
        if (init.workspace) setLiveWorkspace(init.workspace);
        applyModeChange('live');
        notify('success', `Đăng nhập thành công (${init.profile.email}).`);
        return { ok: true, message: 'Đăng nhập thành công.' };
      } catch (err) {
        const classified = classifyFirebaseGoogleSignInError(err, {
          projectId: FIREBASE_AUTH_RUNTIME_META.projectId,
          authDomain: FIREBASE_AUTH_RUNTIME_META.authDomain,
        });
        setGoogleSignInError(classified);
        notify(classified.severity, classified.toastMessage);
        return { ok: false, message: classified.summary };
      }
    },
    [applyModeChange, notify, revokeLiveSession],
  );

  const requestPasswordResetEmail = useCallback(
    async (email: string) => {
      setGoogleSignInError(null);
      setAuthNotice(null);
      const cleanEmail = normalizeEmail(email);
      if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        const msg = 'Vui lòng nhập địa chỉ email đã được Quản trị viên cấp.';
        setAuthNotice({ tone: 'error', title: 'Email chưa hợp lệ', message: msg });
        return { ok: false, message: msg };
      }
      try {
        await sendEmployeeActivationOrResetEmail(cleanEmail);
        const msg = `Nếu địa chỉ ${cleanEmail} đã được Quản trị viên cấp tài khoản, liên kết đặt lại mật khẩu một lần đã được gửi tới hộp thư Gmail của bạn (kiểm tra cả mục Thư rác/Spam nếu chưa thấy).`;
        setAuthNotice({
          tone: 'success',
          title: 'Đã gửi liên kết đặt lại mật khẩu',
          message: msg,
        });
        notify('success', `Đã gửi yêu cầu đặt lại mật khẩu tới ${cleanEmail}.`);
        return { ok: true, message: msg };
      } catch (err) {
        const classified = classifyFirebaseGoogleSignInError(err, {
          projectId: FIREBASE_AUTH_RUNTIME_META.projectId,
          authDomain: FIREBASE_AUTH_RUNTIME_META.authDomain,
        });
        setGoogleSignInError(classified);
        notify(classified.severity, classified.toastMessage);
        return { ok: false, message: classified.summary };
      }
    },
    [notify],
  );

  const signOutGoogle = useCallback(async () => {
    await signOutGoogleWorkspace();
    setIsLiveSignedIn(false);
    setLiveAuthProvider(null);
    setLiveSessionAuthTimeMs(null);
    setLiveAuthIdentity(null);
    setSheetsTokenAvailable(false);
    setLiveUser(null);
    setAccessDeniedReason(null);
    setGoogleSignInError(null);
    setAuthNotice(null);
    clearLiveState();
    // KHÔNG tự đẩy người dùng đang làm việc với dữ liệu thật về Dữ liệu mẫu
    notify(
      'info',
      'Đã đăng xuất khỏi KNA Finance Hub. Bạn có thể đăng nhập lại bất cứ lúc nào.',
    );
  }, [clearLiveState, notify]);

  const activeDemoUser = useMemo(
    () => demoState.users.find((u) => u.uid === demoState.activeDemoUid) ?? demoState.users[0],
    [demoState.users, demoState.activeDemoUid],
  );

  const isLiveAuthorized = mode === 'live' && Boolean(liveUser?.active) && !accessDeniedReason;
  const currentUser = mode === 'live' ? (liveUser ?? UNAUTHENTICATED_LIVE_USER) : activeDemoUser;
  const workspace = useMemo(
    () => normalizeWorkspaceSources(mode === 'live' ? liveWorkspace : demoState.workspace, mode),
    [mode, liveWorkspace, demoState.workspace],
  );
  const users = mode === 'live' ? (liveUser ? [liveUser] : []) : demoState.users;
  const allowedEmails = mode === 'live' ? liveAllowedEmails : demoState.allowedEmails;
  const projectedLiveLedgers = useMemo(
    () =>
      mode === 'live'
        ? projectNineTabBundleToLiveLedgers(liveNineTabBundle, workspace.entities[0]?.id || 'KNA-LAW')
        : null,
    [mode, liveNineTabBundle, workspace.entities],
  );
  const contracts =
    mode === 'live'
      ? liveContracts.length > 0
        ? liveContracts
        : (projectedLiveLedgers?.contracts ?? [])
      : demoState.contracts;
  const expenses =
    mode === 'live'
      ? liveExpenses.length > 0
        ? liveExpenses
        : (projectedLiveLedgers?.expenses ?? [])
      : demoState.expenses;
  const bankAccounts =
    mode === 'live'
      ? liveBankAccounts.length > 0
        ? liveBankAccounts
        : (projectedLiveLedgers?.bankAccounts ?? [])
      : demoState.bankAccounts;
  const bankStatementCheckpoints =
    mode === 'live' ? liveBankStatementCheckpoints : demoState.bankStatementCheckpoints;
  const transactions =
    mode === 'live'
      ? liveTransactions.length > 0
        ? liveTransactions
        : (projectedLiveLedgers?.transactions ?? [])
      : demoState.transactions;
  const receiptAllocations =
    mode === 'live'
      ? liveReceiptAllocations.length > 0
        ? liveReceiptAllocations
        : (projectedLiveLedgers?.receiptAllocations ?? [])
      : demoState.receiptAllocations;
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

  const sourceRegistry = useMemo<SourceRegistrySummary>(() => {
    const items = {} as Record<DataSourceKey, DataSourceRegistryItem>;
    for (const key of DATA_SOURCE_ORDER) {
      const configuredUrl =
        key === 'investment'
          ? (workspace.driveLinks?.investment?.url ?? '').trim()
          : (workspace.driveLinks?.[key]?.url ?? '').trim();
      const base = createInitialSourceRegistryItem(key, configuredUrl);
      const runtime = mode === 'live' ? liveSourceRegistryItems[key] : undefined;
      if (runtime && runtime.url.trim() === configuredUrl) {
        items[key] = runtime;
      } else {
        items[key] = base;
      }
    }
    return buildSourceRegistrySummary(items, workspace.dataSourceMode ?? 'MULTI_SOURCE');
  }, [workspace.driveLinks, workspace.dataSourceMode, mode, liveSourceRegistryItems]);

  const syncIndicators = useMemo<FourSyncIndicators>(() => {
    const multiSourceLastSyncedAt =
      sourceRegistry.lastSyncedAt || liveNineTabBundle?.fetchedAt || '';
    const effectiveSyncState: SyncStateRecord | null =
      mode === 'live'
        ? liveSyncState
          ? {
              ...liveSyncState,
              lastSuccessAt:
                liveSyncState.lastSuccessAt || multiSourceLastSyncedAt || undefined,
              consecutiveFailures: Math.max(
                liveSyncState.consecutiveFailures ?? 0,
                localConsecutiveFailures,
              ),
              pausedDueToAuthError: Boolean(liveSyncState.pausedDueToAuthError || localAuthPaused),
              nextRetryAfterAt: nextScheduledPollAt || liveSyncState.nextRetryAfterAt,
            }
          : multiSourceLastSyncedAt
            ? {
                id: 'multi_source_live',
                status: 'completed',
                publishedSyncVersion: Math.max(1, workspace.sheetSyncVersion ?? 1),
                lastAttemptAt: multiSourceLastSyncedAt,
                lastAttemptStatus: 'completed',
                lastSuccessAt: multiSourceLastSyncedAt,
                lastSuccessVersion: Math.max(1, workspace.sheetSyncVersion ?? 1),
                completenessStatus: 'complete',
                consecutiveFailures: localConsecutiveFailures,
                pausedDueToAuthError: localAuthPaused,
                updatedAt: multiSourceLastSyncedAt,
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
      isSyncingLocal: isSyncingSheet || syncingSourceKeys.length > 0,
      allFirestoreComplete: isDatasetComplete,
    });
  }, [
    mode,
    liveSyncState,
    sourceRegistry.lastSyncedAt,
    liveNineTabBundle?.fetchedAt,
    localConsecutiveFailures,
    localAuthPaused,
    nextScheduledPollAt,
    workspace,
    reportAggregate,
    isSyncingSheet,
    syncingSourceKeys.length,
    isDatasetComplete,
  ]);

  const dataFreshness = useMemo<DataFreshnessInfo>(() => {
    const effectiveConfiguredSheetUrl =
      workspace.liveSheetUrl ||
      workspace.driveLinks?.department?.url ||
      workspace.driveLinks?.accounting?.url ||
      workspace.driveLinks?.shared_fund?.url ||
      '';
    return evaluateDataFreshness({
      mode,
      liveSheetUrl: effectiveConfiguredSheetUrl,
      publishedSyncVersion:
        syncIndicators.publishedVersion || (sourceRegistry.lastSyncedAt ? 1 : 0),
      lastSuccessAt: syncIndicators.lastSuccessAt || sourceRegistry.lastSyncedAt || undefined,
      nowMs: freshnessNowMs,
    });
  }, [
    mode,
    workspace.liveSheetUrl,
    workspace.driveLinks?.department?.url,
    workspace.driveLinks?.accounting?.url,
    workspace.driveLinks?.shared_fund?.url,
    syncIndicators.publishedVersion,
    syncIndicators.lastSuccessAt,
    sourceRegistry.lastSyncedAt,
    freshnessNowMs,
  ]);

  const isLiveUnconfigured = useMemo(() => {
    if (mode !== 'live' || !isLiveAuthorized || isLoadingLedgers) return false;
    const hasLegacyUrl = validateGoogleSheetSourceUrl(workspace.liveSheetUrl || '').kind === 'valid';
    const hasMultiSourceUrl = sourceRegistry.configuredCount > 0;
    const hasAnyData =
      contracts.length > 0 ||
      expenses.length > 0 ||
      transactions.length > 0 ||
      investments.length > 0 ||
      Boolean(liveNineTabBundle && liveNineTabBundle.sources.some((s) => s.ok));
    return !hasLegacyUrl && !hasMultiSourceUrl && syncIndicators.publishedVersion <= 0 && !hasAnyData;
  }, [
    mode,
    isLiveAuthorized,
    isLoadingLedgers,
    workspace.liveSheetUrl,
    sourceRegistry.configuredCount,
    syncIndicators.publishedVersion,
    contracts.length,
    expenses.length,
    transactions.length,
    investments.length,
    liveNineTabBundle,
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
    const activeSchedules =
      mode === 'live' ? liveCollectionSchedules : demoState.collectionSchedules ?? [];
    const activeOverrides =
      mode === 'live' ? liveReconciliationOverrides : demoState.reconciliationOverrides ?? [];
    const projectCollectionSchedules: ProjectForecastScheduleInput[] = activeSchedules.map((s) => ({
      contractId: s.contractId,
      installmentCode: s.installmentCode,
      effectiveForecastDate: s.effectiveForecastDate,
      leadExpectedCollectionDate: s.leadExpectedCollectionDate,
      originalPaymentDueDate: s.originalPaymentDueDate,
      pendingApproval: Boolean(s.pendingApprovalChangeId),
    }));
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
      projectCollectionSchedules,
      reconciliationOverrides: activeOverrides,
    });
  }, [
    mode,
    liveCollectionSchedules,
    demoState.collectionSchedules,
    liveReconciliationOverrides,
    demoState.reconciliationOverrides,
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
        const firebaseIdToken = await getCurrentFirebaseIdToken().catch(() => null);
        const currentLiveMember =
          liveV22Members.find((m) => m.uid === liveUser.uid) ??
          liveV22Members.find((m) => normalizeEmail(m.email) === normalizeEmail(liveUser.email)) ??
          null;
        const apiRes = await apiRequest<{
          bundle?: CfoSheetExtensionBundle;
          warnings?: string[];
        }>('/api/sync/cfo-extensions', {
          method: 'POST',
          headers: {
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
            ...(firebaseIdToken ? { 'x-firebase-id-token': firebaseIdToken } : {}),
          },
          body: {
            sourceUrls,
            workspace,
            ...(currentLiveMember ? { memberScope: currentLiveMember } : {}),
          },
          timeoutMs: 45_000,
        });
        if (!apiRes.ok) {
          setLastApiTechnicalError(apiRes.technical);
          if (!silent) {
            notify('error', apiRes.userMessage || 'Không thể đồng bộ các tab mở rộng CFO.');
          }
          return;
        }
        if (!apiRes.data?.bundle) {
          if (!silent) {
            notify('error', 'Không nhận được dữ liệu tab mở rộng CFO từ máy chủ.');
          }
          return;
        }
        await saveLiveCfoExtensions(apiRes.data.bundle);
        setLiveCfoExtensions(apiRes.data.bundle);
        if (!silent) {
          const found = apiRes.data.bundle.syncMeta.detectedTabs.filter((t) => t.detected).length;
          const totalTabs = apiRes.data.bundle.syncMeta.detectedTabs.length;
          notify(
            found > 0 ? 'success' : 'info',
            found > 0
              ? `Đã đồng bộ thành công ${found}/${totalTabs} tab mở rộng CFO từ các nguồn đã cấu hình.`
              : 'Chưa phát hiện các tab mở rộng mới trong các link Google Sheet hiện cấu hình.',
          );
        }
      } catch (err) {
        if (!silent) {
          notify(
            'error',
            err instanceof Error ? err.message : BACKEND_UNAVAILABLE_MESSAGE_VI,
          );
        }
      } finally {
        setIsSyncingCfoExtensions(false);
      }
    },
    [mode, liveUser, liveV22Members, workspace, serverSyncCapabilities, notify],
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
        const firebaseIdToken = await getCurrentFirebaseIdToken().catch(() => null);
        const currentLiveMember =
          liveV22Members.find((m) => m.uid === liveUser.uid) ??
          liveV22Members.find((m) => normalizeEmail(m.email) === normalizeEmail(liveUser.email)) ??
          null;
        const apiRes = await apiRequest<{ bundle?: NineTabReadOnlyBundle }>(
          '/api/financial-overview/read-sources',
          {
            method: 'POST',
            headers: {
              ...(token ? { Authorization: `Bearer ${token}` } : {}),
              ...(firebaseIdToken ? { 'x-firebase-id-token': firebaseIdToken } : {}),
            },
            body: {
              sources: {
                contractsFileUrl: contractsUrl,
                accountingFileUrl: accountingUrl,
                sharedFundFileUrl: sharedFundUrl,
              },
              workspace,
              ...(currentLiveMember ? { memberScope: currentLiveMember } : {}),
            },
            timeoutMs: 45_000,
          },
        );

        // Chặn stale response khi người dùng đã đổi tài khoản, đổi chế độ hoặc gửi yêu cầu mới hơn
        if (
          requestSeq !== nineTabRequestSeqRef.current ||
          sessionAtStart !== liveSessionSeqRef.current
        ) {
          return;
        }

        if (!apiRes.ok) {
          setLastApiTechnicalError(apiRes.technical);
          const errMsg =
            apiRes.userMessage || 'Không thể đọc 3 file Google Sheets nguồn cho Tổng quan tài chính.';
          setNineTabSyncError(errMsg);
          if (!silent) notify('error', errMsg);
          return;
        }
        if (!apiRes.data?.bundle) {
          const errMsg = 'Không nhận được dữ liệu 3 file Google Sheets nguồn từ máy chủ.';
          setNineTabSyncError(errMsg);
          if (!silent) notify('error', errMsg);
          return;
        }

        const bundle = apiRes.data.bundle;
        const okSources = bundle.sources.filter((s) => s.ok).length;
        const failedSources = bundle.sources.filter((s) => s.configured && !s.ok);
        if (okSources > 0) {
          setLiveNineTabBundle(bundle);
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
            : BACKEND_UNAVAILABLE_MESSAGE_VI;
        setNineTabSyncError(msg);
        if (!silent) notify('error', msg);
      } finally {
        if (requestSeq === nineTabRequestSeqRef.current) {
          nineTabInFlightRef.current = false;
          setIsSyncingNineTab(false);
        }
      }
    },
    [mode, liveUser, liveV22Members, workspace, serverSyncCapabilities, notify],
  );

  // V4.2 — Kiểm tra kết nối 100% READ-ONLY cho 1 hoặc tất cả 4 nguồn Google Sheets độc lập
  const inspectDataSourcesNow = useCallback(
    async (sourceKeys?: DataSourceKey[], silent = false): Promise<boolean> => {
      if (mode === 'demo') {
        if (!silent) {
          notify(
            'info',
            'Đang ở chế độ Dữ liệu mẫu. Chuyển sang Chế độ thực để kiểm tra kết nối trực tiếp 4 nguồn Google Sheets.',
          );
        }
        return true;
      }
      if (!liveUser || !liveUser.active) {
        if (!silent) notify('error', 'Phiên đăng nhập chưa được cấp quyền truy cập Chế độ thực.');
        return false;
      }

      const targetKeys =
        sourceKeys && sourceKeys.length > 0 ? sourceKeys : [...DATA_SOURCE_ORDER];
      const hasServerSa = Boolean(serverSyncCapabilities?.serverServiceAccountConfigured);
      let accessToken = getSheetsAccessToken();

      if (!hasServerSa && !accessToken) {
        if (silent) {
          setLocalAuthPaused(true);
          return false;
        }
        try {
          const authRes = await signInWithGoogleWorkspace();
          accessToken = authRes.accessToken;
          setSheetsTokenAvailable(Boolean(accessToken));
          if (accessToken) setLocalAuthPaused(false);
        } catch {
          const msg = 'Cần cấp quyền đọc Google Sheets để kiểm tra metadata các nguồn dữ liệu.';
          setLastSyncError(msg);
          notify('info', msg);
          return false;
        }
      }

      setIsInspectingSources(true);
      try {
        const firebaseIdToken = await getCurrentFirebaseIdToken().catch(() => null);
        const currentLiveMember =
          liveV22Members.find((m) => m.uid === liveUser.uid) ??
          liveV22Members.find((m) => normalizeEmail(m.email) === normalizeEmail(liveUser.email)) ??
          null;

        const apiRes = await apiRequest<{ summary?: SourceRegistrySummary }>(
          '/api/sources/inspect',
          {
            method: 'POST',
            headers: {
              ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
              ...(firebaseIdToken ? { 'x-firebase-id-token': firebaseIdToken } : {}),
            },
            body: {
              workspace,
              sourceKeys: targetKeys,
              previousItems: liveSourceRegistryItems,
              ...(currentLiveMember ? { memberScope: currentLiveMember } : {}),
            },
            timeoutMs: 35_000,
          },
        );

        if (!apiRes.ok) {
          setLastApiTechnicalError(apiRes.technical);
          if (apiRes.backendUnavailable) {
            setBackendHealth((prev) => ({
              ...prev,
              checked: true,
              available: false,
              checkedAt: new Date().toISOString(),
              technicalError: apiRes.technical,
            }));
          }
          const msg = apiRes.userMessage || BACKEND_UNAVAILABLE_MESSAGE_VI;
          setLastSyncError(msg);
          if (!silent) notify('error', msg);
          return false;
        }
        if (!apiRes.data?.summary) {
          const msg = BACKEND_UNAVAILABLE_MESSAGE_VI;
          setLastSyncError(msg);
          if (!silent) notify('error', msg);
          return false;
        }

        const returnedSummary = apiRes.data.summary;
        setLiveSourceRegistryItems((prev) => {
          const next = { ...prev };
          for (const key of targetKeys) {
            if (returnedSummary.items[key]) {
              next[key] = returnedSummary.items[key];
            }
          }
          return next;
        });
        setBackendHealth((prev) => ({
          ...prev,
          checked: true,
          available: true,
          checkedAt: new Date().toISOString(),
          technicalError: null,
        }));
        setLastSyncError(null);

        if (!silent) {
          const connected = targetKeys.filter((k) => {
            const st = returnedSummary.items[k]?.status;
            return st === 'CONNECTED' || st === 'CONNECTED_EMPTY' || st === 'PARTIAL_SUCCESS';
          }).length;
          notify(
            connected > 0 ? 'success' : 'info',
            `Đã kiểm tra READ-ONLY ${targetKeys.length} nguồn dữ liệu: ${connected} nguồn kết nối hợp lệ (${returnedSummary.totalDetectedTabs} tab thực tế).`,
          );
        }
        return true;
      } finally {
        setIsInspectingSources(false);
      }
    },
    [
      mode,
      liveUser,
      liveV22Members,
      workspace,
      liveSourceRegistryItems,
      serverSyncCapabilities,
      notify,
    ],
  );

  // V4.2 — Đồng bộ độc lập 1 hoặc nhiều nguồn Google Sheets (không đòi hỏi liveSheetUrl 5 bảng lõi)
  const syncDataSourcesInternal = useCallback(
    async (sourceKeys: DataSourceKey[], silent = false): Promise<boolean> => {
      if (mode === 'demo') {
        if (!silent) {
          notify(
            'info',
            'Đang ở chế độ Dữ liệu mẫu. Chuyển sang Chế độ thực để đồng bộ dữ liệu Google Sheets thật.',
          );
        }
        return true;
      }
      if (!liveUser || !liveUser.active) {
        if (!silent) notify('error', 'Phiên đăng nhập chưa được cấp quyền truy cập Chế độ thực.');
        return false;
      }

      const targetKeys = sourceKeys.filter((k) => DATA_SOURCE_ORDER.includes(k));
      if (targetKeys.length === 0) return false;

      const hasServerSa = Boolean(serverSyncCapabilities?.serverServiceAccountConfigured);
      let accessToken = getSheetsAccessToken();
      if (!hasServerSa && !accessToken) {
        if (silent) {
          setLocalAuthPaused(true);
          return false;
        }
        try {
          const authRes = await signInWithGoogleWorkspace();
          accessToken = authRes.accessToken;
          setSheetsTokenAvailable(Boolean(accessToken));
          if (accessToken) setLocalAuthPaused(false);
        } catch {
          const msg = 'Cần cấp quyền đọc Google Sheets để đồng bộ các nguồn dữ liệu.';
          setLastSyncError(msg);
          setLocalAuthPaused(true);
          notify('info', msg);
          return false;
        }
        if (!accessToken) {
          const msg = 'Chưa nhận được quyền đọc Google Sheets từ phiên đăng nhập Google.';
          setLastSyncError(msg);
          setLocalAuthPaused(true);
          notify('info', msg);
          return false;
        }
      }

      setSyncingSourceKeys((prev) => Array.from(new Set([...prev, ...targetKeys])));
      setIsSyncingNineTab(true);
      setIsSyncingCfoExtensions(true);
      setNineTabSyncError(null);

      try {
        const firebaseIdToken = await getCurrentFirebaseIdToken().catch(() => null);
        const currentLiveMember =
          liveV22Members.find((m) => m.uid === liveUser.uid) ??
          liveV22Members.find((m) => normalizeEmail(m.email) === normalizeEmail(liveUser.email)) ??
          null;

        const apiRes = await apiRequest<{
          summary?: SourceRegistrySummary;
          syncedKeys?: DataSourceKey[];
          nineTabBundle?: NineTabReadOnlyBundle | null;
          cfoBundle?: CfoSheetExtensionBundle | null;
          warnings?: string[];
          syncedAt?: string;
        }>('/api/sources/sync', {
          method: 'POST',
          headers: {
            ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
            ...(firebaseIdToken ? { 'x-firebase-id-token': firebaseIdToken } : {}),
          },
          body: {
            workspace,
            sourceKeys: targetKeys,
            previousItems: liveSourceRegistryItems,
            ...(currentLiveMember ? { memberScope: currentLiveMember } : {}),
          },
          timeoutMs: 55_000,
        });

        if (!apiRes.ok) {
          setLastApiTechnicalError(apiRes.technical);
          if (apiRes.backendUnavailable) {
            setBackendHealth((prev) => ({
              ...prev,
              checked: true,
              available: false,
              checkedAt: new Date().toISOString(),
              technicalError: apiRes.technical,
            }));
          }
          const msg = apiRes.userMessage || BACKEND_UNAVAILABLE_MESSAGE_VI;
          setLastSyncError(msg);
          setNineTabSyncError(msg);
          setLocalConsecutiveFailures((c) => c + 1);
          if (!silent) notify('error', msg);
          return false;
        }
        if (!apiRes.data?.summary) {
          const msg = BACKEND_UNAVAILABLE_MESSAGE_VI;
          setLastSyncError(msg);
          setNineTabSyncError(msg);
          setLocalConsecutiveFailures((c) => c + 1);
          if (!silent) notify('error', msg);
          return false;
        }

        const { summary, syncedKeys = [], nineTabBundle, cfoBundle, warnings = [] } = apiRes.data;

        setLiveSourceRegistryItems((prev) => {
          const next = { ...prev };
          for (const key of targetKeys) {
            if (summary.items[key]) {
              next[key] = summary.items[key];
            }
          }
          return next;
        });

        // Cô lập lỗi theo nguồn: chỉ cập nhật lát cắt dữ liệu của những nguồn đồng bộ thành công,
        // TUYỆT ĐỐI không xóa dữ liệu hợp lệ hiện có của các nguồn không thuộc phạm vi hoặc bị lỗi tạm thời.
        if (syncedKeys.length > 0) {
          if (nineTabBundle) {
            setLiveNineTabBundle((prev) =>
              mergeNineTabBundleForSources(prev, nineTabBundle, syncedKeys),
            );
          }
          if (cfoBundle) {
            let nextMergedCfo: CfoSheetExtensionBundle | null = null;
            setLiveCfoExtensions((prev) => {
              nextMergedCfo = mergeCfoBundleForSources(prev, cfoBundle, syncedKeys);
              return nextMergedCfo;
            });
            if (nextMergedCfo) {
              void saveLiveCfoExtensions(nextMergedCfo).catch(() => {
                // ignore Firestore cache write warning for non-admin viewers
              });
            }
          }
          setLocalConsecutiveFailures(0);
          setLastSyncError(null);
        }

        setBackendHealth((prev) => ({
          ...prev,
          checked: true,
          available: true,
          checkedAt: new Date().toISOString(),
          technicalError: null,
        }));

        if (warnings.length > 0) {
          setLastSyncWarnings(warnings);
          setNineTabSyncError(warnings[0] ?? null);
        }

        if (!silent) {
          const failedLabels = targetKeys
            .filter((k) => !syncedKeys.includes(k))
            .map((k) => {
              const item = summary.items[k];
              return item ? `${item.displayName} (${item.status})` : k;
            });
          if (syncedKeys.length > 0 && failedLabels.length === 0) {
            notify(
              'success',
              `Đã đồng bộ thành công ${syncedKeys.length}/${targetKeys.length} nguồn dữ liệu (${summary.totalDetectedTabs} tab thực tế).`,
            );
          } else if (syncedKeys.length > 0) {
            notify(
              'info',
              `Đồng bộ thành công ${syncedKeys.length}/${targetKeys.length} nguồn. Nguồn chưa hoàn tất: ${failedLabels.join(', ')}.`,
            );
          } else {
            notify(
              'error',
              warnings[0] ||
                `Chưa đồng bộ được nguồn nào (${failedLabels.join(', ')}). Kiểm tra quyền truy cập hoặc URL Google Sheets.`,
            );
          }
        }

        return syncedKeys.length > 0;
      } finally {
        setSyncingSourceKeys((prev) => prev.filter((k) => !targetKeys.includes(k)));
        setIsSyncingNineTab(false);
        setIsSyncingCfoExtensions(false);
      }
    },
    [
      mode,
      liveUser,
      liveV22Members,
      workspace,
      liveSourceRegistryItems,
      serverSyncCapabilities,
      notify,
    ],
  );

  const syncDataSourceNow = useCallback(
    async (sourceKey: DataSourceKey, silent = false): Promise<boolean> => {
      return syncDataSourcesInternal([sourceKey], silent);
    },
    [syncDataSourcesInternal],
  );

  const syncAllDataSourcesNow = useCallback(
    async (silent = false): Promise<boolean> => {
      return syncDataSourcesInternal([...DATA_SOURCE_ORDER], silent);
    },
    [syncDataSourcesInternal],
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
      const legacyUrlCheck = validateGoogleSheetSourceUrl(sheetUrl);
      const dataSourceMode = workspace.dataSourceMode ?? 'MULTI_SOURCE';
      const hasMultiSources = sourceRegistry.configuredCount > 0;

      // V4.2 — Ở kiến trúc nhiều file độc lập (MULTI_SOURCE, mặc định), không bao giờ đòi hỏi liveSheetUrl 5 bảng lõi.
      if (dataSourceMode === 'MULTI_SOURCE' || (legacyUrlCheck.kind !== 'valid' && hasMultiSources)) {
        await syncAllDataSourcesNow(silent);
        return;
      }

      const hasServerSa = Boolean(serverSyncCapabilities?.serverServiceAccountConfigured);
      let accessToken = getSheetsAccessToken();

      if (!sheetUrl || legacyUrlCheck.kind !== 'valid') {
        const msg =
          legacyUrlCheck.message ||
          'Chưa cấu hình đường dẫn Google Sheets hợp lệ trong Quản trị hệ thống → Nguồn dữ liệu.';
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
        const firebaseIdToken = await getCurrentFirebaseIdToken().catch(() => null);
        const headers: Record<string, string> = {};
        if (accessToken) {
          headers.Authorization = `Bearer ${accessToken}`;
        }
        if (firebaseIdToken) {
          headers['x-firebase-id-token'] = firebaseIdToken;
        }

        const prepApiRes = await apiRequest<{
          stage?: string;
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
        }>('/api/sync/prepare', {
          method: 'POST',
          headers,
          body: {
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
          },
          timeoutMs: 55_000,
        });

        if (!prepApiRes.ok) {
          setLastApiTechnicalError(prepApiRes.technical);
          const rawStage =
            prepApiRes.raw && typeof prepApiRes.raw === 'object' && 'stage' in prepApiRes.raw
              ? String((prepApiRes.raw as { stage?: unknown }).stage || 'fetch_sheet')
              : 'fetch_sheet';
          throw new SyncHttpError(
            prepApiRes.userMessage ||
              `Đầu mối đồng bộ máy chủ trả về lỗi (HTTP ${prepApiRes.status || 500}).`,
            prepApiRes.status || 500,
            prepApiRes.code || 'SYNC_ERROR',
            rawStage as typeof currentStage,
          );
        }
        if (!prepApiRes.data?.prepared) {
          throw new SyncHttpError(
            'Đầu mối đồng bộ máy chủ không trả về dữ liệu chuẩn bị hợp lệ.',
            500,
            'SYNC_EMPTY_PAYLOAD',
            (prepApiRes.data?.stage as typeof currentStage) || 'fetch_sheet',
          );
        }

        const { prepared } = prepApiRes.data;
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

          // Bảo toàn 100% dữ liệu vận hành Project & phát hiện xung đột ngày thu gốc với Google Sheets (Section 15)
          const preserved = preserveProjectOperationalDataOnSheetSync({
            syncedContracts: afterSnapshot.contracts,
            existingProjects: liveProjects,
            existingMemberships: liveProjectMemberships,
            existingTasks: liveProjectTasks,
            existingSchedules: liveCollectionSchedules,
          });
          // V3.0 Section 4: Tự động tiếp nhận hợp đồng mới (cả RETAINER và PROJECT), đối khớp chính xác Người phụ trách, chống trùng
          const intakeSynced = reconcileContractsToIntakeProjects({
            contracts: afterSnapshot.contracts,
            existingProjects: preserved.preservedProjects,
            members: liveV22Members,
            contractTypeOverrides: liveTypeOverrides,
            actorUid: liveUser?.uid || 'system-sync',
          });
          if (preserved.conflicts.length > 0 || intakeSynced.newlyCreatedProjects.length > 0) {
            setLiveProjects(intakeSynced.projects);
            setLiveCollectionSchedules(preserved.preservedSchedules);
            for (const newProj of intakeSynced.newlyCreatedProjects) {
              void saveLiveProject(newProj);
              if (newProj.leadAcceptanceStatus === 'PENDING_LEAD_ACCEPTANCE' && newProj.invitedLeadUid) {
                void saveLiveNotification({
                  id: `notif_intake_${newProj.id}`,
                  workspaceId: 'kna-main',
                  recipientUid: newProj.invitedLeadUid,
                  eventType: 'role_changed',
                  priority: 'high',
                  title: `Hợp đồng mới chờ bạn nhận phụ trách · ${newProj.contractCode}`,
                  summary: `${newProj.customerName} (${newProj.contractClass === 'RETAINER' ? 'Tư vấn thường xuyên' : 'Project'}). Mở "Hợp đồng tôi phụ trách" để xác nhận Nhận phụ trách hoặc Báo giao nhầm.`,
                  read: false,
                  targetTab: 'my_projects',
                  targetRecordId: newProj.id,
                  requiredModule: 'contracts',
                  channel: 'in_app',
                  createdAt: new Date().toISOString(),
                });
              } else {
                void saveLiveNotification({
                  id: `notif_intake_admin_${newProj.id}`,
                  workspaceId: 'kna-main',
                  recipientUid:
                    liveV22Members.find((m) => isDesignatedRootAdminEmail(m.email))?.uid ||
                    liveUser?.uid ||
                    'demo-admin',
                  eventType: 'data_quality_alert',
                  priority: 'medium',
                  title: `Hợp đồng mới cần Admin xác nhận Lead · ${newProj.contractCode}`,
                  summary: `Người phụ trách trên Google Sheets ("${newProj.matchedOwnerText || 'Trống'}") chưa khớp chính xác tài khoản hệ thống. Vào Phê duyệt để xác nhận Lead.`,
                  read: false,
                  targetTab: 'approvals',
                  targetRecordId: newProj.id,
                  requiredModule: 'contracts',
                  channel: 'in_app',
                  createdAt: new Date().toISOString(),
                });
              }
            }
            for (const conflict of preserved.conflicts) {
              const conflictNotice: IamNotificationRecord = {
                id: `notif_syncconf_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
                workspaceId: 'kna-main',
                recipientUid:
                  liveV22Members.find((m) => isDesignatedRootAdminEmail(m.email))?.uid ||
                  liveUser?.uid ||
                  'demo-admin',
                eventType: 'data_quality_alert',
                title: `Xung đột đồng bộ Google Sheets · ${conflict.contractCode}`,
                summary: conflict.summary,
                priority: conflict.severity === 'danger' ? 'high' : 'medium',
                read: false,
                targetTab: 'project_control',
                targetRecordId: conflict.contractId,
                requiredModule: 'contracts',
                channel: 'in_app',
                createdAt: new Date().toISOString(),
              };
              void saveLiveNotification(conflictNotice);
            }
          }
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
      sourceRegistry.configuredCount,
      reloadFullLiveLedgers,
      syncCfoExtensionsNow,
      syncNineTabFinancialOverviewNow,
      syncAllDataSourcesNow,
      notify,
    ],
  );

  // V4.2 — Tự động đồng bộ 1 lần duy nhất khi vào Chế độ thực đã có quyền đọc Google Sheets và có nguồn hợp lệ
  const initialMultiSourceBootUidRef = useRef<string | null>(null);
  useEffect(() => {
    const canReadSheet =
      sheetsTokenAvailable || Boolean(serverSyncCapabilities?.serverServiceAccountConfigured);
    if (
      mode !== 'live' ||
      !isLiveAuthorized ||
      !liveUser ||
      !canReadSheet ||
      sourceRegistry.configuredCount === 0 ||
      Boolean(liveNineTabBundle) ||
      syncingSourceKeys.length > 0
    ) {
      if (mode !== 'live' || !liveUser) {
        initialMultiSourceBootUidRef.current = null;
      }
      return;
    }
    if (initialMultiSourceBootUidRef.current === liveUser.uid) return;
    initialMultiSourceBootUidRef.current = liveUser.uid;
    void syncAllDataSourcesNow(true);
  }, [
    mode,
    isLiveAuthorized,
    liveUser,
    sheetsTokenAvailable,
    serverSyncCapabilities?.serverServiceAccountConfigured,
    sourceRegistry.configuredCount,
    liveNineTabBundle,
    syncingSourceKeys.length,
    syncAllDataSourcesNow,
  ]);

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
    const hasConfiguredSyncTarget =
      sourceRegistry.configuredCount > 0 ||
      validateGoogleSheetSourceUrl(workspace.liveSheetUrl || '').kind === 'valid';

    if (
      mode !== 'live' ||
      !liveUser ||
      !workspace.autoSyncEnabled ||
      !hasConfiguredSyncTarget ||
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
    const syncSessionKey = `${liveUser.uid}::${workspace.dataSourceMode ?? 'MULTI_SOURCE'}::${workspace.liveSheetUrl}::${sourceRegistry.configuredCount}`;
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
    const demoProjectBundle = buildDemoProjectBundle();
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
      users: [...structuredClone(DEMO_USERS), ...structuredClone(DEMO_PROJECT_USERS)],
      activeDemoUid: DEMO_USERS[0].uid,
      dashboardLayouts: {
        [DEMO_USERS[0].uid]: buildDefaultLayout(DEMO_USERS[0].uid, 'executive'),
      },
      v22Members: [...buildDemoV22Members(), ...buildDemoProjectV22Members()],
      v22Invitations: [],
      v22AccessRequests: buildDemoV22AccessRequests(),
      v22ApprovalRequests: buildDemoV22ApprovalRequests(),
      v22ApprovalPolicies: buildDefaultKnaApprovalPolicies(),
      v22Notifications: [
        ...demoProjectBundle.projectDemoNotifications,
        ...buildDemoV22Notifications(),
      ],
      v22AuditLogs: buildDemoV22AuditLogs(),
      projects: demoProjectBundle.projects,
      projectMemberships: demoProjectBundle.projectMemberships,
      projectMilestones: demoProjectBundle.projectMilestones,
      projectTasks: demoProjectBundle.projectTasks,
      deadlineChangeRequests: demoProjectBundle.deadlineChangeRequests,
      collectionSchedules: demoProjectBundle.collectionSchedules,
      collectionForecastChanges: demoProjectBundle.collectionForecastChanges,
      projectProgressHistory: demoProjectBundle.projectProgressHistory,
      contractTypeOverrides: demoProjectBundle.contractTypeOverrides,
      retainerPeriodExceptions: demoProjectBundle.retainerPeriodExceptions,
      retainerRenewals: demoProjectBundle.retainerRenewals,
      memberInviteRequests: demoProjectBundle.memberInviteRequests,
      projectReminderSettings: demoProjectBundle.projectReminderSettings,
      stockTransactions: structuredClone(DEMO_STOCK_TRANSACTIONS),
      stockClosingPrices: structuredClone(DEMO_STOCK_CLOSING_PRICES),
      investmentAccounts: structuredClone(DEMO_INVESTMENT_ACCOUNTS),
      portfolioHistorySnapshots: structuredClone(DEMO_PORTFOLIO_HISTORY_SNAPSHOTS),
      commonFundProposals: buildDemoCommonFundProposals(DEMO_REFERENCE_DATE),
    });
    setActiveProjectWorkspace(null);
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
      if (!canWriteInvestmentsRef.current) {
        throw new Error('Tài khoản hiện tại không có quyền ghi nghiệp vụ Đầu tư tài chính.');
      }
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
    const activeMemberships =
      mode === 'live' ? liveProjectMemberships : demoState.projectMemberships ?? [];
    // Luôn cô lập thông báo theo đúng recipientUid và lọc/khử số tiền theo quyền hiện hành (thu hồi ngay lập tức)
    const own = raw.filter((n) => n.recipientUid === uid);
    return projectSafeNotificationsForMember(own, activeV22Member, activeMemberships);
  }, [
    mode,
    liveV22Notifications,
    demoState.v22Notifications,
    liveProjectMemberships,
    demoState.projectMemberships,
    activeV22Member,
    currentUser.uid,
  ]);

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

      const inviteApiRes = await apiRequest<{
        invitation?: MemberInvitationRecord;
        inviteLink?: string;
      }>('/api/iam/invitations/create', {
        method: 'POST',
        body: {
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
        },
        timeoutMs: 15_000,
      });
      if (inviteApiRes.ok && inviteApiRes.data?.invitation && inviteApiRes.data?.inviteLink) {
        invitation = inviteApiRes.data.invitation;
        inviteLink = inviteApiRes.data.inviteLink;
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
      displayName?: string;
      status?: MemberStatus;
      roles?: IamRoleId[];
      entityScopes?: string[];
      allEntitiesAllowed?: boolean;
      allowedModules?: IamModuleId[];
      allowedTabs?: string[];
      editableTabs?: string[];
      explicitAllows?: PermissionOverrideEntry[];
      explicitDenies?: PermissionOverrideEntry[];
      canExportData?: boolean;
      approvalLimitVnd?: number | null;
      accessExpiresAt?: string | null;
      department?: string;
      title?: string;
      notes?: string;
      mustChangePassword?: boolean;
      forceLogoutAllDevices?: boolean;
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
      const shouldRevokeSession =
        Boolean(input.forceLogoutAllDevices) ||
        input.status === 'REVOKED' ||
        input.status === 'SUSPENDED';

      const updated: WorkspaceMemberRecord = {
        ...target,
        displayName:
          input.displayName !== undefined && input.displayName.trim()
            ? input.displayName.trim()
            : target.displayName,
        status: input.status ?? target.status,
        roles: input.roles ?? target.roles,
        entityScopes:
          input.allEntitiesAllowed === true
            ? []
            : input.entityScopes ?? target.entityScopes,
        allEntitiesAllowed: input.allEntitiesAllowed ?? target.allEntitiesAllowed,
        allowedModules:
          input.allowedModules !== undefined ? input.allowedModules : target.allowedModules,
        allowedTabs:
          input.allowedTabs !== undefined ? input.allowedTabs : target.allowedTabs,
        editableTabs:
          input.editableTabs !== undefined ? input.editableTabs : target.editableTabs,
        explicitAllows: input.explicitAllows ?? target.explicitAllows,
        explicitDenies: input.explicitDenies ?? target.explicitDenies,
        canExportData: input.canExportData ?? target.canExportData,
        approvalLimitVnd:
          input.approvalLimitVnd !== undefined ? input.approvalLimitVnd : target.approvalLimitVnd,
        accessExpiresAt:
          input.accessExpiresAt !== undefined ? input.accessExpiresAt : target.accessExpiresAt,
        department: input.department !== undefined ? input.department : target.department,
        title: input.title !== undefined ? input.title : target.title,
        notes: input.notes !== undefined ? input.notes : target.notes,
        mustChangePassword:
          input.mustChangePassword !== undefined
            ? input.mustChangePassword
            : target.mustChangePassword,
        sessionRevokedAfterMs: shouldRevokeSession
          ? Date.now()
          : target.sessionRevokedAfterMs,
        updatedAt: now,
      };

      if (mode === 'live') {
        await saveLiveWorkspaceMember(updated);
        const emailDocId = buildEmailDocId(updated.email);
        const allowlistActive =
          updated.status === 'ACTIVE' || updated.status === 'PENDING_ACTIVATION';
        const isLegacyAdmin =
          updated.roles.includes('ROOT_ADMIN') || updated.roles.includes('ADMINISTRATOR');
        await saveLiveAllowedEmail({
          id: emailDocId,
          email: updated.email,
          displayName: updated.displayName,
          role: isLegacyAdmin ? 'admin' : 'member',
          active: allowlistActive,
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

      notify('success', `Đã cập nhật thành viên ${updated.displayName}.`);
      return { ok: true, message: 'Cập nhật thành viên thành công.' };
    },
    [activeV22Member, v22Members, mode, recordIamAudit, pushIamNotification, notify],
  );

  const createMemberAccount = useCallback(
    async (input: {
      displayName: string;
      email: string;
      department: string;
      title?: string;
      roles: IamRoleId[];
      entityScopes: string[];
      allEntitiesAllowed: boolean;
      accessTabs: SidebarTabId[];
      entryTabs: SidebarTabId[];
      canExportData?: boolean;
      mustChangePassword?: boolean;
      accessExpiresAt?: string | null;
      notes?: string;
    }) => {
      if (!activeV22Member) {
        return { ok: false, message: 'Chưa xác định được Quản trị viên thực hiện thao tác.' };
      }
      const cleanName = input.displayName.trim();
      const cleanEmail = normalizeEmail(input.email);
      const cleanDept = input.department.trim();

      if (!cleanName || !cleanEmail || !cleanDept) {
        const msg = 'Vui lòng điền đầy đủ Họ và tên, Email đăng nhập và Phòng ban.';
        notify('error', msg);
        return { ok: false, message: msg };
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        const msg = 'Địa chỉ email đăng nhập không đúng định dạng.';
        notify('error', msg);
        return { ok: false, message: msg };
      }
      if (v22Members.some((m) => normalizeEmail(m.email) === cleanEmail)) {
        const msg = `Tài khoản với email ${cleanEmail} đã tồn tại trong danh sách thành viên.`;
        notify('error', msg);
        return { ok: false, message: msg };
      }

      const safeRoles: IamRoleId[] = input.roles.filter(
        (r) => r !== 'ROOT_ADMIN' && r !== 'ADMINISTRATOR',
      );
      const effectiveRoles: IamRoleId[] = safeRoles.length > 0 ? safeRoles : ['VIEWER'];

      const guard = validateMemberGovernanceAction({
        actor: activeV22Member,
        target: null,
        action: 'invite',
        nextRoles: effectiveRoles,
        allMembers: v22Members,
      });
      if (!guard.ok) {
        notify('error', guard.message);
        return { ok: false, message: guard.message };
      }

      const builtPermissions = buildPermissionsFromTabMatrix({
        roles: effectiveRoles,
        accessTabs: input.accessTabs,
        entryTabs: input.entryTabs,
        canExportData: Boolean(input.canExportData),
        allowAdminTab: false,
      });

      const now = new Date().toISOString();
      let assignedUid = `usr_${buildEmailDocId(cleanEmail).slice(0, 40)}_${Date.now().toString(36)}`;
      let activationSummary = '';

      if (mode === 'live') {
        try {
          const provisioned = await provisionEmployeeAuthAccountByAdmin({
            email: cleanEmail,
            displayName: cleanName,
          });
          if (provisioned.uid) {
            assignedUid = provisioned.uid;
          }
          activationSummary = provisioned.resetEmailSent
            ? `Đã gửi liên kết kích hoạt & đặt mật khẩu một lần tới ${cleanEmail}.`
            : `Tài khoản đã được tạo; nhân viên có thể nhập ${cleanEmail} + mã khởi tạo 11223344 ở màn hình đăng nhập để nhận liên kết kích hoạt.`;
        } catch (err) {
          const classified = classifyFirebaseGoogleSignInError(err, {
            projectId: FIREBASE_AUTH_RUNTIME_META.projectId,
            authDomain: FIREBASE_AUTH_RUNTIME_META.authDomain,
          });
          notify('error', classified.toastMessage);
          return { ok: false, message: classified.summary };
        }
      } else {
        activationSummary = `Đã tạo tài khoản mẫu cho ${cleanEmail} ở trạng thái Chờ kích hoạt.`;
      }

      const newMember: WorkspaceMemberRecord = {
        uid: assignedUid,
        workspaceId: 'kna-main',
        email: cleanEmail,
        displayName: cleanName,
        department: cleanDept,
        title: input.title?.trim() || undefined,
        authProvider: 'password',
        mustChangePassword: input.mustChangePassword ?? true,
        roles: effectiveRoles,
        entityScopes: input.allEntitiesAllowed ? [] : input.entityScopes,
        allEntitiesAllowed: input.allEntitiesAllowed,
        departmentScopes: [],
        allowedModules: builtPermissions.allowedModules,
        allowedTabs: builtPermissions.allowedTabs,
        editableTabs: builtPermissions.editableTabs,
        explicitAllows: builtPermissions.explicitAllows,
        explicitDenies: builtPermissions.explicitDenies,
        canExportData: builtPermissions.canExportData,
        approvalLimitVnd: null,
        status: 'PENDING_ACTIVATION',
        createdAt: now,
        accessExpiresAt: input.accessExpiresAt || null,
        invitedByUid: activeV22Member.uid,
        invitedByEmail: activeV22Member.email,
        notes: input.notes?.trim() || undefined,
        sessionRevokedAfterMs: 0,
        updatedAt: now,
      };

      if (mode === 'live') {
        const emailDocId = buildEmailDocId(cleanEmail);
        await saveLiveAllowedEmail({
          id: emailDocId,
          email: cleanEmail,
          displayName: cleanName,
          role: 'member',
          active: true,
          addedBy: activeV22Member.email,
          updatedAt: now,
        });
        await saveLiveWorkspaceMember(newMember);
      } else {
        setDemoState((prev) => ({
          ...prev,
          v22Members: [...(prev.v22Members ?? buildDemoV22Members()), newMember],
        }));
      }

      await recordIamAudit({
        action: 'member_invited',
        targetType: 'member',
        targetId: newMember.uid,
        reason: `Tạo tài khoản nhân viên tập trung cho ${cleanEmail} (${cleanDept}) · Tabs: [${builtPermissions.allowedTabs.join(', ')}]`,
        after: {
          email: cleanEmail,
          roles: effectiveRoles,
          allowedTabs: builtPermissions.allowedTabs,
          editableTabs: builtPermissions.editableTabs,
          status: newMember.status,
        },
      });

      notify('success', `Đã tạo tài khoản ${cleanName} (${cleanEmail}). ${activationSummary}`);
      return {
        ok: true,
        member: newMember,
        message: `Đã tạo tài khoản thành công. ${activationSummary}`,
      };
    },
    [activeV22Member, v22Members, mode, recordIamAudit, notify],
  );

  const copyMemberPermissionsFromSource = useCallback(
    async (targetUid: string, sourceUid: string) => {
      const source = v22Members.find((m) => m.uid === sourceUid);
      const target = v22Members.find((m) => m.uid === targetUid);
      if (!source || !target) {
        return { ok: false, message: 'Không tìm thấy thành viên nguồn hoặc thành viên đích.' };
      }
      if (source.uid === target.uid) {
        return { ok: false, message: 'Vui lòng chọn một thành viên khác để sao chép bộ quyền.' };
      }
      const patch = buildCopiedPermissionsPatch(source);
      return updateMemberGovernance({
        targetUid: target.uid,
        ...patch,
        reason: `Sao chép bộ quyền từ ${source.displayName} (${source.email})`,
      });
    },
    [v22Members, updateMemberGovernance],
  );

  const resendMemberActivationLink = useCallback(
    async (targetUid: string) => {
      const target = v22Members.find((m) => m.uid === targetUid);
      if (!target) {
        return { ok: false, message: 'Không tìm thấy tài khoản thành viên.' };
      }
      if (mode === 'live') {
        try {
          await sendEmployeeActivationOrResetEmail(target.email);
        } catch (err) {
          const classified = classifyFirebaseGoogleSignInError(err, {
            projectId: FIREBASE_AUTH_RUNTIME_META.projectId,
            authDomain: FIREBASE_AUTH_RUNTIME_META.authDomain,
          });
          notify('error', classified.toastMessage);
          return { ok: false, message: classified.summary };
        }
      }
      await recordIamAudit({
        action: 'member_invited',
        targetType: 'member',
        targetId: target.uid,
        reason: `Gửi lại liên kết kích hoạt tài khoản tới ${target.email}`,
      });
      notify('success', `Đã gửi lại liên kết kích hoạt một lần tới ${target.email}.`);
      return { ok: true, message: `Đã gửi lại liên kết kích hoạt tới ${target.email}.` };
    },
    [v22Members, mode, recordIamAudit, notify],
  );

  const requireMemberPasswordReset = useCallback(
    async (targetUid: string) => {
      const target = v22Members.find((m) => m.uid === targetUid);
      if (!target) {
        return { ok: false, message: 'Không tìm thấy tài khoản thành viên.' };
      }
      if (target.roles.includes('ROOT_ADMIN')) {
        return { ok: false, message: 'Tài khoản Root Admin quản lý mật khẩu trực tiếp qua Google.' };
      }
      const res = await updateMemberGovernance({
        targetUid: target.uid,
        mustChangePassword: true,
        reason: 'Admin yêu cầu đặt lại mật khẩu',
      });
      if (!res.ok) return res;
      if (mode === 'live') {
        try {
          await sendEmployeeActivationOrResetEmail(target.email);
        } catch {
          // flag mustChangePassword is already set
        }
      }
      notify('success', `Đã gửi liên kết đặt lại mật khẩu và bật yêu cầu đổi mật khẩu cho ${target.email}.`);
      return { ok: true, message: `Đã yêu cầu đặt lại mật khẩu cho ${target.email}.` };
    },
    [v22Members, mode, updateMemberGovernance, notify],
  );

  const forceLogoutMemberAllDevices = useCallback(
    async (targetUid: string) => {
      const target = v22Members.find((m) => m.uid === targetUid);
      if (!target) {
        return { ok: false, message: 'Không tìm thấy tài khoản thành viên.' };
      }
      if (target.roles.includes('ROOT_ADMIN')) {
        return { ok: false, message: 'Không thể thu hồi phiên Root Admin từ bảng thành viên.' };
      }
      const res = await updateMemberGovernance({
        targetUid: target.uid,
        forceLogoutAllDevices: true,
        reason: 'Đăng xuất khỏi tất cả thiết bị bởi Quản trị viên',
      });
      if (res.ok) {
        notify('success', `Đã thu hồi toàn bộ phiên đang đăng nhập của ${target.displayName} trên mọi thiết bị.`);
      }
      return res;
    },
    [v22Members, updateMemberGovernance, notify],
  );

  const changeMyPassword = useCallback(
    async (input: {
      currentPassword: string;
      newPassword: string;
      confirmPassword: string;
    }) => {
      const check = validatePersonalPassword(input.newPassword, input.confirmPassword);
      if (!check.ok) {
        notify('error', check.message || 'Mật khẩu mới chưa hợp lệ.');
        return { ok: false, message: check.message || 'Mật khẩu mới chưa hợp lệ.' };
      }
      if (!input.currentPassword.trim()) {
        const msg = 'Vui lòng nhập mật khẩu hiện tại.';
        notify('error', msg);
        return { ok: false, message: msg };
      }
      if (mode === 'live') {
        try {
          await changeCurrentEmployeePassword(input.currentPassword, input.newPassword);
          if (liveAuthIdentity?.uid) {
            try {
              await clearSelfMemberMustChangePassword(liveAuthIdentity.uid);
            } catch {
              // non-blocking if legacy member without workspace_members doc
            }
          }
        } catch (err) {
          const classified = classifyFirebaseGoogleSignInError(err, {
            projectId: FIREBASE_AUTH_RUNTIME_META.projectId,
            authDomain: FIREBASE_AUTH_RUNTIME_META.authDomain,
          });
          notify('error', classified.toastMessage);
          return { ok: false, message: classified.summary };
        }
      } else if (activeV22Member) {
        setDemoState((prev) => ({
          ...prev,
          v22Members: (prev.v22Members ?? buildDemoV22Members()).map((m) =>
            m.uid === activeV22Member.uid
              ? { ...m, mustChangePassword: false, updatedAt: new Date().toISOString() }
              : m,
          ),
        }));
      }
      notify('success', 'Đã đổi mật khẩu cá nhân thành công.');
      return { ok: true, message: 'Đã đổi mật khẩu cá nhân thành công.' };
    },
    [mode, liveAuthIdentity?.uid, activeV22Member, notify],
  );

  // Tự động đăng xuất trên tất cả thiết bị nếu Admin vừa thu hồi phiên (`sessionRevokedAfterMs`)
  useEffect(() => {
    if (mode !== 'live' || !isLiveSignedIn || !activeV22Member) return;
    if (activeV22Member.roles.includes('ROOT_ADMIN')) return;
    if (!isSessionRevokedByTimestamp(liveSessionAuthTimeMs, activeV22Member.sessionRevokedAfterMs)) {
      return;
    }
    void (async () => {
      await signOutGoogleWorkspace();
      setIsLiveSignedIn(false);
      setLiveAuthProvider(null);
      setLiveSessionAuthTimeMs(null);
      setLiveAuthIdentity(null);
      setSheetsTokenAvailable(false);
      setLiveUser(null);
      clearLiveState();
      setAuthNotice({
        tone: 'info',
        title: 'Phiên đăng nhập đã được đăng xuất từ xa',
        message:
          'Quản trị viên vừa thực hiện đăng xuất khỏi tất cả thiết bị hoặc tạm khóa tài khoản của bạn. Vui lòng đăng nhập lại để tiếp tục.',
      });
      notify('info', 'Phiên làm việc đã được đăng xuất theo yêu cầu từ Quản trị viên.');
    })();
  }, [mode, isLiveSignedIn, activeV22Member, liveSessionAuthTimeMs, clearLiveState, notify]);

  const submitAccessRequest = useCallback(
    async (input: {
      fullName: string;
      department: string;
      title: string;
      requestedRole: IamRoleId;
      requestedEntities: string[];
      requestedTabs?: SidebarTabId[];
      requestedActions?: IamActionId[];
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
        requestedModules: (input.requestedTabs ?? []).flatMap(
          (t) => SIDEBAR_TAB_MAP[t]?.mappedModules ?? [],
        ),
        ...(input.requestedTabs && input.requestedTabs.length > 0
          ? { requestedTabs: input.requestedTabs }
          : {}),
        ...(input.requestedActions && input.requestedActions.length > 0
          ? { requestedActions: input.requestedActions }
          : {}),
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

      const existingRequesterMember = v22Members.find((m) => m.uid === reqItem.requesterUid);
      let createdMember: WorkspaceMemberRecord | null = null;
      if (nextStatus === 'APPROVED') {
        const baseMember: WorkspaceMemberRecord = existingRequesterMember
          ? {
              ...existingRequesterMember,
              status: 'ACTIVE',
              roles:
                input.assignedRoles && input.assignedRoles.length > 0
                  ? input.assignedRoles
                  : existingRequesterMember.roles,
              entityScopes:
                input.allEntitiesAllowed === true
                  ? []
                  : input.assignedEntityScopes && input.assignedEntityScopes.length > 0
                    ? Array.from(
                        new Set([...existingRequesterMember.entityScopes, ...input.assignedEntityScopes]),
                      )
                    : existingRequesterMember.entityScopes,
              allEntitiesAllowed:
                input.allEntitiesAllowed !== undefined
                  ? input.allEntitiesAllowed
                  : existingRequesterMember.allEntitiesAllowed,
              canExportData:
                input.canExportData !== undefined
                  ? input.canExportData
                  : existingRequesterMember.canExportData,
              updatedAt: now,
            }
          : {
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
            };

        // Nếu đây là yêu cầu mở khóa tab cụ thể -> tự động mở khóa đúng các tab & quyền đã xin
        let mergedMember = baseMember;
        if (reqItem.requestedTabs && reqItem.requestedTabs.length > 0) {
          const validActions = (reqItem.requestedActions ?? ['view']).filter((a): a is TabGranularActionId =>
            ['view', 'create', 'edit', 'approve', 'reconcile', 'export'].includes(a),
          );
          for (const rawTab of reqItem.requestedTabs) {
            if (rawTab in SIDEBAR_TAB_MAP) {
              const patch = applyTabCheckboxChange({
                member: mergedMember,
                tabId: rawTab as SidebarTabId,
                granted: true,
                granularActions: validActions.length > 0 ? validActions : ['view'],
              });
              mergedMember = { ...mergedMember, ...patch, updatedAt: now };
            }
          }
        }
        createdMember = mergedMember;
      }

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
      const decideApiRes = await apiRequest<{
        updatedRequest?: ApprovalRequestRecord;
        shouldCreateLinkedAction?: boolean;
        shouldAlertOwnerForConfig?: boolean;
      }>('/api/iam/approvals/decide', {
        method: 'POST',
        body: {
          request: target,
          actor: activeV22Member,
          action: input.action,
          reason: input.reason,
          expectedDecisionVersion: target.decisionVersion,
          policies: v22ApprovalPolicies,
        },
        timeoutMs: 15_000,
      });
      if (decideApiRes.ok && decideApiRes.data?.updatedRequest) {
        result = {
          ok: true,
          updatedRequest: decideApiRes.data.updatedRequest,
          shouldCreateLinkedAction: Boolean(decideApiRes.data.shouldCreateLinkedAction),
          shouldAlertOwnerForConfig: Boolean(decideApiRes.data.shouldAlertOwnerForConfig),
        };
      } else if (!decideApiRes.ok && (decideApiRes.backendUnavailable || decideApiRes.status === 0)) {
        result = processApprovalDecision({
          request: target,
          actor: activeV22Member,
          action: input.action,
          reason: input.reason,
          expectedDecisionVersion: target.decisionVersion,
          policies: v22ApprovalPolicies,
        });
      } else {
        result = {
          ok: false,
          code:
            ((!decideApiRes.ok ? decideApiRes.code : undefined) as
              | 'SELF_APPROVAL_FORBIDDEN'
              | 'CONFLICT_ALREADY_DECIDED') || 'INVALID_STATE',
          message:
            (!decideApiRes.ok ? decideApiRes.userMessage : undefined) ||
            'Không thể xử lý quyết định phê duyệt trên máy chủ.',
        };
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

  // ============================================================================
  // CONTRACT CLASSIFICATION, RETAINER & PROJECT MANAGEMENT (P04 + FORECAST)
  // ============================================================================

  const defaultDemoProjectBundle = useMemo(() => buildDemoProjectBundle(), []);

  const projects = useMemo<ProjectRecord[]>(
    () => (mode === 'live' ? liveProjects : demoState.projects ?? defaultDemoProjectBundle.projects),
    [mode, liveProjects, demoState.projects, defaultDemoProjectBundle.projects],
  );

  const projectMemberships = useMemo<ProjectMembership[]>(
    () =>
      mode === 'live'
        ? liveProjectMemberships
        : demoState.projectMemberships ?? defaultDemoProjectBundle.projectMemberships,
    [mode, liveProjectMemberships, demoState.projectMemberships, defaultDemoProjectBundle.projectMemberships],
  );

  const projectMilestones = useMemo<ProjectMilestone[]>(
    () =>
      mode === 'live'
        ? liveProjectMilestones
        : demoState.projectMilestones ?? defaultDemoProjectBundle.projectMilestones,
    [mode, liveProjectMilestones, demoState.projectMilestones, defaultDemoProjectBundle.projectMilestones],
  );

  const projectTasks = useMemo<ProjectTask[]>(
    () =>
      mode === 'live'
        ? liveProjectTasks
        : demoState.projectTasks ?? defaultDemoProjectBundle.projectTasks,
    [mode, liveProjectTasks, demoState.projectTasks, defaultDemoProjectBundle.projectTasks],
  );

  const deadlineChangeRequests = useMemo<DeadlineChangeRequest[]>(
    () =>
      mode === 'live'
        ? liveDeadlineRequests
        : demoState.deadlineChangeRequests ?? defaultDemoProjectBundle.deadlineChangeRequests,
    [mode, liveDeadlineRequests, demoState.deadlineChangeRequests, defaultDemoProjectBundle.deadlineChangeRequests],
  );

  const collectionSchedules = useMemo<ContractCollectionSchedule[]>(
    () =>
      mode === 'live'
        ? liveCollectionSchedules
        : demoState.collectionSchedules ?? defaultDemoProjectBundle.collectionSchedules,
    [mode, liveCollectionSchedules, demoState.collectionSchedules, defaultDemoProjectBundle.collectionSchedules],
  );

  const collectionForecastChanges = useMemo<CollectionForecastChange[]>(
    () =>
      mode === 'live'
        ? liveForecastChanges
        : demoState.collectionForecastChanges ?? defaultDemoProjectBundle.collectionForecastChanges,
    [mode, liveForecastChanges, demoState.collectionForecastChanges, defaultDemoProjectBundle.collectionForecastChanges],
  );

  const projectProgressHistory = useMemo<ProjectProgressHistory[]>(
    () =>
      mode === 'live'
        ? liveProgressHistory
        : demoState.projectProgressHistory ?? defaultDemoProjectBundle.projectProgressHistory,
    [mode, liveProgressHistory, demoState.projectProgressHistory, defaultDemoProjectBundle.projectProgressHistory],
  );

  const contractTypeOverrides = useMemo<ContractTypeOverrideRecord[]>(
    () =>
      mode === 'live'
        ? liveTypeOverrides
        : demoState.contractTypeOverrides ?? defaultDemoProjectBundle.contractTypeOverrides,
    [mode, liveTypeOverrides, demoState.contractTypeOverrides, defaultDemoProjectBundle.contractTypeOverrides],
  );

  const retainerPeriodExceptions = useMemo<RetainerPeriodException[]>(
    () =>
      mode === 'live'
        ? liveRetainerExceptions
        : demoState.retainerPeriodExceptions ?? defaultDemoProjectBundle.retainerPeriodExceptions,
    [mode, liveRetainerExceptions, demoState.retainerPeriodExceptions, defaultDemoProjectBundle.retainerPeriodExceptions],
  );

  const retainerRenewals = useMemo<RetainerRenewalRecord[]>(
    () =>
      mode === 'live'
        ? liveRetainerRenewals
        : demoState.retainerRenewals ?? defaultDemoProjectBundle.retainerRenewals,
    [mode, liveRetainerRenewals, demoState.retainerRenewals, defaultDemoProjectBundle.retainerRenewals],
  );

  // V3.1: KNA_Dau_tu Stock Portfolio State — Live đồng bộ trực tiếp Firestore (stock_transactions, stock_closing_prices, investment_accounts)
  // kết hợp đồng bộ đọc lại khi reload/đăng nhập lại; tuyệt đối cô lập nếu tài khoản không có quyền Đầu tư.
  const [liveStockTransactions, setLiveStockTransactions] = useState<StockTransactionRecord[]>([]);
  const [liveStockClosingPrices, setLiveStockClosingPrices] = useState<StockClosingPriceRecord[]>([]);
  const [liveInvestmentAccounts, setLiveInvestmentAccounts] = useState<InvestmentAccountRecord[]>([]);
  const [livePortfolioSnapshots] = useState<PortfolioHistorySnapshot[]>([]);

  useEffect(() => {
    if (mode !== 'live' || !liveUser || !liveUserActive) {
      setLiveStockTransactions([]);
      setLiveStockClosingPrices([]);
      setLiveInvestmentAccounts([]);
      return;
    }
    const member = liveV22Members.find((m) => m.uid === liveUser.uid) ?? null;
    const isolation = resolveMemberDataIsolation(member);
    if (!isolation.canReadInvestments && liveUser.role !== 'admin') {
      setLiveStockTransactions([]);
      setLiveStockClosingPrices([]);
      setLiveInvestmentAccounts([]);
      return;
    }
    const unsub = subscribeLiveStockPortfolio({
      onStockTransactions: (items) => setLiveStockTransactions(items),
      onStockClosingPrices: (items) => setLiveStockClosingPrices(items),
      onInvestmentAccounts: (items) => setLiveInvestmentAccounts(items),
    });
    return unsub;
  }, [mode, liveUser, liveUserActive, liveV22Members]);

  const stockTransactions = useMemo<StockTransactionRecord[]>(
    () =>
      mode === 'live'
        ? liveStockTransactions
        : demoState.stockTransactions ?? DEMO_STOCK_TRANSACTIONS,
    [mode, liveStockTransactions, demoState.stockTransactions],
  );

  const stockClosingPrices = useMemo<StockClosingPriceRecord[]>(
    () =>
      mode === 'live'
        ? liveStockClosingPrices
        : demoState.stockClosingPrices ?? DEMO_STOCK_CLOSING_PRICES,
    [mode, liveStockClosingPrices, demoState.stockClosingPrices],
  );

  const investmentAccounts = useMemo<InvestmentAccountRecord[]>(
    () =>
      mode === 'live'
        ? liveInvestmentAccounts
        : demoState.investmentAccounts ?? DEMO_INVESTMENT_ACCOUNTS,
    [mode, liveInvestmentAccounts, demoState.investmentAccounts],
  );

  const portfolioHistorySnapshots = useMemo<PortfolioHistorySnapshot[]>(
    () =>
      mode === 'live'
        ? livePortfolioSnapshots
        : demoState.portfolioHistorySnapshots ?? DEMO_PORTFOLIO_HISTORY_SNAPSHOTS,
    [mode, livePortfolioSnapshots, demoState.portfolioHistorySnapshots],
  );

  // Common Fund AI Chat Proposals — Live đồng bộ từ Firestore (`common_fund_proposals`), Demo từ snapshot
  const [liveCommonFundProposals, setLiveCommonFundProposals] = useState<
    CommonFundProposalRecord[]
  >([]);

  useEffect(() => {
    if (mode !== 'live' || !liveUser || !liveUserActive) {
      setLiveCommonFundProposals([]);
      return;
    }
    const member = liveV22Members.find((m) => m.uid === liveUser.uid) ?? null;
    const isolation = resolveMemberDataIsolation(member);
    const canReadAll =
      isolation.canApproveCommonFund ||
      isolation.canReadCommonFund ||
      liveUser.role === 'admin';
    const unsub = subscribeLiveCommonFundProposals({
      canReadAll,
      requesterUid: liveUser.uid,
      onProposals: (items) => setLiveCommonFundProposals(items),
    });
    return unsub;
  }, [mode, liveUser, liveUserActive, liveV22Members]);

  const commonFundProposals = useMemo<CommonFundProposalRecord[]>(() => {
    const raw =
      mode === 'live'
        ? liveCommonFundProposals
        : demoState.commonFundProposals ?? buildDemoCommonFundProposals(DEMO_REFERENCE_DATE);
    const sorted = [...raw].sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
    const isolation = resolveMemberDataIsolation(activeV22Member);
    if (isolation.canApproveCommonFund || isolation.canReadCommonFund) {
      return sorted;
    }
    const uid = activeV22Member?.uid || currentUser.uid;
    const email = normalizeEmail(activeV22Member?.email || currentUser.email);
    return sorted.filter(
      (item) => item.requesterUid === uid || normalizeEmail(item.requesterEmail) === email,
    );
  }, [
    mode,
    liveCommonFundProposals,
    demoState.commonFundProposals,
    activeV22Member,
    currentUser.uid,
    currentUser.email,
  ]);

  const memberInviteRequests = useMemo<MemberInviteRequestByLead[]>(
    () =>
      mode === 'live'
        ? liveMemberInviteRequests
        : demoState.memberInviteRequests ?? defaultDemoProjectBundle.memberInviteRequests,
    [mode, liveMemberInviteRequests, demoState.memberInviteRequests, defaultDemoProjectBundle.memberInviteRequests],
  );

  const projectReminderSettings = useMemo<ProjectReminderSettings>(
    () =>
      mode === 'live'
        ? liveReminderSettings
        : demoState.projectReminderSettings ?? defaultDemoProjectBundle.projectReminderSettings,
    [mode, liveReminderSettings, demoState.projectReminderSettings, defaultDemoProjectBundle.projectReminderSettings],
  );

  const reconciliationOverrides = useMemo<ReconciliationAllocationOverride[]>(
    () =>
      mode === 'live'
        ? liveReconciliationOverrides
        : demoState.reconciliationOverrides ?? [],
    [mode, liveReconciliationOverrides, demoState.reconciliationOverrides],
  );

  const projectForecastInputs = useMemo<ProjectForecastScheduleInput[]>(
    () =>
      collectionSchedules.map((s) => ({
        contractId: s.contractId,
        installmentCode: s.installmentCode,
        effectiveForecastDate: s.effectiveForecastDate,
        leadExpectedCollectionDate: s.leadExpectedCollectionDate,
        originalPaymentDueDate: s.originalPaymentDueDate,
        pendingApproval: Boolean(s.pendingApprovalChangeId),
      })),
    [collectionSchedules],
  );

  const activeFunctionalPermissions = useMemo<FunctionalPermissionCode[]>(
    () => resolveFunctionalPermissions(activeV22Member, projectMemberships),
    [activeV22Member, projectMemberships],
  );

  const isActiveMemberP04Only = useMemo<boolean>(
    () => isP04OnlyMember(activeV22Member, projectMemberships),
    [activeV22Member, projectMemberships],
  );

  const openProjectWorkspace = useCallback(
    (projectId: string, initialTab?: ProjectWorkspaceTabId) => {
      setActiveProjectWorkspace({ projectId, initialTab });
    },
    [],
  );

  const closeProjectWorkspace = useCallback(() => {
    setActiveProjectWorkspace(null);
  }, []);

  const rootAdminUid = useMemo(
    () =>
      v22Members.find((m) => isDesignatedRootAdminEmail(m.email))?.uid ||
      (mode === 'demo' ? 'demo-admin' : liveUser?.uid || 'demo-admin'),
    [v22Members, mode, liveUser?.uid],
  );

  const appendProjectHistory = useCallback(
    async (entry: Omit<ProjectProgressHistory, 'id' | 'workspaceId' | 'actorUid' | 'actorName' | 'createdAt'>) => {
      const full: ProjectProgressHistory = {
        ...entry,
        id: `pph_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        workspaceId: 'kna-main',
        actorUid: activeV22Member?.uid || currentUser.uid,
        actorName: activeV22Member?.displayName || currentUser.displayName,
        createdAt: new Date().toISOString(),
      };
      if (mode === 'live') {
        await appendLiveProjectProgressHistory(full);
      } else {
        setDemoState((prev) => ({
          ...prev,
          projectProgressHistory: [full, ...(prev.projectProgressHistory ?? [])].slice(0, 500),
        }));
      }
    },
    [activeV22Member?.uid, activeV22Member?.displayName, currentUser.uid, currentUser.displayName, mode],
  );

  const classifyContractManually = useCallback(
    async (input: { contractId: string; classifiedAs: 'RETAINER' | 'PROJECT'; reason?: string }) => {
      if (!isSoleSystemAdmin(activeV22Member)) {
        return { ok: false, message: 'Chỉ Admin mới có quyền xác minh phân loại hợp đồng.' };
      }
      const contract = contracts.find((c) => c.id === input.contractId);
      if (!contract) return { ok: false, message: 'Không tìm thấy hợp đồng.' };
      const record: ContractTypeOverrideRecord = {
        contractId: contract.id,
        contractCode: contract.code,
        classifiedAs: input.classifiedAs,
        verifiedByUid: activeV22Member!.uid,
        verifiedByEmail: activeV22Member!.email,
        verifiedAt: new Date().toISOString(),
        reason: input.reason?.trim() || undefined,
      };
      if (mode === 'live') {
        await saveLiveContractTypeOverride(record);
      } else {
        setDemoState((prev) => ({
          ...prev,
          contractTypeOverrides: [
            record,
            ...(prev.contractTypeOverrides ?? []).filter((o) => o.contractId !== contract.id),
          ],
        }));
      }
      await recordIamAudit({
        action: 'permission_override_changed',
        targetType: 'workspace',
        targetId: contract.id,
        entityId: contract.entityId,
        reason: `Admin phân loại hợp đồng ${contract.code} → ${input.classifiedAs}${input.reason ? ` (${input.reason})` : ''}`,
      });
      notify('success', `Đã phân loại ${contract.code} thành ${input.classifiedAs === 'RETAINER' ? 'Tư vấn thường xuyên' : 'Project'}.`);
      return { ok: true, message: 'Phân loại hợp đồng thành công.' };
    },
    [activeV22Member, contracts, mode, recordIamAudit, notify],
  );

  const upsertRetainerPeriodException = useCallback(
    async (input: {
      contractId: string;
      periodMonthKey: string;
      overrideDueDate?: string;
      overrideAmount?: number;
      status: 'active' | 'paused' | 'waived';
      reason: string;
    }) => {
      if (!isSoleSystemAdmin(activeV22Member)) {
        return { ok: false, message: 'Chỉ Admin mới có quyền cập nhật ngoại lệ kỳ thu Tư vấn thường xuyên.' };
      }
      if (!input.reason.trim()) {
        return { ok: false, message: 'Vui lòng nhập lý do điều chỉnh ngoại lệ kỳ thu.' };
      }
      const record: RetainerPeriodException = {
        id: `${input.contractId}__${input.periodMonthKey}`,
        contractId: input.contractId,
        periodMonthKey: input.periodMonthKey,
        overrideDueDate: input.overrideDueDate?.trim() || undefined,
        overrideAmount: typeof input.overrideAmount === 'number' ? input.overrideAmount : undefined,
        status: input.status,
        reason: input.reason.trim(),
        updatedByUid: activeV22Member!.uid,
        updatedByEmail: activeV22Member!.email,
        updatedAt: new Date().toISOString(),
      };
      if (mode === 'live') {
        await saveLiveRetainerPeriodException(record);
      } else {
        setDemoState((prev) => ({
          ...prev,
          retainerPeriodExceptions: [
            record,
            ...(prev.retainerPeriodExceptions ?? []).filter((e) => e.id !== record.id),
          ],
        }));
      }
      notify('success', `Đã lưu ngoại lệ kỳ ${input.periodMonthKey}.`);
      return { ok: true, message: 'Đã lưu ngoại lệ kỳ thu.' };
    },
    [activeV22Member, mode, notify],
  );

  const confirmRetainerRenewal = useCallback(
    async (input: {
      contractId: string;
      renewedEndDate: string;
      renewedPeriodicAmount?: number;
      note?: string;
    }) => {
      if (!isSoleSystemAdmin(activeV22Member)) {
        return { ok: false, message: 'Chỉ Admin mới có quyền xác nhận gia hạn hợp đồng.' };
      }
      if (!isValidCalendarDate(input.renewedEndDate)) {
        return { ok: false, message: 'Ngày hết hạn gia hạn không hợp lệ.' };
      }
      const record: RetainerRenewalRecord = {
        contractId: input.contractId,
        renewedEndDate: input.renewedEndDate,
        renewedPeriodicAmount:
          typeof input.renewedPeriodicAmount === 'number' && input.renewedPeriodicAmount > 0
            ? input.renewedPeriodicAmount
            : undefined,
        note: input.note?.trim() || undefined,
        confirmedByUid: activeV22Member!.uid,
        confirmedByEmail: activeV22Member!.email,
        confirmedAt: new Date().toISOString(),
      };
      if (mode === 'live') {
        await saveLiveRetainerRenewal(record);
      } else {
        setDemoState((prev) => ({
          ...prev,
          retainerRenewals: [
            record,
            ...(prev.retainerRenewals ?? []).filter((r) => r.contractId !== record.contractId),
          ],
        }));
      }
      notify('success', `Đã xác nhận gia hạn hợp đồng đến ${input.renewedEndDate}.`);
      return { ok: true, message: 'Đã xác nhận gia hạn.' };
    },
    [activeV22Member, mode, notify],
  );

  const assignProjectLead = useCallback(
    async (input: {
      contractId: string;
      leadUid: string;
      memberUids?: string[];
      startDate?: string;
      targetDeadline?: string;
      canViewInstallmentAmounts?: boolean;
      canViewContractTotal?: boolean;
      notes?: string;
    }) => {
      if (!canAssignProjectLead(activeV22Member)) {
        return { ok: false, message: 'Chỉ Admin mới được chỉ định Project Lead cho hợp đồng.' };
      }
      const contract = contracts.find((c) => c.id === input.contractId);
      if (!contract) return { ok: false, message: 'Không tìm thấy hợp đồng Project.' };
      const leadMember = v22Members.find((m) => m.uid === input.leadUid && m.status === 'ACTIVE');
      if (!leadMember) {
        return { ok: false, message: 'Thành viên được chọn làm Lead chưa ở trạng thái ACTIVE.' };
      }

      const now = new Date().toISOString();
      const projectId = `proj_${contract.id}`;
      const existing = projects.find((p) => p.id === projectId || p.contractId === contract.id);

      const normClass = classifyContractRecord(contract, undefined, contractTypeOverrides);
      const nextProject: ProjectRecord = {
        id: existing?.id ?? projectId,
        workspaceId: 'kna-main',
        contractId: contract.id,
        contractCode: contract.code,
        contractClass: existing?.contractClass ?? (normClass === 'RETAINER' ? 'RETAINER' : 'PROJECT'),
        entityId: contract.entityId,
        department: contract.department || 'Triển khai',
        customerName: contract.counterparty,
        serviceName: contract.serviceDetail || contract.serviceGroup || contract.title,
        title: contract.title,
        status: existing?.status === 'PLANNING' ? 'IN_PROGRESS' : (existing?.status ?? 'IN_PROGRESS'),
        startDate: input.startDate || existing?.startDate || contract.effectiveDate || referenceDateISO,
        targetDeadline: input.targetDeadline ?? existing?.targetDeadline ?? contract.endDate ?? '',
        leadUid: leadMember.uid,
        leadEmail: leadMember.email,
        leadName: leadMember.displayName,
        leadAcceptanceStatus: 'ACCEPTED',
        invitedLeadUid: leadMember.uid,
        invitedLeadEmail: leadMember.email,
        invitedLeadName: leadMember.displayName,
        leadAcceptedAt: now,
        leadMisassignedReason: undefined,
        isLockedByAdmin: existing?.isLockedByAdmin ?? false,
        forecastUpdatePolicy: existing?.forecastUpdatePolicy ?? DEFAULT_COLLECTION_FORECAST_POLICY,
        clientAcceptanceStatus: existing?.clientAcceptanceStatus ?? 'NOT_STARTED',
        paymentEligibilityStatus: existing?.paymentEligibilityStatus ?? 'NOT_ELIGIBLE',
        driveFolderUrl: existing?.driveFolderUrl ?? contract.folderUrl,
        notes: input.notes !== undefined ? input.notes : existing?.notes,
        createdByUid: existing?.createdByUid ?? activeV22Member!.uid,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
      };

      const leadMembership: ProjectMembership = {
        id: `${nextProject.id}__${leadMember.uid}`,
        workspaceId: 'kna-main',
        projectId: nextProject.id,
        contractId: contract.id,
        uid: leadMember.uid,
        email: leadMember.email,
        displayName: leadMember.displayName,
        role: 'PROJECT_LEAD',
        canViewInstallmentAmounts: Boolean(input.canViewInstallmentAmounts),
        canViewContractTotal: Boolean(input.canViewContractTotal),
        active: true,
        assignedByUid: activeV22Member!.uid,
        assignedByEmail: activeV22Member!.email,
        assignedAt: now,
        updatedAt: now,
      };

      const extraMemberships: ProjectMembership[] = [];
      for (const uid of input.memberUids ?? []) {
        if (uid === leadMember.uid) continue;
        const m = v22Members.find((item) => item.uid === uid && item.status === 'ACTIVE');
        if (!m) continue;
        extraMemberships.push({
          id: `${nextProject.id}__${m.uid}`,
          workspaceId: 'kna-main',
          projectId: nextProject.id,
          contractId: contract.id,
          uid: m.uid,
          email: m.email,
          displayName: m.displayName,
          role: 'PROJECT_ASSIGNEE',
          canViewInstallmentAmounts: false,
          canViewContractTotal: false,
          active: true,
          assignedByUid: activeV22Member!.uid,
          assignedByEmail: activeV22Member!.email,
          assignedAt: now,
          updatedAt: now,
        });
      }

      // Khởi tạo CollectionSchedule cho từng đợt của hợp đồng nếu chưa có
      const newSchedules: ContractCollectionSchedule[] = [];
      for (const inst of contract.installments) {
        const schId = buildCollectionScheduleId(contract.id, inst.code);
        if (!collectionSchedules.some((s) => s.id === schId)) {
          newSchedules.push({
            id: schId,
            workspaceId: 'kna-main',
            projectId: nextProject.id,
            contractId: contract.id,
            contractCode: contract.code,
            entityId: contract.entityId,
            installmentCode: inst.code,
            installmentLabel: inst.label,
            linkType: 'ACCEPTANCE',
            linkedTaskIds: [],
            linkedMilestoneIds: [],
            paymentConditionNote: contract.paymentTermsRule || '',
            originalWorkDeadline: '',
            currentWorkDeadline: '',
            estimatedCompletionDate: '',
            actualCompletionDate: '',
            estimatedAcceptanceDate: '',
            actualAcceptanceDate: '',
            originalPaymentDueDate: inst.dueDate || '',
            leadExpectedCollectionDate: '',
            approvedCollectionDate: '',
            effectiveForecastDate: inst.dueDate || '',
            actualReceiptDate: '',
            clientAcceptanceStatus: 'NOT_STARTED',
            paymentEligibilityStatus: 'NOT_ELIGIBLE',
            certaintyLevel: inst.dueDate ? 'MEDIUM' : 'LOW',
            updatedByUid: activeV22Member!.uid,
            updatedByEmail: activeV22Member!.email,
            updatedAt: now,
          });
        }
      }

      const allNewMems = [leadMembership, ...extraMemberships];

      if (mode === 'live') {
        await saveLiveProject(nextProject);
        await Promise.all(allNewMems.map((m) => saveLiveProjectMembership(m)));
        await Promise.all(newSchedules.map((s) => saveLiveCollectionSchedule(s)));
      } else {
        setDemoState((prev) => {
          const prevProjects = prev.projects ?? defaultDemoProjectBundle.projects;
          const prevMems = prev.projectMemberships ?? defaultDemoProjectBundle.projectMemberships;
          const prevSchedules = prev.collectionSchedules ?? defaultDemoProjectBundle.collectionSchedules;
          const newIds = new Set(allNewMems.map((m) => m.id));
          // Hạ vai trò Lead cũ nếu đổi Lead sang người khác
          const updatedOldMems = prevMems.map((m) =>
            m.projectId === nextProject.id && m.role === 'PROJECT_LEAD' && m.uid !== leadMember.uid
              ? { ...m, role: 'PROJECT_ASSIGNEE' as const, canViewContractTotal: false, canViewInstallmentAmounts: false, updatedAt: now }
              : m,
          );
          return {
            ...prev,
            projects: [nextProject, ...prevProjects.filter((p) => p.id !== nextProject.id)],
            projectMemberships: [
              ...allNewMems,
              ...updatedOldMems.filter((m) => !newIds.has(m.id)),
            ],
            collectionSchedules: [...prevSchedules, ...newSchedules],
          };
        });
      }

      await appendProjectHistory({
        projectId: nextProject.id,
        contractId: contract.id,
        eventType: 'lead_assigned',
        summary: `Admin chỉ định ${leadMember.displayName} làm Project Lead${extraMemberships.length > 0 ? ` cùng ${extraMemberships.length} chuyên viên tham gia` : ''}.`,
      });

      await pushIamNotification({
        recipientUid: leadMember.uid,
        eventType: 'role_changed',
        priority: 'high',
        title: `Bạn được chỉ định làm Lead · ${contract.code}`,
        summary: `Admin đã giao phụ trách dự án ${contract.code} (${contract.counterparty}). Mở "Dự án tôi phụ trách" để tạo công việc và quản lý lịch thu.`,
        targetTab: 'my_projects',
        targetRecordId: nextProject.id,
        requiredModule: 'contracts',
      });

      await recordIamAudit({
        action: 'role_changed',
        targetType: 'member',
        targetId: `${nextProject.id}:${leadMember.uid}`,
        entityId: contract.entityId,
        reason: `Chỉ định Project Lead cho ${contract.code} → ${leadMember.email}`,
      });

      notify('success', `Đã chỉ định ${leadMember.displayName} làm Project Lead của ${contract.code}.`);
      return { ok: true, message: 'Chỉ định Lead thành công.', project: nextProject };
    },
    [
      activeV22Member,
      contracts,
      v22Members,
      projects,
      collectionSchedules,
      referenceDateISO,
      mode,
      defaultDemoProjectBundle,
      appendProjectHistory,
      pushIamNotification,
      recordIamAudit,
      notify,
    ],
  );

  const revokeProjectMembership = useCallback(
    async (input: { projectId: string; targetUid: string; reason?: string }) => {
      if (!isSoleSystemAdmin(activeV22Member)) {
        return { ok: false, message: 'Chỉ Admin mới được thu hồi quyền truy cập Project.' };
      }
      const target = projectMemberships.find(
        (m) => m.projectId === input.projectId && m.uid === input.targetUid && m.active,
      );
      if (!target) return { ok: false, message: 'Không tìm thấy thành viên đang hoạt động trong Project.' };
      const now = new Date().toISOString();
      const updatedMem: ProjectMembership = {
        ...target,
        active: false,
        canViewContractTotal: false,
        canViewInstallmentAmounts: false,
        revokedAt: now,
        revokedByUid: activeV22Member!.uid,
        updatedAt: now,
      };
      const proj = projects.find((p) => p.id === input.projectId);
      const updatedProj =
        proj && proj.leadUid === input.targetUid
          ? { ...proj, leadUid: null, leadEmail: null, leadName: null, updatedAt: now }
          : null;

      if (mode === 'live') {
        await saveLiveProjectMembership(updatedMem);
        if (updatedProj) await saveLiveProject(updatedProj);
      } else {
        setDemoState((prev) => ({
          ...prev,
          projectMemberships: (prev.projectMemberships ?? defaultDemoProjectBundle.projectMemberships).map((m) =>
            m.id === updatedMem.id ? updatedMem : m,
          ),
          projects: updatedProj
            ? (prev.projects ?? defaultDemoProjectBundle.projects).map((p) =>
                p.id === updatedProj.id ? updatedProj : p,
              )
            : prev.projects,
        }));
      }

      if (proj) {
        await appendProjectHistory({
          projectId: proj.id,
          contractId: proj.contractId,
          eventType: 'lead_revoked',
          summary: `Thu hồi vai trò ${target.role === 'PROJECT_LEAD' ? 'Quản lý dự án (Lead)' : 'Chuyên viên thực hiện'} của ${target.displayName} (giữ nguyên toàn bộ lịch sử công việc).${input.reason ? ` Lý do: ${input.reason}` : ''}`,
        });
      }
      notify('info', `Đã thu hồi quyền của ${target.displayName} khỏi dự án. Lịch sử công việc vẫn được bảo toàn.`);
      return { ok: true, message: 'Đã thu hồi quyền khỏi Project.' };
    },
    [activeV22Member, projectMemberships, projects, mode, defaultDemoProjectBundle, appendProjectHistory, notify],
  );

  const toggleProjectAdminLock = useCallback(
    async (projectId: string, locked: boolean, reason?: string) => {
      if (!isSoleSystemAdmin(activeV22Member)) {
        notify('error', 'Chỉ Admin mới được khóa/mở khóa cập nhật Project.');
        return;
      }
      const proj = projects.find((p) => p.id === projectId);
      if (!proj) return;
      const updated: ProjectRecord = { ...proj, isLockedByAdmin: locked, updatedAt: new Date().toISOString() };
      if (mode === 'live') {
        await saveLiveProject(updated);
      } else {
        setDemoState((prev) => ({
          ...prev,
          projects: (prev.projects ?? defaultDemoProjectBundle.projects).map((p) =>
            p.id === updated.id ? updated : p,
          ),
        }));
      }
      await appendProjectHistory({
        projectId: proj.id,
        contractId: proj.contractId,
        eventType: 'admin_lock_changed',
        summary: locked
          ? `Admin đã KHÓA cập nhật dự án.${reason ? ` Lý do: ${reason}` : ''}`
          : 'Admin đã MỞ KHÓA cập nhật dự án.',
      });
      notify('info', locked ? `Đã khóa cập nhật dự án ${proj.contractCode}.` : `Đã mở khóa dự án ${proj.contractCode}.`);
    },
    [activeV22Member, projects, mode, defaultDemoProjectBundle, appendProjectHistory, notify],
  );

  const updateProjectForecastPolicy = useCallback(
    async (projectId: string, policy: CollectionForecastPolicy) => {
      if (!isSoleSystemAdmin(activeV22Member)) {
        notify('error', 'Chỉ Admin mới được thay đổi chính sách cập nhật ngày dự báo thu.');
        return;
      }
      const proj = projects.find((p) => p.id === projectId);
      if (!proj) return;
      const updated: ProjectRecord = { ...proj, forecastUpdatePolicy: policy, updatedAt: new Date().toISOString() };
      if (mode === 'live') {
        await saveLiveProject(updated);
      } else {
        setDemoState((prev) => ({
          ...prev,
          projects: (prev.projects ?? defaultDemoProjectBundle.projects).map((p) =>
            p.id === updated.id ? updated : p,
          ),
        }));
      }
      notify(
        'success',
        policy === 'ADMIN_APPROVAL_REQUIRED'
          ? `Đã bật chế độ Admin duyệt trước khi cập nhật Forecast 13T cho ${proj.contractCode}.`
          : `Đã bật chế độ Lead cập nhật trực tiếp + thông báo Admin cho ${proj.contractCode}.`,
      );
    },
    [activeV22Member, projects, mode, defaultDemoProjectBundle, notify],
  );

  const updateProjectReminderSettings = useCallback(
    (settings: ProjectReminderSettings) => {
      if (!isSoleSystemAdmin(activeV22Member)) {
        notify('error', 'Chỉ Admin mới được cấu hình ngưỡng nhắc việc hệ thống.');
        return;
      }
      const clean: ProjectReminderSettings = {
        upcomingDeadlineDays: Math.max(1, Math.min(30, Number(settings.upcomingDeadlineDays) || 3)),
        unacceptedTaskDays: Math.max(1, Math.min(14, Number(settings.unacceptedTaskDays) || 2)),
        waitingClientDays: Math.max(1, Math.min(30, Number(settings.waitingClientDays) || 5)),
        staleUpdateDays: Math.max(1, Math.min(30, Number(settings.staleUpdateDays) || 4)),
        externalNotificationsEnabled: false,
      };
      if (mode === 'live') {
        setLiveReminderSettings(clean);
      } else {
        setDemoState((prev) => ({ ...prev, projectReminderSettings: clean }));
      }
      notify('success', 'Đã lưu cấu hình ngưỡng nhắc việc tự động.');
    },
    [activeV22Member, mode, notify],
  );

  const updateProjectStatuses = useCallback(
    async (input: {
      projectId: string;
      status?: ProjectStatus;
      clientAcceptanceStatus?: ClientAcceptanceStatus;
      paymentEligibilityStatus?: PaymentEligibilityStatus;
    }) => {
      const proj = projects.find((p) => p.id === input.projectId);
      if (!proj || !canManageProjectTasks(activeV22Member, proj, projectMemberships)) {
        notify('error', 'Chỉ Admin hoặc Project Lead của dự án mới được cập nhật trạng thái.');
        return;
      }
      const updated: ProjectRecord = {
        ...proj,
        status: input.status ?? proj.status,
        clientAcceptanceStatus: input.clientAcceptanceStatus ?? proj.clientAcceptanceStatus,
        paymentEligibilityStatus: input.paymentEligibilityStatus ?? proj.paymentEligibilityStatus,
        updatedAt: new Date().toISOString(),
      };
      if (mode === 'live') {
        await saveLiveProject(updated);
      } else {
        setDemoState((prev) => ({
          ...prev,
          projects: (prev.projects ?? defaultDemoProjectBundle.projects).map((p) =>
            p.id === updated.id ? updated : p,
          ),
        }));
      }
      if (
        !isSoleSystemAdmin(activeV22Member) &&
        (input.status === 'ON_HOLD' ||
          input.status === 'WAITING_ACCEPTANCE' ||
          input.paymentEligibilityStatus === 'ELIGIBLE') &&
        shouldNotifyAdminForProjectEvent(
          input.paymentEligibilityStatus === 'ELIGIBLE'
            ? 'payment_eligible'
            : input.status === 'ON_HOLD'
              ? 'project_on_hold'
              : 'project_waiting_acceptance',
        )
      ) {
        await pushIamNotification({
          recipientUid: rootAdminUid,
          eventType: 'data_quality_alert',
          priority: 'medium',
          title: `Cập nhật trạng thái Project ${proj.contractCode}`,
          summary: `${activeV22Member?.displayName} cập nhật trạng thái: ${updated.status} · Nghiệm thu: ${updated.clientAcceptanceStatus} · Đủ ĐK thu: ${updated.paymentEligibilityStatus}.`,
          targetTab: 'project_control',
          targetRecordId: proj.id,
          requiredModule: 'contracts',
        });
      }
      notify('success', `Đã cập nhật trạng thái dự án ${proj.contractCode}.`);
    },
    [
      projects,
      activeV22Member,
      projectMemberships,
      mode,
      defaultDemoProjectBundle,
      rootAdminUid,
      pushIamNotification,
      notify,
    ],
  );

  const requestMemberInviteFromLead = useCallback(
    async (input: {
      projectId: string;
      requestedEmail: string;
      requestedFullName?: string;
      reason: string;
    }) => {
      const proj = projects.find((p) => p.id === input.projectId);
      if (!proj || !canManageProjectTasks(activeV22Member, proj, projectMemberships)) {
        return { ok: false, message: 'Chỉ Project Lead của hợp đồng mới được gửi đề nghị mời thành viên.' };
      }
      const cleanEmail = normalizeEmail(input.requestedEmail);
      if (!cleanEmail || !cleanEmail.includes('@')) {
        return { ok: false, message: 'Email thành viên không hợp lệ.' };
      }
      const cleanReason = input.reason.trim();
      if (cleanReason.length < 3) {
        return { ok: false, message: 'Vui lòng nhập nội dung đề xuất mời thành viên.' };
      }
      const reqRecord: MemberInviteRequestByLead = {
        id: `mir_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        workspaceId: 'kna-main',
        projectId: proj.id,
        contractCode: proj.contractCode,
        requestedEmail: cleanEmail,
        requestedFullName: input.requestedFullName?.trim() || cleanEmail.split('@')[0],
        requestedRoleInProject: 'PROJECT_ASSIGNEE',
        reason: cleanReason,
        requestedByUid: activeV22Member!.uid,
        requestedByEmail: activeV22Member!.email,
        requestedByName: activeV22Member!.displayName,
        status: 'PENDING',
        createdAt: new Date().toISOString(),
      };
      if (mode === 'live') {
        await saveLiveMemberInviteRequest(reqRecord);
      } else {
        setDemoState((prev) => ({
          ...prev,
          memberInviteRequests: [reqRecord, ...(prev.memberInviteRequests ?? defaultDemoProjectBundle.memberInviteRequests)],
        }));
      }
      if (shouldNotifyAdminForProjectEvent('invite_request')) {
        await pushIamNotification({
          recipientUid: rootAdminUid,
          eventType: 'access_request_submitted',
          priority: 'medium',
          title: `Lead đề nghị mời thành viên · ${proj.contractCode}`,
          summary: `${activeV22Member!.displayName} đề nghị mời ${cleanEmail} tham gia hợp đồng ${proj.contractCode}: "${cleanReason}".`,
          targetTab: 'approvals',
          targetRecordId: reqRecord.id,
          requiredModule: 'user_management',
        });
      }
      notify('success', `Đã gửi đề nghị mời ${cleanEmail} tới hộp Phê duyệt của Admin.`);
      return { ok: true, message: 'Đã gửi đề nghị mời thành viên lên Admin.' };
    },
    [projects, activeV22Member, projectMemberships, mode, defaultDemoProjectBundle, rootAdminUid, pushIamNotification, notify],
  );

  const reviewMemberInviteRequest = useCallback(
    async (input: { requestId: string; decision: 'APPROVED' | 'REJECTED'; reviewNote?: string }) => {
      if (!isSoleSystemAdmin(activeV22Member)) {
        return { ok: false, message: 'Chỉ Admin mới có quyền duyệt đề nghị mời thành viên.' };
      }
      const reqItem = memberInviteRequests.find((r) => r.id === input.requestId);
      if (!reqItem) return { ok: false, message: 'Không tìm thấy yêu cầu mời thành viên.' };
      const updated: MemberInviteRequestByLead = {
        ...reqItem,
        status: input.decision,
        reviewedByUid: activeV22Member!.uid,
        reviewedAt: new Date().toISOString(),
        reviewNote: input.reviewNote?.trim() || undefined,
      };
      if (mode === 'live') {
        await saveLiveMemberInviteRequest(updated);
      } else {
        setDemoState((prev) => ({
          ...prev,
          memberInviteRequests: (prev.memberInviteRequests ?? defaultDemoProjectBundle.memberInviteRequests).map((r) =>
            r.id === updated.id ? updated : r,
          ),
        }));
      }
      notify(
        'success',
        input.decision === 'APPROVED'
          ? `Đã chấp thuận đề nghị mời ${reqItem.requestedEmail}. Hãy tạo lời mời tài khoản và phân quyền tại Quản trị hệ thống.`
          : `Đã từ chối đề nghị mời ${reqItem.requestedEmail}.`,
      );
      return { ok: true, message: 'Đã xử lý đề nghị mời thành viên.' };
    },
    [activeV22Member, memberInviteRequests, mode, defaultDemoProjectBundle, notify],
  );

  // V3.0 Section 4: Chị X (Lead được mời) bấm "Nhận phụ trách" -> tự động mở màn hình Lập nhóm & Giao việc
  const acceptContractLeadInvite = useCallback(
    async (projectId: string) => {
      if (!activeV22Member) return { ok: false, message: 'Chưa xác thực tài khoản.' };
      const proj = projects.find((p) => p.id === projectId);
      if (!proj) return { ok: false, message: 'Không tìm thấy hợp đồng chờ tiếp nhận.' };
      const res = acceptContractLeadInvitation({
        actor: activeV22Member,
        project: proj,
      });
      if (!res.ok) {
        notify('error', res.message);
        return { ok: false, message: res.message };
      }

      // Khởi tạo lịch thu cho từng đợt của hợp đồng nếu chưa có
      const contract = contracts.find((c) => c.id === proj.contractId);
      const now = res.updatedProject.updatedAt;
      const newSchedules: ContractCollectionSchedule[] = [];
      if (contract) {
        for (const inst of contract.installments) {
          const schId = buildCollectionScheduleId(contract.id, inst.code);
          if (!collectionSchedules.some((s) => s.id === schId)) {
            newSchedules.push({
              id: schId,
              workspaceId: 'kna-main',
              projectId: proj.id,
              contractId: contract.id,
              contractCode: contract.code,
              entityId: contract.entityId,
              installmentCode: inst.code,
              installmentLabel: inst.label,
              linkType: 'ACCEPTANCE',
              linkedTaskIds: [],
              linkedMilestoneIds: [],
              paymentConditionNote: contract.paymentTermsRule || '',
              originalWorkDeadline: '',
              currentWorkDeadline: '',
              estimatedCompletionDate: '',
              actualCompletionDate: '',
              estimatedAcceptanceDate: '',
              actualAcceptanceDate: '',
              originalPaymentDueDate: inst.dueDate || '',
              leadExpectedCollectionDate: '',
              approvedCollectionDate: '',
              effectiveForecastDate: inst.dueDate || '',
              actualReceiptDate: '',
              clientAcceptanceStatus: 'NOT_STARTED',
              paymentEligibilityStatus: 'NOT_ELIGIBLE',
              certaintyLevel: inst.dueDate ? 'MEDIUM' : 'LOW',
              updatedByUid: activeV22Member.uid,
              updatedByEmail: activeV22Member.email,
              updatedAt: now,
            });
          }
        }
      }

      if (mode === 'live') {
        await saveLiveProject(res.updatedProject);
        await saveLiveProjectMembership(res.leadMembership);
        if (newSchedules.length > 0) {
          await Promise.all(newSchedules.map((s) => saveLiveCollectionSchedule(s)));
        }
      } else {
        setDemoState((prev) => {
          const prevProjects = prev.projects ?? defaultDemoProjectBundle.projects;
          const prevMems = prev.projectMemberships ?? defaultDemoProjectBundle.projectMemberships;
          const prevSchedules = prev.collectionSchedules ?? defaultDemoProjectBundle.collectionSchedules;
          return {
            ...prev,
            projects: prevProjects.map((p) => (p.id === res.updatedProject.id ? res.updatedProject : p)),
            projectMemberships: [
              res.leadMembership,
              ...prevMems.filter((m) => m.id !== res.leadMembership.id),
            ],
            collectionSchedules: [...prevSchedules, ...newSchedules],
          };
        });
      }

      await appendProjectHistory({
        projectId: proj.id,
        contractId: proj.contractId,
        eventType: 'lead_accepted',
        summary: `${activeV22Member.displayName} đã xác nhận Nhận phụ trách (Lead) hợp đồng ${proj.contractCode}.`,
      });

      await pushIamNotification({
        recipientUid: rootAdminUid,
        eventType: 'role_changed',
        priority: 'medium',
        title: `Lead đã nhận phụ trách · ${proj.contractCode}`,
        summary: `${activeV22Member.displayName} đã xác nhận nhận Lead cho ${proj.contractCode} (${proj.customerName}) và chuyển sang bước Lập nhóm & Giao việc.`,
        targetTab: 'project_control',
        targetRecordId: proj.id,
        requiredModule: 'contracts',
      });

      notify('success', `Bạn đã nhận phụ trách ${proj.contractCode}. Hãy lập nhóm chuyên viên và giao việc ngay!`);
      // Tự động mở màn hình Lập nhóm & Giao việc
      openProjectWorkspace(proj.id, 'overview');
      return { ok: true, message: 'Đã nhận phụ trách hợp đồng.', project: res.updatedProject };
    },
    [
      activeV22Member,
      projects,
      contracts,
      collectionSchedules,
      mode,
      defaultDemoProjectBundle,
      appendProjectHistory,
      pushIamNotification,
      rootAdminUid,
      notify,
      openProjectWorkspace,
    ],
  );

  // V3.0 Section 4: Chị X bấm "Báo giao nhầm" -> chuyển về Admin xác nhận lại Lead
  const reportMisassignedContractLead = useCallback(
    async (input: { projectId: string; reason: string }) => {
      if (!activeV22Member) return { ok: false, message: 'Chưa xác thực tài khoản.' };
      const proj = projects.find((p) => p.id === input.projectId);
      if (!proj) return { ok: false, message: 'Không tìm thấy hợp đồng.' };
      const res = reportContractLeadMisassigned({
        actor: activeV22Member,
        project: proj,
        reason: input.reason,
      });
      if (!res.ok) {
        notify('error', res.message);
        return { ok: false, message: res.message };
      }

      if (mode === 'live') {
        await saveLiveProject(res.updatedProject);
      } else {
        setDemoState((prev) => ({
          ...prev,
          projects: (prev.projects ?? defaultDemoProjectBundle.projects).map((p) =>
            p.id === res.updatedProject.id ? res.updatedProject : p,
          ),
        }));
      }

      await appendProjectHistory({
        projectId: proj.id,
        contractId: proj.contractId,
        eventType: 'lead_misassigned_reported',
        summary: `${activeV22Member.displayName} báo giao nhầm hợp đồng ${proj.contractCode}. Lý do: ${input.reason.trim()}`,
      });

      await pushIamNotification({
        recipientUid: rootAdminUid,
        eventType: 'data_quality_alert',
        priority: 'high',
        title: `Báo giao nhầm Lead · ${proj.contractCode}`,
        summary: `${activeV22Member.displayName} báo giao nhầm hợp đồng ${proj.contractCode} (${proj.customerName}): "${input.reason.trim()}". Vui lòng xác nhận lại Lead tại Phê duyệt.`,
        targetTab: 'approvals',
        targetRecordId: proj.id,
        requiredModule: 'contracts',
      });

      notify('info', `Đã gửi phản hồi báo giao nhầm ${proj.contractCode} tới Admin để xác nhận lại Lead.`);
      return { ok: true, message: 'Đã báo giao nhầm tới Admin.' };
    },
    [
      activeV22Member,
      projects,
      mode,
      defaultDemoProjectBundle,
      appendProjectHistory,
      pushIamNotification,
      rootAdminUid,
      notify,
    ],
  );

  // V3.0 Section 5: Lead tìm kiếm & chọn nhiều thành viên đã có tài khoản -> chỉ thêm vai trò PROJECT_ASSIGNEE (không cấp quyền hệ thống / tài chính)
  const addProjectTeamMembersByLead = useCallback(
    async (input: {
      projectId: string;
      additions: Array<{ uid: string; workScopeNote?: string }>;
    }) => {
      if (!activeV22Member) return { ok: false, message: 'Chưa xác thực tài khoản.' };
      const proj = projects.find((p) => p.id === input.projectId);
      if (!proj) return { ok: false, message: 'Không tìm thấy hợp đồng.' };

      const built = buildLeadAddedAssigneeMemberships({
        actor: activeV22Member,
        project: proj,
        existingMemberships: projectMemberships,
        workspaceMembers: v22Members,
        additions: input.additions,
      });
      if (!built.ok) {
        notify('error', built.message);
        return { ok: false, message: built.message };
      }

      if (mode === 'live') {
        await Promise.all(built.createdOrUpdated.map((m) => saveLiveProjectMembership(m)));
      } else {
        const addedIds = new Set(built.createdOrUpdated.map((m) => m.id));
        setDemoState((prev) => {
          const prevMems = prev.projectMemberships ?? defaultDemoProjectBundle.projectMemberships;
          return {
            ...prev,
            projectMemberships: [
              ...built.createdOrUpdated,
              ...prevMems.filter((m) => !addedIds.has(m.id)),
            ],
          };
        });
      }

      const names = built.createdOrUpdated.map((m) => m.displayName).join(', ');
      await appendProjectHistory({
        projectId: proj.id,
        contractId: proj.contractId,
        eventType: 'member_added',
        summary: `${activeV22Member.displayName} thêm ${built.createdOrUpdated.length} chuyên viên vào nhóm (${names}).`,
      });

      for (const mem of built.createdOrUpdated) {
        await pushIamNotification({
          recipientUid: mem.uid,
          eventType: 'member_invited',
          priority: 'medium',
          title: `Bạn được thêm vào nhóm triển khai · ${proj.contractCode}`,
          summary: `${activeV22Member.displayName} đã thêm bạn làm chuyên viên của ${proj.contractCode} (${proj.customerName})${mem.workScopeNote ? ` · Phụ trách: ${mem.workScopeNote}` : ''}.`,
          targetTab: 'my_projects',
          targetRecordId: proj.id,
          requiredModule: 'contracts',
        });
      }

      notify('success', `Đã thêm ${built.createdOrUpdated.length} chuyên viên vào nhóm triển khai ${proj.contractCode}.`);
      return {
        ok: true,
        message: `Đã thêm ${built.createdOrUpdated.length} thành viên.`,
        addedCount: built.createdOrUpdated.length,
      };
    },
    [
      activeV22Member,
      projects,
      projectMemberships,
      v22Members,
      mode,
      defaultDemoProjectBundle,
      appendProjectHistory,
      pushIamNotification,
      notify,
    ],
  );

  // V3.0 Section 6: Giao nhiều việc cùng lúc (Batch Table Assignment)
  const createProjectTasksBatch = useCallback(
    async (input: {
      projectId: string;
      items: Array<{
        title: string;
        assigneeUid: string;
        deadline: string;
        deliverables?: string;
        installmentCode?: string;
        priority?: TaskPriority;
        weight?: number;
        collaboratorUids?: string[];
      }>;
    }) => {
      if (!activeV22Member) return { ok: false, message: 'Chưa xác thực tài khoản.' };
      const proj = projects.find((p) => p.id === input.projectId);
      if (!proj) return { ok: false, message: 'Không tìm thấy hợp đồng.' };
      if (!canManageProjectTasks(activeV22Member, proj, projectMemberships)) {
        return { ok: false, message: 'Chỉ Admin hoặc Lead phụ trách hợp đồng này mới được giao việc.' };
      }
      const validRows = input.items.filter(
        (r) => r.title.trim() && r.assigneeUid && isValidCalendarDate(r.deadline),
      );
      if (validRows.length === 0) {
        return { ok: false, message: 'Chưa có dòng công việc hợp lệ nào (cần Tên việc, Người thực hiện và Deadline).' };
      }

      const now = new Date().toISOString();
      const createdTasks: ProjectTask[] = [];
      const newAutoMemberships: ProjectMembership[] = [];
      const simulatedContractTasks = projectTasks.filter((t) => t.contractId === proj.contractId);

      for (let i = 0; i < validRows.length; i += 1) {
        const row = validRows[i];
        const assignee = v22Members.find((m) => m.uid === row.assigneeUid && m.status === 'ACTIVE');
        if (!assignee) continue;
        const displayCode = generateTaskDisplayCode(proj.contractCode, [
          ...simulatedContractTasks,
          ...createdTasks,
        ]);
        const newTask: ProjectTask = {
          id: `task_${Date.now().toString(36)}_${i}_${Math.random().toString(36).slice(2, 5)}`,
          displayCode,
          workspaceId: 'kna-main',
          projectId: proj.id,
          contractId: proj.contractId,
          contractCode: proj.contractCode,
          installmentCode: row.installmentCode || undefined,
          dependencyTaskIds: [],
          title: row.title.trim(),
          assigneeUid: assignee.uid,
          assigneeName: assignee.displayName,
          assigneeEmail: assignee.email,
          collaboratorUids: (row.collaboratorUids ?? []).filter((u) => u !== assignee.uid),
          priority: row.priority || 'NORMAL',
          status: 'ASSIGNED',
          weight: typeof row.weight === 'number' && row.weight > 0 ? row.weight : 1,
          startDate: referenceDateISO,
          originalWorkDeadline: row.deadline,
          currentWorkDeadline: row.deadline,
          assignedAt: now,
          progressPct: 0,
          brief: sanitizeTaskBrief({
            objective: row.title.trim(),
            scope: '',
            deliverables: row.deliverables?.trim() || '',
            referenceLinks: [],
            leadNotes: '',
          }),
          checklist: [],
          subtasks: [],
          deliverables: [],
          comments: [],
          deadlineHistory: [],
          archived: false,
          createdByUid: activeV22Member.uid,
          createdAt: now,
          updatedAt: now,
        };
        createdTasks.push(newTask);

        const hasExistingMem =
          projectMemberships.some((m) => m.projectId === proj.id && m.uid === assignee.uid && m.active) ||
          newAutoMemberships.some((m) => m.uid === assignee.uid);
        if (!hasExistingMem) {
          newAutoMemberships.push({
            id: `${proj.id}__${assignee.uid}`,
            workspaceId: 'kna-main',
            projectId: proj.id,
            contractId: proj.contractId,
            uid: assignee.uid,
            email: assignee.email,
            displayName: assignee.displayName,
            role: 'PROJECT_ASSIGNEE',
            canViewInstallmentAmounts: false,
            canViewContractTotal: false,
            active: true,
            assignedByUid: activeV22Member.uid,
            assignedByEmail: activeV22Member.email,
            assignedAt: now,
            updatedAt: now,
          });
        }
      }

      if (createdTasks.length === 0) {
        return { ok: false, message: 'Không có người thực hiện hợp lệ để giao việc.' };
      }

      if (mode === 'live') {
        await Promise.all(createdTasks.map((t) => saveLiveProjectTask(t)));
        await Promise.all(newAutoMemberships.map((m) => saveLiveProjectMembership(m)));
      } else {
        const autoIds = new Set(newAutoMemberships.map((m) => m.id));
        setDemoState((prev) => ({
          ...prev,
          projectTasks: [
            ...createdTasks,
            ...(prev.projectTasks ?? defaultDemoProjectBundle.projectTasks),
          ],
          projectMemberships:
            newAutoMemberships.length > 0
              ? [
                  ...newAutoMemberships,
                  ...(prev.projectMemberships ?? defaultDemoProjectBundle.projectMemberships).filter(
                    (m) => !autoIds.has(m.id),
                  ),
                ]
              : prev.projectMemberships,
        }));
      }

      await appendProjectHistory({
        projectId: proj.id,
        contractId: proj.contractId,
        eventType: 'tasks_batch_created',
        summary: `${activeV22Member.displayName} giao hàng loạt ${createdTasks.length} công việc mới.`,
      });

      // Thông báo in-app cho từng chuyên viên được giao việc
      const byAssignee = new Map<string, ProjectTask[]>();
      for (const t of createdTasks) {
        const list = byAssignee.get(t.assigneeUid) ?? [];
        list.push(t);
        byAssignee.set(t.assigneeUid, list);
      }
      for (const [assigneeUid, list] of byAssignee.entries()) {
        await pushIamNotification({
          recipientUid: assigneeUid,
          eventType: 'member_invited',
          priority: 'medium',
          title: `Bạn có ${list.length} công việc mới · ${proj.contractCode}`,
          summary: `${activeV22Member.displayName} vừa giao: ${list.map((t) => `${t.displayCode} (${t.title})`).join('; ')}.`,
          targetTab: 'my_tasks',
          targetRecordId: list[0].id,
          requiredModule: 'contracts',
        });
      }

      notify('success', `Đã giao thành công ${createdTasks.length} công việc trong ${proj.contractCode}.`);
      return {
        ok: true,
        message: `Đã giao ${createdTasks.length} công việc.`,
        createdCount: createdTasks.length,
      };
    },
    [
      activeV22Member,
      projects,
      projectMemberships,
      projectTasks,
      v22Members,
      referenceDateISO,
      mode,
      defaultDemoProjectBundle,
      appendProjectHistory,
      pushIamNotification,
      notify,
    ],
  );

  // V3.0 Section 8: Tính tác động đề xuất đổi ngày dự kiến thu đến số dư thấp nhất 13 tuần
  const getForecastChangeMinBalanceImpact = useCallback(
    (change: CollectionForecastChange): ForecastChangeMinBalanceImpact =>
      computeForecastChangeMinBalanceImpact({
        change,
        openingBalanceAmount: workspace.openingBalanceAmount,
        openingBalanceDate: workspace.openingBalanceDate,
        startDateISO: cutoffDateISO,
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
        investments,
        investmentCashflows,
      }),
    [
      workspace.openingBalanceAmount,
      workspace.openingBalanceDate,
      cutoffDateISO,
      contracts,
      expenses,
      transactions,
      receiptAllocations,
      bankAccounts,
      referenceDateISO,
      overdueAssessments,
      collectionSchedules,
      reconciliationOverrides,
      investments,
      investmentCashflows,
    ],
  );

  const createProjectTask = useCallback(
    async (input: {
      projectId: string;
      title: string;
      assigneeUid: string;
      collaboratorUids?: string[];
      priority: TaskPriority;
      startDate: string;
      deadline: string;
      weight?: number;
      milestoneId?: string;
      installmentCode?: string;
      dependencyTaskIds?: string[];
      brief: TaskBrief;
      checklistLabels?: string[];
    }) => {
      const proj = projects.find((p) => p.id === input.projectId);
      if (!proj) return { ok: false, message: 'Không tìm thấy dự án.' };
      if (!canManageProjectTasks(activeV22Member, proj, projectMemberships)) {
        return { ok: false, message: 'Chỉ Admin hoặc Project Lead của dự án mới được tạo và giao việc.' };
      }
      if (!input.title.trim()) return { ok: false, message: 'Vui lòng nhập tên công việc.' };
      if (!isValidCalendarDate(input.deadline)) {
        return { ok: false, message: 'Deadline hoàn thành không hợp lệ.' };
      }
      const assigneeMember = v22Members.find((m) => m.uid === input.assigneeUid && m.status === 'ACTIVE');
      if (!assigneeMember) {
        return { ok: false, message: 'Người nhận việc chưa tồn tại hoặc không ở trạng thái ACTIVE.' };
      }

      const now = new Date().toISOString();
      const contractTasks = projectTasks.filter((t) => t.contractId === proj.contractId);
      const displayCode = generateTaskDisplayCode(proj.contractCode, contractTasks);
      const cleanBrief = sanitizeTaskBrief(input.brief);
      const checklist: TaskChecklistItem[] = (input.checklistLabels ?? [])
        .map((label, idx) => ({
          id: `ck_${Date.now().toString(36)}_${idx}`,
          label: label.trim(),
          completed: false,
        }))
        .filter((item) => item.label.length > 0);

      const newTask: ProjectTask = {
        id: `task_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        displayCode,
        workspaceId: 'kna-main',
        projectId: proj.id,
        contractId: proj.contractId,
        contractCode: proj.contractCode,
        milestoneId: input.milestoneId || undefined,
        installmentCode: input.installmentCode || undefined,
        dependencyTaskIds: input.dependencyTaskIds ?? [],
        title: input.title.trim(),
        assigneeUid: assigneeMember.uid,
        assigneeName: assigneeMember.displayName,
        assigneeEmail: assigneeMember.email,
        collaboratorUids: (input.collaboratorUids ?? []).filter((u) => u !== assigneeMember.uid),
        priority: input.priority,
        status: 'ASSIGNED',
        weight: typeof input.weight === 'number' && input.weight > 0 ? input.weight : 1,
        startDate: isValidCalendarDate(input.startDate) ? input.startDate : referenceDateISO,
        originalWorkDeadline: input.deadline,
        currentWorkDeadline: input.deadline,
        assignedAt: now,
        progressPct: 0,
        brief: cleanBrief,
        checklist,
        subtasks: [],
        deliverables: [],
        comments: [],
        deadlineHistory: [],
        archived: false,
        createdByUid: activeV22Member!.uid,
        createdAt: now,
        updatedAt: now,
      };

      // Tự động cấp quyền PROJECT_ASSIGNEE trên đúng project nếu người nhận việc chưa nằm trong project_memberships
      const existingMem = projectMemberships.find(
        (m) => m.projectId === proj.id && m.uid === assigneeMember.uid && m.active,
      );
      const autoMembership: ProjectMembership | null = existingMem
        ? null
        : {
            id: `${proj.id}__${assigneeMember.uid}`,
            workspaceId: 'kna-main',
            projectId: proj.id,
            contractId: proj.contractId,
            uid: assigneeMember.uid,
            email: assigneeMember.email,
            displayName: assigneeMember.displayName,
            role: 'PROJECT_ASSIGNEE',
            canViewInstallmentAmounts: false,
            canViewContractTotal: false,
            active: true,
            assignedByUid: activeV22Member!.uid,
            assignedByEmail: activeV22Member!.email,
            assignedAt: now,
            updatedAt: now,
          };

      if (mode === 'live') {
        await saveLiveProjectTask(newTask);
        if (autoMembership) await saveLiveProjectMembership(autoMembership);
      } else {
        setDemoState((prev) => ({
          ...prev,
          projectTasks: [newTask, ...(prev.projectTasks ?? defaultDemoProjectBundle.projectTasks)],
          projectMemberships: autoMembership
            ? [
                autoMembership,
                ...(prev.projectMemberships ?? defaultDemoProjectBundle.projectMemberships).filter(
                  (m) => m.id !== autoMembership.id,
                ),
              ]
            : prev.projectMemberships,
        }));
      }

      await appendProjectHistory({
        projectId: proj.id,
        contractId: proj.contractId,
        eventType: 'task_created',
        targetId: newTask.id,
        summary: `Giao việc ${displayCode}: "${newTask.title}" cho ${assigneeMember.displayName} (hạn ${newTask.currentWorkDeadline}).`,
      });

      await pushIamNotification({
        recipientUid: assigneeMember.uid,
        eventType: 'member_invited',
        priority: input.priority === 'URGENT' || input.priority === 'HIGH' ? 'high' : 'medium',
        title: `Công việc mới: ${displayCode}`,
        summary: `${activeV22Member!.displayName} giao bạn thực hiện "${newTask.title}" (hạn ${newTask.currentWorkDeadline}).`,
        targetTab: 'my_tasks',
        targetRecordId: newTask.id,
        requiredModule: 'contracts',
      });

      notify('success', `Đã giao việc ${displayCode} cho ${assigneeMember.displayName}.`);
      return { ok: true, message: 'Giao việc thành công.', task: newTask };
    },
    [
      projects,
      activeV22Member,
      projectMemberships,
      v22Members,
      projectTasks,
      referenceDateISO,
      mode,
      defaultDemoProjectBundle,
      appendProjectHistory,
      pushIamNotification,
      notify,
    ],
  );

  const duplicateProjectTask = useCallback(
    async (taskId: string) => {
      const src = projectTasks.find((t) => t.id === taskId);
      if (!src) return { ok: false, message: 'Không tìm thấy công việc gốc.' };
      return createProjectTask({
        projectId: src.projectId,
        title: `${src.title} (Bản sao)`,
        assigneeUid: src.assigneeUid,
        collaboratorUids: src.collaboratorUids,
        priority: src.priority,
        startDate: src.startDate,
        deadline: src.currentWorkDeadline,
        weight: src.weight,
        milestoneId: src.milestoneId,
        installmentCode: src.installmentCode,
        dependencyTaskIds: src.dependencyTaskIds,
        brief: src.brief,
        checklistLabels: src.checklist.map((c) => c.label),
      });
    },
    [projectTasks, createProjectTask],
  );

  const updateProjectTask = useCallback(
    async (input: {
      taskId: string;
      title?: string;
      assigneeUid?: string;
      priority?: TaskPriority;
      weight?: number;
      brief?: TaskBrief;
      progressPct?: number;
      blockerNote?: string;
      archived?: boolean;
      installmentCode?: string;
      subtasks?: ProjectTask['subtasks'];
    }) => {
      const task = projectTasks.find((t) => t.id === input.taskId);
      if (!task) return { ok: false, message: 'Không tìm thấy công việc.' };
      const proj = projects.find((p) => p.id === task.projectId);
      if (!proj) return { ok: false, message: 'Không tìm thấy dự án.' };

      const isManager = canManageProjectTasks(activeV22Member, proj, projectMemberships);
      const isTaskOwner =
        activeV22Member &&
        (task.assigneeUid === activeV22Member.uid ||
          task.collaboratorUids.includes(activeV22Member.uid));

      if (!isManager && !isTaskOwner) {
        return { ok: false, message: 'Bạn không có quyền chỉnh sửa công việc này.' };
      }

      // Chuyên viên chỉ được cập nhật progressPct, blockerNote, subtasks; KHÔNG đổi title/assignee/brief/archived
      const now = new Date().toISOString();
      let nextAssigneeName = task.assigneeName;
      let nextAssigneeEmail = task.assigneeEmail;
      let nextAssigneeUid = task.assigneeUid;

      if (isManager && input.assigneeUid && input.assigneeUid !== task.assigneeUid) {
        const nextMem = v22Members.find((m) => m.uid === input.assigneeUid && m.status === 'ACTIVE');
        if (nextMem) {
          nextAssigneeUid = nextMem.uid;
          nextAssigneeName = nextMem.displayName;
          nextAssigneeEmail = nextMem.email;
        }
      }

      const updated: ProjectTask = {
        ...task,
        title: isManager && input.title !== undefined ? input.title.trim() || task.title : task.title,
        assigneeUid: nextAssigneeUid,
        assigneeName: nextAssigneeName,
        assigneeEmail: nextAssigneeEmail,
        priority: isManager && input.priority ? input.priority : task.priority,
        weight:
          isManager && typeof input.weight === 'number' && input.weight > 0
            ? input.weight
            : task.weight,
        brief: isManager && input.brief ? sanitizeTaskBrief(input.brief) : task.brief,
        progressPct:
          typeof input.progressPct === 'number'
            ? Math.max(0, Math.min(100, Math.round(input.progressPct)))
            : task.progressPct,
        blockerNote: input.blockerNote !== undefined ? input.blockerNote.trim() : task.blockerNote,
        archived: isManager && input.archived !== undefined ? input.archived : task.archived,
        installmentCode:
          isManager && input.installmentCode !== undefined
            ? input.installmentCode || undefined
            : task.installmentCode,
        subtasks: input.subtasks !== undefined ? input.subtasks : task.subtasks,
        updatedAt: now,
      };

      if (mode === 'live') {
        await saveLiveProjectTask(updated);
      } else {
        setDemoState((prev) => ({
          ...prev,
          projectTasks: (prev.projectTasks ?? defaultDemoProjectBundle.projectTasks).map((t) =>
            t.id === updated.id ? updated : t,
          ),
        }));
      }

      if (isManager && nextAssigneeUid !== task.assigneeUid) {
        await pushIamNotification({
          recipientUid: nextAssigneeUid,
          eventType: 'member_invited',
          priority: 'medium',
          title: `Chuyển giao công việc: ${task.displayCode}`,
          summary: `${activeV22Member?.displayName} đã chuyển giao "${updated.title}" cho bạn.`,
          targetTab: 'my_tasks',
          targetRecordId: task.id,
          requiredModule: 'contracts',
        });
      }

      notify('success', `Đã cập nhật công việc ${task.displayCode}.`);
      return { ok: true, message: 'Cập nhật công việc thành công.' };
    },
    [
      projectTasks,
      projects,
      activeV22Member,
      projectMemberships,
      v22Members,
      mode,
      defaultDemoProjectBundle,
      pushIamNotification,
      notify,
    ],
  );

  const transitionProjectTaskStatus = useCallback(
    async (input: {
      taskId: string;
      nextStatus: ProjectTaskStatus;
      note?: string;
      progressPct?: number;
    }) => {
      const task = projectTasks.find((t) => t.id === input.taskId);
      if (!task) return { ok: false, message: 'Không tìm thấy công việc.' };
      const proj = projects.find((p) => p.id === task.projectId);
      if (!proj) return { ok: false, message: 'Không tìm thấy dự án.' };

      const check = validateTaskStatusTransition({
        actor: activeV22Member,
        project: proj,
        task,
        nextStatus: input.nextStatus,
        memberships: projectMemberships,
      });
      if (!check.ok) {
        notify('error', check.message);
        return { ok: false, message: check.message };
      }

      const now = new Date().toISOString();
      const updatedComments = input.note?.trim()
        ? [
            ...task.comments,
            {
              id: `cmt_${Date.now().toString(36)}`,
              authorUid: activeV22Member!.uid,
              authorEmail: activeV22Member!.email,
              authorName: activeV22Member!.displayName,
              authorRoleLabel: canManageProjectTasks(activeV22Member, proj, projectMemberships)
                ? 'Lead / Quản trị'
                : 'Chuyên viên',
              message: input.note.trim(),
              kind:
                input.nextStatus === 'BLOCKED'
                  ? ('blocker' as const)
                  : input.nextStatus === 'REVISION_REQUIRED' || input.nextStatus === 'COMPLETED'
                    ? ('review' as const)
                    : ('comment' as const),
              createdAt: now,
            },
          ]
        : task.comments;

      const updated: ProjectTask = {
        ...task,
        status: input.nextStatus,
        acceptedAt: input.nextStatus === 'ACCEPTED' && !task.acceptedAt ? now : task.acceptedAt,
        submittedForReviewAt:
          input.nextStatus === 'SUBMITTED_FOR_REVIEW' ? now : task.submittedForReviewAt,
        completedAt: input.nextStatus === 'COMPLETED' ? now : task.completedAt,
        completedByLeadUid:
          input.nextStatus === 'COMPLETED' ? activeV22Member!.uid : task.completedByLeadUid,
        progressPct:
          input.nextStatus === 'COMPLETED'
            ? 100
            : typeof input.progressPct === 'number'
              ? Math.max(0, Math.min(100, Math.round(input.progressPct)))
              : task.progressPct,
        blockerNote:
          input.nextStatus === 'BLOCKED' && input.note?.trim()
            ? input.note.trim()
            : task.blockerNote,
        comments: updatedComments,
        updatedAt: now,
      };

      if (mode === 'live') {
        await saveLiveProjectTask(updated);
      } else {
        setDemoState((prev) => ({
          ...prev,
          projectTasks: (prev.projectTasks ?? defaultDemoProjectBundle.projectTasks).map((t) =>
            t.id === updated.id ? updated : t,
          ),
        }));
      }

      const prevStatusVi = TASK_STATUS_META[task.status]?.labelVi ?? task.status;
      const nextStatusVi = TASK_STATUS_META[input.nextStatus]?.labelVi ?? input.nextStatus;

      await appendProjectHistory({
        projectId: proj.id,
        contractId: proj.contractId,
        eventType: 'task_status_changed',
        targetId: task.id,
        summary: `${task.displayCode}: ${prevStatusVi} → ${nextStatusVi}${input.note?.trim() ? ` · ${input.note.trim()}` : ''}`,
      });

      // Thông báo có mục tiêu (Section 14):
      // Chuyên viên báo BLOCKED / gửi SUBMITTED_FOR_REVIEW => báo Lead (KHÔNG làm nhiễu Admin!)
      if (
        proj.leadUid &&
        proj.leadUid !== activeV22Member!.uid &&
        (input.nextStatus === 'BLOCKED' || input.nextStatus === 'SUBMITTED_FOR_REVIEW')
      ) {
        await pushIamNotification({
          recipientUid: proj.leadUid,
          eventType: 'approval_pending',
          priority: input.nextStatus === 'BLOCKED' ? 'high' : 'medium',
          title:
            input.nextStatus === 'BLOCKED'
              ? `${task.displayCode} báo vướng mắc`
              : `${task.displayCode} đã gửi kết quả chờ duyệt`,
          summary: `${activeV22Member!.displayName} cập nhật "${task.title}" → ${nextStatusVi}.`,
          targetTab: 'my_projects',
          targetRecordId: proj.id,
          requiredModule: 'contracts',
        });
      }
      // Lead duyệt COMPLETED hoặc yêu cầu REVISION_REQUIRED => báo chuyên viên
      if (
        task.assigneeUid !== activeV22Member!.uid &&
        (input.nextStatus === 'COMPLETED' || input.nextStatus === 'REVISION_REQUIRED')
      ) {
        await pushIamNotification({
          recipientUid: task.assigneeUid,
          eventType: input.nextStatus === 'COMPLETED' ? 'approval_approved' : 'approval_more_info',
          priority: input.nextStatus === 'REVISION_REQUIRED' ? 'high' : 'medium',
          title:
            input.nextStatus === 'COMPLETED'
              ? `Lead đã duyệt hoàn thành ${task.displayCode}`
              : `Lead yêu cầu chỉnh sửa ${task.displayCode}`,
          summary: input.note?.trim() || `Trạng thái mới của "${task.title}": ${nextStatusVi}.`,
          targetTab: 'my_tasks',
          targetRecordId: task.id,
          requiredModule: 'contracts',
        });
      }

      notify('success', `Đã chuyển ${task.displayCode} sang trạng thái mới.`);
      return { ok: true, message: 'Chuyển trạng thái công việc thành công.' };
    },
    [
      projectTasks,
      projects,
      activeV22Member,
      projectMemberships,
      mode,
      defaultDemoProjectBundle,
      appendProjectHistory,
      pushIamNotification,
      notify,
    ],
  );

  const toggleTaskChecklistItem = useCallback(
    async (taskId: string, itemId: string) => {
      const task = projectTasks.find((t) => t.id === taskId);
      if (!task || !activeV22Member) return;
      const now = new Date().toISOString();
      const nextChecklist = task.checklist.map((c) =>
        c.id === itemId
          ? {
              ...c,
              completed: !c.completed,
              completedByUid: !c.completed ? activeV22Member.uid : undefined,
              completedAt: !c.completed ? now : undefined,
            }
          : c,
      );
      const doneCount = nextChecklist.filter((c) => c.completed).length;
      const autoPct =
        nextChecklist.length > 0 ? Math.round((doneCount / nextChecklist.length) * 100) : task.progressPct;
      const updated: ProjectTask = {
        ...task,
        checklist: nextChecklist,
        progressPct: task.status === 'COMPLETED' ? 100 : autoPct,
        updatedAt: now,
      };
      if (mode === 'live') {
        await saveLiveProjectTask(updated);
      } else {
        setDemoState((prev) => ({
          ...prev,
          projectTasks: (prev.projectTasks ?? defaultDemoProjectBundle.projectTasks).map((t) =>
            t.id === updated.id ? updated : t,
          ),
        }));
      }
    },
    [projectTasks, activeV22Member, mode, defaultDemoProjectBundle],
  );

  const addTaskComment = useCallback(
    async (input: {
      taskId: string;
      message: string;
      kind?: 'comment' | 'clarification' | 'blocker' | 'review';
    }) => {
      const task = projectTasks.find((t) => t.id === input.taskId);
      if (!task || !activeV22Member || !input.message.trim()) return;
      const proj = projects.find((p) => p.id === task.projectId);
      const now = new Date().toISOString();
      const comment = {
        id: `cmt_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
        authorUid: activeV22Member.uid,
        authorEmail: activeV22Member.email,
        authorName: activeV22Member.displayName,
        authorRoleLabel:
          proj && canManageProjectTasks(activeV22Member, proj, projectMemberships)
            ? 'Lead / Quản trị'
            : 'Chuyên viên',
        message: input.message.trim().slice(0, 1500),
        kind: input.kind ?? 'comment',
        createdAt: now,
      };
      const updated: ProjectTask = {
        ...task,
        comments: [...task.comments, comment],
        updatedAt: now,
      };
      if (mode === 'live') {
        await saveLiveProjectTask(updated);
      } else {
        setDemoState((prev) => ({
          ...prev,
          projectTasks: (prev.projectTasks ?? defaultDemoProjectBundle.projectTasks).map((t) =>
            t.id === updated.id ? updated : t,
          ),
        }));
      }
      // Nếu chuyên viên gửi yêu cầu làm rõ => báo Lead (không làm nhiễu Admin)
      if (input.kind === 'clarification' && proj?.leadUid && proj.leadUid !== activeV22Member.uid) {
        await pushIamNotification({
          recipientUid: proj.leadUid,
          eventType: 'approval_more_info',
          priority: 'medium',
          title: `Yêu cầu làm rõ: ${task.displayCode}`,
          summary: `${activeV22Member.displayName}: ${comment.message}`,
          targetTab: 'my_projects',
          targetRecordId: proj.id,
          requiredModule: 'contracts',
        });
      }
    },
    [projectTasks, projects, activeV22Member, projectMemberships, mode, defaultDemoProjectBundle, pushIamNotification],
  );

  const submitTaskDeliverable = useCallback(
    async (input: { taskId: string; title: string; url?: string; summary: string }) => {
      const task = projectTasks.find((t) => t.id === input.taskId);
      if (!task || !activeV22Member) return { ok: false, message: 'Không tìm thấy công việc.' };
      const proj = projects.find((p) => p.id === task.projectId);
      if (!proj) return { ok: false, message: 'Không tìm thấy dự án.' };

      const check = validateTaskStatusTransition({
        actor: activeV22Member,
        project: proj,
        task,
        nextStatus: 'SUBMITTED_FOR_REVIEW',
        memberships: projectMemberships,
      });
      if (!check.ok) return { ok: false, message: check.message };

      const now = new Date().toISOString();
      const deliverable = {
        id: `del_${Date.now().toString(36)}`,
        title: input.title.trim() || `Kết quả ${task.displayCode}`,
        url: input.url?.trim() || undefined,
        summary: input.summary.trim(),
        submittedByUid: activeV22Member.uid,
        submittedByName: activeV22Member.displayName,
        submittedAt: now,
        reviewStatus: 'pending_review' as const,
      };
      const updated: ProjectTask = {
        ...task,
        status: 'SUBMITTED_FOR_REVIEW',
        submittedForReviewAt: now,
        progressPct: 100,
        deliverables: [deliverable, ...task.deliverables],
        updatedAt: now,
      };
      if (mode === 'live') {
        await saveLiveProjectTask(updated);
      } else {
        setDemoState((prev) => ({
          ...prev,
          projectTasks: (prev.projectTasks ?? defaultDemoProjectBundle.projectTasks).map((t) =>
            t.id === updated.id ? updated : t,
          ),
        }));
      }
      await appendProjectHistory({
        projectId: proj.id,
        contractId: proj.contractId,
        eventType: 'deliverable_submitted',
        targetId: task.id,
        summary: `${activeV22Member.displayName} gửi kết quả "${deliverable.title}" (${task.displayCode}) chờ Lead duyệt.`,
      });
      if (proj.leadUid && proj.leadUid !== activeV22Member.uid) {
        await pushIamNotification({
          recipientUid: proj.leadUid,
          eventType: 'approval_pending',
          priority: 'medium',
          title: `Kết quả ${task.displayCode} chờ duyệt`,
          summary: `${activeV22Member.displayName} đã nộp "${deliverable.title}".`,
          targetTab: 'my_projects',
          targetRecordId: proj.id,
          requiredModule: 'contracts',
        });
      }
      notify('success', `Đã gửi kết quả ${task.displayCode} lên Lead kiểm tra duyệt.`);
      return { ok: true, message: 'Đã gửi kết quả chờ duyệt.' };
    },
    [
      projectTasks,
      projects,
      activeV22Member,
      projectMemberships,
      mode,
      defaultDemoProjectBundle,
      appendProjectHistory,
      pushIamNotification,
      notify,
    ],
  );

  const reviewTaskDeliverable = useCallback(
    async (input: {
      taskId: string;
      deliverableId: string;
      decision: 'approved' | 'revision_required';
      reviewNote: string;
    }) => {
      const task = projectTasks.find((t) => t.id === input.taskId);
      if (!task) return { ok: false, message: 'Không tìm thấy công việc.' };
      const proj = projects.find((p) => p.id === task.projectId);
      if (!proj || !canManageProjectTasks(activeV22Member, proj, projectMemberships)) {
        return { ok: false, message: 'Chỉ Admin hoặc Project Lead mới có quyền duyệt kết quả công việc.' };
      }
      const now = new Date().toISOString();
      const nextStatus: ProjectTaskStatus =
        input.decision === 'approved' ? 'COMPLETED' : 'REVISION_REQUIRED';
      const updated: ProjectTask = {
        ...task,
        status: nextStatus,
        completedAt: input.decision === 'approved' ? now : task.completedAt,
        completedByLeadUid: input.decision === 'approved' ? activeV22Member!.uid : task.completedByLeadUid,
        progressPct: input.decision === 'approved' ? 100 : Math.min(task.progressPct, 85),
        deliverables: task.deliverables.map((d) =>
          d.id === input.deliverableId
            ? {
                ...d,
                reviewStatus: input.decision,
                reviewNote: input.reviewNote.trim(),
                reviewedByUid: activeV22Member!.uid,
                reviewedAt: now,
              }
            : d,
        ),
        updatedAt: now,
      };
      if (mode === 'live') {
        await saveLiveProjectTask(updated);
      } else {
        setDemoState((prev) => ({
          ...prev,
          projectTasks: (prev.projectTasks ?? defaultDemoProjectBundle.projectTasks).map((t) =>
            t.id === updated.id ? updated : t,
          ),
        }));
      }
      await appendProjectHistory({
        projectId: proj.id,
        contractId: proj.contractId,
        eventType: 'deliverable_reviewed',
        targetId: task.id,
        summary:
          input.decision === 'approved'
            ? `Lead xác nhận hoàn thành ${task.displayCode}.${input.reviewNote ? ` Ghi chú: ${input.reviewNote}` : ''}`
            : `Lead yêu cầu chỉnh sửa ${task.displayCode}: ${input.reviewNote}`,
      });
      await pushIamNotification({
        recipientUid: task.assigneeUid,
        eventType: input.decision === 'approved' ? 'approval_approved' : 'approval_more_info',
        priority: input.decision === 'revision_required' ? 'high' : 'medium',
        title:
          input.decision === 'approved'
            ? `Đã duyệt hoàn thành ${task.displayCode}`
            : `Cần chỉnh sửa ${task.displayCode}`,
        summary: input.reviewNote.trim() || `Lead đã xử lý kết quả của "${task.title}".`,
        targetTab: 'my_tasks',
        targetRecordId: task.id,
        requiredModule: 'contracts',
      });
      notify(
        'success',
        input.decision === 'approved'
          ? `Đã xác nhận hoàn thành ${task.displayCode}.`
          : `Đã trả lại ${task.displayCode} để chuyên viên chỉnh sửa.`,
      );
      return { ok: true, message: 'Đã duyệt kết quả công việc.' };
    },
    [
      projectTasks,
      projects,
      activeV22Member,
      projectMemberships,
      mode,
      defaultDemoProjectBundle,
      appendProjectHistory,
      pushIamNotification,
      notify,
    ],
  );

  const updateTaskDeadlineByLead = useCallback(
    async (input: { taskId: string; newDeadline: string; reason: string }) => {
      const task = projectTasks.find((t) => t.id === input.taskId);
      if (!task) return { ok: false, message: 'Không tìm thấy công việc.' };
      const proj = projects.find((p) => p.id === task.projectId);
      if (!proj || !canManageProjectTasks(activeV22Member, proj, projectMemberships)) {
        return { ok: false, message: 'Chuyên viên không được tự đổi deadline chính thức. Chỉ Lead hoặc Admin có quyền.' };
      }
      if (!isValidCalendarDate(input.newDeadline)) {
        return { ok: false, message: 'Ngày deadline mới không hợp lệ.' };
      }
      if (input.reason.trim().length < 3) {
        return { ok: false, message: 'Vui lòng nhập lý do đổi deadline.' };
      }
      const now = new Date().toISOString();
      const historyEntry = {
        id: `dlh_${Date.now().toString(36)}`,
        previousDeadline: task.currentWorkDeadline,
        newDeadline: input.newDeadline,
        reason: input.reason.trim(),
        changedByUid: activeV22Member!.uid,
        changedByName: activeV22Member!.displayName,
        changedAt: now,
      };
      const updated: ProjectTask = {
        ...task,
        currentWorkDeadline: input.newDeadline,
        deadlineHistory: [historyEntry, ...task.deadlineHistory],
        updatedAt: now,
      };
      if (mode === 'live') {
        await saveLiveProjectTask(updated);
      } else {
        setDemoState((prev) => ({
          ...prev,
          projectTasks: (prev.projectTasks ?? defaultDemoProjectBundle.projectTasks).map((t) =>
            t.id === updated.id ? updated : t,
          ),
        }));
      }
      await appendProjectHistory({
        projectId: proj.id,
        contractId: proj.contractId,
        eventType: 'task_deadline_changed',
        targetId: task.id,
        summary: `Đổi deadline ${task.displayCode}: ${task.currentWorkDeadline} → ${input.newDeadline}. Lý do: ${input.reason.trim()}`,
      });
      await pushIamNotification({
        recipientUid: task.assigneeUid,
        eventType: 'approval_approved',
        priority: 'medium',
        title: `Cập nhật deadline ${task.displayCode}`,
        summary: `Deadline mới: ${input.newDeadline} (trước đó: ${task.currentWorkDeadline}). Lý do: ${input.reason.trim()}`,
        targetTab: 'my_tasks',
        targetRecordId: task.id,
        requiredModule: 'contracts',
      });
      notify('success', `Đã cập nhật deadline ${task.displayCode} → ${input.newDeadline}.`);
      return { ok: true, message: 'Đã cập nhật deadline.' };
    },
    [
      projectTasks,
      projects,
      activeV22Member,
      projectMemberships,
      mode,
      defaultDemoProjectBundle,
      appendProjectHistory,
      pushIamNotification,
      notify,
    ],
  );

  const submitDeadlineExtensionRequest = useCallback(
    async (input: {
      taskId: string;
      proposedDeadline: string;
      reason: string;
      blockerDetails: string;
      supportNeeded?: string;
    }) => {
      const task = projectTasks.find((t) => t.id === input.taskId);
      if (!task || !activeV22Member) return { ok: false, message: 'Không tìm thấy công việc.' };
      const proj = projects.find((p) => p.id === task.projectId);
      if (!proj) return { ok: false, message: 'Không tìm thấy dự án.' };
      if (!isValidCalendarDate(input.proposedDeadline)) {
        return { ok: false, message: 'Ngày đề xuất gia hạn không hợp lệ.' };
      }
      if (input.reason.trim().length < 3) {
        return { ok: false, message: 'Vui lòng nêu rõ lý do đề xuất gia hạn.' };
      }
      const now = new Date().toISOString();
      const reqRecord: DeadlineChangeRequest = {
        id: `dcr_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        workspaceId: 'kna-main',
        projectId: proj.id,
        taskId: task.id,
        taskDisplayCode: task.displayCode,
        taskTitle: task.title,
        requesterUid: activeV22Member.uid,
        requesterName: activeV22Member.displayName,
        currentDeadline: task.currentWorkDeadline,
        proposedDeadline: input.proposedDeadline,
        reason: input.reason.trim(),
        blockerDetails: input.blockerDetails.trim(),
        supportNeeded: input.supportNeeded?.trim() || undefined,
        status: 'PENDING',
        createdAt: now,
        updatedAt: now,
      };
      if (mode === 'live') {
        await saveLiveDeadlineChangeRequest(reqRecord);
      } else {
        setDemoState((prev) => ({
          ...prev,
          deadlineChangeRequests: [
            reqRecord,
            ...(prev.deadlineChangeRequests ?? defaultDemoProjectBundle.deadlineChangeRequests),
          ],
        }));
      }
      await appendProjectHistory({
        projectId: proj.id,
        contractId: proj.contractId,
        eventType: 'extension_requested',
        targetId: task.id,
        summary: `${activeV22Member.displayName} đề xuất gia hạn ${task.displayCode} từ ${task.currentWorkDeadline} → ${input.proposedDeadline}.`,
      });
      if (proj.leadUid) {
        await pushIamNotification({
          recipientUid: proj.leadUid,
          eventType: 'approval_pending',
          priority: 'high',
          title: `Đề xuất gia hạn ${task.displayCode}`,
          summary: `${activeV22Member.displayName} đề xuất lùi hạn sang ${input.proposedDeadline}. Lý do: ${input.reason.trim()}`,
          targetTab: 'my_projects',
          targetRecordId: proj.id,
          requiredModule: 'contracts',
        });
      }
      notify('success', `Đã gửi đề xuất gia hạn ${task.displayCode} cho Lead duyệt.`);
      return { ok: true, message: 'Đã gửi đề xuất gia hạn.' };
    },
    [
      projectTasks,
      projects,
      activeV22Member,
      mode,
      defaultDemoProjectBundle,
      appendProjectHistory,
      pushIamNotification,
      notify,
    ],
  );

  const decideDeadlineExtensionRequest = useCallback(
    async (input: {
      requestId: string;
      decision: Exclude<DeadlineExtensionDecision, 'PENDING'>;
      decidedDeadline?: string;
      decisionNote: string;
    }) => {
      const reqItem = deadlineChangeRequests.find((r) => r.id === input.requestId);
      if (!reqItem) return { ok: false, message: 'Không tìm thấy yêu cầu gia hạn.' };
      const proj = projects.find((p) => p.id === reqItem.projectId);
      const task = projectTasks.find((t) => t.id === reqItem.taskId);
      if (!proj || !task || !canManageProjectTasks(activeV22Member, proj, projectMemberships)) {
        return { ok: false, message: 'Chỉ Admin hoặc Project Lead của dự án mới được xử lý yêu cầu gia hạn.' };
      }

      const finalDeadline =
        input.decision === 'APPROVED'
          ? reqItem.proposedDeadline
          : input.decision === 'COUNTER_PROPOSED' && input.decidedDeadline && isValidCalendarDate(input.decidedDeadline)
            ? input.decidedDeadline
            : undefined;

      const now = new Date().toISOString();
      const updatedReq: DeadlineChangeRequest = {
        ...reqItem,
        status: input.decision,
        decidedByUid: activeV22Member!.uid,
        decidedByName: activeV22Member!.displayName,
        decidedDeadline: finalDeadline,
        decisionNote: input.decisionNote.trim(),
        decidedAt: now,
        updatedAt: now,
      };

      let updatedTask: ProjectTask | null = null;
      if (finalDeadline) {
        updatedTask = {
          ...task,
          currentWorkDeadline: finalDeadline,
          deadlineHistory: [
            {
              id: `dlh_${Date.now().toString(36)}`,
              previousDeadline: task.currentWorkDeadline,
              newDeadline: finalDeadline,
              reason: `Duyệt yêu cầu gia hạn (${input.decision}): ${input.decisionNote.trim() || reqItem.reason}`,
              changedByUid: activeV22Member!.uid,
              changedByName: activeV22Member!.displayName,
              changedAt: now,
            },
            ...task.deadlineHistory,
          ],
          updatedAt: now,
        };
      }

      if (mode === 'live') {
        await saveLiveDeadlineChangeRequest(updatedReq);
        if (updatedTask) await saveLiveProjectTask(updatedTask);
      } else {
        setDemoState((prev) => ({
          ...prev,
          deadlineChangeRequests: (
            prev.deadlineChangeRequests ?? defaultDemoProjectBundle.deadlineChangeRequests
          ).map((r) => (r.id === updatedReq.id ? updatedReq : r)),
          projectTasks: updatedTask
            ? (prev.projectTasks ?? defaultDemoProjectBundle.projectTasks).map((t) =>
                t.id === updatedTask!.id ? updatedTask! : t,
              )
            : prev.projectTasks,
        }));
      }

      await appendProjectHistory({
        projectId: proj.id,
        contractId: proj.contractId,
        eventType: 'extension_decided',
        targetId: task.id,
        summary: `Lead xử lý gia hạn ${task.displayCode} → ${input.decision}${finalDeadline ? ` (hạn mới ${finalDeadline})` : ''}.`,
      });

      await pushIamNotification({
        recipientUid: reqItem.requesterUid,
        eventType:
          input.decision === 'APPROVED' || input.decision === 'COUNTER_PROPOSED'
            ? 'approval_approved'
            : input.decision === 'REJECTED'
              ? 'approval_rejected'
              : 'approval_more_info',
        priority: 'medium',
        title: `Kết quả đề xuất gia hạn ${task.displayCode}`,
        summary: `${activeV22Member!.displayName} phản hồi: ${input.decision}${finalDeadline ? ` · Hạn mới: ${finalDeadline}` : ''}. ${input.decisionNote.trim()}`,
        targetTab: 'my_tasks',
        targetRecordId: task.id,
        requiredModule: 'contracts',
      });

      notify('success', `Đã xử lý yêu cầu gia hạn ${task.displayCode}.`);
      return { ok: true, message: 'Đã xử lý yêu cầu gia hạn.' };
    },
    [
      deadlineChangeRequests,
      projects,
      projectTasks,
      activeV22Member,
      projectMemberships,
      mode,
      defaultDemoProjectBundle,
      appendProjectHistory,
      pushIamNotification,
      notify,
    ],
  );

  const updateProjectCollectionSchedule = useCallback(
    async (input: {
      projectId: string;
      contractId: string;
      installmentCode: string;
      nextLeadExpectedDate: string;
      nextEstimatedCompletionDate?: string;
      nextEstimatedAcceptanceDate?: string;
      nextCertaintyLevel?: CollectionCertaintyLevel;
      nextImpactNote?: string;
      reason: string;
      linkedTaskIds?: string[];
    }) => {
      if (!activeV22Member) return { ok: false, message: 'Chưa xác thực người dùng.' };
      const proj = projects.find((p) => p.id === input.projectId);
      const contract = contracts.find((c) => c.id === input.contractId);
      if (!proj || !contract) return { ok: false, message: 'Không tìm thấy Project hoặc Hợp đồng.' };

      const inst = contract.installments.find(
        (i) => normalizeCodeValue(i.code) === normalizeCodeValue(input.installmentCode),
      );
      if (!inst) return { ok: false, message: 'Không tìm thấy đợt thanh toán tương ứng.' };

      const schId = buildCollectionScheduleId(contract.id, inst.code);
      const existing = collectionSchedules.find((s) => s.id === schId);
      const now = new Date().toISOString();

      const baseSchedule: ContractCollectionSchedule = existing ?? {
        id: schId,
        workspaceId: 'kna-main',
        projectId: proj.id,
        contractId: contract.id,
        contractCode: contract.code,
        entityId: contract.entityId,
        installmentCode: inst.code,
        installmentLabel: inst.label,
        linkType: 'ACCEPTANCE',
        linkedTaskIds: input.linkedTaskIds ?? [],
        linkedMilestoneIds: [],
        paymentConditionNote: contract.paymentTermsRule || '',
        originalWorkDeadline: '',
        currentWorkDeadline: '',
        estimatedCompletionDate: '',
        actualCompletionDate: '',
        estimatedAcceptanceDate: '',
        actualAcceptanceDate: '',
        originalPaymentDueDate: inst.dueDate || '',
        leadExpectedCollectionDate: '',
        approvedCollectionDate: '',
        effectiveForecastDate: inst.dueDate || '',
        actualReceiptDate: '',
        clientAcceptanceStatus: proj.clientAcceptanceStatus,
        paymentEligibilityStatus: proj.paymentEligibilityStatus,
        certaintyLevel: 'MEDIUM',
        updatedByUid: activeV22Member.uid,
        updatedByEmail: activeV22Member.email,
        updatedAt: now,
      };

      const scheduleWithLinks: ContractCollectionSchedule =
        input.linkedTaskIds !== undefined
          ? { ...baseSchedule, linkedTaskIds: input.linkedTaskIds }
          : baseSchedule;

      // Tính đúng phần còn phải thu của đợt này (không cộng trùng phần đã thu)
      const receivedForInst = receiptAllocations
        .filter(
          (r) =>
            r.contractId === contract.id &&
            normalizeCodeValue(r.installmentCode || '') === normalizeCodeValue(inst.code),
        )
        .reduce((sum, r) => sum + r.allocatedAmount, 0);
      const remainingReceivableAmount = Math.max(0, inst.expectedAmount - receivedForInst);

      const res = applyLeadCollectionDateUpdate({
        actor: activeV22Member,
        project: proj,
        contract,
        schedule: scheduleWithLinks,
        remainingReceivableAmount,
        memberships: projectMemberships,
        nextLeadExpectedDate: input.nextLeadExpectedDate,
        nextEstimatedCompletionDate: input.nextEstimatedCompletionDate,
        nextEstimatedAcceptanceDate: input.nextEstimatedAcceptanceDate,
        nextCertaintyLevel: input.nextCertaintyLevel,
        nextImpactNote: input.nextImpactNote,
        reason: input.reason,
        forecastStartDateISO: cutoffDateISO,
        adminRecipientUid: rootAdminUid,
        nowISO: now,
      });

      if (!res.ok) {
        notify('error', res.message);
        return { ok: false, message: res.message };
      }

      if (mode === 'live') {
        await saveLiveCollectionSchedule(res.updatedSchedule);
        await saveLiveCollectionForecastChange(res.changeRecord);
        await saveLiveNotification(res.adminNotification);
        await appendLiveIamAuditLog(res.auditLog);
      } else {
        setDemoState((prev) => ({
          ...prev,
          collectionSchedules: [
            res.updatedSchedule,
            ...(prev.collectionSchedules ?? defaultDemoProjectBundle.collectionSchedules).filter(
              (s) => s.id !== res.updatedSchedule.id,
            ),
          ],
          collectionForecastChanges: [
            res.changeRecord,
            ...(prev.collectionForecastChanges ?? defaultDemoProjectBundle.collectionForecastChanges),
          ],
          v22Notifications: [res.adminNotification, ...(prev.v22Notifications ?? [])],
          v22AuditLogs: [res.auditLog, ...(prev.v22AuditLogs ?? [])],
        }));
      }

      await appendProjectHistory({
        projectId: proj.id,
        contractId: contract.id,
        eventType: 'collection_date_updated',
        targetId: res.updatedSchedule.id,
        summary: res.changeRecord.impactSummary,
      });

      notify(
        'success',
        res.changeRecord.approvalStatus === 'PENDING_ADMIN_APPROVAL'
          ? `Đã gửi đề xuất dời ngày thu ${contract.code} (${inst.code}) chờ Admin duyệt (Forecast 13T giữ nguyên ngày cũ cho tới khi duyệt).`
          : `Đã cập nhật ngày dự kiến thu ${contract.code} (${inst.code}) — Dự báo 13 tuần đã tự động đồng bộ và gửi thông báo tới Admin.`,
      );
      return { ok: true, message: res.changeRecord.impactSummary };
    },
    [
      activeV22Member,
      projects,
      contracts,
      collectionSchedules,
      receiptAllocations,
      projectMemberships,
      cutoffDateISO,
      rootAdminUid,
      mode,
      defaultDemoProjectBundle,
      appendProjectHistory,
      notify,
    ],
  );

  const reviewCollectionForecastChange = useCallback(
    async (input: { changeId: string; decision: 'APPROVED' | 'REJECTED'; reviewNote: string }) => {
      if (!activeV22Member) return { ok: false, message: 'Chưa xác thực người dùng.' };
      const change = collectionForecastChanges.find((c) => c.id === input.changeId);
      if (!change) return { ok: false, message: 'Không tìm thấy đề xuất thay đổi ngày dự báo.' };
      const schId = buildCollectionScheduleId(change.contractId, change.installmentCode);
      const schedule = collectionSchedules.find((s) => s.id === schId);
      if (!schedule) return { ok: false, message: 'Không tìm thấy lịch thu tương ứng.' };

      const res = reviewPendingCollectionForecastChange({
        admin: activeV22Member,
        schedule,
        change,
        decision: input.decision,
        reviewNote: input.reviewNote,
      });
      if (!res.ok) {
        notify('error', res.message);
        return { ok: false, message: res.message };
      }

      if (mode === 'live') {
        await saveLiveCollectionSchedule(res.updatedSchedule);
        await saveLiveCollectionForecastChange(res.updatedChange);
        await appendLiveIamAuditLog(res.auditLog);
      } else {
        setDemoState((prev) => ({
          ...prev,
          collectionSchedules: (
            prev.collectionSchedules ?? defaultDemoProjectBundle.collectionSchedules
          ).map((s) => (s.id === res.updatedSchedule.id ? res.updatedSchedule : s)),
          collectionForecastChanges: (
            prev.collectionForecastChanges ?? defaultDemoProjectBundle.collectionForecastChanges
          ).map((c) => (c.id === res.updatedChange.id ? res.updatedChange : c)),
          v22AuditLogs: [res.auditLog, ...(prev.v22AuditLogs ?? [])],
        }));
      }

      await appendProjectHistory({
        projectId: change.projectId,
        contractId: change.contractId,
        eventType: 'collection_date_approved',
        targetId: schedule.id,
        summary: `Admin ${input.decision === 'APPROVED' ? 'phê duyệt' : 'từ chối'} ngày thu ${change.contractCode} (${change.installmentCode}) → ${res.updatedSchedule.effectiveForecastDate || 'Chưa có ngày'}.`,
      });

      await pushIamNotification({
        recipientUid: change.actorUid,
        eventType: input.decision === 'APPROVED' ? 'approval_approved' : 'approval_rejected',
        priority: 'medium',
        title: `Admin ${input.decision === 'APPROVED' ? 'duyệt' : 'từ chối'} ngày thu ${change.contractCode} (${change.installmentCode})`,
        summary: input.reviewNote.trim() || `Ngày hiệu lực Forecast 13T: ${res.updatedSchedule.effectiveForecastDate || 'Giữ nguyên'}.`,
        targetTab: 'my_projects',
        targetRecordId: change.projectId,
        requiredModule: 'contracts',
      });

      notify(
        'success',
        input.decision === 'APPROVED'
          ? `Đã phê duyệt ngày dự kiến thu mới cho ${change.contractCode} (${change.installmentCode}) và đồng bộ Forecast 13 tuần.`
          : `Đã từ chối thay đổi ngày thu của ${change.contractCode} (${change.installmentCode}).`,
      );
      return { ok: true, message: 'Đã xử lý phê duyệt ngày dự kiến thu.' };
    },
    [
      activeV22Member,
      collectionForecastChanges,
      collectionSchedules,
      mode,
      defaultDemoProjectBundle,
      appendProjectHistory,
      pushIamNotification,
      notify,
    ],
  );

  const reconcileReceiptAllocationInternal = useCallback(
    async (input: {
      sourceKind: 'receipt_allocation' | 'transaction';
      sourceId: string;
      contractId: string;
      originalInstallmentCode: string;
      targetInstallmentCode: string;
      amount: number;
      allocations?: ReconciliationAllocationSplit[];
      maxAllocatableAmount?: number;
      sourceSyncVersion?: number;
      statementCode?: string;
      reason: string;
    }): Promise<{ ok: boolean; message: string }> => {
      const lockKey = `${input.sourceKind}:${input.sourceId}`;
      if (reconcilingSourceLocksRef.current.has(lockKey)) {
        const msg = 'Giao dịch đối soát này đang được xử lý. Vui lòng không bấm trùng lặp.';
        notify('info', msg);
        return { ok: false, message: msg };
      }
      const contract = contracts.find((c) => c.id === input.contractId);
      if (!contract) {
        notify('error', 'Không tìm thấy hợp đồng cần đối soát.');
        return { ok: false, message: 'Không tìm thấy hợp đồng cần đối soát.' };
      }
      if (!activeV22Member) {
        const msg = 'Không xác định được tài khoản quản trị đang thao tác.';
        notify('error', msg);
        return { ok: false, message: msg };
      }
      reconcilingSourceLocksRef.current.add(lockKey);
      try {
        const res = createInternalReceiptReconciliationOverride({
          actor: activeV22Member,
          sourceKind: input.sourceKind,
          sourceRecordId: input.sourceId,
          contract,
          originalInstallmentCode: input.originalInstallmentCode,
          targetInstallmentCode: input.targetInstallmentCode,
          reconciledAmount: input.amount,
          allocations: input.allocations,
          maxAllocatableAmount: input.maxAllocatableAmount,
          sourceSyncVersion: input.sourceSyncVersion ?? workspace.sheetSyncVersion,
          existingActiveOverrides: reconciliationOverrides,
          statementCode: input.statementCode,
          reason: input.reason,
        });
        if (!res.ok) {
          notify('error', res.error);
          return { ok: false, message: res.error };
        }

        if (mode === 'live') {
          await saveLiveReconciliationOverride(res.override);
          await appendLiveAuditLog(res.auditLog);
          await appendLiveIamAuditLog(res.iamAuditLog);
        } else {
          setDemoState((prev) => ({
            ...prev,
            reconciliationOverrides: [
              res.override,
              ...(prev.reconciliationOverrides ?? []).filter((o) => o.id !== res.override.id),
            ],
            auditLogs: [res.auditLog, ...prev.auditLogs],
            v22AuditLogs: [res.iamAuditLog, ...(prev.v22AuditLogs ?? [])],
          }));
        }

        const splitTargets =
          res.override.allocations && res.override.allocations.length > 1
            ? res.override.allocations.map((s) => s.installmentCode).join(', ')
            : res.override.targetInstallmentCode;
        notify(
          'success',
          `Đã đối soát nội bộ ${input.statementCode || input.sourceId} (${input.originalInstallmentCode || 'Chưa rõ'} → ${splitTargets}) trên ${contract.code}. Dữ liệu Google Sheets gốc giữ nguyên.`,
        );
        return {
          ok: true,
          message: `Đã đối soát nội bộ sang đợt ${splitTargets} và ghi Audit Log.`,
        };
      } finally {
        reconcilingSourceLocksRef.current.delete(lockKey);
      }
    },
    [contracts, activeV22Member, reconciliationOverrides, workspace.sheetSyncVersion, mode, notify],
  );

  const revertReceiptReconciliationInternal = useCallback(
    async (input: { overrideId: string; reason: string }): Promise<{ ok: boolean; message: string }> => {
      const lockKey = `revert:${input.overrideId}`;
      if (reconcilingSourceLocksRef.current.has(lockKey)) {
        const msg = 'Yêu cầu hoàn tác đối soát đang được xử lý.';
        notify('info', msg);
        return { ok: false, message: msg };
      }
      if (!isSoleSystemAdmin(activeV22Member)) {
        const msg = 'Chỉ Root Admin đang hoạt động mới được hoàn tác đối soát nội bộ.';
        notify('error', msg);
        return { ok: false, message: msg };
      }
      const cleanReason = input.reason.trim();
      if (cleanReason.length < 10) {
        const msg = 'Vui lòng nhập lý do hoàn tác đối soát tối thiểu 10 ký tự.';
        notify('error', msg);
        return { ok: false, message: msg };
      }
      const existing = reconciliationOverrides.find((o) => o.id === input.overrideId);
      if (!existing || existing.status !== 'active') {
        const msg = 'Không tìm thấy bản ghi đối soát nội bộ đang hiệu lực.';
        notify('error', msg);
        return { ok: false, message: msg };
      }
      reconcilingSourceLocksRef.current.add(lockKey);
      try {
        const now = new Date().toISOString();
        const reverted: ReconciliationAllocationOverride = {
          ...existing,
          status: 'reverted',
          revertedAt: now,
          revertedByUid: activeV22Member!.uid,
          revertedByEmail: activeV22Member!.email,
          revertReason: cleanReason,
        };
        const auditLog: AuditLogRecord = {
          id: `aud_rev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
          action: 'revert_receipt_reconciliation',
          targetType: 'receipt_allocation',
          targetId: existing.id,
          entityId: existing.entityId,
          actorUid: activeV22Member!.uid,
          actorEmail: activeV22Member!.email,
          actorName: activeV22Member!.displayName,
          reason: cleanReason,
          summary: `Hoàn tác đối soát nội bộ ${existing.statementCode || existing.sourceRecordId} trên ${existing.contractCode} (${existing.targetInstallmentCode} → ${existing.originalInstallmentCode}).`,
          beforeSnapshot: JSON.stringify({
            contractCode: existing.contractCode,
            targetInstallmentCode: existing.targetInstallmentCode,
            allocations: existing.allocations ?? null,
            reconciledAmount: existing.reconciledAmount,
            status: 'active',
          }),
          afterSnapshot: JSON.stringify({
            contractCode: existing.contractCode,
            originalInstallmentCode: existing.originalInstallmentCode,
            status: 'reverted',
            revertedAt: now,
          }),
          createdAt: now,
        };
        const iamAuditLog: IamAuditLogRecord = {
          eventId: `iam_rev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
          serverTime: now,
          actorUid: activeV22Member!.uid,
          actorEmail: activeV22Member!.email,
          actorName: activeV22Member!.displayName,
          action: 'revert_receipt_reconciliation',
          targetType: 'receipt_allocation',
          targetId: existing.id,
          workspaceId: workspace.id,
          entityId: existing.entityId,
          reason: cleanReason,
          beforeSanitized: {
            status: 'active',
            contractCode: existing.contractCode,
            targetInstallmentCode: existing.targetInstallmentCode,
            reconciledAmount: existing.reconciledAmount,
          },
          afterSanitized: {
            status: 'reverted',
            contractCode: existing.contractCode,
            originalInstallmentCode: existing.originalInstallmentCode,
          },
          outcome: 'success',
        };

        if (mode === 'live') {
          await saveLiveReconciliationOverride(reverted);
          await appendLiveAuditLog(auditLog);
          await appendLiveIamAuditLog(iamAuditLog);
        } else {
          setDemoState((prev) => ({
            ...prev,
            reconciliationOverrides: (prev.reconciliationOverrides ?? []).map((o) =>
              o.id === reverted.id ? reverted : o,
            ),
            auditLogs: [auditLog, ...prev.auditLogs],
            v22AuditLogs: [iamAuditLog, ...(prev.v22AuditLogs ?? [])],
          }));
        }
        notify('success', `Đã hoàn tác đối soát nội bộ cho ${existing.contractCode}.`);
        return { ok: true, message: 'Đã hoàn tác đối soát nội bộ và ghi Audit Log.' };
      } finally {
        reconcilingSourceLocksRef.current.delete(lockKey);
      }
    },
    [activeV22Member, reconciliationOverrides, mode, notify],
  );

  const [personalWorkspaceInitialSubTab, setPersonalWorkspaceInitialSubTab] = useState<
    'profile' | 'notifications' | 'feedback' | null
  >(null);

  const openPersonalFeedbackTab = useCallback(() => {
    setPersonalWorkspaceInitialSubTab('feedback');
    setActiveTab('workspace');
  }, [setActiveTab]);

  const clearPersonalWorkspaceInitialSubTab = useCallback(() => {
    setPersonalWorkspaceInitialSubTab(null);
  }, []);

  const dataIsolation = useMemo<MemberDataIsolationFlags>(
    () => resolveMemberDataIsolation(activeV22Member),
    [activeV22Member],
  );

  canWriteInvestmentsRef.current = dataIsolation.canWriteInvestments;
  canWriteCommonFundRef.current = dataIsolation.canWriteCommonFund;

  const patchStockTransactionSheetState = useCallback(
    async (txId: string, patch: Partial<StockTransactionRecord>) => {
      if (mode === 'live') {
        const target = liveStockTransactions.find((item) => item.id === txId);
        if (!target) return;
        const updated: StockTransactionRecord = {
          ...target,
          ...patch,
          updatedAt: new Date().toISOString(),
        };
        setLiveStockTransactions((prev) => prev.map((item) => (item.id === txId ? updated : item)));
        try {
          await saveLiveStockTransaction(updated);
        } catch (err) {
          console.warn('Không thể cập nhật trạng thái đồng bộ giao dịch cổ phiếu lên Firestore:', err);
        }
      } else {
        setDemoState((prev) => ({
          ...prev,
          stockTransactions: (prev.stockTransactions ?? DEMO_STOCK_TRANSACTIONS).map((item) =>
            item.id === txId ? { ...item, ...patch, updatedAt: new Date().toISOString() } : item,
          ),
        }));
      }
    },
    [mode, liveStockTransactions],
  );

  const dispatchStockTransactionSheetWrite = useCallback(
    async (record: StockTransactionRecord): Promise<{ ok: boolean; message: string }> => {
      if (!activeV22Member) {
        return { ok: false, message: 'Không xác định được tài khoản đang thực hiện.' };
      }
      if (record.sheetRetryLocked || record.sheetWriteStatus === 'needs_reconciliation') {
        const msg =
          'Giao dịch cổ phiếu đang ở trạng thái Cần đối chiếu và đã khóa gửi lại để tránh ghi trùng.';
        notify('error', msg);
        return { ok: false, message: msg };
      }

      const idempotencyKey =
        record.sheetWriteIdempotencyKey || `stk-idem-${record.knaRowId || record.id}`;
      const targetTab = INVESTMENT_TAB_DEFAULT_TITLES.stock_transactions;
      const sheetUrl =
        workspace.driveLinks?.investment?.url || workspace.driveLinks?.finance?.url || '';

      await patchStockTransactionSheetState(record.id, {
        sheetWriteIdempotencyKey: idempotencyKey,
        sheetTargetFile: 'KNA_Dau_tu',
        sheetTargetTab: targetTab,
        sheetWriteStatus: 'pending_sync',
        sheetWriteError: undefined,
      });

      try {
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (mode === 'live') {
          const idToken = await getCurrentFirebaseIdToken().catch(() => null);
          if (idToken) headers.Authorization = `Bearer ${idToken}`;
          const sheetsToken = getSheetsAccessToken();
          if (sheetsToken) headers['X-Google-Sheets-Token'] = sheetsToken;
        }

        const apiRes = await apiRequest<{
          ok?: boolean;
          status?: StockTransactionRecord['sheetWriteStatus'];
          updatedRange?: string;
          readbackVerified?: boolean;
          retryLocked?: boolean;
          sandboxMode?: boolean;
          attempts?: number;
          syncedAt?: string;
          message?: string;
        }>('/api/sheets/write/stock-transaction', {
          method: 'POST',
          headers,
          body: {
            mode,
            actor: activeV22Member,
            workspace,
            payload: {
              idempotencyKey,
              businessId: record.knaRowId,
              record,
              sheetUrl,
              tabName: targetTab,
            },
          },
          timeoutMs: 30_000,
        });
        if (!apiRes.ok) setLastApiTechnicalError(apiRes.technical);
        const data: {
          ok?: boolean;
          status?: NonNullable<StockTransactionRecord['sheetWriteStatus']>;
          updatedRange?: string;
          readbackVerified?: boolean;
          retryLocked?: boolean;
          sandboxMode?: boolean;
          attempts?: number;
          syncedAt?: string;
          message?: string;
        } = apiRes.ok ? apiRes.data : { message: apiRes.userMessage };

        const finalStatus: NonNullable<StockTransactionRecord['sheetWriteStatus']> =
          data.status ??
          (apiRes.ok && data.readbackVerified ? 'synced' : 'write_error');
        await patchStockTransactionSheetState(record.id, {
          sheetWriteStatus: finalStatus,
          sheetUpdatedRange: data.updatedRange,
          sheetReadbackVerified: Boolean(data.readbackVerified),
          sheetRetryLocked: Boolean(data.retryLocked) || finalStatus === 'needs_reconciliation',
          sheetSandboxMode: Boolean(data.sandboxMode),
          sheetWriteAttempts: data.attempts ?? (record.sheetWriteAttempts ?? 0) + 1,
          sheetSyncedAt: data.syncedAt,
          sheetWriteError:
            finalStatus === 'write_error' || finalStatus === 'needs_reconciliation'
              ? data.message
              : undefined,
        });

        if (mode === 'live') {
          void upsertLiveSheetSyncLedgerRecord({
            idempotencyKey,
            businessId: record.knaRowId,
            targetFile: 'KNA_Dau_tu',
            targetTab,
            status: finalStatus,
            updatedRange: data.updatedRange,
            readbackVerified: Boolean(data.readbackVerified),
            retryLocked: Boolean(data.retryLocked) || finalStatus === 'needs_reconciliation',
            attempts: data.attempts ?? (record.sheetWriteAttempts ?? 0) + 1,
            actorUid: activeV22Member.uid,
            actorEmail: activeV22Member.email,
            lastError:
              finalStatus === 'write_error' || finalStatus === 'needs_reconciliation'
                ? data.message
                : undefined,
            syncedAt: data.syncedAt,
          }).catch(() => {});
        }

        notify(
          finalStatus === 'synced'
            ? 'success'
            : finalStatus === 'pending_sync' || finalStatus === 'saved_local'
              ? 'info'
              : 'error',
          data.message || 'Đã xử lý đồng bộ giao dịch cổ phiếu về KNA_Dau_tu.',
        );
        return {
          ok: finalStatus === 'synced' || finalStatus === 'pending_sync' || finalStatus === 'saved_local',
          message: data.message || 'Đã xử lý đồng bộ giao dịch cổ phiếu.',
        };
      } catch (err) {
        const msg =
          err instanceof Error
            ? `Đã lưu tạm trên hệ thống nhưng chưa đồng bộ được Google Sheets (${err.message}).`
            : 'Đã lưu tạm trên hệ thống nhưng không kết nối được máy chủ đồng bộ KNA_Dau_tu.';
        await patchStockTransactionSheetState(record.id, {
          sheetWriteStatus: 'write_error',
          sheetWriteAttempts: (record.sheetWriteAttempts ?? 0) + 1,
          sheetWriteError: msg,
        });
        notify('error', msg);
        return { ok: false, message: msg };
      }
    },
    [activeV22Member, mode, workspace, patchStockTransactionSheetState, notify],
  );

  const addStockTransaction = useCallback(
    async (draft: Omit<StockTransactionRecord, 'id' | 'knaRowId' | 'updatedAt'>) => {
      if (!dataIsolation.canWriteInvestments) {
        const msg = 'Tài khoản hiện tại không được cấp quyền nhập giao dịch đầu tư (KNA_Dau_tu).';
        notify('error', msg);
        return { ok: false, message: msg };
      }
      const check = validateStockTransactionDraft({
        draft,
        existingTransactions: stockTransactions,
      });
      if (!check.ok) {
        notify('error', check.message);
        return check;
      }
      const now = new Date().toISOString();
      const knaRowId = `KNA-STK-${Date.now().toString(36).toUpperCase().slice(-6)}`;
      const idempotencyKey = `stk-idem-${knaRowId}`;
      const record: StockTransactionRecord = {
        ...draft,
        id: `stx_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        knaRowId,
        ticker: draft.ticker.trim().toUpperCase(),
        createdByUid: currentUser.uid,
        updatedAt: now,
        sheetWriteStatus: 'saved_local',
        sheetWriteIdempotencyKey: idempotencyKey,
        sheetTargetFile: 'KNA_Dau_tu',
        sheetTargetTab: INVESTMENT_TAB_DEFAULT_TITLES.stock_transactions,
        sheetWriteAttempts: 0,
        sheetReadbackVerified: false,
      };
      if (mode === 'live') {
        setLiveStockTransactions((prev) => [record, ...prev]);
        try {
          await saveLiveStockTransaction(record);
        } catch (err) {
          setLiveStockTransactions((prev) => prev.filter((item) => item.id !== record.id));
          const msg =
            err instanceof Error
              ? err.message
              : 'Không thể lưu giao dịch cổ phiếu lên cơ sở dữ liệu.';
          notify('error', msg);
          return { ok: false, message: msg };
        }
      } else {
        setDemoState((prev) => ({
          ...prev,
          stockTransactions: [record, ...(prev.stockTransactions ?? DEMO_STOCK_TRANSACTIONS)],
        }));
      }
      return dispatchStockTransactionSheetWrite(record);
    },
    [
      dataIsolation.canWriteInvestments,
      stockTransactions,
      currentUser.uid,
      mode,
      notify,
      dispatchStockTransactionSheetWrite,
    ],
  );

  const retryStockTransactionSheetWrite = useCallback(
    async (txId: string) => {
      const target = stockTransactions.find((item) => item.id === txId);
      if (!target) {
        return { ok: false, message: 'Không tìm thấy giao dịch cổ phiếu cần thử lại đồng bộ.' };
      }
      return dispatchStockTransactionSheetWrite(target);
    },
    [stockTransactions, dispatchStockTransactionSheetWrite],
  );

  const patchClosingPriceSheetState = useCallback(
    async (ticker: string, patch: Partial<StockClosingPriceRecord>) => {
      const normalizedTicker = ticker.trim().toUpperCase();
      if (mode === 'live') {
        const target = liveStockClosingPrices.find(
          (item) => item.ticker.toUpperCase() === normalizedTicker,
        );
        if (!target) return;
        const updated: StockClosingPriceRecord = { ...target, ...patch };
        setLiveStockClosingPrices((prev) =>
          prev.map((item) =>
            item.ticker.toUpperCase() === normalizedTicker ? updated : item,
          ),
        );
        try {
          await saveLiveStockClosingPrice(updated);
        } catch (err) {
          console.warn('Không thể cập nhật trạng thái đồng bộ giá đóng cửa lên Firestore:', err);
        }
      } else {
        setDemoState((prev) => ({
          ...prev,
          stockClosingPrices: (prev.stockClosingPrices ?? DEMO_STOCK_CLOSING_PRICES).map((item) =>
            item.ticker.toUpperCase() === normalizedTicker ? { ...item, ...patch } : item,
          ),
        }));
      }
    },
    [mode, liveStockClosingPrices],
  );

  const dispatchClosingPriceSheetWrite = useCallback(
    async (record: StockClosingPriceRecord): Promise<{ ok: boolean; message: string }> => {
      if (!activeV22Member) {
        return { ok: false, message: 'Không xác định được tài khoản đang thực hiện.' };
      }
      if (record.sheetRetryLocked || record.sheetWriteStatus === 'needs_reconciliation') {
        const msg = 'Dòng giá đóng cửa đang Cần đối chiếu và đã khóa gửi lại.';
        notify('error', msg);
        return { ok: false, message: msg };
      }
      const idempotencyKey =
        record.sheetWriteIdempotencyKey ||
        `price-idem-${record.ticker}-${record.priceDate || referenceDateISO}-${Date.now().toString(36)}`;
      const targetTab = INVESTMENT_TAB_DEFAULT_TITLES.closing_prices;
      const sheetUrl =
        workspace.driveLinks?.investment?.url || workspace.driveLinks?.finance?.url || '';

      await patchClosingPriceSheetState(record.ticker, {
        sheetWriteIdempotencyKey: idempotencyKey,
        sheetTargetFile: 'KNA_Dau_tu',
        sheetTargetTab: targetTab,
        sheetWriteStatus: 'pending_sync',
        sheetWriteError: undefined,
      });

      try {
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (mode === 'live') {
          const idToken = await getCurrentFirebaseIdToken().catch(() => null);
          if (idToken) headers.Authorization = `Bearer ${idToken}`;
          const sheetsToken = getSheetsAccessToken();
          if (sheetsToken) headers['X-Google-Sheets-Token'] = sheetsToken;
        }
        const apiRes = await apiRequest<{
          ok?: boolean;
          status?: StockClosingPriceRecord['sheetWriteStatus'];
          updatedRange?: string;
          readbackVerified?: boolean;
          retryLocked?: boolean;
          sandboxMode?: boolean;
          attempts?: number;
          syncedAt?: string;
          message?: string;
        }>('/api/sheets/write/closing-price', {
          method: 'POST',
          headers,
          body: {
            mode,
            actor: activeV22Member,
            workspace,
            payload: {
              idempotencyKey,
              businessId: `PRICE-${record.ticker}-${record.priceDate || referenceDateISO}`,
              record: {
                ...record,
                priceDate: record.priceDate || referenceDateISO,
              },
              entityId: workspace.entities[0]?.id || 'KNA-HOLDINGS',
              sheetUrl,
              tabName: targetTab,
            },
          },
          timeoutMs: 30_000,
        });
        if (!apiRes.ok) setLastApiTechnicalError(apiRes.technical);
        const data: {
          ok?: boolean;
          status?: NonNullable<StockClosingPriceRecord['sheetWriteStatus']>;
          updatedRange?: string;
          readbackVerified?: boolean;
          retryLocked?: boolean;
          sandboxMode?: boolean;
          attempts?: number;
          syncedAt?: string;
          message?: string;
        } = apiRes.ok ? apiRes.data : { message: apiRes.userMessage };
        const finalStatus: NonNullable<StockClosingPriceRecord['sheetWriteStatus']> =
          data.status ??
          (apiRes.ok && data.readbackVerified ? 'synced' : 'write_error');
        await patchClosingPriceSheetState(record.ticker, {
          sheetWriteStatus: finalStatus,
          sheetUpdatedRange: data.updatedRange,
          sheetReadbackVerified: Boolean(data.readbackVerified),
          sheetRetryLocked: Boolean(data.retryLocked) || finalStatus === 'needs_reconciliation',
          sheetSandboxMode: Boolean(data.sandboxMode),
          sheetWriteAttempts: data.attempts ?? (record.sheetWriteAttempts ?? 0) + 1,
          sheetSyncedAt: data.syncedAt,
          sheetWriteError:
            finalStatus === 'write_error' || finalStatus === 'needs_reconciliation'
              ? data.message
              : undefined,
        });
        notify(
          finalStatus === 'synced'
            ? 'success'
            : finalStatus === 'pending_sync' || finalStatus === 'saved_local'
              ? 'info'
              : 'error',
          data.message || `Đã xử lý đồng bộ giá đóng cửa ${record.ticker}.`,
        );
        return {
          ok: finalStatus === 'synced' || finalStatus === 'pending_sync' || finalStatus === 'saved_local',
          message: data.message || 'Đã cập nhật giá đóng cửa.',
        };
      } catch (err) {
        const msg =
          err instanceof Error
            ? `Đã lưu tạm giá đóng cửa nhưng chưa đồng bộ được Google Sheets (${err.message}).`
            : 'Không thể kết nối dịch vụ đồng bộ tab Giá đóng cửa.';
        await patchClosingPriceSheetState(record.ticker, {
          sheetWriteStatus: 'write_error',
          sheetWriteAttempts: (record.sheetWriteAttempts ?? 0) + 1,
          sheetWriteError: msg,
        });
        notify('error', msg);
        return { ok: false, message: msg };
      }
    },
    [activeV22Member, mode, workspace, referenceDateISO, patchClosingPriceSheetState, notify],
  );

  const upsertStockClosingPrice = useCallback(
    async (price: StockClosingPriceRecord) => {
      if (!dataIsolation.canWriteInvestments) {
        const msg = 'Tài khoản hiện tại không có quyền cập nhật giá đóng cửa.';
        notify('error', msg);
        return { ok: false, message: msg };
      }
      const ticker = price.ticker.trim().toUpperCase();
      if (!ticker) return { ok: false, message: 'Mã cổ phiếu không được để trống.' };
      if (price.closePrice !== null && (!Number.isFinite(price.closePrice) || price.closePrice <= 0)) {
        return { ok: false, message: 'Giá đóng cửa phải lớn hơn 0.' };
      }
      const priceDate = price.priceDate || referenceDateISO;
      const normalized: StockClosingPriceRecord = {
        ...price,
        ticker,
        priceDate,
        sheetWriteStatus: 'saved_local',
        sheetWriteIdempotencyKey: `price-idem-${ticker}-${priceDate}-${Date.now().toString(36)}`,
        sheetTargetFile: 'KNA_Dau_tu',
        sheetTargetTab: INVESTMENT_TAB_DEFAULT_TITLES.closing_prices,
        sheetWriteAttempts: 0,
        sheetReadbackVerified: false,
      };
      if (mode === 'live') {
        setLiveStockClosingPrices((prev) => [
          normalized,
          ...prev.filter((p) => p.ticker.toUpperCase() !== ticker),
        ]);
        try {
          await saveLiveStockClosingPrice(normalized);
        } catch (err) {
          const msg =
            err instanceof Error ? err.message : 'Không thể lưu giá đóng cửa lên cơ sở dữ liệu.';
          notify('error', msg);
          return { ok: false, message: msg };
        }
      } else {
        setDemoState((prev) => ({
          ...prev,
          stockClosingPrices: [
            normalized,
            ...(prev.stockClosingPrices ?? DEMO_STOCK_CLOSING_PRICES).filter(
              (p) => p.ticker.toUpperCase() !== ticker,
            ),
          ],
        }));
      }
      return dispatchClosingPriceSheetWrite(normalized);
    },
    [
      dataIsolation.canWriteInvestments,
      referenceDateISO,
      mode,
      notify,
      dispatchClosingPriceSheetWrite,
    ],
  );

  const retryClosingPriceSheetWrite = useCallback(
    async (ticker: string) => {
      const target = stockClosingPrices.find(
        (p) => p.ticker.toUpperCase() === ticker.trim().toUpperCase(),
      );
      if (!target) {
        return { ok: false, message: 'Không tìm thấy dòng giá đóng cửa cần thử lại.' };
      }
      return dispatchClosingPriceSheetWrite(target);
    },
    [stockClosingPrices, dispatchClosingPriceSheetWrite],
  );

  const patchInvestmentAccountSheetState = useCallback(
    async (accountId: string, patch: Partial<InvestmentAccountRecord>) => {
      if (mode === 'live') {
        const target = liveInvestmentAccounts.find((item) => item.id === accountId);
        if (!target) return;
        const updated: InvestmentAccountRecord = {
          ...target,
          ...patch,
          updatedAt: new Date().toISOString(),
        };
        setLiveInvestmentAccounts((prev) =>
          prev.map((item) => (item.id === accountId ? updated : item)),
        );
        try {
          await saveLiveInvestmentAccount(updated);
        } catch (err) {
          console.warn('Không thể cập nhật trạng thái đồng bộ tài khoản đầu tư lên Firestore:', err);
        }
      } else {
        setDemoState((prev) => ({
          ...prev,
          investmentAccounts: (prev.investmentAccounts ?? DEMO_INVESTMENT_ACCOUNTS).map((item) =>
            item.id === accountId ? { ...item, ...patch, updatedAt: new Date().toISOString() } : item,
          ),
        }));
      }
    },
    [mode, liveInvestmentAccounts],
  );

  const dispatchInvestmentAccountSheetWrite = useCallback(
    async (record: InvestmentAccountRecord): Promise<{ ok: boolean; message: string }> => {
      if (!activeV22Member) {
        return { ok: false, message: 'Không xác định được tài khoản đang thực hiện.' };
      }
      if (record.sheetRetryLocked || record.sheetWriteStatus === 'needs_reconciliation') {
        const msg = 'Tài khoản đầu tư đang Cần đối chiếu và đã khóa gửi lại.';
        notify('error', msg);
        return { ok: false, message: msg };
      }
      const idempotencyKey =
        record.sheetWriteIdempotencyKey || `acc-idem-${record.accountCode}-${record.id}`;
      const targetTab = INVESTMENT_TAB_DEFAULT_TITLES.investment_accounts;
      const sheetUrl =
        workspace.driveLinks?.investment?.url || workspace.driveLinks?.finance?.url || '';

      await patchInvestmentAccountSheetState(record.id, {
        sheetWriteIdempotencyKey: idempotencyKey,
        sheetTargetFile: 'KNA_Dau_tu',
        sheetTargetTab: targetTab,
        sheetWriteStatus: 'pending_sync',
        sheetWriteError: undefined,
      });

      try {
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (mode === 'live') {
          const idToken = await getCurrentFirebaseIdToken().catch(() => null);
          if (idToken) headers.Authorization = `Bearer ${idToken}`;
          const sheetsToken = getSheetsAccessToken();
          if (sheetsToken) headers['X-Google-Sheets-Token'] = sheetsToken;
        }
        const apiRes = await apiRequest<{
          ok?: boolean;
          status?: InvestmentAccountRecord['sheetWriteStatus'];
          updatedRange?: string;
          readbackVerified?: boolean;
          retryLocked?: boolean;
          sandboxMode?: boolean;
          attempts?: number;
          syncedAt?: string;
          message?: string;
        }>('/api/sheets/write/investment-account', {
          method: 'POST',
          headers,
          body: {
            mode,
            actor: activeV22Member,
            workspace,
            payload: {
              idempotencyKey,
              businessId: record.id,
              record,
              sheetUrl,
              tabName: targetTab,
            },
          },
          timeoutMs: 30_000,
        });
        if (!apiRes.ok) setLastApiTechnicalError(apiRes.technical);
        const data: {
          ok?: boolean;
          status?: NonNullable<InvestmentAccountRecord['sheetWriteStatus']>;
          updatedRange?: string;
          readbackVerified?: boolean;
          retryLocked?: boolean;
          sandboxMode?: boolean;
          attempts?: number;
          syncedAt?: string;
          message?: string;
        } = apiRes.ok ? apiRes.data : { message: apiRes.userMessage };
        const finalStatus: NonNullable<InvestmentAccountRecord['sheetWriteStatus']> =
          data.status ??
          (apiRes.ok && data.readbackVerified ? 'synced' : 'write_error');
        await patchInvestmentAccountSheetState(record.id, {
          sheetWriteStatus: finalStatus,
          sheetUpdatedRange: data.updatedRange,
          sheetReadbackVerified: Boolean(data.readbackVerified),
          sheetRetryLocked: Boolean(data.retryLocked) || finalStatus === 'needs_reconciliation',
          sheetSandboxMode: Boolean(data.sandboxMode),
          sheetWriteAttempts: data.attempts ?? (record.sheetWriteAttempts ?? 0) + 1,
          sheetSyncedAt: data.syncedAt,
          sheetWriteError:
            finalStatus === 'write_error' || finalStatus === 'needs_reconciliation'
              ? data.message
              : undefined,
        });
        notify(
          finalStatus === 'synced'
            ? 'success'
            : finalStatus === 'pending_sync' || finalStatus === 'saved_local'
              ? 'info'
              : 'error',
          data.message || `Đã xử lý đồng bộ tài khoản ${record.accountCode}.`,
        );
        return {
          ok: finalStatus === 'synced' || finalStatus === 'pending_sync' || finalStatus === 'saved_local',
          message: data.message || 'Đã xử lý tài khoản đầu tư.',
        };
      } catch (err) {
        const msg =
          err instanceof Error
            ? `Đã lưu tạm tài khoản nhưng chưa đồng bộ được Google Sheets (${err.message}).`
            : 'Không thể kết nối dịch vụ đồng bộ tab Danh mục tài khoản.';
        await patchInvestmentAccountSheetState(record.id, {
          sheetWriteStatus: 'write_error',
          sheetWriteAttempts: (record.sheetWriteAttempts ?? 0) + 1,
          sheetWriteError: msg,
        });
        notify('error', msg);
        return { ok: false, message: msg };
      }
    },
    [activeV22Member, mode, workspace, patchInvestmentAccountSheetState, notify],
  );

  const addInvestmentAccount = useCallback(
    async (draft: Omit<InvestmentAccountRecord, 'id' | 'updatedAt'>) => {
      if (!dataIsolation.canWriteInvestments) {
        const msg = 'Tài khoản hiện tại không có quyền thêm tài khoản đầu tư.';
        notify('error', msg);
        return { ok: false, message: msg };
      }
      if (!draft.accountCode.trim() || !draft.brokerOrBank.trim()) {
        return { ok: false, message: 'Vui lòng nhập mã tài khoản và tên công ty chứng khoán / ngân hàng.' };
      }
      const id = `inv_acc_${Date.now().toString(36)}`;
      const accountCode = draft.accountCode.trim().toUpperCase();
      const record: InvestmentAccountRecord = {
        ...draft,
        id,
        accountCode,
        brokerOrBank: draft.brokerOrBank.trim(),
        updatedAt: new Date().toISOString(),
        sheetWriteStatus: 'saved_local',
        sheetWriteIdempotencyKey: `acc-idem-${accountCode}-${id}`,
        sheetTargetFile: 'KNA_Dau_tu',
        sheetTargetTab: INVESTMENT_TAB_DEFAULT_TITLES.investment_accounts,
        sheetWriteAttempts: 0,
        sheetReadbackVerified: false,
      };
      if (mode === 'live') {
        setLiveInvestmentAccounts((prev) => [record, ...prev]);
        try {
          await saveLiveInvestmentAccount(record);
        } catch (err) {
          setLiveInvestmentAccounts((prev) => prev.filter((item) => item.id !== record.id));
          const msg =
            err instanceof Error
              ? err.message
              : 'Không thể lưu tài khoản đầu tư lên cơ sở dữ liệu.';
          notify('error', msg);
          return { ok: false, message: msg };
        }
      } else {
        setDemoState((prev) => ({
          ...prev,
          investmentAccounts: [record, ...(prev.investmentAccounts ?? DEMO_INVESTMENT_ACCOUNTS)],
        }));
      }
      return dispatchInvestmentAccountSheetWrite(record);
    },
    [dataIsolation.canWriteInvestments, mode, notify, dispatchInvestmentAccountSheetWrite],
  );

  const retryInvestmentAccountSheetWrite = useCallback(
    async (accountId: string) => {
      const target = investmentAccounts.find((item) => item.id === accountId);
      if (!target) {
        return { ok: false, message: 'Không tìm thấy tài khoản đầu tư cần thử lại.' };
      }
      return dispatchInvestmentAccountSheetWrite(target);
    },
    [investmentAccounts, dispatchInvestmentAccountSheetWrite],
  );

  const evaluateTabAccess = useCallback(
    (tabId: SidebarTabId): TabAccessResult =>
      evaluateMemberTabAccess(activeV22Member, tabId, {
        projects,
        memberships: projectMemberships,
        tasks: projectTasks,
      }),
    [activeV22Member, projects, projectMemberships, projectTasks],
  );

  // Cô lập dữ liệu chặt chẽ theo quyền ngay tại lớp Context (đồng bộ với UI, API & Firestore Rules)
  // Khắc phục triệt để lỗi Quản lý quỹ đọc được Tiền thực nhận khách hàng / Hợp đồng / Số dư ngân hàng.
  const assignedProjectContractIds = useMemo(() => {
    if (!activeV22Member) return new Set<string>();
    const activeProjectIds = new Set(
      projectMemberships
        .filter((m) => m.uid === activeV22Member.uid && m.active)
        .map((m) => m.projectId),
    );
    return new Set(
      projects.filter((p) => activeProjectIds.has(p.id)).map((p) => p.contractId),
    );
  }, [activeV22Member, projectMemberships, projects]);

  const scopedContracts = useMemo(() => {
    if (dataIsolation.canReadContractsAndReceipts) return contracts;
    if (assignedProjectContractIds.size > 0) {
      return contracts.filter((c) => assignedProjectContractIds.has(c.id));
    }
    return [];
  }, [dataIsolation.canReadContractsAndReceipts, contracts, assignedProjectContractIds]);

  const scopedReceiptAllocations = useMemo(() => {
    if (dataIsolation.canReadContractsAndReceipts) return receiptAllocations;
    return [];
  }, [dataIsolation.canReadContractsAndReceipts, receiptAllocations]);

  const scopedBankAccounts = useMemo(() => {
    if (dataIsolation.canReadBankLedgers) return bankAccounts;
    return [];
  }, [dataIsolation.canReadBankLedgers, bankAccounts]);

  const scopedTransactions = useMemo(() => {
    if (dataIsolation.canReadBankLedgers) return transactions;
    return [];
  }, [dataIsolation.canReadBankLedgers, transactions]);

  const scopedExpenses = useMemo(() => {
    if (dataIsolation.canReadOperatingExpenses) return expenses;
    if (dataIsolation.canReadCommonFund) {
      return expenses.filter((e) => e.sourceRole === 'shared_fund');
    }
    return [];
  }, [dataIsolation.canReadOperatingExpenses, dataIsolation.canReadCommonFund, expenses]);

  const scopedInvestments = useMemo(() => {
    if (dataIsolation.canReadInvestments) return investments;
    return [];
  }, [dataIsolation.canReadInvestments, investments]);

  const scopedInvestmentCashflows = useMemo(() => {
    if (dataIsolation.canReadInvestments) return investmentCashflows;
    return [];
  }, [dataIsolation.canReadInvestments, investmentCashflows]);

  const scopedAllocationAnalysis = useMemo(() => {
    if (dataIsolation.canReadContractsAndReceipts) return allocationAnalysis;
    return analyzeReceiptAllocations({
      transactions: [],
      allocations: [],
      contracts: [],
    });
  }, [dataIsolation.canReadContractsAndReceipts, allocationAnalysis]);

  const submitTabAccessRequest = useCallback(
    async (input: {
      tabId: SidebarTabId;
      requestedActions: TabGranularActionId[];
      requestedEntities: string[];
      reason: string;
    }) => {
      const tabDef = SIDEBAR_TAB_MAP[input.tabId];
      const preferredRole: IamRoleId =
        activeV22Member?.roles?.[0] ??
        (input.tabId === 'common_fund'
          ? 'FUND_MANAGER'
          : input.tabId === 'archive'
            ? 'ACCOUNTANT'
            : input.tabId === 'investments' || input.tabId === 'forecast'
              ? 'FINANCE_MANAGER'
              : 'VIEWER');
      const fullReason = `[Xin mở khóa tab: ${tabDef.labelVi}] ${input.reason.trim()}`;
      return submitAccessRequest({
        fullName: activeV22Member?.displayName || currentUser.displayName,
        department: activeV22Member?.department || 'KNA Group',
        title: activeV22Member?.title || 'Thành viên KNA',
        requestedRole: preferredRole,
        requestedEntities: input.requestedEntities,
        requestedTabs: [input.tabId],
        requestedActions: input.requestedActions,
        reason: fullReason,
      });
    },
    [activeV22Member, currentUser.displayName, submitAccessRequest],
  );

  const patchExpenseSheetState = useCallback(
    async (expenseId: string, patch: Partial<ExpenseRecord>) => {
      if (mode === 'live') {
        const target = liveExpenses.find((e) => e.id === expenseId);
        if (!target) return;
        const updated: ExpenseRecord = { ...target, ...patch, updatedAt: new Date().toISOString() };
        setLiveExpenses((prev) => prev.map((e) => (e.id === expenseId ? updated : e)));
        try {
          await saveLiveExpenseWithBusinessKey(updated);
        } catch (err) {
          console.warn('Không thể cập nhật trạng thái đồng bộ chi phí lên Firestore:', err);
        }
      } else {
        setDemoState((prev) => ({
          ...prev,
          expenses: prev.expenses.map((e) =>
            e.id === expenseId ? { ...e, ...patch, updatedAt: new Date().toISOString() } : e,
          ),
        }));
      }
    },
    [mode, liveExpenses],
  );

  const canConfirmCommonFundVoucher = useMemo(() => {
    if (!activeV22Member) return false;
    if (isDesignatedRootAdminEmail(activeV22Member.email)) return true;
    const access = evaluateTabAccess('common_fund');
    return access.actions.includes('approve') || access.actions.includes('reconcile');
  }, [activeV22Member, evaluateTabAccess]);

  const dispatchCommonFundServerWrite = useCallback(
    async (
      record: ExpenseRecord,
    ): Promise<{
      ok: boolean;
      sheetFixedRowId?: string;
      status?: ExpenseRecord['sheetWriteStatus'];
      message: string;
    }> => {
      if (!activeV22Member) {
        return { ok: false, message: 'Không xác định được tài khoản đang thực hiện.' };
      }
      if (record.commonFundOperationKind === 'planned_unpaid') {
        const msg =
          'Khoản dự kiến chưa chi chỉ lưu tạm để theo dõi, không tự động ghi thành khoản chi thực tế vào Nhật ký quỹ.';
        notify('info', msg);
        return { ok: true, status: 'saved_local', message: msg };
      }
      if (record.sheetRetryLocked || record.sheetWriteStatus === 'needs_reconciliation') {
        const msg =
          'Giao dịch đang ở trạng thái Cần đối chiếu và đã khóa gửi lại để tránh phát sinh dòng trùng trên Nhật ký quỹ.';
        notify('error', msg);
        return { ok: false, message: msg };
      }

      const idempotencyKey =
        record.sheetWriteIdempotencyKey || `cf-idem-${record.knaRowId || record.id}`;
      const knaRowId = record.knaRowId || generateImmutableKnaRowId('CP');
      const targetTab = workspace.sheetTabNames?.commonFundJournal?.trim() || 'Nhật ký quỹ';
      const txType: CommonFundTxType =
        record.commonFundTxType &&
        (COMMON_FUND_TX_TYPES as readonly string[]).includes(record.commonFundTxType)
          ? (record.commonFundTxType as CommonFundTxType)
          : 'Chi';
      const expenseGroup: CommonFundExpenseGroup =
        (COMMON_FUND_EXPENSE_GROUPS as readonly string[]).includes(record.category)
          ? (record.category as CommonFundExpenseGroup)
          : 'Khác';
      const rawNormalizedSource = normalizeCommonFundPaymentSource(
        record.commonFundPaymentSource ?? '',
      );
      const paymentSource: CommonFundPaymentSource =
        rawNormalizedSource === 'Ứng hộ cá nhân' ? 'Ứng hộ cá nhân' : 'Tiền quỹ';
      const beneficiaryUnit: CommonFundBeneficiaryUnit =
        record.commonFundBeneficiaryUnit &&
        (COMMON_FUND_BENEFICIARY_UNITS as readonly string[]).includes(
          record.commonFundBeneficiaryUnit,
        )
          ? (record.commonFundBeneficiaryUnit as CommonFundBeneficiaryUnit)
          : 'Chi phí chung';
      const voucherStatus: CommonFundVoucherStatus =
        canConfirmCommonFundVoucher &&
        record.commonFundVoucherStatus &&
        (COMMON_FUND_VOUCHER_STATUSES as readonly string[]).includes(record.commonFundVoucherStatus)
          ? (record.commonFundVoucherStatus as CommonFundVoucherStatus)
          : 'Chờ kiểm tra';

      await patchExpenseSheetState(record.id, {
        knaRowId,
        sheetWriteIdempotencyKey: idempotencyKey,
        sheetTargetFile: 'KNA_Quy_chi_chung',
        sheetTargetTab: targetTab,
        sheetWriteStatus: 'pending_sync',
        sheetWriteError: undefined,
      });

      try {
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (mode === 'live') {
          const idToken = await getCurrentFirebaseIdToken().catch(() => null);
          if (idToken) headers.Authorization = `Bearer ${idToken}`;
          const sheetsToken = getSheetsAccessToken();
          if (sheetsToken) headers['X-Google-Sheets-Token'] = sheetsToken;
        }

        const apiRes = await apiRequest<{
          ok?: boolean;
          status?: ExpenseRecord['sheetWriteStatus'];
          sheetFixedRowId?: string;
          updatedRange?: string;
          readbackVerified?: boolean;
          retryLocked?: boolean;
          checkStatus?: string;
          controlStatus?: string;
          sandboxMode?: boolean;
          attempts?: number;
          syncedAt?: string;
          message?: string;
        }>('/api/sheets/write/common-fund', {
          method: 'POST',
          headers,
          body: {
            mode,
            actor: activeV22Member,
            workspace,
            payload: {
              idempotencyKey,
              knaRowId,
              businessId: record.id,
              entryCode: record.code,
              date: record.incurredDate || record.dueDate || referenceDateISO,
              entityId: record.entityId,
              txType,
              description: record.description,
              expenseGroup,
              amount: record.plannedAmount,
              vendor: record.vendor,
              note: record.unplannedReason || '',
              paymentSource,
              counterStatementKey: record.commonFundCounterStatementKey || '',
              voucherLink: record.commonFundVoucherLink || '',
              beneficiaryUnit,
              originalTxId: record.commonFundOriginalTxId || '',
              voucherStatus,
              sheetUrl: workspace.driveLinks?.shared_fund?.url || '',
              tabName: targetTab,
            },
          },
          timeoutMs: 30_000,
        });
        if (!apiRes.ok) setLastApiTechnicalError(apiRes.technical);
        const data: {
          ok?: boolean;
          status?: NonNullable<ExpenseRecord['sheetWriteStatus']>;
          sheetFixedRowId?: string;
          updatedRange?: string;
          readbackVerified?: boolean;
          retryLocked?: boolean;
          checkStatus?: string;
          controlStatus?: string;
          sandboxMode?: boolean;
          attempts?: number;
          syncedAt?: string;
          message?: string;
        } = apiRes.ok ? apiRes.data : { message: apiRes.userMessage };

        const finalStatus: NonNullable<ExpenseRecord['sheetWriteStatus']> =
          data.status ??
          (apiRes.ok && data.readbackVerified ? 'synced' : 'write_error');
        await patchExpenseSheetState(record.id, {
          sheetWriteStatus: finalStatus,
          sheetFixedRowId: data.sheetFixedRowId || record.sheetFixedRowId,
          sheetUpdatedRange: data.updatedRange,
          sheetReadbackVerified: Boolean(data.readbackVerified),
          sheetRetryLocked: Boolean(data.retryLocked) || finalStatus === 'needs_reconciliation',
          sheetCheckStatus: data.checkStatus,
          sheetControlStatus: data.controlStatus,
          sheetSandboxMode: Boolean(data.sandboxMode),
          sheetWriteAttempts: data.attempts ?? (record.sheetWriteAttempts ?? 0) + 1,
          sheetSyncedAt: data.syncedAt,
          sheetWriteError:
            finalStatus === 'write_error' || finalStatus === 'needs_reconciliation'
              ? data.message
              : undefined,
        });

        if (mode === 'live') {
          void upsertLiveSheetSyncLedgerRecord({
            idempotencyKey,
            businessId: knaRowId,
            sheetFixedRowId: data.sheetFixedRowId,
            targetFile: 'KNA_Quy_chi_chung',
            targetTab,
            status: finalStatus,
            updatedRange: data.updatedRange,
            readbackVerified: Boolean(data.readbackVerified),
            retryLocked: Boolean(data.retryLocked) || finalStatus === 'needs_reconciliation',
            attempts: data.attempts ?? (record.sheetWriteAttempts ?? 0) + 1,
            actorUid: activeV22Member.uid,
            actorEmail: activeV22Member.email,
            lastError:
              finalStatus === 'write_error' || finalStatus === 'needs_reconciliation'
                ? data.message
                : undefined,
            syncedAt: data.syncedAt,
          }).catch(() => {});
        }

        if (mode === 'live' && finalStatus === 'synced') {
          // Đồng bộ lại ngay nguồn Google Sheets để màn hình đọc trực tiếp từ sổ gốc
          void syncNineTabFinancialOverviewNow(true).catch(() => {});
        }

        notify(
          finalStatus === 'synced'
            ? 'success'
            : finalStatus === 'pending_sync' || finalStatus === 'saved_local'
              ? 'info'
              : 'error',
          data.message || 'Đã xử lý ghi Quỹ chung về Google Sheets.',
        );
        return {
          ok: finalStatus === 'synced' || finalStatus === 'pending_sync',
          sheetFixedRowId: data.sheetFixedRowId || record.sheetFixedRowId,
          status: finalStatus,
          message: data.message || 'Hoàn tất.',
        };
      } catch (err) {
        const msg =
          err instanceof Error
            ? `Đã lưu tạm trên hệ thống nhưng lỗi kết nối khi ghi Google Sheets: ${err.message}`
            : 'Đã lưu tạm nhưng không thể kết nối dịch vụ ghi Google Sheets.';
        await patchExpenseSheetState(record.id, {
          sheetWriteStatus: 'write_error',
          sheetWriteAttempts: (record.sheetWriteAttempts ?? 0) + 1,
          sheetWriteError: msg,
        });
        notify('error', msg);
        return { ok: false, status: 'write_error', message: msg };
      }
    },
    [
      activeV22Member,
      canConfirmCommonFundVoucher,
      mode,
      workspace,
      referenceDateISO,
      patchExpenseSheetState,
      syncNineTabFinancialOverviewNow,
      notify,
    ],
  );

  const createCommonFundExpenseWithSheetSync = useCallback(
    async (input: {
      date: string;
      entityId: string;
      operationKind?: CommonFundOperationKind;
      txType?: CommonFundTxType;
      expenseGroup?: CommonFundExpenseGroup;
      category?: string;
      vendor: string;
      description: string;
      amount: number;
      paymentSource?: CommonFundPaymentSource | 'Tôi ứng trước';
      beneficiaryUnit?: CommonFundBeneficiaryUnit;
      voucherLink?: string;
      counterStatementKey?: string;
      originalTxId?: string;
      voucherStatus?: CommonFundVoucherStatus;
      paymentStatus?: 'paid' | 'pending';
      note?: string;
    }) => {
      if (!dataIsolation.canWriteCommonFund) {
        const msg = 'Bạn không có quyền ghi chi tiêu Quỹ chung (KNA_Quy_chi_chung).';
        notify('error', msg);
        return { ok: false, message: msg };
      }
      const amount = Math.round(Number(input.amount) || 0);
      if (amount <= 0 || !input.description.trim()) {
        const msg = 'Vui lòng nhập đầy đủ nội dung chi và số tiền hợp lệ (> 0).';
        notify('error', msg);
        return { ok: false, message: msg };
      }

      const operationKind: CommonFundOperationKind =
        input.operationKind ??
        (input.paymentStatus === 'pending' ? 'planned_unpaid' : 'actual_fund_expense');

      const resolvedTxType: CommonFundTxType =
        input.txType ??
        (operationKind === 'advance_reimbursement'
          ? 'Bù ứng hộ'
          : operationKind === 'expense_refund'
            ? 'Hoàn chi'
            : 'Chi');

      const inputNormalizedSource = normalizeCommonFundPaymentSource(input.paymentSource ?? '');
      const normalizedPaymentSource: CommonFundPaymentSource =
        operationKind === 'personal_advance_expense'
          ? 'Ứng hộ cá nhân'
          : operationKind === 'advance_reimbursement'
            ? 'Tiền quỹ'
            : inputNormalizedSource === 'Ứng hộ cá nhân'
              ? 'Ứng hộ cá nhân'
              : 'Tiền quỹ';

      const resolvedExpenseGroup: CommonFundExpenseGroup =
        input.expenseGroup ??
        ((COMMON_FUND_EXPENSE_GROUPS as readonly string[]).includes(input.category || '')
          ? (input.category as CommonFundExpenseGroup)
          : 'Khác');

      const resolvedBeneficiaryUnit: CommonFundBeneficiaryUnit =
        input.beneficiaryUnit ?? 'Chi phí chung';

      // Chỉ người có quyền xác nhận chứng từ mới được đặt cột Q khác "Chờ kiểm tra"
      const resolvedVoucherStatus: CommonFundVoucherStatus =
        canConfirmCommonFundVoucher && input.voucherStatus ? input.voucherStatus : 'Chờ kiểm tra';

      const now = new Date().toISOString();
      const txDate = isValidCalendarDate(input.date) ? input.date : referenceDateISO;
      const knaRowId = generateImmutableKnaRowId('CP');
      const idempotencyKey = `cf-idem-${knaRowId}`;
      const code = `QCC-${txDate.replace(/-/g, '').slice(2)}-${knaRowId.slice(-4)}`;
      const targetTab = workspace.sheetTabNames?.commonFundJournal?.trim() || 'Nhật ký quỹ';
      const isPlannedOnly = operationKind === 'planned_unpaid';

      const record: ExpenseRecord = {
        id: buildDocIdFromKnaRowId('cp-sh', knaRowId),
        knaRowId,
        sourceTabName: targetTab,
        syncStatus: 'active',
        code,
        entityId: input.entityId,
        sourceRole: 'shared_fund',
        department: resolvedBeneficiaryUnit,
        vendor: input.vendor.trim() || 'Chi trực tiếp Quỹ chung',
        category: resolvedExpenseGroup,
        description: input.description.trim(),
        incurredDate: txDate,
        planType: isPlannedOnly ? 'planned' : 'unplanned',
        recurrenceType: 'one_off',
        costBehavior: 'variable',
        dueDate: txDate,
        plannedAmount: amount,
        incurredAmount: isPlannedOnly ? 0 : amount,
        actualPaidAmount: isPlannedOnly ? 0 : amount,
        latestPaymentDate: isPlannedOnly ? undefined : txDate,
        confirmedUnpaid: isPlannedOnly,
        unplannedReason: input.note?.trim() || undefined,
        status: isPlannedOnly ? 'pending' : 'paid',
        version: 1,
        updatedAt: now,
        commonFundTxType: resolvedTxType,
        commonFundPaymentSource: normalizedPaymentSource,
        commonFundCounterStatementKey: input.counterStatementKey?.trim() || undefined,
        commonFundVoucherLink: input.voucherLink?.trim() || undefined,
        commonFundBeneficiaryUnit: resolvedBeneficiaryUnit,
        commonFundOriginalTxId: input.originalTxId?.trim() || undefined,
        commonFundVoucherStatus: resolvedVoucherStatus,
        commonFundOperationKind: operationKind,
        sheetWriteStatus: 'saved_local',
        sheetWriteIdempotencyKey: idempotencyKey,
        sheetTargetFile: 'KNA_Quy_chi_chung',
        sheetTargetTab: targetTab,
        sheetWriteAttempts: 0,
        sheetReadbackVerified: false,
      };

      if (mode === 'live') {
        await saveLiveExpenseWithBusinessKey(record);
        setLiveExpenses((prev) => [record, ...prev]);
      } else {
        setDemoState((prev) => ({
          ...prev,
          expenses: [record, ...prev.expenses],
        }));
      }

      // QUY TẮC BẮT BUỘC V3.1.1: Khoản dự kiến chưa chi KHÔNG tự ghi vào Nhật ký quỹ
      if (isPlannedOnly) {
        const msg =
          'Đã lưu khoản dự kiến chưa chi vào danh sách theo dõi (chưa ghi vào Nhật ký quỹ cho đến khi chi thực tế).';
        notify('info', msg);
        return { ok: true, record, message: msg };
      }

      const writeRes = await dispatchCommonFundServerWrite(record);
      return {
        ok: writeRes.ok,
        record: {
          ...record,
          sheetFixedRowId: writeRes.sheetFixedRowId || record.sheetFixedRowId,
          sheetWriteStatus: writeRes.status || record.sheetWriteStatus,
        },
        sheetFixedRowId: writeRes.sheetFixedRowId,
        status: writeRes.status,
        message: writeRes.message,
      };
    },
    [
      dataIsolation.canWriteCommonFund,
      canConfirmCommonFundVoucher,
      mode,
      referenceDateISO,
      workspace,
      dispatchCommonFundServerWrite,
      notify,
    ],
  );

  const retryCommonFundSheetWrite = useCallback(
    async (expenseId: string) => {
      const target = expenses.find((e) => e.id === expenseId);
      if (!target) {
        return { ok: false, message: 'Không tìm thấy dòng chi tiêu Quỹ chung cần thử lại.' };
      }
      if (target.commonFundOperationKind === 'planned_unpaid') {
        return {
          ok: false,
          message: 'Khoản dự kiến chưa chi không thể gửi trực tiếp vào Nhật ký quỹ.',
        };
      }
      if (target.sheetRetryLocked || target.sheetWriteStatus === 'needs_reconciliation') {
        const msg =
          'Dòng giao dịch đang Cần đối chiếu và đã khóa nút gửi lại. Vui lòng kiểm tra Google Sheets trước khi xử lý.';
        notify('error', msg);
        return { ok: false, message: msg };
      }
      return dispatchCommonFundServerWrite(target);
    },
    [expenses, dispatchCommonFundServerWrite, notify],
  );

  const updateCommonFundVoucherStatus = useCallback(
    async (expenseId: string, nextStatus: CommonFundVoucherStatus) => {
      if (!canConfirmCommonFundVoucher) {
        const msg =
          'Bạn không có quyền xác nhận chứng từ (cột Q). Chỉ người có quyền duyệt/đối soát Quỹ chung hoặc Root Admin được cập nhật.';
        notify('error', msg);
        return { ok: false, message: msg };
      }
      const target = expenses.find((e) => e.id === expenseId);
      if (!target) {
        return { ok: false, message: 'Không tìm thấy giao dịch Quỹ chung.' };
      }
      await patchExpenseSheetState(expenseId, {
        commonFundVoucherStatus: nextStatus,
        sheetControlStatus:
          nextStatus === 'Đã xác nhận' && target.commonFundVoucherLink
            ? 'Đã đủ điều kiện chứng từ'
            : 'Đã ghi sổ',
      });
      notify('success', `Đã cập nhật Xác nhận chứng từ sang "${nextStatus}".`);
      return { ok: true, message: `Đã cập nhật trạng thái chứng từ: ${nextStatus}` };
    },
    [canConfirmCommonFundVoucher, expenses, patchExpenseSheetState, notify],
  );

  const persistCommonFundProposal = useCallback(
    async (proposal: CommonFundProposalRecord) => {
      if (mode === 'live') {
        await saveLiveCommonFundProposal(proposal);
        setLiveCommonFundProposals((prev) => {
          const exists = prev.some((p) => p.id === proposal.id);
          return exists
            ? prev.map((p) => (p.id === proposal.id ? proposal : p))
            : [proposal, ...prev];
        });
      } else {
        setDemoState((prev) => {
          const list = prev.commonFundProposals ?? buildDemoCommonFundProposals(DEMO_REFERENCE_DATE);
          const exists = list.some((p) => p.id === proposal.id);
          return {
            ...prev,
            commonFundProposals: exists
              ? list.map((p) => (p.id === proposal.id ? proposal : p))
              : [proposal, ...list],
          };
        });
      }
    },
    [mode],
  );

  const submitCommonFundProposal = useCallback(
    async (input: {
      rawChatMessage: string;
      date: string;
      entityId: string;
      description: string;
      amount: number;
      expenseGroup: CommonFundExpenseGroup;
      beneficiaryUnit: CommonFundBeneficiaryUnit;
      vendor?: string;
      note?: string;
      voucherLink?: string;
      hasReceiptAttachment?: boolean;
      receiptFileName?: string;
      alreadyPaidByEmployee: boolean;
      requestedFundingMode?: 'personal_advance' | 'fund_cash';
    }): Promise<{ ok: boolean; proposal?: CommonFundProposalRecord; message: string }> => {
      if (!dataIsolation.canProposeCommonFund || !activeV22Member) {
        const msg = 'Tài khoản chưa đủ điều kiện gửi đề xuất Quỹ chung.';
        notify('error', msg);
        return { ok: false, message: msg };
      }
      const amount = Math.round(Number(input.amount) || 0);
      if (amount <= 0 || !input.description.trim()) {
        const msg = 'Vui lòng cung cấp đủ nội dung chi và số tiền hợp lệ (> 0).';
        notify('error', msg);
        return { ok: false, message: msg };
      }

      const nowISO = new Date().toISOString();
      const txDate = isValidCalendarDate(input.date) ? input.date : referenceDateISO;
      const suffix = `${Date.now().toString(36).slice(-4)}${Math.random().toString(36).slice(2, 4)}`.toUpperCase();
      const proposal: CommonFundProposalRecord = {
        id: `cfp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        code: `DXQ-${txDate.slice(2, 7).replace('-', '')}-${suffix.slice(-4)}`,
        requesterUid: activeV22Member.uid,
        requesterEmail: activeV22Member.email,
        requesterName: activeV22Member.displayName || currentUser.displayName,
        rawChatMessage: input.rawChatMessage.trim().slice(0, 1500) || input.description.trim(),
        date: txDate,
        entityId: input.entityId || workspace.entities[0]?.id || 'KNA-HOLDINGS',
        description: input.description.trim(),
        amount,
        expenseGroup: input.expenseGroup,
        beneficiaryUnit: input.beneficiaryUnit,
        vendor: input.vendor?.trim() || activeV22Member.displayName || currentUser.displayName,
        note: input.note?.trim() || undefined,
        voucherLink: input.voucherLink?.trim() || undefined,
        hasReceiptAttachment: Boolean(input.hasReceiptAttachment),
        receiptFileName: input.receiptFileName?.trim() || undefined,
        requestedFundingMode:
          input.requestedFundingMode ??
          (input.alreadyPaidByEmployee ? 'personal_advance' : 'fund_cash'),
        alreadyPaidByEmployee: Boolean(input.alreadyPaidByEmployee),
        status: 'pending_review',
        createdAt: nowISO,
        updatedAt: nowISO,
      };

      await persistCommonFundProposal(proposal);

      // Thông báo cho Chị A (FUND_MANAGER) và Root Admin/Admin có quyền duyệt Quỹ chung
      const approvers = v22Members.filter((m) => {
        if (m.status !== 'ACTIVE' || m.uid === activeV22Member.uid) return false;
        const iso = resolveMemberDataIsolation(m);
        return iso.canApproveCommonFund;
      });
      const recipientUids = Array.from(new Set(approvers.map((m) => m.uid)));
      for (const uid of recipientUids) {
        await pushIamNotification({
          recipientUid: uid,
          eventType: 'approval_pending',
          title: `Đề xuất Quỹ chung mới · ${proposal.code}`,
          summary: `${proposal.requesterName} đề xuất ${proposal.amount.toLocaleString('vi-VN')} ₫ — "${proposal.description}" (${
            proposal.alreadyPaidByEmployee ? 'NV đã ứng trước' : 'Hỏi quỹ còn hay hết'
          }).`,
          priority: 'high',
          targetTab: 'common_fund',
          targetRecordId: proposal.id,
        });
      }

      const msg = `Đã gửi đề xuất ${proposal.code} (${proposal.amount.toLocaleString('vi-VN')} ₫) tới Chị A duyệt và báo tình trạng quỹ.`;
      notify('success', msg);
      return { ok: true, proposal, message: msg };
    },
    [
      dataIsolation.canProposeCommonFund,
      activeV22Member,
      currentUser.displayName,
      referenceDateISO,
      workspace.entities,
      persistCommonFundProposal,
      v22Members,
      pushIamNotification,
      notify,
    ],
  );

  const reviewCommonFundProposal = useCallback(
    async (input: {
      proposalId: string;
      decision: 'approve_personal_advance' | 'approve_fund_cash' | 'reject';
      reviewNote?: string;
      overrides?: {
        date?: string;
        entityId?: string;
        description?: string;
        amount?: number;
        expenseGroup?: CommonFundExpenseGroup;
        beneficiaryUnit?: CommonFundBeneficiaryUnit;
        vendor?: string;
        voucherLink?: string;
        note?: string;
        voucherStatus?: CommonFundVoucherStatus;
      };
    }): Promise<{
      ok: boolean;
      proposal?: CommonFundProposalRecord;
      sheetFixedRowId?: string;
      message: string;
    }> => {
      if (!dataIsolation.canApproveCommonFund || !activeV22Member) {
        const msg = 'Chỉ phụ trách Quỹ chung (Chị A) hoặc Quản trị viên mới có quyền duyệt đề xuất Quỹ chung.';
        notify('error', msg);
        return { ok: false, message: msg };
      }

      const target = commonFundProposals.find((p) => p.id === input.proposalId);
      if (!target) {
        const msg = 'Không tìm thấy đề xuất Quỹ chung cần xử lý.';
        notify('error', msg);
        return { ok: false, message: msg };
      }
      if (target.status !== 'pending_review') {
        const msg = `Đề xuất ${target.code} đã được xử lý trước đó.`;
        notify('info', msg);
        return { ok: false, proposal: target, message: msg };
      }

      const nowISO = new Date().toISOString();
      const reviewNote = input.reviewNote?.trim() || undefined;

      if (input.decision === 'reject') {
        const updated: CommonFundProposalRecord = {
          ...target,
          status: 'rejected',
          reviewNote: reviewNote || 'Chưa phù hợp quy định chi Quỹ chung.',
          reviewedByUid: activeV22Member.uid,
          reviewedByEmail: activeV22Member.email,
          reviewedByName: activeV22Member.displayName || currentUser.displayName,
          reviewedAt: nowISO,
          updatedAt: nowISO,
        };
        await persistCommonFundProposal(updated);
        if (target.requesterUid && target.requesterUid !== activeV22Member.uid) {
          await pushIamNotification({
            recipientUid: target.requesterUid,
            eventType: 'approval_rejected',
            title: `Từ chối đề xuất Quỹ chung ${target.code}`,
            summary: `${updated.reviewedByName} đã từ chối khoản "${target.description}" (${target.amount.toLocaleString('vi-VN')} ₫). Lý do: ${updated.reviewNote}`,
            priority: 'medium',
            targetTab: 'common_fund',
            targetRecordId: target.id,
          });
        }
        const msg = `Đã từ chối đề xuất ${target.code} và thông báo cho ${target.requesterName}.`;
        notify('info', msg);
        return { ok: true, proposal: updated, message: msg };
      }

      // Duyệt & ghi trực tiếp vào Google Sheets (KNA_Quy_chi_chung · Nhật ký quỹ)
      const isPersonalAdvance = input.decision === 'approve_personal_advance';
      const fundAvailabilityNotice: CommonFundFundingNotice = isPersonalAdvance
        ? 'fund_empty_advance_first'
        : 'fund_available_pay_direct';
      const mergedDate = input.overrides?.date || target.date;
      const mergedEntityId = input.overrides?.entityId || target.entityId;
      const mergedDescription = input.overrides?.description?.trim() || target.description;
      const mergedAmount = Math.round(Number(input.overrides?.amount ?? target.amount) || 0);
      const mergedGroup = input.overrides?.expenseGroup || target.expenseGroup;
      const mergedUnit = input.overrides?.beneficiaryUnit || target.beneficiaryUnit;
      const mergedVendor =
        input.overrides?.vendor?.trim() ||
        target.vendor ||
        target.requesterName;
      const mergedVoucherLink = input.overrides?.voucherLink?.trim() ?? target.voucherLink;
      const mergedNote = [
        input.overrides?.note?.trim() ?? target.note,
        reviewNote ? `Chị A: ${reviewNote}` : '',
        `Đề xuất ${target.code} (${target.requesterName})`,
      ]
        .filter(Boolean)
        .join(' · ');

      const writeRes = await createCommonFundExpenseWithSheetSync({
        date: mergedDate,
        entityId: mergedEntityId,
        operationKind: isPersonalAdvance ? 'personal_advance_expense' : 'actual_fund_expense',
        txType: 'Chi',
        expenseGroup: mergedGroup,
        vendor: mergedVendor,
        description: mergedDescription,
        amount: mergedAmount,
        paymentSource: isPersonalAdvance ? 'Ứng hộ cá nhân' : 'Tiền quỹ',
        beneficiaryUnit: mergedUnit,
        voucherLink: mergedVoucherLink,
        voucherStatus: input.overrides?.voucherStatus ?? 'Chờ kiểm tra',
        note: mergedNote,
      });

      const updated: CommonFundProposalRecord = {
        ...target,
        date: mergedDate,
        entityId: mergedEntityId,
        description: mergedDescription,
        amount: mergedAmount,
        expenseGroup: mergedGroup,
        beneficiaryUnit: mergedUnit,
        vendor: mergedVendor,
        voucherLink: mergedVoucherLink,
        status: isPersonalAdvance ? 'approved_personal_advance' : 'approved_fund_cash',
        fundAvailabilityNotice,
        reviewNote:
          reviewNote ||
          (isPersonalAdvance
            ? 'Quỹ tạm hết — đã duyệt để nhân viên ứng trước, sẽ bù lại khi quỹ về.'
            : 'Quỹ còn tiền — đã duyệt chi trực tiếp từ Tiền quỹ.'),
        reviewedByUid: activeV22Member.uid,
        reviewedByEmail: activeV22Member.email,
        reviewedByName: activeV22Member.displayName || currentUser.displayName,
        reviewedAt: nowISO,
        linkedExpenseId: writeRes.record?.id,
        sheetFixedRowId: writeRes.sheetFixedRowId || writeRes.record?.sheetFixedRowId,
        sheetWriteStatus: writeRes.status || writeRes.record?.sheetWriteStatus,
        updatedAt: nowISO,
      };
      await persistCommonFundProposal(updated);

      if (target.requesterUid && target.requesterUid !== activeV22Member.uid) {
        await pushIamNotification({
          recipientUid: target.requesterUid,
          eventType: 'approval_approved',
          title: isPersonalAdvance
            ? `Đã duyệt ${target.code} · Quỹ tạm hết (Ứng trước)`
            : `Đã duyệt ${target.code} · Quỹ còn tiền (Chi quỹ)`,
          summary: `${updated.reviewedByName}: ${updated.reviewNote}${
            updated.sheetFixedRowId ? ` · Mã sổ ${updated.sheetFixedRowId}` : ''
          }`,
          priority: 'high',
          targetTab: 'common_fund',
          targetRecordId: target.id,
        });
      }

      const msg = isPersonalAdvance
        ? `Đã duyệt ${target.code} (Quỹ tạm hết · Nhân viên ứng trước) và ghi vào Nhật ký quỹ${
            updated.sheetFixedRowId ? ` (${updated.sheetFixedRowId})` : ''
          }.`
        : `Đã duyệt ${target.code} (Quỹ còn tiền · Chi từ Tiền quỹ) và ghi vào Nhật ký quỹ${
            updated.sheetFixedRowId ? ` (${updated.sheetFixedRowId})` : ''
          }.`;
      return {
        ok: writeRes.ok,
        proposal: updated,
        sheetFixedRowId: updated.sheetFixedRowId,
        message: writeRes.ok ? msg : `${msg} (${writeRes.message})`,
      };
    },
    [
      dataIsolation.canApproveCommonFund,
      activeV22Member,
      commonFundProposals,
      currentUser.displayName,
      persistCommonFundProposal,
      pushIamNotification,
      createCommonFundExpenseWithSheetSync,
      notify,
    ],
  );

  const reimburseCommonFundAdvances = useCallback(
    async (
      selections: BatchReimbursementSelectionItem[],
      options?: {
        reimbursementDate?: string;
        note?: string;
      },
    ): Promise<{
      ok: boolean;
      succeededCount: number;
      failedCount: number;
      results: Array<{
        fixedId: string;
        ok: boolean;
        reimbursementFixedId?: string;
        message: string;
      }>;
      message: string;
    }> => {
      if (!dataIsolation.canApproveCommonFund || !activeV22Member) {
        const msg = 'Chỉ phụ trách Quỹ chung (Chị A) hoặc Quản trị viên mới có quyền xác nhận bù ứng hộ.';
        notify('error', msg);
        return { ok: false, succeededCount: 0, failedCount: selections.length, results: [], message: msg };
      }
      if (!selections || selections.length === 0) {
        const msg = 'Vui lòng tick chọn ít nhất 1 khoản nhân viên đã ứng trước cần hoàn.';
        notify('error', msg);
        return { ok: false, succeededCount: 0, failedCount: 0, results: [], message: msg };
      }

      const reimburseDate =
        options?.reimbursementDate && isValidCalendarDate(options.reimbursementDate)
          ? options.reimbursementDate
          : referenceDateISO;
      const results: Array<{
        fixedId: string;
        ok: boolean;
        reimbursementFixedId?: string;
        message: string;
      }> = [];
      let succeededCount = 0;
      let failedCount = 0;

      // Ghi tuần tự từng khoản để đảm bảo không tranh chấp slot Q-xxxxxx trên Google Sheets
      for (const sel of selections) {
        const cleanAmount = Math.round(Number(sel.amount) || 0);
        if (cleanAmount <= 0) {
          failedCount += 1;
          results.push({
            fixedId: sel.fixedId,
            ok: false,
            message: `Số tiền hoàn cho ${sel.fixedId} phải lớn hơn 0.`,
          });
          continue;
        }
        const desc = sel.description.toLowerCase().startsWith('bù ứng hộ')
          ? sel.description
          : `Bù ứng hộ (${sel.employeeOrVendor}): ${sel.description}`;
        const writeRes = await createCommonFundExpenseWithSheetSync({
          date: reimburseDate,
          entityId: sel.entityId || workspace.entities[0]?.id || 'KNA-HOLDINGS',
          operationKind: 'advance_reimbursement',
          txType: 'Bù ứng hộ',
          expenseGroup: sel.expenseGroup,
          vendor: sel.employeeOrVendor,
          description: desc,
          amount: cleanAmount,
          paymentSource: 'Tiền quỹ',
          beneficiaryUnit: sel.beneficiaryUnit,
          originalTxId: sel.fixedId,
          voucherLink: sel.voucherLink,
          voucherStatus: canConfirmCommonFundVoucher ? 'Đã xác nhận' : 'Chờ kiểm tra',
          note: [sel.note, options?.note].filter(Boolean).join(' · ') || `Hoàn ứng cho ${sel.fixedId}`,
        });

        if (writeRes.ok) {
          succeededCount += 1;
          const nowISO = new Date().toISOString();
          const linkedProposal = commonFundProposals.find(
            (p) =>
              (sel.linkedProposalId && p.id === sel.linkedProposalId) ||
              (p.sheetFixedRowId && p.sheetFixedRowId === sel.fixedId),
          );
          if (linkedProposal) {
            await persistCommonFundProposal({
              ...linkedProposal,
              status: 'reimbursed',
              reimbursementExpenseId: writeRes.record?.id,
              reimbursementSheetFixedRowId:
                writeRes.sheetFixedRowId || writeRes.record?.sheetFixedRowId,
              reimbursedAt: nowISO,
              updatedAt: nowISO,
            });
          }
          const notifyUid = sel.requesterUid || linkedProposal?.requesterUid;
          if (notifyUid && notifyUid !== activeV22Member.uid) {
            await pushIamNotification({
              recipientUid: notifyUid,
              eventType: 'approval_approved',
              title: `Quỹ đã hoàn ứng ${cleanAmount.toLocaleString('vi-VN')} ₫`,
              summary: `Chị A đã xác nhận bù ứng hộ cho khoản "${sel.description}" (gốc ${sel.fixedId}${
                writeRes.sheetFixedRowId ? ` → bút toán ${writeRes.sheetFixedRowId}` : ''
              }).`,
              priority: 'medium',
              targetTab: 'common_fund',
              targetRecordId: linkedProposal?.id,
            });
          }
          results.push({
            fixedId: sel.fixedId,
            ok: true,
            reimbursementFixedId: writeRes.sheetFixedRowId || writeRes.record?.sheetFixedRowId,
            message: writeRes.message,
          });
        } else {
          failedCount += 1;
          results.push({
            fixedId: sel.fixedId,
            ok: false,
            message: writeRes.message,
          });
        }
      }

      const summaryMsg =
        failedCount === 0
          ? `Đã hoàn ứng thành công ${succeededCount}/${selections.length} khoản và ghi nhận Bù ứng hộ vào Nhật ký quỹ.`
          : `Hoàn tất ${succeededCount}/${selections.length} khoản bù ứng hộ (${failedCount} khoản lỗi cần kiểm tra lại).`;
      notify(failedCount === 0 ? 'success' : 'error', summaryMsg);
      return {
        ok: failedCount === 0,
        succeededCount,
        failedCount,
        results,
        message: summaryMsg,
      };
    },
    [
      dataIsolation.canApproveCommonFund,
      activeV22Member,
      referenceDateISO,
      workspace.entities,
      createCommonFundExpenseWithSheetSync,
      commonFundProposals,
      persistCommonFundProposal,
      pushIamNotification,
      notify,
    ],
  );

  const patchInvestmentSheetState = useCallback(
    async (investmentId: string, patch: Partial<InvestmentRecord>) => {
      if (mode === 'live') {
        const target = liveInvestments.find((i) => i.id === investmentId);
        if (!target) return;
        const updated: InvestmentRecord = { ...target, ...patch, updatedAt: new Date().toISOString() };
        setLiveInvestments((prev) => prev.map((i) => (i.id === investmentId ? updated : i)));
        try {
          await saveLiveInvestment(updated);
        } catch (err) {
          console.warn('Không thể cập nhật trạng thái đồng bộ đầu tư lên Firestore:', err);
        }
      } else {
        setDemoState((prev) => ({
          ...prev,
          investments: prev.investments.map((i) =>
            i.id === investmentId ? { ...i, ...patch, updatedAt: new Date().toISOString() } : i,
          ),
        }));
      }
    },
    [mode, liveInvestments],
  );

  const dispatchInvestmentServerWrite = useCallback(
    async (record: InvestmentRecord): Promise<{ ok: boolean; message: string }> => {
      if (!activeV22Member) {
        return { ok: false, message: 'Không xác định được tài khoản đang thực hiện.' };
      }
      if (record.sheetRetryLocked || record.sheetWriteStatus === 'needs_reconciliation') {
        const msg =
          'Khoản tiền gửi đang Cần đối chiếu và đã khóa gửi lại để tránh ghi trùng vào tab Tiền gửi.';
        notify('error', msg);
        return { ok: false, message: msg };
      }
      const idempotencyKey =
        record.sheetWriteIdempotencyKey || `td-idem-${record.knaRowId || record.id}`;
      const knaRowId = record.knaRowId || generateImmutableKnaRowId('DT');
      const targetTab =
        workspace.sheetTabNames?.investments?.trim() || INVESTMENT_TAB_DEFAULT_TITLES.term_deposits;

      await patchInvestmentSheetState(record.id, {
        knaRowId,
        sheetWriteIdempotencyKey: idempotencyKey,
        sheetTargetFile: 'KNA_Dau_tu',
        sheetTargetTab: targetTab,
        sheetWriteStatus: 'pending_sync',
        sheetWriteError: undefined,
      });

      try {
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (mode === 'live') {
          const idToken = await getCurrentFirebaseIdToken().catch(() => null);
          if (idToken) headers.Authorization = `Bearer ${idToken}`;
          const sheetsToken = getSheetsAccessToken();
          if (sheetsToken) headers['X-Google-Sheets-Token'] = sheetsToken;
        }

        const apiRes = await apiRequest<{
          ok?: boolean;
          status?: InvestmentRecord['sheetWriteStatus'];
          updatedRange?: string;
          readbackVerified?: boolean;
          retryLocked?: boolean;
          sandboxMode?: boolean;
          attempts?: number;
          syncedAt?: string;
          message?: string;
        }>('/api/sheets/write/term-deposit', {
          method: 'POST',
          headers,
          body: {
            mode,
            actor: activeV22Member,
            workspace,
            payload: {
              idempotencyKey,
              businessId: knaRowId,
              code: record.code,
              date: record.startDate || referenceDateISO,
              maturityDate: record.maturityDate || '',
              entityId: record.entityId,
              institution: record.institution,
              name: record.name,
              principalAmount: record.principalAmount,
              expectedYieldPct: record.expectedYieldPct,
              status: record.status,
              note: record.note || '',
              sheetUrl:
                workspace.driveLinks?.investment?.url ||
                workspace.driveLinks?.finance?.url ||
                '',
              tabName: targetTab,
            },
          },
          timeoutMs: 30_000,
        });
        if (!apiRes.ok) setLastApiTechnicalError(apiRes.technical);
        const data: {
          ok?: boolean;
          status?: NonNullable<InvestmentRecord['sheetWriteStatus']>;
          updatedRange?: string;
          readbackVerified?: boolean;
          retryLocked?: boolean;
          sandboxMode?: boolean;
          attempts?: number;
          syncedAt?: string;
          message?: string;
        } = apiRes.ok ? apiRes.data : { message: apiRes.userMessage };

        const finalStatus: NonNullable<InvestmentRecord['sheetWriteStatus']> =
          data.status ??
          (apiRes.ok && data.readbackVerified ? 'synced' : 'write_error');
        await patchInvestmentSheetState(record.id, {
          sheetWriteStatus: finalStatus,
          sheetUpdatedRange: data.updatedRange,
          sheetReadbackVerified: Boolean(data.readbackVerified),
          sheetRetryLocked: Boolean(data.retryLocked) || finalStatus === 'needs_reconciliation',
          sheetSandboxMode: Boolean(data.sandboxMode),
          sheetWriteAttempts: data.attempts ?? (record.sheetWriteAttempts ?? 0) + 1,
          sheetSyncedAt: data.syncedAt,
          sheetWriteError:
            finalStatus === 'write_error' || finalStatus === 'needs_reconciliation'
              ? data.message
              : undefined,
        });

        if (mode === 'live') {
          void upsertLiveSheetSyncLedgerRecord({
            idempotencyKey,
            businessId: knaRowId,
            targetFile: 'KNA_Dau_tu',
            targetTab,
            status: finalStatus,
            updatedRange: data.updatedRange,
            readbackVerified: Boolean(data.readbackVerified),
            retryLocked: Boolean(data.retryLocked) || finalStatus === 'needs_reconciliation',
            attempts: data.attempts ?? (record.sheetWriteAttempts ?? 0) + 1,
            actorUid: activeV22Member.uid,
            actorEmail: activeV22Member.email,
            lastError:
              finalStatus === 'write_error' || finalStatus === 'needs_reconciliation'
                ? data.message
                : undefined,
            syncedAt: data.syncedAt,
          }).catch(() => {});
        }

        notify(
          finalStatus === 'synced'
            ? 'success'
            : finalStatus === 'pending_sync' || finalStatus === 'saved_local'
              ? 'info'
              : 'error',
          data.message || 'Đã xử lý ghi Tiền gửi về KNA_Dau_tu.',
        );
        return {
          ok: finalStatus === 'synced' || finalStatus === 'pending_sync',
          message: data.message || 'Hoàn tất.',
        };
      } catch (err) {
        const msg =
          err instanceof Error
            ? `Đã lưu tạm nhưng lỗi kết nối khi ghi KNA_Dau_tu: ${err.message}`
            : 'Không thể kết nối dịch vụ ghi KNA_Dau_tu.';
        await patchInvestmentSheetState(record.id, {
          sheetWriteStatus: 'write_error',
          sheetWriteAttempts: (record.sheetWriteAttempts ?? 0) + 1,
          sheetWriteError: msg,
        });
        notify('error', msg);
        return { ok: false, message: msg };
      }
    },
    [activeV22Member, mode, workspace, referenceDateISO, patchInvestmentSheetState, notify],
  );

  const createInvestmentWithSheetSync = useCallback(
    async (input: {
      date: string;
      entityId: string;
      assetClass: InvestmentRecord['assetClass'];
      name: string;
      institution: string;
      principalAmount: number;
      expectedYieldPct: number;
      maturityDate?: string;
      note?: string;
    }) => {
      if (!dataIsolation.canWriteInvestments) {
        const msg = 'Bạn không có quyền ghi giao dịch Đầu tư tài chính (KNA_Dau_tu).';
        notify('error', msg);
        return { ok: false, message: msg };
      }
      const principal = Math.round(Number(input.principalAmount) || 0);
      if (principal <= 0 || !input.name.trim()) {
        const msg = 'Vui lòng nhập tên khoản đầu tư và giá trị vốn gốc hợp lệ (> 0).';
        notify('error', msg);
        return { ok: false, message: msg };
      }

      const now = new Date().toISOString();
      const txDate = isValidCalendarDate(input.date) ? input.date : referenceDateISO;
      const knaRowId = generateImmutableKnaRowId('DT');
      const idempotencyKey = `td-idem-${knaRowId}`;
      const code = `DT-${txDate.replace(/-/g, '').slice(2)}-${knaRowId.slice(-4)}`;
      const targetTab =
        workspace.sheetTabNames?.investments?.trim() || INVESTMENT_TAB_DEFAULT_TITLES.term_deposits;

      const record: InvestmentRecord = {
        id: buildDocIdFromKnaRowId('inv-sh', knaRowId),
        knaRowId,
        sourceTabName: targetTab,
        syncStatus: 'active',
        code,
        entityId: input.entityId,
        assetClass: input.assetClass,
        name: input.name.trim(),
        institution: input.institution.trim() || 'Đối tác đầu tư',
        principalAmount: principal,
        currentValue: principal,
        expectedYieldPct: Number.isFinite(input.expectedYieldPct) ? input.expectedYieldPct : 0,
        realizedIncome: 0,
        startDate: txDate,
        maturityDate: input.maturityDate?.trim() || '',
        maturityAction: input.maturityDate?.trim() ? 'rollover' : 'none',
        status: 'active',
        note: input.note?.trim() || undefined,
        updatedAt: now,
        sheetWriteStatus: 'saved_local',
        sheetWriteIdempotencyKey: idempotencyKey,
        sheetTargetFile: 'KNA_Dau_tu',
        sheetTargetTab: targetTab,
        sheetWriteAttempts: 0,
        sheetReadbackVerified: false,
      };

      if (mode === 'live') {
        await saveLiveInvestment(record);
        setLiveInvestments((prev) => [record, ...prev]);
      } else {
        setDemoState((prev) => ({
          ...prev,
          investments: [record, ...prev.investments],
        }));
      }

      const writeRes = await dispatchInvestmentServerWrite(record);
      return { ok: writeRes.ok, record, message: writeRes.message };
    },
    [dataIsolation.canWriteInvestments, mode, referenceDateISO, workspace, dispatchInvestmentServerWrite, notify],
  );

  const retryInvestmentSheetWrite = useCallback(
    async (investmentId: string) => {
      const target = investments.find((i) => i.id === investmentId);
      if (!target) {
        return { ok: false, message: 'Không tìm thấy khoản đầu tư cần thử lại.' };
      }
      return dispatchInvestmentServerWrite(target);
    },
    [investments, dispatchInvestmentServerWrite],
  );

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
    liveAuthProvider,
    liveAuthUid: liveAuthIdentity?.uid ?? null,
    liveAuthDisplayName: liveAuthIdentity?.displayName ?? null,
    accessDeniedReason,
    googleSignInError,
    clearGoogleSignInError,
    authNotice,
    clearAuthNotice,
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
    contracts: scopedContracts,
    expenses: scopedExpenses,
    bankAccounts: scopedBankAccounts,
    bankStatementCheckpoints,
    transactions: scopedTransactions,
    receiptAllocations: scopedReceiptAllocations,
    allocationAnalysis: scopedAllocationAnalysis,
    investments: scopedInvestments,
    investmentCashflows: scopedInvestmentCashflows,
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
    signInWithEmailPassword,
    requestPasswordResetEmail,
    changeMyPassword,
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
    backendHealth,
    lastApiTechnicalError,
    sourceRegistry,
    isInspectingSources,
    syncingSourceKeys,
    refreshBackendHealth,
    inspectDataSourcesNow,
    syncDataSourceNow,
    syncAllDataSourcesNow,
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
    createMemberAccount,
    copyMemberPermissionsFromSource,
    resendMemberActivationLink,
    requireMemberPasswordReset,
    forceLogoutMemberAllDevices,
    updateMemberGovernance,
    submitAccessRequest,
    reviewAccessRequest,
    dataIsolation,
    evaluateTabAccess,
    personalWorkspaceInitialSubTab,
    openPersonalFeedbackTab,
    clearPersonalWorkspaceInitialSubTab,
    submitTabAccessRequest,
    createCommonFundExpenseWithSheetSync,
    retryCommonFundSheetWrite,
    canConfirmCommonFundVoucher,
    updateCommonFundVoucherStatus,
    commonFundProposals,
    submitCommonFundProposal,
    reviewCommonFundProposal,
    reimburseCommonFundAdvances,
    createInvestmentWithSheetSync,
    retryInvestmentSheetWrite,
    createApprovalRequest,
    decideApprovalRequest,
    reviseApprovalRequest,
    saveApprovalPolicy,
    markNotificationRead,
    markAllNotificationsRead,
    projects,
    projectMemberships,
    projectMilestones,
    projectTasks,
    deadlineChangeRequests,
    collectionSchedules,
    collectionForecastChanges,
    projectProgressHistory,
    contractTypeOverrides,
    retainerPeriodExceptions,
    retainerRenewals,
    memberInviteRequests,
    projectReminderSettings,
    projectForecastInputs,
    activeFunctionalPermissions,
    isActiveMemberP04Only,
    activeProjectWorkspace,
    openProjectWorkspace,
    closeProjectWorkspace,
    classifyContractManually,
    upsertRetainerPeriodException,
    confirmRetainerRenewal,
    assignProjectLead,
    revokeProjectMembership,
    toggleProjectAdminLock,
    updateProjectForecastPolicy,
    updateProjectReminderSettings,
    updateProjectStatuses,
    requestMemberInviteFromLead,
    reviewMemberInviteRequest,
    acceptContractLeadInvite,
    reportMisassignedContractLead,
    addProjectTeamMembersByLead,
    createProjectTasksBatch,
    getForecastChangeMinBalanceImpact,
    createProjectTask,
    duplicateProjectTask,
    updateProjectTask,
    transitionProjectTaskStatus,
    toggleTaskChecklistItem,
    addTaskComment,
    submitTaskDeliverable,
    reviewTaskDeliverable,
    updateTaskDeadlineByLead,
    submitDeadlineExtensionRequest,
    decideDeadlineExtensionRequest,
    updateProjectCollectionSchedule,
    reviewCollectionForecastChange,
    reconciliationOverrides,
    activeReconciliationTarget,
    openReconciliationModal,
    closeReconciliationModal,
    reconcileReceiptAllocationInternal,
    revertReceiptReconciliationInternal,
    stockTransactions,
    stockClosingPrices,
    investmentAccounts,
    portfolioHistorySnapshots,
    addStockTransaction,
    retryStockTransactionSheetWrite,
    upsertStockClosingPrice,
    retryClosingPriceSheetWrite,
    addInvestmentAccount,
    retryInvestmentAccountSheetWrite,
  };

  return <FinanceContext.Provider value={value}>{children}</FinanceContext.Provider>;
}

export function useFinance(): FinanceContextValue {
  const ctx = useContext(FinanceContext);
  if (!ctx) throw new Error('useFinance must be used inside FinanceProvider');
  return ctx;
}
