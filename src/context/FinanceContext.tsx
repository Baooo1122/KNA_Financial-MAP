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
  DEMO_BANK_ACCOUNTS,
  DEMO_BANK_STATEMENT_CHECKPOINTS,
  DEMO_CONTRACTS,
  DEMO_EXPENSES,
  DEMO_FEEDBACK,
  DEMO_INVESTMENTS,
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
  buildEmailDocId,
  detectSuspectedDuplicates,
  getVietnamTodayISO,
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
import type { SheetSyncPlan } from '../domain/syncPlan.ts';
import type {
  AllowedEmailRecord,
  BankAccountRecord,
  BankStatementCheckpoint,
  BusinessKeyRecord,
  CollectionCompletenessEntry,
  ContractRecord,
  DashboardPresetId,
  DashboardWidgetConfig,
  ExpenseRecord,
  FeedbackCategory,
  FeedbackItem,
  FeedbackStatus,
  InvestmentRecord,
  PaginatedLedgerCollection,
  ReceiptAllocationAnalysis,
  ReceiptAllocationRecord,
  ReportAggregateSnapshot,
  ServerSyncCapabilities,
  SheetRowValidationIssue,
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
  getSheetsAccessToken,
  signInWithGoogleWorkspace,
  signOutGoogleWorkspace,
  subscribeAuthState,
  testFirestoreConnection,
} from '../lib/firebase.ts';
import {
  acquireLiveSyncLease,
  applyPreparedSyncPlanToFirestore,
  commitLiveSyncPublish,
  deleteLiveAllowedEmail,
  deleteLiveBankStatementCheckpoint,
  deleteLiveInvestment,
  ensureLiveUserAndWorkspace,
  fetchAllLiveLedgersPaginated,
  LEDGER_COLLECTION_LABELS,
  recordLiveSyncFailureOrPartial,
  saveLiveAllowedEmail,
  saveLiveBankStatementCheckpoint,
  saveLiveDashboardLayout,
  saveLiveFeedback,
  saveLiveInvestment,
  saveLiveReportAggregate,
  saveLiveWorkspaceConfig,
  subscribeLiveSessionAccess,
  subscribeLiveWorkspaceStreams,
  updateLiveTransactionConfirmation,
} from '../lib/firestoreStore.ts';
import type { SerializedLiveSheetPayload } from '../server/syncOrchestrator.ts';

export type AppMode = 'demo' | 'live';

export type MainTabId =
  | 'dashboard'
  | 'archive'
  | 'investments'
  | 'forecast'
  | 'feedback'
  | 'admin';

export type ArchiveSubTab = 'contracts' | 'receipts' | 'expenses' | 'reconciliation';

export interface ArchiveDrilldown {
  subTab: ArchiveSubTab;
  search?: string;
  onlyNeedsAttention?: boolean;
}

export interface ToastNotice {
  id: string;
  tone: 'success' | 'error' | 'info';
  message: string;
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
  feedbackItems: FeedbackItem[];
  allowedEmails: AllowedEmailRecord[];
  syncBatches: SyncBatchRecord[];
  businessKeys: BusinessKeyRecord[];
  users: UserProfile[];
  activeDemoUid: string;
  dashboardLayouts: Record<string, UserDashboardLayout>;
}

const DEMO_STORAGE_KEY = 'kna_finance_hub_v3_demo_snapshot';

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
          bankStatementCheckpoints: Array.isArray(parsed.bankStatementCheckpoints)
            ? parsed.bankStatementCheckpoints
            : structuredClone(DEMO_BANK_STATEMENT_CHECKPOINTS),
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
    feedbackItems: structuredClone(DEMO_FEEDBACK),
    allowedEmails: structuredClone(DEMO_ALLOWED_EMAILS),
    syncBatches: structuredClone(DEMO_SYNC_BATCHES),
    businessKeys: buildInitialDemoBusinessKeys(),
    users: structuredClone(DEMO_USERS),
    activeDemoUid: DEMO_USERS[0].uid,
    dashboardLayouts: {
      [DEMO_USERS[0].uid]: buildDefaultLayout(DEMO_USERS[0].uid, 'executive'),
    },
  };
}

interface FinanceContextValue {
  mode: AppMode;
  setMode: (mode: AppMode) => void;
  activeTab: MainTabId;
  setActiveTab: (tab: MainTabId) => void;
  archiveDrilldown: ArchiveDrilldown | null;
  openArchiveView: (drilldown: ArchiveDrilldown) => void;
  clearArchiveDrilldown: () => void;
  authReady: boolean;
  isLiveSignedIn: boolean;
  isLiveAuthorized: boolean;
  liveAuthEmail: string | null;
  accessDeniedReason: string | null;
  sheetsTokenAvailable: boolean;
  isSyncingSheet: boolean;
  lastSyncError: string | null;
  lastSyncWarnings: string[];
  referenceDateISO: string;
  entityFilter: string;
  setEntityFilter: (entityId: string) => void;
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
  }) => Promise<void>;
}

const FinanceContext = createContext<FinanceContextValue | null>(null);

export function FinanceProvider({ children }: { children: React.ReactNode }) {
  const initialDemo = useMemo(() => loadInitialDemoSnapshot(), []);

  const [mode, setModeState] = useState<AppMode>('demo');
  const [activeTab, setActiveTab] = useState<MainTabId>('dashboard');
  const [archiveDrilldown, setArchiveDrilldown] = useState<ArchiveDrilldown | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [isLiveSignedIn, setIsLiveSignedIn] = useState(false);
  const [accessDeniedReason, setAccessDeniedReason] = useState<string | null>(null);
  const [sheetsTokenAvailable, setSheetsTokenAvailable] = useState(false);
  const [isSyncingSheet, setIsSyncingSheet] = useState(false);
  const [lastSyncError, setLastSyncError] = useState<string | null>(null);
  const [lastSyncWarnings, setLastSyncWarnings] = useState<string[]>([]);
  const [entityFilter, setEntityFilter] = useState<string>('ALL');
  const [liveTodayVN, setLiveTodayVN] = useState<string>(() => getVietnamTodayISO());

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
  const [liveCompleteness, setLiveCompleteness] = useState<
    Record<PaginatedLedgerCollection, CollectionCompletenessEntry>
  >(() => createInitialCompleteness(false));
  const [isLoadingLedgers, setIsLoadingLedgers] = useState(false);

  const [toasts, setToasts] = useState<ToastNotice[]>([]);
  const layoutSaveTimerRef = useRef<number | null>(null);
  const syncingRef = useRef(false);
  const loadingLedgersRef = useRef(false);
  const initialLiveSyncKeyRef = useRef<string | null>(null);
  const liveSessionSeqRef = useRef(0);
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
    setActiveTab('archive');
  }, []);

  const clearArchiveDrilldown = useCallback(() => {
    setArchiveDrilldown(null);
  }, []);

  // Persist demo snapshot in browser localStorage
  useEffect(() => {
    try {
      window.localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(demoState));
    } catch {
      // Ignore quota errors
    }
  }, [demoState]);

  // Làm mới ngày Việt Nam khi quay lại tab hoặc sang ngày mới
  useEffect(() => {
    const refreshDate = () => {
      const next = getVietnamTodayISO();
      setLiveTodayVN((prev) => (prev === next ? prev : next));
    };
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') refreshDate();
    };
    window.addEventListener('focus', refreshDate);
    document.addEventListener('visibilitychange', handleVisibility);
    const intervalId = window.setInterval(refreshDate, 60_000);
    return () => {
      window.removeEventListener('focus', refreshDate);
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
      setActiveTab((prev) => (prev === 'admin' ? 'dashboard' : prev));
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
          setActiveTab((prev) => (prev === 'admin' ? 'dashboard' : prev));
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
      onFeedback: (items) => setLiveFeedback(items),
      onSyncBatches: (items) => setLiveSyncBatches(items),
      onAllowedEmails: (items) => setLiveAllowedEmails(items),
      onDashboardLayout: (layout) => setLiveDashboardLayout(layout),
      onPermissionDenied: (path, msg) => {
        if (path === 'allowed_emails') {
          setLiveAllowedEmails([]);
          setActiveTab((prev) => (prev === 'admin' ? 'dashboard' : prev));
          return;
        }
        revokeLiveSession(msg, true);
      },
      onError: (msg) => setLastSyncError(msg),
    });
    return unsub;
  }, [mode, liveUserUid, liveUserRole, liveUserActive, revokeLiveSession]);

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

  const setMode = useCallback(
    (nextMode: AppMode) => {
      if (nextMode === 'live' && !isLiveSignedIn) {
        notify('info', 'Hãy đăng nhập bằng tài khoản Google đã được Admin cấp quyền.');
      }
      setModeState(nextMode);
    },
    [isLiveSignedIn, notify],
  );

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
        setModeState('live');
        return;
      }
      setAccessDeniedReason(null);
      setLiveUser(init.profile);
      if (init.workspace) setLiveWorkspace(init.workspace);
      setModeState('live');
      notify('success', `Đã đăng nhập Google (${init.profile.email}) · Kết nối real-time sẵn sàng.`);
    } catch (err) {
      notify(
        'error',
        err instanceof Error ? `Đăng nhập Google thất bại: ${err.message}` : 'Đăng nhập Google thất bại.',
      );
    }
  }, [notify, revokeLiveSession]);

  const signOutGoogle = useCallback(async () => {
    await signOutGoogleWorkspace();
    setIsLiveSignedIn(false);
    setLiveAuthIdentity(null);
    setSheetsTokenAvailable(false);
    setLiveUser(null);
    setAccessDeniedReason(null);
    clearLiveState();
    setModeState('demo');
    notify('info', 'Đã đăng xuất khỏi Google và quay về Chế độ dữ liệu mẫu.');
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
  const feedbackItems = mode === 'live' ? liveFeedback : demoState.feedbackItems;
  const syncBatches = mode === 'live' ? liveSyncBatches : demoState.syncBatches;
  const referenceDateISO = mode === 'live' ? liveTodayVN : DEMO_REFERENCE_DATE;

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

  const dashboardLayout = useMemo<UserDashboardLayout>(() => {
    if (mode === 'live') {
      return liveDashboardLayout ?? buildDefaultLayout(currentUser.uid, 'executive');
    }
    return (
      demoState.dashboardLayouts[currentUser.uid] ??
      buildDefaultLayout(currentUser.uid, 'executive')
    );
  }, [mode, liveDashboardLayout, demoState.dashboardLayouts, currentUser.uid]);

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
        ];
        const effectiveVer = shouldAdvanceVersion ? targetVersion : basePublishedVersion;
        const summary = `${
          isFullySuccessful
            ? 'Đồng bộ đủ 5/5 tab qua máy chủ'
            : 'Đã công bố dòng hợp lệ (có dòng cần xử lý)'
        } v${effectiveVer} "${parsed.spreadsheetTitle}": ${details.join(', ')}.`.slice(0, 480);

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
        });

        if (!commitRes.ok) {
          throw new SyncHttpError(commitRes.message, 409, 'LEASE_LOST', 'publish_snapshot');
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
          notify(isFullySuccessful ? 'success' : 'info', summary);
        }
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
    notify('success', 'Đã khôi phục bộ dữ liệu mẫu KNA ban đầu.');
  }, [notify]);

  const saveWorkspaceSettings = useCallback(
    async (next: WorkspaceConfig) => {
      if (currentUser.role !== 'admin') {
        throw new Error('Chỉ Quản trị viên (Admin) mới được phép thay đổi cấu hình quản trị và kết nối Sheet.');
      }
      const updated = { ...next, updatedAt: new Date().toISOString() };
      if (mode === 'live') {
        await saveLiveWorkspaceConfig(updated);
        setLiveWorkspace(updated);
      } else {
        setDemoState((prev) => ({ ...prev, workspace: updated }));
      }
      notify('success', 'Đã lưu cấu hình nguồn dữ liệu & vùng làm việc KNA.');
    },
    [currentUser.role, mode, notify],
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
    notify('success', 'Đã khôi phục bố cục Dashboard quản trị mặc định.');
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

  const updateTransactionConfirmation = useCallback(
    async (input: {
      transactionId: string;
      confirmedByAccounting: boolean;
      statementCode?: string;
    }) => {
      const target = transactions.find((t) => t.id === input.transactionId);
      if (!target) {
        throw new Error('Không tìm thấy giao dịch cần cập nhật đối chiếu.');
      }
      const isLocked = Boolean(
        workspace.closedThroughDate && target.date <= workspace.closedThroughDate,
      );
      if (isLocked && currentUser.role !== 'admin') {
        throw new Error(
          `Giao dịch ngày ${target.date} thuộc kỳ đã khóa sổ (<= ${workspace.closedThroughDate}). Chỉ Admin mới được phép điều chỉnh.`,
        );
      }
      if (mode === 'live') {
        const updated = await updateLiveTransactionConfirmation({
          transaction: target,
          confirmedByAccounting: input.confirmedByAccounting,
          statementCode: input.statementCode,
        });
        setLiveTransactions((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
      } else {
        const nextStatement =
          input.statementCode !== undefined
            ? input.statementCode.trim().slice(0, 100)
            : target.statementCode;
        const updated: TransactionRecord = {
          ...target,
          confirmedByAccounting: input.confirmedByAccounting,
          updatedAt: new Date().toISOString(),
          ...(nextStatement ? { statementCode: nextStatement } : {}),
        };
        if (!nextStatement) {
          delete updated.statementCode;
        }
        setDemoState((prev) => ({
          ...prev,
          transactions: prev.transactions.map((t) => (t.id === updated.id ? updated : t)),
        }));
      }
      notify(
        'success',
        input.confirmedByAccounting
          ? 'Đã xác nhận đối chiếu chứng từ cho giao dịch.'
          : 'Đã chuyển giao dịch về trạng thái chưa xác nhận đối chiếu.',
      );
    },
    [currentUser.role, mode, notify, transactions, workspace.closedThroughDate],
  );

  const value: FinanceContextValue = {
    mode,
    setMode,
    activeTab,
    setActiveTab,
    archiveDrilldown,
    openArchiveView,
    clearArchiveDrilldown,
    authReady,
    isLiveSignedIn,
    isLiveAuthorized,
    liveAuthEmail: liveAuthIdentity?.email ?? null,
    accessDeniedReason,
    sheetsTokenAvailable,
    isSyncingSheet,
    lastSyncError,
    lastSyncWarnings,
    referenceDateISO,
    entityFilter,
    setEntityFilter,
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
    submitFeedback,
    updateFeedbackStatus,
    upsertBankStatementCheckpoint,
    removeBankStatementCheckpoint,
    updateTransactionConfirmation,
  };

  return <FinanceContext.Provider value={value}>{children}</FinanceContext.Provider>;
}

export function useFinance(): FinanceContextValue {
  const ctx = useContext(FinanceContext);
  if (!ctx) throw new Error('useFinance must be used inside FinanceProvider');
  return ctx;
}
