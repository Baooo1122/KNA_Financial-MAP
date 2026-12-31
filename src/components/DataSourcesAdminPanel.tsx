import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Database,
  ExternalLink,
  FileSpreadsheet,
  History,
  KeyRound,
  Lock,
  RefreshCw,
  Save,
  SearchCheck,
  Server,
  ShieldAlert,
  Wrench,
} from 'lucide-react';
import { useFinance } from '../context/FinanceContext.tsx';
import {
  DATA_SOURCE_CATALOG,
  DATA_SOURCE_ORDER,
  DATA_SOURCE_STATUS_META,
  isGoogleDriveFolderUrl,
  validateGoogleSheetSourceUrl,
  VERIFIED_DEFAULT_SOURCE_URLS,
  type DataSourceKey,
  type DataSourceMode,
} from '../domain/sourceRegistry.ts';
import type { RecurringDateConvention } from '../domain/types.ts';

function formatDateTimeVN(iso: string | null | undefined): string {
  if (!iso) return 'Chưa có';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Chưa có';
  return d.toLocaleString('vi-VN');
}

export interface DataSourcesAdminPanelProps {
  onOpenDiagnostics: () => void;
}

export const DataSourcesAdminPanel: React.FC<DataSourcesAdminPanelProps> = ({
  onOpenDiagnostics,
}) => {
  const {
    mode,
    workspace,
    sourceRegistry,
    backendHealth,
    lastApiTechnicalError,
    sheetsTokenAvailable,
    serverSyncCapabilities,
    isInspectingSources,
    syncingSourceKeys,
    isSyncingSheet,
    refreshBackendHealth,
    inspectDataSourcesNow,
    syncDataSourceNow,
    syncAllDataSourcesNow,
    syncLiveGoogleSheetNow,
    saveWorkspaceSettings,
    signInGoogle,
  } = useFinance();

  const [urlDrafts, setUrlDrafts] = useState<Record<DataSourceKey, string>>({
    department: workspace.driveLinks?.department?.url ?? '',
    accounting: workspace.driveLinks?.accounting?.url ?? '',
    shared_fund: workspace.driveLinks?.shared_fund?.url ?? '',
    investment: workspace.driveLinks?.investment?.url ?? '',
  });
  const [dataSourceMode, setDataSourceMode] = useState<DataSourceMode>(
    workspace.dataSourceMode ?? 'MULTI_SOURCE',
  );
  const [legacySheetUrl, setLegacySheetUrl] = useState(workspace.liveSheetUrl ?? '');
  const [autoSyncEnabled, setAutoSyncEnabled] = useState(workspace.autoSyncEnabled ?? false);
  const [autoSyncIntervalSec, setAutoSyncIntervalSec] = useState(
    workspace.autoSyncIntervalSec ?? 30,
  );
  const [recurringDateConvention, setRecurringDateConvention] = useState<RecurringDateConvention>(
    workspace.recurringDateConvention ?? 'last_friday_of_month',
  );
  const [tabContracts, setTabContracts] = useState(
    workspace.sheetTabNames?.contracts || 'Danh mục hợp đồng',
  );
  const [tabReceipts, setTabReceipts] = useState(
    workspace.sheetTabNames?.receipts || 'Tiền thực nhận',
  );
  const [tabExpenses, setTabExpenses] = useState(workspace.sheetTabNames?.expenses || 'Chi phí');
  const [tabTransactions, setTabTransactions] = useState(
    workspace.sheetTabNames?.transactions || 'Giao dịch thu chi',
  );
  const [tabInvestments, setTabInvestments] = useState(
    workspace.sheetTabNames?.investments || 'Đầu tư tài chính',
  );
  const [tabCommonFundJournal, setTabCommonFundJournal] = useState(
    workspace.sheetTabNames?.commonFundJournal || 'Nhật ký quỹ',
  );

  const [savingAll, setSavingAll] = useState(false);
  const [savingKey, setSavingKey] = useState<DataSourceKey | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [expandedErrors, setExpandedErrors] = useState<Record<string, boolean>>({});
  const [showBackendTechError, setShowBackendTechError] = useState(false);

  useEffect(() => {
    setUrlDrafts({
      department: workspace.driveLinks?.department?.url ?? '',
      accounting: workspace.driveLinks?.accounting?.url ?? '',
      shared_fund: workspace.driveLinks?.shared_fund?.url ?? '',
      investment: workspace.driveLinks?.investment?.url ?? '',
    });
    setDataSourceMode(workspace.dataSourceMode ?? 'MULTI_SOURCE');
    setLegacySheetUrl(workspace.liveSheetUrl ?? '');
    setAutoSyncEnabled(workspace.autoSyncEnabled ?? false);
    setAutoSyncIntervalSec(workspace.autoSyncIntervalSec ?? 30);
    setRecurringDateConvention(workspace.recurringDateConvention ?? 'last_friday_of_month');
    setTabContracts(workspace.sheetTabNames?.contracts || 'Danh mục hợp đồng');
    setTabReceipts(workspace.sheetTabNames?.receipts || 'Tiền thực nhận');
    setTabExpenses(workspace.sheetTabNames?.expenses || 'Chi phí');
    setTabTransactions(workspace.sheetTabNames?.transactions || 'Giao dịch thu chi');
    setTabInvestments(workspace.sheetTabNames?.investments || 'Đầu tư tài chính');
    setTabCommonFundJournal(workspace.sheetTabNames?.commonFundJournal || 'Nhật ký quỹ');
  }, [workspace]);

  const anySourceSyncing = syncingSourceKeys.length > 0 || isSyncingSheet;

  const validateSingleDraft = (_key: DataSourceKey, rawUrl: string) => {
    const trimmed = rawUrl.trim();
    if (!trimmed) {
      return { ok: true as const, empty: true as const, reason: null as string | null };
    }
    const check = validateGoogleSheetSourceUrl(trimmed);
    if (check.kind !== 'valid') {
      return { ok: false as const, empty: false as const, reason: check.message };
    }
    return { ok: true as const, empty: false as const, reason: null as string | null };
  };

  const persistSourcesConfig = async (overrideKey?: DataSourceKey) => {
    setSaveError(null);

    // Kiểm tra hợp lệ URL cho các nguồn cần lưu (tuyệt đối không lưu link thư mục Drive!)
    const keysToValidate: DataSourceKey[] = overrideKey ? [overrideKey] : [...DATA_SOURCE_ORDER];
    for (const key of keysToValidate) {
      const check = validateSingleDraft(key, urlDrafts[key]);
      if (!check.ok) {
        setSaveError(`${DATA_SOURCE_CATALOG[key].displayName}: ${check.reason}`);
        return;
      }
    }

    if (!overrideKey && legacySheetUrl.trim()) {
      const legacyCheck = validateGoogleSheetSourceUrl(legacySheetUrl.trim());
      if (legacyCheck.kind !== 'valid') {
        setSaveError(`Cấu hình nâng cao (File tổng 5 bảng lõi): ${legacyCheck.message}`);
        return;
      }
    }

    if (overrideKey) {
      setSavingKey(overrideKey);
    } else {
      setSavingAll(true);
    }

    try {
      const nextSharedFundUrl =
        overrideKey && overrideKey !== 'shared_fund'
          ? (workspace.driveLinks?.shared_fund?.url ?? '').trim()
          : urlDrafts.shared_fund.trim();
      const nextAccountingUrl =
        overrideKey && overrideKey !== 'accounting'
          ? (workspace.driveLinks?.accounting?.url ?? '').trim()
          : urlDrafts.accounting.trim();
      const nextDepartmentUrl =
        overrideKey && overrideKey !== 'department'
          ? (workspace.driveLinks?.department?.url ?? '').trim()
          : urlDrafts.department.trim();
      const nextInvestmentUrl =
        overrideKey && overrideKey !== 'investment'
          ? (workspace.driveLinks?.investment?.url ?? '').trim()
          : urlDrafts.investment.trim();

      await saveWorkspaceSettings({
        ...workspace,
        dataSourceMode,
        liveSheetUrl: overrideKey ? (workspace.liveSheetUrl ?? '').trim() : legacySheetUrl.trim(),
        autoSyncEnabled,
        autoSyncIntervalSec,
        recurringDateConvention,
        driveLinks: {
          ...workspace.driveLinks,
          shared_fund: {
            ...workspace.driveLinks.shared_fund,
            label: 'KNA_Quy_chi_chung — Quỹ chung & Nhật ký quỹ',
            url: nextSharedFundUrl,
          },
          accounting: {
            ...workspace.driveLinks.accounting,
            label: 'KNA_Ke_toan — Sổ Kế toán, Thu chi & Sao kê',
            url: nextAccountingUrl,
          },
          department: {
            ...workspace.driveLinks.department,
            label: 'KNA_hop_dong — Danh mục hợp đồng & Tiền thực nhận',
            url: nextDepartmentUrl,
          },
          investment: {
            ...(workspace.driveLinks.investment ?? {
              label: 'KNA_Dau_tu — Sổ Đầu tư tài chính',
              url: '',
            }),
            label: 'KNA_Dau_tu — Sổ Đầu tư tài chính',
            url: nextInvestmentUrl,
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
      setSaveError(err instanceof Error ? err.message : 'Không thể lưu cấu hình nguồn dữ liệu.');
    } finally {
      setSavingKey(null);
      setSavingAll(false);
    }
  };

  const legacyUrlCheck = legacySheetUrl.trim()
    ? validateGoogleSheetSourceUrl(legacySheetUrl.trim())
    : null;
  const isLegacyDriveFolder = Boolean(legacySheetUrl.trim() && isGoogleDriveFolderUrl(legacySheetUrl));

  const completenessLabel = !backendHealth.available
    ? 'Máy chủ API đồng bộ chưa sẵn sàng'
    : sourceRegistry.connectedCount >= 3 && sourceRegistry.errorCount === 0
      ? 'Đủ 3 nguồn tài chính lõi đang hoạt động'
      : sourceRegistry.connectedCount > 0
        ? `Đang hoạt động một phần (${sourceRegistry.connectedCount}/${sourceRegistry.configuredCount} nguồn đã cấu hình)`
        : sourceRegistry.configuredCount > 0
          ? 'Đã cấu hình URL · Bấm "Kiểm tra tất cả nguồn" hoặc "Đồng bộ"'
          : 'Chưa cấu hình nguồn dữ liệu hợp lệ';

  return (
    <div className="space-y-4">
      {/* 1. SUMMARY BAR: TỔNG QUAN KẾT NỐI 4 NGUỒN ĐỘC LẬP */}
      <section className="bg-white rounded-xl border border-[#DCE2F2] p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-[#E6EBF7]">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-semibold text-[#232B78]">
                Quản trị Nguồn dữ liệu Google Sheets (Kiến trúc nhiều nguồn độc lập)
              </h2>
              <span className="text-[11px] font-medium px-2 py-0.5 rounded bg-[#EEF1F9] text-[#232B78]">
                {dataSourceMode === 'MULTI_SOURCE' ? 'Nhiều nguồn độc lập (Khuyến nghị)' : 'File tổng 5 bảng lõi (Cũ)'}
              </span>
            </div>
            <p className="text-xs text-[#475569]">
              Mỗi file Google Sheets vận hành và đồng bộ độc lập. Lỗi hoặc chưa cấu hình một nguồn (như <span className="font-mono">KNA_Dau_tu</span>) không ảnh hưởng tới các nguồn còn lại.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onOpenDiagnostics}
              className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-[7px] border border-[#DCE2F2] bg-white hover:bg-[#F7F9FC] text-[#232B78] cursor-pointer"
            >
              <History className="w-3.5 h-3.5 text-[#1577AA]" />
              Nhật ký đồng bộ
            </button>
            {mode === 'live' && !sheetsTokenAvailable && !serverSyncCapabilities?.serverServiceAccountConfigured && (
              <button
                type="button"
                onClick={signInGoogle}
                className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-[7px] border border-[#1577AA] text-[#1577AA] hover:bg-[#EDF7FD] cursor-pointer"
              >
                <KeyRound className="w-3.5 h-3.5" />
                Cấp quyền đọc Google Sheets
              </button>
            )}
            <button
              type="button"
              disabled={isInspectingSources || anySourceSyncing}
              onClick={() => void inspectDataSourcesNow(undefined, false)}
              className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-[7px] border border-[#232B78]/30 bg-[#EEF1F9] hover:bg-[#E2E8F8] text-[#232B78] disabled:opacity-60 cursor-pointer"
            >
              <SearchCheck className="w-3.5 h-3.5" />
              {isInspectingSources ? 'Đang kiểm tra...' : 'Kiểm tra tất cả nguồn (READ-ONLY)'}
            </button>
            <button
              type="button"
              disabled={anySourceSyncing || isInspectingSources}
              onClick={() => void syncAllDataSourcesNow(false)}
              className="min-h-[36px] inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-[7px] bg-[#1577AA] hover:bg-[#11628E] text-white disabled:opacity-60 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${anySourceSyncing ? 'animate-spin' : ''}`} />
              {anySourceSyncing ? 'Đang đồng bộ...' : 'Đồng bộ tất cả nguồn hợp lệ'}
            </button>
          </div>
        </div>

        {/* Backend API Health Warning (chỉ hiện rõ ràng khi máy chủ API gặp sự cố hoặc trả HTML/trống) */}
        {backendHealth.checked && !backendHealth.available && (
          <div className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] p-3.5 text-xs text-[#991B1B] space-y-2">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="flex items-start gap-2">
                <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-[#DC2626]" />
                <div>
                  <div className="font-semibold">
                    Không thể kết nối máy chủ đồng bộ API (/api/health).
                  </div>
                  <p className="mt-0.5 text-[#7F1D1D]">
                    {backendHealth.technicalError?.serverMessage ||
                      'Backend API hiện chưa phản hồi JSON hợp lệ trên cùng tên miền. Kiểm tra triển khai Cloudflare Worker (kna-financial-map) và định tuyến /api/*.'}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void refreshBackendHealth()}
                  className="px-2.5 py-1 rounded border border-[#DC2626]/40 bg-white text-[#B91C1C] hover:bg-[#FEE2E2] font-medium cursor-pointer"
                >
                  Kiểm tra lại API
                </button>
                {(backendHealth.technicalError || lastApiTechnicalError) && (
                  <button
                    type="button"
                    onClick={() => setShowBackendTechError((v) => !v)}
                    className="px-2.5 py-1 rounded border border-[#DC2626]/30 bg-white/80 text-[#991B1B] hover:bg-white cursor-pointer"
                  >
                    {showBackendTechError ? 'Ẩn chi tiết kỹ thuật' : 'Xem chi tiết kỹ thuật'}
                  </button>
                )}
              </div>
            </div>
            {showBackendTechError && (backendHealth.technicalError || lastApiTechnicalError) && (
              <div className="rounded border border-[#FECACA] bg-white/90 p-2.5 font-mono text-[11px] text-[#7F1D1D] space-y-0.5">
                {(() => {
                  const tech = backendHealth.technicalError || lastApiTechnicalError!;
                  return (
                    <>
                      <div>Endpoint: {tech.endpoint}</div>
                      <div>HTTP Status: {tech.httpStatus} · Mã lỗi: {tech.code}</div>
                      <div>Request ID: {tech.requestId || 'Không có (không tới được API)'}</div>
                      <div>Thời điểm: {formatDateTimeVN(tech.timestamp)}</div>
                      {tech.contentType && <div>Content-Type: {tech.contentType}</div>}
                    </>
                  );
                })()}
              </div>
            )}
          </div>
        )}

        {saveError && (
          <div className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] p-3 text-xs text-[#B91C1C] flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{saveError}</span>
          </div>
        )}

        {/* 4 Summary Tiles */}
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3 text-xs">
          <div className="rounded-lg border border-[#DCE2F2] bg-[#F7F9FC] p-3">
            <div className="text-[11px] font-medium text-[#64748B]">Nguồn đang kết nối</div>
            <div className="mt-1 flex items-baseline gap-1.5">
              <span className="text-lg font-semibold text-[#232B78] tabular-nums">
                {sourceRegistry.connectedCount} / {sourceRegistry.totalSources}
              </span>
              <span className="text-[11px] text-[#475569]">
                ({sourceRegistry.configuredCount} đã cấu hình)
              </span>
            </div>
            <div className="mt-1 text-[11px] text-[#64748B]">
              {sourceRegistry.notConfiguredCount > 0 && `${sourceRegistry.notConfiguredCount} chưa cấu hình`}
              {sourceRegistry.notConfiguredCount > 0 && sourceRegistry.errorCount > 0 && ' · '}
              {sourceRegistry.errorCount > 0 && (
                <span className="text-[#B91C1C] font-medium">{sourceRegistry.errorCount} đang lỗi</span>
              )}
              {sourceRegistry.notConfiguredCount === 0 && sourceRegistry.errorCount === 0 && 'Không có nguồn lỗi'}
            </div>
          </div>

          <div className="rounded-lg border border-[#DCE2F2] bg-[#F7F9FC] p-3">
            <div className="text-[11px] font-medium text-[#64748B]">Tab thực tế phát hiện</div>
            <div className="mt-1 flex items-baseline gap-1.5">
              <span className="text-lg font-semibold text-[#232B78] tabular-nums">
                {sourceRegistry.totalDetectedTabs}
              </span>
              <span className="text-[11px] text-[#475569]">tab từ metadata Google Sheets</span>
            </div>
            <div className="mt-1 text-[11px] text-[#64748B]">
              Hiển thị theo metadata thực tế, không giả định cố định
            </div>
          </div>

          <div className="rounded-lg border border-[#DCE2F2] bg-[#F7F9FC] p-3">
            <div className="text-[11px] font-medium text-[#64748B]">Tab bắt buộc còn thiếu</div>
            <div className="mt-1 flex items-baseline gap-1.5">
              <span
                className={`text-lg font-semibold tabular-nums ${
                  sourceRegistry.totalMissingRequiredTabs > 0 ? 'text-[#B45309]' : 'text-[#047857]'
                }`}
              >
                {sourceRegistry.totalMissingRequiredTabs}
              </span>
              <span className="text-[11px] text-[#475569]">tab nghiệp vụ lõi</span>
            </div>
            <div className="mt-1 text-[11px] text-[#64748B]">
              Backend API:{' '}
              <span className={backendHealth.available ? 'text-[#047857] font-medium' : 'text-[#B91C1C] font-medium'}>
                {backendHealth.checked
                  ? backendHealth.available
                    ? `Sẵn sàng (v${backendHealth.version || '4.2.0'})`
                    : 'Chưa sẵn sàng'
                  : 'Đang kiểm tra...'}
              </span>
            </div>
          </div>

          <div className="rounded-lg border border-[#DCE2F2] bg-[#F7F9FC] p-3">
            <div className="text-[11px] font-medium text-[#64748B]">Đồng bộ gần nhất & Độ đầy đủ</div>
            <div className="mt-1 text-xs font-semibold text-[#232B78]">
              {formatDateTimeVN(sourceRegistry.lastSyncedAt)}
            </div>
            <div className="mt-1 text-[11px] text-[#475569] leading-snug">{completenessLabel}</div>
          </div>
        </div>
      </section>

      {/* 2. 4 INDEPENDENT SOURCE CARDS */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        {DATA_SOURCE_ORDER.map((key) => {
          const catalog = DATA_SOURCE_CATALOG[key];
          const item = sourceRegistry.items[key];
          const statusMeta = DATA_SOURCE_STATUS_META[item.status];
          const draftUrl = urlDrafts[key] ?? '';
          const draftCheck = validateSingleDraft(key, draftUrl);
          const isDirty = draftUrl.trim() !== (workspace.driveLinks?.[key]?.url ?? '').trim();
          const isCardSyncing = syncingSourceKeys.includes(key);
          const isCardSaving = savingKey === key;
          const canOpenSheet = draftCheck.ok && !draftCheck.empty;
          const hasTechError = Boolean(item.technicalError || item.lastError);
          const errorExpanded = Boolean(expandedErrors[key]);
          const verifiedDefaultUrl = VERIFIED_DEFAULT_SOURCE_URLS[key];

          return (
            <article
              key={key}
              className="bg-white rounded-xl border border-[#DCE2F2] p-5 flex flex-col justify-between gap-4"
            >
              <div className="space-y-3.5">
                {/* Card Header */}
                <div className="flex flex-wrap items-start justify-between gap-2 pb-3 border-b border-[#E6EBF7]">
                  <div className="space-y-0.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <FileSpreadsheet className="w-4 h-4 text-[#1577AA] shrink-0" />
                      <h3 className="text-sm font-semibold text-[#232B78] font-mono">
                        {catalog.sourceId}
                      </h3>
                      <span
                        className={`text-[10px] font-semibold px-2 py-0.5 rounded border ${
                          catalog.accessMode === 'READ_ONLY'
                            ? 'bg-[#F8FAFC] text-[#475569] border-[#CBD5E1]'
                            : 'bg-[#EEF1F9] text-[#232B78] border-[#C7D2FE]'
                        }`}
                      >
                        {catalog.accessMode === 'READ_ONLY' ? 'CHỈ ĐỌC (READ-ONLY)' : 'ĐỌC / GHI CÓ KIỂM SOÁT'}
                      </span>
                    </div>
                    <p className="text-xs font-medium text-[#1E293B]">{catalog.displayName}</p>
                    <p className="text-[11px] text-[#64748B]">
                      Đầu mối dữ liệu: {catalog.custodian}
                    </p>
                  </div>

                  <span
                    className={`text-[11px] font-semibold px-2.5 py-1 rounded-md border shrink-0 ${statusMeta.badgeClass}`}
                  >
                    {isCardSyncing ? 'Đang đồng bộ...' : statusMeta.labelVi}
                  </span>
                </div>

                {/* URL Input + Save */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor={`source-url-${key}`}
                      className="text-[11px] font-medium text-[#475569]"
                    >
                      Đường dẫn file Google Sheets (Spreadsheet URL)
                    </label>
                    {verifiedDefaultUrl && draftUrl.trim() !== verifiedDefaultUrl && (
                      <button
                        type="button"
                        onClick={() =>
                          setUrlDrafts((prev) => ({ ...prev, [key]: verifiedDefaultUrl }))
                        }
                        className="text-[11px] text-[#1577AA] hover:underline cursor-pointer"
                      >
                        Khôi phục URL KNA đã xác minh
                      </button>
                    )}
                  </div>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      id={`source-url-${key}`}
                      type="url"
                      value={draftUrl}
                      onChange={(e) =>
                        setUrlDrafts((prev) => ({ ...prev, [key]: e.target.value }))
                      }
                      placeholder={
                        key === 'investment'
                          ? 'Chưa cấu hình — dán URL file Google Sheets KNA_Dau_tu khi đã xác minh'
                          : 'https://docs.google.com/spreadsheets/d/<SPREADSHEET_ID>/edit'
                      }
                      className={`flex-1 px-3 py-2 text-xs rounded-lg border bg-white text-[#0F172A] focus:outline-none focus:ring-2 ${
                        !draftCheck.ok
                          ? 'border-[#DC2626] focus:ring-[#DC2626]/20'
                          : 'border-[#DCE2F2] focus:border-[#1577AA] focus:ring-[#1577AA]/20'
                      }`}
                    />
                    <button
                      type="button"
                      disabled={!draftCheck.ok || !isDirty || isCardSaving || savingAll}
                      onClick={() => void persistSourcesConfig(key)}
                      className="min-h-[34px] inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-[#232B78] hover:bg-[#1B2261] text-white disabled:opacity-45 cursor-pointer shrink-0"
                    >
                      <Save className="w-3.5 h-3.5" />
                      {isCardSaving ? 'Đang lưu...' : 'Lưu URL'}
                    </button>
                  </div>

                  {!draftCheck.ok && draftCheck.reason && (
                    <div className="flex items-start gap-1.5 text-[11px] text-[#B91C1C] bg-[#FEF2F2] border border-[#FECACA] rounded-md px-2.5 py-1.5">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      <span>{draftCheck.reason}</span>
                    </div>
                  )}

                  {key === 'investment' && draftCheck.empty && (
                    <div className="text-[11px] text-[#64748B] bg-[#F8FAFC] border border-[#E2E8F0] rounded-md px-2.5 py-1.5">
                      Nguồn đầu tư hiện chưa cấu hình URL file thực tế. Hệ thống giữ trạng thái <strong>Chưa cấu hình</strong>, không dùng link thư mục Drive và không tự ghi sang file khác; 3 nguồn còn lại vẫn hoạt động độc lập bình thường.
                    </div>
                  )}
                </div>

                {/* Metadata & Permissions Grid */}
                <div className="grid grid-cols-2 gap-2.5 text-[11px] bg-[#F7F9FC] border border-[#E6EBF7] rounded-lg p-3">
                  <div>
                    <div className="text-[#64748B]">Spreadsheet ID</div>
                    <div className="font-mono text-[#0F172A] truncate mt-0.5" title={item.spreadsheetId || ''}>
                      {item.spreadsheetId || 'Chưa có'}
                    </div>
                  </div>
                  <div>
                    <div className="text-[#64748B]">Quyền truy cập</div>
                    <div className="text-[#0F172A] font-medium mt-0.5">
                      {item.readPermission === 'granted'
                        ? catalog.accessMode === 'READ_ONLY'
                          ? 'Đọc hợp lệ (READ-ONLY)'
                          : 'Đọc/Ghi hợp lệ'
                        : item.readPermission === 'denied'
                          ? 'Từ chối quyền (403)'
                          : item.status === 'AUTH_REQUIRED'
                            ? 'Cần cấp lại OAuth'
                            : item.readPermission === 'not_configured'
                              ? 'Chưa cấu hình'
                              : 'Chưa xác minh'}
                    </div>
                  </div>
                  <div>
                    <div className="text-[#64748B]">Số tab phát hiện / Dòng hợp lệ</div>
                    <div className="text-[#0F172A] font-medium mt-0.5 tabular-nums">
                      {item.detectedTabCount > 0 ? `${item.detectedTabCount} tab thực tế` : 'Chưa kiểm tra'}
                      {item.lastCheckedAt && ` · ${item.validRowCount.toLocaleString('vi-VN')} dòng`}
                      {item.reviewRowCount > 0 && (
                        <span className="text-[#B45309]"> ({item.reviewRowCount} cần rà soát)</span>
                      )}
                    </div>
                  </div>
                  <div>
                    <div className="text-[#64748B]">Kiểm tra / Đồng bộ gần nhất</div>
                    <div className="text-[#0F172A] mt-0.5">
                      {item.lastSyncedAt
                        ? `Đồng bộ: ${formatDateTimeVN(item.lastSyncedAt)}`
                        : item.lastCheckedAt
                          ? `Kiểm tra: ${formatDateTimeVN(item.lastCheckedAt)}`
                          : 'Chưa thực hiện'}
                    </div>
                  </div>
                </div>

                {/* Real Tabs & Mapping Badges */}
                <div className="space-y-1.5">
                  <div className="text-[11px] font-medium text-[#475569]">
                    Mapping tab nghiệp vụ ({item.spreadsheetTitle || catalog.sourceId})
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {item.tabMappings.map((tm) => {
                      const isDetected = tm.found;
                      const isMissingReq = Boolean(item.lastCheckedAt && tm.required && !tm.found);
                      const chipClass = isDetected
                        ? 'bg-[#ECFDF5] text-[#047857] border-[#A7F3D0]'
                        : isMissingReq
                          ? 'bg-[#FEF2F2] text-[#B91C1C] border-[#FECACA]'
                          : 'bg-[#F8FAFC] text-[#64748B] border-[#E2E8F0]';
                      return (
                        <span
                          key={tm.mappingId}
                          title={`${tm.businessName}${tm.matchedTitle ? ` · Tab thực tế: ${tm.matchedTitle}` : ''}${typeof tm.sheetId === 'number' ? ` (sheetId: ${tm.sheetId})` : ''}`}
                          className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] rounded border ${chipClass}`}
                        >
                          {isDetected && <CheckCircle2 className="w-3 h-3 shrink-0" />}
                          {isMissingReq && <AlertTriangle className="w-3 h-3 shrink-0" />}
                          <span>{tm.matchedTitle || tm.expectedTabName}</span>
                          {!tm.required && !isDetected && (
                            <span className="text-[10px] opacity-80">(tùy chọn)</span>
                          )}
                        </span>
                      );
                    })}
                  </div>
                  {key === 'department' && (
                    <p className="text-[11px] text-[#64748B]">
                      Lịch thu tiền được quản lý trực tiếp trong tab <strong>Danh mục hợp đồng</strong> (không yêu cầu tab riêng).
                    </p>
                  )}
                </div>

                {/* Inline Error Summary + Expandable Technical Details */}
                {hasTechError && (
                  <div className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] p-2.5 text-[11px] text-[#991B1B] space-y-1.5">
                    <div className="flex items-start gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[#DC2626]" />
                      <span>{item.lastError || item.technicalError?.message}</span>
                    </div>
                    {errorExpanded && item.technicalError && (
                      <div className="rounded border border-[#FECACA] bg-white/90 p-2 font-mono text-[10px] text-[#7F1D1D] space-y-0.5">
                        <div>Endpoint: {item.technicalError.endpoint}</div>
                        <div>
                          HTTP: {item.technicalError.httpStatus} · Code: {item.technicalError.code}
                        </div>
                        <div>Request ID: {item.technicalError.requestId || 'N/A'}</div>
                        <div>Thời điểm: {formatDateTimeVN(item.technicalError.timestamp)}</div>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Per-Card 4 Actions */}
              <div className="pt-3 border-t border-[#E6EBF7] flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={isInspectingSources || isCardSyncing || !canOpenSheet}
                  onClick={() => void inspectDataSourcesNow([key], false)}
                  className="min-h-[32px] inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md border border-[#DCE2F2] bg-white hover:bg-[#F7F9FC] text-[#232B78] disabled:opacity-45 cursor-pointer"
                >
                  <SearchCheck className="w-3.5 h-3.5 text-[#1577AA]" />
                  Kiểm tra kết nối
                </button>
                <button
                  type="button"
                  disabled={isCardSyncing || isInspectingSources || !canOpenSheet}
                  onClick={() => void syncDataSourceNow(key, false)}
                  className="min-h-[32px] inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md bg-[#1577AA] hover:bg-[#11628E] text-white disabled:opacity-45 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isCardSyncing ? 'animate-spin' : ''}`} />
                  {isCardSyncing ? 'Đang đồng bộ...' : 'Đồng bộ nguồn này'}
                </button>
                {canOpenSheet ? (
                  <a
                    href={draftUrl.trim()}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-h-[32px] inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md border border-[#DCE2F2] bg-white hover:bg-[#F7F9FC] text-[#334155]"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    Mở Google Sheets
                  </a>
                ) : (
                  <span className="min-h-[32px] inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md border border-[#E2E8F0] bg-[#F8FAFC] text-[#94A3B8]">
                    <ExternalLink className="w-3.5 h-3.5" />
                    Mở Google Sheets
                  </span>
                )}
                {hasTechError && (
                  <button
                    type="button"
                    onClick={() =>
                      setExpandedErrors((prev) => ({ ...prev, [key]: !prev[key] }))
                    }
                    className="min-h-[32px] inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md border border-[#FECACA] bg-[#FEF2F2] hover:bg-[#FEE2E2] text-[#B91C1C] cursor-pointer ml-auto"
                  >
                    {errorExpanded ? (
                      <ChevronDown className="w-3.5 h-3.5" />
                    ) : (
                      <ChevronRight className="w-3.5 h-3.5" />
                    )}
                    Xem chi tiết lỗi
                  </button>
                )}
              </div>
            </article>
          );
        })}
      </div>

      {/* 3. LỊCH ĐỒNG BỘ & QUY ƯỚC NGÀY DỰ BÁO */}
      <section className="bg-white rounded-xl border border-[#DCE2F2] p-5 space-y-4 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Clock className="w-4 h-4 text-[#1577AA]" />
            <h3 className="text-sm font-semibold text-[#232B78]">
              Lịch tự động đồng bộ &amp; Quy ước ngày định kỳ
            </h3>
          </div>
          <button
            type="button"
            disabled={savingAll}
            onClick={() => void persistSourcesConfig()}
            className="min-h-[36px] inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-medium rounded-[7px] bg-[#232B78] hover:bg-[#1B2261] text-white disabled:opacity-60 cursor-pointer"
          >
            <Save className="w-3.5 h-3.5" />
            {savingAll ? 'Đang lưu cấu hình...' : 'Lưu toàn bộ cấu hình nguồn'}
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <label className="flex items-start gap-2.5 p-3 rounded-lg border border-[#E6EBF7] bg-[#F7F9FC] cursor-pointer">
            <input
              type="checkbox"
              checked={autoSyncEnabled}
              onChange={(e) => setAutoSyncEnabled(e.target.checked)}
              className="mt-0.5 rounded border-[#CBD5E1] text-[#1577AA]"
            />
            <div>
              <div className="font-medium text-[#0F172A]">Tự động làm mới khi tab đang mở</div>
              <div className="text-[11px] text-[#64748B] mt-0.5">
                Tự giãn thời gian chờ khi có lỗi mạng và khóa chống chạy trùng giữa các tab trình duyệt.
              </div>
            </div>
          </label>

          <div className="p-3 rounded-lg border border-[#E6EBF7] bg-[#F7F9FC] space-y-1.5">
            <label htmlFor="auto-sync-interval" className="block font-medium text-[#0F172A]">
              Chu kỳ kiểm tra (giây)
            </label>
            <select
              id="auto-sync-interval"
              value={autoSyncIntervalSec}
              onChange={(e) => setAutoSyncIntervalSec(Number(e.target.value) || 30)}
              className="w-full px-2.5 py-1.5 rounded border border-[#DCE2F2] bg-white text-[#0F172A]"
            >
              <option value={30}>30 giây</option>
              <option value={60}>1 phút</option>
              <option value={180}>3 phút</option>
              <option value={300}>5 phút</option>
            </select>
          </div>

          <div className="p-3 rounded-lg border border-[#E6EBF7] bg-[#F7F9FC] space-y-1.5">
            <label htmlFor="recurring-convention" className="block font-medium text-[#0F172A]">
              Quy ước ngày chi định kỳ
            </label>
            <select
              id="recurring-convention"
              value={recurringDateConvention}
              onChange={(e) =>
                setRecurringDateConvention(e.target.value as RecurringDateConvention)
              }
              className="w-full px-2.5 py-1.5 rounded border border-[#DCE2F2] bg-white text-[#0F172A]"
            >
              <option value="last_friday_of_month">Thứ Sáu cuối tháng (Mặc định KNA)</option>
              <option value="end_of_month_clamp">Chốt ngày cuối tháng không tràn ngày</option>
            </select>
          </div>
        </div>
      </section>

      {/* 4. CẤU HÌNH NÂNG CAO (LEGACY — FILE TỔNG 5 BẢNG LÕI, THU GỌN MẶC ĐỊNH) */}
      <details className="bg-white rounded-xl border border-[#DCE2F2] p-5 text-xs">
        <summary className="cursor-pointer font-semibold text-[#232B78] flex items-center gap-2 select-none">
          <Wrench className="w-4 h-4 text-[#64748B]" />
          <span>Cấu hình nâng cao — File tổng 5 bảng lõi (Tương thích cũ · Tùy chọn)</span>
        </summary>

        <div className="mt-4 pt-4 border-t border-[#E6EBF7] space-y-4">
          <div className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3 text-[#475569] leading-relaxed">
            <strong>Lưu ý kiến trúc V4.2:</strong> Hệ thống hiện vận hành mặc định theo chế độ{' '}
            <strong>Nhiều nguồn độc lập (MULTI_SOURCE)</strong>. Trường File tổng 5 bảng lõi bên dưới chỉ giữ lại cho mục đích tương thích ngược; nếu bỏ trống hoặc không dùng sẽ <strong>không</strong> chặn 4 nguồn Google Sheets độc lập.
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label htmlFor="data-source-mode" className="block font-medium text-[#0F172A]">
                Chế độ nguồn dữ liệu vận hành
              </label>
              <select
                id="data-source-mode"
                value={dataSourceMode}
                onChange={(e) => setDataSourceMode(e.target.value as DataSourceMode)}
                className="w-full px-3 py-2 rounded-lg border border-[#DCE2F2] bg-white text-[#0F172A]"
              >
                <option value="MULTI_SOURCE">Nhiều file Google Sheets độc lập (Khuyến nghị)</option>
                <option value="LEGACY_SINGLE_FILE">File tổng 5 bảng lõi (Legacy)</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="legacy-live-sheet-url" className="block font-medium text-[#0F172A]">
                URL File tổng 5 bảng lõi (Tùy chọn)
              </label>
              <input
                id="legacy-live-sheet-url"
                type="url"
                value={legacySheetUrl}
                onChange={(e) => setLegacySheetUrl(e.target.value)}
                placeholder="Để trống khi dùng 4 nguồn Google Sheets độc lập"
                className={`w-full px-3 py-2 rounded-lg border bg-white text-[#0F172A] ${
                  legacyUrlCheck && legacyUrlCheck.kind !== 'valid' ? 'border-[#DC2626]' : 'border-[#DCE2F2]'
                }`}
              />
              {isLegacyDriveFolder && (
                <div className="text-[11px] text-[#B91C1C] bg-[#FEF2F2] border border-[#FECACA] rounded px-2.5 py-1.5">
                  Cảnh báo: Trường này đang chứa liên kết thư mục Google Drive và sẽ không được sử dụng làm nguồn dữ liệu.
                </div>
              )}
              {legacyUrlCheck && legacyUrlCheck.kind !== 'valid' && !isLegacyDriveFolder && (
                <div className="text-[11px] text-[#B91C1C]">{legacyUrlCheck.message}</div>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            <div>
              <label className="block text-[11px] font-medium text-[#475569] mb-1">
                Tab Hợp đồng (Legacy)
              </label>
              <input
                type="text"
                value={tabContracts}
                onChange={(e) => setTabContracts(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded border border-[#DCE2F2] bg-white"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-[#475569] mb-1">
                Tab Tiền thực nhận (Legacy)
              </label>
              <input
                type="text"
                value={tabReceipts}
                onChange={(e) => setTabReceipts(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded border border-[#DCE2F2] bg-white"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-[#475569] mb-1">
                Tab Chi phí (Legacy)
              </label>
              <input
                type="text"
                value={tabExpenses}
                onChange={(e) => setTabExpenses(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded border border-[#DCE2F2] bg-white"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-[#475569] mb-1">
                Tab Giao dịch thu chi (Legacy)
              </label>
              <input
                type="text"
                value={tabTransactions}
                onChange={(e) => setTabTransactions(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded border border-[#DCE2F2] bg-white"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-[#475569] mb-1">
                Tab Đầu tư (Legacy)
              </label>
              <input
                type="text"
                value={tabInvestments}
                onChange={(e) => setTabInvestments(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded border border-[#DCE2F2] bg-white"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-[#475569] mb-1">
                Tab Nhật ký quỹ
              </label>
              <input
                type="text"
                value={tabCommonFundJournal}
                onChange={(e) => setTabCommonFundJournal(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded border border-[#DCE2F2] bg-white"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
            <div className="flex items-center gap-1.5 text-[11px] text-[#64748B]">
              <Server className="w-3.5 h-3.5" />
              <span>
                Đầu mối máy chủ:{' '}
                {serverSyncCapabilities?.serverServiceAccountConfigured
                  ? 'Có Service Account máy chủ'
                  : 'Dùng Google OAuth Token phiên Admin'}
              </span>
            </div>
            <div className="flex items-center gap-2">
              {dataSourceMode === 'LEGACY_SINGLE_FILE' && legacySheetUrl.trim() && (
                <button
                  type="button"
                  disabled={isSyncingSheet}
                  onClick={() => void syncLiveGoogleSheetNow(false, 'manual')}
                  className="min-h-[34px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-[#1577AA] text-[#1577AA] hover:bg-[#EDF7FD] cursor-pointer"
                >
                  <Database className="w-3.5 h-3.5" />
                  Đồng bộ 5 bảng lõi (Legacy)
                </button>
              )}
              <button
                type="button"
                disabled={savingAll}
                onClick={() => void persistSourcesConfig()}
                className="min-h-[34px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-[#232B78] hover:bg-[#1B2261] text-white cursor-pointer"
              >
                <Lock className="w-3.5 h-3.5" />
                Lưu cấu hình nâng cao
              </button>
            </div>
          </div>
        </div>
      </details>
    </div>
  );
};
