import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Database,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react';
import { useFinance } from '../context/FinanceContext.tsx';
import {
  computeThreeReliabilityStates,
  type ReliabilityTone,
} from '../domain/displayHelpers.ts';
import {
  analyzeReceiptAllocations,
  computeContractSummary,
  computeExpenseMetrics,
  computeMonthlyReconciliation,
  isActiveRecord,
} from '../domain/engine.ts';
import type { PaginatedLedgerCollection, RequiredSheetTabKey } from '../domain/types.ts';
import { InfoTooltip } from './InfoTooltip.tsx';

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

function getToneClasses(tone: ReliabilityTone): {
  card: string;
  value: string;
  iconColor: string;
} {
  switch (tone) {
    case 'danger':
      return {
        card: 'border-[#DC2626]/35 bg-[#FEF2F2]',
        value: 'text-[#991B1B]',
        iconColor: 'text-[#DC2626]',
      };
    case 'warning':
      return {
        card: 'border-[#DF8B42]/50 bg-[#FEF6EE]',
        value: 'text-[#7C3F12]',
        iconColor: 'text-[#B45309]',
      };
    case 'ok':
      return {
        card: 'border-[#DCE2F2] bg-[#F7F9FC]',
        value: 'text-[#232B78]',
        iconColor: 'text-[#1577AA]',
      };
    default:
      return {
        card: 'border-[#DCE2F2] bg-[#F7F9FC]',
        value: 'text-[#475569]',
        iconColor: 'text-[#64748B]',
      };
  }
}

interface DataCompletenessBannerProps {
  /** Nếu truyền tabKey, hiển thị thống kê riêng cho bảng/sổ đó (dùng trong Sổ sách & Đối chiếu / Đầu tư). */
  focusTabKey?: RequiredSheetTabKey;
  focusCollection?: PaginatedLedgerCollection;
  compact?: boolean;
  /** Cho phép truyền số cảnh báo đã tính sẵn từ view cha (nếu có) để đồng nhất 100%. */
  actionAlertsTotal?: number;
  actionAlertsHigh?: number;
}

/**
 * Dải 3 trạng thái độc lập về độ tin cậy báo cáo (P1.4):
 * 1) Nguồn dữ liệu đã tải đủ hay chưa
 * 2) Cảnh báo nghiệp vụ còn bao nhiêu mục
 * 3) Đối chiếu sao kê đến đâu (phân biệt rõ "Chưa có dữ liệu" với "Đã đối chiếu")
 * Khi bình thường hiển thị gọn và cho phép mở chi tiết kỹ thuật; khi có lỗi/cảnh báo sẽ làm nổi bật.
 */
export function DataCompletenessBanner({
  focusTabKey,
  focusCollection,
  compact = false,
  actionAlertsTotal: externalAlertTotal,
  actionAlertsHigh: externalAlertHigh,
}: DataCompletenessBannerProps) {
  const {
    mode,
    currentUser,
    workspace,
    contracts,
    expenses,
    transactions,
    receiptAllocations,
    bankAccounts,
    bankStatementCheckpoints,
    entityFilter,
    cutoffDateISO,
    selectedYear,
    reportAggregate,
    collectionCompleteness,
    isLoadingLedgers,
    isDatasetComplete,
    reloadFullLiveLedgers,
    setActiveTab,
    openArchiveView,
  } = useFinance();

  const [detailsOpen, setDetailsOpen] = useState(false);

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

  // Suy ra số cảnh báo nghiệp vụ từ đúng tập dữ liệu hiện tại nếu view cha không truyền sẵn
  const computedAlerts = useMemo(() => {
    if (typeof externalAlertTotal === 'number' && typeof externalAlertHigh === 'number') {
      return { total: externalAlertTotal, high: externalAlertHigh };
    }
    let total = 0;
    let high = 0;

    const scopedContracts = contracts.filter(
      (c) => isActiveRecord(c) && (entityFilter === 'ALL' || c.entityId === entityFilter),
    );
    const scopedExpenses = expenses.filter(
      (e) => isActiveRecord(e) && (entityFilter === 'ALL' || e.entityId === entityFilter),
    );
    const scopedTx = transactions.filter(
      (t) => isActiveRecord(t) && (entityFilter === 'ALL' || t.entityId === entityFilter),
    );
    const scopedAllocs = receiptAllocations.filter(
      (a) => isActiveRecord(a) && (entityFilter === 'ALL' || a.entityId === entityFilter),
    );

    const allocAnalysis = analyzeReceiptAllocations({
      transactions: scopedTx,
      allocations: scopedAllocs,
      contracts: scopedContracts,
    });

    for (const c of scopedContracts) {
      const sum = computeContractSummary(c, transactions, cutoffDateISO, receiptAllocations, allocAnalysis);
      for (const inst of sum.installmentStates) {
        if (inst.isOverdue && inst.remaining > 0) {
          total += 1;
          high += 1;
        } else if (!inst.dueDate && inst.remaining > 0) {
          total += 1;
        }
      }
    }

    for (const exp of scopedExpenses) {
      if (exp.status === 'rejected') continue;
      const m = computeExpenseMetrics(exp, cutoffDateISO);
      if (m.isOverdue && m.remainingExpected > 0) {
        total += 1;
        high += 1;
      }
    }

    for (const oa of allocAnalysis.overAllocatedTransactions) {
      if (oa.blockedExcessAmount > 0) {
        total += 1;
        high += 1;
      }
    }
    for (const _un of allocAnalysis.unmatchedAllocations) {
      total += 1;
      high += 1;
    }
    for (const _ua of allocAnalysis.unallocatedOperatingTransactions) {
      total += 1;
    }
    for (const tx of transactions) {
      if (!tx.syncReviewRequired) continue;
      if (entityFilter !== 'ALL' && tx.entityId !== entityFilter) continue;
      total += 1;
    }

    return { total, high };
  }, [
    externalAlertTotal,
    externalAlertHigh,
    contracts,
    expenses,
    transactions,
    receiptAllocations,
    entityFilter,
    cutoffDateISO,
  ]);

  const reconciliationRows = useMemo(
    () =>
      computeMonthlyReconciliation({
        year: selectedYear,
        transactions,
        entityFilter,
        bankAccounts,
        bankStatementCheckpoints,
      }),
    [selectedYear, transactions, entityFilter, bankAccounts, bankStatementCheckpoints],
  );

  const reliability = useMemo(
    () =>
      computeThreeReliabilityStates({
        reportAggregate,
        isDatasetComplete,
        isLoadingLedgers,
        focusTabKey,
        actionAlertsTotal: computedAlerts.total,
        actionAlertsHigh: computedAlerts.high,
        reconciliationRows,
        reconciliationYear: selectedYear,
      }),
    [
      reportAggregate,
      isDatasetComplete,
      isLoadingLedgers,
      focusTabKey,
      computedAlerts.total,
      computedAlerts.high,
      reconciliationRows,
      selectedYear,
    ],
  );

  const hasStructuralFailure = focusTabKey
    ? Boolean(focusedTabReport && !focusedTabReport.complete)
    : !reportAggregate.allRequiredTabsValid;
  const hasIncompleteLoad = focusCollection
    ? Boolean(focusedColEntry && !focusedColEntry.isComplete && !focusedColEntry.isLoading)
    : !isDatasetComplete && !isLoadingLedgers;

  const sourceStyle = getToneClasses(reliability.source.tone);
  const alertsStyle = getToneClasses(reliability.alerts.tone);
  const reconStyle = getToneClasses(reliability.reconciliation.tone);

  const renderToneIcon = (tone: ReliabilityTone, className: string) => {
    if (tone === 'danger') return <ShieldAlert className={`w-4 h-4 shrink-0 ${className}`} aria-hidden="true" />;
    if (tone === 'warning') return <AlertTriangle className={`w-4 h-4 shrink-0 ${className}`} aria-hidden="true" />;
    return <CheckCircle2 className={`w-4 h-4 shrink-0 ${className}`} aria-hidden="true" />;
  };

  return (
    <div className="space-y-2.5">
      {unpublished && (
        <div className="rounded-xl border border-[#DC2626]/40 bg-[#FEF2F2] p-3.5 text-[#7F1D1D]">
          <div className="flex flex-wrap items-start justify-between gap-2.5">
            <div className="flex items-start gap-2.5 min-w-0">
              <ShieldAlert className="w-5 h-5 text-[#DC2626] shrink-0 mt-0.5" aria-hidden="true" />
              <div className="min-w-0 text-sm">
                <p className="font-semibold text-[#991B1B]">
                  Dữ liệu mới từ Google Sheets chưa được công bố (lần thử v{unpublished.attemptedSyncVersion} lúc{' '}
                  {formatDateTimeVN(unpublished.attemptedAt)})
                </p>
                <p className="mt-1 text-xs sm:text-sm text-[#7F1D1D] leading-relaxed">
                  {unpublished.reason} Hệ thống đang giữ nguyên bản hợp lệ gần nhất (cập nhật{' '}
                  {formatDateTimeVN(updatedAtISO)}) để bảo toàn báo cáo tài chính.
                </p>
              </div>
            </div>
            {currentUser.role === 'admin' && (
              <button
                type="button"
                onClick={() => setActiveTab('admin')}
                className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[7px] border border-[#DC2626]/35 bg-white hover:bg-[#FEE2E2] text-xs font-semibold text-[#991B1B] shrink-0 cursor-pointer"
              >
                Xem lỗi &amp; Khắc phục
              </button>
            )}
          </div>
        </div>
      )}

      <div
        className={`rounded-xl border bg-white ${
          reliability.source.tone === 'danger' ? 'border-[#DC2626]/40' : 'border-[#DCE2F2]'
        } ${compact ? 'p-3' : 'p-3.5 sm:p-4'}`}
      >
        {/* 3 trạng thái độc lập: Nguồn dữ liệu · Cảnh báo nghiệp vụ · Đối chiếu sao kê */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
          {/* 1. Nguồn dữ liệu */}
          <div className={`rounded-lg border px-3 py-2.5 ${sourceStyle.card}`}>
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-start gap-2 min-w-0">
                {renderToneIcon(reliability.source.tone, `${sourceStyle.iconColor} mt-0.5`)}
                <div className="min-w-0">
                  <div className="flex items-center gap-1">
                    <span className="text-xs font-medium text-[#475569]">
                      {reliability.source.label}
                    </span>
                    <InfoTooltip
                      label="Giải thích trạng thái Nguồn dữ liệu"
                      title="Độ đầy đủ bảng nguồn & Cách ly dòng lỗi"
                      content="Chỉ phản ánh việc tải và kiểm tra cấu trúc các bảng dữ liệu nguồn (không đồng nghĩa mọi nghiệp vụ đã kiểm tra xong). Dòng sai định dạng được cách ly riêng để bảo vệ KPI."
                    />
                  </div>
                  <p className={`text-xs sm:text-sm font-semibold mt-0.5 leading-snug ${sourceStyle.value}`}>
                    {reliability.source.value}
                  </p>
                </div>
              </div>
              {isLoadingLedgers && (
                <RefreshCw className="w-3.5 h-3.5 text-[#1577AA] animate-spin shrink-0 mt-0.5" aria-hidden="true" />
              )}
            </div>
          </div>

          {/* 2. Cảnh báo nghiệp vụ */}
          <div className={`rounded-lg border px-3 py-2.5 ${alertsStyle.card}`}>
            <div className="flex items-start gap-2 min-w-0">
              {renderToneIcon(reliability.alerts.tone, `${alertsStyle.iconColor} mt-0.5`)}
              <div className="min-w-0">
                <span className="text-xs font-medium text-[#475569] block">
                  {reliability.alerts.label}
                </span>
                <p className={`text-xs sm:text-sm font-semibold mt-0.5 leading-snug ${alertsStyle.value}`}>
                  {reliability.alerts.value}
                </p>
              </div>
            </div>
          </div>

          {/* 3. Đối chiếu sao kê */}
          <div className={`rounded-lg border px-3 py-2.5 ${reconStyle.card}`}>
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-start gap-2 min-w-0">
                {renderToneIcon(reliability.reconciliation.tone, `${reconStyle.iconColor} mt-0.5`)}
                <div className="min-w-0">
                  <span className="text-xs font-medium text-[#475569] block">
                    {reliability.reconciliation.label}
                  </span>
                  <p className={`text-xs sm:text-sm font-semibold mt-0.5 leading-snug ${reconStyle.value}`}>
                    {reliability.reconciliation.value}
                  </p>
                </div>
              </div>
              {reliability.reconciliation.tone !== 'neutral' && (
                <button
                  type="button"
                  onClick={() =>
                    openArchiveView({
                      subTab: 'reconciliation',
                      returnContext: {
                        fromTab: 'dashboard',
                        fromLabel: 'Tổng quan tài chính',
                        note: 'Đang xem tình trạng đối chiếu sao kê theo tháng.',
                      },
                    })
                  }
                  className="text-xs font-semibold text-[#1577AA] hover:text-[#232B78] underline underline-offset-2 shrink-0 cursor-pointer"
                >
                  Xem
                </button>
              )}
            </div>
          </div>
        </div>

        {(hasStructuralFailure || hasIncompleteLoad) && (
          <p className="text-xs sm:text-sm text-[#991B1B] mt-2.5 bg-[#FEF2F2] border border-[#DC2626]/25 rounded-lg px-3 py-2 leading-relaxed">
            {hasIncompleteLoad && (
              <span>
                Chưa tải đủ bản ghi sổ cái (
                {incompleteCollections
                  .map((c) => `${c.label}: ${c.loadedCount}/${c.serverCount ?? '?'}`)
                  .join(', ')}
                ). Tổng KPI có thể chưa phản ánh đủ toàn bộ dữ liệu.{' '}
              </span>
            )}
            {hasStructuralFailure && (
              <span>
                {reportAggregate.missingTabKeys.length > 0
                  ? `Thiếu ${reportAggregate.missingTabKeys.length} bảng bắt buộc. `
                  : ''}
                {reportAggregate.invalidStructureTabKeys.length > 0
                  ? `Sai cấu trúc cột ở ${reportAggregate.invalidStructureTabKeys.length} bảng. `
                  : ''}
                Báo cáo chưa được xác nhận đồng bộ hoàn tất cho đến khi bổ sung đủ 5 bảng chuẩn.
              </span>
            )}
          </p>
        )}

        {/* Thanh hành động & Mở rộng chi tiết nguồn / dòng lỗi / lịch sử đồng bộ */}
        <div className="mt-2.5 pt-2.5 border-t border-[#E6EBF7] flex flex-wrap items-center justify-between gap-2 text-xs text-[#475569]">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="inline-flex items-center gap-1">
              <Clock className="w-3.5 h-3.5 text-[#64748B]" aria-hidden="true" />
              Cập nhật: <strong className="font-mono text-[#232B78]">{formatDateTimeVN(updatedAtISO)}</strong>
            </span>
            {errorRows > 0 && (
              <span className="font-semibold text-[#991B1B]">
                · {errorRows.toLocaleString('vi-VN')} dòng lỗi cách ly
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {mode === 'live' && (hasIncompleteLoad || !compact) && (
              <button
                type="button"
                onClick={() => reloadFullLiveLedgers(false)}
                disabled={isLoadingLedgers}
                className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1 rounded-[7px] border border-[#DCE2F2] bg-white hover:bg-[#F7F9FC] text-xs font-semibold text-[#232B78] disabled:opacity-50 cursor-pointer"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 text-[#1577AA] ${isLoadingLedgers ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                Tải lại đủ dữ liệu
              </button>
            )}
            <button
              type="button"
              onClick={() => setDetailsOpen((prev) => !prev)}
              aria-expanded={detailsOpen}
              className="min-h-[36px] inline-flex items-center gap-1 px-2.5 py-1 rounded-[7px] border border-[#DCE2F2] bg-white hover:bg-[#F7F9FC] text-xs font-semibold text-[#232B78] cursor-pointer"
            >
              {detailsOpen ? (
                <>
                  Thu gọn chi tiết nguồn
                  <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
                </>
              ) : (
                <>
                  Chi tiết nguồn &amp; dòng lỗi{activeIssues.length > 0 ? ` (${activeIssues.length})` : ''}
                  <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                </>
              )}
            </button>
            {currentUser.role === 'admin' && (
              <button
                type="button"
                onClick={() => setActiveTab('admin')}
                className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1 rounded-[7px] border border-[#DCE2F2] bg-white hover:bg-[#EDF7FD] text-xs font-semibold text-[#1577AA] cursor-pointer"
              >
                Lịch sử đồng bộ
              </button>
            )}
          </div>
        </div>

        {/* Chi tiết kỹ thuật nguồn (thu gọn mặc định để giảm nhiễu thông thường) */}
        {detailsOpen && (
          <div className="mt-3 pt-3 border-t border-[#E6EBF7] grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <div className="flex flex-col">
              <span className="text-[#475569]">Số dòng nguồn</span>
              <span className="font-bold text-[#232B78] font-mono tabular-nums text-sm mt-0.5">
                {sourceRows.toLocaleString('vi-VN')}
              </span>
            </div>
            <div className="flex flex-col">
              <span className="text-[#475569]">Số dòng hợp lệ</span>
              <span className="font-bold text-[#1577AA] font-mono tabular-nums text-sm mt-0.5">
                {validRows.toLocaleString('vi-VN')}
              </span>
            </div>
            <div className="flex flex-col">
              <span className="text-[#475569]">Dòng lỗi (cách ly)</span>
              <span
                className={`font-bold font-mono tabular-nums text-sm mt-0.5 ${
                  errorRows > 0 ? 'text-[#DC2626]' : 'text-[#475569]'
                }`}
              >
                {errorRows.toLocaleString('vi-VN')}
              </span>
            </div>
            <div className="flex flex-col">
              <span className="text-[#475569] inline-flex items-center gap-1">
                <Database className="w-3 h-3" aria-hidden="true" />
                Bản ghi đã tải
              </span>
              <span
                className={`font-bold font-mono tabular-nums text-sm mt-0.5 ${
                  hasIncompleteLoad ? 'text-[#DC2626]' : 'text-[#232B78]'
                }`}
              >
                {totalLoadedDocs.toLocaleString('vi-VN')}
                {totalServerDocs !== null ? ` / ${totalServerDocs.toLocaleString('vi-VN')}` : ''}
              </span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
