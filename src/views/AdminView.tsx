import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  Clock,
  Database,
  ExternalLink,
  FlaskConical,
  History,
  Lock,
  LockOpen,
  Plus,
  RefreshCw,
  Save,
  Server,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import { SystemAdminIamPanel } from '../components/SystemAdminIamPanel.tsx';
import { Button, PageHeader, SegmentedTabs } from '../design-system/index.ts';
import { useFinance } from '../context/FinanceContext.tsx';
import { resolveExternalSourceLinkMeta } from '../domain/displayHelpers.ts';
import {
  KNA_DEFAULT_DRIVE_FOLDER,
  PRODUCTION_ADMIN_EMAIL,
  PRODUCTION_DOMAIN,
} from '../domain/demoData.ts';
import { isBootstrapAdminEmail } from '../domain/accessControl.ts';
import {
  addMonthsISO,
  DATA_EDIT_GOVERNANCE_RULES,
  formatDateVN,
  formatVND,
  parseAndValidateCalendarDate,
  parseGoogleSheetUrl,
} from '../domain/engine.ts';
import type {
  AuditLogAction,
  PaginatedLedgerCollection,
  RecurringDateConvention,
  RequiredSheetTabKey,
  SyncBatchRecord,
  SyncFailureStage,
  SyncTriggerSource,
} from '../domain/types.ts';

const TAB_TO_COLLECTION: Record<RequiredSheetTabKey, PaginatedLedgerCollection> = {
  contracts: 'contracts',
  receipts: 'receipt_allocations',
  expenses: 'expenses',
  transactions: 'transactions',
  investments: 'investments',
};

const FAILED_STAGE_LABELS: Record<SyncFailureStage, string> = {
  lease: 'Khóa chống chạy trùng',
  auth: 'Quyền truy cập / Token',
  fetch_sheet: 'Đọc Google Sheet',
  validate_structure: 'Kiểm định 5 tab & dữ liệu',
  version_conflict: 'Xung đột phiên bản cũ',
  write_firestore: 'Ghi dữ liệu giữa lô',
  publish_snapshot: 'Công bố snapshot nguyên tử',
  unknown: 'Lỗi chưa phân loại',
};

const TRIGGER_LABELS: Record<SyncTriggerSource, string> = {
  manual: 'Thủ công',
  client_poll: 'Định kỳ khi tab mở',
  server_scheduler: 'Scheduler máy chủ',
};

function formatDateTimeVN(iso: string | null | undefined): string {
  if (!iso) return 'Chưa có';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Chưa có';
  return d.toLocaleString('vi-VN');
}

const AUDIT_ACTION_LABELS: Record<AuditLogAction, { label: string; toneClass: string }> = {
  lock_period: { label: 'Khóa sổ kỳ', toneClass: 'bg-[#EEF1F9] text-[#232B78]' },
  unlock_period: { label: 'Mở khóa kỳ', toneClass: 'bg-[#FEF2F2] text-[#B91C1C]' },
  relock_period: { label: 'Khóa lại kỳ', toneClass: 'bg-[#EDF7FD] text-[#1577AA]' },
  create_adjustment_transaction: { label: 'Bút toán điều chỉnh', toneClass: 'bg-[#FFFBEB] text-[#B45309]' },
  update_locked_transaction: { label: 'Sửa GD kỳ khóa', toneClass: 'bg-[#FEF2F2] text-[#991B1B]' },
  sync_preserved_app_enrichment: { label: 'Bảo toàn phần Web (Sync)', toneClass: 'bg-[#FFFBEB] text-[#B45309]' },
  acknowledge_sync_review: { label: 'Xác nhận rà soát Sync', toneClass: 'bg-[#EDF7FD] text-[#1577AA]' },
  update_investment_app_policy: { label: 'Chính sách Web Đầu tư', toneClass: 'bg-[#EEF1F9] text-[#232B78]' },
  retire_legacy_manual_investment: { label: 'Gỡ ĐT nội bộ cũ', toneClass: 'bg-[#FEF2F2] text-[#991B1B]' },
  approve_receivable_reduction: { label: 'Duyệt giảm công nợ', toneClass: 'bg-[#EDF7FD] text-[#1577AA]' },
  reconcile_receipt_allocation: { label: 'Đối soát nội bộ sai mã đợt', toneClass: 'bg-[#ECFDF5] text-[#15803D]' },
  revert_receipt_reconciliation: { label: 'Hoàn tác đối soát nội bộ', toneClass: 'bg-[#FFFBEB] text-[#B45309]' },
};

export default function AdminView() {
  const {
    mode,
    setMode,
    workspace,
    currentUser,
    allowedEmails,
    transactions,
    investments,
    auditLogs,
    suspectedDuplicates,
    syncBatches,
    syncState,
    syncIndicators,
    serverSyncCapabilities,
    nextScheduledPollAt,
    isSyncingSheet,
    isSyncingCfoExtensions,
    cfoAnalytics,
    lastSyncError,
    lastSyncWarnings,
    sheetsTokenAvailable,
    reportAggregate,
    collectionCompleteness,
    isLoadingLedgers,
    isDatasetComplete,
    reloadFullLiveLedgers,
    refreshServerSyncCapabilities,
    saveWorkspaceSettings,
    updateClosedThroughDateWithAudit,
    openPeriodUnlockWindow,
    closePeriodUnlockWindow,
    acknowledgeSyncReview,
    syncLiveGoogleSheetNow,
    syncCfoExtensionsNow,
    upsertAllowedEmail,
    removeAllowedEmail,
    signInGoogle,
  } = useFinance();

  const [liveSheetUrl, setLiveSheetUrl] = useState(workspace.liveSheetUrl || '');
  const [sharedFundSheetUrl, setSharedFundSheetUrl] = useState(
    workspace.driveLinks?.shared_fund?.url || '',
  );
  const [accountingSheetUrl, setAccountingSheetUrl] = useState(
    workspace.driveLinks?.accounting?.url || '',
  );
  const [contractsSheetUrl, setContractsSheetUrl] = useState(
    workspace.driveLinks?.department?.url || '',
  );
  const [investmentSheetUrl, setInvestmentSheetUrl] = useState(
    workspace.driveLinks?.investment?.url || workspace.driveLinks?.finance?.url || '',
  );
  const [autoSyncEnabled, setAutoSyncEnabled] = useState(workspace.autoSyncEnabled ?? true);
  const [autoSyncIntervalSec, setAutoSyncIntervalSec] = useState(
    workspace.autoSyncIntervalSec ?? 30,
  );
  const [recurringDateConvention, setRecurringDateConvention] = useState<RecurringDateConvention>(
    workspace.recurringDateConvention ?? 'last_friday_of_month',
  );
  const [closedThroughDate, setClosedThroughDate] = useState(workspace.closedThroughDate || '');
  const [closedDateReason, setClosedDateReason] = useState('');
  const [closedDateError, setClosedDateError] = useState<string | null>(null);
  const [savingClosedDate, setSavingClosedDate] = useState(false);

  // Mở khóa tạm thời kỳ đã khóa sổ
  const [unlockFromDate, setUnlockFromDate] = useState(
    workspace.closedThroughDate ? `${workspace.closedThroughDate.slice(0, 7)}-01` : '2026-11-01',
  );
  const [unlockThroughDate, setUnlockThroughDate] = useState(
    workspace.closedThroughDate || '2026-11-30',
  );
  const [unlockDurationMin, setUnlockDurationMin] = useState(30);
  const [unlockReason, setUnlockReason] = useState('');
  const [unlockError, setUnlockError] = useState<string | null>(null);
  const [savingUnlock, setSavingUnlock] = useState(false);

  const [tabContracts, setTabContracts] = useState(
    workspace.sheetTabNames?.contracts || 'Danh mục hợp đồng',
  );
  const [tabReceipts, setTabReceipts] = useState(
    workspace.sheetTabNames?.receipts || 'Tiền thực nhận',
  );
  const [tabExpenses, setTabExpenses] = useState(
    workspace.sheetTabNames?.expenses || 'Chi phí',
  );
  const [tabTransactions, setTabTransactions] = useState(
    workspace.sheetTabNames?.transactions || 'Giao dịch thu chi',
  );
  const [tabInvestments, setTabInvestments] = useState(
    workspace.sheetTabNames?.investments || 'Đầu tư tài chính',
  );
  const [tabCommonFundJournal, setTabCommonFundJournal] = useState(
    workspace.sheetTabNames?.commonFundJournal || 'Nhật ký quỹ',
  );

  const [configError, setConfigError] = useState<string | null>(null);
  const [savingConfig, setSavingConfig] = useState(false);

  // Biểu mẫu thêm Email Google được phép truy cập
  const [newEmail, setNewEmail] = useState('');
  const [newName, setNewName] = useState('');
  const [newRole, setNewRole] = useState<'admin' | 'member'>('member');
  const [emailError, setEmailError] = useState<string | null>(null);
  const [savingEmail, setSavingEmail] = useState(false);
  const [confirmRemoveEmailId, setConfirmRemoveEmailId] = useState<string | null>(null);
  const [issueTabFilter, setIssueTabFilter] = useState<'ALL' | RequiredSheetTabKey>('ALL');
  const [issueSeverityFilter, setIssueSeverityFilter] = useState<'ALL' | 'error' | 'warning'>('ALL');
  const [batchStatusFilter, setBatchStatusFilter] = useState<'ALL' | SyncBatchRecord['status']>('ALL');
  const [checkingCapabilities, setCheckingCapabilities] = useState(false);
  const [acknowledgingReviewKey, setAcknowledgingReviewKey] = useState<string | null>(null);
  const [activeAdminTab, setActiveAdminTab] = useState<
    'iam' | 'sources' | 'access' | 'periods' | 'diagnostics'
  >('iam');

  useEffect(() => {
    setLiveSheetUrl(workspace.liveSheetUrl || '');
    setSharedFundSheetUrl(workspace.driveLinks?.shared_fund?.url || '');
    setAccountingSheetUrl(workspace.driveLinks?.accounting?.url || '');
    setContractsSheetUrl(workspace.driveLinks?.department?.url || '');
    setInvestmentSheetUrl(
      workspace.driveLinks?.investment?.url || workspace.driveLinks?.finance?.url || '',
    );
    setAutoSyncEnabled(workspace.autoSyncEnabled ?? true);
    setAutoSyncIntervalSec(workspace.autoSyncIntervalSec ?? 30);
    setRecurringDateConvention(workspace.recurringDateConvention ?? 'last_friday_of_month');
    setClosedThroughDate(workspace.closedThroughDate || '');
    if (workspace.closedThroughDate) {
      setUnlockFromDate(`${workspace.closedThroughDate.slice(0, 7)}-01`);
      setUnlockThroughDate(workspace.closedThroughDate);
    }
    setTabContracts(workspace.sheetTabNames?.contracts || 'Danh mục hợp đồng');
    setTabReceipts(workspace.sheetTabNames?.receipts || 'Tiền thực nhận');
    setTabExpenses(workspace.sheetTabNames?.expenses || 'Chi phí');
    setTabTransactions(workspace.sheetTabNames?.transactions || 'Giao dịch thu chi');
    setTabInvestments(workspace.sheetTabNames?.investments || 'Đầu tư tài chính');
    setTabCommonFundJournal(workspace.sheetTabNames?.commonFundJournal || 'Nhật ký quỹ');
  }, [workspace]);

  if (currentUser.role !== 'admin') {
    return (
      <div className="bg-white rounded-xl border border-[#DCE2F2] p-8 text-center">
        <h1 className="font-editorial text-xl font-semibold text-[#232B78]">
          Khu vực dành riêng cho Quản trị viên
        </h1>
        <p className="mt-2 text-sm text-[#4B5563]">
          Chỉ tài khoản Admin mới có thể thay đổi đường dẫn Google Sheet và danh sách Email Google được phép truy cập.
        </p>
      </div>
    );
  }

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setConfigError(null);

    if (liveSheetUrl.trim() && !parseGoogleSheetUrl(liveSheetUrl)) {
      setConfigError(
        'Đường dẫn Google Sheet cần có dạng https://docs.google.com/spreadsheets/d/<ID>/...',
      );
      return;
    }

    setSavingConfig(true);
    try {
      await saveWorkspaceSettings({
        ...workspace,
        liveSheetUrl: liveSheetUrl.trim(),
        autoSyncEnabled,
        autoSyncIntervalSec,
        recurringDateConvention,
        driveLinks: {
          ...workspace.driveLinks,
          shared_fund: {
            ...workspace.driveLinks.shared_fund,
            label: 'KNA_Quy_chi_chung — Quỹ chung & Nhật ký quỹ',
            url: sharedFundSheetUrl.trim() || KNA_DEFAULT_DRIVE_FOLDER,
          },
          accounting: {
            ...workspace.driveLinks.accounting,
            label: 'KNA_Ke_toan — Sổ Kế toán, Thu chi & Sao kê',
            url: accountingSheetUrl.trim() || KNA_DEFAULT_DRIVE_FOLDER,
          },
          department: {
            ...workspace.driveLinks.department,
            label: 'KNA_hop_dong — Danh mục hợp đồng & Dự án',
            url: contractsSheetUrl.trim() || KNA_DEFAULT_DRIVE_FOLDER,
          },
          investment: {
            ...(workspace.driveLinks.investment ?? workspace.driveLinks.finance),
            label: 'KNA_Dau_tu — Sổ Đầu tư tài chính',
            url: investmentSheetUrl.trim() || KNA_DEFAULT_DRIVE_FOLDER,
          },
        },
        sheetTabNames: {
          contracts: tabContracts.trim() || 'Danh mục hợp đồng',
          receipts: tabReceipts.trim() || 'Tiền thực nhận',
          expenses: tabExpenses.trim() || 'Chi phí',
          transactions: tabTransactions.trim() || 'Giao dịch thu chi',
          investments: tabInvestments.trim() || 'Đầu tư tài chính',
          commonFundJournal: tabCommonFundJournal.trim() || 'Nhật ký quỹ',
        },
      });
    } catch (err) {
      setConfigError(err instanceof Error ? err.message : 'Không thể lưu cấu hình.');
    } finally {
      setSavingConfig(false);
    }
  };

  const handleApplyClosedDateWithAudit = async (e: React.FormEvent) => {
    e.preventDefault();
    setClosedDateError(null);
    let validClosed = '';
    if (closedThroughDate.trim()) {
      const parsed = parseAndValidateCalendarDate(closedThroughDate);
      if (!parsed) {
        setClosedDateError('Ngày khóa sổ không hợp lệ (dùng YYYY-MM-DD hoặc DD/MM/YYYY).');
        return;
      }
      validClosed = parsed;
    }
    setSavingClosedDate(true);
    try {
      await updateClosedThroughDateWithAudit(validClosed, closedDateReason);
      setClosedDateReason('');
    } catch (err) {
      setClosedDateError(err instanceof Error ? err.message : 'Không thể cập nhật mốc khóa sổ.');
    } finally {
      setSavingClosedDate(false);
    }
  };

  const handleOpenUnlockWindow = async (e: React.FormEvent) => {
    e.preventDefault();
    setUnlockError(null);
    setSavingUnlock(true);
    try {
      await openPeriodUnlockWindow({
        fromDate: unlockFromDate.trim(),
        throughDate: unlockThroughDate.trim(),
        durationMinutes: unlockDurationMin,
        reason: unlockReason,
      });
      setUnlockReason('');
    } catch (err) {
      setUnlockError(err instanceof Error ? err.message : 'Không thể mở khóa tạm thời.');
    } finally {
      setSavingUnlock(false);
    }
  };

  const activeUnlockWindow =
    workspace.periodUnlockWindow && Date.now() <= workspace.periodUnlockWindow.expiresAtMs
      ? workspace.periodUnlockWindow
      : null;

  const handleAddEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    setEmailError(null);
    setSavingEmail(true);
    try {
      await upsertAllowedEmail({
        email: newEmail,
        displayName: newName,
        role: newRole,
        active: true,
      });
      setNewEmail('');
      setNewName('');
      setNewRole('member');
    } catch (err) {
      setEmailError(err instanceof Error ? err.message : 'Không thể thêm email.');
    } finally {
      setSavingEmail(false);
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Quản trị hệ thống"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setMode(mode === 'demo' ? 'live' : 'demo')}
              className={`h-9 inline-flex items-center gap-1.5 px-3 text-xs font-medium rounded-[8px] border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                mode === 'demo'
                  ? 'border-[#DF8B42] bg-[#FEF6EE] text-[#9A4A10] hover:bg-[#FDE9D5]'
                  : 'border-[#DCE2F2] bg-white text-[#334155] hover:bg-[#F7F9FC]'
              }`}
              title="Chỉ Quản trị viên có thể bật chế độ dữ liệu mẫu trên website Production"
            >
              <FlaskConical className="w-3.5 h-3.5" />
              {mode === 'demo' ? 'Tắt chế độ Demo (Về dữ liệu thực)' : 'Bật chế độ Demo'}
            </button>
            <a
              href={KNA_DEFAULT_DRIVE_FOLDER}
              target="_blank"
              rel="noopener noreferrer"
              className="h-9 inline-flex items-center gap-1.5 px-3.5 text-xs font-medium rounded-[8px] border border-[#DCE2F2] bg-white text-[#232B78] hover:bg-[#F7F9FC] transition-colors whitespace-nowrap shrink-0"
            >
              Thư mục Drive KNA
              <ExternalLink className="w-3.5 h-3.5 text-[#1577AA]" />
            </a>
          </div>
        }
      />

      <SegmentedTabs
        variant="underline"
        ariaLabel="5 nhóm chức năng quản trị"
        value={activeAdminTab}
        onChange={(next) => setActiveAdminTab(next)}
        items={[
          { id: 'iam', label: 'Thành viên & Phân quyền' },
          { id: 'sources', label: 'Nguồn dữ liệu' },
          { id: 'access', label: 'Danh sách truy cập', count: allowedEmails.length },
          { id: 'periods', label: 'Kỳ kế toán' },
          {
            id: 'diagnostics',
            label: 'Nhật ký đồng bộ',
            count:
              reportAggregate.totalErrorRows + suspectedDuplicates.length > 0
                ? reportAggregate.totalErrorRows + suspectedDuplicates.length
                : undefined,
          },
        ]}
      />

      {activeAdminTab === 'iam' && <SystemAdminIamPanel />}

      {/* NHÓM 1: KẾT NỐI NGUỒN */}
      {activeAdminTab === 'sources' && (
      <section
        id="admin-section-sheet"
        className="scroll-mt-24 bg-white rounded-xl border border-[#DCE2F2] p-5 sm:p-6"
      >
        <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-[#E6EBF7]">
          <div>
            <h2 className="text-sm font-semibold text-[#232B78]">
              Kết nối Google Sheets &amp; Đồng bộ dữ liệu
            </h2>
            <p className="text-xs text-[#475569] mt-0.5">
              Dán đường dẫn file Google Sheets trong thư mục Drive KNA. Hệ thống tự kiểm tra đủ 5 bảng bắt buộc trước khi cập nhật dữ liệu báo cáo.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setActiveAdminTab('diagnostics')}
              className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-[7px] border border-[#DCE2F2] bg-white hover:bg-[#F7F9FC] text-[#232B78] cursor-pointer"
            >
              <History className="w-3.5 h-3.5 text-[#1577AA]" />
              Nhật ký đồng bộ
            </button>
            {!sheetsTokenAvailable && (
              <button
                type="button"
                onClick={signInGoogle}
                className="min-h-[36px] px-3 py-1.5 text-xs font-medium rounded-[7px] border border-[#1577AA] text-[#1577AA] hover:bg-[#EDF7FD] cursor-pointer"
              >
                Kết nối quyền Google Sheets
              </button>
            )}
            <button
              type="button"
              disabled={isSyncingSheet}
              onClick={() => syncLiveGoogleSheetNow(false, 'manual')}
              className="min-h-[36px] inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-[7px] bg-[#1577AA] hover:bg-[#11628E] text-white disabled:opacity-60 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isSyncingSheet ? 'animate-spin' : ''}`} />
              {isSyncingSheet ? 'Đang đồng bộ...' : 'Đồng bộ ngay'}
            </button>
          </div>
        </div>

        <form onSubmit={handleSaveConfig} className="mt-5 space-y-4 text-xs">
          {configError && (
            <div className="p-3 rounded-lg bg-[#FEF2F2] text-[#DC2626] border border-[#DC2626]/30">
              {configError}
            </div>
          )}
          {(lastSyncWarnings.length > 0 || lastSyncError) && (
            <div className="p-3 rounded-lg bg-[#FFFBEB] text-[#92400E] border border-[#D97706]/30 space-y-1.5">
              <p className="font-semibold">
                {lastSyncWarnings.length > 1
                  ? `Cảnh báo đồng bộ gần nhất (${lastSyncWarnings.length} mục):`
                  : 'Ghi chú đồng bộ gần nhất:'}
              </p>
              {lastSyncWarnings.length > 0 ? (
                <ul className="list-disc pl-4 space-y-1 max-h-40 overflow-y-auto">
                  {lastSyncWarnings.slice(0, 12).map((w, idx) => (
                    <li key={`${idx}-${w.slice(0, 24)}`}>{w}</li>
                  ))}
                  {lastSyncWarnings.length > 12 && (
                    <li className="italic">
                      ...và còn {lastSyncWarnings.length - 12} cảnh báo khác.
                    </li>
                  )}
                </ul>
              ) : (
                <p>{lastSyncError}</p>
              )}
            </div>
          )}

          <div>
            <label htmlFor="sheet-url" className="block font-medium text-[#374151] mb-1">
              Đường dẫn file Google Sheet chính (5 bảng lõi — https://docs.google.com/spreadsheets/d/...)
            </label>
            <input
              id="sheet-url"
              type="url"
              value={liveSheetUrl}
              onChange={(e) => setLiveSheetUrl(e.target.value)}
              placeholder="https://docs.google.com/spreadsheets/d/1AbCdEf.../edit"
              className="w-full px-3 py-2 border border-[#DCE2F2] rounded-[7px] font-mono text-xs focus:outline-none focus:border-[#1D95D1]"
            />
          </div>

          <div className="p-4 rounded-lg bg-[#F7F9FC] border border-[#DCE2F2] space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <p className="font-semibold text-[#232B78]">
                  3 file Google Sheets nguồn đã nâng cấp (11 sheet chức năng CFO/CEO)
                </p>
                <p className="text-[11px] text-[#475569] mt-0.5">
                  Dán trực tiếp link 3 file cũ đã bổ sung sheet mới (hoặc giữ cùng 1 file tổng). Bộ đọc cột linh hoạt tự nhận diện tên tab &amp; cột tiếng Việt mà không ảnh hưởng 5 tab lõi.
                </p>
              </div>
              <button
                type="button"
                disabled={isSyncingCfoExtensions}
                onClick={() => syncCfoExtensionsNow(false)}
                className="min-h-[34px] inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium rounded-[7px] border border-[#232B78] text-[#232B78] hover:bg-[#EEF1F9] disabled:opacity-60 cursor-pointer whitespace-nowrap shrink-0"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isSyncingCfoExtensions ? 'animate-spin' : ''}`} />
                {isSyncingCfoExtensions ? 'Đang quét 11 sheet...' : 'Đồng bộ 11 sheet CFO'}
              </button>
            </div>
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
              <div>
                <label htmlFor="sheet-url-shared-fund" className="block text-[11px] font-medium text-[#374151] mb-1">
                  1. File Quỹ chi chung (Bàn giao GD quỹ · Kế hoạch quỹ · Dashboard CFO)
                </label>
                <input
                  id="sheet-url-shared-fund"
                  type="url"
                  value={sharedFundSheetUrl}
                  onChange={(e) => setSharedFundSheetUrl(e.target.value)}
                  placeholder="https://docs.google.com/spreadsheets/d/..."
                  className="w-full px-2.5 py-1.5 border border-[#DCE2F2] bg-white rounded-[7px] font-mono text-xs focus:outline-none focus:border-[#1D95D1]"
                />
                <p className="text-[10px] text-[#64748B] mt-1">
                  File <strong>KNA_Quy_chi_chung</strong> · Ghi chi tiêu Quỹ chung từ Web về tab <strong>{tabCommonFundJournal}</strong>.
                </p>
              </div>
              <div>
                <label htmlFor="sheet-url-accounting" className="block text-[11px] font-medium text-[#374151] mb-1">
                  2. KNA_Ke_toan (Thu chi · Sao kê · Phân bổ · BCTC)
                </label>
                <input
                  id="sheet-url-accounting"
                  type="url"
                  value={accountingSheetUrl}
                  onChange={(e) => setAccountingSheetUrl(e.target.value)}
                  placeholder="https://docs.google.com/spreadsheets/d/..."
                  className="w-full px-2.5 py-1.5 border border-[#DCE2F2] bg-white rounded-[7px] font-mono text-xs focus:outline-none focus:border-[#1D95D1]"
                />
                <p className="text-[10px] text-[#64748B] mt-1">
                  Luồng đọc 100% READ-ONLY — bảo toàn nguyên vẹn sổ Kế toán gốc.
                </p>
              </div>
              <div>
                <label htmlFor="sheet-url-contracts" className="block text-[11px] font-medium text-[#374151] mb-1">
                  3. KNA_hop_dong (Danh mục hợp đồng · Kế hoạch thu)
                </label>
                <input
                  id="sheet-url-contracts"
                  type="url"
                  value={contractsSheetUrl}
                  onChange={(e) => setContractsSheetUrl(e.target.value)}
                  placeholder="https://docs.google.com/spreadsheets/d/..."
                  className="w-full px-2.5 py-1.5 border border-[#DCE2F2] bg-white rounded-[7px] font-mono text-xs focus:outline-none focus:border-[#1D95D1]"
                />
                <p className="text-[10px] text-[#64748B] mt-1">
                  Luồng đọc 100% READ-ONLY — nguồn chuẩn cho Hợp đồng &amp; Dự báo thu.
                </p>
              </div>
              <div>
                <label htmlFor="sheet-url-investment" className="block text-[11px] font-medium text-[#374151] mb-1">
                  4. KNA_Dau_tu (Sổ Đầu tư tài chính — ghi giao dịch từ Web)
                </label>
                <input
                  id="sheet-url-investment"
                  type="url"
                  value={investmentSheetUrl}
                  onChange={(e) => setInvestmentSheetUrl(e.target.value)}
                  placeholder="https://docs.google.com/spreadsheets/d/..."
                  className="w-full px-2.5 py-1.5 border border-[#DCE2F2] bg-white rounded-[7px] font-mono text-xs focus:outline-none focus:border-[#1D95D1]"
                />
                <p className="text-[10px] text-[#64748B] mt-1">
                  Admin dán trực tiếp URL file <strong>KNA_Dau_tu</strong> (không hardcode Spreadsheet ID).
                </p>
              </div>
            </div>
            <div className="rounded-lg border border-[#BAE6FD] bg-[#EDF7FD]/70 px-3.5 py-2.5 text-[11px] text-[#1E3A5F]">
              <strong>Phân tách vai trò dữ liệu:</strong> Google Sheets là sổ tài chính gốc (4 file do Admin dán URL); Firestore lưu tài khoản, phân quyền theo tab, công việc dự án, tiến độ, phê duyệt và nhật ký kiểm toán.
            </div>
            <div className="pt-2 border-t border-[#E6EBF7]">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#475569] mb-2">
                <span>
                  Trạng thái nhận diện 11 sheet chức năng:{' '}
                  <strong className="text-[#232B78] tabular-nums">
                    {cfoAnalytics.tabStatusSummary.detectedTabsCount}/{cfoAnalytics.tabStatusSummary.totalExpectedTabs} sheet
                  </strong>
                </span>
                <span>
                  {cfoAnalytics.tabStatusSummary.mode === 'demo'
                    ? 'Chế độ dữ liệu mẫu đầy đủ 3 file'
                    : cfoAnalytics.tabStatusSummary.mode === 'live_detected'
                      ? 'Đã nhận diện đầy đủ nguồn thực'
                      : cfoAnalytics.tabStatusSummary.mode === 'live_partial'
                        ? 'Đã nhận diện một phần tab mới'
                        : 'Chưa gắn link 3 file nâng cấp (đang dùng chỉ số suy ra từ 5 tab lõi)'}
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                {cfoAnalytics.tabStatusSummary.detectedTabs.map((t) => (
                  <div
                    key={t.tabKey}
                    className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded bg-white border border-[#E6EBF7] text-[11px]"
                  >
                    <span className="truncate text-[#1F2937] font-medium" title={t.expectedName}>
                      {t.expectedName}
                    </span>
                    <span
                      className={`shrink-0 font-mono tabular-nums ${
                        t.detected ? 'text-[#15803D]' : 'text-[#6B7280]'
                      }`}
                    >
                      {t.detected ? `${t.rowCount} dòng` : 'Chưa thấy'}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <label className="flex items-start gap-2.5 p-3 rounded-lg bg-[#F7F9FC] border border-[#DCE2F2] cursor-pointer">
              <input
                type="checkbox"
                checked={autoSyncEnabled}
                onChange={(e) => setAutoSyncEnabled(e.target.checked)}
                className="accent-[#1D95D1] w-4 h-4 mt-0.5 shrink-0"
              />
              <span>
                <span className="block font-medium text-[#232B78]">
                  {serverSyncCapabilities?.serverSchedulerConfigured
                    ? 'Kích hoạt cập nhật định kỳ qua đầu mối máy chủ'
                    : 'Cập nhật định kỳ khi ứng dụng đang hoạt động'}
                </span>
                <span className="block text-[11px] text-[#6B7280] mt-0.5 leading-snug">
                  Chỉ chạy khi tab đang hiển thị; có khóa chống chạy trùng giữa các tab, giãn retry tăng dần khi lỗi mạng và tự dừng nếu lỗi quyền đọc Sheet.
                </span>
              </span>
            </label>

            <div>
              <label htmlFor="sync-interval" className="block font-medium text-[#374151] mb-1">
                Chu kỳ tự đồng bộ
              </label>
              <select
                id="sync-interval"
                value={autoSyncIntervalSec}
                onChange={(e) => setAutoSyncIntervalSec(Number(e.target.value))}
                className="w-full px-3 py-2 border border-[#DCE2F2] rounded-[7px] bg-white focus:outline-none focus:border-[#1D95D1]"
              >
                <option value={15}>Mỗi 15 giây</option>
                <option value={30}>Mỗi 30 giây (Khuyên dùng)</option>
                <option value={60}>Mỗi 60 giây</option>
                <option value={120}>Mỗi 2 phút</option>
              </select>
            </div>

            <div>
              <label htmlFor="recurring-date-conv" className="block font-medium text-[#374151] mb-1">
                Quy ước cộng tháng ngày định kỳ
              </label>
              <select
                id="recurring-date-conv"
                value={recurringDateConvention}
                onChange={(e) =>
                  setRecurringDateConvention(e.target.value as RecurringDateConvention)
                }
                className="w-full px-3 py-2 border border-[#DCE2F2] rounded-[7px] bg-white focus:outline-none focus:border-[#1D95D1]"
              >
                <option value="last_friday_of_month">
                  Thứ Sáu cuối cùng mỗi tháng (Mặc định KNA)
                </option>
                <option value="end_of_month_clamp">
                  Chốt ngày cuối tháng không tràn ngày
                </option>
              </select>
              <p className="text-[11px] text-[#6B7280] mt-1 font-mono">
                VD 31/01/2027 +1T →{' '}
                <strong className="text-[#232B78]">
                  {formatDateVN(addMonthsISO('2027-01-31', 1, recurringDateConvention))}
                </strong>
                , +2T →{' '}
                <strong className="text-[#232B78]">
                  {formatDateVN(addMonthsISO('2027-01-31', 2, recurringDateConvention))}
                </strong>
              </p>
            </div>
          </div>

          <div className="pt-2">
            <p className="font-medium text-[#374151] mb-2">
              Ánh xạ tên các Tab trong Google Sheet KNA (hệ thống cũng tự nhận diện gần đúng)
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
              <div>
                <label className="block text-[11px] text-[#6B7280] mb-1">Tab Hợp đồng</label>
                <input
                  type="text"
                  value={tabContracts}
                  onChange={(e) => setTabContracts(e.target.value)}
                  className="w-full px-2.5 py-1.5 border border-[#DCE2F2] rounded-[7px] focus:outline-none focus:border-[#1D95D1]"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#6B7280] mb-1">Tab Tiền thực nhận</label>
                <input
                  type="text"
                  value={tabReceipts}
                  onChange={(e) => setTabReceipts(e.target.value)}
                  className="w-full px-2.5 py-1.5 border border-[#DCE2F2] rounded-[7px] focus:outline-none focus:border-[#1D95D1]"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#6B7280] mb-1">Tab Chi phí</label>
                <input
                  type="text"
                  value={tabExpenses}
                  onChange={(e) => setTabExpenses(e.target.value)}
                  className="w-full px-2.5 py-1.5 border border-[#DCE2F2] rounded-[7px] focus:outline-none focus:border-[#1D95D1]"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#6B7280] mb-1">Tab Nhật ký quỹ</label>
                <input
                  type="text"
                  value={tabCommonFundJournal}
                  onChange={(e) => setTabCommonFundJournal(e.target.value)}
                  className="w-full px-2.5 py-1.5 border border-[#DCE2F2] rounded-[7px] focus:outline-none focus:border-[#1D95D1]"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#6B7280] mb-1">Tab Giao dịch</label>
                <input
                  type="text"
                  value={tabTransactions}
                  onChange={(e) => setTabTransactions(e.target.value)}
                  className="w-full px-2.5 py-1.5 border border-[#DCE2F2] rounded-[7px] focus:outline-none focus:border-[#1D95D1]"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#6B7280] mb-1">Tab Đầu tư (KNA_Dau_tu)</label>
                <input
                  type="text"
                  value={tabInvestments}
                  onChange={(e) => setTabInvestments(e.target.value)}
                  className="w-full px-2.5 py-1.5 border border-[#DCE2F2] rounded-[7px] focus:outline-none focus:border-[#1D95D1]"
                />
              </div>
            </div>
          </div>

          <div className="pt-2 flex justify-end">
            <button
              type="submit"
              disabled={savingConfig}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-[7px] bg-[#232B78] hover:bg-[#2D3791] text-white font-medium disabled:opacity-60 cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              {savingConfig ? 'Đang lưu...' : 'Lưu cấu hình Sheet & Ngày định kỳ'}
            </button>
          </div>
        </form>
      </section>
      )}

      {/* Phần 1.2: Quản trị nguồn sửa dữ liệu (Sheet vs Web), Liên kết từng tab & Hàng đợi rà soát sau đồng bộ */}
      {activeAdminTab === 'sources' && (() => {
        const sheetBaseUrl = workspace.liveSheetUrl || workspace.masterSheetUrl;
        const tabQuickLinks: Array<{
          key: RequiredSheetTabKey;
          label: string;
          tabName: string;
        }> = [
          { key: 'contracts', label: 'Hợp đồng & Lịch thu', tabName: tabContracts },
          { key: 'receipts', label: 'Tiền thực nhận (Phân bổ)', tabName: tabReceipts },
          { key: 'expenses', label: 'Chi phí', tabName: tabExpenses },
          { key: 'transactions', label: 'Giao dịch thu chi', tabName: tabTransactions },
          { key: 'investments', label: 'Đầu tư tài chính', tabName: tabInvestments },
        ];

        const reviewQueue: Array<{
          key: string;
          recordType: 'transaction' | 'investment';
          recordId: string;
          tabKey: RequiredSheetTabKey;
          codeLabel: string;
          entityId: string;
          summary: string;
          detectedAt?: string;
        }> = [
          ...transactions
            .filter((t) => Boolean(t.syncReviewRequired))
            .map((t) => ({
              key: `transaction:${t.id}`,
              recordType: 'transaction' as const,
              recordId: t.id,
              tabKey: 'transactions' as const,
              codeLabel: `${t.knaRowId || t.id} · ${formatDateVN(t.date)}`,
              entityId: t.entityId,
              summary:
                t.syncReviewSummary ||
                'Sổ gốc Google Sheet thay đổi trên giao dịch đã có xác nhận/bổ sung từ Web.',
              detectedAt: t.syncReviewDetectedAt,
            })),
          ...investments
            .filter((i) => Boolean(i.syncReviewRequired))
            .map((i) => ({
              key: `investment:${i.id}`,
              recordType: 'investment' as const,
              recordId: i.id,
              tabKey: 'investments' as const,
              codeLabel: `${i.code} · ${i.name}`,
              entityId: i.entityId,
              summary:
                i.syncReviewSummary ||
                'Sổ gốc Google Sheet thay đổi trên vị thế đầu tư đã có chính sách vận hành từ Web.',
              detectedAt: i.syncReviewDetectedAt,
            })),
        ].sort((a, b) => (b.detectedAt || '').localeCompare(a.detectedAt || ''));

        return (
          <section className="bg-white rounded-xl border border-[#DCE2F2] p-6 space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-[#E6EBF7]">
              <div>
                <h2 className="text-sm font-semibold text-[#232B78]">
                  Thống nhất nguồn sửa dữ liệu (Sheet giữ sổ gốc · Web giữ phần bổ sung)
                </h2>
                <p className="text-xs text-[#6B7280] mt-1">
                  Toàn bộ dữ liệu sổ cái tài chính được nhập và sửa trực tiếp tại đúng tab nguồn trên Google Sheet. Phần bổ sung vận hành trên Web luôn được bảo toàn khi đồng bộ và gắn cờ rà soát nếu phát hiện thay đổi trên sổ gốc.
                </p>
              </div>
              <span
                className={`text-xs font-semibold ${
                  reviewQueue.length > 0 ? 'text-[#B45309]' : 'text-[#1577AA]'
                }`}
              >
                {reviewQueue.length > 0
                  ? `${reviewQueue.length} dòng chờ rà soát sau đồng bộ`
                  : '0 dòng chờ rà soát'}
              </span>
            </div>

            {/* Liên kết mở thẳng 5 tab nguồn Google Sheet kèm trạng thái #gid */}
            <div className="space-y-2">
              <h3 className="text-xs font-semibold text-[#232B78]">
                1. Liên kết mở đúng tab nguồn trên Google Sheet (tự động định vị #gid khi đồng bộ)
              </h3>
              <div className="overflow-x-auto border border-[#DCE2F2] rounded-lg">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="bg-[#F7F9FC] border-b border-[#DCE2F2] text-[#4B5563]">
                      <th className="px-3.5 py-2 text-left font-medium">Phân hệ</th>
                      <th className="px-3 py-2 text-left font-medium">Tên tab nguồn</th>
                      <th className="px-3 py-2 text-left font-medium">Trạng thái định vị #gid</th>
                      <th className="px-3.5 py-2 text-right font-medium">Mở sửa sổ gốc</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E6EBF7]">
                    {tabQuickLinks.map((item) => {
                      const link = resolveExternalSourceLinkMeta({
                        sheetUrl: sheetBaseUrl,
                        tabKey: item.key,
                        tabName: item.tabName,
                        tabGids: workspace.sheetTabGids,
                        fallbackDriveUrl: KNA_DEFAULT_DRIVE_FOLDER,
                        userRole: currentUser.role,
                      });
                      return (
                        <tr key={item.key} className="hover:bg-[#F7F9FC]">
                          <td className="px-3.5 py-2 font-medium text-[#232B78]">{item.label}</td>
                          <td className="px-3 py-2 text-[#334155]">{item.tabName}</td>
                          <td className="px-3 py-2 text-xs">
                            {link.isExactTab ? (
                              <span className="text-[#1577AA] font-semibold">
                                Đã liên kết đúng tab
                              </span>
                            ) : link.kind === 'spreadsheet' ? (
                              <span className="text-[#475569]">
                                Mở bảng tính (chờ đồng bộ nhận vị trí tab)
                              </span>
                            ) : link.kind === 'drive_folder' ? (
                              <span className="text-[#7C3F12]">
                                Chỉ có thư mục Drive (chưa dán link bảng tính)
                              </span>
                            ) : (
                              <span className="text-[#64748B]">Chưa cấu hình nguồn</span>
                            )}
                          </td>
                          <td className="px-3.5 py-2 text-right">
                            {link.url ? (
                              <a
                                href={link.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                title={link.helperNote}
                                className="inline-flex items-center gap-1 font-medium text-[#1577AA] hover:underline"
                              >
                                {link.label}
                                <ExternalLink className="w-3 h-3" />
                              </a>
                            ) : (
                              <span className="text-[#64748B]">{link.label}</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Hàng đợi rà soát thay đổi sau đồng bộ (giao dịch + đầu tư) */}
            <div className="space-y-2">
              <h3 className="text-xs font-semibold text-[#232B78] flex items-center gap-1.5">
                <AlertTriangle
                  className={`w-3.5 h-3.5 ${
                    reviewQueue.length > 0 ? 'text-[#D97706]' : 'text-[#1577AA]'
                  }`}
                />
                2. Hàng đợi rà soát thay đổi trên dòng đã có xác nhận / bổ sung từ Web ({reviewQueue.length})
              </h3>
              {reviewQueue.length === 0 ? (
                <div className="p-3.5 rounded-lg bg-[#EDF7FD] border border-[#1D95D1]/25 text-xs text-[#232B78] flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-[#1577AA] shrink-0" />
                  <span>
                    Không có bản ghi nào đang chờ rà soát sau đồng bộ. Mọi xác nhận đối chiếu và chính sách bổ sung trên Web đều đang khớp ổn định.
                  </span>
                </div>
              ) : (
                <div className="overflow-x-auto border border-[#D97706]/35 rounded-lg">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="bg-[#FFFBEB] border-b border-[#D97706]/25 text-[#92400E]">
                        <th className="px-3.5 py-2 text-left font-medium">Loại &amp; Bản ghi</th>
                        <th className="px-3 py-2 text-left font-medium">Phát hiện lúc</th>
                        <th className="px-3 py-2 text-left font-medium">Nội dung thay đổi từ Google Sheet (đã giữ phần Web)</th>
                        <th className="px-3.5 py-2 text-right font-medium">Thao tác</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E6EBF7] bg-white">
                      {reviewQueue.map((item) => {
                        const tabLink = resolveExternalSourceLinkMeta({
                          sheetUrl: sheetBaseUrl,
                          tabKey: item.tabKey,
                          tabGids: workspace.sheetTabGids,
                          fallbackDriveUrl: KNA_DEFAULT_DRIVE_FOLDER,
                          userRole: currentUser.role,
                        });
                        return (
                          <tr key={item.key} className="hover:bg-[#FFFBEB]/40 align-top">
                            <td className="px-3.5 py-2.5">
                              <p className="font-semibold text-[#232B78]">
                                {item.recordType === 'transaction' ? 'Giao dịch thu chi' : 'Đầu tư tài chính'}
                              </p>
                              <p className="font-mono text-[11px] text-[#4B5563] mt-0.5">
                                {item.codeLabel} · {item.entityId}
                              </p>
                            </td>
                            <td className="px-3 py-2.5 font-mono text-[11px] text-[#6B7280] whitespace-nowrap">
                              {formatDateTimeVN(item.detectedAt)}
                            </td>
                            <td className="px-3 py-2.5 text-[#111827] max-w-md leading-relaxed">
                              {item.summary}
                            </td>
                            <td className="px-3.5 py-2.5 text-right whitespace-nowrap space-y-1.5">
                              <div className="flex flex-col items-end gap-1.5">
                                {tabLink.url && (
                                  <a
                                    href={tabLink.url}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    title={tabLink.helperNote}
                                    className="inline-flex items-center gap-1 text-[11px] font-medium text-[#1577AA] hover:underline"
                                  >
                                    {tabLink.label}
                                    <ExternalLink className="w-3 h-3" />
                                  </a>
                                )}
                                <button
                                  type="button"
                                  disabled={acknowledgingReviewKey === item.key}
                                  onClick={async () => {
                                    setAcknowledgingReviewKey(item.key);
                                    try {
                                      await acknowledgeSyncReview({
                                        recordType: item.recordType,
                                        recordId: item.recordId,
                                      });
                                    } finally {
                                      setAcknowledgingReviewKey(null);
                                    }
                                  }}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#232B78] hover:bg-[#2D3791] text-white text-[11px] font-medium disabled:opacity-50 cursor-pointer"
                                >
                                  <CheckCircle2 className="w-3 h-3" />
                                  {acknowledgingReviewKey === item.key ? 'Đang xử lý...' : 'Xác nhận đã rà soát'}
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Ma trận phân định quyền ưu tiên dữ liệu (Google Sheet vs Web) */}
            <div className="space-y-2">
              <h3 className="text-xs font-semibold text-[#232B78]">
                3. Quy tắc ưu tiên &amp; chống ghi đè âm thầm khi đồng bộ
              </h3>
              <div className="overflow-x-auto border border-[#DCE2F2] rounded-lg">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="bg-[#F7F9FC] border-b border-[#DCE2F2] text-[#4B5563]">
                      <th className="px-3.5 py-2 text-left font-medium">Phân hệ</th>
                      <th className="px-3 py-2 text-left font-medium">Sổ gốc do Google Sheet quản lý</th>
                      <th className="px-3 py-2 text-left font-medium">Phần bổ sung do Web giữ lại</th>
                      <th className="px-3.5 py-2 text-left font-medium">Khi đồng bộ phát hiện Sheet đổi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E6EBF7] text-[#111827]">
                    {DATA_EDIT_GOVERNANCE_RULES.map((rule) => (
                      <tr key={rule.id} className="align-top hover:bg-[#F7F9FC]">
                        <td className="px-3.5 py-2.5 font-semibold text-[#232B78] whitespace-nowrap">
                          {rule.domainLabel}
                        </td>
                        <td className="px-3 py-2.5 text-[#374151]">{rule.sheetOwnedFields}</td>
                        <td className="px-3 py-2.5 text-[#232B78]">{rule.webOwnedFields}</td>
                        <td className="px-3.5 py-2.5 text-[#4B5563]">{rule.syncConflictPolicy}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </section>
        );
      })()}

      {/* NHÓM 3: KỲ KẾ TOÁN — Kiểm soát kỳ đã khóa sổ, Mở khóa tạm thời & Nhật ký kiểm toán */}
      {activeAdminTab === 'periods' && (
      <section
        id="admin-section-close"
        className="scroll-mt-24 bg-white rounded-xl border border-[#DCE2F2] p-5 sm:p-6 space-y-5"
      >
        <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-[#E6EBF7]">
          <div>
            <h2 className="text-sm font-semibold text-[#232B78] flex items-center gap-2">
              <Lock className="w-4 h-4 text-[#232B78]" />
              Kiểm soát khóa sổ kỳ, Mở khóa tạm thời &amp; Nhật ký kiểm toán (Audit Log)
            </h2>
            <p className="text-xs text-[#6B7280] mt-1">
              Mọi thay đổi mốc khóa sổ, mở khóa tạm thời hoặc bút toán điều chỉnh đều bắt buộc lý do rõ ràng (≥ 10 ký tự) và được lưu vào nhật ký kiểm toán bất biến (<span className="font-mono">audit_logs</span>). Không cho phép sửa âm thầm kỳ đã khóa.
            </p>
          </div>
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-[#EEF1F9] text-[#232B78] text-xs font-mono font-semibold">
            <Calendar className="w-3.5 h-3.5" />
            Đang khóa đến: {workspace.closedThroughDate ? formatDateVN(workspace.closedThroughDate) : 'Chưa khóa'}
          </span>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 text-xs">
          {/* Cột trái: Thay đổi mốc khóa sổ (kèm lý do) */}
          <form
            onSubmit={handleApplyClosedDateWithAudit}
            className="p-4 rounded-xl border border-[#DCE2F2] bg-[#F7F9FC]/60 space-y-3"
          >
            <h3 className="font-semibold text-[#232B78]">1. Cập nhật mốc ngày khóa sổ kế toán</h3>
            {closedDateError && (
              <p className="p-2.5 rounded bg-[#FEF2F2] text-[#DC2626] border border-[#DC2626]/20">
                {closedDateError}
              </p>
            )}
            <div>
              <label htmlFor="audit-closed-date" className="block font-medium text-[#374151] mb-1">
                Ngày khóa sổ mới (YYYY-MM-DD, để trống để gỡ khóa)
              </label>
              <input
                id="audit-closed-date"
                type="text"
                value={closedThroughDate}
                onChange={(e) => setClosedThroughDate(e.target.value)}
                placeholder="2026-11-30"
                className="w-full px-3 py-2 border border-[#DCE2F2] rounded-[7px] bg-white font-mono focus:outline-none focus:border-[#1D95D1]"
              />
            </div>
            <div>
              <label htmlFor="audit-closed-reason" className="block font-medium text-[#374151] mb-1">
                Lý do khóa / điều chỉnh mốc khóa sổ (bắt buộc ≥ 10 ký tự) *
              </label>
              <textarea
                id="audit-closed-reason"
                rows={2}
                value={closedDateReason}
                onChange={(e) => setClosedDateReason(e.target.value)}
                placeholder="VD: Hoàn tất đối chiếu sao kê ngân hàng và chốt báo cáo tháng 12/2026..."
                className="w-full px-3 py-2 border border-[#DCE2F2] rounded-[7px] bg-white focus:outline-none focus:border-[#1D95D1]"
                required
              />
            </div>
            <button
              type="submit"
              disabled={savingClosedDate}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[7px] bg-[#232B78] hover:bg-[#2D3791] text-white font-medium disabled:opacity-60 cursor-pointer"
            >
              <Lock className="w-3.5 h-3.5" />
              {savingClosedDate ? 'Đang ghi nhận...' : 'Cập nhật mốc khóa sổ & Ghi Audit Log'}
            </button>
          </form>

          {/* Cột phải: Mở khóa tạm thời có thời hạn */}
          <div className="p-4 rounded-xl border border-[#DCE2F2] bg-[#F7F9FC]/60 space-y-3">
            <h3 className="font-semibold text-[#232B78]">2. Mở khóa tạm thời có thời hạn (cho Admin)</h3>
            {activeUnlockWindow ? (
              <div className="p-3.5 rounded-lg bg-[#FEF2F2] border border-[#DC2626]/30 space-y-2">
                <p className="font-semibold text-[#991B1B] flex items-center gap-1.5">
                  <LockOpen className="w-4 h-4" />
                  Đang mở khóa tạm thời: {formatDateVN(activeUnlockWindow.unlockedFromDate)} →{' '}
                  {formatDateVN(activeUnlockWindow.unlockedThroughDate)}
                </p>
                <p className="text-[#7F1D1D]">
                  Lý do: <strong>{activeUnlockWindow.reason}</strong>
                </p>
                <p className="text-[11px] text-[#7F1D1D] font-mono">
                  Hết hạn tự động lúc: {new Date(activeUnlockWindow.expiresAt).toLocaleString('vi-VN')} · Người mở: {activeUnlockWindow.unlockedByEmail}
                </p>
                <button
                  type="button"
                  onClick={() => closePeriodUnlockWindow()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[7px] bg-[#DC2626] hover:bg-[#B91C1C] text-white font-medium cursor-pointer"
                >
                  <Lock className="w-3.5 h-3.5" />
                  Đóng cửa sổ mở khóa &amp; Khóa lại ngay
                </button>
              </div>
            ) : (
              <form onSubmit={handleOpenUnlockWindow} className="space-y-3">
                {unlockError && (
                  <p className="p-2.5 rounded bg-[#FEF2F2] text-[#DC2626] border border-[#DC2626]/20">
                    {unlockError}
                  </p>
                )}
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="block font-medium text-[#374151] mb-1">Từ ngày</label>
                    <input
                      type="date"
                      value={unlockFromDate}
                      onChange={(e) => setUnlockFromDate(e.target.value)}
                      className="w-full px-2.5 py-1.5 border border-[#DCE2F2] rounded-[7px] bg-white font-mono"
                      required
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-[#374151] mb-1">Đến ngày</label>
                    <input
                      type="date"
                      value={unlockThroughDate}
                      onChange={(e) => setUnlockThroughDate(e.target.value)}
                      className="w-full px-2.5 py-1.5 border border-[#DCE2F2] rounded-[7px] bg-white font-mono"
                      required
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-[#374151] mb-1">Thời hạn</label>
                    <select
                      value={unlockDurationMin}
                      onChange={(e) => setUnlockDurationMin(Number(e.target.value))}
                      className="w-full px-2.5 py-1.5 border border-[#DCE2F2] rounded-[7px] bg-white"
                    >
                      <option value={15}>15 phút</option>
                      <option value={30}>30 phút</option>
                      <option value={60}>60 phút</option>
                    </select>
                  </div>
                </div>
                <div>
                  <label className="block font-medium text-[#374151] mb-1">
                    Lý do mở khóa tạm thời (bắt buộc ≥ 10 ký tự) *
                  </label>
                  <textarea
                    rows={2}
                    value={unlockReason}
                    onChange={(e) => setUnlockReason(e.target.value)}
                    placeholder="VD: Rà soát chứng từ đối chiếu sao kê giấy đợt kiểm toán nội bộ tháng 11..."
                    className="w-full px-3 py-2 border border-[#DCE2F2] rounded-[7px] bg-white focus:outline-none focus:border-[#DC2626]"
                    required
                  />
                </div>
                <button
                  type="submit"
                  disabled={savingUnlock || !workspace.closedThroughDate}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[7px] bg-[#DC2626] hover:bg-[#B91C1C] text-white font-medium disabled:opacity-50 cursor-pointer"
                >
                  <LockOpen className="w-3.5 h-3.5" />
                  {savingUnlock ? 'Đang mở khóa...' : 'Mở khóa tạm thời (Có Audit Log)'}
                </button>
              </form>
            )}
          </div>
        </div>

        {/* Bảng Nhật ký kiểm toán bất biến */}
        <div className="space-y-2">
          <h3 className="text-xs font-semibold text-[#232B78] flex items-center gap-1.5">
            <History className="w-3.5 h-3.5 text-[#1577AA]" />
            Nhật ký kiểm toán khóa sổ &amp; điều chỉnh ({auditLogs.length} bản ghi bất biến)
          </h3>
          {auditLogs.length === 0 ? (
            <p className="text-xs text-[#6B7280] py-3">Chưa có bản ghi kiểm toán nào.</p>
          ) : (
            <div className="overflow-x-auto border border-[#DCE2F2] rounded-lg">
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-[#F7F9FC] border-b border-[#DCE2F2] text-[#4B5563]">
                    <th className="px-3.5 py-2 text-left font-medium">Thời gian</th>
                    <th className="px-3 py-2 text-left font-medium">Hành động</th>
                    <th className="px-3 py-2 text-left font-medium">Người thực hiện</th>
                    <th className="px-3 py-2 text-left font-medium">Lý do bắt buộc</th>
                    <th className="px-3.5 py-2 text-left font-medium">Thay đổi (Trước → Sau)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E6EBF7]">
                  {auditLogs.slice(0, 30).map((log) => {
                    const meta = AUDIT_ACTION_LABELS[log.action] || {
                      label: log.action,
                      toneClass: 'bg-[#F1F5F9] text-[#374151]',
                    };
                    return (
                      <tr key={log.id} className="hover:bg-[#F7F9FC]">
                        <td className="px-3.5 py-2 font-mono text-[11px] text-[#4B5563] whitespace-nowrap">
                          {formatDateTimeVN(log.createdAt)}
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap">
                          <span className={`px-2 py-0.5 rounded font-semibold text-[11px] ${meta.toneClass}`}>
                            {meta.label}
                          </span>
                        </td>
                        <td className="px-3 py-2">
                          <p className="font-medium text-[#232B78]">{log.actorName}</p>
                          <p className="text-[11px] font-mono text-[#6B7280]">{log.actorEmail}</p>
                        </td>
                        <td className="px-3 py-2 text-[#111827] max-w-xs">{log.reason}</td>
                        <td className="px-3.5 py-2 text-[11px] text-[#4B5563] max-w-sm">
                          {log.summary && <p className="text-[#232B78] font-medium">{log.summary}</p>}
                          {log.beforeSnapshot && <p>Trước: {log.beforeSnapshot}</p>}
                          {log.afterSnapshot && <p className="text-[#1577AA]">Sau: {log.afterSnapshot}</p>}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>
      )}

      {/* NHÓM 4: NHẬT KÝ & CHẨN ĐOÁN — 4 chỉ số đồng bộ & Hạ tầng kỹ thuật (thu gọn phần kỹ thuật chuyên sâu) */}
      {activeAdminTab === 'diagnostics' && (
      <section className="bg-white rounded-xl border border-[#DCE2F2] p-5 sm:p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-[#E6EBF7]">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Server className="w-4 h-4 text-[#232B78]" />
              <h2 className="text-sm font-semibold text-[#232B78]">
                Đầu mối đồng bộ máy chủ, 4 chỉ số vận hành &amp; Phần tích hợp còn thiếu
              </h2>
            </div>
            <p className="text-xs text-[#6B7280] mt-1">
              Phân biệt rõ lần thử đồng bộ, lần thành công, phiên bản dữ liệu đang công bố và trạng thái hạ tầng máy chủ. Không đưa Service Account, private key hoặc secret vào trình duyệt.
            </p>
          </div>
          <button
            type="button"
            disabled={checkingCapabilities}
            onClick={async () => {
              setCheckingCapabilities(true);
              try {
                await refreshServerSyncCapabilities();
              } finally {
                setCheckingCapabilities(false);
              }
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-[7px] border border-[#DCE2F2] bg-white hover:bg-[#F7F9FC] text-[#232B78] disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-[#1577AA] ${checkingCapabilities ? 'animate-spin' : ''}`} />
            Kiểm tra lại máy chủ
          </button>
        </div>

        {/* 4 chỉ số đồng bộ bắt buộc */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <div className="p-3.5 rounded-lg bg-[#F7F9FC] border border-[#DCE2F2] space-y-1">
            <p className="text-[#6B7280] flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-[#4B5563]" />
              1. Lần thử đồng bộ gần nhất
            </p>
            <p className="font-mono tabular-nums font-semibold text-[#232B78]">
              {formatDateTimeVN(syncIndicators.lastAttemptAt)}
            </p>
            <p className="text-[11px] text-[#4B5563]">
              Kết quả: <strong>{syncIndicators.lastAttemptLabel}</strong>
              {syncState?.lastAttemptTrigger ? ` · ${TRIGGER_LABELS[syncState.lastAttemptTrigger]}` : ''}
            </p>
          </div>

          <div className="p-3.5 rounded-lg bg-[#F7F9FC] border border-[#DCE2F2] space-y-1">
            <p className="text-[#6B7280]">2. Lần đồng bộ thành công gần nhất</p>
            <p className="font-mono tabular-nums font-semibold text-[#1577AA]">
              {formatDateTimeVN(syncIndicators.lastSuccessAt)}
            </p>
            <p className="text-[11px] text-[#4B5563]">
              {syncState?.lastSuccessBatchId
                ? `Lô: ${syncState.lastSuccessBatchId}`
                : 'Chỉ cập nhật khi toàn bộ 5 tab & ghi dữ liệu đạt chuẩn'}
            </p>
          </div>

          <div className="p-3.5 rounded-lg bg-[#F7F9FC] border border-[#DCE2F2] space-y-1">
            <p className="text-[#6B7280]">3. Phiên bản dữ liệu đang hiển thị</p>
            <p className="text-base font-bold font-mono tabular-nums text-[#232B78]">
              v{syncIndicators.publishedVersion}
            </p>
            <p className="text-[11px] text-[#4B5563]">
              {syncState?.status === 'running'
                ? `Đang chạy lô v${syncState.inProgressTargetVersion ?? syncIndicators.publishedVersion + 1} (chưa công bố)`
                : 'Chỉ tăng nguyên tử khi công bố snapshot hoàn chỉnh'}
            </p>
          </div>

          <div className="p-3.5 rounded-lg bg-[#F7F9FC] border border-[#DCE2F2] space-y-1">
            <p className="text-[#6B7280]">4. Trạng thái đầy đủ / thiếu / lỗi</p>
            <p
              className={`font-semibold text-sm ${
                syncIndicators.completenessStatus === 'complete'
                  ? 'text-[#1577AA]'
                  : syncIndicators.completenessStatus === 'incomplete'
                    ? 'text-[#B45309]'
                    : syncIndicators.completenessStatus === 'error'
                      ? 'text-[#DC2626]'
                      : 'text-[#6B7280]'
              }`}
            >
              {syncIndicators.completenessLabel}
            </p>
            <p className="text-[11px] text-[#4B5563]">
              {syncIndicators.pausedDueToAuthError
                ? 'Đang tạm dừng tự đồng bộ do lỗi quyền đọc Sheet'
                : syncIndicators.consecutiveFailures > 0
                  ? `Lỗi liên tiếp: ${syncIndicators.consecutiveFailures} · Thử lại lúc ${
                      nextScheduledPollAt
                        ? new Date(nextScheduledPollAt).toLocaleTimeString('vi-VN')
                        : 'đang chờ'
                    }`
                  : 'Không có lỗi liên tiếp'}
            </p>
          </div>
        </div>

        {/* Trạng thái khóa lease / retry backoff / lỗi quyền nếu đang kích hoạt */}
        {mode === 'live' &&
          (syncIndicators.pausedDueToAuthError ||
            syncIndicators.consecutiveFailures > 0 ||
            syncState?.status === 'running') && (
            <div
              className={`p-3.5 rounded-lg border text-xs flex flex-wrap items-center justify-between gap-3 ${
                syncIndicators.pausedDueToAuthError
                  ? 'bg-[#FEF2F2] border-[#DC2626]/40 text-[#991B1B]'
                  : syncState?.status === 'running'
                    ? 'bg-[#EDF7FD] border-[#1D95D1]/35 text-[#232B78]'
                    : 'bg-[#FFFBEB] border-[#D97706]/35 text-[#92400E]'
              }`}
            >
              <div className="space-y-0.5">
                {syncIndicators.pausedDueToAuthError ? (
                  <>
                    <p className="font-semibold">
                      Cơ chế tự động cập nhật đã tạm dừng do lỗi quyền đọc Google Sheets hoặc hết hạn phiên (401/403).
                    </p>
                    <p>
                      Vui lòng đăng nhập lại Google hoặc kiểm tra quyền chia sẻ file Sheet, sau đó bấm &ldquo;Đồng bộ Sheet ngay&rdquo; để khôi phục.
                    </p>
                  </>
                ) : syncState?.status === 'running' ? (
                  <>
                    <p className="font-semibold">
                      Đang giữ khóa chống chạy trùng (Lease) cho phiên {syncState.leaseOwnerEmail || 'hệ thống'} — lô {syncState.inProgressBatchId}.
                    </p>
                    <p>
                      Các phiên trình duyệt khác sẽ tự động bỏ qua để không chạy trùng hoặc ghi đè snapshot.
                    </p>
                  </>
                ) : (
                  <>
                    <p className="font-semibold">
                      Đang kích hoạt giãn thời gian thử lại tăng dần (exponential backoff) sau {syncIndicators.consecutiveFailures} lần lỗi liên tiếp.
                    </p>
                    <p>
                      Lần thử lại tiếp theo dự kiến lúc{' '}
                      <strong className="font-mono">
                        {nextScheduledPollAt
                          ? new Date(nextScheduledPollAt).toLocaleTimeString('vi-VN')
                          : 'khi tab hoạt động'}
                      </strong>
                      .
                    </p>
                  </>
                )}
              </div>
              {syncIndicators.pausedDueToAuthError && (
                <button
                  type="button"
                  onClick={signInGoogle}
                  className="px-3 py-1.5 rounded-[7px] bg-[#DC2626] hover:bg-[#B91C1C] text-white font-medium cursor-pointer shrink-0"
                >
                  Kết nối lại Google Sheets
                </button>
              )}
            </div>
          )}

        {/* Thu gọn chi tiết hạ tầng kỹ thuật (Máy chủ, Scheduler, Service Account) vào mục nâng cao (P2.4 & P2.6) */}
        <details className="rounded-lg border border-[#DCE2F2] bg-[#F7F9FC] p-3.5">
          <summary className="cursor-pointer text-xs font-semibold text-[#232B78] select-none">
            Chi tiết hạ tầng kỹ thuật (Máy chủ, lập lịch tự động, tài khoản dịch vụ)
            {serverSyncCapabilities && serverSyncCapabilities.missingIntegrations.length > 0
              ? ` · ${serverSyncCapabilities.missingIntegrations.length} mục chưa gắn tự động 24/7`
              : ''}
          </summary>
          <div className="mt-3 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              <div className="p-3 rounded-lg border border-[#DCE2F2] bg-white">
                <p className="text-[#475569]">Đầu mối điều phối máy chủ</p>
                <p
                  className={`mt-1 font-semibold ${
                    serverSyncCapabilities?.serverOrchestratorReady ? 'text-[#1577AA]' : 'text-[#B91C1C]'
                  }`}
                >
                  {serverSyncCapabilities?.serverOrchestratorReady
                    ? 'Sẵn sàng (/api/sync/prepare)'
                    : 'Chưa kết nối máy chủ'}
                </p>
              </div>
              <div className="p-3 rounded-lg border border-[#DCE2F2] bg-white">
                <p className="text-[#475569]">Service Account đọc Sheet</p>
                <p
                  className={`mt-1 font-semibold ${
                    serverSyncCapabilities?.serverServiceAccountConfigured
                      ? 'text-[#1577AA]'
                      : 'text-[#7C3F12]'
                  }`}
                >
                  {serverSyncCapabilities?.serverServiceAccountConfigured
                    ? 'Đã cấu hình trên máy chủ'
                    : 'Chưa cấu hình (dùng token phiên qua máy chủ)'}
                </p>
              </div>
              <div className="p-3 rounded-lg border border-[#DCE2F2] bg-white">
                <p className="text-[#475569]">Bộ lập lịch tự động (Scheduler)</p>
                <p
                  className={`mt-1 font-semibold ${
                    serverSyncCapabilities?.serverSchedulerConfigured
                      ? 'text-[#1577AA]'
                      : 'text-[#7C3F12]'
                  }`}
                >
                  {serverSyncCapabilities?.serverSchedulerConfigured
                    ? 'Đã cấu hình (/api/sync/scheduler)'
                    : 'Chưa gắn Cloud Scheduler / Cron'}
                </p>
              </div>
              <div className="p-3 rounded-lg border border-[#DCE2F2] bg-white">
                <p className="text-[#475569]">Ghi Firestore tự động phía máy chủ</p>
                <p
                  className={`mt-1 font-semibold ${
                    serverSyncCapabilities?.firestoreServerWriterConfigured
                      ? 'text-[#1577AA]'
                      : 'text-[#7C3F12]'
                  }`}
                >
                  {serverSyncCapabilities?.firestoreServerWriterConfigured
                    ? 'Đã gắn Firebase Admin SDK'
                    : 'Chưa gắn (phiên đã xác thực ghi qua Rules)'}
                </p>
              </div>
            </div>

            {serverSyncCapabilities && serverSyncCapabilities.missingIntegrations.length > 0 && (
              <div className="p-4 rounded-lg bg-[#FFFBEB] border border-[#D97706]/35 text-xs space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-semibold text-[#92400E]">
                    Phần tích hợp máy chủ còn thiếu để đồng bộ nền tự động 24/7 ({serverSyncCapabilities.missingIntegrations.length} mục)
                  </p>
                  <span className="text-[11px] text-[#92400E] font-medium">
                    Chế độ hiện hành: {serverSyncCapabilities.pollingDescription}
                  </span>
                </div>
                <ul className="space-y-2">
                  {serverSyncCapabilities.missingIntegrations.map((item) => (
                    <li
                      key={item.key}
                      className="p-2.5 rounded bg-white border border-[#F59E0B]/30 flex flex-col sm:flex-row sm:items-start justify-between gap-2"
                    >
                      <div>
                        <p className="font-semibold text-[#232B78]">{item.label}</p>
                        <p className="text-[#475569] mt-0.5 leading-relaxed">{item.detail}</p>
                      </div>
                      <code className="text-[11px] font-mono text-[#232B78] bg-[#F7F9FC] border border-[#DCE2F2] px-2 py-1 rounded shrink-0">
                        {item.envHint}
                      </code>
                    </li>
                  ))}
                </ul>
                <p className="text-[11px] text-[#78350F]">
                  Lưu ý bảo mật: Mọi biến môi trường phía trên chỉ đặt tại máy chủ (Cloud Run / Node backend), tuyệt đối không đặt tiền tố <code className="font-mono">VITE_</code> hay nhúng khóa bí mật vào trình duyệt. Endpoint <code className="font-mono">POST /api/sync/scheduler</code> sẽ trả HTTP 501 báo thiếu cấu hình chứ không mô phỏng thành công.
                </p>
              </div>
            )}
          </div>
        </details>
      </section>
      )}

      {/* Phần 1B: Báo cáo độ đầy đủ dữ liệu & chi tiết 5 bảng bắt buộc */}
      {activeAdminTab === 'diagnostics' && (
      <section
        id="admin-section-quality"
        className="scroll-mt-24 bg-white rounded-xl border border-[#DCE2F2] p-5 sm:p-6 space-y-4"
      >
        <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-[#E6EBF7]">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-semibold text-[#232B78]">
                Độ đầy đủ dữ liệu nguồn & Chi tiết 5 tab bắt buộc
              </h2>
              {reportAggregate.allRequiredTabsValid && isDatasetComplete ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#EDF7FD] text-[#1577AA] text-[11px] font-semibold">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Đủ 5/5 tab & Toàn vẹn bản ghi
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#FEF2F2] text-[#DC2626] text-[11px] font-semibold">
                  <ShieldAlert className="w-3.5 h-3.5" />
                  Chưa đầy đủ / Có lỗi cấu trúc
                </span>
              )}
            </div>
            <p className="text-xs text-[#6B7280] mt-1">
              Hệ thống tự đọc phân trang theo kích thước thực của từng tab Google Sheet và tải đủ bản ghi Firestore qua con trỏ. Thiếu bất kỳ tab nào trong 5 tab bắt buộc hoặc sai cột sẽ không được xác nhận đồng bộ hoàn tất.
            </p>
          </div>

          {mode === 'live' && (
            <Button
              variant="secondary"
              size="sm"
              loading={isLoadingLedgers}
              leftIcon={<Database className="w-3.5 h-3.5 text-[#1577AA]" />}
              onClick={() => reloadFullLiveLedgers(false)}
            >
              {isLoadingLedgers ? 'Đang tải đủ theo trang...' : 'Tải lại đủ dữ liệu Firestore'}
            </Button>
          )}
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs">
          <div className="p-3 rounded-lg bg-[#F7F9FC] border border-[#DCE2F2]">
            <p className="text-[#6B7280]">Tổng dòng nguồn</p>
            <p className="mt-1 text-base font-bold font-mono tabular-nums text-[#232B78]">
              {reportAggregate.totalSourceRows.toLocaleString('vi-VN')}
            </p>
          </div>
          <div className="p-3 rounded-lg bg-[#F7F9FC] border border-[#DCE2F2]">
            <p className="text-[#6B7280]">Tổng dòng hợp lệ</p>
            <p className="mt-1 text-base font-bold font-mono tabular-nums text-[#1577AA]">
              {reportAggregate.totalValidRows.toLocaleString('vi-VN')}
            </p>
          </div>
          <div className="p-3 rounded-lg bg-[#F7F9FC] border border-[#DCE2F2]">
            <p className="text-[#6B7280]">Tổng dòng lỗi / bỏ qua</p>
            <p
              className={`mt-1 text-base font-bold font-mono tabular-nums ${
                reportAggregate.totalErrorRows > 0 ? 'text-[#DC2626]' : 'text-[#232B78]'
              }`}
            >
              {reportAggregate.totalErrorRows.toLocaleString('vi-VN')}
            </p>
          </div>
          <div className="p-3 rounded-lg bg-[#F7F9FC] border border-[#DCE2F2]">
            <p className="text-[#6B7280]">Nguồn tổng hợp KPI</p>
            <p className="mt-1 text-sm font-semibold text-[#232B78]">
              {reportAggregate.computedBy === 'backend_api'
                ? `Backend API (v${reportAggregate.syncVersion})`
                : reportAggregate.computedBy === 'demo'
                  ? 'Dữ liệu mẫu'
                  : `Trình duyệt dự phòng (v${reportAggregate.syncVersion})`}
            </p>
          </div>
          <div className="p-3 rounded-lg bg-[#F7F9FC] border border-[#DCE2F2] col-span-2 sm:col-span-1">
            <p className="text-[#6B7280]">Cập nhật gần nhất</p>
            <p className="mt-1 text-xs font-mono tabular-nums font-semibold text-[#232B78]">
              {reportAggregate.updatedAt
                ? new Date(reportAggregate.updatedAt).toLocaleString('vi-VN')
                : 'Chưa đồng bộ'}
            </p>
          </div>
        </div>

        <div className="overflow-x-auto border border-[#DCE2F2] rounded-lg">
          <table className="w-full text-xs">
            <thead>
              <tr className="bg-[#F7F9FC] border-b border-[#DCE2F2] text-[#4B5563]">
                <th className="px-3.5 py-2.5 text-left font-medium">Tab bắt buộc</th>
                <th className="px-3 py-2.5 text-left font-medium">Trạng thái & Cấu trúc</th>
                <th className="px-3 py-2.5 text-right font-medium">Vùng quét</th>
                <th className="px-3 py-2.5 text-right font-medium">Dòng nguồn</th>
                <th className="px-3 py-2.5 text-right font-medium">Hợp lệ</th>
                <th className="px-3 py-2.5 text-right font-medium">Lỗi</th>
                <th className="px-3 py-2.5 text-right font-medium">Firestore (Tải / Tổng)</th>
                <th className="px-3.5 py-2.5 text-left font-medium">Chi tiết lỗi / Cột thiếu</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E6EBF7]">
              {reportAggregate.tabReports.map((tab) => {
                const colKey = TAB_TO_COLLECTION[tab.tabKey];
                const colStatus = collectionCompleteness[colKey];
                const statusLabel = !tab.exists
                  ? 'Thiếu tab'
                  : !tab.headerFound || !tab.structureValid
                    ? 'Sai cấu trúc cột'
                    : tab.truncated
                      ? 'Vượt ngưỡng đọc'
                      : tab.errorRows > 0
                        ? 'Đủ cấu trúc · Có dòng lỗi'
                        : 'Đầy đủ';
                const statusTone =
                  !tab.exists || !tab.headerFound || !tab.structureValid || tab.truncated
                    ? 'text-[#DC2626]'
                    : tab.errorRows > 0
                      ? 'text-[#D97706]'
                      : 'text-[#1577AA]';

                return (
                  <tr key={tab.tabKey} className="hover:bg-[#F7F9FC]">
                    <td className="px-3.5 py-2.5 align-top">
                      <p className="font-semibold text-[#232B78]">{tab.expectedLabel}</p>
                      {tab.matchedTabName && tab.matchedTabName !== tab.expectedLabel && (
                        <p className="text-[11px] text-[#6B7280] font-mono">
                          Khớp: {tab.matchedTabName}
                        </p>
                      )}
                    </td>
                    <td className="px-3 py-2.5 align-top">
                      <span className={`font-semibold inline-flex items-center gap-1 ${statusTone}`}>
                        {!tab.complete ? (
                          <ShieldAlert className="w-3.5 h-3.5" />
                        ) : tab.errorRows > 0 ? (
                          <AlertTriangle className="w-3.5 h-3.5" />
                        ) : (
                          <CheckCircle2 className="w-3.5 h-3.5" />
                        )}
                        {statusLabel}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 align-top text-right font-mono tabular-nums text-[#4B5563]">
                      {tab.exists
                        ? `${tab.scannedRows.toLocaleString('vi-VN')} × ${tab.scannedColumns}`
                        : '—'}
                    </td>
                    <td className="px-3 py-2.5 align-top text-right font-mono tabular-nums text-[#232B78] font-medium">
                      {tab.sourceRows.toLocaleString('vi-VN')}
                    </td>
                    <td className="px-3 py-2.5 align-top text-right font-mono tabular-nums text-[#1577AA] font-semibold">
                      {tab.validRows.toLocaleString('vi-VN')}
                    </td>
                    <td
                      className={`px-3 py-2.5 align-top text-right font-mono tabular-nums font-semibold ${
                        tab.errorRows > 0 ? 'text-[#DC2626]' : 'text-[#6B7280]'
                      }`}
                    >
                      {tab.errorRows.toLocaleString('vi-VN')}
                    </td>
                    <td
                      className={`px-3 py-2.5 align-top text-right font-mono tabular-nums ${
                        colStatus && !colStatus.isComplete ? 'text-[#DC2626] font-semibold' : 'text-[#232B78]'
                      }`}
                    >
                      {colStatus
                        ? `${colStatus.loadedCount.toLocaleString('vi-VN')} / ${
                            colStatus.serverCount !== null
                              ? colStatus.serverCount.toLocaleString('vi-VN')
                              : '?'
                          }`
                        : '—'}
                    </td>
                    <td className="px-3.5 py-2.5 align-top text-[#4B5563] max-w-xs">
                      {tab.missingColumns.length > 0 && (
                        <p className="text-[#DC2626] font-medium">
                          Thiếu cột: {tab.missingColumns.join(', ')}
                        </p>
                      )}
                      {tab.issues.length > 0 ? (
                        <ul className="list-disc pl-3.5 space-y-0.5 text-[11px] text-[#92400E]">
                          {tab.issues.slice(0, 3).map((iss, i) => (
                            <li key={`${tab.tabKey}-iss-${i}`}>{iss}</li>
                          ))}
                          {tab.issues.length > 3 && (
                            <li className="italic">+{tab.issues.length - 3} lỗi khác</li>
                          )}
                        </ul>
                      ) : tab.missingColumns.length === 0 ? (
                        <span className="text-[#1577AA]">Chuẩn cấu trúc</span>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Cảnh báo nổi bật nếu bản đồng bộ mới CHƯA được công bố */}
        {reportAggregate.unpublishedSync && (
          <div className="p-4 rounded-xl border border-[#DC2626]/50 bg-[#FEF2F2] text-xs space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="flex items-start gap-2">
                <ShieldAlert className="w-4 h-4 text-[#DC2626] shrink-0 mt-0.5" />
                <div>
                  <p className="font-bold text-[#991B1B]">
                    Dữ liệu mới chưa được công bố (bản thử v{reportAggregate.unpublishedSync.attemptedSyncVersion} lúc{' '}
                    {new Date(reportAggregate.unpublishedSync.attemptedAt).toLocaleString('vi-VN')})
                  </p>
                  <p className="mt-1 text-[#7F1D1D]">
                    {reportAggregate.unpublishedSync.reason} Hệ thống đang giữ nguyên bản hợp lệ gần nhất{' '}
                    <strong>v{reportAggregate.syncVersion}</strong> để không làm sai lệch báo cáo.
                  </p>
                </div>
              </div>
              <span className="font-mono text-[11px] px-2 py-0.5 rounded bg-white border border-[#DC2626]/30 text-[#991B1B]">
                Nguồn {reportAggregate.unpublishedSync.totalSourceRows} · Hợp lệ{' '}
                {reportAggregate.unpublishedSync.totalValidRows} · Lỗi{' '}
                {reportAggregate.unpublishedSync.totalErrorRows}
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-5 gap-2">
              {reportAggregate.unpublishedSync.tabReports.map((t) => (
                <div
                  key={`unpub-${t.tabKey}`}
                  className={`p-2 rounded-lg border bg-white ${
                    t.complete ? 'border-[#1D95D1]/30' : 'border-[#DC2626]/40'
                  }`}
                >
                  <p className="font-semibold text-[#232B78] truncate">{t.expectedLabel}</p>
                  <p className={`text-[11px] font-medium mt-0.5 ${t.complete ? 'text-[#1577AA]' : 'text-[#DC2626]'}`}>
                    {!t.exists
                      ? 'Thiếu tab'
                      : !t.headerFound || !t.structureValid
                        ? `Sai cấu trúc (${t.missingColumns.join(', ') || 'tiêu đề'})`
                        : !t.writeBackOk
                          ? 'Lỗi ghi KNA_ROW_ID'
                          : t.truncated
                            ? 'Vượt ngưỡng đọc'
                            : `Đủ (${t.validRows}/${t.sourceRows})`}
                  </p>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>
      )}

      {/* Phần 1C: Danh sách dòng cần xử lý (Cách ly khỏi dữ liệu hợp lệ — chi tiết theo Tab, Dòng, ID, Trường) */}
      {activeAdminTab === 'diagnostics' && (() => {
        const allValidationIssues =
          reportAggregate.unpublishedSync?.validationIssues ??
          reportAggregate.validationIssues ??
          [];
        const errorCount = allValidationIssues.filter((i) => i.severity === 'error').length;
        const warningCount = allValidationIssues.filter((i) => i.severity === 'warning').length;
        const filteredIssues = allValidationIssues.filter((item) => {
          if (issueTabFilter !== 'ALL' && item.tabKey !== issueTabFilter) return false;
          if (issueSeverityFilter !== 'ALL' && item.severity !== issueSeverityFilter) return false;
          return true;
        });

        return (
          <section className="bg-white rounded-xl border border-[#DCE2F2] p-6 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-[#E6EBF7]">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-sm font-semibold text-[#232B78]">
                    Danh sách dòng cần xử lý — Tách riêng khỏi dữ liệu hợp lệ ({allValidationIssues.length} mục)
                  </h2>
                  {reportAggregate.unpublishedSync && (
                    <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-[#FEF2F2] text-[#DC2626]">
                      Từ bản thử v{reportAggregate.unpublishedSync.attemptedSyncVersion} chưa công bố
                    </span>
                  )}
                </div>
                <p className="text-xs text-[#6B7280] mt-1">
                  Các dòng vi phạm danh mục pháp nhân, tài khoản, mã liên kết, định dạng ngày/số tiền, phân bổ lịch thu hoặc vượt giới hạn kỳ định kỳ đều bị cách ly (không ghi đè, không tự gán mặc định) và báo rõ Tab, Dòng nguồn, ID và Trường lỗi.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <select
                  value={issueTabFilter}
                  onChange={(e) => setIssueTabFilter(e.target.value as 'ALL' | RequiredSheetTabKey)}
                  aria-label="Lọc lỗi theo tab Google Sheet"
                  className="px-2.5 py-1.5 border border-[#DCE2F2] rounded-[7px] bg-white text-[#232B78]"
                >
                  <option value="ALL">Tất cả 5 tab ({allValidationIssues.length})</option>
                  <option value="contracts">Danh mục hợp đồng</option>
                  <option value="receipts">Tiền thực nhận</option>
                  <option value="expenses">Chi phí</option>
                  <option value="transactions">Giao dịch thu chi</option>
                  <option value="investments">Đầu tư tài chính</option>
                </select>
                <select
                  value={issueSeverityFilter}
                  onChange={(e) =>
                    setIssueSeverityFilter(e.target.value as 'ALL' | 'error' | 'warning')
                  }
                  aria-label="Lọc theo mức độ lỗi"
                  className="px-2.5 py-1.5 border border-[#DCE2F2] rounded-[7px] bg-white text-[#232B78]"
                >
                  <option value="ALL">Tất cả mức độ</option>
                  <option value="error">Lỗi cách ly ({errorCount})</option>
                  <option value="warning">Cảnh báo ({warningCount})</option>
                </select>
              </div>
            </div>

            {filteredIssues.length === 0 ? (
              <div className="p-4 rounded-lg bg-[#EDF7FD] border border-[#1D95D1]/25 text-xs text-[#232B78]">
                Không có dòng lỗi hay cảnh báo nào khớp bộ lọc hiện tại. Toàn bộ dữ liệu đầu vào đạt chuẩn kiểm định.
              </div>
            ) : (
              <div className="overflow-x-auto border border-[#DCE2F2] rounded-lg max-h-[420px] overflow-y-auto">
                <table className="w-full text-xs">
                  <thead className="sticky top-0 z-10">
                    <tr className="bg-[#F7F9FC] border-b border-[#DCE2F2] text-[#4B5563]">
                      <th className="px-3 py-2 text-left font-medium">Tab nguồn</th>
                      <th className="px-3 py-2 text-right font-medium">Dòng</th>
                      <th className="px-3 py-2 text-left font-medium">ID / Mã</th>
                      <th className="px-3 py-2 text-left font-medium">Trường lỗi</th>
                      <th className="px-3 py-2 text-left font-medium">Giá trị gốc</th>
                      <th className="px-3 py-2 text-left font-medium">Mức độ</th>
                      <th className="px-3 py-2 text-left font-medium">Chi tiết cần sửa trên Sheet</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E6EBF7]">
                    {filteredIssues.map((iss, idx) => (
                      <tr key={`${iss.tabKey}-${iss.rowNumber}-${iss.field}-${idx}`} className="hover:bg-[#F7F9FC]">
                        <td className="px-3 py-2 font-medium text-[#232B78] whitespace-nowrap">
                          {iss.tabName}
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums font-semibold text-[#232B78]">
                          {iss.rowNumber > 0 ? `#${iss.rowNumber}` : '—'}
                        </td>
                        <td className="px-3 py-2 font-mono text-[11px] text-[#374151] whitespace-nowrap">
                          {iss.knaRowId || iss.recordCode || 'Chưa có ID'}
                          {iss.knaRowId && iss.recordCode && (
                            <span className="block text-[10px] text-[#6B7280]">{iss.recordCode}</span>
                          )}
                        </td>
                        <td className="px-3 py-2 font-semibold text-[#232B78] whitespace-nowrap">
                          {iss.field}
                        </td>
                        <td className="px-3 py-2 font-mono text-[11px] text-[#6B7280] max-w-[140px] truncate">
                          {iss.rawValue ? `"${iss.rawValue}"` : '(ô trống)'}
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap">
                          <span
                            className={`font-semibold ${
                              iss.severity === 'error' ? 'text-[#DC2626]' : 'text-[#D97706]'
                            }`}
                          >
                            {iss.severity === 'error' ? 'Cách ly (Lỗi)' : 'Cảnh báo'}
                          </span>
                        </td>
                        <td className="px-3 py-2 text-[#111827] leading-relaxed">{iss.message}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        );
      })()}

      {/* Phần 1D: Nhật ký các lô đồng bộ (bao gồm cả lô thất bại giữa chừng) */}
      {activeAdminTab === 'diagnostics' && (() => {
        const sortedBatches = [...syncBatches].sort((a, b) =>
          (b.startedAt || b.createdAt).localeCompare(a.startedAt || a.createdAt),
        );
        const filteredBatches = sortedBatches.filter((batch) =>
          batchStatusFilter === 'ALL' ? true : batch.status === batchStatusFilter,
        );
        const failedOrPartialCount = sortedBatches.filter(
          (b) => b.status === 'failed' || b.status === 'partial_error',
        ).length;

        const statusBadge = (status: SyncBatchRecord['status']) => {
          switch (status) {
            case 'completed':
              return { label: 'Hoàn tất (Đã công bố)', cls: 'text-[#1577AA]' };
            case 'partial_error':
              return { label: 'Lỗi một phần / Chưa công bố', cls: 'text-[#B45309]' };
            case 'failed':
              return { label: 'Thất bại giữa lô', cls: 'text-[#DC2626]' };
            case 'in_progress':
              return { label: 'Đang chạy / Dở dang', cls: 'text-[#232B78]' };
            default:
              return { label: 'Xem trước', cls: 'text-[#6B7280]' };
          }
        };

        return (
          <section className="bg-white rounded-xl border border-[#DCE2F2] p-6 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-[#E6EBF7]">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <History className="w-4 h-4 text-[#232B78]" />
                  <h2 className="text-sm font-semibold text-[#232B78]">
                    Nhật ký các lô đồng bộ ({sortedBatches.length} lô · {failedOrPartialCount} lô lỗi/chưa đủ)
                  </h2>
                </div>
                <p className="text-xs text-[#6B7280] mt-1">
                  Mọi lần đồng bộ đều tạo bản ghi nhật ký ngay khi bắt đầu và cập nhật kể cả khi thất bại giữa lô, xung đột phiên bản cũ hoặc mất quyền đọc Sheet.
                </p>
              </div>
              <select
                value={batchStatusFilter}
                onChange={(e) =>
                  setBatchStatusFilter(e.target.value as 'ALL' | SyncBatchRecord['status'])
                }
                aria-label="Lọc nhật ký lô đồng bộ theo trạng thái"
                className="px-2.5 py-1.5 text-xs border border-[#DCE2F2] rounded-[7px] bg-white text-[#232B78]"
              >
                <option value="ALL">Tất cả lô ({sortedBatches.length})</option>
                <option value="completed">Hoàn tất</option>
                <option value="partial_error">Lỗi một phần / Chưa đủ</option>
                <option value="failed">Thất bại giữa lô</option>
                <option value="in_progress">Đang chạy / Dở dang</option>
              </select>
            </div>

            {filteredBatches.length === 0 ? (
              <div className="p-4 rounded-lg bg-[#F7F9FC] border border-[#DCE2F2] text-xs text-[#4B5563]">
                Chưa có bản ghi lô đồng bộ nào khớp bộ lọc hiện tại.
              </div>
            ) : (
              <div className="overflow-x-auto border border-[#DCE2F2] rounded-lg max-h-[420px] overflow-y-auto">
                <table className="w-full text-xs">
                  <thead className="sticky top-0 z-10">
                    <tr className="bg-[#F7F9FC] border-b border-[#DCE2F2] text-[#4B5563]">
                      <th className="px-3 py-2 text-left font-medium">Thời gian</th>
                      <th className="px-3 py-2 text-left font-medium">Trạng thái lô</th>
                      <th className="px-3 py-2 text-left font-medium">Nguồn &amp; Người chạy</th>
                      <th className="px-3 py-2 text-center font-medium">Phiên bản</th>
                      <th className="px-3 py-2 text-right font-medium">Nguồn / Hợp lệ / Lỗi</th>
                      <th className="px-3 py-2 text-left font-medium">Giai đoạn lỗi</th>
                      <th className="px-3 py-2 text-left font-medium">Tóm tắt &amp; Chi tiết lỗi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E6EBF7]">
                    {filteredBatches.map((batch) => {
                      const badge = statusBadge(batch.status);
                      const srcRows = batch.sourceRows ?? batch.totalRows;
                      const valRows = batch.validRows ?? batch.processedRows;
                      const verText =
                        typeof batch.basePublishedVersion === 'number' &&
                        typeof batch.targetVersion === 'number'
                          ? `v${batch.basePublishedVersion} → v${batch.targetVersion}`
                          : '—';

                      return (
                        <tr key={batch.id} className="hover:bg-[#F7F9FC] align-top">
                          <td className="px-3 py-2.5 font-mono tabular-nums text-[11px] text-[#232B78] whitespace-nowrap">
                            <div>{formatDateTimeVN(batch.startedAt || batch.createdAt)}</div>
                            {batch.finishedAt && batch.finishedAt !== batch.startedAt && (
                              <div className="text-[10px] text-[#6B7280]">
                                Kết thúc: {new Date(batch.finishedAt).toLocaleTimeString('vi-VN')}
                              </div>
                            )}
                          </td>
                          <td className="px-3 py-2.5 whitespace-nowrap">
                            <span className={`font-semibold ${badge.cls}`}>{badge.label}</span>
                            <div className="text-[10px] font-mono text-[#6B7280] mt-0.5">
                              {batch.id}
                            </div>
                          </td>
                          <td className="px-3 py-2.5 whitespace-nowrap">
                            <div className="font-medium text-[#232B78] flex items-center gap-1.5">
                              {batch.source === 'demo_sample' ? (
                                <>
                                  <span className="text-[10px] font-semibold uppercase tracking-wide text-[#92400E] bg-[#FEF3C7] px-1.5 py-0.5 rounded">
                                    Dữ liệu mẫu
                                  </span>
                                  <span>Khởi tạo bộ dữ liệu mẫu</span>
                                </>
                              ) : (
                                <span>
                                  {batch.trigger ? TRIGGER_LABELS[batch.trigger] : 'Đồng bộ Sheet chuẩn'}
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] font-mono text-[#6B7280]">
                              {batch.actorEmail || batch.createdByUid}
                            </div>
                          </td>
                          <td className="px-3 py-2.5 text-center font-mono tabular-nums text-[#232B78] whitespace-nowrap">
                            {verText}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                            <span className="text-[#232B78]">{srcRows}</span>
                            <span className="text-[#9CA3AF]"> / </span>
                            <span className="text-[#1577AA] font-semibold">{valRows}</span>
                            <span className="text-[#9CA3AF]"> / </span>
                            <span
                              className={
                                batch.errorCount > 0 ? 'text-[#DC2626] font-semibold' : 'text-[#6B7280]'
                              }
                            >
                              {batch.errorCount}
                            </span>
                          </td>
                          <td className="px-3 py-2.5 whitespace-nowrap">
                            {batch.failedStage ? (
                              <span className="font-semibold text-[#DC2626]">
                                {FAILED_STAGE_LABELS[batch.failedStage] || batch.failedStage}
                              </span>
                            ) : (
                              <span className="text-[#6B7280]">—</span>
                            )}
                          </td>
                          <td className="px-3 py-2.5 text-[#111827] max-w-md leading-relaxed">
                            {batch.summary && <p>{batch.summary}</p>}
                            {batch.errorDetails && (
                              <p className="mt-1 text-[11px] text-[#991B1B] bg-[#FEF2F2] border border-[#DC2626]/25 rounded px-2 py-1">
                                {batch.errorDetails}
                              </p>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        );
      })()}

      {/* NHÓM 2: NGƯỜI DÙNG & QUYỀN TRUY CẬP — Phân quyền 3 lớp độc lập & Danh sách Email Google */}
      {activeAdminTab === 'access' && (
      <section id="admin-section-access" className="scroll-mt-24 bg-white rounded-xl border border-[#DCE2F2] p-5 sm:p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-[#232B78]">
              Phân quyền truy cập 3 lớp &amp; Danh sách Email hiệu lực ({allowedEmails.length})
            </h2>
            <p className="text-xs text-[#6B7280] mt-0.5">
              Bảng dưới là <strong>nguồn phân quyền duy nhất cho Lớp 2 (Ứng dụng &amp; Firestore)</strong>. Việc thêm, khóa hoặc xóa email trong bảng này <strong>không tự hoàn tất Lớp 1 (AI Studio) và Lớp 3 (Drive/Sheets)</strong>.
            </p>
          </div>
          <span className="text-[11px] font-mono text-[#4B5563]">
            Tên miền: <strong className="text-[#232B78]">{PRODUCTION_DOMAIN.replace(/^https?:\/\//, '')}</strong> · Admin chính:{' '}
            <strong className="text-[#232B78]">{PRODUCTION_ADMIN_EMAIL}</strong>
          </span>
        </div>

        {/* Kiểm tra riêng 3 lớp quyền độc lập */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-3 text-xs">
          <div className="p-3.5 rounded-lg bg-[#F7F9FC] border border-[#DCE2F2] space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-[#232B78]">Lớp 1 · Nền tảng AI Studio</span>
              <span className="text-[11px] font-semibold text-[#D97706]">Kiểm tra thủ công</span>
            </div>
            <p className="text-[#4B5563] leading-relaxed">
              Chia sẻ hoặc gỡ email trực tiếp trong mục <strong>Share</strong> của AI Studio. Nếu chưa chia sẻ lớp này, người dùng không mở được ứng dụng.
            </p>
          </div>

          <div className="p-3.5 rounded-lg bg-[#EDF7FD] border border-[#1D95D1]/30 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-[#232B78]">Lớp 2 · Ứng dụng &amp; Firestore</span>
              <span className="text-[11px] font-semibold text-[#1577AA]">Đồng bộ tức thời</span>
            </div>
            <p className="text-[#4B5563] leading-relaxed">
              Quản lý ở bảng bên dưới. Đổi vai trò cập nhật ngay quyền thực tế; khóa/xóa email chặn trực tiếp Firestore Rules, dừng listener và xóa sạch dữ liệu trên phiên đang mở.
            </p>
          </div>

          <div className="p-3.5 rounded-lg bg-[#F7F9FC] border border-[#DCE2F2] space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-[#232B78]">Lớp 3 · Google Drive / Sheets</span>
              <span
                className={`text-[11px] font-semibold ${
                  sheetsTokenAvailable ? 'text-[#1577AA]' : 'text-[#D97706]'
                }`}
              >
                {sheetsTokenAvailable ? 'Phiên đã kết nối Sheets' : 'Kiểm tra chia sẻ Drive'}
              </span>
            </div>
            <p className="text-[#4B5563] leading-relaxed">
              Chia sẻ/gỡ chia sẻ trực tiếp file Google Sheet KNA (Viewer để đọc hoặc Editor để cấp <span className="font-mono">KNA_ROW_ID</span>).{' '}
              <a
                href={workspace.liveSheetUrl || KNA_DEFAULT_DRIVE_FOLDER}
                target="_blank"
                rel="noopener noreferrer"
                className="text-[#1577AA] font-medium underline hover:text-[#232B78]"
              >
                Mở kiểm tra quyền Drive
              </a>
            </p>
          </div>
        </div>

        <form onSubmit={handleAddEmail} className="grid grid-cols-1 md:grid-cols-12 gap-3 text-xs items-end">
          {emailError && (
            <div className="md:col-span-12 p-3 rounded-lg bg-[#FEF2F2] text-[#DC2626] border border-[#DC2626]/30">
              {emailError}
            </div>
          )}
          <div className="md:col-span-4">
            <label htmlFor="allow-email" className="block font-medium text-[#374151] mb-1">
              Email Google của cộng sự (Lớp 2) *
            </label>
            <input
              id="allow-email"
              type="email"
              value={newEmail}
              onChange={(e) => setNewEmail(e.target.value)}
              placeholder="congsukna@gmail.com"
              className="w-full px-3 py-2 border border-[#DCE2F2] rounded-[7px] focus:outline-none focus:border-[#1D95D1]"
              required
            />
          </div>
          <div className="md:col-span-4">
            <label htmlFor="allow-name" className="block font-medium text-[#374151] mb-1">
              Tên hiển thị
            </label>
            <input
              id="allow-name"
              type="text"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="VD: Nguyễn Văn A (Phụ trách Sheet)"
              className="w-full px-3 py-2 border border-[#DCE2F2] rounded-[7px] focus:outline-none focus:border-[#1D95D1]"
            />
          </div>
          <div className="md:col-span-2">
            <label htmlFor="allow-role" className="block font-medium text-[#374151] mb-1">
              Vai trò
            </label>
            <select
              id="allow-role"
              value={newRole}
              onChange={(e) => setNewRole(e.target.value as 'admin' | 'member')}
              className="w-full px-3 py-2 border border-[#DCE2F2] rounded-[7px] bg-white focus:outline-none focus:border-[#1D95D1]"
            >
              <option value="member">Thành viên</option>
              <option value="admin">Quản trị viên</option>
            </select>
          </div>
          <div className="md:col-span-2">
            <button
              type="submit"
              disabled={savingEmail}
              className="w-full min-h-[38px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-[7px] bg-[#1577AA] hover:bg-[#11628E] text-white font-medium disabled:opacity-60 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Cấp Lớp 2
            </button>
          </div>
        </form>

        <div className="overflow-x-auto border border-[#DCE2F2] rounded-lg">
          <table className="w-full text-xs">
            <thead>
              <tr className="bg-[#F7F9FC] border-b border-[#DCE2F2] text-[#4B5563]">
                <th className="px-4 py-2.5 text-left font-medium">Email Google</th>
                <th className="px-4 py-2.5 text-left font-medium">Họ tên</th>
                <th className="px-4 py-2.5 text-left font-medium">Vai trò hiệu lực (Lớp 2)</th>
                <th className="px-4 py-2.5 text-left font-medium">Trạng thái Firestore</th>
                <th className="px-4 py-2.5 text-right font-medium">Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E6EBF7]">
              {allowedEmails.map((entry) => {
                const isRoot = isBootstrapAdminEmail(entry.email);
                return (
                  <tr key={entry.id} className="hover:bg-[#F7F9FC]">
                    <td className="px-4 py-3 font-mono text-[#232B78] font-medium">
                      {entry.email}
                    </td>
                    <td className="px-4 py-3 text-[#111827]">{entry.displayName}</td>
                    <td className="px-4 py-3 text-[#4B5563]">
                      {isRoot ? (
                        <span className="font-semibold text-[#232B78]">
                          Quản trị viên gốc (Bất biến)
                        </span>
                      ) : (
                        <select
                          aria-label={`Đổi vai trò của ${entry.email}`}
                          value={entry.role}
                          onChange={async (e) => {
                            setEmailError(null);
                            const nextRole = e.target.value as 'admin' | 'member';
                            try {
                              await upsertAllowedEmail({
                                email: entry.email,
                                displayName: entry.displayName,
                                role: nextRole,
                                active: entry.active,
                              });
                            } catch (err) {
                              setEmailError(
                                err instanceof Error ? err.message : 'Không thể đổi vai trò.',
                              );
                            }
                          }}
                          className="px-2.5 py-1 border border-[#DCE2F2] rounded-[6px] bg-white text-[#232B78] text-xs font-medium focus:outline-none focus:border-[#1D95D1]"
                        >
                          <option value="member">Thành viên nhóm</option>
                          <option value="admin">Quản trị viên (Admin)</option>
                        </select>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <span className={entry.active ? 'text-[#1577AA] font-semibold' : 'text-[#DC2626] font-semibold'}>
                        {entry.active ? 'Đang hiệu lực' : 'Đã khóa (Chặn Rules)'}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      {isRoot ? (
                        <span className="text-[#6B7280] font-medium">Bảo vệ cố định</span>
                      ) : confirmRemoveEmailId === entry.id ? (
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={async () => {
                              setEmailError(null);
                              try {
                                await removeAllowedEmail(entry.id);
                                setConfirmRemoveEmailId(null);
                              } catch (err) {
                                setEmailError(
                                  err instanceof Error ? err.message : 'Không thể gỡ email.',
                                );
                              }
                            }}
                            className="px-2 py-1 rounded bg-[#DC2626] text-white font-medium hover:bg-[#B91C1C] cursor-pointer"
                          >
                            Xác nhận thu hồi
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmRemoveEmailId(null)}
                            className="text-[#4B5563] hover:text-[#111827] cursor-pointer"
                          >
                            Hủy
                          </button>
                        </div>
                      ) : (
                        <div className="inline-flex items-center gap-3">
                          <button
                            type="button"
                            onClick={async () => {
                              setEmailError(null);
                              try {
                                await upsertAllowedEmail({
                                  email: entry.email,
                                  displayName: entry.displayName,
                                  role: entry.role,
                                  active: !entry.active,
                                });
                              } catch (err) {
                                setEmailError(
                                  err instanceof Error
                                    ? err.message
                                    : 'Không thể cập nhật trạng thái tài khoản.',
                                );
                              }
                            }}
                            className="font-medium text-[#232B78] hover:text-[#1577AA] cursor-pointer"
                          >
                            {entry.active ? 'Khóa ngay' : 'Mở lại'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmRemoveEmailId(entry.id)}
                            aria-label="Xóa email khỏi danh sách"
                            className="text-[#6B7280] hover:text-[#DC2626] cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
      )}

      {/* Tài liệu kỹ thuật nâng cao (thu gọn trong tab Kết nối nguồn — P2.4 & P2.6) */}
      {activeAdminTab === 'sources' && (
      <details className="bg-white rounded-xl border border-[#DCE2F2] p-5 sm:p-6">
        <summary className="cursor-pointer text-sm font-semibold text-[#232B78] select-none">
          Tài liệu kỹ thuật nâng cao: Quy ước cột mã dòng bất biến KNA_ROW_ID trên Google Sheets
        </summary>
        <div className="mt-4 space-y-4">
          <p className="text-xs text-[#475569] leading-relaxed">
            Mỗi dòng dữ liệu nguồn được định danh bằng cột <strong className="font-mono text-[#232B78]">KNA_ROW_ID</strong>. Khi đồng bộ, ứng dụng sẽ tự động khởi tạo và ghi mã này một lần lên Google Sheets đối với các dòng chưa có mã. Từ đó, nhóm có thể sắp xếp lại thứ tự, chèn thêm dòng mới, sửa ngày, sửa số tiền hoặc diễn giải mà không phát sinh bản ghi trùng.
          </p>

        <div className="overflow-x-auto border border-[#DCE2F2] rounded-lg">
          <table className="w-full text-xs">
            <thead>
              <tr className="bg-[#F7F9FC] border-b border-[#DCE2F2] text-[#4B5563]">
                <th className="px-4 py-2.5 text-left font-medium">Tab Google Sheet</th>
                <th className="px-4 py-2.5 text-left font-medium">Tiêu đề cột định danh</th>
                <th className="px-4 py-2.5 text-left font-medium">Định dạng mã tự cấp</th>
                <th className="px-4 py-2.5 text-left font-medium">Quy tắc an toàn khi sửa/xóa dòng</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E6EBF7] text-[#111827]">
              <tr>
                <td className="px-4 py-2.5 font-medium">{tabContracts}</td>
                <td className="px-4 py-2.5 font-mono text-[#1577AA]">KNA_ROW_ID</td>
                <td className="px-4 py-2.5 font-mono">KNA-HD-xxxxxxxx</td>
                <td className="px-4 py-2.5 text-[#4B5563]">Không sửa hoặc xóa mã sau khi đã cấp; xóa dòng sẽ chuyển bản ghi sang trạng thái vô hiệu có lịch sử.</td>
              </tr>
              <tr>
                <td className="px-4 py-2.5 font-medium">{tabReceipts}</td>
                <td className="px-4 py-2.5 font-mono text-[#1577AA]">KNA_ROW_ID · ID giao dịch / Mã sao kê</td>
                <td className="px-4 py-2.5 font-mono">KNA-TTN-xxxxxxxx</td>
                <td className="px-4 py-2.5 text-[#4B5563]">Chỉ dùng để phân bổ N–N vào hợp đồng/đợt thu (không cộng lặp vào tiền thực). Điền cột <strong>ID giao dịch</strong> (mã <span className="font-mono">KNA-GD-...</span>) hoặc <strong>Mã sao kê</strong> khớp tab Giao dịch thu chi.</td>
              </tr>
              <tr>
                <td className="px-4 py-2.5 font-medium">{tabExpenses}</td>
                <td className="px-4 py-2.5 font-mono text-[#1577AA]">KNA_ROW_ID</td>
                <td className="px-4 py-2.5 font-mono">KNA-CP-xxxxxxxx</td>
                <td className="px-4 py-2.5 text-[#4B5563]">Giữ nguyên mã khi cập nhật số phát sinh (O) hoặc đã chi (V).</td>
              </tr>
              <tr>
                <td className="px-4 py-2.5 font-medium">{tabTransactions}</td>
                <td className="px-4 py-2.5 font-mono text-[#1577AA]">KNA_ROW_ID · Mã sao kê</td>
                <td className="px-4 py-2.5 font-mono">KNA-GD-xxxxxxxx</td>
                <td className="px-4 py-2.5 text-[#4B5563]"><strong>Sổ tiền thực duy nhất</strong> (số dư, đối chiếu tháng, thực tế 13 tuần). Giao dịch kỳ khóa sổ không bao giờ bị tự động vô hiệu.</td>
              </tr>
              <tr>
                <td className="px-4 py-2.5 font-medium">{tabInvestments}</td>
                <td className="px-4 py-2.5 font-mono text-[#1577AA]">KNA_ROW_ID</td>
                <td className="px-4 py-2.5 font-mono">KNA-DT-xxxxxxxx</td>
                <td className="px-4 py-2.5 text-[#4B5563]">Sổ gốc vị thế (vốn gốc, NAV, lợi suất, ngày) quản lý tập trung tại Google Sheet; trên Web chỉ bổ sung chính sách đáo hạn, thuế/phí % và lịch dòng tiền. Nếu Sheet thay đổi dòng đã bổ sung Web sẽ giữ phần Web, ghi lịch sử và gắn cờ rà soát.</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p className="text-xs text-[#6B7280]">
          Lưu ý: Tài khoản đồng bộ cần quyền <strong>Chỉnh sửa (Editor)</strong> trên file Google Sheet để ứng dụng ghi mã <span className="font-mono">KNA_ROW_ID</span> lần đầu. Cùng một khoản tiền có mặt ở cả hai tab <strong>{tabTransactions}</strong> và <strong>{tabReceipts}</strong> chỉ được cộng vào tiền thực đúng một lần; dòng chưa ghép hoặc phân bổ vượt mức sẽ tự động hiện trong mục Cần xử lý.
        </p>
        </div>
      </details>
      )}

      {/* Phần 4: Báo cáo phát hiện bản ghi nghi trùng (trong tab Nhật ký & Chẩn đoán) */}
      {activeAdminTab === 'diagnostics' && (
      <section className="bg-white rounded-xl border border-[#DCE2F2] p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-[#232B78]">
              Báo cáo bản ghi nghi trùng ({suspectedDuplicates.length} nhóm)
            </h2>
            <p className="text-xs text-[#6B7280] mt-0.5">
              Rà soát giao dịch cùng pháp nhân, cùng ngày, cùng chiều và số tiền hoặc trùng mã nghiệp vụ. Hệ thống <strong>chỉ báo cáo để kiểm tra thủ công</strong>, tuyệt đối không tự gộp, không tự xóa và không đặt lại dữ liệu.
            </p>
          </div>
        </div>

        {suspectedDuplicates.length === 0 ? (
          <div className="p-4 rounded-lg bg-[#EDF7FD] border border-[#1D95D1]/25 text-xs text-[#232B78]">
            Chưa phát hiện nhóm bản ghi nghi trùng nào trên toàn bộ sổ sách đang hoạt động.
          </div>
        ) : (
          <div className="space-y-3">
            {suspectedDuplicates.map((group) => (
              <div
                key={group.id}
                className="rounded-lg border border-[#DCE2F2] overflow-hidden text-xs"
              >
                <div className="px-4 py-2.5 bg-[#FFFBEB] border-b border-[#DCE2F2] flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`font-semibold ${group.severity === 'high' ? 'text-[#DC2626]' : 'text-[#B45309]'}`}>
                      {group.severity === 'high' ? 'Nghi trùng cao' : 'Cần đối chiếu'}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-semibold text-[#232B78]">{group.summaryLabel}</span>
                  </div>
                  <span className="text-[#4B5563]">{group.reason}</span>
                </div>
                <div className="divide-y divide-[#E6EBF7]">
                  {group.entries.map((entry) => (
                    <div
                      key={entry.id}
                      className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 bg-white"
                    >
                      <div className="min-w-0">
                        <p className="font-medium text-[#111827] truncate">{entry.codeOrDesc}</p>
                        <p className="font-mono text-[11px] text-[#6B7280] mt-0.5">
                          Doc ID: {entry.id}
                          {' · '}
                          KNA_ROW_ID: {entry.knaRowId || 'Chưa có (dữ liệu cũ)'}
                          {entry.sourceTabName ? ` · Tab: ${entry.sourceTabName}` : ''}
                        </p>
                      </div>
                      <div className="text-right font-mono tabular-nums shrink-0">
                        <p className="font-semibold text-[#232B78]">{formatVND(entry.amount)}</p>
                        {entry.date && <p className="text-[11px] text-[#6B7280]">{formatDateVN(entry.date)}</p>}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
      )}
    </div>
  );
}
