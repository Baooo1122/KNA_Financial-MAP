import React, { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BookOpen,
  Briefcase,
  Calendar,
  CheckSquare,
  ChevronDown,
  ClipboardCheck,
  FileBarChart2,
  FlaskConical,
  FolderKanban,
  LayoutDashboard,
  Lock,
  LogOut,
  Menu,
  MessageSquareText,
  RefreshCw,
  RotateCcw,
  Settings,
  ShieldAlert,
  TrendingUp,
  UserCircle2,
  Wallet,
  X,
} from 'lucide-react';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { ProjectWorkspaceDrawer } from './components/ProjectWorkspaceDrawer.tsx';
import { ReceiptReconciliationModal } from './components/ReceiptReconciliationModal.tsx';
import { QuickEntryChatDrawer } from './components/QuickEntryChatDrawer.tsx';
import { NotificationBell } from './components/NotificationBell.tsx';
import { AccessRequestGate } from './components/AccessRequestGate.tsx';
import { LockedTabAccessCard } from './components/LockedTabAccessCard.tsx';
import {
  BRAND_LOGO_PATHS,
  KCapitalSignature,
  KnaEcosystemStrip,
  KnaHorizontalLockup,
} from './components/KnaBrandAssets.tsx';
import {
  DashboardSkeleton,
  LiveUnconfiguredGuide,
} from './components/SystemStateBlocks.tsx';
import { FinanceProvider, useFinance, type MainTabId } from './context/FinanceContext.tsx';
import { formatDateVN } from './domain/engine.ts';
import { filterEntitiesForMember } from './domain/iamV22.ts';
import {
  getSidebarTabsByGroup,
  SIDEBAR_GROUP_DEFINITIONS,
  type SidebarTabId,
} from './domain/tabAccessControl.ts';
import { useAccessibleDialog } from './hooks/useAccessibleDialog.ts';
import { Button, Card, ModalDialog } from './design-system/index.ts';

const DashboardView = lazy(() => import('./views/DashboardView.tsx'));
const ArchiveView = lazy(() => import('./views/ArchiveView.tsx'));
const CommonFundView = lazy(() =>
  import('./views/CommonFundView.tsx').then((m) => ({ default: m.CommonFundView })),
);
const InvestmentsView = lazy(() => import('./views/InvestmentsView.tsx'));
const ForecastView = lazy(() => import('./views/ForecastView.tsx'));
const ManagementReportView = lazy(() => import('./views/ManagementReportView.tsx'));
const ApprovalCenterView = lazy(() => import('./views/ApprovalCenterView.tsx'));
const PersonalWorkspaceView = lazy(() => import('./views/PersonalWorkspaceView.tsx'));
const AdminView = lazy(() => import('./views/AdminView.tsx'));
const MyTasksView = lazy(() => import('./views/MyTasksView.tsx'));
const MyProjectsView = lazy(() => import('./views/MyProjectsView.tsx'));
const ProjectControlCenterView = lazy(() => import('./views/ProjectControlCenterView.tsx'));

const SIDEBAR_TAB_ICONS: Record<SidebarTabId, React.ComponentType<{ className?: string }>> = {
  dashboard: LayoutDashboard,
  reports: FileBarChart2,
  forecast: Activity,
  investments: TrendingUp,
  archive: BookOpen,
  common_fund: Wallet,
  project_control: FolderKanban,
  my_projects: Briefcase,
  my_tasks: CheckSquare,
  approvals: ClipboardCheck,
  workspace: UserCircle2,
  admin: Settings,
};

const TAB_TITLES: Record<MainTabId, string> = {
  dashboard: 'Tổng quan tài chính',
  reports: 'Báo cáo quản trị',
  forecast: 'Dự báo dòng tiền',
  investments: 'Đầu tư tài chính',
  archive: 'Sổ sách & Đối chiếu',
  common_fund: 'Quỹ chung',
  project_control: 'Tiến độ & Dòng tiền',
  my_projects: 'Hợp đồng tôi phụ trách',
  my_tasks: 'Công việc của tôi',
  approvals: 'Phê duyệt',
  workspace: 'Cá nhân',
  feedback: 'Cá nhân · Phản hồi',
  admin: 'Quản trị hệ thống',
};

function formatCompactSyncTime(iso: string | null | undefined): string {
  if (!iso) return 'Chưa cập nhật';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Chưa cập nhật';
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const mo = String(d.getMonth() + 1).padStart(2, '0');
  return `${hh}:${mm}, ${dd}/${mo}`;
}

function GoogleIcon() {
  return (
    <svg className="w-4 h-4 shrink-0" viewBox="0 0 48 48" aria-hidden="true">
      <path
        fill="#EA4335"
        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
      />
      <path
        fill="#4285F4"
        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
      />
      <path
        fill="#FBBC05"
        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
      />
      <path
        fill="#34A853"
        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
      />
    </svg>
  );
}

function AppShell() {
  const {
    mode,
    setMode,
    pendingDemoSwitchConfirm,
    confirmSwitchToDemo,
    cancelSwitchToDemo,
    activeTab,
    setActiveTab,
    isLiveSignedIn,
    isLiveAuthorized,
    isLiveUnconfigured,
    liveAuthEmail,
    accessDeniedReason,
    isSyncingSheet,
    entityFilter,
    setEntityFilter,
    cutoffDateISO,
    isCustomCutoff,
    setCutoffDateISO,
    resetCutoffDate,
    referenceDateISO,
    dataFreshness,
    workspace,
    currentUser,
    users,
    feedbackItems,
    syncIndicators,
    toasts,
    dismissToast,
    switchDemoUser,
    resetDemoData,
    signInGoogle,
    signOutGoogle,
    syncLiveGoogleSheetNow,
    openQuickEntry,
    activeV22Member,
    effectivePermissions,
    v22ApprovalRequests,
    canPerformModuleAction,
    projectTasks,
    isActiveMemberP04Only,
    evaluateTabAccess,
    openPersonalFeedbackTab,
    dataIsolation,
    commonFundProposals,
  } = useFinance();

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [sourceMenuOpen, setSourceMenuOpen] = useState(false);
  const sourceMenuRef = useRef<HTMLDivElement | null>(null);
  const mobileSourceMenuRef = useRef<HTMLDivElement | null>(null);

  const [pendingInvite, setPendingInvite] = useState<{
    invitationId: string;
    rawToken: string;
  } | null>(() => {
    if (typeof window === 'undefined') return null;
    const sp = new URLSearchParams(window.location.search);
    const inviteToken = sp.get('invite');
    const inviteId = sp.get('inviteId');
    if (inviteToken && inviteId) {
      return { invitationId: inviteId, rawToken: inviteToken };
    }
    return null;
  });

  useEffect(() => {
    if (!sourceMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      const inDesktop = sourceMenuRef.current?.contains(target) ?? false;
      const inMobile = mobileSourceMenuRef.current?.contains(target) ?? false;
      if (!inDesktop && !inMobile) {
        setSourceMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSourceMenuOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [sourceMenuOpen]);

  // Hỗ trợ mở trực tiếp qua query ?tab=... (luôn đi qua chốt evaluateTabAccess nên không bao giờ vượt quyền)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const sp = new URLSearchParams(window.location.search);
    const rawTab = sp.get('tab') || window.location.hash.replace(/^#/, '');
    if (rawTab && rawTab in TAB_TITLES) {
      setActiveTab(rawTab as MainTabId);
    }
  }, [setActiveTab]);

  const clearPendingInvite = () => {
    setPendingInvite(null);
    if (typeof window !== 'undefined' && window.history?.replaceState) {
      const url = new URL(window.location.href);
      url.searchParams.delete('invite');
      url.searchParams.delete('inviteId');
      window.history.replaceState({}, '', url.pathname + url.search);
    }
  };

  const mobileDrawerRef = useAccessibleDialog<HTMLDivElement>(mobileMenuOpen, () =>
    setMobileMenuOpen(false),
  );
  const demoConfirmRef = useAccessibleDialog<HTMLDivElement>(
    pendingDemoSwitchConfirm,
    cancelSwitchToDemo,
  );
  const openFeedbackCount = feedbackItems.filter((f) => f.status === 'open').length;
  const pendingApprovalForMeCount = useMemo(() => {
    if (!activeV22Member) return 0;
    return v22ApprovalRequests.filter((r) => {
      if (r.requesterUid === activeV22Member.uid) return false;
      if (r.status !== 'PENDING_APPROVAL' && r.status !== 'SUBMITTED') return false;
      if (r.routingStatus === 'awaiting_policy_config') return false;
      return activeV22Member.roles.some((role) => r.assignedApproverRoles.includes(role));
    }).length;
  }, [activeV22Member, v22ApprovalRequests]);

  const myPendingTaskCount = useMemo(() => {
    if (!activeV22Member) return 0;
    return projectTasks.filter(
      (t) =>
        t.assigneeUid === activeV22Member.uid &&
        !t.archived &&
        t.status !== 'COMPLETED' &&
        t.status !== 'CANCELLED',
    ).length;
  }, [activeV22Member, projectTasks]);

  const pendingCommonFundProposalCount = useMemo(() => {
    if (!dataIsolation.canApproveCommonFund) return 0;
    return commonFundProposals.filter((p) => p.status === 'pending_review').length;
  }, [dataIsolation.canApproveCommonFund, commonFundProposals]);

  const canAccessAdminArea = evaluateTabAccess('admin').allowed;

  const canRefreshSync = Boolean(
    mode === 'demo' ||
      (isLiveAuthorized &&
        (canPerformModuleAction('system_settings', 'sync') ||
          canPerformModuleAction('bank_transactions', 'view') ||
          currentUser.role === 'admin')),
  );

  const allowedEntitiesForHeader = useMemo(
    () => filterEntitiesForMember(effectivePermissions, workspace.entities),
    [effectivePermissions, workspace.entities],
  );

  // Chuyển hướng tab cũ 'feedback' vào sub-tab Phản hồi trong Cá nhân
  useEffect(() => {
    if (activeTab === 'feedback') {
      openPersonalFeedbackTab();
    }
  }, [activeTab, openPersonalFeedbackTab]);

  // Khi chuyển tài khoản (Demo hoặc đăng nhập mới), tự động chọn tab mở đầu tiên phù hợp với vai trò
  const prevMemberUidRef = useRef<string | null>(null);
  useEffect(() => {
    const uid = activeV22Member?.uid ?? null;
    if (!uid || prevMemberUidRef.current === uid) return;
    prevMemberUidRef.current = uid;
    const preferredOrder: SidebarTabId[] = [
      'dashboard',
      'common_fund',
      'archive',
      'investments',
      'my_projects',
      'my_tasks',
      'approvals',
      'workspace',
    ];
    const currentId: SidebarTabId = activeTab === 'feedback' ? 'workspace' : (activeTab as SidebarTabId);
    if (evaluateTabAccess(currentId).allowed) return;
    const firstAllowed = preferredOrder.find((id) => evaluateTabAccess(id).allowed) ?? 'workspace';
    setActiveTab(firstAllowed);
  }, [activeV22Member?.uid, activeTab, evaluateTabAccess, setActiveTab]);

  const handleSelectTab = (tab: MainTabId) => {
    if (tab === 'feedback') {
      openPersonalFeedbackTab();
    } else {
      setActiveTab(tab);
    }
    setMobileMenuOpen(false);
  };

  // Cảnh báo đồng bộ thực tế (chỉ hiện khi dữ liệu thật gặp lỗi, thiếu hoặc đã cũ)
  const liveOperationalAlert = useMemo<{
    tone: 'danger' | 'warning';
    message: string;
    actionLabel?: string;
    onAction?: () => void;
  } | null>(() => {
    if (mode !== 'live' || !isLiveAuthorized) return null;
    if (syncIndicators.pausedDueToAuthError) {
      return {
        tone: 'danger',
        message: 'Tạm dừng đồng bộ do hết quyền đọc Google Sheets. Dữ liệu đang hiển thị có thể chưa cập nhật.',
        actionLabel: 'Kết nối lại',
        onAction: signInGoogle,
      };
    }
    if (syncIndicators.completenessStatus === 'error') {
      return {
        tone: 'danger',
        message: 'Đồng bộ gần nhất thất bại. Số liệu đang hiển thị được giữ theo bản hợp lệ trước đó.',
        actionLabel: canAccessAdminArea ? 'Xem nhật ký' : 'Thử lại',
        onAction: canAccessAdminArea
          ? () => handleSelectTab('admin')
          : () => syncLiveGoogleSheetNow(false, 'manual'),
      };
    }
    if (syncIndicators.completenessStatus === 'incomplete') {
      return {
        tone: 'warning',
        message: 'Dữ liệu nguồn chưa đầy đủ. Một số chỉ số tổng hợp có thể chưa phản ánh toàn bộ phát sinh.',
        actionLabel: canAccessAdminArea ? 'Kiểm tra nguồn' : 'Làm mới',
        onAction: canAccessAdminArea
          ? () => handleSelectTab('admin')
          : () => syncLiveGoogleSheetNow(false, 'manual'),
      };
    }
    if (dataFreshness.status === 'stale') {
      return {
        tone: 'warning',
        message: `${dataFreshness.label}. Nên cập nhật trước khi ra quyết định tài chính.`,
        actionLabel: 'Làm mới',
        onAction: () => syncLiveGoogleSheetNow(false, 'manual'),
      };
    }
    return null;
  }, [
    mode,
    isLiveAuthorized,
    syncIndicators.pausedDueToAuthError,
    syncIndicators.completenessStatus,
    dataFreshness.status,
    dataFreshness.label,
    canAccessAdminArea,
    signInGoogle,
    syncLiveGoogleSheetNow,
  ]);

  const lastUpdatedText = useMemo(
    () => formatCompactSyncTime(syncIndicators.lastSuccessAt || workspace.lastSheetsSyncAt),
    [syncIndicators.lastSuccessAt, workspace.lastSheetsSyncAt],
  );

  const renderSidebarContent = (isMobile = false) => (
    <div className="flex flex-col h-full bg-[#232B78] text-white">
      <div className="px-4 py-4 border-b border-white/12 flex items-start justify-between gap-2">
        <KnaHorizontalLockup inverted className="flex-1 min-w-0" />
        {isMobile && (
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            aria-label="Đóng thanh điều hướng"
            className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg text-[#C8D3F5] hover:bg-white/10 hover:text-white shrink-0 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        )}
      </div>

      {/* Bộ lọc ngày chốt trên menu mobile */}
      {isMobile && (mode === 'demo' || isLiveAuthorized) && (
        <div className="px-4 py-3 border-b border-white/12 bg-[#1A2060]/70 space-y-2 text-xs">
          <div className="flex items-center justify-between">
            <label htmlFor="mobile-cutoff-date" className="text-[#C8D3F5] inline-flex items-center gap-1.5">
              <Calendar className="w-3.5 h-3.5 text-[#DF8B42]" />
              Ngày chốt dữ liệu
            </label>
            {isCustomCutoff && (
              <button
                type="button"
                onClick={resetCutoffDate}
                className="text-[#7DD3FC] hover:underline font-medium cursor-pointer"
              >
                Hiện tại
              </button>
            )}
          </div>
          <input
            id="mobile-cutoff-date"
            type="date"
            value={cutoffDateISO}
            onChange={(e) => {
              if (e.target.value) setCutoffDateISO(e.target.value);
            }}
            className="w-full px-3 py-2 text-xs font-mono bg-[#1A2060] border border-white/15 rounded-[7px] text-white focus:outline-none focus:border-[#1D95D1]"
          />
        </div>
      )}

      {/* Điều hướng 3 nhóm rõ ràng (ĐIỀU HÀNH · VẬN HÀNH · CÁ NHÂN & HỆ THỐNG), không cắt chữ, hiển thị ổ khóa cho tab chưa cấp quyền */}
      <nav aria-label="Điều hướng chính" className="flex-1 px-3 py-3.5 space-y-4 overflow-y-auto">
        {SIDEBAR_GROUP_DEFINITIONS.map((group) => {
          const items = getSidebarTabsByGroup(group.id);
          return (
            <div key={group.id} className="space-y-0.5">
              <div className="px-3 pb-1 text-[10px] font-bold tracking-[0.09em] uppercase text-[#93A5DF]">
                {group.labelVi}
              </div>
              {items.map((tab) => {
                const Icon = SIDEBAR_TAB_ICONS[tab.id];
                const active =
                  activeTab === tab.id || (tab.id === 'workspace' && activeTab === 'feedback');
                const access = evaluateTabAccess(tab.id);
                const locked =
                  tab.id === 'common_fund'
                    ? !dataIsolation.canProposeCommonFund && access.locked
                    : access.locked;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    aria-current={active ? 'page' : undefined}
                    title={locked ? `${tab.labelVi} (Chưa cấp quyền — nhấn để gửi yêu cầu)` : tab.labelVi}
                    onClick={() => handleSelectTab(tab.id)}
                    className={`w-full min-h-[40px] flex items-center justify-between gap-2 px-3 py-2 rounded-[7px] text-[14px] font-medium transition-colors text-left cursor-pointer ${
                      active
                        ? locked
                          ? 'bg-white/15 text-white ring-1 ring-amber-300/60'
                          : 'bg-[#1577AA] text-white'
                        : locked
                          ? 'text-[#9BAAD9] hover:bg-white/8 hover:text-[#E2E8FA]'
                          : 'text-[#DCE3F9] hover:bg-white/10 hover:text-white'
                    }`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <Icon className={`w-4 h-4 shrink-0 ${locked ? 'opacity-70' : ''}`} />
                      <span className="leading-snug whitespace-nowrap">{tab.labelVi}</span>
                    </span>

                    <span className="flex items-center gap-1.5 shrink-0">
                      {!locked && tab.id === 'common_fund' && pendingCommonFundProposalCount > 0 && (
                        <span
                          className={`px-1.5 py-0.5 rounded-md text-[11px] font-semibold font-mono tabular-nums ${
                            active ? 'bg-white/20 text-white' : 'bg-[#DF8B42] text-white'
                          }`}
                          title={`${pendingCommonFundProposalCount} đề xuất Quỹ chung chờ duyệt`}
                        >
                          {pendingCommonFundProposalCount}
                        </span>
                      )}
                      {!locked && tab.id === 'my_tasks' && myPendingTaskCount > 0 && (
                        <span
                          className={`px-1.5 py-0.5 rounded-md text-[11px] font-semibold font-mono tabular-nums ${
                            active ? 'bg-white/20 text-white' : 'bg-[#1D95D1] text-white'
                          }`}
                        >
                          {myPendingTaskCount}
                        </span>
                      )}
                      {!locked && tab.id === 'approvals' && pendingApprovalForMeCount > 0 && (
                        <span
                          className={`px-1.5 py-0.5 rounded-md text-[11px] font-semibold font-mono tabular-nums ${
                            active ? 'bg-white/20 text-white' : 'bg-[#DF8B42] text-white'
                          }`}
                        >
                          {pendingApprovalForMeCount}
                        </span>
                      )}
                      {!locked && tab.id === 'workspace' && openFeedbackCount > 0 && (
                        <span
                          className={`text-[11px] font-mono tabular-nums ${
                            active ? 'text-white' : 'text-[#F5B97F]'
                          }`}
                          title={`${openFeedbackCount} phản hồi đang mở`}
                        >
                          {openFeedbackCount}
                        </span>
                      )}
                      {locked && (
                        <Lock
                          className="w-3.5 h-3.5 text-amber-300/90 shrink-0"
                          aria-label="Chưa được cấp quyền"
                        />
                      )}
                    </span>
                  </button>
                );
              })}
            </div>
          );
        })}
      </nav>

      {/* Chân thanh điều hướng: Nguồn dữ liệu & K Capital */}
      <div className="p-3.5 border-t border-white/12 bg-[#1A2060]/90 space-y-2.5">

        <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-[#14194E]" role="group" aria-label="Nguồn dữ liệu">
          <button
            type="button"
            aria-pressed={mode === 'demo'}
            onClick={() => setMode('demo')}
            className={`px-2 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
              mode === 'demo' ? 'bg-[#9A4A10] text-white' : 'text-[#C8D3F5] hover:text-white'
            }`}
          >
            Dữ liệu mẫu
          </button>
          <button
            type="button"
            aria-pressed={mode === 'live'}
            onClick={() => setMode('live')}
            className={`px-2 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
              mode === 'live' ? 'bg-[#1577AA] text-white' : 'text-[#C8D3F5] hover:text-white'
            }`}
          >
            Dữ liệu thực
          </button>
        </div>

        {mode === 'demo' ? (
          <div className="space-y-1.5">
            <select
              aria-label="Chọn tài khoản mô phỏng"
              value={currentUser.uid}
              onChange={(e) => switchDemoUser(e.target.value)}
              className="w-full px-2.5 py-1.5 text-xs bg-[#14194E] border border-white/15 rounded-[7px] text-white focus:outline-none focus:border-[#1D95D1]"
            >
              {users.map((u) => (
                <option key={u.uid} value={u.uid}>
                  {u.displayName}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={resetDemoData}
              className="w-full inline-flex items-center justify-center gap-1.5 py-1 text-[11px] text-[#C8D3F5] hover:text-white cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
              Làm mới dữ liệu mẫu
            </button>
          </div>
        ) : (
          <div className="text-[11px] text-[#C8D3F5] truncate px-1">
            {isLiveSignedIn
              ? isLiveAuthorized
                ? `${currentUser.email}`
                : `${liveAuthEmail || 'Tài khoản Google'} · Chưa cấp quyền`
              : 'Chưa đăng nhập Google'}
          </div>
        )}

        <div className="pt-2 border-t border-white/10">
          <KCapitalSignature inverted caption="K Capital · KNA Group" />
        </div>
      </div>
    </div>
  );

  const renderMainContent = () => {
    if (mode === 'live' && !isLiveSignedIn) {
      return (
        <div className="max-w-2xl mx-auto mt-6 bg-white rounded-xl border border-[#DCE2F2] p-6 sm:p-8 space-y-6">
          <div className="text-center space-y-4">
            <div className="flex justify-center">
              <img
                src={BRAND_LOGO_PATHS.knaGroup}
                alt="KNA Group — Kiến tạo giá trị - Phát triển bền vững"
                referrerPolicy="no-referrer"
                className="h-14 sm:h-16 w-auto object-contain"
              />
            </div>
            <div className="space-y-2">
              <h1 className="font-editorial text-2xl sm:text-3xl font-semibold text-[#232B78]">
                Đăng nhập Google
              </h1>
              <p className="text-sm text-[#4B5563] leading-relaxed max-w-md mx-auto">
                Đăng nhập bằng tài khoản Google đã được cấp quyền để truy cập dữ liệu tài chính KNA Group.
              </p>
            </div>
            <div className="pt-1 flex flex-wrap items-center justify-center gap-3">
              <Button variant="primary" size="lg" onClick={signInGoogle}>
                <span className="w-5 h-5 rounded-full bg-white flex items-center justify-center">
                  <GoogleIcon />
                </span>
                Đăng nhập bằng Google
              </Button>
              <Button variant="secondary" size="lg" onClick={() => setMode('demo')}>
                Xem dữ liệu mẫu
              </Button>
            </div>
          </div>

          <div className="pt-5 border-t border-[#E6EBF7]">
            <KnaEcosystemStrip title="Hệ sinh thái KNA Group" />
          </div>

          <div className="pt-4 border-t border-[#E6EBF7] flex justify-center">
            <div className="w-48 text-center">
              <KCapitalSignature caption="K Capital · KNA Group" />
            </div>
          </div>
        </div>
      );
    }

    if (mode === 'live' && accessDeniedReason) {
      return (
        <AccessRequestGate
          pendingInvite={pendingInvite}
          onClearPendingInvite={clearPendingInvite}
        />
      );
    }

    if (mode === 'live' && !isLiveAuthorized) {
      return (
        <Card padding="lg" className="max-w-lg mx-auto mt-10 text-center space-y-3">
          <RefreshCw className="w-6 h-6 text-[#1D95D1] animate-spin mx-auto" />
          <h1 className="font-editorial text-lg font-semibold text-[#232B78]">
            Đang xác thực quyền truy cập...
          </h1>
          <p className="text-xs text-[#64748B]">
            Đang kiểm tra trạng thái thành viên trước khi tải dữ liệu.
          </p>
        </Card>
      );
    }

    if (
      isLiveUnconfigured &&
      activeTab !== 'admin' &&
      activeTab !== 'feedback' &&
      activeTab !== 'approvals' &&
      activeTab !== 'workspace' &&
      activeTab !== 'common_fund' &&
      activeTab !== 'my_tasks' &&
      activeTab !== 'my_projects' &&
      activeTab !== 'project_control'
    ) {
      return (
        <LiveUnconfiguredGuide
          isAdmin={canAccessAdminArea}
          onOpenAdmin={() => setActiveTab('admin')}
          onRequestDemo={() => setMode('demo')}
        />
      );
    }

    const effectiveTabId: SidebarTabId =
      activeTab === 'feedback' ? 'workspace' : (activeTab as SidebarTabId);
    const activeTabAccess = evaluateTabAccess(effectiveTabId);
    const isTabLocked =
      effectiveTabId === 'common_fund'
        ? !dataIsolation.canProposeCommonFund && activeTabAccess.locked
        : activeTabAccess.locked;
    if (isTabLocked) {
      return <LockedTabAccessCard tabId={effectiveTabId} />;
    }

    return (
      <Suspense fallback={<DashboardSkeleton />}>
        {effectiveTabId === 'dashboard' && <DashboardView />}
        {effectiveTabId === 'reports' && <ManagementReportView />}
        {effectiveTabId === 'forecast' && <ForecastView />}
        {effectiveTabId === 'investments' && <InvestmentsView />}
        {effectiveTabId === 'archive' && <ArchiveView />}
        {effectiveTabId === 'common_fund' && <CommonFundView />}
        {effectiveTabId === 'project_control' && <ProjectControlCenterView />}
        {effectiveTabId === 'my_projects' && <MyProjectsView />}
        {effectiveTabId === 'my_tasks' && <MyTasksView />}
        {effectiveTabId === 'approvals' && <ApprovalCenterView />}
        {effectiveTabId === 'workspace' && <PersonalWorkspaceView />}
        {effectiveTabId === 'admin' && <AdminView />}
      </Suspense>
    );
  };

  return (
    <div className="min-h-screen w-full max-w-full overflow-x-hidden bg-[#F7F9FC] text-[#111827] flex">
      <a href="#main-content" className="skip-link">
        Chuyển đến nội dung chính
      </a>

      {/* Desktop Sidebar (288px — không cắt chữ menu) */}
      <aside className="hidden lg:block print:hidden w-72 shrink-0 sticky top-0 h-screen border-r border-[#1A2060]">
        {renderSidebarContent(false)}
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-50 lg:hidden print:hidden bg-[#1A2060]/55 flex"
          role="dialog"
          aria-modal="true"
          aria-label="Thanh điều hướng KNA Group"
          onClick={() => setMobileMenuOpen(false)}
        >
          <div
            ref={mobileDrawerRef}
            tabIndex={-1}
            className="w-72 max-w-[85vw] h-full focus:outline-none"
            onClick={(e) => e.stopPropagation()}
          >
            {renderSidebarContent(true)}
          </div>
        </div>
      )}

      {/* Vùng làm việc chính */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Header tối giản trên mobile 390px (hàng 1: menu, tên trang, thông báo, tài khoản; hàng 2: bộ lọc & thao tác phụ) · Desktop giữ cấu trúc chuẩn */}
        <header className="sticky top-0 z-30 print:hidden bg-white border-b border-[#DCE2F2] w-full max-w-full">
          {/* HÀNG 1: Thanh điều hướng chính */}
          <div className="h-[52px] sm:h-14 px-3 sm:px-6 flex items-center justify-between gap-2 sm:gap-4 min-w-0">
            {/* Left: Menu trigger + Page Title (+ compact Demo badge chỉ trên desktop lg+) */}
            <div className="flex items-center gap-2 sm:gap-2.5 min-w-0 flex-1 lg:flex-initial">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                aria-label="Mở thanh điều hướng"
                className="lg:hidden min-w-[44px] min-h-[44px] -ml-2 flex items-center justify-center rounded-lg text-[#232B78] hover:bg-[#F7F9FC] shrink-0 cursor-pointer"
              >
                <Menu className="w-5 h-5" />
              </button>
              <div className="flex items-center gap-2 text-sm min-w-0 flex-1 lg:flex-initial">
                <span className="font-semibold text-[#232B78] hidden lg:inline whitespace-nowrap">
                  KNA Group
                </span>
                <span className="text-[#CBD5E1] hidden lg:inline" aria-hidden="true">
                  /
                </span>
                <span className="font-semibold lg:font-medium text-[#232B78] lg:text-[#1577AA] truncate">
                  {TAB_TITLES[activeTab]}
                </span>
              </div>

              {mode === 'demo' && (
                <div ref={sourceMenuRef} className="hidden lg:block relative shrink-0">
                  <button
                    type="button"
                    aria-expanded={sourceMenuOpen}
                    aria-haspopup="menu"
                    aria-label="Đang dùng dữ liệu mẫu — mở tùy chọn nguồn dữ liệu"
                    onClick={() => setSourceMenuOpen((v) => !v)}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-[#DF8B42]/60 bg-[#FEF6EE] text-[#9A4A10] hover:bg-[#FDE9D5] text-[11px] font-semibold whitespace-nowrap cursor-pointer transition-colors"
                  >
                    <span>Dữ liệu mẫu</span>
                    <ChevronDown className="w-3 h-3" aria-hidden="true" />
                  </button>

                  {sourceMenuOpen && (
                    <div
                      role="menu"
                      aria-label="Tùy chọn nguồn dữ liệu"
                      className="absolute left-0 mt-1.5 w-52 rounded-lg border border-[#DCE2F2] bg-white shadow-md py-1 z-50 text-xs"
                    >
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setSourceMenuOpen(false);
                          resetDemoData();
                        }}
                        className="w-full px-3 py-2 text-left text-[#334155] hover:bg-[#F7F9FC] flex items-center gap-2 cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5 text-[#64748B]" aria-hidden="true" />
                        Làm mới dữ liệu mẫu
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setSourceMenuOpen(false);
                          setMode('live');
                        }}
                        className="w-full px-3 py-2 text-left font-medium text-[#232B78] hover:bg-[#F7F9FC] flex items-center gap-2 cursor-pointer"
                      >
                        <RefreshCw className="w-3.5 h-3.5 text-[#1577AA]" aria-hidden="true" />
                        Sang dữ liệu thực
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Right: Desktop filters + actions; Mobile chỉ giữ Thông báo + Tài khoản */}
            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              {!isActiveMemberP04Only && (
                <select
                  aria-label="Pháp nhân"
                  value={entityFilter}
                  onChange={(e) => setEntityFilter(e.target.value)}
                  className="hidden lg:block h-9 px-2.5 text-xs font-medium bg-[#F7F9FC] border border-[#DCE2F2] rounded-[7px] text-[#232B78] focus:outline-none focus:border-[#1D95D1] max-w-[168px] truncate"
                >
                  {effectivePermissions.allEntitiesAllowed && (
                    <option value="ALL">Tất cả pháp nhân</option>
                  )}
                  {allowedEntitiesForHeader.map((ent) => (
                    <option key={ent.id} value={ent.id}>
                      {ent.shortName}
                    </option>
                  ))}
                </select>
              )}

              {!isActiveMemberP04Only && (mode === 'demo' || isLiveAuthorized) && (
                <div className="hidden lg:flex items-center gap-1.5 bg-[#F7F9FC] border border-[#DCE2F2] rounded-[7px] px-2 h-9">
                  <Calendar className="w-3.5 h-3.5 text-[#64748B] shrink-0" aria-hidden="true" />
                  <input
                    aria-label="Ngày chốt số liệu"
                    type="date"
                    value={cutoffDateISO}
                    onChange={(e) => {
                      if (e.target.value) setCutoffDateISO(e.target.value);
                    }}
                    className="bg-transparent text-xs font-mono tabular-nums text-[#232B78] focus:outline-none"
                  />
                  {isCustomCutoff && (
                    <button
                      type="button"
                      onClick={resetCutoffDate}
                      title={`Về ngày hiện tại (${formatDateVN(referenceDateISO)})`}
                      className="text-[11px] font-medium text-[#1577AA] hover:text-[#232B78] pl-1 border-l border-[#DCE2F2] whitespace-nowrap cursor-pointer"
                    >
                      Hiện tại
                    </button>
                  )}
                </div>
              )}

              {/* Trạng thái cập nhật ngắn gọn + nút làm mới nhỏ (Desktop xl+) */}
              {!isActiveMemberP04Only && (mode === 'demo' || isLiveAuthorized) && (
                <div className="hidden xl:flex items-center gap-1.5 pl-1 text-[11px] text-[#64748B] whitespace-nowrap">
                  <span className="font-mono tabular-nums">
                    Cập nhật: {lastUpdatedText}
                  </span>
                  {canRefreshSync && (
                    <button
                      type="button"
                      disabled={isSyncingSheet || (mode === 'live' && !isLiveAuthorized)}
                      onClick={() => syncLiveGoogleSheetNow(false, 'manual')}
                      title="Làm mới dữ liệu"
                      aria-label="Làm mới dữ liệu"
                      className="w-7 h-7 inline-flex items-center justify-center rounded-md text-[#475569] hover:text-[#232B78] hover:bg-[#F1F5F9] disabled:opacity-50 cursor-pointer"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 ${isSyncingSheet ? 'animate-spin text-[#1577AA]' : ''}`}
                        aria-hidden="true"
                      />
                    </button>
                  )}
                </div>
              )}

              {/* Nút làm mới gọn trên desktop lg..xl */}
              {!isActiveMemberP04Only && (mode === 'demo' || isLiveAuthorized) && canRefreshSync && (
                <button
                  type="button"
                  disabled={isSyncingSheet || (mode === 'live' && !isLiveAuthorized)}
                  onClick={() => syncLiveGoogleSheetNow(false, 'manual')}
                  title={`Làm mới · Cập nhật: ${lastUpdatedText}`}
                  aria-label="Làm mới dữ liệu"
                  className="hidden lg:inline-flex xl:hidden h-9 w-9 items-center justify-center rounded-[7px] border border-[#DCE2F2] bg-white text-[#232B78] hover:bg-[#F7F9FC] disabled:opacity-50 shrink-0 cursor-pointer"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 text-[#1577AA] ${isSyncingSheet ? 'animate-spin' : ''}`}
                    aria-hidden="true"
                  />
                </button>
              )}

              {(mode === 'demo' || isLiveAuthorized) && activeV22Member && (
                <NotificationBell />
              )}

              {!isActiveMemberP04Only &&
                (mode === 'demo' || isLiveAuthorized) &&
                (canPerformModuleAction('bank_transactions', 'create') ||
                  dataIsolation.canWriteInvestments ||
                  dataIsolation.canWriteCommonFund) && (
                  <button
                    type="button"
                    onClick={() =>
                      openQuickEntry(
                        activeTab === 'investments' && dataIsolation.canWriteInvestments
                          ? 'investment'
                          : 'expense',
                      )
                    }
                    aria-label="Nhập nhanh"
                    className="hidden lg:inline-flex h-9 items-center justify-center gap-1.5 px-3 text-xs font-semibold rounded-[7px] bg-[#1577AA] hover:bg-[#0F5E88] text-white whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <MessageSquareText className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>Nhập nhanh</span>
                  </button>
                )}

              {isLiveSignedIn ? (
                <button
                  type="button"
                  onClick={signOutGoogle}
                  aria-label="Đăng xuất"
                  className="min-h-[38px] min-w-[38px] sm:h-9 inline-flex items-center justify-center gap-1.5 px-2.5 sm:px-3 text-xs font-medium rounded-[7px] bg-[#232B78] hover:bg-[#2D3791] text-white whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
                  <span className="hidden lg:inline">Đăng xuất</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={signInGoogle}
                  aria-label="Đăng nhập Google"
                  className="min-h-[38px] min-w-[38px] sm:h-9 inline-flex items-center justify-center gap-2 px-2.5 sm:px-3 text-xs font-medium rounded-[7px] bg-white border border-[#DCE2F2] hover:bg-[#F7F9FC] text-[#111827] whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <GoogleIcon />
                  <span className="hidden sm:inline">Đăng nhập</span>
                </button>
              )}
            </div>
          </div>

          {/* HÀNG 2 (CHỈ HIỆN TRÊN MOBILE/TABLET < lg): Pháp nhân, Nguồn dữ liệu, Làm mới và Nhập nhanh — tách gọn, KHÔNG bao giờ chồng chữ ở 390px */}
          {(mode === 'demo' || isLiveAuthorized) && (mode === 'demo' || !isActiveMemberP04Only) && (
            <div
              data-testid="mobile-header-controls"
              className="lg:hidden border-t border-[#EEF1F9] bg-[#F8FAFD] px-3 py-2 flex flex-wrap items-center gap-2 min-w-0"
            >
              {!isActiveMemberP04Only && (
                <select
                  aria-label="Chọn pháp nhân trên di động"
                  value={entityFilter}
                  onChange={(e) => setEntityFilter(e.target.value)}
                  className="h-9 flex-1 min-w-[125px] max-w-full px-2.5 text-xs font-medium bg-white border border-[#DCE2F2] rounded-[7px] text-[#232B78] focus:outline-none focus:border-[#1D95D1] truncate"
                >
                  {effectivePermissions.allEntitiesAllowed && (
                    <option value="ALL">Tất cả pháp nhân</option>
                  )}
                  {allowedEntitiesForHeader.map((ent) => (
                    <option key={ent.id} value={ent.id}>
                      {ent.shortName}
                    </option>
                  ))}
                </select>
              )}

              {mode === 'demo' && (
                <div ref={mobileSourceMenuRef} className="relative shrink-0">
                  <button
                    type="button"
                    aria-expanded={sourceMenuOpen}
                    aria-haspopup="menu"
                    aria-label="Nguồn dữ liệu mẫu"
                    onClick={() => setSourceMenuOpen((v) => !v)}
                    className="h-9 inline-flex items-center gap-1 px-2.5 rounded-[7px] border border-[#DF8B42]/60 bg-[#FEF6EE] text-[#9A4A10] hover:bg-[#FDE9D5] text-[11px] font-semibold whitespace-nowrap cursor-pointer"
                  >
                    <span>Dữ liệu mẫu</span>
                    <ChevronDown className="w-3 h-3" aria-hidden="true" />
                  </button>

                  {sourceMenuOpen && (
                    <div
                      role="menu"
                      aria-label="Tùy chọn nguồn dữ liệu di động"
                      className="absolute right-0 mt-1.5 w-52 rounded-lg border border-[#DCE2F2] bg-white shadow-md py-1 z-50 text-xs"
                    >
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setSourceMenuOpen(false);
                          resetDemoData();
                        }}
                        className="w-full px-3 py-2.5 text-left text-[#334155] hover:bg-[#F7F9FC] flex items-center gap-2 cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5 text-[#64748B]" aria-hidden="true" />
                        Làm mới dữ liệu mẫu
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setSourceMenuOpen(false);
                          setMode('live');
                        }}
                        className="w-full px-3 py-2.5 text-left font-medium text-[#232B78] hover:bg-[#F7F9FC] flex items-center gap-2 cursor-pointer"
                      >
                        <RefreshCw className="w-3.5 h-3.5 text-[#1577AA]" aria-hidden="true" />
                        Sang dữ liệu thực
                      </button>
                    </div>
                  )}
                </div>
              )}

              {!isActiveMemberP04Only && canRefreshSync && (
                <button
                  type="button"
                  disabled={isSyncingSheet || (mode === 'live' && !isLiveAuthorized)}
                  onClick={() => syncLiveGoogleSheetNow(false, 'manual')}
                  aria-label="Làm mới dữ liệu"
                  className="h-9 w-9 inline-flex items-center justify-center rounded-[7px] border border-[#DCE2F2] bg-white text-[#232B78] hover:bg-[#F7F9FC] disabled:opacity-50 shrink-0 cursor-pointer"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 text-[#1577AA] ${isSyncingSheet ? 'animate-spin' : ''}`}
                    aria-hidden="true"
                  />
                </button>
              )}

              {!isActiveMemberP04Only &&
                (canPerformModuleAction('bank_transactions', 'create') ||
                  dataIsolation.canWriteInvestments ||
                  dataIsolation.canWriteCommonFund) && (
                  <button
                    type="button"
                    onClick={() =>
                      openQuickEntry(
                        activeTab === 'investments' && dataIsolation.canWriteInvestments
                          ? 'investment'
                          : 'expense',
                      )
                    }
                    aria-label="Nhập nhanh"
                    className="h-9 inline-flex items-center justify-center gap-1.5 px-2.5 text-xs font-semibold rounded-[7px] bg-[#1577AA] hover:bg-[#0F5E88] text-white whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <MessageSquareText className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>Nhập nhanh</span>
                  </button>
                )}
            </div>
          )}

          {/* Chỉ hiện khi dữ liệu thực gặp lỗi đồng bộ, thiếu bảng hoặc quá cũ */}
          {liveOperationalAlert && (
            <div
              role="alert"
              className={`border-t px-3 sm:px-6 py-1.5 text-xs flex flex-wrap items-center justify-between gap-2 ${
                liveOperationalAlert.tone === 'danger'
                  ? 'bg-[#FEF2F2] border-[#FECACA] text-[#991B1B]'
                  : 'bg-[#FEF6EE] border-[#DF8B42]/40 text-[#7C3F12]'
              }`}
            >
              <span className="inline-flex items-center gap-1.5 font-medium">
                {liveOperationalAlert.tone === 'danger' ? (
                  <ShieldAlert className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                ) : (
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                )}
                <span>{liveOperationalAlert.message}</span>
              </span>
              {liveOperationalAlert.actionLabel && liveOperationalAlert.onAction && (
                <button
                  type="button"
                  onClick={liveOperationalAlert.onAction}
                  className="font-semibold underline underline-offset-2 whitespace-nowrap cursor-pointer"
                >
                  {liveOperationalAlert.actionLabel}
                </button>
              )}
            </div>
          )}
        </header>

        <main
          id="main-content"
          tabIndex={-1}
          className="flex-1 p-3.5 sm:p-5 lg:p-6 print:p-0 max-w-[1440px] w-full mx-auto focus:outline-none"
        >
          {renderMainContent()}
        </main>
      </div>

      {/* Hộp thoại xác nhận khi chuyển từ Dữ liệu thực sang Dữ liệu mẫu */}
      <ModalDialog
        open={pendingDemoSwitchConfirm}
        onClose={cancelSwitchToDemo}
        title="Chuyển sang Dữ liệu mẫu?"
        maxWidthClass="max-w-md"
        footer={
          <>
            <Button variant="primary" size="md" onClick={cancelSwitchToDemo}>
              Giữ Dữ liệu thực
            </Button>
            <Button
              variant="secondary"
              size="md"
              onClick={confirmSwitchToDemo}
              className="!border-[#DF8B42] !bg-[#FEF6EE] hover:!bg-[#FDE9D5] !text-[#9A4A10]"
            >
              Chuyển sang Dữ liệu mẫu
            </Button>
          </>
        }
      >
        <div ref={demoConfirmRef} tabIndex={-1} className="flex items-start gap-3 focus:outline-none">
          <div className="w-9 h-9 rounded-[8px] bg-[#FEF6EE] text-[#9A4A10] flex items-center justify-center shrink-0">
            <FlaskConical className="w-4 h-4" aria-hidden="true" />
          </div>
          <p className="text-xs text-[#475569] leading-relaxed">
            Toàn bộ số liệu hiển thị sẽ chuyển sang bộ dữ liệu minh họa và không ảnh hưởng tới sổ sách thực của KNA Group.
          </p>
        </div>
      </ModalDialog>

      {/* Thông báo Toast góc dưới phải */}
      {toasts.length > 0 && (
        <div
          aria-live="polite"
          className="fixed bottom-4 right-4 z-50 print:hidden space-y-2 max-w-sm w-[calc(100%-2rem)]"
        >
          {toasts.map((t) => (
            <div
              key={t.id}
              className={`px-4 py-3 rounded-xl border text-xs font-medium flex items-start justify-between gap-3 shadow-sm ${
                t.tone === 'error'
                  ? 'bg-[#FEF2F2] border-[#DC2626]/35 text-[#991B1B]'
                  : t.tone === 'success'
                    ? 'bg-[#EDF7FD] border-[#1D95D1]/35 text-[#232B78]'
                    : 'bg-white border-[#DCE2F2] text-[#232B78]'
              }`}
            >
              <span>{t.message}</span>
              <button
                type="button"
                onClick={() => dismissToast(t.id)}
                aria-label="Đóng thông báo"
                className="text-current opacity-60 hover:opacity-100 shrink-0 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}

      <QuickEntryChatDrawer />
      <ProjectWorkspaceDrawer />
      <ReceiptReconciliationModal />
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <FinanceProvider>
        <AppShell />
      </FinanceProvider>
    </ErrorBoundary>
  );
}
