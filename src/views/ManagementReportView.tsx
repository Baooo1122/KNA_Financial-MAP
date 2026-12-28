import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  Download,
  FileText,
  Lock,
  Printer,
  ShieldAlert,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  ComposedChart,
  Line,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { CashExplorer } from '../components/charts/CashExplorer.tsx';
import { KCapitalSignature, KnaHorizontalLockup } from '../components/KnaBrandAssets.tsx';
import {
  Button,
  Card,
  KNA_CHART_COLORS,
  KNA_CHART_GRID_PROPS,
  KNA_CHART_SERIES_PALETTE,
  KNA_CHART_TOOLTIP_CONTENT_STYLE,
  KNA_CHART_XAXIS_TICK,
  KNA_CHART_YAXIS_TICK,
  PageHeader,
  SegmentedTabs,
} from '../design-system/index.ts';
import { useFinance } from '../context/FinanceContext.tsx';
import { DEMO_MONTHLY_BCTC } from '../domain/demoData.ts';
import { computeCeoExecutiveAnalytics } from '../domain/ceoReportEngine.ts';
import { formatDateVN, formatVND } from '../domain/engine.ts';
import {
  computeExecutiveManagementReport,
  exportManagementReportToCsv,
  getMonthDateRange,
  shiftMonthKey,
  type ReportGranularity,
} from '../domain/managementReportEngine.ts';

function formatNullableVND(val: number | null, compact = false): string {
  if (val === null || !Number.isFinite(val)) return 'Thiếu BCTC';
  return formatVND(val, compact);
}

function formatDeltaBadge(deltaPct: number | null, invertGood = false) {
  if (deltaPct === null) {
    return <span className="text-xs text-[#64748B]">Chưa có kỳ so sánh</span>;
  }
  const positive = deltaPct > 0;
  const zero = deltaPct === 0;
  const isGood = zero ? null : invertGood ? !positive : positive;
  const toneClass =
    isGood === null
      ? 'text-[#64748B]'
      : isGood
        ? 'text-[#15803D]'
        : 'text-[#B91C1C]';

  return (
    <span className={`inline-flex items-center gap-0.5 text-xs font-mono tabular-nums font-medium ${toneClass}`}>
      {positive ? (
        <ArrowUpRight className="w-3.5 h-3.5" />
      ) : deltaPct < 0 ? (
        <ArrowDownRight className="w-3.5 h-3.5" />
      ) : null}
      {positive ? '+' : ''}
      {deltaPct.toFixed(1)}%
    </span>
  );
}

function getDefaultQuarterFromDate(isoDate: string): 1 | 2 | 3 | 4 {
  const m = Number(isoDate.slice(5, 7)) || 1;
  return Math.min(4, Math.max(1, Math.ceil(m / 3))) as 1 | 2 | 3 | 4;
}

export default function ManagementReportView() {
  const {
    mode,
    workspace,
    currentUser,
    contracts,
    expenses,
    bankAccounts,
    transactions,
    receiptAllocations,
    investments,
    investmentCashflows,
    allocationAnalysis,
    reconciliationOverrides,
    cfoAnalytics,
    nineTabBundle,
    contractTypeOverrides,
    retainerRenewals,
    projects,
    collectionSchedules,
    entityFilter,
    cutoffDateISO,
    activeEntryMonthKey,
    closeMonthlyEntryPeriod,
    effectivePermissions,
    openArchiveView,
    openProjectWorkspace,
    notify,
  } = useFinance();

  const initialYear =
    Number(activeEntryMonthKey.slice(0, 4)) || Number(cutoffDateISO.slice(0, 4)) || 2026;
  const initialMonth =
    Number(activeEntryMonthKey.slice(5, 7)) || Number(cutoffDateISO.slice(5, 7)) || 12;

  const [granularity, setGranularity] = useState<ReportGranularity>('month');
  const [selectedYear, setSelectedYear] = useState<number>(initialYear);
  const [selectedMonth, setSelectedMonth] = useState<number>(initialMonth);
  const [selectedQuarter, setSelectedQuarter] = useState<1 | 2 | 3 | 4>(() =>
    getDefaultQuarterFromDate(cutoffDateISO),
  );
  const [planHorizon, setPlanHorizon] = useState<'6m' | '12m'>('6m');
  const [showDetailedTables, setShowDetailedTables] = useState(false);
  const [confirmCloseOpen, setConfirmCloseOpen] = useState(false);
  const [isClosingPeriod, setIsClosingPeriod] = useState(false);

  const report = useMemo(
    () =>
      computeExecutiveManagementReport({
        spec: {
          granularity,
          year: selectedYear,
          month: selectedMonth,
          quarter: selectedQuarter,
        },
        entityFilter,
        cutoffDateISO,
        workspace,
        contracts,
        expenses,
        bankAccounts,
        transactions,
        investments,
        investmentCashflows,
        allocationAnalysis,
        cfoAnalytics,
        reconciliationOverrides,
      }),
    [
      granularity,
      selectedYear,
      selectedMonth,
      selectedQuarter,
      entityFilter,
      cutoffDateISO,
      workspace,
      contracts,
      expenses,
      bankAccounts,
      transactions,
      investments,
      investmentCashflows,
      allocationAnalysis,
      cfoAnalytics,
      reconciliationOverrides,
    ],
  );

  // V3.0 Section 10: CEO Executive Report Analytics (strict BCTC vs Cash separation)
  const monthlyBctcRecords = useMemo(
    () => (mode === 'live' ? nineTabBundle?.monthlyBctc ?? [] : DEMO_MONTHLY_BCTC),
    [mode, nineTabBundle],
  );

  const ceoReport = useMemo(
    () =>
      computeCeoExecutiveAnalytics({
        report,
        monthlyBctcRecords,
        contracts,
        expenses,
        transactions,
        receiptAllocations,
        allocationAnalysis,
        reconciliationOverrides,
        contractTypeOverrides,
        retainerRenewals,
        projects,
        collectionSchedules,
        entityFilter,
        cutoffDateISO,
      }),
    [
      report,
      monthlyBctcRecords,
      contracts,
      expenses,
      transactions,
      receiptAllocations,
      allocationAnalysis,
      reconciliationOverrides,
      contractTypeOverrides,
      retainerRenewals,
      projects,
      collectionSchedules,
      entityFilter,
      cutoffDateISO,
    ],
  );

  const availableYears = useMemo(() => {
    const yearSet = new Set<number>([2025, 2026, 2027, selectedYear]);
    for (const tx of transactions) {
      const y = Number(tx.date?.slice(0, 4));
      if (y >= 2020 && y <= 2035) yearSet.add(y);
    }
    return Array.from(yearSet).sort((a, b) => b - a);
  }, [transactions, selectedYear]);

  const handleStepPeriod = (delta: -1 | 1) => {
    if (granularity === 'month') {
      const shifted = shiftMonthKey(
        `${selectedYear}-${String(selectedMonth).padStart(2, '0')}`,
        delta,
      );
      setSelectedYear(Number(shifted.slice(0, 4)));
      setSelectedMonth(Number(shifted.slice(5, 7)));
    } else if (granularity === 'quarter') {
      const totalQ = selectedYear * 4 + (selectedQuarter - 1) + delta;
      const nextY = Math.floor(totalQ / 4);
      const nextQ = (((totalQ % 4) + 4) % 4) + 1;
      setSelectedYear(nextY);
      setSelectedQuarter(nextQ as 1 | 2 | 3 | 4);
    } else {
      setSelectedYear((y) => Math.max(2020, Math.min(2035, y + delta)));
    }
  };

  const handleExportCsv = () => {
    if (!effectivePermissions.canExportData) {
      notify('error', 'Tài khoản hiện tại không được cấp quyền xuất dữ liệu (CSV / Excel).');
      return;
    }
    const csvContent = exportManagementReportToCsv(report, workspace.entities, mode);
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const entitySlug =
      entityFilter === 'ALL' ? 'HopNhat' : entityFilter.replace(/[^a-zA-Z0-9_-]/g, '');
    const modeSlug = mode === 'demo' ? '_DuLieuMau' : '';
    a.href = url;
    a.download = `KNA_BaoCaoQuanTri_${report.period.periodKey}_${entitySlug}${modeSlug}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    notify(
      'success',
      `Đã xuất file CSV Báo cáo quản trị ${report.period.label} (${report.scopeLabel}).`,
    );
  };

  const handlePrintA4Summary = () => {
    if (!effectivePermissions.canExportData) {
      notify('error', 'Tài khoản hiện tại không được cấp quyền in hoặc xuất PDF báo cáo.');
      return;
    }
    document.body.classList.add('kna-print-a4-summary');
    const cleanup = () => {
      document.body.classList.remove('kna-print-a4-summary');
      window.removeEventListener('afterprint', cleanup);
    };
    window.addEventListener('afterprint', cleanup);
    window.print();
    setTimeout(cleanup, 1200);
  };

  const handlePrintFullReport = () => {
    if (!effectivePermissions.canExportData) {
      notify('error', 'Tài khoản hiện tại không được cấp quyền in hoặc xuất PDF báo cáo.');
      return;
    }
    document.body.classList.remove('kna-print-a4-summary');
    window.print();
  };

  const handleCloseMonthFromReport = async () => {
    if (granularity !== 'month' || isClosingPeriod) return;
    setIsClosingPeriod(true);
    try {
      await closeMonthlyEntryPeriod(
        report.period.periodKey,
        `Chốt kỳ báo cáo quản trị ${report.period.label} và mở kỳ nhập mới`,
      );
      setConfirmCloseOpen(false);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Không thể chốt kỳ tháng này.');
    } finally {
      setIsClosingPeriod(false);
    }
  };

  const actualVsPlanSeries =
    planHorizon === '12m' ? ceoReport.actualVsPlan12m : ceoReport.actualVsPlan6m;

  return (
    <div className="space-y-6 pb-10 min-w-0 max-w-full overflow-x-hidden">
      {/* Thanh điều khiển kỳ báo cáo (ẩn khi in) */}
      <Card padding="md" className="print:hidden space-y-4 min-w-0 max-w-full overflow-hidden">
        <PageHeader
          title="Báo cáo quản trị điều hành (CEO)"
          meta={
            <span className="text-sm text-[#475569] break-words">
              Kết quả BCTC hợp lệ, dòng tiền ròng, cơ cấu nguồn thu và tiến độ dự án · {report.scopeLabel}
            </span>
          }
          actions={
            <div className="w-full sm:w-auto flex flex-wrap items-center gap-2 min-w-0">
              {granularity === 'month' &&
                report.periodCloseStatus !== 'closed' &&
                currentUser.role === 'admin' && (
                  <Button
                    variant="subtle"
                    size="sm"
                    className="min-h-[40px]"
                    leftIcon={<Lock className="w-4 h-4" />}
                    onClick={() => setConfirmCloseOpen((v) => !v)}
                  >
                    Chốt {report.period.shortLabel}
                  </Button>
                )}
              <Button
                variant="secondary"
                size="sm"
                className="min-h-[40px]"
                leftIcon={<Download className="w-4 h-4 text-[#1577AA]" />}
                onClick={handleExportCsv}
              >
                Xuất CSV
              </Button>
              <Button
                variant="secondary"
                size="sm"
                className="min-h-[40px]"
                leftIcon={<FileText className="w-4 h-4 text-[#232B78]" />}
                onClick={handlePrintFullReport}
              >
                In đầy đủ
              </Button>
              <Button
                variant="primary"
                size="sm"
                className="min-h-[40px] max-w-full"
                leftIcon={<Printer className="w-4 h-4 shrink-0" />}
                onClick={handlePrintA4Summary}
              >
                <span className="sm:hidden">In tóm tắt A4</span>
                <span className="hidden sm:inline">In tóm tắt A4 (1 trang)</span>
              </Button>
            </div>
          }
        />

        {/* Chọn kỳ Tháng / Quý / Năm */}
        <div className="pt-3 border-t border-[#E6EBF7] flex flex-wrap items-center justify-between gap-3">
          <SegmentedTabs
            ariaLabel="Chọn cấp độ kỳ báo cáo quản trị"
            value={granularity}
            onChange={(next) => setGranularity(next)}
            items={[
              { id: 'month', label: 'Tháng' },
              { id: 'quarter', label: 'Quý' },
              { id: 'year', label: 'Năm' },
            ]}
          />

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => handleStepPeriod(-1)}
              aria-label="Kỳ trước"
              className="h-9 w-9 rounded-lg border border-[#DCE2F2] bg-white hover:bg-[#F7F9FC] text-[#232B78] flex items-center justify-center cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>

            {granularity === 'month' && (
              <select
                aria-label="Chọn tháng báo cáo"
                value={selectedMonth}
                onChange={(e) => setSelectedMonth(Number(e.target.value))}
                className="h-9 px-3 rounded-lg border border-[#DCE2F2] bg-[#F7F9FC] text-sm font-medium text-[#232B78] focus:outline-none focus:border-[#1577AA]"
              >
                {Array.from({ length: 12 }, (_, idx) => idx + 1).map((m) => (
                  <option key={m} value={m}>
                    Tháng {String(m).padStart(2, '0')}
                  </option>
                ))}
              </select>
            )}

            {granularity === 'quarter' && (
              <div className="inline-flex rounded-lg border border-[#DCE2F2] overflow-hidden bg-[#F7F9FC]">
                {([1, 2, 3, 4] as const).map((q) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => setSelectedQuarter(q)}
                    className={`h-9 px-3 text-sm font-semibold cursor-pointer ${
                      selectedQuarter === q
                        ? 'bg-[#1577AA] text-white'
                        : 'text-[#4B5563] hover:text-[#232B78]'
                    }`}
                  >
                    Q{q}
                  </button>
                ))}
              </div>
            )}

            <select
              aria-label="Chọn năm báo cáo"
              value={selectedYear}
              onChange={(e) => setSelectedYear(Number(e.target.value))}
              className="h-9 px-3 rounded-lg border border-[#DCE2F2] bg-[#F7F9FC] text-sm font-semibold font-mono text-[#232B78] focus:outline-none focus:border-[#1577AA]"
            >
              {availableYears.map((y) => (
                <option key={y} value={y}>
                  Năm {y}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => handleStepPeriod(1)}
              aria-label="Kỳ sau"
              className="h-9 w-9 rounded-lg border border-[#DCE2F2] bg-white hover:bg-[#F7F9FC] text-[#232B78] flex items-center justify-center cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>

        {confirmCloseOpen && granularity === 'month' && currentUser.role === 'admin' && (
          <div className="rounded-lg bg-[#F7F9FC] border border-[#232B78]/25 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="text-sm text-[#374151] space-y-1">
              <div className="font-semibold text-[#232B78]">
                Xác nhận chốt sổ {report.period.label} và chuyển sang{' '}
                {getMonthDateRange(shiftMonthKey(report.period.periodKey, 1)).label}?
              </div>
              <p className="text-xs text-[#475569]">
                Chứng từ đến ngày <strong className="font-mono">{formatDateVN(report.period.endDate)}</strong> sẽ được khóa sổ có nhật ký kiểm toán.
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <Button variant="secondary" size="sm" onClick={() => setConfirmCloseOpen(false)}>
                Hủy
              </Button>
              <Button
                variant="primary"
                size="sm"
                disabled={isClosingPeriod}
                onClick={handleCloseMonthFromReport}
              >
                {isClosingPeriod ? 'Đang chốt kỳ...' : `Xác nhận chốt ${report.period.shortLabel}`}
              </Button>
            </div>
          </div>
        )}
      </Card>

      {/* ==================================================================== */}
      {/* BẢN IN TÓM TẮT A4 MỘT TRANG (CHỈ HIỆN KHI BẤM "IN TÓM TẮT A4")       */}
      {/* ==================================================================== */}
      <section
        id="ceo-a4-summary-sheet"
        aria-label="Bản in tóm tắt A4 một trang cho CEO"
        className="hidden kna-a4-one-page-sheet bg-white text-[#111827] space-y-3 text-[11px]"
      >
        <div className="flex items-start justify-between border-b-2 border-[#232B78] pb-2">
          <div>
            <KnaHorizontalLockup className="max-w-[200px]" />
            <h2 className="font-editorial text-lg font-bold text-[#232B78] mt-1">
              Tóm tắt Quản trị Điều hành — {report.period.label}
            </h2>
          </div>
          <div className="text-right space-y-0.5 text-[10px] text-[#374151]">
            <div className="font-semibold text-[#232B78]">{report.scopeLabel}</div>
            <div className="font-mono">
              Kỳ: {formatDateVN(report.period.startDate)} → {formatDateVN(report.period.endDate)}
            </div>
            <div>
              {mode === 'demo' ? 'Dữ liệu mẫu minh họa' : 'Dữ liệu thực KNA Group'} · {report.periodCloseLabel}
            </div>
          </div>
        </div>

        {/* 3 nhận định điều hành */}
        <div className="grid grid-cols-3 gap-2">
          {ceoReport.insights.map((ins) => (
            <div key={ins.kind} className="border border-[#DCE2F2] rounded p-2 space-y-0.5">
              <div className="text-[10px] font-semibold text-[#1577AA]">{ins.label}</div>
              <div className="font-semibold text-[#111827] leading-snug">{ins.headline}</div>
              <p className="text-[10px] text-[#475569] leading-snug">{ins.detail}</p>
            </div>
          ))}
        </div>

        {/* 4 KPI BCTC + Dòng tiền */}
        <div className="grid grid-cols-4 gap-2">
          <div className="border border-[#DCE2F2] rounded p-2">
            <div className="text-[10px] text-[#475569]">Doanh thu thuần (BCTC)</div>
            <div className="text-sm font-bold font-mono text-[#232B78]">
              {formatNullableVND(ceoReport.bctc.netRevenue, true)}
            </div>
          </div>
          <div className="border border-[#DCE2F2] rounded p-2">
            <div className="text-[10px] text-[#475569]">Lợi nhuận sau thuế (BCTC)</div>
            <div className="text-sm font-bold font-mono text-[#232B78]">
              {formatNullableVND(ceoReport.bctc.netProfit, true)}
            </div>
          </div>
          <div className="border border-[#DCE2F2] rounded p-2">
            <div className="text-[10px] text-[#475569]">Biên lợi nhuận ròng</div>
            <div className="text-sm font-bold font-mono text-[#1577AA]">
              {ceoReport.bctc.netMarginPct !== null ? `${ceoReport.bctc.netMarginPct}%` : 'Thiếu BCTC'}
            </div>
          </div>
          <div className="border border-[#DCE2F2] rounded p-2">
            <div className="text-[10px] text-[#475569]">Dòng tiền ròng thực tế</div>
            <div className="text-sm font-bold font-mono text-[#232B78]">
              {ceoReport.netCashflow >= 0 ? '+' : ''}
              {formatVND(ceoReport.netCashflow, true)}
            </div>
          </div>
        </div>

        {ceoReport.bctc.status !== 'valid' && (
          <div className="border border-[#F59E0B] bg-[#FFFBEB] rounded px-2.5 py-1.5 text-[10px] text-[#92400E]">
            <strong>Cảnh báo nguồn BCTC:</strong> {ceoReport.bctc.statusMessage}
          </div>
        )}

        {/* Cơ cấu Retainer/Project + Dự án & Gia hạn */}
        <div className="grid grid-cols-2 gap-3">
          <div className="border border-[#DCE2F2] rounded p-2.5 space-y-1">
            <div className="font-semibold text-[#232B78]">Cơ cấu nguồn thu Retainer &amp; Project</div>
            {ceoReport.retainerVsProjectMix.map((row) => (
              <div key={row.key} className="flex justify-between font-mono text-[10px]">
                <span className="font-sans text-[#374151]">
                  {row.label} ({row.contractCount} HĐ)
                </span>
                <span>
                  {formatVND(row.contractValue, true)} ({row.sharePct}%)
                </span>
              </div>
            ))}
          </div>

          <div className="border border-[#DCE2F2] rounded p-2.5 space-y-1">
            <div className="font-semibold text-[#232B78]">Tiến độ dự án &amp; Gia hạn 90 ngày</div>
            <div className="flex justify-between text-[10px]">
              <span>Hoàn thành dự án đúng hạn</span>
              <strong className="font-mono">
                {ceoReport.projectDelivery.onTimeCompletionPct !== null
                  ? `${ceoReport.projectDelivery.onTimeCompletionPct}% (${ceoReport.projectDelivery.completedOnTimeCount}/${ceoReport.projectDelivery.completedProjectsCount})`
                  : 'Chưa có dự án hoàn tất'}
              </strong>
            </div>
            <div className="flex justify-between text-[10px]">
              <span>Dự án đang chờ nghiệm thu</span>
              <strong className="font-mono">{ceoReport.projectDelivery.awaitingAcceptanceCount} dự án</strong>
            </div>
            <div className="flex justify-between text-[10px]">
              <span>Hợp đồng sắp đến hạn gia hạn (≤90 ngày)</span>
              <strong className="font-mono">{ceoReport.projectDelivery.upcomingRenewalCount} hợp đồng</strong>
            </div>
          </div>
        </div>

        {/* Top hợp đồng có nguy cơ chậm thu */}
        <div className="border border-[#DCE2F2] rounded p-2.5 space-y-1.5">
          <div className="font-semibold text-[#232B78]">Top hợp đồng có nguy cơ chậm thu</div>
          <table className="w-full text-[10px] border-collapse">
            <thead>
              <tr className="border-b border-[#DCE2F2] text-[#475569]">
                <th className="text-left py-1">Mã HĐ</th>
                <th className="text-left py-1">Khách hàng</th>
                <th className="text-right py-1">Quá hạn</th>
                <th className="text-right py-1">Còn phải thu</th>
                <th className="text-left py-1 pl-2">Nguyên nhân</th>
              </tr>
            </thead>
            <tbody>
              {ceoReport.topDelayedContracts.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-2 text-center text-[#64748B]">
                    Không ghi nhận hợp đồng có nguy cơ chậm thu trong kỳ.
                  </td>
                </tr>
              ) : (
                ceoReport.topDelayedContracts.slice(0, 5).map((row) => (
                  <tr key={row.contractId} className="border-b border-[#F1F5F9]">
                    <td className="py-1 font-mono font-semibold text-[#232B78]">{row.contractCode}</td>
                    <td className="py-1">{row.customerName}</td>
                    <td className="py-1 text-right font-mono text-[#B91C1C]">
                      {formatVND(row.overdueAmount, true)}
                    </td>
                    <td className="py-1 text-right font-mono">{formatVND(row.remainingAmount, true)}</td>
                    <td className="py-1 pl-2 text-[#475569]">{row.reason}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <div className="pt-2 border-t border-[#E6EBF7] flex items-center justify-between text-[9px] text-[#64748B]">
          <span>
            Nguyên tắc kế toán: Doanh thu &amp; Lợi nhuận chỉ lấy từ BCTC hợp lệ — không thay bằng thực thu hoặc chênh lệch thu chi.
          </span>
          <KCapitalSignature />
        </div>
      </section>

      {/* ==================================================================== */}
      {/* BÁO CÁO QUẢN TRỊ ĐẦY ĐỦ TRÊN WEB & IN ĐẦY ĐỦ                        */}
      {/* ==================================================================== */}
      <article id="executive-report-sheet" className="kna-full-report-body space-y-6 min-w-0 max-w-full">
        {/* 1. ĐẦU TRANG & BA NHẬN ĐỊNH QUAN TRỌNG CHO CEO */}
        <section className="bg-white rounded-xl border border-[#DCE2F2] p-4 sm:p-6 space-y-5 print-avoid-break min-w-0 max-w-full overflow-hidden">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 pb-4 border-b border-[#E6EBF7]">
            <div className="space-y-1.5">
              <KnaHorizontalLockup className="max-w-[240px]" />
              <h2 className="font-editorial text-2xl font-semibold text-[#232B78]">
                Báo cáo điều hành {report.period.label}
              </h2>
              <p className="text-sm text-[#475569]">
                {report.scopeLabel} · Kỳ {formatDateVN(report.period.startDate)} – {formatDateVN(report.period.endDate)} ·{' '}
                {report.periodCloseLabel}
              </p>
            </div>
            <div className="text-sm text-[#475569] sm:text-right space-y-1">
              <div className="font-medium text-[#232B78]">
                {mode === 'demo' ? 'Chế độ Dữ liệu mẫu' : 'Dữ liệu thực KNA Group'}
              </div>
              <div className="text-xs">{report.dataVerification.verificationBadgeLabel}</div>
            </div>
          </div>

          {/* Ba nhận định quan trọng: Kết quả · Rủi ro · Quyết định */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {ceoReport.insights.map((ins) => {
              const boxClass =
                ins.tone === 'danger'
                  ? 'border-[#FECACA] bg-[#FEF2F2]'
                  : ins.tone === 'warning'
                    ? 'border-[#FDE68A] bg-[#FFFBEB]'
                    : ins.tone === 'positive'
                      ? 'border-[#BBF7D0] bg-[#F0FDF4]'
                      : 'border-[#DCE2F2] bg-[#F7F9FC]';
              return (
                <div key={ins.kind} className={`rounded-xl border p-4 space-y-1.5 ${boxClass}`}>
                  <div className="text-xs font-semibold text-[#232B78]">{ins.label}</div>
                  <p className="text-sm font-semibold text-[#111827] leading-snug">{ins.headline}</p>
                  <p className="text-sm text-[#475569] leading-relaxed">{ins.detail}</p>
                </div>
              );
            })}
          </div>

          {/* Cảnh báo minh bạch nếu thiếu hoặc lỗi BCTC hợp lệ */}
          {ceoReport.bctc.status !== 'valid' && (
            <div className="rounded-xl border border-[#F59E0B]/50 bg-[#FFFBEB] px-4 py-3 text-sm text-[#92400E] flex items-start gap-2.5">
              <AlertTriangle className="w-5 h-5 text-[#D97706] shrink-0 mt-0.5" />
              <div>
                <strong className="font-semibold">Thông báo nguồn BCTC: </strong>
                {ceoReport.bctc.statusMessage}
              </div>
            </div>
          )}

          {/* 4 KPI ĐIỀU HÀNH: Doanh thu (BCTC) · Lợi nhuận (BCTC) · Biên lợi nhuận · Dòng tiền ròng (Thực tế) */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <div className="rounded-xl border border-[#DCE2F2] bg-[#FBFDFE] p-4 space-y-1">
              <span className="text-xs font-medium text-[#475569]">Doanh thu thuần (từ BCTC hợp lệ)</span>
              <div className="text-2xl font-bold font-mono tabular-nums text-[#232B78]">
                {formatNullableVND(ceoReport.bctc.netRevenue, true)}
              </div>
              <div className="text-xs text-[#64748B]">
                {ceoReport.bctc.validRecordCount > 0
                  ? `${ceoReport.bctc.validRecordCount} bản ghi BCTC khớp`
                  : 'Không thay bằng Thực thu'}
              </div>
            </div>

            <div className="rounded-xl border border-[#DCE2F2] bg-[#FBFDFE] p-4 space-y-1">
              <span className="text-xs font-medium text-[#475569]">Lợi nhuận sau thuế (từ BCTC hợp lệ)</span>
              <div
                className={`text-2xl font-bold font-mono tabular-nums ${
                  ceoReport.bctc.netProfit === null
                    ? 'text-[#9A4A10]'
                    : ceoReport.bctc.netProfit >= 0
                      ? 'text-[#15803D]'
                      : 'text-[#B91C1C]'
                }`}
              >
                {formatNullableVND(ceoReport.bctc.netProfit, true)}
              </div>
              <div className="text-xs text-[#64748B]">Không thay bằng Chênh lệch thu – chi</div>
            </div>

            <div className="rounded-xl border border-[#DCE2F2] bg-[#FBFDFE] p-4 space-y-1">
              <span className="text-xs font-medium text-[#475569]">Biên lợi nhuận ròng (BCTC)</span>
              <div className="text-2xl font-bold font-mono tabular-nums text-[#1577AA]">
                {ceoReport.bctc.netMarginPct !== null
                  ? `${ceoReport.bctc.netMarginPct.toFixed(1)}%`
                  : 'Thiếu BCTC'}
              </div>
              <div className="text-xs text-[#64748B]">Lợi nhuận sau thuế / Doanh thu thuần</div>
            </div>

            <div className="rounded-xl border border-[#DCE2F2] bg-[#FBFDFE] p-4 space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-[#475569]">Dòng tiền ròng (Cơ sở tiền thực)</span>
                {formatDeltaBadge(report.kpis.netCashflow.deltaPct)}
              </div>
              <div
                className={`text-2xl font-bold font-mono tabular-nums ${
                  ceoReport.netCashflow >= 0 ? 'text-[#15803D]' : 'text-[#B91C1C]'
                }`}
              >
                {ceoReport.netCashflow > 0 ? '+' : ''}
                {formatVND(ceoReport.netCashflow, true)}
              </div>
              <div className="text-xs text-[#64748B] font-mono tabular-nums">
                Thu {formatVND(report.kpis.actualInflow.current ?? 0, true)} · Chi{' '}
                {formatVND(report.kpis.actualOutflow.current ?? 0, true)}
              </div>
            </div>
          </div>
        </section>

        {/* 2. BIỂU ĐỒ THỰC TẾ SO KẾ HOẠCH 6–12 THÁNG */}
        <section className="bg-white rounded-xl border border-[#DCE2F2] p-4 sm:p-6 space-y-4 print-avoid-break min-w-0 max-w-full overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E6EBF7] pb-3">
            <div>
              <h3 className="text-base font-semibold text-[#232B78]">
                Thu chi hoạt động ({planHorizon === '6m' ? '6 tháng gần nhất' : '12 tháng gần nhất'})
              </h3>
              <p className="text-sm text-[#475569] mt-0.5">
                Thực tế so với kế hoạch, lịch giao dịch và cơ cấu tiền thực thu theo dịch vụ.
              </p>
            </div>
            <div className="print:hidden">
              <SegmentedTabs
                ariaLabel="Chọn khung thời gian thực tế so kế hoạch"
                value={planHorizon}
                onChange={setPlanHorizon}
                items={[
                  { id: '6m', label: '6 tháng' },
                  { id: '12m', label: '12 tháng' },
                ]}
              />
            </div>
          </div>

          <CashExplorer data={actualVsPlanSeries} transactions={transactions}
            allocations={allocationAnalysis.transactionSummaries} entity={entityFilter}>
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={actualVsPlanSeries} margin={{ top: 12, right: 12, left: 0, bottom: 4 }}>
                <CartesianGrid {...KNA_CHART_GRID_PROPS} />
                <XAxis
                  dataKey="label"
                  tick={KNA_CHART_XAXIS_TICK}
                  axisLine={{ stroke: '#DCE2F2' }}
                  tickLine={false}
                />
                <YAxis
                  tick={KNA_CHART_YAXIS_TICK}
                  axisLine={false}
                  tickLine={false}
                  tickFormatter={(v: number) => formatVND(v, true)}
                  width={78}
                />
                <Tooltip
                  formatter={(value: unknown, name: unknown) => [
                    formatVND(Number(value) || 0),
                    String(name),
                  ]}
                  contentStyle={KNA_CHART_TOOLTIP_CONTENT_STYLE}
                />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Bar
                  dataKey="actualInflow"
                  name="Thực thu"
                  fill={KNA_CHART_COLORS.inflowDeep}
                  radius={[4, 4, 0, 0]}
                />
                <Bar
                  dataKey="actualOutflow"
                  name="Thực chi"
                  fill={KNA_CHART_COLORS.accent}
                  radius={[4, 4, 0, 0]}
                />
                <Line type="linear" dataKey="plannedInflow" name="Kế hoạch thu"
                  stroke={KNA_CHART_COLORS.balance} strokeWidth={2} strokeDasharray="5 4" dot={{ r: 3 }} />
                <Line type="linear" dataKey="plannedOutflow" name="Kế hoạch chi"
                  stroke="#A8521B" strokeWidth={2} strokeDasharray="5 4" dot={{ r: 3 }} />
              </ComposedChart>
            </ResponsiveContainer>
          </CashExplorer>
        </section>

        {/* 3. CƠ CẤU NGUỒN THU: RETAINER VS PROJECT & THEO NHÓM DỊCH VỤ */}
        <section className="grid grid-cols-1 lg:grid-cols-2 gap-5 print-avoid-break">
          {/* Retainer vs Project */}
          <div className="bg-white rounded-xl border border-[#DCE2F2] p-4 sm:p-5 space-y-4 min-w-0 max-w-full overflow-hidden">
            <div>
              <h3 className="text-base font-semibold text-[#232B78]">
                Giá trị hợp đồng theo loại
              </h3>
              <p className="text-sm text-[#475569] mt-0.5">
                Phân bổ tổng giá trị hợp đồng hiệu lực giữa tư vấn thường xuyên và dự án.
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-center">
              <div className="h-[200px] w-full relative">
                <div className="absolute inset-0 grid place-content-center text-center pointer-events-none">
                  <b className="text-[#232B78] text-xl">{ceoReport.retainerVsProjectMix.reduce((s, c) => s + c.contractCount, 0)}</b>
                  <small className="text-[#475569]">hợp đồng</small>
                </div>
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={ceoReport.retainerVsProjectMix}
                      dataKey="contractValue"
                      nameKey="label"
                      innerRadius={52}
                      outerRadius={80}
                      paddingAngle={2}
                    >
                      {ceoReport.retainerVsProjectMix.map((entry, idx) => (
                        <Cell
                          key={entry.key}
                          fill={KNA_CHART_SERIES_PALETTE[idx % KNA_CHART_SERIES_PALETTE.length]}
                        />
                      ))}
                    </Pie>
                    <Tooltip
                      formatter={(val: unknown) => formatVND(Number(val) || 0)}
                      contentStyle={KNA_CHART_TOOLTIP_CONTENT_STYLE}
                    />
                  </PieChart>
                </ResponsiveContainer>
              </div>
              <div className="space-y-3">
                {ceoReport.retainerVsProjectMix.map((row, idx) => (
                  <div key={row.key} className="space-y-1">
                    <div className="flex items-center justify-between gap-2 text-sm">
                      <span className="inline-flex items-center gap-2 font-medium text-[#111827]">
                        <span
                          className="w-2.5 h-2.5 rounded-sm shrink-0"
                          style={{
                            backgroundColor:
                              KNA_CHART_SERIES_PALETTE[idx % KNA_CHART_SERIES_PALETTE.length],
                          }}
                        />
                        {row.label}
                      </span>
                      <span className="font-mono tabular-nums font-semibold text-[#232B78]">
                        {row.sharePct}%
                      </span>
                    </div>
                    <div className="text-xs text-[#475569] font-mono tabular-nums">
                      {row.contractCount} HĐ · Giá trị {formatVND(row.contractValue, true)} · Đã thu{' '}
                      {formatVND(row.receivedAmount, true)}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Cơ cấu theo nhóm dịch vụ */}
          <div className="bg-white rounded-xl border border-[#DCE2F2] p-4 sm:p-5 space-y-4 min-w-0 max-w-full overflow-hidden">
            <div>
              <h3 className="text-base font-semibold text-[#232B78]">
                Giá trị hợp đồng theo nhóm dịch vụ
              </h3>
              <p className="text-sm text-[#475569] mt-0.5">
                Đóng góp giá trị hợp đồng và tỷ trọng từng mảng dịch vụ chính.
              </p>
            </div>
            <div className="h-[220px] w-full min-w-0">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={ceoReport.serviceGroupMix.slice(0, 6)}
                  layout="vertical"
                  margin={{ top: 4, right: 12, left: 4, bottom: 4 }}
                >
                  <CartesianGrid {...KNA_CHART_GRID_PROPS} />
                  <XAxis
                    type="number"
                    tick={KNA_CHART_XAXIS_TICK}
                    tickFormatter={(v: number) => formatVND(v, true)}
                    axisLine={{ stroke: '#DCE2F2' }}
                    tickLine={false}
                  />
                  <YAxis
                    type="category"
                    dataKey="label"
                    width={96}
                    tick={KNA_CHART_YAXIS_TICK}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    formatter={(val: unknown, _name: unknown, item) => [
                      `${formatVND(Number(val) || 0)} (${item?.payload?.sharePct ?? 0}%)`,
                      'Giá trị hợp đồng',
                    ]}
                    contentStyle={KNA_CHART_TOOLTIP_CONTENT_STYLE}
                  />
                  <Bar
                    dataKey="contractValue"
                    name="Giá trị hợp đồng"
                    fill={KNA_CHART_COLORS.balance}
                    radius={[0, 4, 4, 0]}
                    barSize={18}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </section>

        {/* 4. TIẾN ĐỘ DỰ ÁN, CHỜ NGHIỆM THU & HỢP ĐỒNG SẮP GIA HẠN */}
        <section className="grid grid-cols-1 lg:grid-cols-3 gap-5 print-avoid-break">
          <div className="bg-white rounded-xl border border-[#DCE2F2] p-5 space-y-2">
            <div className="flex items-center justify-between text-sm text-[#475569]">
              <span>Tỷ lệ hoàn thành dự án đúng hạn</span>
              <CheckCircle2 className="w-4 h-4 text-[#15803D]" />
            </div>
            <div className="text-3xl font-bold font-mono tabular-nums text-[#232B78]">
              {ceoReport.projectDelivery.onTimeCompletionPct !== null
                ? `${ceoReport.projectDelivery.onTimeCompletionPct}%`
                : '—'}
            </div>
            <p className="text-sm text-[#475569]">
              {ceoReport.projectDelivery.completedProjectsCount > 0
                ? `${ceoReport.projectDelivery.completedOnTimeCount}/${ceoReport.projectDelivery.completedProjectsCount} dự án hoàn tất đúng hạn`
                : `Đang theo dõi ${ceoReport.projectDelivery.totalTrackedProjects} dự án đang triển khai`}
            </p>
          </div>

          <div className="bg-white rounded-xl border border-[#DCE2F2] p-5 space-y-2.5">
            <div className="flex items-center justify-between text-sm text-[#475569]">
              <span>Dự án đang chờ nghiệm thu</span>
              <Clock className="w-4 h-4 text-[#1577AA]" />
            </div>
            <div className="text-3xl font-bold font-mono tabular-nums text-[#1577AA]">
              {ceoReport.projectDelivery.awaitingAcceptanceCount}
            </div>
            {ceoReport.projectDelivery.awaitingAcceptanceProjects.length === 0 ? (
              <p className="text-sm text-[#64748B]">Không có dự án đang chờ khách hàng ký nghiệm thu.</p>
            ) : (
              <div className="space-y-1.5 pt-1 border-t border-[#EEF1F9]">
                {ceoReport.projectDelivery.awaitingAcceptanceProjects.slice(0, 3).map((p) => (
                  <button
                    key={p.projectId}
                    type="button"
                    onClick={() => openProjectWorkspace(p.projectId, 'overview')}
                    className="w-full text-left text-xs hover:text-[#1577AA] flex items-center justify-between gap-2 cursor-pointer"
                  >
                    <span className="truncate font-medium text-[#111827]">
                      <strong className="font-mono text-[#232B78]">{p.contractCode}</strong> · {p.customerName}
                    </span>
                    <span className="shrink-0 text-[#64748B]">{p.leadName}</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="bg-white rounded-xl border border-[#DCE2F2] p-5 space-y-2.5">
            <div className="flex items-center justify-between text-sm text-[#475569]">
              <span>Hợp đồng sắp gia hạn (≤ 90 ngày)</span>
              <Calendar className="w-4 h-4 text-[#DF8B42]" />
            </div>
            <div className="text-3xl font-bold font-mono tabular-nums text-[#9A4A10]">
              {ceoReport.projectDelivery.upcomingRenewalCount}
            </div>
            {ceoReport.projectDelivery.upcomingRenewals.length === 0 ? (
              <p className="text-sm text-[#64748B]">Không có hợp đồng hết hạn trong 90 ngày tới.</p>
            ) : (
              <div className="space-y-1.5 pt-1 border-t border-[#EEF1F9]">
                {ceoReport.projectDelivery.upcomingRenewals.slice(0, 3).map((r) => (
                  <button
                    key={r.contractId}
                    type="button"
                    onClick={() =>
                      openArchiveView({
                        subTab: 'contracts',
                        search: r.contractCode,
                        returnContext: {
                          fromTab: 'reports',
                          fromLabel: 'Báo cáo quản trị',
                          note: `Gia hạn hợp đồng ${r.contractCode}`,
                        },
                      })
                    }
                    className="w-full text-left text-xs hover:text-[#1577AA] flex items-center justify-between gap-2 cursor-pointer"
                  >
                    <span className="truncate font-medium text-[#111827]">
                      <strong className="font-mono text-[#232B78]">{r.contractCode}</strong> · {r.customerName}
                    </span>
                    <span className="shrink-0 font-mono text-[#9A4A10]">
                      Còn {r.daysRemaining} ngày
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </section>

        {/* 5. TOP HỢP ĐỒNG CÓ NGUY CƠ CHẬM THU */}
        <section className="bg-white rounded-xl border border-[#DCE2F2] p-4 sm:p-6 space-y-4 print-avoid-break min-w-0 max-w-full overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E6EBF7] pb-3">
            <div>
              <h3 className="text-base font-semibold text-[#232B78] flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 text-[#DC2626] shrink-0" />
                Top hợp đồng có nguy cơ chậm thu
              </h3>
              <p className="text-sm text-[#475569] mt-0.5">
                Xếp hạng theo số tiền quá hạn, số ngày trễ dự kiến và vướng mắc đối soát.
              </p>
            </div>
          </div>

          <div className="overflow-x-auto -mx-1 px-1 max-w-full">
            <table className="w-full min-w-[640px] text-sm border-collapse">
              <thead>
                <tr className="border-y border-[#DCE2F2] bg-[#F7F9FC] text-[#232B78] text-xs">
                  <th className="text-left py-2.5 px-3 font-semibold">Hợp đồng</th>
                  <th className="text-left py-2.5 px-3 font-semibold">Khách hàng</th>
                  <th className="text-left py-2.5 px-3 font-semibold">Phụ trách</th>
                  <th className="text-right py-2.5 px-3 font-semibold">Quá hạn</th>
                  <th className="text-right py-2.5 px-3 font-semibold">Còn phải thu</th>
                  <th className="text-left py-2.5 px-3 font-semibold">Tình trạng &amp; Nguyên nhân</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EEF1F9]">
                {ceoReport.topDelayedContracts.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-6 text-center text-[#64748B]">
                      Chưa ghi nhận hợp đồng có nguy cơ chậm thu trong phạm vi đang chọn.
                    </td>
                  </tr>
                ) : (
                  ceoReport.topDelayedContracts.map((row) => (
                    <tr
                      key={row.contractId}
                      onClick={() =>
                        openArchiveView({
                          subTab: 'contracts',
                          search: row.contractCode,
                          returnContext: {
                            fromTab: 'reports',
                            fromLabel: 'Báo cáo quản trị',
                            note: `Theo dõi công nợ ${row.contractCode}`,
                          },
                        })
                      }
                      className="hover:bg-[#F7F9FC] cursor-pointer"
                    >
                      <td className="py-2.5 px-3 font-mono font-semibold text-[#232B78]">
                        {row.contractCode}
                      </td>
                      <td className="py-2.5 px-3 font-medium text-[#111827]">{row.customerName}</td>
                      <td className="py-2.5 px-3 text-[#475569]">{row.owner}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-[#B91C1C]">
                        {formatVND(row.overdueAmount, true)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#232B78]">
                        {formatVND(row.remainingAmount, true)}
                      </td>
                      <td className="py-2.5 px-3 text-[#475569] text-xs">{row.reason}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>

        {/* 6. BẢNG PHÂN TÍCH CHI TIẾT THEO HẠNG MỤC & PHÁP NHÂN (MỞ RỘNG KHI CẦN) */}
        <section className="bg-white rounded-xl border border-[#DCE2F2] overflow-hidden print:block">
          <button
            type="button"
            onClick={() => setShowDetailedTables((v) => !v)}
            className="print:hidden w-full px-5 py-4 flex items-center justify-between gap-3 text-left hover:bg-[#F7F9FC] cursor-pointer"
          >
            <div>
              <h3 className="text-base font-semibold text-[#232B78]">
                Phụ lục chi tiết: Cơ cấu chi phí &amp; Ma trận từng pháp nhân
              </h3>
              <p className="text-xs text-[#475569] mt-0.5">
                {report.categoryBreakdown.length} hạng mục chi phí · {report.entityMatrix.length} pháp nhân thành viên
              </p>
            </div>
            <span className="inline-flex items-center gap-1.5 text-sm font-medium text-[#1577AA]">
              {showDetailedTables ? 'Thu gọn' : 'Mở rộng'}
              {showDetailedTables ? (
                <ChevronUp className="w-4 h-4" />
              ) : (
                <ChevronDown className="w-4 h-4" />
              )}
            </span>
          </button>

          {showDetailedTables && (
            <div className="px-5 pb-5 pt-2 border-t border-[#E6EBF7] space-y-5">
              <div className="overflow-x-auto">
                <table className="w-full text-sm border-collapse">
                  <thead>
                    <tr className="border-y border-[#DCE2F2] bg-[#F7F9FC] text-[#232B78] text-xs">
                      <th className="text-left py-2.5 px-3 font-semibold">Hạng mục chi phí</th>
                      <th className="text-right py-2.5 px-3 font-semibold">Dự kiến</th>
                      <th className="text-right py-2.5 px-3 font-semibold">Phát sinh</th>
                      <th className="text-right py-2.5 px-3 font-semibold">Đã chi</th>
                      <th className="text-right py-2.5 px-3 font-semibold">Tỷ trọng</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EEF1F9]">
                    {report.categoryBreakdown.map((row) => (
                      <tr key={row.category}>
                        <td className="py-2 px-3 font-medium text-[#111827]">{row.category}</td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums text-[#475569]">
                          {formatVND(row.plannedAmount)}
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums font-medium text-[#111827]">
                          {formatVND(row.incurredAmount)}
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums text-[#15803D]">
                          {formatVND(row.actualPaidAmount)}
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums text-[#232B78] font-semibold">
                          {row.sharePct.toFixed(1)}%
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-sm border-collapse">
                  <thead>
                    <tr className="border-y border-[#DCE2F2] bg-[#F7F9FC] text-[#232B78] text-xs">
                      <th className="text-left py-2.5 px-3 font-semibold">Pháp nhân</th>
                      <th className="text-right py-2.5 px-3 font-semibold">Thực thu</th>
                      <th className="text-right py-2.5 px-3 font-semibold">Thực chi</th>
                      <th className="text-right py-2.5 px-3 font-semibold">Dòng tiền ròng</th>
                      <th className="text-right py-2.5 px-3 font-semibold">Số dư sổ sách</th>
                      <th className="text-right py-2.5 px-3 font-semibold">AR còn lại</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EEF1F9]">
                    {report.entityMatrix.map((row) => (
                      <tr key={row.entityId}>
                        <td className="py-2 px-3 font-medium text-[#111827]">{row.entityShortName}</td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums text-[#1577AA]">
                          {formatVND(row.actualInflow, true)}
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums text-[#9A4A10]">
                          {formatVND(row.actualOutflow, true)}
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums font-semibold text-[#232B78]">
                          {row.netCashflow >= 0 ? '+' : ''}
                          {formatVND(row.netCashflow, true)}
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums text-[#232B78]">
                          {row.bookCashBalance !== null ? formatVND(row.bookCashBalance, true) : '—'}
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums text-[#475569]">
                          {formatVND(row.arRemaining, true)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </section>
      </article>
    </div>
  );
}
