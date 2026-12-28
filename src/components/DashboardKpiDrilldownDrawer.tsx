import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  ExternalLink,
  X,
} from 'lucide-react';
import type {
  ArchiveDrilldown,
  MainTabId,
  NavigationReturnContext,
} from '../context/FinanceContext.tsx';
import { useAccessibleDialog } from '../hooks/useAccessibleDialog.ts';
import { KNA_DEFAULT_DRIVE_FOLDER } from '../domain/demoData.ts';
import {
  findRelatedAlertSuggestion,
  resolveExternalSourceLinkMeta,
  summarizeAlertCategories,
} from '../domain/displayHelpers.ts';
import {
  computeExpenseMetrics,
  formatDateVN,
  formatVND,
} from '../domain/engine.ts';
import {
  formatLiquidityMetricValue,
  type UnifiedLiquidityMetrics,
} from '../domain/liquidityMetrics.ts';
import type {
  CashBalanceBridge,
  ComputedContractSummary,
  ExpenseRecord,
  InvestmentAssetClass,
  InvestmentRecord,
  LowestBalancePoint,
  UserRole,
  WeeklyForecastBucket,
  WorkspaceConfig,
} from '../domain/types.ts';

export type DashboardDrilldownKind =
  | 'book_balance'
  | 'lowest_13w'
  | 'due_inflow_outflow'
  | 'action_required'
  | 'investments';

export interface DashboardActionItem {
  id: string;
  severity: 'high' | 'medium';
  code: string;
  entityId: string;
  title: string;
  detail: string;
  amount: number;
  /** Người phụ trách (nếu dữ liệu hiện có cung cấp) */
  owner?: string;
  /** Mốc thời gian liên quan (nếu có) */
  dateLabel?: string;
  /** Khóa đợt quá hạn để mở thẳng đúng mục trong luồng Đánh giá ở Dự báo */
  assessmentKey?: string;
  targetTab: 'contracts' | 'receipts' | 'expenses' | 'reconciliation';
  sheetTabKey?: 'contracts' | 'receipts' | 'expenses' | 'transactions' | 'investments';
  /** Nhãn thao tác cụ thể giúp người mới biết bấm vào sẽ mở việc gì */
  actionLabel?: string;
  /** Cho phép mở nhanh bàn Đánh giá khoản quá hạn (3 trường hợp) trên Dự báo 13 tuần */
  allowForecastEval?: boolean;
  /** Cho phép Root Admin mở trực tiếp Modal đối soát chứng từ sai mã đợt */
  reconcileContractId?: string;
  reconcileSourceId?: string;
}

interface DashboardKpiDrilldownDrawerProps {
  openKind: DashboardDrilldownKind | null;
  onClose: () => void;
  workspace: WorkspaceConfig;
  userRole: UserRole;
  entityLabel: string;
  cutoffDateISO: string;
  cashBridge: CashBalanceBridge;
  liquidityMetrics?: UnifiedLiquidityMetrics;
  lowestPoint: LowestBalancePoint | null;
  lowestBucket: WeeklyForecastBucket | null;
  /** Tuần cụ thể người dùng vừa bấm trên biểu đồ (nếu khác tuần chạm đáy) */
  selectedBucket?: WeeklyForecastBucket | null;
  onSelectLowestWeek?: () => void;
  contractSummaries: ComputedContractSummary[];
  scopedExpenses: ExpenseRecord[];
  scopedInvestments: InvestmentRecord[];
  actionItems: DashboardActionItem[];
  onOpenArchive: (drilldown: ArchiveDrilldown) => void;
  onOpenForecastOverdueEval: (
    assessmentKey: string,
    returnContext?: NavigationReturnContext,
  ) => void;
  onOpenTab: (tab: MainTabId) => void;
}

const ASSET_LABELS: Record<InvestmentAssetClass, string> = {
  term_deposit: 'Tiền gửi kỳ hạn',
  bond: 'Trái phiếu',
  equity_fund: 'Cổ phiếu & Chứng chỉ quỹ',
  capital_project: 'Góp vốn dự án',
};

const DRAWER_TITLES: Record<DashboardDrilldownKind, { title: string; subtitle: string }> = {
  book_balance: {
    title: 'Cấu thành Số dư tiền theo sổ tại ngày chốt',
    subtitle: 'Tổng hợp số dư riêng từng tài khoản ngân hàng (chưa trừ tiền bị hạn chế sử dụng)',
  },
  lowest_13w: {
    title: 'Phân tích Tuần có Số dư thấp nhất (13 tuần tới)',
    subtitle: 'Chi tiết các khoản thu và chi tạo nên mức đáy dòng tiền dự kiến theo kịch bản Cơ sở',
  },
  due_inflow_outflow: {
    title: 'Danh sách Còn phải thu & Còn phải trả',
    subtitle: 'Toàn bộ nghĩa vụ còn lại tại ngày chốt trong phạm vi đang lọc (không giới hạn riêng một khoảng đến hạn)',
  },
  action_required: {
    title: 'Toàn bộ cảnh báo & mục cần xử lý',
    subtitle: 'Danh sách ưu tiên theo từng loại cảnh báo (số tiền hiển thị riêng từng mục, không cộng gộp để tránh trùng khoản)',
  },
  investments: {
    title: 'Chi tiết Danh mục Đầu tư tài chính (NAV)',
    subtitle: 'Tách biệt hoàn toàn với số dư tiền theo sổ — quản lý số gốc trên bảng Đầu tư tài chính',
  },
};

export function DashboardKpiDrilldownDrawer({
  openKind,
  onClose,
  workspace,
  userRole,
  entityLabel,
  cutoffDateISO,
  cashBridge,
  liquidityMetrics,
  lowestPoint,
  lowestBucket,
  selectedBucket,
  onSelectLowestWeek,
  contractSummaries,
  scopedExpenses,
  scopedInvestments,
  actionItems,
  onOpenArchive,
  onOpenForecastOverdueEval,
  onOpenTab,
}: DashboardKpiDrilldownDrawerProps) {
  const [dueTab, setDueTab] = useState<'inflow' | 'outflow'>('inflow');
  const [actionSeverityFilter, setActionSeverityFilter] = useState<'all' | 'high' | 'medium'>('all');
  const [highlightedAlertId, setHighlightedAlertId] = useState<string | null>(null);
  const drawerRef = useAccessibleDialog<HTMLDivElement>(Boolean(openKind), onClose);

  const highCount = useMemo(
    () => actionItems.filter((item) => item.severity === 'high').length,
    [actionItems],
  );
  const mediumCount = useMemo(
    () => actionItems.filter((item) => item.severity === 'medium').length,
    [actionItems],
  );
  const filteredActionItems = useMemo(() => {
    if (actionSeverityFilter === 'all') return actionItems;
    return actionItems.filter((item) => item.severity === actionSeverityFilter);
  }, [actionItems, actionSeverityFilter]);

  const alertCategories = useMemo(() => summarizeAlertCategories(actionItems), [actionItems]);

  if (!openKind) return null;

  const activeWeekBucket = selectedBucket ?? lowestBucket;
  const isViewingDifferentWeek =
    Boolean(selectedBucket && lowestPoint && selectedBucket.weekIndex !== lowestPoint.weekIndex);

  const headerInfo =
    openKind === 'lowest_13w' && isViewingDifferentWeek && activeWeekBucket
      ? {
          title: `Chi tiết dòng tiền ${activeWeekBucket.label} (Dự báo 13 tuần)`,
          subtitle: 'Cấu thành Thu – Chi dự kiến của tuần bạn vừa chọn trên biểu đồ',
        }
      : DRAWER_TITLES[openKind];

  const txSheetLink = resolveExternalSourceLinkMeta({
    sheetUrl: workspace.liveSheetUrl,
    tabKey: 'transactions',
    tabName: workspace.sheetTabNames?.transactions || 'Giao dịch thu chi',
    tabGids: workspace.sheetTabGids,
    fallbackDriveUrl: workspace.driveLinks.finance.url || KNA_DEFAULT_DRIVE_FOLDER,
    userRole,
  });
  const contractSheetLink = resolveExternalSourceLinkMeta({
    sheetUrl: workspace.liveSheetUrl,
    tabKey: 'contracts',
    tabName: workspace.sheetTabNames?.contracts || 'Danh mục hợp đồng',
    tabGids: workspace.sheetTabGids,
    fallbackDriveUrl: workspace.driveLinks.finance.url || KNA_DEFAULT_DRIVE_FOLDER,
    userRole,
  });
  const expenseSheetLink = resolveExternalSourceLinkMeta({
    sheetUrl: workspace.liveSheetUrl,
    tabKey: 'expenses',
    tabName: workspace.sheetTabNames?.expenses || 'Chi phí',
    tabGids: workspace.sheetTabGids,
    fallbackDriveUrl: workspace.driveLinks.finance.url || KNA_DEFAULT_DRIVE_FOLDER,
    userRole,
  });
  const investSheetLink = resolveExternalSourceLinkMeta({
    sheetUrl: workspace.liveSheetUrl,
    tabKey: 'investments',
    tabName: workspace.sheetTabNames?.investments || 'Đầu tư tài chính',
    tabGids: workspace.sheetTabGids,
    fallbackDriveUrl: workspace.driveLinks.finance.url || KNA_DEFAULT_DRIVE_FOLDER,
    userRole,
  });

  const dueContracts = contractSummaries
    .filter((s) => s.totalRemaining > 0)
    .sort((a, b) => {
      if (a.isOverdue !== b.isOverdue) return a.isOverdue ? -1 : 1;
      return (a.nextOpenDueDate || '9999-12-31').localeCompare(b.nextOpenDueDate || '9999-12-31');
    });

  const dueExpenses = scopedExpenses
    .filter((e) => e.status !== 'rejected')
    .map((e) => ({ expense: e, metrics: computeExpenseMetrics(e, cutoffDateISO) }))
    .filter((row) => row.metrics.remainingExpected > 0)
    .sort((a, b) => {
      if (a.metrics.isOverdue !== b.metrics.isOverdue) return a.metrics.isOverdue ? -1 : 1;
      return (a.expense.dueDate || '9999-12-31').localeCompare(b.expense.dueDate || '9999-12-31');
    });

  return (
    <div
      className="fixed inset-0 z-50 bg-[#232B78]/55 flex justify-end"
      role="dialog"
      aria-modal="true"
      aria-label={headerInfo.title}
      onClick={onClose}
    >
      <div
        ref={drawerRef}
        tabIndex={-1}
        className="w-full max-w-2xl bg-white h-full flex flex-col border-l border-[#DCE2F2] focus:outline-none"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Đầu ngăn kéo */}
        <div className="px-5 sm:px-6 py-4 border-b border-[#DCE2F2] flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="font-editorial text-lg sm:text-xl font-semibold text-[#232B78]">
              {headerInfo.title}
            </h2>
            <p className="text-xs text-[#6B7280] mt-0.5">{headerInfo.subtitle}</p>
            <p className="text-[11px] text-[#4B5563] mt-1.5 font-mono tabular-nums">
              {entityLabel} · {formatDateVN(cutoffDateISO)}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng ngăn kéo chi tiết"
            className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-lg text-[#4B5563] hover:bg-[#F7F9FC] shrink-0 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Nội dung phân tích cấu thành */}
        <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-5">
          {openKind === 'book_balance' && (
            <>
              <div className="rounded-lg bg-[#F7F9FC] border border-[#DCE2F2] p-4 grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                <div>
                  <p className="text-[#6B7280]">Tổng số dư đầu các TK</p>
                  <p className="mt-1 text-base font-semibold font-mono tabular-nums text-[#232B78]">
                    {formatVND(cashBridge.forecastBaseOpening, true)}
                  </p>
                </div>
                <div>
                  <p className="text-[#6B7280]">Biến động thực đến ngày chốt</p>
                  <p
                    className={`mt-1 text-base font-semibold font-mono tabular-nums ${
                      cashBridge.reconciledForecastOpeningCash - cashBridge.forecastBaseOpening >= 0
                        ? 'text-[#1577AA]'
                        : 'text-[#DC2626]'
                    }`}
                  >
                    {cashBridge.reconciledForecastOpeningCash - cashBridge.forecastBaseOpening >= 0
                      ? '+'
                      : ''}
                    {formatVND(
                      cashBridge.reconciledForecastOpeningCash - cashBridge.forecastBaseOpening,
                      true,
                    )}
                  </p>
                </div>
                <div>
                  <p className="text-[#6B7280]">Số dư tiền theo sổ tại chốt</p>
                  <p className="mt-1 text-base font-semibold font-mono tabular-nums text-[#232B78]">
                    {formatVND(cashBridge.reconciledForecastOpeningCash, true)}
                  </p>
                </div>
              </div>

              {liquidityMetrics && (
                <div className="rounded-lg bg-white border border-[#DCE2F2] p-4 space-y-2.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#E6EBF7]">
                    <span className="font-semibold text-[#232B78]">
                      Đối chiếu chuẩn thanh khoản (Phần A1)
                    </span>
                    <span
                      className={`font-semibold ${
                        liquidityMetrics.verificationTier === 'verified'
                          ? 'text-[#15803D]'
                          : liquidityMetrics.verificationTier === 'partial'
                            ? 'text-[#1577AA]'
                            : 'text-[#B45309]'
                      }`}
                    >
                      {liquidityMetrics.verificationStatusLabel}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[#475569]">Số dư đã đối chiếu NH</span>
                      <span className="font-mono tabular-nums font-semibold text-[#232B78]">
                        {formatLiquidityMetricValue(liquidityMetrics.reconciledCashBalance, {
                          compact: true,
                        })}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[#475569]">Tiền bị hạn chế sử dụng</span>
                      <span className="font-mono tabular-nums font-semibold text-[#B45309]">
                        {formatLiquidityMetricValue(liquidityMetrics.restrictedCash, {
                          compact: true,
                        })}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[#475569]">Tiền khả dụng ước tính</span>
                      <span className="font-mono tabular-nums font-semibold text-[#232B78]">
                        {formatLiquidityMetricValue(liquidityMetrics.estimatedAvailableCash, {
                          compact: true,
                        })}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[#475569]">Tiền khả dụng đã xác minh</span>
                      <span className="font-mono tabular-nums font-semibold text-[#15803D]">
                        {formatLiquidityMetricValue(liquidityMetrics.verifiedAvailableCash, {
                          compact: true,
                        })}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[#475569]">Ứng hộ chưa hoàn trả (Nghĩa vụ)</span>
                      <span className="font-mono tabular-nums font-semibold text-[#B91C1C]">
                        {formatLiquidityMetricValue(liquidityMetrics.unreimbursedAdvances, {
                          compact: true,
                        })}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[#475569]">Đủ điều kiện xem xét đầu tư (A2)</span>
                      <span
                        className={`font-mono tabular-nums font-semibold ${
                          liquidityMetrics.canConcludeInvestableCash
                            ? 'text-[#15803D]'
                            : 'text-[#B45309]'
                        }`}
                      >
                        {formatLiquidityMetricValue(liquidityMetrics.potentialInvestableCash, {
                          compact: true,
                          nullLabel: 'Chưa đủ điều kiện',
                        })}
                      </span>
                    </div>
                  </div>
                  <p className="text-[11px] text-[#64748B] pt-1 border-t border-[#F1F5F9]">
                    {liquidityMetrics.sharedFundAudit.note}
                  </p>
                  <p className="text-[11px] text-[#475569]">
                    {liquidityMetrics.idleCashDisclaimer}
                  </p>
                </div>
              )}

              {cashBridge.excludedUnverifiedInternalInflow > 0 && (
                <div className="rounded-lg bg-[#FEF2F2] border border-[#DC2626]/25 px-3.5 py-2.5 text-xs text-[#991B1B] flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    Đã loại trừ{' '}
                    <strong className="font-mono tabular-nums">
                      {formatVND(cashBridge.excludedUnverifiedInternalInflow)}
                    </strong>{' '}
                    vế thu chuyển nội bộ chưa có chứng từ đối chiếu khỏi số dư tiền theo sổ.
                  </span>
                </div>
              )}

              <div>
                <h3 className="text-xs font-semibold text-[#232B78] mb-2">
                  Chi tiết theo từng tài khoản ngân hàng ({cashBridge.accountBalances.length} tài khoản)
                </h3>
                {cashBridge.accountBalances.length === 0 ? (
                  <p className="text-xs text-[#6B7280] py-6 text-center border border-[#E6EBF7] rounded-lg">
                    Chưa có tài khoản ngân hàng nào thuộc phạm vi pháp nhân đang chọn.
                  </p>
                ) : (
                  <div className="overflow-x-auto border border-[#DCE2F2] rounded-lg">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="bg-[#F7F9FC] border-b border-[#DCE2F2] text-[#4B5563]">
                          <th className="py-2.5 px-3 text-left font-medium">Tài khoản</th>
                          <th className="py-2.5 px-3 text-right font-medium">Số dư đầu kỳ</th>
                          <th className="py-2.5 px-3 text-right font-medium">Biến động thuần</th>
                          <th className="py-2.5 px-3 text-right font-medium">Số dư tại chốt</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E6EBF7]">
                        {cashBridge.accountBalances.map((acc) => (
                          <tr key={acc.accountId} className="hover:bg-[#F8FAFE]">
                            <td className="py-2.5 px-3">
                              <p className="font-medium text-[#232B78]">
                                {acc.accountCode} · {acc.bankName}
                              </p>
                              <p className="text-[11px] text-[#6B7280]">
                                {acc.entityId} · Mốc đầu kỳ {formatDateVN(acc.openingBalanceDate)}
                              </p>
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#374151]">
                              {formatVND(acc.openingBalance, true)}
                            </td>
                            <td
                              className={`py-2.5 px-3 text-right font-mono tabular-nums ${
                                acc.netActivityToCutoff >= 0 ? 'text-[#1577AA]' : 'text-[#DC2626]'
                              }`}
                            >
                              {acc.netActivityToCutoff >= 0 ? '+' : ''}
                              {formatVND(acc.netActivityToCutoff, true)}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-[#232B78]">
                              {formatVND(acc.closingBalanceAtCutoff, true)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </>
          )}

          {openKind === 'lowest_13w' && (
            <>
              {activeWeekBucket ? (
                <>
                  {isViewingDifferentWeek && lowestPoint && onSelectLowestWeek && (
                    <div className="rounded-lg bg-[#EDF7FD] border border-[#1D95D1]/35 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="text-[#232B78]">
                        Đang xem riêng <strong>{activeWeekBucket.label}</strong>. Tuần có số dư thấp nhất là{' '}
                        <strong>{lowestPoint.weekLabel}</strong> ({formatVND(lowestPoint.amount, true)}).
                      </span>
                      <button
                        type="button"
                        onClick={onSelectLowestWeek}
                        className="font-semibold text-[#1577AA] hover:underline whitespace-nowrap cursor-pointer"
                      >
                        Xem tuần chạm đáy
                      </button>
                    </div>
                  )}

                  <div className="rounded-lg bg-[#F7F9FC] border border-[#DCE2F2] p-4 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                    <div>
                      <p className="text-[#6B7280]">
                        {isViewingDifferentWeek ? 'Tuần đang xem' : 'Tuần chạm đáy'}
                      </p>
                      <p className="mt-1 font-semibold text-[#232B78]">{activeWeekBucket.label}</p>
                      <p className="text-[11px] text-[#6B7280] font-mono">
                        {formatDateVN(activeWeekBucket.startDate)} – {formatDateVN(activeWeekBucket.endDate)}
                      </p>
                    </div>
                    <div>
                      <p className="text-[#6B7280]">Đầu tuần</p>
                      <p className="mt-1 font-semibold font-mono tabular-nums text-[#232B78]">
                        {formatVND(activeWeekBucket.openingBalance, true)}
                      </p>
                    </div>
                    <div>
                      <p className="text-[#6B7280]">Thu / Chi trong tuần</p>
                      <p className="mt-1 font-mono tabular-nums text-[#1577AA]">
                        +{formatVND(activeWeekBucket.actualInflow + activeWeekBucket.forecastInflow, true)}
                      </p>
                      <p className="font-mono tabular-nums text-[#DC2626]">
                        -{formatVND(activeWeekBucket.actualOutflow + activeWeekBucket.forecastOutflow, true)}
                      </p>
                    </div>
                    <div>
                      <p className="text-[#6B7280]">
                        {isViewingDifferentWeek ? 'Số dư cuối tuần' : 'Số dư cuối tuần đáy'}
                      </p>
                      <p
                        className={`mt-1 text-base font-semibold font-mono tabular-nums ${
                          activeWeekBucket.closingBalance < 0 ? 'text-[#DC2626]' : 'text-[#232B78]'
                        }`}
                      >
                        {formatVND(activeWeekBucket.closingBalance, true)}
                      </p>
                    </div>
                  </div>

                  <div>
                    <h3 className="text-xs font-semibold text-[#232B78] mb-2">
                      Cấu thành dòng tiền trong {activeWeekBucket.label}
                    </h3>
                    <div className="divide-y divide-[#E6EBF7] border border-[#DCE2F2] rounded-lg text-xs">
                      <div className="p-3 flex items-center justify-between gap-3">
                        <span className="text-[#4B5563]">Số dư tiền theo sổ đầu tuần</span>
                        <span className="font-mono tabular-nums font-semibold text-[#232B78]">
                          {formatVND(activeWeekBucket.openingBalance)}
                        </span>
                      </div>
                      <div className="p-3 flex items-center justify-between gap-3">
                        <span className="text-[#4B5563]">Thực thu đã ghi nhận trong tuần</span>
                        <span className="font-mono tabular-nums font-medium text-[#1577AA]">
                          +{formatVND(activeWeekBucket.actualInflow)}
                        </span>
                      </div>
                      <div className="p-3 flex items-center justify-between gap-3">
                        <span className="text-[#4B5563]">Dự kiến thu hợp đồng đúng hạn</span>
                        <span className="font-mono tabular-nums font-medium text-[#1577AA]">
                          +{formatVND(activeWeekBucket.forecastOperatingInflow)}
                        </span>
                      </div>
                      <div className="p-3 flex items-center justify-between gap-3">
                        <span className="text-[#4B5563]">Dự kiến thu hồi khoản quá hạn (theo giả định)</span>
                        <span className="font-mono tabular-nums font-medium text-[#1577AA]">
                          +{formatVND(activeWeekBucket.forecastOverdueInflow)}
                        </span>
                      </div>
                      <div className="p-3 flex items-center justify-between gap-3">
                        <span className="text-[#4B5563]">Dự kiến thu dòng tiền đầu tư (cổ tức / rút vốn)</span>
                        <span className="font-mono tabular-nums font-medium text-[#1577AA]">
                          +{formatVND(activeWeekBucket.forecastInvestmentInflow)}
                        </span>
                      </div>
                      <div className="p-3 flex items-center justify-between gap-3">
                        <span className="text-[#4B5563]">Thực chi đã ghi nhận trong tuần</span>
                        <span className="font-mono tabular-nums font-medium text-[#DC2626]">
                          -{formatVND(activeWeekBucket.actualOutflow)}
                        </span>
                      </div>
                      <div className="p-3 flex items-center justify-between gap-3">
                        <span className="text-[#4B5563]">Dự kiến chi vận hành &amp; thuế/phí đầu tư</span>
                        <span className="font-mono tabular-nums font-medium text-[#DC2626]">
                          -{formatVND(activeWeekBucket.forecastOutflow)}
                        </span>
                      </div>
                      <div className="p-3 flex items-center justify-between gap-3 bg-[#F7F9FC] font-semibold">
                        <span className="text-[#232B78]">Biến động ròng trong tuần</span>
                        <span
                          className={`font-mono tabular-nums ${
                            activeWeekBucket.netFlow >= 0 ? 'text-[#1577AA]' : 'text-[#DC2626]'
                          }`}
                        >
                          {activeWeekBucket.netFlow >= 0 ? '+' : ''}
                          {formatVND(activeWeekBucket.netFlow)}
                        </span>
                      </div>
                    </div>
                  </div>
                </>
              ) : (
                <p className="text-xs text-[#6B7280] py-6 text-center">
                  Chưa đủ dữ liệu dự báo 13 tuần để xác định tuần có số dư thấp nhất.
                </p>
              )}
            </>
          )}

          {openKind === 'due_inflow_outflow' && (
            <>
              <div className="rounded-lg bg-[#F7F9FC] border border-[#DCE2F2] px-3.5 py-2.5 text-xs text-[#374151] leading-relaxed">
                Đây là <strong>tổng nghĩa vụ còn lại tại ngày chốt</strong> trong phạm vi đang lọc — khác với{' '}
                <strong>khoản đã quá hạn</strong> (một phần trong danh sách này) và khác với{' '}
                <strong>dòng tiền dự kiến nằm trong 13 tuần</strong> ở màn Dự báo.
              </div>
              <div
                role="tablist"
                aria-label="Phân loại còn phải thu và còn phải trả"
                className="inline-flex items-center gap-1 p-1 bg-[#EEF1F9] rounded-lg text-xs"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={dueTab === 'inflow'}
                  onClick={() => setDueTab('inflow')}
                  className={`px-3 py-1.5 rounded-md font-medium transition-colors cursor-pointer ${
                    dueTab === 'inflow'
                      ? 'bg-white text-[#232B78] shadow-xs'
                      : 'text-[#4B5563] hover:text-[#232B78]'
                  }`}
                >
                  Còn phải thu ({dueContracts.length})
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={dueTab === 'outflow'}
                  onClick={() => setDueTab('outflow')}
                  className={`px-3 py-1.5 rounded-md font-medium transition-colors cursor-pointer ${
                    dueTab === 'outflow'
                      ? 'bg-white text-[#232B78] shadow-xs'
                      : 'text-[#4B5563] hover:text-[#232B78]'
                  }`}
                >
                  Còn phải trả ({dueExpenses.length})
                </button>
              </div>

              {dueTab === 'inflow' ? (
                dueContracts.length === 0 ? (
                  <p className="text-xs text-[#6B7280] py-6 text-center border border-[#E6EBF7] rounded-lg">
                    Không còn khoản phải thu mở trong phạm vi đang lọc.
                  </p>
                ) : (
                  <div className="divide-y divide-[#E6EBF7] border border-[#DCE2F2] rounded-lg">
                    {dueContracts.map((s) => (
                      <button
                        key={s.contract.id}
                        type="button"
                        onClick={() => {
                          onClose();
                          onOpenArchive({
                            subTab: 'contracts',
                            search: s.contract.code,
                            onlyNeedsAttention: s.isOverdue,
                            returnContext: {
                              fromTab: 'dashboard',
                              fromLabel: 'Tổng quan tài chính',
                              note: `Đang mở hợp đồng ${s.contract.code} từ mục Còn phải thu.`,
                            },
                          });
                        }}
                        className="w-full p-3 flex items-center justify-between gap-3 text-left hover:bg-[#F8FAFE] cursor-pointer"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 text-xs">
                            <span className="font-mono font-semibold text-[#232B78]">
                              {s.contract.code}
                            </span>
                            <span className="text-[#9CA3AF]">·</span>
                            <span
                              className={
                                s.isOverdue
                                  ? 'text-[#DC2626] font-medium'
                                  : s.hasUnscheduledBalance
                                    ? 'text-[#D97706] font-medium'
                                    : 'text-[#1577AA]'
                              }
                            >
                              {s.isOverdue
                                ? 'Quá hạn thu'
                                : s.hasUnscheduledBalance
                                  ? 'Chưa có ngày dự kiến'
                                  : `Hạn kế tiếp ${formatDateVN(s.nextOpenDueDate)}`}
                            </span>
                          </div>
                          <p className="text-xs text-[#374151] truncate mt-0.5">
                            {s.contract.counterparty} · {s.contract.entityId}
                          </p>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="font-mono tabular-nums text-xs font-semibold text-[#1577AA]">
                            {formatVND(s.totalRemaining, true)}
                          </span>
                          <ArrowUpRight className="w-3.5 h-3.5 text-[#1577AA]" />
                        </div>
                      </button>
                    ))}
                  </div>
                )
              ) : dueExpenses.length === 0 ? (
                <p className="text-xs text-[#6B7280] py-6 text-center border border-[#E6EBF7] rounded-lg">
                  Không còn khoản chi phí phải thanh toán trong phạm vi đang lọc.
                </p>
              ) : (
                <div className="divide-y divide-[#E6EBF7] border border-[#DCE2F2] rounded-lg">
                  {dueExpenses.map(({ expense, metrics }) => (
                    <button
                      key={expense.id}
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenArchive({
                          subTab: 'expenses',
                          search: expense.code,
                          onlyNeedsAttention: metrics.isOverdue,
                          returnContext: {
                            fromTab: 'dashboard',
                            fromLabel: 'Tổng quan tài chính',
                            note: `Đang mở khoản chi ${expense.code} từ mục Còn phải trả.`,
                          },
                        });
                      }}
                      className="w-full p-3 flex items-center justify-between gap-3 text-left hover:bg-[#F8FAFE] cursor-pointer"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 text-xs">
                          <span className="font-mono font-semibold text-[#232B78]">
                            {expense.code}
                          </span>
                          <span className="text-[#9CA3AF]">·</span>
                          <span
                            className={
                              metrics.isOverdue
                                ? 'text-[#DC2626] font-medium'
                                : !expense.dueDate
                                  ? 'text-[#D97706] font-medium'
                                  : 'text-[#4B5563]'
                            }
                          >
                            {metrics.isOverdue
                              ? `Quá hạn (${formatDateVN(expense.dueDate)})`
                              : expense.dueDate
                                ? `Hạn chi ${formatDateVN(expense.dueDate)}`
                                : 'Chưa có ngày chi'}
                          </span>
                        </div>
                        <p className="text-xs text-[#374151] truncate mt-0.5">
                          {expense.vendor} · {expense.description}
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="font-mono tabular-nums text-xs font-semibold text-[#DC2626]">
                          {formatVND(metrics.remainingExpected, true)}
                        </span>
                        <ArrowUpRight className="w-3.5 h-3.5 text-[#1577AA]" />
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </>
          )}

          {openKind === 'action_required' && (
            <>
              {actionItems.length === 0 ? (
                <p className="text-xs text-[#4B5563] py-8 text-center border border-[#E6EBF7] rounded-lg">
                  Không có khoản quá hạn, lệch phân bổ hay ngoại lệ đối chiếu nào cần xử lý.
                </p>
              ) : (
                <div className="space-y-3">
                  {/* Tóm tắt theo nhóm cảnh báo — KHÔNG cộng gộp tổng tiền giữa các cảnh báo có thể liên quan cùng 1 khoản */}
                  {alertCategories.length > 0 && (
                    <div className="rounded-lg bg-[#F7F9FC] border border-[#DCE2F2] px-3.5 py-2.5 text-xs text-[#374151] space-y-1.5">
                      <p className="font-semibold text-[#232B78]">
                        Phân nhóm cảnh báo ({actionItems.length} mục — không cộng gộp tiền để tránh trùng khoản)
                      </p>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#475569]">
                        {alertCategories.map((cat) => (
                          <span key={cat.key}>
                            {cat.label}: <strong className="font-mono text-[#232B78]">{cat.count}</strong>
                          </span>
                        ))}
                      </div>
                    </div>
                  )}

                  <div
                    role="tablist"
                    aria-label="Lọc cảnh báo theo mức độ ưu tiên"
                    className="inline-flex flex-wrap items-center gap-1 p-1 bg-[#EEF1F9] rounded-lg text-xs"
                  >
                    <button
                      type="button"
                      role="tab"
                      aria-selected={actionSeverityFilter === 'all'}
                      onClick={() => setActionSeverityFilter('all')}
                      className={`px-3 py-1.5 rounded-md font-medium transition-colors cursor-pointer ${
                        actionSeverityFilter === 'all'
                          ? 'bg-white text-[#232B78] shadow-xs'
                          : 'text-[#475569] hover:text-[#232B78]'
                      }`}
                    >
                      Tất cả ({actionItems.length})
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={actionSeverityFilter === 'high'}
                      onClick={() => setActionSeverityFilter('high')}
                      className={`px-3 py-1.5 rounded-md font-medium transition-colors cursor-pointer ${
                        actionSeverityFilter === 'high'
                          ? 'bg-white text-[#DC2626] shadow-xs'
                          : 'text-[#475569] hover:text-[#DC2626]'
                      }`}
                    >
                      Ưu tiên cao ({highCount})
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={actionSeverityFilter === 'medium'}
                      onClick={() => setActionSeverityFilter('medium')}
                      className={`px-3 py-1.5 rounded-md font-medium transition-colors cursor-pointer ${
                        actionSeverityFilter === 'medium'
                          ? 'bg-white text-[#9A4A10] shadow-xs'
                          : 'text-[#475569] hover:text-[#9A4A10]'
                      }`}
                    >
                      Cần rà soát ({mediumCount})
                    </button>
                  </div>

                  {filteredActionItems.length === 0 ? (
                    <p className="text-xs text-[#4B5563] py-6 text-center border border-[#E6EBF7] rounded-lg">
                      Không có mục nào thuộc mức độ ưu tiên đang chọn.
                    </p>
                  ) : (
                    <div className="divide-y divide-[#E6EBF7] border border-[#DCE2F2] rounded-lg">
                      {filteredActionItems.map((item) => {
                        const related = findRelatedAlertSuggestion(item, actionItems);
                        const isHighlighted = highlightedAlertId === item.id;
                        return (
                          <div
                            key={item.id}
                            className={`p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-colors ${
                              isHighlighted ? 'bg-[#EDF7FD] ring-1 ring-inset ring-[#1577AA]/40' : 'hover:bg-[#F8FAFE]'
                            }`}
                          >
                            <div className="min-w-0 space-y-1">
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                                <span className="font-mono font-semibold text-[#232B78]">{item.code}</span>
                                <span className="text-[#9CA3AF]" aria-hidden="true">
                                  ·
                                </span>
                                <span
                                  className={
                                    item.severity === 'high'
                                      ? 'text-[#DC2626] font-semibold'
                                      : 'text-[#9A4A10] font-semibold'
                                  }
                                >
                                  {item.severity === 'high' ? 'Ưu tiên xử lý' : 'Cần rà soát'}
                                </span>
                                {item.owner && (
                                  <>
                                    <span className="text-[#9CA3AF]" aria-hidden="true">
                                      ·
                                    </span>
                                    <span className="text-[#475569]">Phụ trách: {item.owner}</span>
                                  </>
                                )}
                              </div>
                              <p className="text-sm font-medium text-[#111827]">{item.title}</p>
                              <p className="text-xs text-[#475569] leading-relaxed">{item.detail}</p>
                              {related && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setActionSeverityFilter('all');
                                    setHighlightedAlertId(related.relatedAlertId);
                                  }}
                                  className="inline-flex items-center gap-1 text-xs font-medium text-[#1577AA] hover:text-[#232B78] underline underline-offset-2 cursor-pointer"
                                >
                                  {related.note} — Xem cảnh báo liên quan
                                </button>
                              )}
                            </div>

                            <div className="flex flex-wrap sm:flex-col sm:items-end items-center justify-between gap-2 shrink-0">
                              <span className="font-mono tabular-nums text-sm font-semibold text-[#232B78]">
                                {formatVND(item.amount, true)}
                              </span>
                              <div className="flex flex-wrap items-center gap-1.5">
                                {item.allowForecastEval && item.assessmentKey ? (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      onClose();
                                      onOpenForecastOverdueEval(item.assessmentKey!, {
                                        fromTab: 'dashboard',
                                        fromLabel: 'Tổng quan tài chính',
                                        note: `Đang đánh giá khoản quá hạn ${item.code} từ danh sách cảnh báo.`,
                                      });
                                    }}
                                    className="min-h-[38px] px-3 py-1.5 rounded-[7px] bg-[#232B78] hover:bg-[#1B2261] text-white text-xs font-semibold cursor-pointer"
                                  >
                                    Đánh giá thu hồi
                                  </button>
                                ) : null}
                                <button
                                  type="button"
                                  onClick={() => {
                                    onClose();
                                    onOpenArchive({
                                      subTab: item.targetTab,
                                      search: item.code,
                                      onlyNeedsAttention:
                                        item.targetTab === 'contracts' || item.targetTab === 'expenses',
                                      returnContext: {
                                        fromTab: 'dashboard',
                                        fromLabel: 'Tổng quan tài chính',
                                        note: `Đang lọc bản ghi đích ${item.code} từ danh sách cảnh báo.`,
                                      },
                                    });
                                  }}
                                  className="min-h-[38px] inline-flex items-center gap-1 px-3 py-1.5 rounded-[7px] border border-[#DCE2F2] bg-white hover:bg-[#EDF7FD] hover:border-[#1577AA]/40 text-xs font-semibold text-[#1577AA] cursor-pointer"
                                >
                                  {item.actionLabel || 'Mở xử lý'}
                                  <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
                                </button>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </>
          )}

          {openKind === 'investments' && (
            <>
              <div className="rounded-lg bg-[#F7F9FC] border border-[#DCE2F2] px-3.5 py-2.5 text-xs text-[#374151]">
                Giá trị thị trường (NAV) của cổ phiếu, chứng chỉ quỹ và khoản đầu tư được theo dõi{' '}
                <strong>tách biệt hoàn toàn khỏi Số dư tiền theo sổ</strong>. Chỉ các khoản cổ tức/lãi
                hoặc kế hoạch rút vốn có lịch cụ thể mới đưa vào Dự báo 13 tuần.
              </div>
              {scopedInvestments.length === 0 ? (
                <p className="text-xs text-[#6B7280] py-6 text-center border border-[#E6EBF7] rounded-lg">
                  Chưa có vị thế đầu tư nào trong phạm vi lọc hiện tại.
                </p>
              ) : (
                <div className="divide-y divide-[#E6EBF7] border border-[#DCE2F2] rounded-lg">
                  {scopedInvestments.map((inv) => {
                    const gain = inv.currentValue - inv.principalAmount;
                    return (
                      <div
                        key={inv.id}
                        className="p-3 flex items-center justify-between gap-3 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="font-mono font-semibold text-[#232B78]">{inv.code}</span>
                            <span className="text-[#9CA3AF]">·</span>
                            <span className="text-[#4B5563]">{ASSET_LABELS[inv.assetClass]}</span>
                          </div>
                          <p className="font-medium text-[#111827] truncate mt-0.5">{inv.name}</p>
                          <p className="text-[11px] text-[#6B7280]">
                            {inv.institution} · Vốn gốc {formatVND(inv.principalAmount, true)}
                          </p>
                        </div>
                        <div className="text-right shrink-0 font-mono tabular-nums">
                          <p className="font-semibold text-[#232B78]">
                            {formatVND(inv.currentValue, true)}
                          </p>
                          <p className={gain >= 0 ? 'text-[#1577AA]' : 'text-[#DC2626]'}>
                            {gain >= 0 ? '+' : ''}
                            {formatVND(gain, true)}
                          </p>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </div>

        {/* Chân ngăn kéo: Nút truy về nguồn */}
        <div className="px-5 sm:px-6 py-4 border-t border-[#DCE2F2] bg-[#F8FAFE] flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            {openKind === 'book_balance' && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenArchive({
                      subTab: 'reconciliation',
                      returnContext: {
                        fromTab: 'dashboard',
                        fromLabel: 'Tổng quan tài chính',
                        note: 'Đang mở Đối chiếu sao kê từ Số dư tiền theo sổ.',
                      },
                    });
                  }}
                  className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[7px] bg-[#232B78] hover:bg-[#1B2261] text-white text-xs font-medium cursor-pointer"
                >
                  Mở Đối chiếu sao kê
                  <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
                {txSheetLink.url ? (
                  <a
                    href={txSheetLink.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    title={txSheetLink.helperNote}
                    className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-2 rounded-[7px] border border-[#DCE2F2] bg-white hover:bg-[#F7F9FC] text-[#232B78] text-xs font-medium"
                  >
                    {txSheetLink.label}
                    <ExternalLink className="w-3.5 h-3.5 text-[#1577AA]" aria-hidden="true" />
                  </a>
                ) : (
                  <span className="text-xs text-[#475569]">{txSheetLink.label}</span>
                )}
              </>
            )}

            {openKind === 'lowest_13w' && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenTab('forecast');
                }}
                className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[7px] bg-[#232B78] hover:bg-[#1B2261] text-white text-xs font-medium cursor-pointer"
              >
                Mở Dự báo 13 tuần chi tiết
                <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            )}

            {openKind === 'due_inflow_outflow' && (() => {
              const activeLink = dueTab === 'inflow' ? contractSheetLink : expenseSheetLink;
              return (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenArchive({
                        subTab: dueTab === 'inflow' ? 'contracts' : 'expenses',
                        returnContext: {
                          fromTab: 'dashboard',
                          fromLabel: 'Tổng quan tài chính',
                          note:
                            dueTab === 'inflow'
                              ? 'Đang mở Danh mục hợp đồng từ KPI Còn phải thu.'
                              : 'Đang mở Sổ chi phí từ KPI Còn phải trả.',
                        },
                      });
                    }}
                    className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[7px] bg-[#232B78] hover:bg-[#1B2261] text-white text-xs font-medium cursor-pointer"
                  >
                    {dueTab === 'inflow' ? 'Mở Danh mục hợp đồng' : 'Mở Sổ chi phí'}
                    <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                  {activeLink.url ? (
                    <a
                      href={activeLink.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      title={activeLink.helperNote}
                      className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-2 rounded-[7px] border border-[#DCE2F2] bg-white hover:bg-[#F7F9FC] text-[#232B78] text-xs font-medium"
                    >
                      {activeLink.label}
                      <ExternalLink className="w-3.5 h-3.5 text-[#1577AA]" aria-hidden="true" />
                    </a>
                  ) : (
                    <span className="text-xs text-[#475569]">{activeLink.label}</span>
                  )}
                </>
              );
            })()}

            {openKind === 'action_required' && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenArchive({
                    subTab: 'contracts',
                    onlyNeedsAttention: true,
                    returnContext: {
                      fromTab: 'dashboard',
                      fromLabel: 'Tổng quan tài chính',
                      note: 'Đang xem các hợp đồng cần xử lý.',
                    },
                  });
                }}
                className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[7px] bg-[#232B78] hover:bg-[#1B2261] text-white text-xs font-medium cursor-pointer"
              >
                Mở Sổ sách &amp; Đối chiếu
                <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            )}

            {openKind === 'investments' && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenTab('investments');
                  }}
                  className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[7px] bg-[#232B78] hover:bg-[#1B2261] text-white text-xs font-medium cursor-pointer"
                >
                  Mở màn hình Đầu tư
                  <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
                {investSheetLink.url ? (
                  <a
                    href={investSheetLink.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    title={investSheetLink.helperNote}
                    className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-2 rounded-[7px] border border-[#DCE2F2] bg-white hover:bg-[#F7F9FC] text-[#232B78] text-xs font-medium"
                  >
                    {investSheetLink.label}
                    <ExternalLink className="w-3.5 h-3.5 text-[#1577AA]" aria-hidden="true" />
                  </a>
                ) : (
                  <span className="text-xs text-[#475569]">{investSheetLink.label}</span>
                )}
              </>
            )}
          </div>

          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-2 rounded-[7px] text-xs font-medium text-[#4B5563] hover:text-[#232B78] cursor-pointer"
          >
            Đóng
          </button>
        </div>
      </div>
    </div>
  );
}
