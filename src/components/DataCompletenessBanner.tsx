import React from 'react';
import { RefreshCw } from 'lucide-react';
import { useFinance } from '../context/FinanceContext.tsx';
import { AlertBanner, Button } from '../design-system/index.ts';
import type { PaginatedLedgerCollection, RequiredSheetTabKey } from '../domain/types.ts';

function formatShortTime(iso: string): string {
  if (!iso) return '';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '';
  return dt.toLocaleString('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
    day: '2-digit',
    month: '2-digit',
  });
}

interface DataCompletenessBannerProps {
  /** Nếu truyền tabKey, kiểm tra riêng bảng dữ liệu đó. */
  focusTabKey?: RequiredSheetTabKey;
  focusCollection?: PaginatedLedgerCollection;
  compact?: boolean;
  actionAlertsTotal?: number;
  actionAlertsHigh?: number;
}

/**
 * Cảnh báo chất lượng dữ liệu theo nguyên tắc phân tầng (V2.3/V2.4):
 * - Khi dữ liệu đầy đủ, hợp lệ và ổn định: không hiển thị khối kỹ thuật trên giao diện nghiệp vụ.
 * - Khi có sự cố thực tế: sử dụng chuẩn AlertBanner thống nhất của Design System.
 */
export function DataCompletenessBanner({
  focusTabKey,
  focusCollection,
}: DataCompletenessBannerProps) {
  const {
    mode,
    currentUser,
    reportAggregate,
    collectionCompleteness,
    isLoadingLedgers,
    isDatasetComplete,
    reloadFullLiveLedgers,
    setActiveTab,
    canPerformModuleAction,
  } = useFinance();

  const focusedTabReport = focusTabKey
    ? reportAggregate.tabReports.find((r) => r.tabKey === focusTabKey)
    : undefined;
  const focusedColEntry = focusCollection
    ? collectionCompleteness[focusCollection]
    : undefined;

  const allEntries = Object.values(collectionCompleteness);
  const incompleteCollections = allEntries.filter((c) => !c.isComplete);
  const errorRows = focusedTabReport
    ? focusedTabReport.errorRows
    : reportAggregate.totalErrorRows;

  const unpublished = reportAggregate.unpublishedSync;
  const hasStructuralFailure = focusTabKey
    ? Boolean(focusedTabReport && !focusedTabReport.complete)
    : !reportAggregate.allRequiredTabsValid;
  const hasIncompleteLoad = focusCollection
    ? Boolean(focusedColEntry && !focusedColEntry.isComplete && !focusedColEntry.isLoading)
    : !isDatasetComplete && !isLoadingLedgers;

  const canOpenAdminDiagnostics = Boolean(
    currentUser.role === 'admin' || canPerformModuleAction('system_settings', 'view'),
  );

  // Khi dữ liệu đầy đủ và không có sự cố thực tế -> không chiếm diện tích giao diện nghiệp vụ
  if (!unpublished && !hasStructuralFailure && !hasIncompleteLoad && errorRows === 0) {
    return null;
  }

  const isCritical = Boolean(unpublished || hasStructuralFailure || hasIncompleteLoad);

  return (
    <AlertBanner
      tone={isCritical ? 'danger' : 'warning'}
      actions={
        <>
          {mode === 'live' && hasIncompleteLoad && (
            <Button
              variant="secondary"
              size="xs"
              loading={isLoadingLedgers}
              leftIcon={<RefreshCw className="w-3 h-3" />}
              onClick={() => reloadFullLiveLedgers(false)}
            >
              Tải lại
            </Button>
          )}
          {canOpenAdminDiagnostics && (
            <button
              type="button"
              onClick={() => setActiveTab('admin')}
              className="font-semibold underline underline-offset-2 hover:opacity-80 whitespace-nowrap cursor-pointer"
            >
              Nhật ký đồng bộ
            </button>
          )}
        </>
      }
    >
      {unpublished ? (
        <>
          <strong>Bản cập nhật gần nhất chưa được áp dụng</strong>
          {unpublished.attemptedAt ? ` (${formatShortTime(unpublished.attemptedAt)})` : ''}:{' '}
          {unpublished.reason} Đang hiển thị số liệu hợp lệ trước đó.
        </>
      ) : hasIncompleteLoad ? (
        <>
          <strong>Dữ liệu chưa tải đầy đủ</strong> (
          {incompleteCollections
            .map((c) => `${c.label}: ${c.loadedCount}/${c.serverCount ?? '?'}`)
            .join(', ')}
          ). Các chỉ số tổng hợp có thể chưa đầy đủ.
        </>
      ) : hasStructuralFailure ? (
        <>
          <strong>Thiếu hoặc sai cấu trúc bảng nguồn.</strong> Một số chỉ số tài chính có thể chưa phản ánh đủ số liệu.
        </>
      ) : (
        <>
          <strong>Có {errorRows.toLocaleString('vi-VN')} dòng lỗi định dạng</strong> đã được tách riêng để không làm sai lệch chỉ số tài chính.
        </>
      )}
    </AlertBanner>
  );
}
