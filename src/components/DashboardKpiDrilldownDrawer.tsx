import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  ExternalLink,
  X,
} from 'lucide-react';
import type { ArchiveDrilldown, MainTabId } from '../context/FinanceContext.tsx';
import {
  buildGoogleSheetTabUrl,
  computeExpenseMetrics,
  formatDateVN,
  formatVND,
} from '../domain/engine.ts';
import type {
  CashBalanceBridge,
  ComputedContractSummary,
  ExpenseRecord,
  InvestmentAssetClass,
  InvestmentRecord,
  LowestBalancePoint,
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
  targetTab: 'contracts' | 'receipts' | 'expenses' | 'reconciliation';
  sheetTabKey?: 'contracts' | 'receipts' | 'expenses' | 'transactions' | 'investments';
}

interface DashboardKpiDrilldownDrawerProps {
  openKind: DashboardDrilldownKind | null;
  onClose: () => void;
  workspace: WorkspaceConfig;
  entityLabel: string;
  cutoffDateISO: string;
  cashBridge: CashBalanceBridge;
  lowestPoint: LowestBalancePoint | null;
  lowestBucket: WeeklyForecastBucket | null;
  contractSummaries: ComputedContractSummary[];
  scopedExpenses: ExpenseRecord[];
  scopedInvestments: InvestmentRecord[];
  actionItems: DashboardActionItem[];
  onOpenArchive: (drilldown: ArchiveDrilldown) => void;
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
    subtitle: 'Chi tiết các khoản thu và chi tạo nên mức đáy dòng tiền để chủ động cân đối thanh khoản',
  },
  due_inflow_outflow: {
    title: 'Danh sách Thu & Chi đến hạn',
    subtitle: 'Tách bạch các đợt phải thu theo hợp đồng và nghĩa vụ chi phí còn phải thanh toán',
  },
  action_required: {
    title: 'Toàn bộ khoản cần xử lý & cảnh báo đối soát',
    subtitle: 'Danh sách ưu tiên từ quá hạn, lệch phân bổ đến dòng cần rà soát lại sau đồng bộ',
  },
  investments: {
    title: 'Chi tiết Danh mục Đầu tư tài chính (NAV)',
    subtitle: 'Tách biệt hoàn toàn với số dư tiền theo sổ — quản lý số gốc trên tab Đầu tư Google Sheet',
  },
};

export function DashboardKpiDrilldownDrawer({
  openKind,
  onClose,
  workspace,
  entityLabel,
  cutoffDateISO,
  cashBridge,
  lowestPoint,
  lowestBucket,
  contractSummaries,
  scopedExpenses,
  scopedInvestments,
  actionItems,
  onOpenArchive,
  onOpenTab,
}: DashboardKpiDrilldownDrawerProps) {
  const [dueTab, setDueTab] = useState<'inflow' | 'outflow'>('inflow');

  useEffect(() => {
    if (!openKind) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [openKind, onClose]);

  if (!openKind) return null;

  const headerInfo = DRAWER_TITLES[openKind];

  const txSheetLink = buildGoogleSheetTabUrl({
    sheetUrl: workspace.liveSheetUrl,
    tabKey: 'transactions',
    tabGids: workspace.sheetTabGids,
  });
  const contractSheetLink = buildGoogleSheetTabUrl({
    sheetUrl: workspace.liveSheetUrl,
    tabKey: 'contracts',
    tabGids: workspace.sheetTabGids,
  });
  const expenseSheetLink = buildGoogleSheetTabUrl({
    sheetUrl: workspace.liveSheetUrl,
    tabKey: 'expenses',
    tabGids: workspace.sheetTabGids,
  });
  const investSheetLink = buildGoogleSheetTabUrl({
    sheetUrl: workspace.liveSheetUrl,
    tabKey: 'investments',
    tabGids: workspace.sheetTabGids,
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
      className="fixed inset-0 z-50 bg-[#0F1C3F]/55 flex justify-end"
      role="dialog"
      aria-modal="true"
      aria-label={headerInfo.title}
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl bg-white h-full flex flex-col border-l border-[#DFE6F7]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Đầu ngăn kéo */}
        <div className="px-5 sm:px-6 py-4 border-b border-[#DFE6F7] flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="font-editorial text-lg sm:text-xl font-semibold text-[#0F1C3F]">
              {headerInfo.title}
            </h2>
            <p className="text-xs text-[#6B7280] mt-0.5">{headerInfo.subtitle}</p>
            <p className="text-[11px] text-[#4B5563] mt-1.5 font-mono tabular-nums">
              Phạm vi: {entityLabel} · Ngày chốt: {formatDateVN(cutoffDateISO)}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng ngăn kéo chi tiết"
            className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-lg text-[#4B5563] hover:bg-[#F6F8FC] shrink-0 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Nội dung phân tích cấu thành */}
        <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-5">
          {openKind === 'book_balance' && (
            <>
              <div className="rounded-lg bg-[#F6F8FC] border border-[#DFE6F7] p-4 grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                <div>
                  <p className="text-[#6B7280]">Tổng số dư đầu các TK</p>
                  <p className="mt-1 text-base font-semibold font-mono tabular-nums text-[#0F1C3F]">
                    {formatVND(cashBridge.forecastBaseOpening, true)}
                  </p>
                </div>
                <div>
                  <p className="text-[#6B7280]">Biến động thực đến ngày chốt</p>
                  <p
                    className={`mt-1 text-base font-semibold font-mono tabular-nums ${
                      cashBridge.reconciledForecastOpeningCash - cashBridge.forecastBaseOpening >= 0
                        ? 'text-[#208D79]'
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
                  <p className="mt-1 text-base font-semibold font-mono tabular-nums text-[#142554]">
                    {formatVND(cashBridge.reconciledForecastOpeningCash, true)}
                  </p>
                </div>
              </div>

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
                <h3 className="text-xs font-semibold text-[#0F1C3F] mb-2">
                  Chi tiết theo từng tài khoản ngân hàng ({cashBridge.accountBalances.length} tài khoản)
                </h3>
                {cashBridge.accountBalances.length === 0 ? (
                  <p className="text-xs text-[#6B7280] py-6 text-center border border-[#E5ECF8] rounded-lg">
                    Chưa có tài khoản ngân hàng nào thuộc phạm vi pháp nhân đang chọn.
                  </p>
                ) : (
                  <div className="overflow-x-auto border border-[#DFE6F7] rounded-lg">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="bg-[#F6F8FC] border-b border-[#DFE6F7] text-[#4B5563]">
                          <th className="py-2.5 px-3 text-left font-medium">Tài khoản</th>
                          <th className="py-2.5 px-3 text-right font-medium">Số dư đầu kỳ</th>
                          <th className="py-2.5 px-3 text-right font-medium">Biến động thuần</th>
                          <th className="py-2.5 px-3 text-right font-medium">Số dư tại chốt</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E5ECF8]">
                        {cashBridge.accountBalances.map((acc) => (
                          <tr key={acc.accountId} className="hover:bg-[#F8FAFE]">
                            <td className="py-2.5 px-3">
                              <p className="font-medium text-[#0F1C3F]">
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
                                acc.netActivityToCutoff >= 0 ? 'text-[#208D79]' : 'text-[#DC2626]'
                              }`}
                            >
                              {acc.netActivityToCutoff >= 0 ? '+' : ''}
                              {formatVND(acc.netActivityToCutoff, true)}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-[#0F1C3F]">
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
              {lowestPoint && lowestBucket ? (
                <>
                  <div className="rounded-lg bg-[#F6F8FC] border border-[#DFE6F7] p-4 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                    <div>
                      <p className="text-[#6B7280]">Tuần chạm đáy</p>
                      <p className="mt-1 font-semibold text-[#0F1C3F]">{lowestPoint.weekLabel}</p>
                      <p className="text-[11px] text-[#6B7280] font-mono">
                        {formatDateVN(lowestPoint.startDate)} – {formatDateVN(lowestPoint.endDate)}
                      </p>
                    </div>
                    <div>
                      <p className="text-[#6B7280]">Đầu tuần</p>
                      <p className="mt-1 font-semibold font-mono tabular-nums text-[#0F1C3F]">
                        {formatVND(lowestBucket.openingBalance, true)}
                      </p>
                    </div>
                    <div>
                      <p className="text-[#6B7280]">Thu / Chi trong tuần</p>
                      <p className="mt-1 font-mono tabular-nums text-[#208D79]">
                        +{formatVND(lowestBucket.actualInflow + lowestBucket.forecastInflow, true)}
                      </p>
                      <p className="font-mono tabular-nums text-[#E7493E]">
                        -{formatVND(lowestBucket.actualOutflow + lowestBucket.forecastOutflow, true)}
                      </p>
                    </div>
                    <div>
                      <p className="text-[#6B7280]">Số dư cuối tuần đáy</p>
                      <p
                        className={`mt-1 text-base font-semibold font-mono tabular-nums ${
                          lowestPoint.amount < 0 ? 'text-[#DC2626]' : 'text-[#0F1C3F]'
                        }`}
                      >
                        {formatVND(lowestPoint.amount, true)}
                      </p>
                    </div>
                  </div>

                  <div>
                    <h3 className="text-xs font-semibold text-[#0F1C3F] mb-2">
                      Cấu thành dòng tiền trong {lowestPoint.weekLabel}
                    </h3>
                    <div className="divide-y divide-[#E5ECF8] border border-[#DFE6F7] rounded-lg text-xs">
                      <div className="p-3 flex items-center justify-between gap-3">
                        <span className="text-[#4B5563]">Số dư tiền theo sổ đầu tuần</span>
                        <span className="font-mono tabular-nums font-semibold text-[#0F1C3F]">
                          {formatVND(lowestBucket.openingBalance)}
                        </span>
                      </div>
                      <div className="p-3 flex items-center justify-between gap-3">
                        <span className="text-[#4B5563]">Thực thu đã ghi nhận trong tuần</span>
                        <span className="font-mono tabular-nums font-medium text-[#208D79]">
                          +{formatVND(lowestBucket.actualInflow)}
                        </span>
                      </div>
                      <div className="p-3 flex items-center justify-between gap-3">
                        <span className="text-[#4B5563]">Dự kiến thu hợp đồng đúng hạn</span>
                        <span className="font-mono tabular-nums font-medium text-[#208D79]">
                          +{formatVND(lowestBucket.forecastOperatingInflow)}
                        </span>
                      </div>
                      <div className="p-3 flex items-center justify-between gap-3">
                        <span className="text-[#4B5563]">Dự kiến thu hồi khoản quá hạn (theo giả định)</span>
                        <span className="font-mono tabular-nums font-medium text-[#208D79]">
                          +{formatVND(lowestBucket.forecastOverdueInflow)}
                        </span>
                      </div>
                      <div className="p-3 flex items-center justify-between gap-3">
                        <span className="text-[#4B5563]">Dự kiến thu dòng tiền đầu tư (cổ tức / rút vốn)</span>
                        <span className="font-mono tabular-nums font-medium text-[#208D79]">
                          +{formatVND(lowestBucket.forecastInvestmentInflow)}
                        </span>
                      </div>
                      <div className="p-3 flex items-center justify-between gap-3">
                        <span className="text-[#4B5563]">Thực chi đã ghi nhận trong tuần</span>
                        <span className="font-mono tabular-nums font-medium text-[#E7493E]">
                          -{formatVND(lowestBucket.actualOutflow)}
                        </span>
                      </div>
                      <div className="p-3 flex items-center justify-between gap-3">
                        <span className="text-[#4B5563]">Dự kiến chi vận hành &amp; thuế/phí đầu tư</span>
                        <span className="font-mono tabular-nums font-medium text-[#E7493E]">
                          -{formatVND(lowestBucket.forecastOutflow)}
                        </span>
                      </div>
                      <div className="p-3 flex items-center justify-between gap-3 bg-[#F6F8FC] font-semibold">
                        <span className="text-[#0F1C3F]">Biến động ròng trong tuần</span>
                        <span
                          className={`font-mono tabular-nums ${
                            lowestBucket.netFlow >= 0 ? 'text-[#208D79]' : 'text-[#DC2626]'
                          }`}
                        >
                          {lowestBucket.netFlow >= 0 ? '+' : ''}
                          {formatVND(lowestBucket.netFlow)}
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
              <div className="inline-flex items-center gap-1 p-1 bg-[#EEF2FA] rounded-lg text-xs">
                <button
                  type="button"
                  onClick={() => setDueTab('inflow')}
                  className={`px-3 py-1.5 rounded-md font-medium transition-colors cursor-pointer ${
                    dueTab === 'inflow'
                      ? 'bg-white text-[#0F1C3F] shadow-xs'
                      : 'text-[#4B5563] hover:text-[#0F1C3F]'
                  }`}
                >
                  Phải thu đến hạn ({dueContracts.length})
                </button>
                <button
                  type="button"
                  onClick={() => setDueTab('outflow')}
                  className={`px-3 py-1.5 rounded-md font-medium transition-colors cursor-pointer ${
                    dueTab === 'outflow'
                      ? 'bg-white text-[#0F1C3F] shadow-xs'
                      : 'text-[#4B5563] hover:text-[#0F1C3F]'
                  }`}
                >
                  Chi phí còn phải trả ({dueExpenses.length})
                </button>
              </div>

              {dueTab === 'inflow' ? (
                dueContracts.length === 0 ? (
                  <p className="text-xs text-[#6B7280] py-6 text-center border border-[#E5ECF8] rounded-lg">
                    Không còn khoản phải thu mở trong phạm vi đang lọc.
                  </p>
                ) : (
                  <div className="divide-y divide-[#E5ECF8] border border-[#DFE6F7] rounded-lg">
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
                          });
                        }}
                        className="w-full p-3 flex items-center justify-between gap-3 text-left hover:bg-[#F8FAFE] cursor-pointer"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 text-xs">
                            <span className="font-mono font-semibold text-[#0F1C3F]">
                              {s.contract.code}
                            </span>
                            <span className="text-[#9CA3AF]">·</span>
                            <span
                              className={
                                s.isOverdue
                                  ? 'text-[#DC2626] font-medium'
                                  : s.hasUnscheduledBalance
                                    ? 'text-[#D97706] font-medium'
                                    : 'text-[#208D79]'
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
                          <span className="font-mono tabular-nums text-xs font-semibold text-[#208D79]">
                            {formatVND(s.totalRemaining, true)}
                          </span>
                          <ArrowUpRight className="w-3.5 h-3.5 text-[#208D79]" />
                        </div>
                      </button>
                    ))}
                  </div>
                )
              ) : dueExpenses.length === 0 ? (
                <p className="text-xs text-[#6B7280] py-6 text-center border border-[#E5ECF8] rounded-lg">
                  Không còn khoản chi phí phải thanh toán trong phạm vi đang lọc.
                </p>
              ) : (
                <div className="divide-y divide-[#E5ECF8] border border-[#DFE6F7] rounded-lg">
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
                        });
                      }}
                      className="w-full p-3 flex items-center justify-between gap-3 text-left hover:bg-[#F8FAFE] cursor-pointer"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 text-xs">
                          <span className="font-mono font-semibold text-[#0F1C3F]">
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
                        <span className="font-mono tabular-nums text-xs font-semibold text-[#E7493E]">
                          {formatVND(metrics.remainingExpected, true)}
                        </span>
                        <ArrowUpRight className="w-3.5 h-3.5 text-[#208D79]" />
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
                <p className="text-xs text-[#4B5563] py-8 text-center border border-[#E5ECF8] rounded-lg">
                  Không có khoản quá hạn, lệch phân bổ hay ngoại lệ đối chiếu nào cần xử lý.
                </p>
              ) : (
                <div className="divide-y divide-[#E5ECF8] border border-[#DFE6F7] rounded-lg">
                  {actionItems.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenArchive({
                          subTab: item.targetTab,
                          search: item.targetTab === 'receipts' || item.targetTab === 'reconciliation' ? '' : item.code,
                          onlyNeedsAttention: item.targetTab === 'contracts' || item.targetTab === 'expenses',
                        });
                      }}
                      className="w-full p-3 flex items-center justify-between gap-3 text-left hover:bg-[#F8FAFE] cursor-pointer"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 text-xs">
                          <span className="font-mono font-semibold text-[#0F1C3F]">{item.code}</span>
                          <span className="text-[#9CA3AF]">·</span>
                          <span
                            className={
                              item.severity === 'high'
                                ? 'text-[#DC2626] font-medium'
                                : 'text-[#D97706] font-medium'
                            }
                          >
                            {item.severity === 'high' ? 'Ưu tiên xử lý' : 'Cần rà soát'}
                          </span>
                        </div>
                        <p className="text-xs font-medium text-[#111827] mt-0.5">{item.title}</p>
                        <p className="text-[11px] text-[#6B7280] mt-0.5">{item.detail}</p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="font-mono tabular-nums text-xs font-semibold text-[#0F1C3F]">
                          {formatVND(item.amount, true)}
                        </span>
                        <ArrowUpRight className="w-3.5 h-3.5 text-[#208D79]" />
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </>
          )}

          {openKind === 'investments' && (
            <>
              <div className="rounded-lg bg-[#F6F8FC] border border-[#DFE6F7] px-3.5 py-2.5 text-xs text-[#374151]">
                Giá trị thị trường (NAV) của cổ phiếu, chứng chỉ quỹ và khoản đầu tư được theo dõi{' '}
                <strong>tách biệt hoàn toàn khỏi Số dư tiền theo sổ</strong>. Chỉ các khoản cổ tức/lãi
                hoặc kế hoạch rút vốn có lịch cụ thể mới đưa vào Dự báo 13 tuần.
              </div>
              {scopedInvestments.length === 0 ? (
                <p className="text-xs text-[#6B7280] py-6 text-center border border-[#E5ECF8] rounded-lg">
                  Chưa có vị thế đầu tư nào trong phạm vi lọc hiện tại.
                </p>
              ) : (
                <div className="divide-y divide-[#E5ECF8] border border-[#DFE6F7] rounded-lg">
                  {scopedInvestments.map((inv) => {
                    const gain = inv.currentValue - inv.principalAmount;
                    return (
                      <div
                        key={inv.id}
                        className="p-3 flex items-center justify-between gap-3 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="font-mono font-semibold text-[#0F1C3F]">{inv.code}</span>
                            <span className="text-[#9CA3AF]">·</span>
                            <span className="text-[#4B5563]">{ASSET_LABELS[inv.assetClass]}</span>
                          </div>
                          <p className="font-medium text-[#111827] truncate mt-0.5">{inv.name}</p>
                          <p className="text-[11px] text-[#6B7280]">
                            {inv.institution} · Vốn gốc {formatVND(inv.principalAmount, true)}
                          </p>
                        </div>
                        <div className="text-right shrink-0 font-mono tabular-nums">
                          <p className="font-semibold text-[#142554]">
                            {formatVND(inv.currentValue, true)}
                          </p>
                          <p className={gain >= 0 ? 'text-[#208D79]' : 'text-[#DC2626]'}>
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
        <div className="px-5 sm:px-6 py-4 border-t border-[#DFE6F7] bg-[#F8FAFE] flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            {openKind === 'book_balance' && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenArchive({ subTab: 'reconciliation' });
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[7px] bg-[#142554] hover:bg-[#1C3475] text-white text-xs font-medium cursor-pointer"
                >
                  Mở Đối chiếu sao kê
                  <ArrowUpRight className="w-3.5 h-3.5" />
                </button>
                {txSheetLink.url && (
                  <a
                    href={txSheetLink.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-[7px] border border-[#DFE6F7] bg-white hover:bg-[#F6F8FC] text-[#0F1C3F] text-xs font-medium"
                  >
                    Mở tab Giao dịch Sheet
                    <ExternalLink className="w-3.5 h-3.5 text-[#208D79]" />
                  </a>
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
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[7px] bg-[#142554] hover:bg-[#1C3475] text-white text-xs font-medium cursor-pointer"
              >
                Mở Dự báo 13 tuần chi tiết
                <ArrowUpRight className="w-3.5 h-3.5" />
              </button>
            )}

            {openKind === 'due_inflow_outflow' && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenArchive({ subTab: dueTab === 'inflow' ? 'contracts' : 'expenses' });
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[7px] bg-[#142554] hover:bg-[#1C3475] text-white text-xs font-medium cursor-pointer"
                >
                  {dueTab === 'inflow' ? 'Mở Danh mục hợp đồng' : 'Mở Sổ chi phí'}
                  <ArrowUpRight className="w-3.5 h-3.5" />
                </button>
                {(dueTab === 'inflow' ? contractSheetLink.url : expenseSheetLink.url) && (
                  <a
                    href={(dueTab === 'inflow' ? contractSheetLink.url : expenseSheetLink.url) ?? '#'}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-[7px] border border-[#DFE6F7] bg-white hover:bg-[#F6F8FC] text-[#0F1C3F] text-xs font-medium"
                  >
                    Mở tab nguồn Google Sheet
                    <ExternalLink className="w-3.5 h-3.5 text-[#208D79]" />
                  </a>
                )}
              </>
            )}

            {openKind === 'action_required' && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenArchive({ subTab: 'contracts', onlyNeedsAttention: true });
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[7px] bg-[#142554] hover:bg-[#1C3475] text-white text-xs font-medium cursor-pointer"
              >
                Mở Lưu trữ sổ sách
                <ArrowUpRight className="w-3.5 h-3.5" />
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
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[7px] bg-[#142554] hover:bg-[#1C3475] text-white text-xs font-medium cursor-pointer"
                >
                  Mở màn hình Đầu tư
                  <ArrowUpRight className="w-3.5 h-3.5" />
                </button>
                {investSheetLink.url && (
                  <a
                    href={investSheetLink.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-[7px] border border-[#DFE6F7] bg-white hover:bg-[#F6F8FC] text-[#0F1C3F] text-xs font-medium"
                  >
                    Mở tab Đầu tư Sheet
                    <ExternalLink className="w-3.5 h-3.5 text-[#208D79]" />
                  </a>
                )}
              </>
            )}
          </div>

          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-2 rounded-[7px] text-xs font-medium text-[#4B5563] hover:text-[#0F1C3F] cursor-pointer"
          >
            Đóng
          </button>
        </div>
      </div>
    </div>
  );
}
