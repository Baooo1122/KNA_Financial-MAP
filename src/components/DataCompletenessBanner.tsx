import React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Database,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react';
import { useFinance } from '../context/FinanceContext.tsx';
import type { PaginatedLedgerCollection, RequiredSheetTabKey } from '../domain/types.ts';

function formatDateTimeVN(iso: string): string {
  if (!iso) return 'Chưa đồng bộ';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  return dt.toLocaleString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

interface DataCompletenessBannerProps {
  /** Nếu truyền tabKey, hiển thị thống kê riêng cho tab/sổ đó (dùng trong Lưu trữ sổ sách / Đầu tư). */
  focusTabKey?: RequiredSheetTabKey;
  focusCollection?: PaginatedLedgerCollection;
  compact?: boolean;
}

/**
 * Thanh thông tin độ đầy đủ dữ liệu & chất lượng nguồn (số dòng nguồn, dòng hợp lệ, dòng lỗi, thời điểm cập nhật)
 * và cảnh báo nổi bật nếu thiếu 1/5 tab bắt buộc, sai cấu trúc hoặc tải thiếu dữ liệu Firestore.
 */
export function DataCompletenessBanner({
  focusTabKey,
  focusCollection,
  compact = false,
}: DataCompletenessBannerProps) {
  const {
    mode,
    currentUser,
    workspace,
    reportAggregate,
    collectionCompleteness,
    isLoadingLedgers,
    isDatasetComplete,
    reloadFullLiveLedgers,
    setActiveTab,
  } = useFinance();

  const focusedTabReport = focusTabKey
    ? reportAggregate.tabReports.find((r) => r.tabKey === focusTabKey)
    : undefined;
  const focusedColEntry = focusCollection
    ? collectionCompleteness[focusCollection]
    : undefined;

  const allEntries = Object.values(collectionCompleteness);
  const incompleteCollections = allEntries.filter((c) => !c.isComplete);
  const totalLoadedDocs = focusedColEntry
    ? focusedColEntry.loadedCount
    : allEntries.reduce((sum, c) => sum + c.loadedCount, 0);
  const totalServerDocs = focusedColEntry
    ? focusedColEntry.serverCount
    : allEntries.every((c) => c.serverCount !== null)
      ? allEntries.reduce((sum, c) => sum + (c.serverCount ?? 0), 0)
      : null;

  const sourceRows = focusedTabReport
    ? focusedTabReport.sourceRows
    : reportAggregate.totalSourceRows;
  const validRows = focusedTabReport
    ? focusedTabReport.validRows
    : reportAggregate.totalValidRows;
  const errorRows = focusedTabReport
    ? focusedTabReport.errorRows
    : reportAggregate.totalErrorRows;

  const updatedAtISO =
    reportAggregate.computedAt ||
    reportAggregate.updatedAt ||
    workspace.lastSheetsSyncAt ||
    workspace.updatedAt ||
    '';

  const unpublished = reportAggregate.unpublishedSync;
  const activeIssues = (
    unpublished?.validationIssues ??
    reportAggregate.validationIssues ??
    []
  ).filter((item) => !focusTabKey || item.tabKey === focusTabKey);
  const quarantinedErrorIssueCount = activeIssues.filter((i) => i.severity === 'error').length;

  const hasStructuralFailure = focusTabKey
    ? Boolean(focusedTabReport && !focusedTabReport.complete)
    : !reportAggregate.allRequiredTabsValid;
  const hasIncompleteLoad = focusCollection
    ? Boolean(focusedColEntry && !focusedColEntry.isComplete && !focusedColEntry.isLoading)
    : !isDatasetComplete && !isLoadingLedgers;
  const hasRowErrors = errorRows > 0 || quarantinedErrorIssueCount > 0;

  const severity: 'danger' | 'warning' | 'ok' =
    hasStructuralFailure || hasIncompleteLoad || Boolean(unpublished)
      ? 'danger'
      : hasRowErrors
        ? 'warning'
        : 'ok';

  const containerTone =
    severity === 'danger'
      ? 'border-rose-300 bg-rose-50/90 text-rose-950'
      : severity === 'warning'
        ? 'border-amber-300 bg-amber-50/80 text-amber-950'
        : 'border-slate-200 bg-white text-slate-800';

  const validTabCount = reportAggregate.tabReports.filter((r) => r.complete).length;

  return (
    <div className="space-y-2.5">
      {unpublished && (
        <div className="rounded-xl border border-rose-400 bg-rose-50 p-3.5 text-rose-950 shadow-xs">
          <div className="flex flex-wrap items-start justify-between gap-2.5">
            <div className="flex items-start gap-2.5 min-w-0">
              <ShieldAlert className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
              <div className="min-w-0 text-xs">
                <p className="font-bold uppercase tracking-wide text-rose-900">
                  Dữ liệu mới từ Google Sheet CHƯA ĐƯỢC CÔNG BỐ (bản thử v{unpublished.attemptedSyncVersion} lúc{' '}
                  {formatDateTimeVN(unpublished.attemptedAt)})
                </p>
                <p className="mt-1 text-rose-800 leading-relaxed">
                  {unpublished.reason} Hệ thống đang <strong>giữ nguyên bản hợp lệ gần nhất v{reportAggregate.syncVersion}</strong>{' '}
                  (cập nhật {formatDateTimeVN(updatedAtISO)}) để bảo toàn báo cáo tài chính.
                </p>
                <p className="mt-1 text-[11px] text-rose-700 font-mono">
                  Bản thử chưa công bố: {unpublished.totalSourceRows.toLocaleString('vi-VN')} dòng nguồn ·{' '}
                  {unpublished.totalValidRows.toLocaleString('vi-VN')} hợp lệ ·{' '}
                  {unpublished.totalErrorRows.toLocaleString('vi-VN')} dòng lỗi cách ly
                </p>
              </div>
            </div>
            {currentUser.role === 'admin' && (
              <button
                type="button"
                onClick={() => setActiveTab('admin')}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-rose-300 bg-white hover:bg-rose-100/70 text-xs font-semibold text-rose-800 shrink-0 cursor-pointer"
              >
                Xem lỗi & Khắc phục
              </button>
            )}
          </div>
        </div>
      )}

      <div className={`rounded-xl border ${containerTone} ${compact ? 'p-3' : 'p-4'} shadow-xs`}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            {severity === 'danger' ? (
              <ShieldAlert className="w-5 h-5 text-rose-600 shrink-0" />
            ) : severity === 'warning' ? (
              <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0" />
            ) : (
              <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
            )}
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-bold uppercase tracking-wider">
                  {hasStructuralFailure || hasIncompleteLoad
                    ? 'Cảnh báo: Dữ liệu báo cáo chưa đầy đủ hoặc sai cấu trúc nguồn'
                    : unpublished
                      ? `Đang hiển thị bản hợp lệ gần nhất v${reportAggregate.syncVersion} (${validTabCount}/5 tab)`
                      : hasRowErrors
                        ? `Đủ 5/5 tab nguồn · Đã cách ly ${Math.max(errorRows, quarantinedErrorIssueCount)} dòng lỗi cần xử lý`
                        : focusTabKey && focusedTabReport
                          ? `Nguồn "${focusedTabReport.matchedTabName || focusedTabReport.expectedLabel}" đầy đủ`
                          : `Dữ liệu báo cáo đầy đủ (${validTabCount}/5 tab bắt buộc)`}
                </span>
                {isLoadingLedgers && (
                  <span className="inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded bg-sky-100 text-sky-800">
                    <RefreshCw className="w-3 h-3 animate-spin" />
                    Đang tải đủ theo trang...
                  </span>
                )}
                {reportAggregate.computedBy === 'backend_api' && (
                  <span className="text-[11px] font-medium px-2 py-0.5 rounded bg-slate-100 text-slate-600">
                    Tổng hợp Backend · v{reportAggregate.syncVersion}
                  </span>
                )}
              </div>
              {(hasStructuralFailure || hasIncompleteLoad) && (
                <p className="text-xs text-rose-800 mt-1">
                  {hasIncompleteLoad && (
                    <span>
                      Phát hiện tải thiếu dữ liệu từ Firestore (
                      {incompleteCollections
                        .map((c) => `${c.label}: ${c.loadedCount}/${c.serverCount ?? '?'}`)
                        .join(', ')}
                      ). Tổng KPI có thể chưa phản ánh đủ toàn bộ sổ cái.{' '}
                    </span>
                  )}
                  {hasStructuralFailure && (
                    <span>
                      {reportAggregate.missingTabKeys.length > 0
                        ? `Thiếu ${reportAggregate.missingTabKeys.length} tab bắt buộc. `
                        : ''}
                      {reportAggregate.invalidStructureTabKeys.length > 0
                        ? `Sai cấu trúc cột ở ${reportAggregate.invalidStructureTabKeys.length} tab. `
                        : ''}
                      Báo cáo không được xác nhận đồng bộ hoàn tất cho đến khi bổ sung đủ 5 tab chuẩn.
                    </span>
                  )}
                </p>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {mode === 'live' && (hasIncompleteLoad || !compact) && (
              <button
                type="button"
                onClick={() => reloadFullLiveLedgers(false)}
                disabled={isLoadingLedgers}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 disabled:opacity-50 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isLoadingLedgers ? 'animate-spin' : ''}`} />
                Tải lại đủ dữ liệu
              </button>
            )}
            {currentUser.role === 'admin' && (
              <button
                type="button"
                onClick={() => setActiveTab('admin')}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer"
              >
                Chi tiết 5 tab{activeIssues.length > 0 ? ` (${activeIssues.length})` : ''}
              </button>
            )}
          </div>
        </div>

        {/* 4 chỉ số chất lượng nguồn bắt buộc: Dòng nguồn, Hợp lệ, Dòng lỗi cách ly, Thời điểm cập nhật + Đối chiếu bản ghi Firestore */}
        <div className="mt-3 pt-2.5 border-t border-slate-200/80 grid grid-cols-2 sm:grid-cols-5 gap-2.5 text-xs">
          <div className="flex flex-col">
            <span className="text-[11px] text-slate-500">Số dòng nguồn</span>
            <span className="font-bold text-slate-900 tabular-nums text-sm">
              {sourceRows.toLocaleString('vi-VN')}
            </span>
          </div>
          <div className="flex flex-col">
            <span className="text-[11px] text-slate-500">Số dòng hợp lệ</span>
            <span className="font-bold text-emerald-700 tabular-nums text-sm">
              {validRows.toLocaleString('vi-VN')}
            </span>
          </div>
          <div className="flex flex-col">
            <span className="text-[11px] text-slate-500">Dòng lỗi (cách ly)</span>
            <span
              className={`font-bold tabular-nums text-sm ${
                errorRows > 0 ? 'text-rose-700' : 'text-slate-700'
              }`}
            >
              {errorRows.toLocaleString('vi-VN')}
            </span>
          </div>
          <div className="flex flex-col">
            <span className="text-[11px] text-slate-500 inline-flex items-center gap-1">
              <Database className="w-3 h-3" />
              Bản ghi đã tải
            </span>
            <span
              className={`font-bold tabular-nums text-sm ${
                hasIncompleteLoad ? 'text-rose-700' : 'text-slate-900'
              }`}
            >
              {totalLoadedDocs.toLocaleString('vi-VN')}
              {totalServerDocs !== null ? ` / ${totalServerDocs.toLocaleString('vi-VN')}` : ''}
            </span>
          </div>
          <div className="flex flex-col col-span-2 sm:col-span-1">
            <span className="text-[11px] text-slate-500 inline-flex items-center gap-1">
              <Clock className="w-3 h-3" />
              Thời điểm cập nhật
            </span>
            <span className="font-semibold text-slate-800 tabular-nums text-xs mt-0.5">
              {formatDateTimeVN(updatedAtISO)}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}

