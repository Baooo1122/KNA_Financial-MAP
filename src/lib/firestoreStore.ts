import {
  collection,
  deleteDoc,
  doc,
  documentId,
  getCountFromServer,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  setDoc,
  startAfter,
  updateDoc,
  where,
  type DocumentData,
  type Query,
  type QueryDocumentSnapshot,
  type QuerySnapshot,
  type Unsubscribe,
} from 'firebase/firestore';
import {
  isBootstrapAdminEmail,
  resolveEffectiveSessionAccess,
  type AccessRevocationCode,
} from '../domain/accessControl.ts';
import {
  buildBusinessKeyDocId,
  buildEmailDocId,
  normalizeCodeValue,
  normalizeEmail,
} from '../domain/engine.ts';
import {
  DEMO_WORKSPACE,
  PRODUCTION_ADMIN_EMAIL,
} from '../domain/demoData.ts';
import {
  normalizeLiveWorkspaceEntities,
  normalizeWorkspaceDriveLinksWithVerifiedDefaults,
} from '../domain/sourceRegistry.ts';
import { computeSheetSyncPlan, type SheetSyncPlan } from '../domain/syncPlan.ts';
import {
  computeNextSyncBackoff,
  evaluateLeaseAcquisition,
  evaluatePublishCommit,
  SYNC_LEASE_TTL_MS,
} from '../domain/syncReliability.ts';
import type {
  AllowedEmailRecord,
  AuditLogRecord,
  BankAccountRecord,
  BankStatementCheckpoint,
  CollectionCompletenessEntry,
  ContractRecord,
  ExpenseRecord,
  FeedbackItem,
  InvestmentCashflowEvent,
  InvestmentRecord,
  LedgerCategory,
  OverdueReceivableAssessment,
  PaginatedLedgerCollection,
  ReceiptAllocationRecord,
  ReconciliationAllocationOverride,
  ReportAggregateSnapshot,
  SheetTabGidMap,
  SyncBatchRecord,
  SyncCompletenessStatus,
  SyncExecutionMode,
  SyncFailureStage,
  SyncPreservedChangeEvent,
  SyncStateRecord,
  SyncTriggerSource,
  TransactionRecord,
  UserDashboardLayout,
  UserProfile,
  WorkspaceConfig,
} from '../domain/types.ts';
import type { CfoSheetExtensionBundle } from '../domain/cfoExtensions.ts';
import type {
  AccessRequestRecord,
  ApprovalPolicyRecord,
  ApprovalRequestRecord,
  IamAuditLogRecord,
  IamNotificationRecord,
  MemberInvitationRecord,
  WorkspaceMemberRecord,
} from '../domain/iamV22.ts';
import {
  buildDefaultKnaApprovalPolicies,
  isDesignatedRootAdminEmail,
  sanitizeAuditPayload,
} from '../domain/iamV22.ts';
import type {
  CollectionForecastChange,
  ContractCollectionSchedule,
  ContractTypeOverrideRecord,
  DeadlineChangeRequest,
  MemberInviteRequestByLead,
  ProjectMembership,
  ProjectMilestone,
  ProjectProgressHistory,
  ProjectRecord,
  ProjectTask,
  RetainerPeriodException,
  RetainerRenewalRecord,
} from '../domain/projectManagement.ts';
import type {
  InvestmentAccountRecord,
  StockClosingPriceRecord,
  StockTransactionRecord,
} from '../domain/stockPortfolioEngine.ts';
import type { SheetTabSnapshots } from './googleSheetsSync.ts';
import { db, handleFirestoreError, OperationType } from './firebase.ts';

export { computeSheetSyncPlan, type SheetSyncPlan };

/**
 * Loại bỏ đệ quy tất cả thuộc tính mang giá trị `undefined` trước khi ghi vào Firestore
 * để tránh lỗi runtime "Unsupported field value: undefined".
 */
export function stripUndefined<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => stripUndefined(item)) as unknown as T;
  }
  if (value !== null && typeof value === 'object') {
    const cleaned: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      if (val !== undefined) {
        cleaned[key] = stripUndefined(val);
      }
    }
    return cleaned as T;
  }
  return value;
}

export interface LiveAuthInitResult {
  allowed: boolean;
  reason?: string;
  profile?: UserProfile;
  workspace?: WorkspaceConfig;
}

export async function ensureLiveUserAndWorkspace(params: {
  uid: string;
  email: string;
  displayName: string;
  emailVerified?: boolean;
}): Promise<LiveAuthInitResult> {
  const email = normalizeEmail(params.email);
  const emailDocId = buildEmailDocId(email);
  const isBootstrapAdmin = isBootstrapAdminEmail(email);

  let allowRecord: AllowedEmailRecord | null = null;

  if (isBootstrapAdmin) {
    try {
      const allowRef = doc(db, 'allowed_emails', emailDocId);
      const allowSnap = await getDoc(allowRef);
      if (!allowSnap.exists()) {
        const seed: AllowedEmailRecord = {
          id: emailDocId,
          email,
          displayName: params.displayName || 'Quản trị viên KNA',
          role: 'admin',
          active: true,
          addedBy: email,
          updatedAt: new Date().toISOString(),
        };
        await setDoc(allowRef, stripUndefined(seed));
        allowRecord = seed;
      } else {
        allowRecord = allowSnap.data() as AllowedEmailRecord;
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `allowed_emails/${emailDocId}`);
    }
  } else {
    try {
      const allowSnap = await getDoc(doc(db, 'allowed_emails', emailDocId));
      allowRecord = allowSnap.exists() ? (allowSnap.data() as AllowedEmailRecord) : null;
    } catch {
      return {
        allowed: false,
        reason: `Email ${email} chưa có quyền truy cập (Lớp 2: Ứng dụng & Firestore). Vui lòng liên hệ quản trị viên (${PRODUCTION_ADMIN_EMAIL}) để được cấp tài khoản.`,
      };
    }

    // Nếu tài khoản đang ở trạng thái PENDING_ACTIVATION và email đã được xác minh qua liên kết 1 lần,
    // kích hoạt thành ACTIVE trước khi đọc workspaces/kna-main để đồng bộ với Firestore Rules.
    if (params.emailVerified) {
      try {
        const memberRef = doc(db, 'workspace_members', params.uid);
        const memberSnap = await getDoc(memberRef);
        if (memberSnap.exists()) {
          const memberData = memberSnap.data() as WorkspaceMemberRecord;
          const now = new Date().toISOString();
          if (memberData.status === 'PENDING_ACTIVATION') {
            await updateDoc(memberRef, {
              status: 'ACTIVE',
              mustChangePassword: false,
              activatedAt: now,
              lastLoginAt: now,
              updatedAt: now,
            });
          } else if (memberData.status === 'ACTIVE') {
            await updateDoc(memberRef, {
              lastLoginAt: now,
              updatedAt: now,
            });
          } else if (memberData.status === 'SUSPENDED' || memberData.status === 'REVOKED') {
            return {
              allowed: false,
              reason: 'Tài khoản của bạn hiện đang bị khóa hoặc đã thu hồi quyền. Vui lòng liên hệ Quản trị viên.',
            };
          }
        }
      } catch {
        // Không chặn nếu chưa có workspace_members/{uid} hoặc đang chạy theo allowlist cũ
      }
    }
  }

  const userRef = doc(db, 'users', params.uid);
  let existingProfile: UserProfile | null = null;
  try {
    const snap = await getDoc(userRef);
    existingProfile = snap.exists() ? (snap.data() as UserProfile) : null;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `users/${params.uid}`);
  }

  const decision = resolveEffectiveSessionAccess({
    authUid: params.uid,
    authEmail: email,
    authDisplayName: params.displayName,
    emailVerified: params.emailVerified ?? true,
    allowRecord,
    userProfile: existingProfile,
  });

  if (!decision.allowed) {
    return {
      allowed: false,
      reason: decision.reason,
    };
  }

  const profile = decision.syncedProfile;
  try {
    if (!existingProfile) {
      // Tạo hồ sơ lần đầu — Firestore Rules đối chiếu trực tiếp với allowed_emails (nguồn duy nhất).
      await setDoc(userRef, stripUndefined(profile));
    } else if (decision.isBootstrapAdmin || decision.effectiveRole === 'admin') {
      const needsAdminSync =
        existingProfile.allowedEmailDocId !== profile.allowedEmailDocId ||
        existingProfile.role !== profile.role ||
        existingProfile.canExportMaster !== profile.canExportMaster ||
        existingProfile.active !== true ||
        existingProfile.displayName !== profile.displayName;
      if (needsAdminSync) {
        await setDoc(userRef, stripUndefined(profile));
      }
    } else if (existingProfile.displayName !== profile.displayName) {
      // Người dùng thường CHỈ được phép cập nhật displayName & updatedAt — tuyệt đối không tự sửa role/active/scopes.
      await updateDoc(userRef, {
        displayName: profile.displayName,
        updatedAt: profile.updatedAt,
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${params.uid}`);
  }

  const wsRef = doc(db, 'workspaces', 'kna-main');
  let workspace: WorkspaceConfig;
  try {
    const wsSnap = await getDoc(wsRef);
    if (wsSnap.exists()) {
      workspace = wsSnap.data() as WorkspaceConfig;
    } else if (decision.effectiveRole === 'admin') {
      workspace = {
        ...DEMO_WORKSPACE,
        dataSourceMode: 'MULTI_SOURCE',
        entities: normalizeLiveWorkspaceEntities([]),
        driveLinks: normalizeWorkspaceDriveLinksWithVerifiedDefaults(DEMO_WORKSPACE.driveLinks),
        openingBalanceAmount: 0,
        closedThroughDate: '',
        lastSheetsSyncAt: '',
        sheetSyncVersion: 0,
        updatedAt: new Date().toISOString(),
      };
      await setDoc(wsRef, stripUndefined(workspace));
    } else {
      workspace = {
        ...DEMO_WORKSPACE,
        dataSourceMode: 'MULTI_SOURCE',
        entities: normalizeLiveWorkspaceEntities([]),
        driveLinks: normalizeWorkspaceDriveLinksWithVerifiedDefaults(DEMO_WORKSPACE.driveLinks),
        openingBalanceAmount: 0,
        closedThroughDate: '',
        lastSheetsSyncAt: '',
        sheetSyncVersion: 0,
      };
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, 'workspaces/kna-main');
  }

  return { allowed: true, profile, workspace };
}

export type TruncatableCollectionName = PaginatedLedgerCollection;

export const FIRESTORE_PAGE_SIZE = 1000;
export const FIRESTORE_MAX_PAGES_GUARD = 200; // Tối đa 200.000 bản ghi / bảng

export const LIVE_METADATA_LIMITS = {
  bank_accounts: 500,
  bank_statement_checkpoints: 1000,
  overdue_assessments: 500,
  investment_cashflows: 500,
  audit_logs: 300,
  feedback_items: 300,
  sync_batches: 50,
  allowed_emails: 50,
  reconciliation_overrides: 500,
} as const;

export const LEDGER_COLLECTION_LABELS: Record<PaginatedLedgerCollection, string> = {
  contracts: 'Danh mục hợp đồng',
  receipt_allocations: 'Tiền thực nhận (phân bổ)',
  expenses: 'Chi phí',
  transactions: 'Giao dịch thu chi',
  investments: 'Đầu tư tài chính',
};

/**
 * Tải ĐẦY ĐỦ một collection Firestore theo cơ chế phân trang con trỏ (orderBy(documentId()) + startAfter)
 * kết hợp đối chiếu tổng số bản ghi thực tế từ máy chủ (getCountFromServer) để không bao giờ cắt ngầm dữ liệu.
 */
export async function fetchCollectionPaginated<T>(
  colName: PaginatedLedgerCollection,
  pageSize = FIRESTORE_PAGE_SIZE,
  options?: { sourceRoleFilter?: 'shared_fund' },
): Promise<{
  items: T[];
  completeness: CollectionCompletenessEntry;
}> {
  const label = LEDGER_COLLECTION_LABELS[colName];
  const colRef = collection(db, colName);
  const roleFilter = options?.sourceRoleFilter
    ? where('sourceRole', '==', options.sourceRoleFilter)
    : null;
  let serverCount: number | null = null;
  try {
    const countSnap = await getCountFromServer(roleFilter ? query(colRef, roleFilter) : colRef);
    serverCount = countSnap.data().count;
  } catch (err) {
    console.warn(`Không thể đếm tổng bản ghi máy chủ cho ${colName}:`, err);
  }

  const items: T[] = [];
  let lastDoc: QueryDocumentSnapshot | null = null;
  let pagesFetched = 0;

  try {
    while (pagesFetched < FIRESTORE_MAX_PAGES_GUARD) {
      const q: Query<DocumentData> = roleFilter
        ? lastDoc
          ? query(colRef, roleFilter, orderBy(documentId()), startAfter(lastDoc), limit(pageSize))
          : query(colRef, roleFilter, orderBy(documentId()), limit(pageSize))
        : lastDoc
          ? query(colRef, orderBy(documentId()), startAfter(lastDoc), limit(pageSize))
          : query(colRef, orderBy(documentId()), limit(pageSize));
      const snap: QuerySnapshot<DocumentData> = await getDocs(q);
      pagesFetched += 1;
      for (const d of snap.docs) {
        items.push(d.data() as T);
      }
      if (snap.docs.length < pageSize) {
        const isComplete = serverCount === null || items.length >= serverCount;
        return {
          items,
          completeness: {
            collection: colName,
            label,
            serverCount: serverCount ?? items.length,
            loadedCount: items.length,
            pagesFetched,
            isLoading: false,
            isComplete,
            ...(!isComplete
              ? {
                  error: `Chỉ nạp được ${items.length}/${serverCount} bản ghi của ${label}.`,
                }
              : {}),
          },
        };
      }
      lastDoc = snap.docs[snap.docs.length - 1];
    }

    return {
      items,
      completeness: {
        collection: colName,
        label,
        serverCount,
        loadedCount: items.length,
        pagesFetched,
        isLoading: false,
        isComplete: false,
        error: `Bảng ${label} vượt quá giới hạn ${FIRESTORE_MAX_PAGES_GUARD * pageSize} bản ghi tải trên trình duyệt.`,
      },
    };
  } catch (error) {
    const message =
      error instanceof Error ? error.message : `Lỗi tải phân trang bảng ${label}.`;
    return {
      items,
      completeness: {
        collection: colName,
        label,
        serverCount,
        loadedCount: items.length,
        pagesFetched,
        isLoading: false,
        isComplete: false,
        error: `Lỗi tải bảng ${label}: ${message}`,
      },
    };
  }
}

export interface PaginatedLedgersLoadResult {
  contracts: ContractRecord[];
  expenses: ExpenseRecord[];
  transactions: TransactionRecord[];
  receiptAllocations: ReceiptAllocationRecord[];
  investments: InvestmentRecord[];
  completeness: Record<PaginatedLedgerCollection, CollectionCompletenessEntry>;
}

export interface LedgerCollectionReadScope {
  contracts?: boolean;
  expenses?: boolean;
  expensesOnlySharedFund?: boolean;
  transactions?: boolean;
  receipt_allocations?: boolean;
  investments?: boolean;
}

function makeSkippedCollectionResult<T>(
  colName: PaginatedLedgerCollection,
): { items: T[]; completeness: CollectionCompletenessEntry } {
  return {
    items: [],
    completeness: {
      collection: colName,
      label: LEDGER_COLLECTION_LABELS[colName],
      serverCount: 0,
      loadedCount: 0,
      pagesFetched: 0,
      isLoading: false,
      isComplete: true,
    },
  };
}

/**
 * Tải đồng thời và ĐẦY ĐỦ 100% các bảng sổ cái tài chính được phép theo phạm vi quyền (scope)
 * qua phân trang con trỏ + kiểm đếm máy chủ. Không bao giờ truy vấn collection ngoài quyền!
 */
export async function fetchAllLiveLedgersPaginated(
  scope?: LedgerCollectionReadScope,
): Promise<PaginatedLedgersLoadResult> {
  const allowContracts = scope ? Boolean(scope.contracts) : true;
  const allowExpenses = scope ? Boolean(scope.expenses) : true;
  const allowTransactions = scope ? Boolean(scope.transactions) : true;
  const allowReceipts = scope ? Boolean(scope.receipt_allocations) : true;
  const allowInvestments = scope ? Boolean(scope.investments) : true;

  const [contractsRes, expensesRes, transactionsRes, allocationsRes, investmentsRes] =
    await Promise.all([
      allowContracts
        ? fetchCollectionPaginated<ContractRecord>('contracts')
        : Promise.resolve(makeSkippedCollectionResult<ContractRecord>('contracts')),
      allowExpenses
        ? fetchCollectionPaginated<ExpenseRecord>(
            'expenses',
            FIRESTORE_PAGE_SIZE,
            scope?.expensesOnlySharedFund ? { sourceRoleFilter: 'shared_fund' } : undefined,
          )
        : Promise.resolve(makeSkippedCollectionResult<ExpenseRecord>('expenses')),
      allowTransactions
        ? fetchCollectionPaginated<TransactionRecord>('transactions')
        : Promise.resolve(makeSkippedCollectionResult<TransactionRecord>('transactions')),
      allowReceipts
        ? fetchCollectionPaginated<ReceiptAllocationRecord>('receipt_allocations')
        : Promise.resolve(makeSkippedCollectionResult<ReceiptAllocationRecord>('receipt_allocations')),
      allowInvestments
        ? fetchCollectionPaginated<InvestmentRecord>('investments')
        : Promise.resolve(makeSkippedCollectionResult<InvestmentRecord>('investments')),
    ]);

  return {
    contracts: contractsRes.items,
    expenses: expensesRes.items,
    transactions: transactionsRes.items,
    receiptAllocations: allocationsRes.items,
    investments: investmentsRes.items,
    completeness: {
      contracts: contractsRes.completeness,
      receipt_allocations: allocationsRes.completeness,
      expenses: expensesRes.completeness,
      transactions: transactionsRes.completeness,
      investments: investmentsRes.completeness,
    },
  };
}

export interface LiveSessionAccessCallbacks {
  onAccessGranted: (profile: UserProfile, effectiveRole: 'admin' | 'member') => void;
  onAccessRevoked: (reason: string, code: AccessRevocationCode) => void;
}

/**
 * Lắng nghe thời gian thực đồng thời trên `allowed_emails/{emailDocId}` (nguồn phân quyền duy nhất)
 * và `users/{uid}` để phiên đang mở nhận biết tức thời việc thu hồi quyền, tạm khóa hoặc đổi vai trò.
 */
export function subscribeLiveSessionAccess(
  params: {
    uid: string;
    email: string;
    displayName?: string;
    emailVerified?: boolean;
  },
  callbacks: LiveSessionAccessCallbacks,
): () => void {
  const cleanEmail = normalizeEmail(params.email);
  const emailDocId = buildEmailDocId(cleanEmail);
  const isRoot = isBootstrapAdminEmail(cleanEmail);

  let allowLoaded = isRoot;
  let profileLoaded = false;
  let latestAllow: AllowedEmailRecord | null = null;
  let latestProfile: UserProfile | null = null;
  let stopped = false;

  const evaluate = () => {
    if (stopped || !allowLoaded) return;
    const decision = resolveEffectiveSessionAccess({
      authUid: params.uid,
      authEmail: cleanEmail,
      authDisplayName: params.displayName,
      emailVerified: params.emailVerified ?? true,
      allowRecord: latestAllow,
      userProfile: profileLoaded ? latestProfile : undefined,
    });
    if (!decision.allowed) {
      callbacks.onAccessRevoked(decision.reason, decision.revocationCode);
      return;
    }
    callbacks.onAccessGranted(decision.syncedProfile, decision.effectiveRole);
  };

  const unsubs: Unsubscribe[] = [];

  if (!isRoot) {
    unsubs.push(
      onSnapshot(
        doc(db, 'allowed_emails', emailDocId),
        (snap) => {
          allowLoaded = true;
          latestAllow = snap.exists() ? (snap.data() as AllowedEmailRecord) : null;
          evaluate();
        },
        (err) => {
          if (stopped) return;
          const code = (err as { code?: string })?.code || '';
          if (code === 'permission-denied') {
            callbacks.onAccessRevoked(
              `Quyền truy cập của ${cleanEmail} đã bị quản trị viên thu hồi hoặc tạm khóa.`,
              'not_in_allowlist',
            );
          }
        },
      ),
    );
  }

  unsubs.push(
    onSnapshot(
      doc(db, 'users', params.uid),
      (snap) => {
        profileLoaded = true;
        latestProfile = snap.exists() ? (snap.data() as UserProfile) : null;
        evaluate();
      },
      (err) => {
        if (stopped || isRoot) return;
        const code = (err as { code?: string })?.code || '';
        if (code === 'permission-denied') {
          callbacks.onAccessRevoked(
            `Phiên truy cập của ${cleanEmail} không còn hiệu lực trên Firestore.`,
            'profile_deactivated',
          );
        }
      },
    ),
  );

  return () => {
    stopped = true;
    for (const u of unsubs) u();
  };
}

export interface LiveRealtimeCallbacks {
  onWorkspace: (ws: WorkspaceConfig) => void;
  onReportAggregate: (aggregate: ReportAggregateSnapshot | null) => void;
  onSyncState?: (state: SyncStateRecord | null) => void;
  onBankAccounts: (items: BankAccountRecord[]) => void;
  onBankStatementCheckpoints?: (items: BankStatementCheckpoint[]) => void;
  onOverdueAssessments?: (items: OverdueReceivableAssessment[]) => void;
  onInvestmentCashflows?: (items: InvestmentCashflowEvent[]) => void;
  onAuditLogs?: (items: AuditLogRecord[]) => void;
  onFeedback: (items: FeedbackItem[]) => void;
  onSyncBatches: (items: SyncBatchRecord[]) => void;
  onAllowedEmails: (items: AllowedEmailRecord[]) => void;
  onDashboardLayout: (layout: UserDashboardLayout | null) => void;
  onCfoExtensions?: (bundle: CfoSheetExtensionBundle | null) => void;
  onReconciliationOverrides?: (items: ReconciliationAllocationOverride[]) => void;
  onPermissionDenied?: (path: string, message: string) => void;
  onError: (message: string) => void;
}

/**
 * Chỉ mở onSnapshot nhẹ cho cấu hình workspace, bản chụp tổng hợp KPI (`report_aggregates/kna-main`),
 * trạng thái điều phối đồng bộ (`sync_state/live_sheet`) và các bảng siêu dữ liệu nhỏ.
 * 5 sổ cái tài chính lớn được tải đủ 100% qua phân trang con trỏ khi phiên bản công bố thay đổi.
 * Khi `options.financialReadAllowed === false` (ví dụ thành viên chỉ có quyền P04 dự án),
 * trình duyệt TUYỆT ĐỐI KHÔNG mở listener tới bất kỳ collection tài chính nào.
 */
export function subscribeLiveWorkspaceStreams(
  user: UserProfile,
  callbacks: LiveRealtimeCallbacks,
  options?: { financialReadAllowed?: boolean },
): () => void {
  const unsubs: Unsubscribe[] = [];
  const financialReadAllowed = options?.financialReadAllowed !== false;

  const handleErr = (path: string) => (err: Error) => {
    const code = (err as { code?: string })?.code || '';
    if (code === 'permission-denied') {
      callbacks.onPermissionDenied?.(
        path,
        `Truy cập bị từ chối bởi Firestore Rules tại ${path}. Quyền tài khoản có thể vừa bị thu hồi hoặc hạ vai trò.`,
      );
      return;
    }
    console.error(`Firestore stream error on ${path}:`, err);
    callbacks.onError(`Lỗi đồng bộ thời gian thực (${path}): ${err.message}`);
  };

  unsubs.push(
    onSnapshot(
      doc(db, 'workspaces', 'kna-main'),
      (snap) => {
        if (snap.exists()) callbacks.onWorkspace(snap.data() as WorkspaceConfig);
      },
      handleErr('workspaces/kna-main'),
    ),
  );

  if (financialReadAllowed) {
    unsubs.push(
      onSnapshot(
        doc(db, 'report_aggregates', 'kna-main'),
        (snap) => {
          callbacks.onReportAggregate(
            snap.exists() ? (snap.data() as ReportAggregateSnapshot) : null,
          );
        },
        handleErr('report_aggregates/kna-main'),
      ),
    );

    unsubs.push(
      onSnapshot(
        doc(db, 'sync_state', 'live_sheet'),
        (snap) => {
          callbacks.onSyncState?.(snap.exists() ? (snap.data() as SyncStateRecord) : null);
        },
        handleErr('sync_state/live_sheet'),
      ),
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'bank_accounts'), limit(LIVE_METADATA_LIMITS.bank_accounts)),
        (snap) => callbacks.onBankAccounts(snap.docs.map((d) => d.data() as BankAccountRecord)),
        handleErr('bank_accounts'),
      ),
    );

    unsubs.push(
      onSnapshot(
        query(
          collection(db, 'bank_statement_checkpoints'),
          limit(LIVE_METADATA_LIMITS.bank_statement_checkpoints),
        ),
        (snap) =>
          callbacks.onBankStatementCheckpoints?.(
            snap.docs.map((d) => d.data() as BankStatementCheckpoint),
          ),
        handleErr('bank_statement_checkpoints'),
      ),
    );

    unsubs.push(
      onSnapshot(
        query(
          collection(db, 'overdue_assessments'),
          limit(LIVE_METADATA_LIMITS.overdue_assessments),
        ),
        (snap) => {
          const items = snap.docs
            .map((d) => d.data() as OverdueReceivableAssessment)
            .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
          callbacks.onOverdueAssessments?.(items);
        },
        handleErr('overdue_assessments'),
      ),
    );

    unsubs.push(
      onSnapshot(
        query(
          collection(db, 'investment_cashflows'),
          limit(LIVE_METADATA_LIMITS.investment_cashflows),
        ),
        (snap) => {
          const items = snap.docs
            .map((d) => d.data() as InvestmentCashflowEvent)
            .sort((a, b) => a.scheduledDate.localeCompare(b.scheduledDate));
          callbacks.onInvestmentCashflows?.(items);
        },
        handleErr('investment_cashflows'),
      ),
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'audit_logs'), limit(LIVE_METADATA_LIMITS.audit_logs)),
        (snap) => {
          const items = snap.docs
            .map((d) => d.data() as AuditLogRecord)
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
          callbacks.onAuditLogs?.(items);
        },
        handleErr('audit_logs'),
      ),
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'sync_batches'), limit(LIVE_METADATA_LIMITS.sync_batches)),
        (snap) => {
          const items = snap.docs
            .map((d) => d.data() as SyncBatchRecord)
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
          callbacks.onSyncBatches(items);
        },
        handleErr('sync_batches'),
      ),
    );

    unsubs.push(
      onSnapshot(
        query(
          collection(db, 'reconciliation_overrides'),
          limit(LIVE_METADATA_LIMITS.reconciliation_overrides),
        ),
        (snap) => {
          const items = snap.docs
            .map((d) => d.data() as ReconciliationAllocationOverride)
            .sort((a, b) => b.reconciledAt.localeCompare(a.reconciledAt));
          callbacks.onReconciliationOverrides?.(items);
        },
        (err) => {
          console.warn('Firestore stream warning on reconciliation_overrides:', err);
        },
      ),
    );

    unsubs.push(
      onSnapshot(
        doc(db, 'cfo_sheet_extensions', 'kna-main'),
        (snap) => {
          callbacks.onCfoExtensions?.(snap.exists() ? (snap.data() as CfoSheetExtensionBundle) : null);
        },
        (err) => {
          // Không làm gián đoạn luồng chính nếu tài liệu mở rộng chưa được khởi tạo
          console.warn('Firestore stream warning on cfo_sheet_extensions/kna-main:', err);
        },
      ),
    );
  }

  unsubs.push(
    onSnapshot(
      query(collection(db, 'feedback_items'), limit(LIVE_METADATA_LIMITS.feedback_items)),
      (snap) => {
        const items = snap.docs
          .map((d) => d.data() as FeedbackItem)
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        callbacks.onFeedback(items);
      },
      handleErr('feedback_items'),
    ),
  );

  unsubs.push(
    onSnapshot(
      doc(db, 'user_dashboards', user.uid),
      (snap) => {
        callbacks.onDashboardLayout(snap.exists() ? (snap.data() as UserDashboardLayout) : null);
      },
      handleErr(`user_dashboards/${user.uid}`),
    ),
  );

  if (user.role === 'admin') {
    unsubs.push(
      onSnapshot(
        query(collection(db, 'allowed_emails'), limit(LIVE_METADATA_LIMITS.allowed_emails)),
        (snap) => callbacks.onAllowedEmails(snap.docs.map((d) => d.data() as AllowedEmailRecord)),
        handleErr('allowed_emails'),
      ),
    );
  }

  return () => {
    for (const u of unsubs) u();
  };
}

export async function saveLiveCfoExtensions(bundle: CfoSheetExtensionBundle): Promise<void> {
  try {
    await setDoc(
      doc(db, 'cfo_sheet_extensions', bundle.id || 'kna-main'),
      stripUndefined({
        ...bundle,
        id: bundle.id || 'kna-main',
        updatedAt: new Date().toISOString(),
      }),
    );
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.WRITE,
      `cfo_sheet_extensions/${bundle.id || 'kna-main'}`,
    );
  }
}

export async function saveLiveReportAggregate(snapshot: ReportAggregateSnapshot): Promise<void> {
  try {
    await setDoc(doc(db, 'report_aggregates', snapshot.id || 'kna-main'), stripUndefined(snapshot));
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `report_aggregates/${snapshot.id || 'kna-main'}`);
  }
}

export async function saveLiveWorkspaceConfig(config: WorkspaceConfig): Promise<void> {
  try {
    await setDoc(
      doc(db, 'workspaces', 'kna-main'),
      stripUndefined({
        ...config,
        updatedAt: new Date().toISOString(),
      }),
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'workspaces/kna-main');
  }
}

/**
 * Cập nhật riêng siêu dữ liệu đồng bộ (`lastSheetsSyncAt`, `sheetSyncVersion`, `updatedAt`)
 * bằng `updateDoc` để mọi thành viên được cấp quyền đều cập nhật được phiên bản đồng bộ theo đúng Firestore rules.
 */
export async function updateLiveWorkspaceSyncMetadata(params: {
  lastSheetsSyncAt: string;
  sheetSyncVersion: number;
}): Promise<void> {
  try {
    await updateDoc(doc(db, 'workspaces', 'kna-main'), {
      lastSheetsSyncAt: params.lastSheetsSyncAt,
      sheetSyncVersion: params.sheetSyncVersion,
      updatedAt: new Date().toISOString(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, 'workspaces/kna-main');
  }
}

/**
 * Đồng bộ nhất quán trạng thái vai trò & hiệu lực từ `allowed_emails` sang các hồ sơ `users/{uid}` đã tồn tại
 * để không còn tình trạng lệch quyền giữa hai collection.
 */
async function syncUserProfilesFromAllowlist(params: {
  emailDocId: string;
  email?: string;
  displayName?: string;
  role: 'admin' | 'member';
  active: boolean;
}): Promise<number> {
  const matchedDocs = new Map<string, UserProfile>();
  try {
    const byDocIdSnap = await getDocs(
      query(collection(db, 'users'), where('allowedEmailDocId', '==', params.emailDocId)),
    );
    for (const d of byDocIdSnap.docs) {
      matchedDocs.set(d.id, d.data() as UserProfile);
    }
    if (params.email) {
      const cleanEmail = normalizeEmail(params.email);
      const byEmailSnap = await getDocs(
        query(collection(db, 'users'), where('email', '==', cleanEmail)),
      );
      for (const d of byEmailSnap.docs) {
        matchedDocs.set(d.id, d.data() as UserProfile);
      }
    }
  } catch (err) {
    console.warn('Không thể quét hồ sơ users/{uid} để đồng bộ vai trò:', err);
    return 0;
  }

  const now = new Date().toISOString();
  const mappedRole: UserProfile['role'] = params.role === 'admin' ? 'admin' : 'finance';
  const mappedExport = params.role === 'admin' && params.active;
  let updatedCount = 0;

  for (const [uid, existing] of matchedDocs.entries()) {
    if (isBootstrapAdminEmail(existing.email)) continue;
    const nextProfile: UserProfile = {
      ...existing,
      role: mappedRole,
      canExportMaster: mappedExport,
      active: params.active,
      allowedEmailDocId: params.emailDocId,
      displayName: existing.displayName || params.displayName || existing.email.split('@')[0],
      entityScopes: Array.isArray(existing.entityScopes) ? existing.entityScopes : [],
      departmentScopes: Array.isArray(existing.departmentScopes) ? existing.departmentScopes : [],
      updatedAt: now,
    };
    await setDoc(doc(db, 'users', uid), stripUndefined(nextProfile));
    updatedCount += 1;
  }
  return updatedCount;
}

export async function saveLiveAllowedEmail(record: AllowedEmailRecord): Promise<{ syncedProfiles: number }> {
  try {
    await setDoc(doc(db, 'allowed_emails', record.id), stripUndefined(record));
    const syncedProfiles = await syncUserProfilesFromAllowlist({
      emailDocId: record.id,
      email: record.email,
      displayName: record.displayName,
      role: record.role,
      active: record.active,
    });
    return { syncedProfiles };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `allowed_emails/${record.id}`);
  }
}

export async function deleteLiveAllowedEmail(
  docId: string,
  targetEmail?: string,
): Promise<{ syncedProfiles: number }> {
  try {
    await deleteDoc(doc(db, 'allowed_emails', docId));
    const syncedProfiles = await syncUserProfilesFromAllowlist({
      emailDocId: docId,
      email: targetEmail,
      role: 'member',
      active: false,
    });
    return { syncedProfiles };
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `allowed_emails/${docId}`);
  }
}

export async function saveLiveExpenseWithBusinessKey(record: ExpenseRecord): Promise<void> {
  const keyId = buildBusinessKeyDocId('expense', record.entityId, record.code);
  const expenseRef = doc(db, 'expenses', record.id);
  const keyRef = doc(db, 'business_keys', keyId);
  try {
    await runTransaction(db, async (tx) => {
      const existingKey = await tx.get(keyRef);
      if (existingKey.exists()) {
        const existingRecordId = String(existingKey.data()?.recordId ?? '');
        if (existingRecordId && existingRecordId !== record.id) {
          throw new Error(
            `Mã khoản chi "${record.code}" đã tồn tại trong cùng pháp nhân. Vui lòng đổi mã khoản chi khác.`,
          );
        }
      }
      tx.set(expenseRef, stripUndefined(record));
      tx.set(
        keyRef,
        stripUndefined({
          id: keyId,
          ledgerType: 'expense' as LedgerCategory,
          entityId: record.entityId,
          normalizedCode: normalizeCodeValue(record.code),
          recordId: record.id,
          updatedAt: record.updatedAt,
        }),
      );
    });
  } catch (error) {
    if (error instanceof Error && error.message.includes('Mã khoản chi')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, `expenses/${record.id}`);
  }
}

export async function saveLiveInvestment(record: InvestmentRecord): Promise<void> {
  try {
    await setDoc(doc(db, 'investments', record.id), stripUndefined(record));
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `investments/${record.id}`);
  }
}

export async function deleteLiveInvestment(id: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'investments', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `investments/${id}`);
  }
}

export async function saveLiveBankAccount(account: BankAccountRecord): Promise<void> {
  try {
    await setDoc(doc(db, 'bank_accounts', account.id), stripUndefined(account));
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `bank_accounts/${account.id}`);
  }
}

export async function saveLiveBankStatementCheckpoint(
  checkpoint: BankStatementCheckpoint,
): Promise<void> {
  try {
    await setDoc(
      doc(db, 'bank_statement_checkpoints', checkpoint.id),
      stripUndefined(checkpoint),
    );
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.WRITE,
      `bank_statement_checkpoints/${checkpoint.id}`,
    );
  }
}

export async function deleteLiveBankStatementCheckpoint(id: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'bank_statement_checkpoints', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `bank_statement_checkpoints/${id}`);
  }
}

export async function saveLiveOverdueAssessment(
  record: OverdueReceivableAssessment,
): Promise<void> {
  try {
    await setDoc(doc(db, 'overdue_assessments', record.id), stripUndefined(record));
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `overdue_assessments/${record.id}`);
  }
}

export async function deleteLiveOverdueAssessment(id: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'overdue_assessments', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `overdue_assessments/${id}`);
  }
}

export async function saveLiveInvestmentCashflow(
  record: InvestmentCashflowEvent,
): Promise<void> {
  try {
    await setDoc(doc(db, 'investment_cashflows', record.id), stripUndefined(record));
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `investment_cashflows/${record.id}`);
  }
}

export async function deleteLiveInvestmentCashflow(id: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'investment_cashflows', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `investment_cashflows/${id}`);
  }
}

export async function appendLiveAuditLog(record: AuditLogRecord): Promise<void> {
  try {
    await setDoc(doc(db, 'audit_logs', record.id), stripUndefined(record));
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `audit_logs/${record.id}`);
  }
}

export async function saveLiveFeedback(item: FeedbackItem): Promise<void> {
  try {
    await setDoc(doc(db, 'feedback_items', item.id), stripUndefined(item));
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `feedback_items/${item.id}`);
  }
}

export async function saveLiveDashboardLayout(layout: UserDashboardLayout): Promise<void> {
  try {
    await setDoc(doc(db, 'user_dashboards', layout.uid), stripUndefined(layout));
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `user_dashboards/${layout.uid}`);
  }
}

export async function saveLiveLedgerWithBusinessKey(params: {
  category: LedgerCategory;
  record: ContractRecord | ExpenseRecord;
  previousCode?: string;
  previousEntityId?: string;
}): Promise<void> {
  const { category, record, previousCode, previousEntityId } = params;
  const colName = category === 'contract' ? 'contracts' : 'expenses';
  const newKeyId = buildBusinessKeyDocId(category, record.entityId, record.code);

  try {
    await runTransaction(db, async (tx) => {
      const recordRef = doc(db, colName, record.id);
      const keyRef = doc(db, 'business_keys', newKeyId);

      // Đọc toàn bộ tài liệu trước khi ghi (yêu cầu transaction Firestore + đối chiếu Rules nguyên tử)
      const [existingRecSnap, keySnap] = await Promise.all([tx.get(recordRef), tx.get(keyRef)]);

      if (keySnap.exists() && keySnap.data().recordId !== record.id) {
        throw new Error(
          `Mã "${record.code}" đã tồn tại trong pháp nhân ${record.entityId} (khóa chống trùng được thực thi tại Firestore Rules).`,
        );
      }

      const existingData = existingRecSnap.exists()
        ? (existingRecSnap.data() as ContractRecord | ExpenseRecord)
        : null;
      const actualPrevCode = existingData?.code ?? previousCode;
      const actualPrevEntity = existingData?.entityId ?? previousEntityId;
      const oldKeyId =
        actualPrevCode && actualPrevEntity
          ? buildBusinessKeyDocId(category, actualPrevEntity, actualPrevCode)
          : null;

      let oldKeyOwned = false;
      if (oldKeyId && oldKeyId !== newKeyId) {
        const oldKeySnap = await tx.get(doc(db, 'business_keys', oldKeyId));
        oldKeyOwned = oldKeySnap.exists() && oldKeySnap.data().recordId === record.id;
      }

      const nextVersion = existingData
        ? Math.max(record.version, (existingData.version ?? 1) + 1)
        : Math.max(1, record.version);
      const finalRecord = { ...record, version: nextVersion };

      if (oldKeyId && oldKeyOwned) {
        tx.delete(doc(db, 'business_keys', oldKeyId));
      }
      tx.set(
        keyRef,
        stripUndefined({
          id: newKeyId,
          ledgerType: category,
          entityId: finalRecord.entityId,
          normalizedCode: normalizeCodeValue(finalRecord.code),
          recordId: finalRecord.id,
          updatedAt: new Date().toISOString(),
        }),
      );
      tx.set(recordRef, stripUndefined(finalRecord));
    });
  } catch (error) {
    if (error instanceof Error && error.message.includes('khóa chống trùng')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, `${colName}/${record.id}`);
  }
}

/**
 * Chuyển hợp đồng/khoản chi sang trạng thái vô hiệu có lịch sử (`source_removed`) thay vì xóa cứng,
 * đồng thời giải phóng khóa chống trùng `business_keys` nguyên tử trong cùng transaction.
 */
export async function deactivateLiveLedgerWithBusinessKey(params: {
  category: LedgerCategory;
  record: ContractRecord | ExpenseRecord;
}): Promise<void> {
  const { category, record } = params;
  const colName = category === 'contract' ? 'contracts' : 'expenses';
  const keyId = buildBusinessKeyDocId(category, record.entityId, record.code);

  try {
    await runTransaction(db, async (tx) => {
      const recordRef = doc(db, colName, record.id);
      const keyRef = doc(db, 'business_keys', keyId);
      const [existingRecSnap, keySnap] = await Promise.all([tx.get(recordRef), tx.get(keyRef)]);
      const existingVersion = existingRecSnap.exists()
        ? Number((existingRecSnap.data() as { version?: number }).version ?? 1)
        : 0;
      const finalRecord = {
        ...record,
        syncStatus: 'source_removed' as const,
        version: existingVersion > 0 ? Math.max(record.version, existingVersion + 1) : Math.max(1, record.version),
      };
      if (keySnap.exists() && keySnap.data().recordId === record.id) {
        tx.delete(keyRef);
      }
      tx.set(recordRef, stripUndefined(finalRecord));
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `${colName}/${record.id}`);
  }
}

export async function saveLiveTransaction(txRecord: TransactionRecord): Promise<void> {
  try {
    await setDoc(doc(db, 'transactions', txRecord.id), stripUndefined(txRecord));
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `transactions/${txRecord.id}`);
  }
}

export async function updateLiveTransactionConfirmation(params: {
  transaction: TransactionRecord;
  confirmedByAccounting: boolean;
  statementCode?: string;
  adjustmentReason?: string;
  actorEmail?: string;
}): Promise<TransactionRecord> {
  const now = new Date().toISOString();
  const nextStatement =
    params.statementCode !== undefined
      ? params.statementCode.trim().slice(0, 100)
      : params.transaction.statementCode;
  const nextReason =
    params.adjustmentReason !== undefined
      ? params.adjustmentReason.trim().slice(0, 400)
      : params.transaction.adjustmentReason;
  const cleanEmail = params.actorEmail?.trim().slice(0, 160);
  const updated: TransactionRecord = {
    ...params.transaction,
    confirmedByAccounting: params.confirmedByAccounting,
    appEnrichedAt: now,
    ...(cleanEmail ? { appEnrichedByEmail: cleanEmail } : {}),
    updatedAt: now,
    ...(nextStatement ? { statementCode: nextStatement } : {}),
    ...(nextReason ? { adjustmentReason: nextReason } : {}),
  };
  if (!nextStatement) {
    delete updated.statementCode;
  }
  if (!nextReason) {
    delete updated.adjustmentReason;
  }
  await saveLiveTransaction(updated);
  return updated;
}

export async function saveLiveReceiptAllocation(record: ReceiptAllocationRecord): Promise<void> {
  try {
    await setDoc(doc(db, 'receipt_allocations', record.id), stripUndefined(record));
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `receipt_allocations/${record.id}`);
  }
}

export async function saveLiveSyncBatch(batch: SyncBatchRecord): Promise<void> {
  try {
    await setDoc(doc(db, 'sync_batches', batch.id), stripUndefined(batch));
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `sync_batches/${batch.id}`);
  }
}

export type AcquireLeaseTransactionResult =
  | {
      ok: true;
      leaseId: string;
      syncBatchId: string;
      basePublishedVersion: number;
      targetVersion: number;
      startedAt: string;
    }
  | {
      ok: false;
      reason: 'already_running' | 'stale_version';
      message: string;
      serverPublishedVersion: number;
    };

/**
 * Chiếm khóa phân tán `sync_state/live_sheet` trong giao dịch Firestore nguyên tử:
 * - Chống hai phiên trình duyệt chạy đồng bộ song song.
 * - Kiểm tra lạc quan `expectedPublishedVersion` để chặn ghi đè từ snapshot cũ.
 * - Ghi ngay bản ghi nhật ký `sync_batches/{batchId}` ở trạng thái `in_progress` để mọi thất bại giữa lô đều có dấu vết.
 */
export async function acquireLiveSyncLease(params: {
  leaseId: string;
  syncBatchId: string;
  actorUid: string;
  actorEmail: string;
  trigger: SyncTriggerSource;
  expectedPublishedVersion: number;
  executionMode: SyncExecutionMode;
}): Promise<AcquireLeaseTransactionResult> {
  const stateRef = doc(db, 'sync_state', 'live_sheet');
  const workspaceRef = doc(db, 'workspaces', 'kna-main');
  const batchRef = doc(db, 'sync_batches', params.syncBatchId);

  try {
    return await runTransaction(db, async (tx) => {
      const [stateSnap, wsSnap] = await Promise.all([tx.get(stateRef), tx.get(workspaceRef)]);
      const wsVersion = wsSnap.exists()
        ? Math.max(0, Number((wsSnap.data() as WorkspaceConfig).sheetSyncVersion ?? 0))
        : 0;

      const existingState: SyncStateRecord | null = stateSnap.exists()
        ? (stateSnap.data() as SyncStateRecord)
        : wsVersion > 0
          ? {
              id: 'live_sheet',
              status: 'idle',
              publishedSyncVersion: wsVersion,
              completenessStatus: 'complete',
              consecutiveFailures: 0,
              pausedDueToAuthError: false,
              updatedAt: new Date().toISOString(),
            }
          : null;

      const nowMs = Date.now();
      const decision = evaluateLeaseAcquisition({
        current: existingState,
        requesterLeaseId: params.leaseId,
        expectedPublishedVersion: params.expectedPublishedVersion,
        nowMs,
        leaseTtlMs: SYNC_LEASE_TTL_MS,
      });

      if (!decision.ok) {
        return {
          ok: false as const,
          reason: decision.reason,
          message: decision.message,
          serverPublishedVersion: decision.serverPublishedVersion,
        };
      }

      const nextState: SyncStateRecord = {
        id: 'live_sheet',
        status: 'running',
        publishedSyncVersion: decision.basePublishedVersion,
        leaseId: params.leaseId,
        leaseOwnerUid: params.actorUid,
        leaseOwnerEmail: params.actorEmail,
        leaseAcquiredAt: decision.leaseAcquiredAt,
        leaseExpiresAt: decision.leaseExpiresAt,
        inProgressBatchId: params.syncBatchId,
        inProgressTargetVersion: decision.targetVersion,
        lastAttemptAt: decision.leaseAcquiredAt,
        lastAttemptBatchId: params.syncBatchId,
        lastAttemptTrigger: params.trigger,
        lastAttemptByEmail: params.actorEmail,
        lastAttemptSummary: `Đang thực thi lô v${decision.targetVersion} (${params.trigger})...`,
        lastSuccessAt: existingState?.lastSuccessAt,
        lastSuccessBatchId: existingState?.lastSuccessBatchId,
        lastSuccessVersion: existingState?.lastSuccessVersion,
        completenessStatus: existingState?.completenessStatus ?? 'never_synced',
        consecutiveFailures: existingState?.consecutiveFailures ?? 0,
        nextRetryAfterAt: existingState?.nextRetryAfterAt,
        pausedDueToAuthError: false,
        updatedAt: decision.leaseAcquiredAt,
      };

      const initialBatch: SyncBatchRecord = {
        id: params.syncBatchId,
        source: 'live_sheet',
        status: 'in_progress',
        totalRows: 0,
        processedRows: 0,
        errorCount: 0,
        trigger: params.trigger,
        basePublishedVersion: decision.basePublishedVersion,
        targetVersion: decision.targetVersion,
        startedAt: decision.leaseAcquiredAt,
        actorEmail: params.actorEmail,
        executionMode: params.executionMode,
        summary: `Đang khởi chạy đồng bộ v${decision.targetVersion} từ bản v${decision.basePublishedVersion}...`,
        createdByUid: params.actorUid,
        createdAt: decision.leaseAcquiredAt,
      };

      tx.set(stateRef, stripUndefined(nextState));
      tx.set(batchRef, stripUndefined(initialBatch));

      return {
        ok: true as const,
        leaseId: params.leaseId,
        syncBatchId: params.syncBatchId,
        basePublishedVersion: decision.basePublishedVersion,
        targetVersion: decision.targetVersion,
        startedAt: decision.leaseAcquiredAt,
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'sync_state/live_sheet');
  }
}

/**
 * Giao dịch chốt công bố snapshot nguyên tử:
 * Chỉ nâng `publishedSyncVersion`, cập nhật `report_aggregates/kna-main` và `workspaces/kna-main`
 * khi khóa lease vẫn thuộc về đúng lô này, đủ 5/5 tab bắt buộc và không có lỗi ghi giữa lô.
 */
export async function commitLiveSyncPublish(params: {
  leaseId: string;
  syncBatchId: string;
  targetVersion: number;
  actorUid: string;
  actorEmail: string;
  trigger: SyncTriggerSource;
  executionMode: SyncExecutionMode;
  startedAt: string;
  aggregate: ReportAggregateSnapshot;
  totalSourceRows: number;
  totalValidRows: number;
  totalErrorRows: number;
  warningsCount: number;
  allRequiredTabsValid: boolean;
  summary: string;
  shouldAdvanceVersion: boolean;
  resolvedTabGids?: SheetTabGidMap;
}): Promise<{ ok: true; publishedVersion: number } | { ok: false; message: string }> {
  const stateRef = doc(db, 'sync_state', 'live_sheet');
  const workspaceRef = doc(db, 'workspaces', 'kna-main');
  const aggregateRef = doc(db, 'report_aggregates', 'kna-main');
  const batchRef = doc(db, 'sync_batches', params.syncBatchId);

  try {
    return await runTransaction(db, async (tx) => {
      const [stateSnap, wsSnap] = await Promise.all([tx.get(stateRef), tx.get(workspaceRef)]);
      const currentState = stateSnap.exists() ? (stateSnap.data() as SyncStateRecord) : null;
      const now = new Date().toISOString();

      if (params.shouldAdvanceVersion) {
        const check = evaluatePublishCommit({
          current: currentState,
          leaseId: params.leaseId,
          targetVersion: params.targetVersion,
          writeErrorsCount: 0,
          allRequiredTabsValid: params.allRequiredTabsValid,
        });
        if (!check.ok) {
          return { ok: false as const, message: check.message };
        }
      } else if (!currentState || currentState.leaseId !== params.leaseId) {
        return {
          ok: false as const,
          message: 'Khóa đồng bộ (lease) đã hết hạn hoặc bị thay thế trước khi chốt trạng thái.',
        };
      }

      const nextPublishedVersion = params.shouldAdvanceVersion
        ? params.targetVersion
        : Math.max(0, Number(currentState?.publishedSyncVersion ?? 0));

      const hasDataIssues = params.totalErrorRows > 0 || params.warningsCount > 0;
      const batchStatus: SyncBatchRecord['status'] = hasDataIssues ? 'partial_error' : 'completed';
      const completenessStatus: SyncCompletenessStatus =
        params.allRequiredTabsValid && !hasDataIssues ? 'complete' : 'incomplete';

      const nextState: SyncStateRecord = {
        id: 'live_sheet',
        status: batchStatus === 'completed' ? 'completed' : 'partial_error',
        publishedSyncVersion: nextPublishedVersion,
        lastAttemptAt: now,
        lastAttemptBatchId: params.syncBatchId,
        lastAttemptStatus: batchStatus,
        lastAttemptTrigger: params.trigger,
        lastAttemptByEmail: params.actorEmail,
        lastAttemptSummary: params.summary.slice(0, 500),
        lastSuccessAt: now,
        lastSuccessBatchId: params.syncBatchId,
        lastSuccessVersion: nextPublishedVersion,
        completenessStatus,
        consecutiveFailures: 0,
        pausedDueToAuthError: false,
        updatedAt: now,
      };

      const finalBatch: SyncBatchRecord = {
        id: params.syncBatchId,
        source: 'live_sheet',
        status: batchStatus,
        totalRows: params.totalSourceRows,
        processedRows: params.totalValidRows,
        sourceRows: params.totalSourceRows,
        validRows: params.totalValidRows,
        allRequiredTabsValid: params.allRequiredTabsValid,
        errorCount: params.totalErrorRows + params.warningsCount,
        trigger: params.trigger,
        basePublishedVersion: Math.max(0, Number(currentState?.publishedSyncVersion ?? 0)),
        targetVersion: nextPublishedVersion,
        startedAt: params.startedAt,
        finishedAt: now,
        actorEmail: params.actorEmail,
        executionMode: params.executionMode,
        summary: params.summary.slice(0, 500),
        createdByUid: params.actorUid,
        createdAt: params.startedAt,
      };

      tx.set(stateRef, stripUndefined(nextState));
      tx.set(batchRef, stripUndefined(finalBatch));

      const existingWsTabGids = wsSnap.exists()
        ? ((wsSnap.data() as WorkspaceConfig).sheetTabGids ?? {})
        : {};
      const mergedTabGids: SheetTabGidMap = {
        ...existingWsTabGids,
        ...(params.resolvedTabGids ?? {}),
      };
      const hasMergedTabGids = Object.keys(mergedTabGids).length > 0;
      const tabGidsChanged =
        hasMergedTabGids && JSON.stringify(mergedTabGids) !== JSON.stringify(existingWsTabGids);

      if (params.shouldAdvanceVersion) {
        tx.set(aggregateRef, stripUndefined({ ...params.aggregate, syncVersion: nextPublishedVersion }));
        if (wsSnap.exists()) {
          tx.update(workspaceRef, {
            lastSheetsSyncAt: now,
            sheetSyncVersion: nextPublishedVersion,
            ...(hasMergedTabGids ? { sheetTabGids: mergedTabGids } : {}),
            updatedAt: now,
          });
        }
      } else if (wsSnap.exists() && tabGidsChanged) {
        tx.update(workspaceRef, {
          sheetTabGids: mergedTabGids,
          updatedAt: now,
        });
      }

      return { ok: true as const, publishedVersion: nextPublishedVersion };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'sync_state/live_sheet');
  }
}

/**
 * Ghi nhật ký đầy đủ cho mọi lô thất bại hoặc lỗi giữa chừng (`failed` / `partial_error`),
 * giải phóng khóa lease, tính chu kỳ giãn backoff (hoặc tạm dừng khi lỗi quyền),
 * và TUYỆT ĐỐI GIỮ NGUYÊN `publishedSyncVersion` đã công bố trước đó.
 */
export async function recordLiveSyncFailureOrPartial(params: {
  leaseId?: string;
  syncBatchId: string;
  actorUid: string;
  actorEmail: string;
  trigger: SyncTriggerSource;
  executionMode: SyncExecutionMode;
  basePublishedVersion: number;
  targetVersion: number;
  startedAt: string;
  status: 'failed' | 'partial_error';
  failedStage: SyncFailureStage;
  totalRows: number;
  processedRows: number;
  validRows?: number;
  errorCount: number;
  allRequiredTabsValid: boolean;
  summary: string;
  errorDetails?: string;
  pauseDueToAuthError: boolean;
  baseIntervalSec: number;
  preservedAggregate?: ReportAggregateSnapshot;
}): Promise<{ consecutiveFailures: number; nextRetryAfterAt?: string }> {
  const stateRef = doc(db, 'sync_state', 'live_sheet');
  const batchRef = doc(db, 'sync_batches', params.syncBatchId);
  const aggregateRef = doc(db, 'report_aggregates', 'kna-main');

  try {
    return await runTransaction(db, async (tx) => {
      const stateSnap = await tx.get(stateRef);
      const existing = stateSnap.exists() ? (stateSnap.data() as SyncStateRecord) : null;
      const nowMs = Date.now();
      const now = new Date(nowMs).toISOString();

      const preservedPublishedVersion = Math.max(
        params.basePublishedVersion,
        Number(existing?.publishedSyncVersion ?? 0),
      );
      const nextFailures = Math.max(1, Number(existing?.consecutiveFailures ?? 0) + 1);
      const backoff = computeNextSyncBackoff({
        baseIntervalSec: params.baseIntervalSec,
        consecutiveFailures: nextFailures,
        pausedDueToAuthError: params.pauseDueToAuthError,
        nowMs,
      });

      // Chỉ giải phóng khóa nếu khóa đang thuộc lô này hoặc chưa có ai giữ
      const ownsLease = !existing?.leaseId || !params.leaseId || existing.leaseId === params.leaseId;

      if (ownsLease) {
        const nextState: SyncStateRecord = {
          id: 'live_sheet',
          status: params.status,
          publishedSyncVersion: preservedPublishedVersion,
          lastAttemptAt: now,
          lastAttemptBatchId: params.syncBatchId,
          lastAttemptStatus: params.status,
          lastAttemptTrigger: params.trigger,
          lastAttemptByEmail: params.actorEmail,
          lastAttemptSummary: params.summary.slice(0, 500),
          lastAttemptFailedStage: params.failedStage,
          lastSuccessAt: existing?.lastSuccessAt,
          lastSuccessBatchId: existing?.lastSuccessBatchId,
          lastSuccessVersion: existing?.lastSuccessVersion,
          completenessStatus: params.failedStage === 'validate_structure' ? 'incomplete' : 'error',
          consecutiveFailures: nextFailures,
          nextRetryAfterAt: backoff.nextRetryAfterAt,
          pausedDueToAuthError: params.pauseDueToAuthError,
          updatedAt: now,
        };
        tx.set(stateRef, stripUndefined(nextState));
      }

      const failedBatch: SyncBatchRecord = {
        id: params.syncBatchId,
        source: 'live_sheet',
        status: params.status,
        totalRows: Math.max(0, params.totalRows),
        processedRows: Math.max(0, params.processedRows),
        sourceRows: Math.max(0, params.totalRows),
        validRows: Math.max(0, params.validRows ?? params.processedRows),
        allRequiredTabsValid: params.allRequiredTabsValid,
        errorCount: Math.max(1, params.errorCount),
        trigger: params.trigger,
        basePublishedVersion: preservedPublishedVersion,
        targetVersion: params.targetVersion,
        failedStage: params.failedStage,
        errorDetails: (params.errorDetails || params.summary).slice(0, 1000),
        startedAt: params.startedAt,
        finishedAt: now,
        actorEmail: params.actorEmail,
        executionMode: params.executionMode,
        summary: params.summary.slice(0, 500),
        createdByUid: params.actorUid,
        createdAt: params.startedAt,
      };
      tx.set(batchRef, stripUndefined(failedBatch));

      if (params.preservedAggregate) {
        tx.set(
          aggregateRef,
          stripUndefined({
            ...params.preservedAggregate,
            syncVersion: Math.max(preservedPublishedVersion, params.preservedAggregate.syncVersion),
          }),
        );
      }

      return {
        consecutiveFailures: nextFailures,
        nextRetryAfterAt: backoff.nextRetryAfterAt,
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `sync_batches/${params.syncBatchId}`);
  }
}

/**
 * Thực thi một kế hoạch diff đã được đầu mối máy chủ tính sẵn lên Firestore
 * (tôn trọng khóa chống trùng mã nguyên tử cho hợp đồng/khoản chi và báo cáo chính xác mọi lỗi ghi giữa lô).
 */
export async function applyPreparedSyncPlanToFirestore(plan: SheetSyncPlan): Promise<{
  addedCount: number;
  updatedCount: number;
  restoredCount: number;
  removedCount: number;
  skippedCount: number;
  lockedSkippedCount: number;
  reviewFlaggedCount: number;
  preservedChangeEvents: SyncPreservedChangeEvent[];
  syncErrors: string[];
}> {
  const syncErrors: string[] = [];
  let addedSucceeded = 0;
  let updatedSucceeded = 0;
  let restoredSucceeded = 0;
  let removedSucceeded = 0;

  const trackUpsertSuccess = (changeType: 'added' | 'updated' | 'restored') => {
    if (changeType === 'added') addedSucceeded += 1;
    else if (changeType === 'restored') restoredSucceeded += 1;
    else updatedSucceeded += 1;
  };

  const formatErr = (label: string, err: unknown): string => {
    const raw = err instanceof Error ? err.message : String(err);
    try {
      const parsed = JSON.parse(raw) as { error?: string };
      if (parsed?.error) return `${label}: ${parsed.error}`;
    } catch {
      // keep raw message
    }
    return `${label}: ${raw}`;
  };

  for (const acc of plan.bankAccountsToCreate) {
    try {
      await saveLiveBankAccount(acc);
    } catch (err) {
      syncErrors.push(formatErr(`Tài khoản ${acc.accountCode}`, err));
    }
  }

  for (const { record, prev, changeType } of plan.contractsToUpsert) {
    try {
      await saveLiveLedgerWithBusinessKey({
        category: 'contract',
        record,
        previousCode: prev?.code,
        previousEntityId: prev?.entityId,
      });
      trackUpsertSuccess(changeType);
    } catch (err) {
      syncErrors.push(formatErr(`Hợp đồng ${record.code}`, err));
    }
  }
  for (const removedContract of plan.contractsToDeactivate) {
    try {
      await deactivateLiveLedgerWithBusinessKey({
        category: 'contract',
        record: removedContract,
      });
      removedSucceeded += 1;
    } catch (err) {
      syncErrors.push(formatErr(`Vô hiệu HĐ ${removedContract.code}`, err));
    }
  }

  for (const { record, prev, changeType } of plan.expensesToUpsert) {
    try {
      await saveLiveLedgerWithBusinessKey({
        category: 'expense',
        record,
        previousCode: prev?.code,
        previousEntityId: prev?.entityId,
      });
      trackUpsertSuccess(changeType);
    } catch (err) {
      syncErrors.push(formatErr(`Khoản chi ${record.code}`, err));
    }
  }
  for (const removedExpense of plan.expensesToDeactivate) {
    try {
      await deactivateLiveLedgerWithBusinessKey({
        category: 'expense',
        record: removedExpense,
      });
      removedSucceeded += 1;
    } catch (err) {
      syncErrors.push(formatErr(`Vô hiệu chi phí ${removedExpense.code}`, err));
    }
  }

  for (const { record, changeType } of plan.transactionsToUpsert) {
    try {
      await saveLiveTransaction(record);
      trackUpsertSuccess(changeType);
    } catch (err) {
      syncErrors.push(formatErr(`Giao dịch ${record.knaRowId || record.id}`, err));
    }
  }
  for (const removedTx of plan.transactionsToDeactivate) {
    try {
      await saveLiveTransaction(removedTx);
      removedSucceeded += 1;
    } catch (err) {
      syncErrors.push(formatErr(`Vô hiệu giao dịch ${removedTx.knaRowId || removedTx.id}`, err));
    }
  }

  for (const { record, changeType } of plan.receiptAllocationsToUpsert) {
    try {
      await saveLiveReceiptAllocation(record);
      trackUpsertSuccess(changeType);
    } catch (err) {
      syncErrors.push(formatErr(`Phân bổ thu ${record.knaRowId || record.id}`, err));
    }
  }
  for (const removedAlloc of plan.receiptAllocationsToDeactivate) {
    try {
      await saveLiveReceiptAllocation(removedAlloc);
      removedSucceeded += 1;
    } catch (err) {
      syncErrors.push(formatErr(`Vô hiệu phân bổ ${removedAlloc.knaRowId || removedAlloc.id}`, err));
    }
  }

  for (const { record, changeType } of plan.investmentsToUpsert) {
    try {
      await saveLiveInvestment(record);
      trackUpsertSuccess(changeType);
    } catch (err) {
      syncErrors.push(formatErr(`Đầu tư ${record.code}`, err));
    }
  }
  for (const removedInv of plan.investmentsToDeactivate) {
    try {
      await saveLiveInvestment(removedInv);
      removedSucceeded += 1;
    } catch (err) {
      syncErrors.push(formatErr(`Vô hiệu đầu tư ${removedInv.code}`, err));
    }
  }

  return {
    addedCount: addedSucceeded,
    updatedCount: updatedSucceeded,
    restoredCount: restoredSucceeded,
    removedCount: removedSucceeded,
    skippedCount: plan.skippedCount,
    lockedSkippedCount: plan.lockedSkippedCount,
    reviewFlaggedCount: plan.reviewFlaggedCount,
    preservedChangeEvents: plan.preservedChangeEvents,
    syncErrors,
  };
}

/**
 * Thực thi đồng bộ diff-only lên Firestore với trạng thái vô hiệu có lịch sử (không xóa cứng).
 */
export async function syncDiffPayloadToFirestore(params: {
  sourceSpreadsheetId: string;
  syncBatchId: string;
  syncVersion: number;
  tabSnapshots: SheetTabSnapshots;
  closedThroughDate: string;
  incomingContracts: ContractRecord[];
  existingContracts: ContractRecord[];
  incomingExpenses: ExpenseRecord[];
  existingExpenses: ExpenseRecord[];
  incomingTransactions: TransactionRecord[];
  existingTransactions: TransactionRecord[];
  incomingReceiptAllocations?: ReceiptAllocationRecord[];
  existingReceiptAllocations?: ReceiptAllocationRecord[];
  incomingInvestments: InvestmentRecord[];
  existingInvestments: InvestmentRecord[];
  discoveredBankAccounts?: BankAccountRecord[];
  existingBankAccounts?: BankAccountRecord[];
  quarantinedDocIds?: {
    contracts?: Set<string>;
    expenses?: Set<string>;
    transactions?: Set<string>;
    receiptAllocations?: Set<string>;
    investments?: Set<string>;
  };
}): Promise<{
  addedCount: number;
  updatedCount: number;
  restoredCount: number;
  removedCount: number;
  skippedCount: number;
  lockedSkippedCount: number;
  reviewFlaggedCount: number;
  preservedChangeEvents: SyncPreservedChangeEvent[];
  syncErrors: string[];
}> {
  const plan = computeSheetSyncPlan(params);
  return applyPreparedSyncPlanToFirestore(plan);
}

// ============================================================================
// KNA FINANCE HUB V2.2 — FIRESTORE PERSISTENCE FOR IAM, APPROVALS & ALERTS
// ============================================================================

export async function ensureLiveWorkspaceMemberBootstrap(params: {
  uid: string;
  email: string;
  displayName: string;
  legacyRole: UserProfile['role'];
}): Promise<WorkspaceMemberRecord | null> {
  const cleanEmail = normalizeEmail(params.email);
  const memberRef = doc(db, 'workspace_members', params.uid);
  try {
    const snap = await getDoc(memberRef);
    if (snap.exists()) {
      return snap.data() as WorkspaceMemberRecord;
    }
    const isRoot = isDesignatedRootAdminEmail(cleanEmail);
    if (!isRoot) return null;
    const now = new Date().toISOString();
    const rootMember: WorkspaceMemberRecord = {
      uid: params.uid,
      workspaceId: 'kna-main',
      email: cleanEmail,
      displayName: params.displayName || 'Phạm Gia Bảo (Root Admin)',
      department: 'Ban Quản trị Hệ thống KNA',
      title: 'Root Admin · KNA Finance Hub',
      status: 'ACTIVE',
      roles: ['ROOT_ADMIN'],
      entityScopes: [],
      allEntitiesAllowed: true,
      departmentScopes: [],
      explicitAllows: [],
      explicitDenies: [],
      canExportData: true,
      approvalLimitVnd: null,
      joinedAt: now,
      lastLoginAt: now,
      accessExpiresAt: null,
      invitedByUid: params.uid,
      invitedByEmail: cleanEmail,
      updatedAt: now,
    };
    await setDoc(memberRef, stripUndefined(rootMember));
    return rootMember;
  } catch (err) {
    console.warn('Không thể khởi tạo workspace_members/{uid}:', err);
    return null;
  }
}

export interface LiveV22IamCallbacks {
  onMembers: (items: WorkspaceMemberRecord[]) => void;
  onInvitations: (items: MemberInvitationRecord[]) => void;
  onAccessRequests: (items: AccessRequestRecord[]) => void;
  onApprovalRequests: (items: ApprovalRequestRecord[]) => void;
  onApprovalPolicies: (items: ApprovalPolicyRecord[]) => void;
  onNotifications: (items: IamNotificationRecord[]) => void;
  onIamAuditLogs: (items: IamAuditLogRecord[]) => void;
  onError?: (msg: string) => void;
}

export function subscribeLiveV22IamStreams(
  params: { uid: string; isAdmin: boolean },
  callbacks: LiveV22IamCallbacks,
): () => void {
  const unsubs: Unsubscribe[] = [];
  const handleErr = (label: string) => (err: Error) => {
    console.warn(`V2.2 IAM stream warning (${label}):`, err.message);
    callbacks.onError?.(`Cảnh báo luồng V2.2 (${label}): ${err.message}`);
  };

  if (params.isAdmin) {
    unsubs.push(
      onSnapshot(
        query(collection(db, 'workspace_members'), limit(200)),
        (snap) => {
          callbacks.onMembers(
            snap.docs
              .map((d) => d.data() as WorkspaceMemberRecord)
              .sort((a, b) => a.email.localeCompare(b.email)),
          );
        },
        handleErr('workspace_members'),
      ),
    );
    unsubs.push(
      onSnapshot(
        query(collection(db, 'invitations'), limit(200)),
        (snap) => {
          callbacks.onInvitations(
            snap.docs
              .map((d) => d.data() as MemberInvitationRecord)
              .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
          );
        },
        handleErr('invitations'),
      ),
    );
    unsubs.push(
      onSnapshot(
        query(collection(db, 'access_requests'), limit(200)),
        (snap) => {
          callbacks.onAccessRequests(
            snap.docs
              .map((d) => d.data() as AccessRequestRecord)
              .sort((a, b) => b.submittedAt.localeCompare(a.submittedAt)),
          );
        },
        handleErr('access_requests'),
      ),
    );
    unsubs.push(
      onSnapshot(
        query(collection(db, 'iam_audit_logs'), limit(400)),
        (snap) => {
          callbacks.onIamAuditLogs(
            snap.docs
              .map((d) => d.data() as IamAuditLogRecord)
              .sort((a, b) => b.serverTime.localeCompare(a.serverTime)),
          );
        },
        handleErr('iam_audit_logs'),
      ),
    );
  } else {
    // Non-admin: chỉ đọc hồ sơ thành viên của chính mình + yêu cầu truy cập của chính mình
    unsubs.push(
      onSnapshot(
        doc(db, 'workspace_members', params.uid),
        (snap) => {
          callbacks.onMembers(snap.exists() ? [snap.data() as WorkspaceMemberRecord] : []);
        },
        handleErr(`workspace_members/${params.uid}`),
      ),
    );
    unsubs.push(
      onSnapshot(
        query(collection(db, 'access_requests'), where('requesterUid', '==', params.uid), limit(20)),
        (snap) => {
          callbacks.onAccessRequests(
            snap.docs
              .map((d) => d.data() as AccessRequestRecord)
              .sort((a, b) => b.submittedAt.localeCompare(a.submittedAt)),
          );
        },
        handleErr('access_requests(self)'),
      ),
    );
  }

  unsubs.push(
    onSnapshot(
      query(collection(db, 'approval_requests'), limit(300)),
      (snap) => {
        callbacks.onApprovalRequests(
          snap.docs
            .map((d) => d.data() as ApprovalRequestRecord)
            .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
        );
      },
      handleErr('approval_requests'),
    ),
  );

  unsubs.push(
    onSnapshot(
      query(collection(db, 'approval_policies'), where('workspaceId', '==', 'kna-main'), limit(100)),
      (snap) => {
        const items = snap.docs.map((d) => d.data() as ApprovalPolicyRecord);
        callbacks.onApprovalPolicies(
          items.length > 0 ? items : buildDefaultKnaApprovalPolicies(),
        );
      },
      handleErr('approval_policies'),
    ),
  );

  // Thông báo luôn lọc theo recipientUid == params.uid để bảo đảm cô lập giữa người dùng
  unsubs.push(
    onSnapshot(
      query(
        collection(db, 'notifications'),
        where('recipientUid', '==', params.uid),
        limit(100),
      ),
      (snap) => {
        callbacks.onNotifications(
          snap.docs
            .map((d) => d.data() as IamNotificationRecord)
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
        );
      },
      handleErr('notifications'),
    ),
  );

  return () => {
    for (const u of unsubs) u();
  };
}

export async function fetchSelfAccessRequests(uid: string): Promise<AccessRequestRecord[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'access_requests'), where('requesterUid', '==', uid), limit(20)),
    );
    return snap.docs
      .map((d) => d.data() as AccessRequestRecord)
      .sort((a, b) => b.submittedAt.localeCompare(a.submittedAt));
  } catch {
    return [];
  }
}

export async function saveLiveWorkspaceMember(member: WorkspaceMemberRecord): Promise<void> {
  try {
    await setDoc(doc(db, 'workspace_members', member.uid), stripUndefined(member));
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `workspace_members/${member.uid}`);
  }
}

export async function clearSelfMemberMustChangePassword(uid: string): Promise<void> {
  try {
    const now = new Date().toISOString();
    await updateDoc(doc(db, 'workspace_members', uid), {
      mustChangePassword: false,
      lastLoginAt: now,
      updatedAt: now,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `workspace_members/${uid}`);
  }
}

export async function saveLiveInvitation(inv: MemberInvitationRecord): Promise<void> {
  try {
    await setDoc(doc(db, 'invitations', inv.id), stripUndefined(inv));
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `invitations/${inv.id}`);
  }
}

export async function fetchLiveInvitationById(inviteId: string): Promise<MemberInvitationRecord | null> {
  try {
    const snap = await getDoc(doc(db, 'invitations', inviteId));
    return snap.exists() ? (snap.data() as MemberInvitationRecord) : null;
  } catch {
    return null;
  }
}

export async function saveLiveAccessRequest(reqRecord: AccessRequestRecord): Promise<void> {
  try {
    await setDoc(doc(db, 'access_requests', reqRecord.id), stripUndefined(reqRecord));
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `access_requests/${reqRecord.id}`);
  }
}

export async function saveLiveApprovalRequest(reqRecord: ApprovalRequestRecord): Promise<void> {
  try {
    await setDoc(doc(db, 'approval_requests', reqRecord.id), stripUndefined(reqRecord));
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `approval_requests/${reqRecord.id}`);
  }
}

export async function saveLiveApprovalPolicy(policy: ApprovalPolicyRecord): Promise<void> {
  try {
    await setDoc(doc(db, 'approval_policies', policy.id), stripUndefined(policy));
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `approval_policies/${policy.id}`);
  }
}

export async function saveLiveNotification(item: IamNotificationRecord): Promise<void> {
  try {
    await setDoc(doc(db, 'notifications', item.id), stripUndefined(item));
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `notifications/${item.id}`);
  }
}

export async function markLiveNotificationRead(notificationId: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'notifications', notificationId), {
      read: true,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `notifications/${notificationId}`);
  }
}

export async function appendLiveIamAuditLog(entry: IamAuditLogRecord): Promise<void> {
  try {
    const cleanEntry: IamAuditLogRecord = {
      ...entry,
      beforeSanitized: entry.beforeSanitized ? sanitizeAuditPayload(entry.beforeSanitized) : null,
      afterSanitized: entry.afterSanitized ? sanitizeAuditPayload(entry.afterSanitized) : null,
    };
    await setDoc(doc(db, 'iam_audit_logs', cleanEntry.eventId), stripUndefined(cleanEntry));
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `iam_audit_logs/${entry.eventId}`);
  }
}

// ============================================================================
// PROJECT MANAGEMENT, CONTRACT CLASSIFICATION & COLLECTION SCHEDULE STREAMS
// ============================================================================

export interface LiveProjectStreamsCallbacks {
  onProjects: (items: ProjectRecord[]) => void;
  onMemberships: (items: ProjectMembership[]) => void;
  onMilestones: (items: ProjectMilestone[]) => void;
  onTasks: (items: ProjectTask[]) => void;
  onDeadlineRequests: (items: DeadlineChangeRequest[]) => void;
  onCollectionSchedules: (items: ContractCollectionSchedule[]) => void;
  onForecastChanges: (items: CollectionForecastChange[]) => void;
  onProgressHistory: (items: ProjectProgressHistory[]) => void;
  onTypeOverrides: (items: ContractTypeOverrideRecord[]) => void;
  onRetainerExceptions: (items: RetainerPeriodException[]) => void;
  onRetainerRenewals: (items: RetainerRenewalRecord[]) => void;
  onMemberInviteRequests: (items: MemberInviteRequestByLead[]) => void;
}

export function subscribeLiveProjectStreams(
  params: {
    uid: string;
    isAdmin: boolean;
    includeFinancialCollections?: boolean;
    includeCollectionSchedules?: boolean;
  },
  callbacks: LiveProjectStreamsCallbacks,
): () => void {
  const unsubs: Unsubscribe[] = [];
  const warnErr = (col: string) => (err: Error) => {
    console.warn(`Firestore project stream warning on ${col}:`, err.message);
  };
  const allowFinancialCollections = params.includeFinancialCollections ?? params.isAdmin;
  const allowCollectionSchedules = params.includeCollectionSchedules ?? true;

  unsubs.push(
    onSnapshot(
      query(collection(db, 'projects'), limit(500)),
      (snap) => callbacks.onProjects(snap.docs.map((d) => d.data() as ProjectRecord)),
      warnErr('projects'),
    ),
  );

  const memQuery = params.isAdmin
    ? query(collection(db, 'project_memberships'), limit(1000))
    : query(collection(db, 'project_memberships'), where('uid', '==', params.uid), limit(200));

  unsubs.push(
    onSnapshot(
      memQuery,
      (snap) => callbacks.onMemberships(snap.docs.map((d) => d.data() as ProjectMembership)),
      warnErr('project_memberships'),
    ),
  );

  unsubs.push(
    onSnapshot(
      query(collection(db, 'project_milestones'), limit(1000)),
      (snap) => callbacks.onMilestones(snap.docs.map((d) => d.data() as ProjectMilestone)),
      warnErr('project_milestones'),
    ),
  );

  unsubs.push(
    onSnapshot(
      query(collection(db, 'project_tasks'), limit(2000)),
      (snap) => callbacks.onTasks(snap.docs.map((d) => d.data() as ProjectTask)),
      warnErr('project_tasks'),
    ),
  );

  unsubs.push(
    onSnapshot(
      query(collection(db, 'deadline_change_requests'), limit(500)),
      (snap) =>
        callbacks.onDeadlineRequests(
          snap.docs
            .map((d) => d.data() as DeadlineChangeRequest)
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
        ),
      warnErr('deadline_change_requests'),
    ),
  );

  if (allowCollectionSchedules) {
    unsubs.push(
      onSnapshot(
        query(collection(db, 'contract_collection_schedules'), limit(1000)),
        (snap) =>
          callbacks.onCollectionSchedules(snap.docs.map((d) => d.data() as ContractCollectionSchedule)),
        warnErr('contract_collection_schedules'),
      ),
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'collection_forecast_changes'), limit(500)),
        (snap) =>
          callbacks.onForecastChanges(
            snap.docs
              .map((d) => d.data() as CollectionForecastChange)
              .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
          ),
        warnErr('collection_forecast_changes'),
      ),
    );
  } else {
    callbacks.onCollectionSchedules([]);
    callbacks.onForecastChanges([]);
  }

  unsubs.push(
    onSnapshot(
      query(collection(db, 'project_progress_history'), limit(500)),
      (snap) =>
        callbacks.onProgressHistory(
          snap.docs
            .map((d) => d.data() as ProjectProgressHistory)
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
        ),
      warnErr('project_progress_history'),
    ),
  );

  if (allowFinancialCollections) {
    unsubs.push(
      onSnapshot(
        query(collection(db, 'contract_type_overrides'), limit(500)),
        (snap) =>
          callbacks.onTypeOverrides(snap.docs.map((d) => d.data() as ContractTypeOverrideRecord)),
        warnErr('contract_type_overrides'),
      ),
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'retainer_period_exceptions'), limit(500)),
        (snap) =>
          callbacks.onRetainerExceptions(snap.docs.map((d) => d.data() as RetainerPeriodException)),
        warnErr('retainer_period_exceptions'),
      ),
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'retainer_renewals'), limit(500)),
        (snap) => callbacks.onRetainerRenewals(snap.docs.map((d) => d.data() as RetainerRenewalRecord)),
        warnErr('retainer_renewals'),
      ),
    );
  } else {
    callbacks.onTypeOverrides([]);
    callbacks.onRetainerExceptions([]);
    callbacks.onRetainerRenewals([]);
  }

  unsubs.push(
    onSnapshot(
      query(collection(db, 'member_invite_requests'), limit(200)),
      (snap) =>
        callbacks.onMemberInviteRequests(
          snap.docs
            .map((d) => d.data() as MemberInviteRequestByLead)
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
        ),
      warnErr('member_invite_requests'),
    ),
  );

  return () => {
    for (const u of unsubs) u();
  };
}

export async function saveLiveProject(record: ProjectRecord): Promise<void> {
  try {
    await setDoc(doc(db, 'projects', record.id), stripUndefined(record));
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `projects/${record.id}`);
  }
}

export async function saveLiveProjectMembership(record: ProjectMembership): Promise<void> {
  try {
    await setDoc(doc(db, 'project_memberships', record.id), stripUndefined(record));
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `project_memberships/${record.id}`);
  }
}

export async function saveLiveProjectMilestone(record: ProjectMilestone): Promise<void> {
  try {
    await setDoc(doc(db, 'project_milestones', record.id), stripUndefined(record));
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `project_milestones/${record.id}`);
  }
}

export async function saveLiveProjectTask(record: ProjectTask): Promise<void> {
  try {
    await setDoc(doc(db, 'project_tasks', record.id), stripUndefined(record));
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `project_tasks/${record.id}`);
  }
}

export async function saveLiveDeadlineChangeRequest(record: DeadlineChangeRequest): Promise<void> {
  try {
    await setDoc(doc(db, 'deadline_change_requests', record.id), stripUndefined(record));
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `deadline_change_requests/${record.id}`);
  }
}

export async function saveLiveCollectionSchedule(record: ContractCollectionSchedule): Promise<void> {
  try {
    await setDoc(doc(db, 'contract_collection_schedules', record.id), stripUndefined(record));
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `contract_collection_schedules/${record.id}`);
  }
}

export async function saveLiveCollectionForecastChange(
  record: CollectionForecastChange,
): Promise<void> {
  try {
    await setDoc(doc(db, 'collection_forecast_changes', record.id), stripUndefined(record));
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `collection_forecast_changes/${record.id}`);
  }
}

export async function appendLiveProjectProgressHistory(
  record: ProjectProgressHistory,
): Promise<void> {
  try {
    await setDoc(doc(db, 'project_progress_history', record.id), stripUndefined(record));
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `project_progress_history/${record.id}`);
  }
}

export async function saveLiveContractTypeOverride(
  record: ContractTypeOverrideRecord,
): Promise<void> {
  try {
    await setDoc(doc(db, 'contract_type_overrides', record.contractId), stripUndefined(record));
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `contract_type_overrides/${record.contractId}`);
  }
}

export async function saveLiveRetainerPeriodException(
  record: RetainerPeriodException,
): Promise<void> {
  try {
    await setDoc(doc(db, 'retainer_period_exceptions', record.id), stripUndefined(record));
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `retainer_period_exceptions/${record.id}`);
  }
}

export async function saveLiveRetainerRenewal(record: RetainerRenewalRecord): Promise<void> {
  try {
    await setDoc(doc(db, 'retainer_renewals', record.contractId), stripUndefined(record));
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `retainer_renewals/${record.contractId}`);
  }
}

export async function saveLiveMemberInviteRequest(
  record: MemberInviteRequestByLead,
): Promise<void> {
  try {
    await setDoc(doc(db, 'member_invite_requests', record.id), stripUndefined(record));
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `member_invite_requests/${record.id}`);
  }
}

export async function saveLiveReconciliationOverride(
  record: ReconciliationAllocationOverride,
): Promise<void> {
  try {
    await setDoc(doc(db, 'reconciliation_overrides', record.id), stripUndefined(record));
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `reconciliation_overrides/${record.id}`);
  }
}

export function subscribeLiveStockPortfolio(callbacks: {
  onStockTransactions: (items: StockTransactionRecord[]) => void;
  onStockClosingPrices: (items: StockClosingPriceRecord[]) => void;
  onInvestmentAccounts: (items: InvestmentAccountRecord[]) => void;
}): () => void {
  const unsubs: Unsubscribe[] = [];

  unsubs.push(
    onSnapshot(
      query(collection(db, 'stock_transactions'), limit(2000)),
      (snap) => {
        const items = snap.docs
          .map((d) => d.data() as StockTransactionRecord)
          .sort((a, b) => (b.date || '').localeCompare(a.date || ''));
        callbacks.onStockTransactions(items);
      },
      (err) => {
        console.warn('Firestore stream warning on stock_transactions:', err);
      },
    ),
  );

  unsubs.push(
    onSnapshot(
      query(collection(db, 'stock_closing_prices'), limit(500)),
      (snap) => {
        callbacks.onStockClosingPrices(
          snap.docs.map((d) => d.data() as StockClosingPriceRecord),
        );
      },
      (err) => {
        console.warn('Firestore stream warning on stock_closing_prices:', err);
      },
    ),
  );

  unsubs.push(
    onSnapshot(
      query(collection(db, 'investment_accounts'), limit(200)),
      (snap) => {
        callbacks.onInvestmentAccounts(
          snap.docs.map((d) => d.data() as InvestmentAccountRecord),
        );
      },
      (err) => {
        console.warn('Firestore stream warning on investment_accounts:', err);
      },
    ),
  );

  return () => {
    for (const u of unsubs) u();
  };
}

export async function saveLiveStockTransaction(record: StockTransactionRecord): Promise<void> {
  try {
    await setDoc(doc(db, 'stock_transactions', record.id), stripUndefined(record));
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `stock_transactions/${record.id}`);
  }
}

export async function saveLiveStockClosingPrice(record: StockClosingPriceRecord): Promise<void> {
  const docId = record.ticker.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '_');
  try {
    await setDoc(doc(db, 'stock_closing_prices', docId), stripUndefined(record));
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `stock_closing_prices/${docId}`);
  }
}

export async function saveLiveInvestmentAccount(record: InvestmentAccountRecord): Promise<void> {
  try {
    await setDoc(doc(db, 'investment_accounts', record.id), stripUndefined(record));
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `investment_accounts/${record.id}`);
  }
}

export interface LiveSheetSyncLedgerDoc {
  idempotencyKey: string;
  businessId: string;
  targetFile: 'KNA_Quy_chi_chung' | 'KNA_Dau_tu';
  targetTab: string;
  actorUid?: string;
  actorEmail: string;
  status: string;
  sheetFixedRowId?: string;
  reservedRowNumber?: number;
  updatedRange?: string;
  readbackVerified: boolean;
  retryLocked: boolean;
  checkStatus?: string;
  controlStatus?: string;
  attempts: number;
  message?: string;
  lastError?: string;
  updatedAt?: string;
  syncedAt?: string;
}

/**
 * Lưu thông tin kỹ thuật đồng bộ (email người nhập, thời gian, idempotencyKey, businessId)
 * liên kết với ID cố định Google Sheets (Q-000001..Q-000750) trên Firestore — KHÔNG ghi vào cột K/L/M của Sheet.
 */
export async function upsertLiveSheetSyncLedgerRecord(
  record: LiveSheetSyncLedgerDoc,
): Promise<void> {
  const safeKey = record.idempotencyKey.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 180);
  try {
    await setDoc(
      doc(db, 'sheet_sync_ledger', safeKey),
      stripUndefined({
        ...record,
        idempotencyKey: safeKey,
        message: record.message ?? record.lastError ?? '',
        updatedAt: record.updatedAt ?? new Date().toISOString(),
      }),
      { merge: true },
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `sheet_sync_ledger/${safeKey}`);
  }
}

/**
 * Giữ chỗ dòng trống trên Google Sheets bằng Firestore Transaction nguyên tử
 * để tránh 2 người dùng ghi đè lên cùng 1 dòng khi gửi đồng thời.
 */
export async function reserveLiveSheetRowWithTransaction(params: {
  spreadsheetId: string;
  targetTab: string;
  rowNumber: number;
  fixedId: string;
  idempotencyKey: string;
  businessId: string;
  actorEmail: string;
}): Promise<{ ok: boolean; alreadyOwned?: boolean; reason?: string }> {
  const safeTab = params.targetTab.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 40);
  const slotKey = `${params.spreadsheetId.slice(0, 60)}__${safeTab}__R${params.rowNumber}`;
  const ref = doc(db, 'sheet_row_reservations', slotKey);
  try {
    return await runTransaction(db, async (tx) => {
      const snap = await tx.get(ref);
      if (snap.exists()) {
        const data = snap.data() as { idempotencyKey?: string; status?: string };
        if (data.idempotencyKey === params.idempotencyKey) {
          return { ok: true, alreadyOwned: true };
        }
        return {
          ok: false,
          reason: `Dòng ${params.rowNumber} (${params.fixedId}) đã được giữ chỗ bởi giao dịch khác.`,
        };
      }
      const nowISO = new Date().toISOString();
      tx.set(ref, {
        slotKey,
        spreadsheetId: params.spreadsheetId,
        targetTab: params.targetTab,
        rowNumber: params.rowNumber,
        fixedId: params.fixedId,
        idempotencyKey: params.idempotencyKey,
        businessId: params.businessId,
        actorEmail: params.actorEmail,
        status: 'reserved',
        reservedAt: nowISO,
        updatedAt: nowISO,
      });
      return { ok: true };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `sheet_row_reservations/${slotKey}`);
    return { ok: false, reason: 'Không thể tạo giao dịch giữ chỗ trên Firestore.' };
  }
}

export function subscribeLiveCommonFundProposals(params: {
  canReadAll: boolean;
  requesterUid: string;
  onProposals: (items: import('../domain/commonFundChat.ts').CommonFundProposalRecord[]) => void;
}): () => void {
  const { canReadAll, requesterUid, onProposals } = params;
  const colRef = collection(db, 'common_fund_proposals');
  const q = canReadAll
    ? query(colRef, orderBy('updatedAt', 'desc'), limit(200))
    : query(colRef, where('requesterUid', '==', requesterUid), limit(100));

  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs
        .map((d) => d.data() as import('../domain/commonFundChat.ts').CommonFundProposalRecord)
        .sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
      onProposals(items);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, 'common_fund_proposals');
    },
  );
}

export async function saveLiveCommonFundProposal(
  record: import('../domain/commonFundChat.ts').CommonFundProposalRecord,
): Promise<void> {
  try {
    await setDoc(doc(db, 'common_fund_proposals', record.id), stripUndefined(record), {
      merge: true,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `common_fund_proposals/${record.id}`);
  }
}






