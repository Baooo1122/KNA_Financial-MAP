import React, { Suspense, lazy, useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Clock,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageSquarePlus,
  RefreshCw,
  RotateCcw,
  Settings,
  ShieldAlert,
  TrendingUp,
  X,
} from 'lucide-react';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { KnaHorizontalLockup } from './components/KnaBrandAssets.tsx';
import { FinanceProvider, useFinance, type MainTabId } from './context/FinanceContext.tsx';

const DashboardView = lazy(() => import('./views/DashboardView.tsx'));
const ArchiveView = lazy(() => import('./views/ArchiveView.tsx'));
const InvestmentsView = lazy(() => import('./views/InvestmentsView.tsx'));
const ForecastView = lazy(() => import('./views/ForecastView.tsx'));
const FeedbackView = lazy(() => import('./views/FeedbackView.tsx'));
const AdminView = lazy(() => import('./views/AdminView.tsx'));

interface NavItem {
  id: Exclude<MainTabId, 'admin'>;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}

const PRIMARY_NAV: NavItem[] = [
  { id: 'dashboard', label: 'Dashboard quản trị', icon: LayoutDashboard },
  { id: 'archive', label: 'Lưu trữ sổ sách', icon: BookOpen },
  { id: 'investments', label: 'Đầu tư tài chính', icon: TrendingUp },
  { id: 'forecast', label: 'Dự báo dòng tiền', icon: Activity },
  { id: 'feedback', label: 'Gửi phản hồi', icon: MessageSquarePlus },
];

const TAB_TITLES: Record<MainTabId, string> = {
  dashboard: 'Dashboard quản trị',
  archive: 'Lưu trữ sổ sách',
  investments: 'Đầu tư tài chính',
  forecast: 'Dự báo dòng tiền',
  feedback: 'Gửi phản hồi',
  admin: 'Quản trị & Kết nối Sheet',
};

function formatCompactTimestamp(iso: string | null | undefined): string {
  if (!iso) return 'Chưa có';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Chưa có';
  return d.toLocaleString('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    day: '2-digit',
    month: '2-digit',
  });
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

function ViewSkeleton() {
  return (
    <div className="space-y-5 animate-pulse">
      <div className="h-28 rounded-xl bg-[#DFE6F7]/60" />
      <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
        <div className="h-24 rounded-xl bg-white border border-[#DFE6F7]" />
        <div className="h-24 rounded-xl bg-white border border-[#DFE6F7]" />
        <div className="h-24 rounded-xl bg-white border border-[#DFE6F7]" />
        <div className="h-24 rounded-xl bg-white border border-[#DFE6F7]" />
      </div>
      <div className="h-72 rounded-xl bg-white border border-[#DFE6F7]" />
    </div>
  );
}

function AppShell() {
  const {
    mode,
    setMode,
    activeTab,
    setActiveTab,
    isLiveSignedIn,
    isLiveAuthorized,
    liveAuthEmail,
    accessDeniedReason,
    isSyncingSheet,
    entityFilter,
    setEntityFilter,
    workspace,
    currentUser,
    users,
    feedbackItems,
    syncIndicators,
    serverSyncCapabilities,
    nextScheduledPollAt,
    toasts,
    dismissToast,
    switchDemoUser,
    resetDemoData,
    signInGoogle,
    signOutGoogle,
    syncLiveGoogleSheetNow,
  } = useFinance();

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const mobileDrawerRef = useRef<HTMLDivElement | null>(null);
  const openFeedbackCount = feedbackItems.filter((f) => f.status === 'open').length;

  // Quản lý Escape & giữ focus trong menu điện thoại (chuẩn 390px)
  useEffect(() => {
    if (!mobileMenuOpen) return;
    const prevFocused = document.activeElement as HTMLElement | null;
    const drawer = mobileDrawerRef.current;
    const focusables = drawer?.querySelectorAll<HTMLElement>(
      'button, a, select, input, [tabindex]:not([tabindex="-1"])',
    );
    focusables?.[0]?.focus();

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMobileMenuOpen(false);
        return;
      }
      if (e.key === 'Tab' && focusables && focusables.length > 0) {
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      prevFocused?.focus();
    };
  }, [mobileMenuOpen]);

  const handleSelectTab = (tab: MainTabId) => {
    setActiveTab(tab);
    setMobileMenuOpen(false);
  };

  const renderSidebarContent = (isMobile = false) => (
    <div className="flex flex-col h-full bg-[#0F1C3F] text-white">
      <div className="px-5 py-5 border-b border-white/10 flex items-center justify-between gap-2">
        <KnaHorizontalLockup inverted />
        {isMobile && (
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            aria-label="Đóng thanh điều hướng"
            className="p-2 rounded-lg text-[#BECCF0] hover:bg-white/10 hover:text-white cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        )}
      </div>

      {/* 5 mục điều hướng chính theo cấu trúc KNA */}
      <nav aria-label="Điều hướng chính" className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
        {PRIMARY_NAV.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => handleSelectTab(item.id)}
              className={`w-full flex items-center justify-between gap-2.5 px-3.5 py-2.5 rounded-[7px] text-sm font-medium transition-colors text-left cursor-pointer ${
                active
                  ? 'bg-[#208D79] text-white'
                  : 'text-[#BECCF0] hover:bg-white/10 hover:text-white'
              }`}
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </span>
              {item.id === 'feedback' && openFeedbackCount > 0 && (
                <span
                  className={`text-xs font-mono tabular-nums shrink-0 ${
                    active ? 'text-white' : 'text-[#2FD0B2]'
                  }`}
                >
                  {openFeedbackCount}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Chân thanh điều hướng: Quản trị (Admin) & Chế độ dữ liệu */}
      <div className="p-3.5 border-t border-white/10 bg-[#142554]/85 space-y-3">
        {currentUser.role === 'admin' && (
          <button
            type="button"
            onClick={() => handleSelectTab('admin')}
            className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-[7px] text-xs font-medium transition-colors cursor-pointer ${
              activeTab === 'admin'
                ? 'bg-[#208D79] text-white'
                : 'text-[#BECCF0] hover:bg-white/10 hover:text-white'
            }`}
          >
            <Settings className="w-4 h-4 shrink-0" />
            <span className="truncate">Quản trị & Kết nối Sheet</span>
          </button>
        )}

        <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-[#0F1C3F]">
          <button
            type="button"
            onClick={() => setMode('demo')}
            className={`px-2 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
              mode === 'demo' ? 'bg-[#208D79] text-white' : 'text-[#BECCF0] hover:text-white'
            }`}
          >
            Dữ liệu mẫu
          </button>
          <button
            type="button"
            onClick={() => setMode('live')}
            className={`px-2 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
              mode === 'live' ? 'bg-[#208D79] text-white' : 'text-[#BECCF0] hover:text-white'
            }`}
          >
            Sheet thực
          </button>
        </div>

        {mode === 'demo' ? (
          <div className="space-y-2">
            <select
              aria-label="Chọn tài khoản mô phỏng"
              value={currentUser.uid}
              onChange={(e) => switchDemoUser(e.target.value)}
              className="w-full px-2.5 py-1.5 text-xs bg-[#0F1C3F] border border-white/15 rounded-[7px] text-white focus:outline-none focus:border-[#2FD0B2]"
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
              className="w-full inline-flex items-center justify-center gap-1.5 py-1.5 text-[11px] text-[#BECCF0] hover:text-white cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
              Đặt lại dữ liệu mẫu
            </button>
          </div>
        ) : (
          <div className="text-[11px] text-[#BECCF0] truncate px-1">
            {isLiveSignedIn
              ? isLiveAuthorized
                ? `${currentUser.email} (${currentUser.role === 'admin' ? 'Admin' : 'Thành viên'})`
                : `${liveAuthEmail || 'Tài khoản Google'} · Chưa cấp quyền`
              : 'Chưa đăng nhập Google'}
          </div>
        )}
      </div>
    </div>
  );

  const renderMainContent = () => {
    if (mode === 'live' && !isLiveSignedIn) {
      return (
        <div className="max-w-lg mx-auto mt-10 bg-white rounded-xl border border-[#DFE6F7] p-8 text-center space-y-4">
          <h1 className="font-editorial text-2xl font-semibold text-[#0F1C3F]">
            Đăng nhập <span className="italic text-[#208D79]">Google</span> để xem dữ liệu thực
          </h1>
          <p className="text-sm text-[#4B5563] leading-relaxed">
            Sử dụng tài khoản Google đã được Admin thêm vào danh sách cho phép để đồng bộ trực tiếp từ Google Sheet KNA và xem số liệu thời gian thực.
          </p>
          <div className="pt-2 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={signInGoogle}
              className="inline-flex items-center gap-2.5 px-5 py-2.5 rounded-[7px] bg-white border border-[#DFE6F7] hover:bg-[#F6F8FC] text-sm font-medium text-[#111827] shadow-xs cursor-pointer"
            >
              <GoogleIcon />
              Đăng nhập bằng Google
            </button>
            <button
              type="button"
              onClick={() => setMode('demo')}
              className="px-4 py-2.5 rounded-[7px] text-sm font-medium text-[#4B5563] hover:text-[#0F1C3F] cursor-pointer"
            >
              Xem dữ liệu mẫu
            </button>
          </div>
        </div>
      );
    }

    if (mode === 'live' && accessDeniedReason) {
      return (
        <div className="max-w-xl mx-auto mt-10 bg-white rounded-xl border border-[#E7493E]/30 p-8 space-y-5">
          <div className="text-center space-y-3">
            <div className="w-11 h-11 rounded-full bg-[#FEF2F2] text-[#DC2626] flex items-center justify-center mx-auto">
              <ShieldAlert className="w-5 h-5" />
            </div>
            <h1 className="font-editorial text-xl font-semibold text-[#0F1C3F]">
              Quyền truy cập chưa được cấp hoặc đã bị thu hồi
            </h1>
            {liveAuthEmail && (
              <p className="text-xs font-mono text-[#6B7280]">Tài khoản hiện tại: {liveAuthEmail}</p>
            )}
            <p className="text-sm text-[#4B5563] leading-relaxed">{accessDeniedReason}</p>
          </div>

          <div className="rounded-lg bg-[#F6F8FC] border border-[#DFE6F7] p-4 text-xs text-[#374151] space-y-1.5">
            <p className="font-semibold text-[#0F1C3F]">
              Cần kiểm tra đủ 3 lớp quyền độc lập để truy cập và đồng bộ dữ liệu thực:
            </p>
            <p>1. <strong>Lớp 1 — Nền tảng AI Studio:</strong> Tài khoản phải được chia sẻ quyền mở ứng dụng trên AI Studio.</p>
            <p>2. <strong>Lớp 2 — Ứng dụng &amp; Firestore:</strong> Email phải nằm trong danh sách cho phép (trạng thái hoạt động) do Admin quản lý.</p>
            <p>3. <strong>Lớp 3 — Google Drive / Sheets:</strong> Email phải được chia sẻ trực tiếp file Google Sheet nguồn (Viewer hoặc Editor).</p>
          </div>

          <div className="pt-1 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={signOutGoogle}
              className="px-4 py-2 rounded-[7px] bg-[#142554] text-white text-xs font-medium hover:bg-[#1C3475] cursor-pointer"
            >
              Đổi tài khoản Google
            </button>
            <button
              type="button"
              onClick={() => setMode('demo')}
              className="px-4 py-2 rounded-[7px] border border-[#DFE6F7] text-xs font-medium text-[#4B5563] hover:bg-[#F6F8FC] cursor-pointer"
            >
              Quay về Dữ liệu mẫu
            </button>
          </div>
        </div>
      );
    }

    if (mode === 'live' && !isLiveAuthorized) {
      return (
        <div className="max-w-lg mx-auto mt-10 bg-white rounded-xl border border-[#DFE6F7] p-8 text-center space-y-3">
          <RefreshCw className="w-6 h-6 text-[#208D79] animate-spin mx-auto" />
          <h1 className="font-editorial text-lg font-semibold text-[#0F1C3F]">
            Đang xác thực quyền truy cập phiên làm việc...
          </h1>
          <p className="text-xs text-[#6B7280]">
            Hệ thống đang đối chiếu tài khoản với danh sách phân quyền hiệu lực trên Firestore trước khi hiển thị số liệu.
          </p>
        </div>
      );
    }

    return (
      <Suspense fallback={<ViewSkeleton />}>
        {activeTab === 'dashboard' && <DashboardView />}
        {activeTab === 'archive' && <ArchiveView />}
        {activeTab === 'investments' && <InvestmentsView />}
        {activeTab === 'forecast' && <ForecastView />}
        {activeTab === 'feedback' && <FeedbackView />}
        {activeTab === 'admin' && <AdminView />}
      </Suspense>
    );
  };

  return (
    <div className="min-h-screen bg-[#F6F8FC] text-[#111827] flex">
      {/* Desktop Sidebar (256px) */}
      <aside className="hidden lg:block w-64 shrink-0 sticky top-0 h-screen border-r border-[#0F1C3F]">
        {renderSidebarContent(false)}
      </aside>

      {/* Mobile Drawer (chỉ render khi mở để ẩn hoàn toàn khỏi DOM khi đóng) */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-50 lg:hidden bg-[#0F1C3F]/55 flex"
          role="dialog"
          aria-modal="true"
          aria-label="Thanh điều hướng KNA"
          onClick={() => setMobileMenuOpen(false)}
        >
          <div
            ref={mobileDrawerRef}
            className="w-72 max-w-[85vw] h-full"
            onClick={(e) => e.stopPropagation()}
          >
            {renderSidebarContent(true)}
          </div>
        </div>
      )}

      {/* Vùng làm việc chính */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Monitor Bar: Thanh điều khiển chính + Thanh 4 chỉ số đồng bộ */}
        <header className="sticky top-0 z-30 bg-white border-b border-[#DFE6F7]">
          <div className="h-15 px-4 sm:px-6 flex items-center justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                aria-label="Mở thanh điều hướng"
                className="lg:hidden p-2 -ml-1 rounded-lg text-[#0F1C3F] hover:bg-[#F6F8FC] cursor-pointer"
              >
                <Menu className="w-5 h-5" />
              </button>
              <div className="flex items-center gap-2 text-sm truncate">
                <span className="font-semibold text-[#0F1C3F] hidden sm:inline whitespace-nowrap">
                  K Capital · KNA Group
                </span>
                <span className="text-[#9CA3AF] hidden sm:inline" aria-hidden="true">
                  /
                </span>
                <span className="font-medium text-[#208D79] truncate">{TAB_TITLES[activeTab]}</span>
              </div>
            </div>

            <div className="flex items-center gap-2.5 shrink-0">
              <select
                aria-label="Lọc theo pháp nhân KNA"
                value={entityFilter}
                onChange={(e) => setEntityFilter(e.target.value)}
                className="px-2.5 py-1.5 text-xs font-medium bg-[#F6F8FC] border border-[#DFE6F7] rounded-[7px] text-[#0F1C3F] focus:outline-none focus:border-[#208D79] max-w-[140px] sm:max-w-none truncate"
              >
                <option value="ALL">Tất cả pháp nhân</option>
                {workspace.entities.map((ent) => (
                  <option key={ent.id} value={ent.id}>
                    {ent.shortName}
                  </option>
                ))}
              </select>

              <button
                type="button"
                disabled={isSyncingSheet || (mode === 'live' && !isLiveAuthorized)}
                onClick={() => syncLiveGoogleSheetNow(false, 'manual')}
                title="Đồng bộ dữ liệu mới nhất từ Google Sheet qua đầu mối máy chủ"
                aria-label="Đồng bộ dữ liệu mới nhất từ Google Sheet"
                className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 text-xs font-medium rounded-[7px] border border-[#DFE6F7] bg-white text-[#0F1C3F] hover:bg-[#F6F8FC] disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 text-[#208D79] ${isSyncingSheet ? 'animate-spin' : ''}`} />
                <span className="hidden sm:inline">
                  {isSyncingSheet ? 'Đang đồng bộ' : 'Đồng bộ Sheet'}
                </span>
              </button>

              {isLiveSignedIn ? (
                <button
                  type="button"
                  onClick={signOutGoogle}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-[7px] bg-[#142554] hover:bg-[#1C3475] text-white whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span className="hidden md:inline">Đăng xuất</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={signInGoogle}
                  className="inline-flex items-center gap-2 px-3 py-1.5 text-xs font-medium rounded-[7px] bg-white border border-[#DFE6F7] hover:bg-[#F6F8FC] text-[#111827] whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <GoogleIcon />
                  <span className="hidden sm:inline">Đăng nhập Google</span>
                </button>
              )}
            </div>
          </div>

          {/* Thanh 4 chỉ số đồng bộ tách biệt: Lần thử · Thành công · Phiên bản · Trạng thái */}
          {(mode === 'demo' || (isLiveSignedIn && isLiveAuthorized)) && (
            <div
              aria-label="Trạng thái đồng bộ dữ liệu"
              className="border-t border-[#E5ECF8] bg-[#F8FAFE] px-4 sm:px-6 py-1.5 text-[11px] text-[#4B5563] flex flex-wrap items-center justify-between gap-x-5 gap-y-1"
            >
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                  <Clock className="w-3 h-3 text-[#6B7280] shrink-0" />
                  <span className="text-[#6B7280]">Thử gần nhất:</span>
                  <strong className="font-mono tabular-nums text-[#0F1C3F]">
                    {formatCompactTimestamp(syncIndicators.lastAttemptAt)}
                  </strong>
                  <span className="text-[#4B5563]">({syncIndicators.lastAttemptLabel})</span>
                </span>

                <span className="hidden md:inline text-[#CBD5E1]" aria-hidden="true">
                  |
                </span>

                <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                  <span className="text-[#6B7280]">Thành công:</span>
                  <strong className="font-mono tabular-nums text-[#0F1C3F]">
                    {formatCompactTimestamp(syncIndicators.lastSuccessAt)}
                  </strong>
                </span>

                <span className="hidden md:inline text-[#CBD5E1]" aria-hidden="true">
                  |
                </span>

                <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                  <span className="text-[#6B7280]">Phiên bản hiển thị:</span>
                  <strong className="font-mono tabular-nums text-[#142554]">
                    {mode === 'demo'
                      ? `Mẫu (v${syncIndicators.publishedVersion})`
                      : `v${syncIndicators.publishedVersion}`}
                  </strong>
                </span>

                <span className="hidden md:inline text-[#CBD5E1]" aria-hidden="true">
                  |
                </span>

                <span
                  className={`inline-flex items-center gap-1 font-semibold whitespace-nowrap ${
                    syncIndicators.completenessStatus === 'complete'
                      ? 'text-[#208D79]'
                      : syncIndicators.completenessStatus === 'incomplete'
                        ? 'text-[#B45309]'
                        : syncIndicators.completenessStatus === 'error'
                          ? 'text-[#DC2626]'
                          : 'text-[#6B7280]'
                  }`}
                >
                  {syncIndicators.completenessStatus === 'complete' ? (
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  ) : syncIndicators.completenessStatus === 'incomplete' ? (
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  ) : syncIndicators.completenessStatus === 'error' ? (
                    <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                  ) : (
                    <Clock className="w-3.5 h-3.5 shrink-0" />
                  )}
                  <span>{syncIndicators.completenessLabel}</span>
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                {mode === 'live' && syncIndicators.pausedDueToAuthError ? (
                  <button
                    type="button"
                    onClick={signInGoogle}
                    className="font-semibold text-[#DC2626] hover:underline cursor-pointer whitespace-nowrap"
                  >
                    Tạm dừng tự đồng bộ (lỗi quyền Sheets) · Kết nối lại
                  </button>
                ) : mode === 'live' && syncIndicators.consecutiveFailures > 0 && nextScheduledPollAt ? (
                  <span className="font-medium text-[#B45309] font-mono tabular-nums whitespace-nowrap">
                    Giãn thử lại (lỗi #{syncIndicators.consecutiveFailures}) · kế tiếp{' '}
                    {new Date(nextScheduledPollAt).toLocaleTimeString('vi-VN')}
                  </span>
                ) : mode === 'live' && serverSyncCapabilities && !serverSyncCapabilities.serverSchedulerConfigured ? (
                  <button
                    type="button"
                    onClick={() => currentUser.role === 'admin' && handleSelectTab('admin')}
                    className={`text-[#4B5563] whitespace-nowrap ${
                      currentUser.role === 'admin' ? 'hover:text-[#0F1C3F] underline decoration-dotted cursor-pointer' : ''
                    }`}
                  >
                    {workspace.autoSyncEnabled
                      ? 'Cập nhật định kỳ khi tab mở · Chưa có Scheduler máy chủ'
                      : 'Đồng bộ thủ công qua máy chủ · Chưa có Scheduler máy chủ'}
                  </button>
                ) : null}
              </div>
            </div>
          )}
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto">
          {renderMainContent()}
        </main>
      </div>

      {/* Thông báo Toast góc dưới phải */}
      {toasts.length > 0 && (
        <div
          aria-live="polite"
          className="fixed bottom-4 right-4 z-50 space-y-2 max-w-sm w-[calc(100%-2rem)]"
        >
          {toasts.map((t) => (
            <div
              key={t.id}
              className={`px-4 py-3 rounded-xl border text-xs font-medium flex items-start justify-between gap-3 shadow-sm ${
                t.tone === 'error'
                  ? 'bg-[#FEF2F2] border-[#E7493E]/40 text-[#991B1B]'
                  : t.tone === 'success'
                    ? 'bg-[#EEFBF9] border-[#208D79]/40 text-[#0F1C3F]'
                    : 'bg-white border-[#DFE6F7] text-[#0F1C3F]'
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
