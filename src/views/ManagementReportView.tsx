import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  Building2,
  Calendar,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  FileBarChart2,
  Lock,
  MessageSquareText,
  Printer,
  ShieldAlert,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { KCapitalSignature, KnaHorizontalLockup } from '../components/KnaBrandAssets.tsx';
import { useFinance } from '../context/FinanceContext.tsx';
import { formatDateVN, formatVND } from '../domain/engine.ts';
import {
  computeExecutiveManagementReport,
  exportManagementReportToCsv,
  getMonthDateRange,
  shiftMonthKey,
  type ReportGranularity,
} from '../domain/managementReportEngine.ts';
import type { ExecutiveNarrativeResponse } from '../server/executiveReportAi.ts';

function formatNullableVND(val: number | null, compact = false): string {
  if (val === null || !Number.isFinite(val)) return 'Chưa đủ dữ liệu';
  return formatVND(val, compact);
}

function formatDeltaBadge(deltaPct: number | null, invertGood = false) {
  if (deltaPct === null) {
    return <span className="text-[11px] text-[#6B7280]">Chưa có kỳ so sánh</span>;
  }
  const positive = deltaPct > 0;
  const zero = deltaPct === 0;
  const isGood = zero ? null : invertGood ? !positive : positive;
  const toneClass =
    isGood === null
      ? 'text-[#6B7280]'
      : isGood
        ? 'text-[#15803D]'
        : 'text-[#B91C1C]';

  return (
    <span className={`inline-flex items-center gap-0.5 text-[11px] font-mono tabular-nums font-medium ${toneClass}`}>
      {positive ? (
        <ArrowUpRight className="w-3 h-3" />
      ) : deltaPct < 0 ? (
        <ArrowDownRight className="w-3 h-3" />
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
    investments,
    investmentCashflows,
    allocationAnalysis,
    cfoAnalytics,
    entityFilter,
    cutoffDateISO,
    activeEntryMonthKey,
    setActiveEntryMonthKey,
    closeMonthlyEntryPeriod,
    openQuickEntry,
    notify,
  } = useFinance();

  const initialYear = Number(activeEntryMonthKey.slice(0, 4)) || Number(cutoffDateISO.slice(0, 4)) || 2026;
  const initialMonth = Number(activeEntryMonthKey.slice(5, 7)) || Number(cutoffDateISO.slice(5, 7)) || 12;

  const [granularity, setGranularity] = useState<ReportGranularity>('month');
  const [selectedYear, setSelectedYear] = useState<number>(initialYear);
  const [selectedMonth, setSelectedMonth] = useState<number>(initialMonth);
  const [selectedQuarter, setSelectedQuarter] = useState<1 | 2 | 3 | 4>(() =>
    getDefaultQuarterFromDate(cutoffDateISO),
  );
  const [annualChartMode, setAnnualChartMode] = useState<'quarters' | 'months'>('quarters');

  const [aiNarrative, setAiNarrative] = useState<ExecutiveNarrativeResponse | null>(null);
  const [aiNarrativePeriodKey, setAiNarrativePeriodKey] = useState<string>('');
  const [isGeneratingAi, setIsGeneratingAi] = useState(false);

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
    ],
  );

  const currentPeriodSignature = `${report.period.periodKey}::${entityFilter}`;
  const activeAiNarrative =
    aiNarrative && aiNarrativePeriodKey === currentPeriodSignature ? aiNarrative : null;

  const availableYears = useMemo(() => {
    const yearSet = new Set<number>([2025, 2026, 2027, selectedYear]);
    for (const tx of transactions) {
      const y = Number(tx.date?.slice(0, 4));
      if (y >= 2020 && y <= 2035) yearSet.add(y);
    }
    for (const exp of expenses) {
      const y = Number((exp.incurredDate || exp.dueDate)?.slice(0, 4));
      if (y >= 2020 && y <= 2035) yearSet.add(y);
    }
    return Array.from(yearSet).sort((a, b) => b - a);
  }, [transactions, expenses, selectedYear]);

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
    const csvContent = exportManagementReportToCsv(report, workspace.entities);
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const entitySlug = entityFilter === 'ALL' ? 'HopNhat' : entityFilter.replace(/[^a-zA-Z0-9_-]/g, '');
    a.href = url;
    a.download = `KNA_BaoCaoQuanTri_${report.period.periodKey}_${entitySlug}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    notify(
      'success',
      `Đã xuất file Excel/CSV Báo cáo quản trị ${report.period.label} (${report.scopeLabel}).`,
    );
  };

  const handlePrintPdf = () => {
    window.print();
  };

  const handleGenerateAiBrief = async () => {
    if (isGeneratingAi) return;
    setIsGeneratingAi(true);
    try {
      const res = await fetch('/api/reports/executive-narrative', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          periodLabel: report.period.label,
          comparisonLabel: report.period.comparison.label,
          scopeLabel: report.scopeLabel,
          periodCloseLabel: report.periodCloseLabel,
          verificationLabel: report.dataVerification.verificationBadgeLabel,
          actualInflow: report.kpis.actualInflow.current,
          actualOutflow: report.kpis.actualOutflow.current,
          netCashflow: report.kpis.netCashflow.current,
          inflowDeltaPct: report.kpis.actualInflow.deltaPct,
          outflowDeltaPct: report.kpis.actualOutflow.deltaPct,
          bookCashBalance: report.kpis.bookCashBalance,
          verifiedAvailableCash: report.kpis.verifiedAvailableCash,
          potentialInvestableCash: report.kpis.potentialInvestableCash,
          idleCashEligible: report.kpis.idleCashEligible,
          investmentCurrentValue: report.kpis.investmentCurrentValue,
          investmentWeightedYieldPct: report.kpis.investmentWeightedYieldPct,
          totalExpenseIncurred: report.expenseStructure.totalIncurred,
          totalExpenseActualPaid: report.expenseStructure.totalActualPaid,
          unplannedExpenseAmount: report.expenseStructure.unplannedAmount,
          unplannedExpenseCount: report.expenseStructure.unplannedCount,
          arTotalRemaining: report.liquidityAndRisk.arTotalRemaining,
          arOverdueAmount: report.liquidityAndRisk.arOverdueAmount,
          apTotalRemaining: report.liquidityAndRisk.apTotalRemaining,
          topCategories: report.categoryBreakdown.slice(0, 6).map((c) => ({
            category: c.category,
            incurredAmount: c.incurredAmount,
            sharePct: c.sharePct,
            varianceAmount: c.varianceAmount,
          })),
          riskAlerts: report.executiveBrief.riskAlerts.map((r) => `${r.title}: ${r.detail}`),
          deterministicSummary: report.executiveBrief.summaryParagraph,
          deterministicRecommendations: report.executiveBrief.recommendations,
        }),
      });
      if (!res.ok) {
        throw new Error('Không thể gọi dịch vụ tổng hợp nhận xét điều hành.');
      }
      const json = (await res.json()) as {
        ok?: boolean;
        narrative?: ExecutiveNarrativeResponse;
      };
      if (json.ok && json.narrative) {
        setAiNarrative(json.narrative);
        setAiNarrativePeriodKey(currentPeriodSignature);
        notify(
          'success',
          json.narrative.source === 'gemini'
            ? 'Đã tổng hợp bản tóm lược điều hành AI bám sát số liệu thực.'
            : 'Đã tạo bản tóm lược điều hành chuẩn từ số liệu thực.',
        );
      }
    } catch (err) {
      notify(
        'error',
        err instanceof Error ? err.message : 'Không thể tổng hợp nhận xét điều hành lúc này.',
      );
    } finally {
      setIsGeneratingAi(false);
    }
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

  const chartSeries =
    granularity === 'year' && annualChartMode === 'months'
      ? report.annualMonthlyTrend
      : report.cashflowTrend;

  const totalStructBase = Math.max(
    1,
    report.expenseStructure.recurringAmount + report.expenseStructure.oneOffAmount,
  );
  const recurringSharePct = Math.round(
    (report.expenseStructure.recurringAmount / totalStructBase) * 100,
  );
  const fixedSharePct = Math.round(
    (report.expenseStructure.fixedAmount /
      Math.max(1, report.expenseStructure.fixedAmount + report.expenseStructure.variableAmount)) *
      100,
  );
  const plannedSharePct = Math.round(
    (report.expenseStructure.plannedAmount /
      Math.max(1, report.expenseStructure.plannedAmount + report.expenseStructure.unplannedAmount)) *
      100,
  );

  const monthlyCycle = report.recurringExpenses.monthlyCycleStatus;

  return (
    <div className="space-y-6 pb-10">
      {/* Thanh điều khiển chọn kỳ báo cáo & xuất file (ẩn khi in PDF) */}
      <div className="print:hidden bg-white rounded-xl border border-[#DCE2F2] p-4 sm:p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <FileBarChart2 className="w-5 h-5 text-[#1577AA]" />
              <h1 className="font-editorial text-xl sm:text-2xl font-semibold text-[#232B78]">
                Báo cáo quản trị tài chính
              </h1>
            </div>
            <p className="text-xs text-[#4B5563] mt-1">
              Tổng hợp toàn diện Thu – Chi, Chi phí thường xuyên, Danh mục đầu tư, Thanh khoản (A1) &amp; Tiền nhàn rỗi (A2) theo Tháng, Quý và Năm cho Ban lãnh đạo.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {granularity === 'month' &&
              report.periodCloseStatus !== 'closed' &&
              currentUser.role === 'admin' && (
                <button
                  type="button"
                  onClick={() => setConfirmCloseOpen((v) => !v)}
                  className="h-9 px-3 rounded-[7px] border border-[#232B78]/30 bg-[#F7F9FC] hover:bg-[#EDF7FD] text-[#232B78] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <Lock className="w-3.5 h-3.5" />
                  Chốt {report.period.shortLabel}
                </button>
              )}
            <button
              type="button"
              onClick={handleExportCsv}
              className="h-9 px-3.5 rounded-[7px] border border-[#DCE2F2] bg-white hover:bg-[#F7F9FC] text-[#232B78] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5 text-[#1577AA]" />
              Xuất Excel (CSV)
            </button>
            <button
              type="button"
              onClick={handlePrintPdf}
              className="h-9 px-3.5 rounded-[7px] bg-[#232B78] hover:bg-[#2D3791] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Printer className="w-3.5 h-3.5" />
              In / Xuất PDF
            </button>
          </div>
        </div>

        {/* Bộ chọn cấp kỳ (Tháng / Quý / Năm) và kỳ cụ thể */}
        <div className="pt-3 border-t border-[#E6EBF7] flex flex-wrap items-center justify-between gap-3">
          <div
            className="inline-flex p-1 rounded-lg bg-[#F0F4FA]"
            role="tablist"
            aria-label="Chọn cấp độ kỳ báo cáo quản trị"
          >
            {(
              [
                { id: 'month', label: 'Báo cáo Tháng' },
                { id: 'quarter', label: 'Báo cáo Quý' },
                { id: 'year', label: 'Báo cáo Năm' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={granularity === tab.id}
                onClick={() => setGranularity(tab.id)}
                className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  granularity === tab.id
                    ? 'bg-[#232B78] text-white shadow-xs'
                    : 'text-[#4B5563] hover:text-[#232B78]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => handleStepPeriod(-1)}
              aria-label="Kỳ trước"
              className="h-9 w-9 rounded-[7px] border border-[#DCE2F2] bg-white hover:bg-[#F7F9FC] text-[#232B78] flex items-center justify-center cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>

            {granularity === 'month' && (
              <select
                aria-label="Chọn tháng báo cáo"
                value={selectedMonth}
                onChange={(e) => setSelectedMonth(Number(e.target.value))}
                className="h-9 px-3 rounded-[7px] border border-[#DCE2F2] bg-[#F7F9FC] text-xs font-medium text-[#232B78] focus:outline-none focus:border-[#1577AA]"
              >
                {Array.from({ length: 12 }, (_, idx) => idx + 1).map((m) => (
                  <option key={m} value={m}>
                    Tháng {String(m).padStart(2, '0')}
                  </option>
                ))}
              </select>
            )}

            {granularity === 'quarter' && (
              <div className="inline-flex rounded-[7px] border border-[#DCE2F2] overflow-hidden bg-[#F7F9FC]">
                {([1, 2, 3, 4] as const).map((q) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => setSelectedQuarter(q)}
                    className={`h-9 px-3 text-xs font-semibold cursor-pointer ${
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
              className="h-9 px-3 rounded-[7px] border border-[#DCE2F2] bg-[#F7F9FC] text-xs font-semibold font-mono text-[#232B78] focus:outline-none focus:border-[#1577AA]"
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
              className="h-9 w-9 rounded-[7px] border border-[#DCE2F2] bg-white hover:bg-[#F7F9FC] text-[#232B78] flex items-center justify-center cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Hộp xác nhận chốt kỳ tháng ngay trên trang Báo cáo */}
        {confirmCloseOpen && granularity === 'month' && currentUser.role === 'admin' && (
          <div className="rounded-lg bg-[#F7F9FC] border border-[#232B78]/25 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="text-xs text-[#374151] space-y-1">
              <div className="font-semibold text-[#232B78]">
                Xác nhận chốt sổ {report.period.label} và chuyển kỳ nhập liệu sang{' '}
                {getMonthDateRange(shiftMonthKey(report.period.periodKey, 1)).label}?
              </div>
              <p className="text-[11px] text-[#4B5563]">
                Chứng từ đến ngày <strong className="font-mono">{formatDateVN(report.period.endDate)}</strong> sẽ được khóa sổ có nhật ký kiểm toán.
                {monthlyCycle && monthlyCycle.recurringPendingCount > 0
                  ? ` Hiện còn ${monthlyCycle.recurringPendingCount}/${monthlyCycle.recurringTotalCount} khoản chi định kỳ chưa nhập.`
                  : ' Toàn bộ khoản chi định kỳ đã được kiểm tra.'}
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setConfirmCloseOpen(false)}
                className="px-3 py-1.5 rounded-[7px] border border-[#DCE2F2] bg-white text-xs text-[#4B5563] hover:bg-[#F7F9FC] cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={isClosingPeriod}
                onClick={handleCloseMonthFromReport}
                className="px-3.5 py-1.5 rounded-[7px] bg-[#232B78] hover:bg-[#2D3791] text-white text-xs font-semibold disabled:opacity-60 cursor-pointer"
              >
                {isClosingPeriod ? 'Đang chốt kỳ...' : `Xác nhận chốt ${report.period.shortLabel}`}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* ==================================================================== */}
      {/* BẢN BÁO CÁO QUẢN TRỊ CHUẨN ĐIỀU HÀNH (XEM TRÊN WEB + IN PDF A4)      */}
      {/* ==================================================================== */}
      <article id="executive-report-sheet" className="space-y-6">
        {/* Đầu trang báo cáo doanh nghiệp */}
        <section className="bg-white rounded-xl border border-[#DCE2F2] p-5 sm:p-6 print:border-[#232B78]/30 print:rounded-none print-avoid-break">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 pb-4 border-b border-[#E6EBF7]">
            <div className="space-y-2">
              <KnaHorizontalLockup className="max-w-[260px]" />
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-[#1577AA]">
                  Báo cáo quản trị điều hành định kỳ · {mode === 'demo' ? 'Dữ liệu mẫu minh họa' : 'Dữ liệu thực KNA Group'}
                </p>
                <h2 className="font-editorial text-2xl sm:text-3xl font-semibold text-[#232B78] mt-0.5">
                  Báo cáo tài chính {report.period.label}
                </h2>
              </div>
            </div>

            <div className="text-xs text-[#374151] sm:text-right space-y-1.5 bg-[#F7F9FC] border border-[#E6EBF7] rounded-lg px-4 py-3 print:bg-white">
              <div className="font-semibold text-[#232B78]">{report.scopeLabel}</div>
              <div className="text-[11px] text-[#4B5563] font-mono tabular-nums">
                Kỳ số liệu: {formatDateVN(report.period.startDate)} → {formatDateVN(report.period.endDate)}
              </div>
              <div className="text-[11px] text-[#4B5563]">
                Kỳ so sánh: <strong>{report.period.comparison.label}</strong>
              </div>
              <div className="pt-1 flex flex-wrap sm:justify-end gap-2">
                <span
                  className={`inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded ${
                    report.periodCloseStatus === 'closed'
                      ? 'bg-[#ECFDF5] text-[#15803D]'
                      : 'bg-[#FEF6EE] text-[#9A4A10]'
                  }`}
                >
                  {report.periodCloseStatus === 'closed' ? (
                    <Lock className="w-3 h-3" />
                  ) : (
                    <Calendar className="w-3 h-3" />
                  )}
                  {report.periodCloseLabel}
                </span>
                <span
                  className={`inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded ${
                    report.dataVerification.verificationTone === 'verified'
                      ? 'bg-[#EDF7FD] text-[#1577AA]'
                      : 'bg-[#FEF2F2] text-[#991B1B]'
                  }`}
                >
                  {report.dataVerification.verificationBadgeLabel}
                </span>
              </div>
            </div>
          </div>

          {/* 1. DẢI 6 CHỈ SỐ ĐIỀU HÀNH CỐT LÕI */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3.5 pt-5">
            <div className="rounded-lg border border-[#DCE2F2] bg-[#FBFDFE] p-4 space-y-1">
              <div className="flex items-center justify-between text-[11px] text-[#4B5563]">
                <span>Thực thu trong kỳ</span>
                {formatDeltaBadge(report.kpis.actualInflow.deltaPct)}
              </div>
              <div className="text-xl font-bold font-mono tabular-nums text-[#232B78]">
                {formatNullableVND(report.kpis.actualInflow.current, true)}
              </div>
              <div className="text-[11px] text-[#6B7280] font-mono tabular-nums">
                Kỳ trước ({report.period.comparison.shortLabel}):{' '}
                {formatNullableVND(report.kpis.actualInflow.previous, true)}
              </div>
            </div>

            <div className="rounded-lg border border-[#DCE2F2] bg-[#FBFDFE] p-4 space-y-1">
              <div className="flex items-center justify-between text-[11px] text-[#4B5563]">
                <span>Thực chi trong kỳ</span>
                {formatDeltaBadge(report.kpis.actualOutflow.deltaPct, true)}
              </div>
              <div className="text-xl font-bold font-mono tabular-nums text-[#232B78]">
                {formatNullableVND(report.kpis.actualOutflow.current, true)}
              </div>
              <div className="text-[11px] text-[#6B7280] font-mono tabular-nums">
                Kỳ trước ({report.period.comparison.shortLabel}):{' '}
                {formatNullableVND(report.kpis.actualOutflow.previous, true)}
              </div>
            </div>

            <div className="rounded-lg border border-[#DCE2F2] bg-[#FBFDFE] p-4 space-y-1">
              <div className="flex items-center justify-between text-[11px] text-[#4B5563]">
                <span>Dòng tiền ròng</span>
                {formatDeltaBadge(report.kpis.netCashflow.deltaPct)}
              </div>
              <div
                className={`text-xl font-bold font-mono tabular-nums ${
                  (report.kpis.netCashflow.current ?? 0) >= 0
                    ? 'text-[#15803D]'
                    : 'text-[#B91C1C]'
                }`}
              >
                {(report.kpis.netCashflow.current ?? 0) > 0 ? '+' : ''}
                {formatNullableVND(report.kpis.netCashflow.current, true)}
              </div>
              <div className="text-[11px] text-[#6B7280] font-mono tabular-nums">
                {report.kpis.transactionCountInPeriod} giao dịch · Luân chuyển nội bộ:{' '}
                {formatVND(report.kpis.internalTransferVolume, true)}
              </div>
            </div>

            <div className="rounded-lg border border-[#DCE2F2] bg-[#FBFDFE] p-4 space-y-1">
              <div className="flex items-center justify-between text-[11px] text-[#4B5563]">
                <span>Thanh khoản khả dụng xác minh (A1)</span>
                <span className="text-[10px] font-mono text-[#6B7280]">
                  Sổ sách: {formatNullableVND(report.kpis.bookCashBalance, true)}
                </span>
              </div>
              <div
                className={`text-xl font-bold font-mono tabular-nums ${
                  report.kpis.verifiedAvailableCash !== null
                    ? 'text-[#1577AA]'
                    : 'text-[#9A4A10]'
                }`}
              >
                {formatNullableVND(report.kpis.verifiedAvailableCash, true)}
              </div>
              <div className="text-[11px] text-[#6B7280]">
                {report.dataVerification.verificationBadgeLabel}
              </div>
            </div>

            <div className="rounded-lg border border-[#DCE2F2] bg-[#FBFDFE] p-4 space-y-1">
              <div className="flex items-center justify-between text-[11px] text-[#4B5563]">
                <span>Hạn mức tiền nhàn rỗi (A2)</span>
                <span
                  className={`text-[10px] font-semibold ${
                    report.kpis.idleCashEligible ? 'text-[#15803D]' : 'text-[#B91C1C]'
                  }`}
                >
                  {report.kpis.idleCashEligible ? 'Đủ điều kiện' : 'Đang khóa'}
                </span>
              </div>
              <div
                className={`text-xl font-bold font-mono tabular-nums ${
                  report.kpis.potentialInvestableCash !== null
                    ? 'text-[#232B78]'
                    : 'text-[#991B1B]'
                }`}
              >
                {formatNullableVND(report.kpis.potentialInvestableCash, true)}
              </div>
              <div className="text-[11px] text-[#6B7280] line-clamp-2">
                {report.kpis.idleCashEligible
                  ? report.kpis.idleCashDisclaimer
                  : report.kpis.idleCashBlockedMessage}
              </div>
            </div>

            <div className="rounded-lg border border-[#DCE2F2] bg-[#FBFDFE] p-4 space-y-1">
              <div className="flex items-center justify-between text-[11px] text-[#4B5563]">
                <span>Danh mục đầu tư K Capital (NAV)</span>
                <span className="text-[11px] font-mono tabular-nums text-[#1577AA] font-semibold">
                  {report.kpis.investmentWeightedYieldPct !== null
                    ? `${report.kpis.investmentWeightedYieldPct}%/năm`
                    : 'Chưa đủ dữ liệu'}
                </span>
              </div>
              <div className="text-xl font-bold font-mono tabular-nums text-[#232B78]">
                {formatVND(report.kpis.investmentCurrentValue, true)}
              </div>
              <div className="text-[11px] text-[#6B7280] font-mono tabular-nums">
                {report.kpis.activeInvestmentCount} khoản · Vốn gốc:{' '}
                {formatVND(report.kpis.investmentTotalPrincipal, true)}
              </div>
            </div>
          </div>
        </section>

        {/* 2. NHẬN XÉT ĐIỀU HÀNH TỰ ĐỘNG & CẢNH BÁO RỦI RO */}
        <section className="bg-white rounded-xl border border-[#DCE2F2] p-5 sm:p-6 space-y-4 print-avoid-break">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E6EBF7] pb-3">
            <div>
              <h3 className="text-base font-semibold text-[#232B78]">
                1. Nhận xét điều hành &amp; Cảnh báo rủi ro
              </h3>
              <p className="text-xs text-[#6B7280] mt-0.5">
                Tự động sinh từ số liệu thực tế trong kỳ · Tuyệt đối không sử dụng số liệu ước đoán chưa kiểm chứng.
              </p>
            </div>
            <button
              type="button"
              disabled={isGeneratingAi}
              onClick={handleGenerateAiBrief}
              className="print:hidden h-8 px-3 rounded-[7px] border border-[#1577AA]/35 bg-[#EDF7FD] hover:bg-[#DCEFF9] text-[#1577AA] text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-60 cursor-pointer whitespace-nowrap"
            >
              <Sparkles className="w-3.5 h-3.5" />
              {isGeneratingAi
                ? 'Đang tổng hợp lời bình...'
                : activeAiNarrative
                  ? 'Làm mới tóm lược AI'
                  : 'Tóm lược AI cho Ban lãnh đạo'}
            </button>
          </div>

          {/* Đoạn tóm tắt điều hành */}
          <div className="rounded-lg bg-[#F7F9FC] border border-[#DCE2F2] p-4 space-y-2">
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <span className="font-semibold uppercase tracking-wide text-[#232B78]">
                Tóm tắt nhanh cho Ban lãnh đạo
              </span>
              {activeAiNarrative && (
                <span className="text-[#1577AA] font-medium">
                  {activeAiNarrative.source === 'gemini'
                    ? 'Lời bình AI bám sát đúng số liệu báo cáo'
                    : 'Tổng hợp chuẩn từ động cơ báo cáo'}
                </span>
              )}
            </div>
            <p className="text-sm text-[#1F2937] leading-relaxed">
              {activeAiNarrative
                ? activeAiNarrative.executiveSummary
                : report.executiveBrief.summaryParagraph}
            </p>
            {activeAiNarrative && activeAiNarrative.keyTakeaways.length > 0 && (
              <ul className="pt-2 border-t border-[#E6EBF7] space-y-1 text-xs text-[#374151] list-disc pl-5">
                {activeAiNarrative.keyTakeaways.map((item, idx) => (
                  <li key={idx}>{item}</li>
                ))}
              </ul>
            )}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Điểm nhấn số liệu */}
            <div className="space-y-2.5">
              <div className="text-xs font-semibold uppercase tracking-wide text-[#1577AA]">
                Điểm nhấn tài chính kỳ này
              </div>
              {report.executiveBrief.highlights.map((h) => (
                <div
                  key={h.id}
                  className="rounded-lg border border-[#E6EBF7] bg-white p-3.5 space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold text-[#1577AA]">{h.section}</span>
                  </div>
                  <div className="text-xs font-semibold text-[#111827]">{h.title}</div>
                  <p className="text-xs text-[#4B5563] leading-relaxed">{h.detail}</p>
                </div>
              ))}
            </div>

            {/* Cảnh báo rủi ro & Khuyến nghị */}
            <div className="space-y-2.5">
              <div className="text-xs font-semibold uppercase tracking-wide text-[#9A4A10]">
                Cảnh báo rủi ro &amp; Điểm cần xử lý
              </div>
              {report.executiveBrief.riskAlerts.length === 0 ? (
                <div className="rounded-lg border border-[#BBF7D0] bg-[#F0FDF4] p-3.5 text-xs text-[#166534] flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>Không phát sinh cảnh báo rủi ro trọng yếu trong kỳ báo cáo này.</span>
                </div>
              ) : (
                report.executiveBrief.riskAlerts.map((r) => (
                  <div
                    key={r.id}
                    className={`rounded-lg border p-3.5 space-y-1 ${
                      r.severity === 'critical'
                        ? 'border-[#FECACA] bg-[#FEF2F2]'
                        : 'border-[#FDE68A] bg-[#FFFBEB]'
                    }`}
                  >
                    <div className="flex items-center gap-1.5 text-[11px] font-semibold">
                      {r.severity === 'critical' ? (
                        <ShieldAlert className="w-3.5 h-3.5 text-[#B91C1C]" />
                      ) : (
                        <AlertTriangle className="w-3.5 h-3.5 text-[#B45309]" />
                      )}
                      <span
                        className={
                          r.severity === 'critical' ? 'text-[#991B1B]' : 'text-[#92400E]'
                        }
                      >
                        {r.section}
                      </span>
                    </div>
                    <div className="text-xs font-semibold text-[#111827]">{r.title}</div>
                    <p className="text-xs text-[#4B5563] leading-relaxed">{r.detail}</p>
                  </div>
                ))
              )}

              <div className="rounded-lg border border-[#DCE2F2] bg-[#F7F9FC] p-3.5 space-y-1.5">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-[#232B78]">
                  Khuyến nghị hành động ưu tiên
                </div>
                <ul className="space-y-1 text-xs text-[#374151] list-disc pl-4">
                  {(activeAiNarrative?.priorityActions.length
                    ? activeAiNarrative.priorityActions
                    : report.executiveBrief.recommendations
                  ).map((rec, idx) => (
                    <li key={idx} className="leading-relaxed">
                      {rec}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        </section>

        {/* 3. BIỂU ĐỒ THU – CHI & BẢNG PHÂN TÍCH CHI PHÍ THEO HẠNG MỤC */}
        <section className="bg-white rounded-xl border border-[#DCE2F2] p-5 sm:p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E6EBF7] pb-3">
            <div>
              <h3 className="text-base font-semibold text-[#232B78]">
                2. Diễn biến dòng tiền &amp; Cơ cấu chi phí theo hạng mục
              </h3>
              <p className="text-xs text-[#6B7280] mt-0.5">
                Phân tích thực thu, thực chi theo từng phân đoạn thời gian và chi tiết chênh lệch kế hoạch – thực tế từng hạng mục.
              </p>
            </div>
            {granularity === 'year' && (
              <div className="print:hidden inline-flex p-0.5 rounded-md bg-[#F0F4FA] text-xs">
                <button
                  type="button"
                  onClick={() => setAnnualChartMode('quarters')}
                  className={`px-2.5 py-1 rounded font-medium cursor-pointer ${
                    annualChartMode === 'quarters'
                      ? 'bg-[#232B78] text-white'
                      : 'text-[#4B5563]'
                  }`}
                >
                  Theo 4 Quý
                </button>
                <button
                  type="button"
                  onClick={() => setAnnualChartMode('months')}
                  className={`px-2.5 py-1 rounded font-medium cursor-pointer ${
                    annualChartMode === 'months'
                      ? 'bg-[#232B78] text-white'
                      : 'text-[#4B5563]'
                  }`}
                >
                  Theo 12 Tháng
                </button>
              </div>
            )}
          </div>

          {/* Biểu đồ xu hướng dòng tiền */}
          <div className="h-[260px] w-full print-avoid-break">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartSeries} margin={{ top: 8, right: 12, left: 4, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E6EBF7" vertical={false} />
                <XAxis
                  dataKey="label"
                  tick={{ fontSize: 11, fill: '#4B5563' }}
                  axisLine={{ stroke: '#DCE2F2' }}
                  tickLine={false}
                />
                <YAxis
                  tick={{ fontSize: 11, fill: '#4B5563' }}
                  axisLine={false}
                  tickLine={false}
                  tickFormatter={(v: number) => formatVND(v, true)}
                  width={76}
                />
                <Tooltip
                  formatter={(value: unknown, name: unknown) => [
                    formatVND(Number(value) || 0),
                    String(name),
                  ]}
                  contentStyle={{
                    borderRadius: 8,
                    border: '1px solid #DCE2F2',
                    fontSize: 12,
                  }}
                />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Bar dataKey="inflow" name="Thực thu" fill="#1577AA" radius={[4, 4, 0, 0]} />
                <Bar dataKey="outflow" name="Thực chi" fill="#DF8B42" radius={[4, 4, 0, 0]} />
                <Bar dataKey="net" name="Dòng tiền ròng" fill="#232B78" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>

          {/* Thanh tỷ trọng cơ cấu chi phí */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-1 print-avoid-break">
            <div className="rounded-lg border border-[#E6EBF7] bg-[#F7F9FC] p-3 space-y-1.5">
              <div className="flex justify-between text-[11px] font-medium text-[#374151]">
                <span>Chi định kỳ vs Một lần</span>
                <span className="font-mono tabular-nums text-[#232B78]">{recurringSharePct}% định kỳ</span>
              </div>
              <div className="h-2 rounded-full bg-[#DCE2F2] overflow-hidden">
                <div className="h-full bg-[#232B78]" style={{ width: `${recurringSharePct}%` }} />
              </div>
              <div className="flex justify-between text-[11px] text-[#6B7280] font-mono tabular-nums">
                <span>Định kỳ: {formatVND(report.expenseStructure.recurringAmount, true)}</span>
                <span>Một lần: {formatVND(report.expenseStructure.oneOffAmount, true)}</span>
              </div>
            </div>

            <div className="rounded-lg border border-[#E6EBF7] bg-[#F7F9FC] p-3 space-y-1.5">
              <div className="flex justify-between text-[11px] font-medium text-[#374151]">
                <span>Định phí vs Biến phí</span>
                <span className="font-mono tabular-nums text-[#1577AA]">{fixedSharePct}% cố định</span>
              </div>
              <div className="h-2 rounded-full bg-[#DCE2F2] overflow-hidden">
                <div className="h-full bg-[#1577AA]" style={{ width: `${fixedSharePct}%` }} />
              </div>
              <div className="flex justify-between text-[11px] text-[#6B7280] font-mono tabular-nums">
                <span>Cố định: {formatVND(report.expenseStructure.fixedAmount, true)}</span>
                <span>Biến đổi: {formatVND(report.expenseStructure.variableAmount, true)}</span>
              </div>
            </div>

            <div className="rounded-lg border border-[#E6EBF7] bg-[#F7F9FC] p-3 space-y-1.5">
              <div className="flex justify-between text-[11px] font-medium text-[#374151]">
                <span>Theo kế hoạch vs Ngoài KH</span>
                <span className="font-mono tabular-nums text-[#9A4A10]">
                  {100 - plannedSharePct}% ngoài KH
                </span>
              </div>
              <div className="h-2 rounded-full bg-[#FDE68A] overflow-hidden">
                <div className="h-full bg-[#15803D]" style={{ width: `${plannedSharePct}%` }} />
              </div>
              <div className="flex justify-between text-[11px] text-[#6B7280] font-mono tabular-nums">
                <span>Kế hoạch: {formatVND(report.expenseStructure.plannedAmount, true)}</span>
                <span>Ngoài KH: {formatVND(report.expenseStructure.unplannedAmount, true)}</span>
              </div>
            </div>
          </div>

          {/* Bảng chi tiết từng hạng mục chi phí */}
          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="border-y border-[#DCE2F2] bg-[#F7F9FC] text-[#232B78]">
                  <th className="text-left py-2.5 px-3 font-semibold">Hạng mục chi phí</th>
                  <th className="text-right py-2.5 px-2.5 font-semibold">Khoản</th>
                  <th className="text-right py-2.5 px-2.5 font-semibold">Dự kiến (KH)</th>
                  <th className="text-right py-2.5 px-2.5 font-semibold">Phát sinh</th>
                  <th className="text-right py-2.5 px-2.5 font-semibold">Đã chi</th>
                  <th className="text-right py-2.5 px-2.5 font-semibold">Còn phải trả</th>
                  <th className="text-right py-2.5 px-2.5 font-semibold">Lệch vs KH</th>
                  <th className="text-right py-2.5 px-2.5 font-semibold">Tỷ trọng</th>
                  <th className="text-right py-2.5 px-3 font-semibold">
                    So kỳ trước ({report.period.comparison.shortLabel})
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EEF1F9]">
                {report.categoryBreakdown.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="py-6 text-center text-[#6B7280]">
                      Chưa phát sinh khoản chi phí nào trong {report.period.label} cho phạm vi {report.scopeLabel}.
                    </td>
                  </tr>
                ) : (
                  report.categoryBreakdown.map((row) => (
                    <tr key={row.category} className="hover:bg-[#F7F9FC]/70">
                      <td className="py-2.5 px-3 font-medium text-[#111827]">
                        <div>{row.category}</div>
                        {(row.recurringCount > 0 || row.unplannedCount > 0) && (
                          <div className="text-[10px] text-[#6B7280]">
                            {row.recurringCount > 0 ? `${row.recurringCount} định kỳ` : ''}
                            {row.recurringCount > 0 && row.unplannedCount > 0 ? ' · ' : ''}
                            {row.unplannedCount > 0 ? `${row.unplannedCount} ngoài KH` : ''}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-2.5 text-right font-mono tabular-nums text-[#4B5563]">
                        {row.itemCount}
                      </td>
                      <td className="py-2.5 px-2.5 text-right font-mono tabular-nums text-[#4B5563]">
                        {formatVND(row.plannedAmount)}
                      </td>
                      <td className="py-2.5 px-2.5 text-right font-mono tabular-nums font-medium text-[#111827]">
                        {formatVND(row.incurredAmount)}
                      </td>
                      <td className="py-2.5 px-2.5 text-right font-mono tabular-nums text-[#15803D]">
                        {formatVND(row.actualPaidAmount)}
                      </td>
                      <td className="py-2.5 px-2.5 text-right font-mono tabular-nums text-[#9A4A10]">
                        {formatVND(row.remainingAmount)}
                      </td>
                      <td
                        className={`py-2.5 px-2.5 text-right font-mono tabular-nums font-medium ${
                          row.varianceAmount > 0
                            ? 'text-[#B91C1C]'
                            : row.varianceAmount < 0
                              ? 'text-[#15803D]'
                              : 'text-[#6B7280]'
                        }`}
                      >
                        {row.varianceAmount > 0 ? '+' : ''}
                        {formatVND(row.varianceAmount)}
                      </td>
                      <td className="py-2.5 px-2.5 text-right font-mono tabular-nums text-[#232B78] font-semibold">
                        {row.sharePct.toFixed(1)}%
                      </td>
                      <td className="py-2.5 px-3 text-right">
                        {formatDeltaBadge(row.deltaPct, true)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
              {report.categoryBreakdown.length > 0 && (
                <tfoot>
                  <tr className="border-t-2 border-[#232B78]/20 bg-[#F7F9FC] font-semibold text-[#232B78]">
                    <td className="py-2.5 px-3">Tổng cộng chi phí trong kỳ</td>
                    <td className="py-2.5 px-2.5 text-right font-mono tabular-nums">
                      {report.expenseStructure.totalCount}
                    </td>
                    <td className="py-2.5 px-2.5 text-right font-mono tabular-nums">
                      {formatVND(report.expenseStructure.totalPlanned)}
                    </td>
                    <td className="py-2.5 px-2.5 text-right font-mono tabular-nums">
                      {formatVND(report.expenseStructure.totalIncurred)}
                    </td>
                    <td className="py-2.5 px-2.5 text-right font-mono tabular-nums text-[#15803D]">
                      {formatVND(report.expenseStructure.totalActualPaid)}
                    </td>
                    <td className="py-2.5 px-2.5 text-right font-mono tabular-nums text-[#9A4A10]">
                      {formatVND(report.expenseStructure.totalRemaining)}
                    </td>
                    <td className="py-2.5 px-2.5 text-right font-mono tabular-nums">
                      {formatVND(
                        report.expenseStructure.totalIncurred - report.expenseStructure.totalPlanned,
                      )}
                    </td>
                    <td className="py-2.5 px-2.5 text-right font-mono tabular-nums">100.0%</td>
                    <td className="py-2.5 px-3" />
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </section>

        {/* 4. CHI PHÍ THƯỜNG XUYÊN (CHỊ A) & TIẾN ĐỘ HOÀN TẤT KỲ NHẬP */}
        <section className="bg-white rounded-xl border border-[#DCE2F2] p-5 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E6EBF7] pb-3">
            <div>
              <h3 className="text-base font-semibold text-[#232B78]">
                3. Tổng hợp Chi phí thường xuyên (Chị A) &amp; Nhà cung cấp trọng yếu
              </h3>
              <p className="text-xs text-[#6B7280] mt-0.5">
                Theo dõi các nhà cung cấp chi lớn nhất trong kỳ và mức độ hoàn tất các khoản chi định kỳ trước khi chốt sổ.
              </p>
            </div>
            {monthlyCycle && monthlyCycle.recurringPendingCount > 0 && (
              <button
                type="button"
                onClick={() => {
                  setActiveEntryMonthKey(monthlyCycle.monthKey);
                  openQuickEntry('expense');
                }}
                className="print:hidden h-8 px-3 rounded-[7px] bg-[#1577AA] hover:bg-[#0F5E88] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <MessageSquareText className="w-3.5 h-3.5" />
                Nhập bổ sung {monthlyCycle.recurringPendingCount} khoản định kỳ
              </button>
            )}
          </div>

          {monthlyCycle && monthlyCycle.recurringTotalCount > 0 && (
            <div className="rounded-lg border border-[#DCE2F2] bg-[#F7F9FC] p-4 space-y-3 print-avoid-break">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-semibold text-[#232B78]">
                  Tiến độ hoàn tất khoản định kỳ {monthlyCycle.label}:{' '}
                  <span className="font-mono tabular-nums text-[#1577AA]">
                    {monthlyCycle.recurringCompletedCount}/{monthlyCycle.recurringTotalCount} khoản (
                    {monthlyCycle.recurringCompletionPct ?? 0}%)
                  </span>
                </div>
                <span
                  className={`text-[11px] font-semibold ${
                    monthlyCycle.recurringPendingCount === 0
                      ? 'text-[#15803D]'
                      : 'text-[#9A4A10]'
                  }`}
                >
                  {monthlyCycle.recurringPendingCount === 0
                    ? 'Đầy đủ — sẵn sàng chốt kỳ'
                    : `Còn thiếu ${monthlyCycle.recurringPendingCount} khoản định kỳ`}
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                {monthlyCycle.recurringChecklist.slice(0, 9).map((item) => (
                  <div
                    key={item.signature}
                    className={`rounded-md border px-3 py-2 text-[11px] flex items-center justify-between gap-2 ${
                      item.enteredInCurrentMonth
                        ? 'bg-white border-[#BBF7D0]'
                        : 'bg-[#FFFBEB] border-[#FDE68A]'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-[#111827] truncate">{item.vendor}</div>
                      <div className="text-[10px] text-[#6B7280] truncate">
                        {item.entityShortName} ·{' '}
                        <span className="font-mono tabular-nums">
                          {formatVND(item.matchedCurrentAmount ?? item.referenceAmount, true)}
                        </span>
                      </div>
                    </div>
                    <span
                      className={`text-[10px] font-semibold shrink-0 ${
                        item.enteredInCurrentMonth ? 'text-[#15803D]' : 'text-[#9A4A10]'
                      }`}
                    >
                      {item.enteredInCurrentMonth ? 'Đã nhập' : 'Chưa nhập'}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Top nhà cung cấp */}
          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="border-y border-[#DCE2F2] bg-[#F7F9FC] text-[#232B78]">
                  <th className="text-left py-2.5 px-3 font-semibold">Nhà cung cấp / Đối tác chi</th>
                  <th className="text-left py-2.5 px-2.5 font-semibold">Hạng mục</th>
                  <th className="text-left py-2.5 px-2.5 font-semibold">Pháp nhân</th>
                  <th className="text-right py-2.5 px-2.5 font-semibold">Số lần</th>
                  <th className="text-right py-2.5 px-2.5 font-semibold">Dự kiến</th>
                  <th className="text-right py-2.5 px-2.5 font-semibold">Đã thanh toán</th>
                  <th className="text-right py-2.5 px-3 font-semibold">Còn phải trả</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EEF1F9]">
                {report.recurringExpenses.topVendors.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-5 text-center text-[#6B7280]">
                      Chưa có dữ liệu nhà cung cấp trong kỳ báo cáo.
                    </td>
                  </tr>
                ) : (
                  report.recurringExpenses.topVendors.map((v, idx) => (
                    <tr key={`${v.vendor}-${idx}`} className="hover:bg-[#F7F9FC]/70">
                      <td className="py-2 px-3 font-medium text-[#111827]">{v.vendor}</td>
                      <td className="py-2 px-2.5 text-[#4B5563]">{v.category}</td>
                      <td className="py-2 px-2.5 text-[#4B5563]">{v.entityShortName}</td>
                      <td className="py-2 px-2.5 text-right font-mono tabular-nums">{v.count}</td>
                      <td className="py-2 px-2.5 text-right font-mono tabular-nums text-[#4B5563]">
                        {formatVND(v.plannedAmount)}
                      </td>
                      <td className="py-2 px-2.5 text-right font-mono tabular-nums text-[#15803D] font-medium">
                        {formatVND(v.actualPaidAmount)}
                      </td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums text-[#9A4A10]">
                        {formatVND(v.remainingAmount)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>

        {/* 5. BÁO CÁO ĐẦU TƯ TIỀN NHÀN RỖI (K CAPITAL) */}
        <section className="bg-white rounded-xl border border-[#DCE2F2] p-5 sm:p-6 space-y-4 print-avoid-break">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E6EBF7] pb-3">
            <div>
              <h3 className="text-base font-semibold text-[#232B78] flex items-center gap-2">
                <TrendingUp className="w-4 h-4 text-[#1577AA]" />
                4. Danh mục Đầu tư tiền nhàn rỗi (K Capital)
              </h3>
              <p className="text-xs text-[#6B7280] mt-0.5">
                Phân bổ tài sản đang hiệu lực, thu nhập đã thực nhận, giải ngân mới trong kỳ và lịch đáo hạn 60 ngày tới.
              </p>
            </div>
            <span className="text-[11px] font-mono tabular-nums text-[#4B5563]">
              Thu nhập thực nhận lũy kế: <strong className="text-[#15803D]">{formatVND(report.kpis.investmentRealizedIncome)}</strong>
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="border-y border-[#DCE2F2] bg-[#F7F9FC] text-[#232B78]">
                  <th className="text-left py-2.5 px-3 font-semibold">Loại tài sản</th>
                  <th className="text-right py-2.5 px-2.5 font-semibold">Số khoản</th>
                  <th className="text-right py-2.5 px-2.5 font-semibold">Vốn gốc</th>
                  <th className="text-right py-2.5 px-2.5 font-semibold">Giá trị hiện tại (NAV)</th>
                  <th className="text-right py-2.5 px-2.5 font-semibold">Chênh lệch định giá</th>
                  <th className="text-right py-2.5 px-2.5 font-semibold">Lợi suất BQ</th>
                  <th className="text-right py-2.5 px-3 font-semibold">Tỷ trọng</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EEF1F9]">
                {report.investmentsReport.byAssetClass.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-5 text-center text-[#6B7280]">
                      Chưa có khoản đầu tư tài chính đang hiệu lực cho phạm vi {report.scopeLabel}.
                    </td>
                  </tr>
                ) : (
                  report.investmentsReport.byAssetClass.map((row) => (
                    <tr key={row.assetClass}>
                      <td className="py-2.5 px-3 font-medium text-[#111827]">{row.label}</td>
                      <td className="py-2.5 px-2.5 text-right font-mono tabular-nums">{row.count}</td>
                      <td className="py-2.5 px-2.5 text-right font-mono tabular-nums text-[#4B5563]">
                        {formatVND(row.principalAmount)}
                      </td>
                      <td className="py-2.5 px-2.5 text-right font-mono tabular-nums font-semibold text-[#232B78]">
                        {formatVND(row.currentValue)}
                      </td>
                      <td
                        className={`py-2.5 px-2.5 text-right font-mono tabular-nums ${
                          row.unrealizedGain >= 0 ? 'text-[#15803D]' : 'text-[#B91C1C]'
                        }`}
                      >
                        {row.unrealizedGain > 0 ? '+' : ''}
                        {formatVND(row.unrealizedGain)}
                      </td>
                      <td className="py-2.5 px-2.5 text-right font-mono tabular-nums text-[#1577AA]">
                        {row.weightedYieldPct !== null
                          ? `${row.weightedYieldPct.toFixed(2)}%`
                          : 'Chưa đủ dữ liệu'}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold">
                        {row.sharePct.toFixed(1)}%
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-1">
            <div className="rounded-lg border border-[#E6EBF7] p-3.5 space-y-2">
              <div className="text-xs font-semibold text-[#232B78]">
                Giải ngân đầu tư mới trong {report.period.shortLabel} ({report.investmentsReport.newInvestmentsInPeriod.length})
              </div>
              {report.investmentsReport.newInvestmentsInPeriod.length === 0 ? (
                <p className="text-xs text-[#6B7280]">Không có khoản đầu tư mới giải ngân trong kỳ này.</p>
              ) : (
                <div className="space-y-1.5">
                  {report.investmentsReport.newInvestmentsInPeriod.slice(0, 5).map((inv) => (
                    <div
                      key={inv.id}
                      className="flex items-center justify-between gap-2 text-xs py-1 border-t border-[#F1F5F9]"
                    >
                      <div className="min-w-0">
                        <div className="font-medium text-[#111827] truncate">{inv.name}</div>
                        <div className="text-[11px] text-[#6B7280]">
                          {inv.institution} · Bắt đầu {formatDateVN(inv.startDate)} · {inv.expectedYieldPct}%/năm
                        </div>
                      </div>
                      <span className="font-mono tabular-nums font-semibold text-[#232B78] shrink-0">
                        {formatVND(inv.principalAmount, true)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="rounded-lg border border-[#E6EBF7] p-3.5 space-y-2">
              <div className="text-xs font-semibold text-[#232B78]">
                Khoản sắp đáo hạn (trong kỳ &amp; 60 ngày kế tiếp · {report.investmentsReport.maturingInPeriodOrSoon.length})
              </div>
              {report.investmentsReport.maturingInPeriodOrSoon.length === 0 ? (
                <p className="text-xs text-[#6B7280]">Không có khoản đầu tư nào đáo hạn trong 60 ngày tới.</p>
              ) : (
                <div className="space-y-1.5">
                  {report.investmentsReport.maturingInPeriodOrSoon.slice(0, 5).map((inv) => (
                    <div
                      key={inv.id}
                      className="flex items-center justify-between gap-2 text-xs py-1 border-t border-[#F1F5F9]"
                    >
                      <div className="min-w-0">
                        <div className="font-medium text-[#111827] truncate">{inv.name}</div>
                        <div className="text-[11px] text-[#9A4A10]">
                          Đáo hạn {formatDateVN(inv.maturityDate)} · Phương án:{' '}
                          {inv.maturityAction === 'withdraw' ? 'Rút về tiền mặt' : 'Tái tục gốc'}
                        </div>
                      </div>
                      <span className="font-mono tabular-nums font-semibold text-[#232B78] shrink-0">
                        {formatVND(inv.principalAmount, true)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          <p className="text-[11px] text-[#6B7280] italic">
            Lưu ý quản trị (A2): {report.kpis.idleCashDisclaimer}
          </p>
        </section>

        {/* 6. THANH KHOẢN (A1), CÔNG NỢ & MA TRẬN TỪNG PHÁP NHÂN */}
        <section className="bg-white rounded-xl border border-[#DCE2F2] p-5 sm:p-6 space-y-5">
          <div className="border-b border-[#E6EBF7] pb-3">
            <h3 className="text-base font-semibold text-[#232B78] flex items-center gap-2">
              <Building2 className="w-4 h-4 text-[#1577AA]" />
              5. Thanh khoản chuẩn hóa (A1), Công nợ &amp; Phân tách theo từng pháp nhân
            </h3>
            <p className="text-xs text-[#6B7280] mt-0.5">
              Đánh giá độc lập từng pháp nhân — không gộp ngang tiền mặt hay bù trừ nghĩa vụ giữa các công ty thành viên.
            </p>
          </div>

          {/* 8 chỉ số A1 dạng lưới gọn */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 print-avoid-break">
            {report.liquidityAndRisk.liquidityMetrics.map((m) => (
              <div
                key={m.key}
                className="rounded-lg border border-[#E6EBF7] bg-[#FBFDFE] p-3 space-y-1"
              >
                <div className="text-[11px] font-medium text-[#4B5563] leading-snug">
                  {m.order}. {m.label}
                </div>
                <div
                  className={`text-sm font-bold font-mono tabular-nums ${
                    m.value === null ? 'text-[#9A4A10]' : 'text-[#232B78]'
                  }`}
                >
                  {m.value === null ? m.nullDisplayText : formatVND(m.value, true)}
                </div>
                <div className="text-[10px] text-[#6B7280]">{m.statusLabel}</div>
              </div>
            ))}
          </div>

          {/* Tóm tắt Công nợ Phải thu & Phải trả */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 print-avoid-break">
            <div className="rounded-lg border border-[#DCE2F2] p-4 space-y-2">
              <div className="text-xs font-semibold text-[#232B78]">Công nợ Phải thu (AR)</div>
              <div className="grid grid-cols-2 gap-3 text-xs">
                <div>
                  <span className="text-[#6B7280] block text-[11px]">Tổng còn phải thu</span>
                  <strong className="font-mono tabular-nums text-sm text-[#232B78]">
                    {formatVND(report.liquidityAndRisk.arTotalRemaining)}
                  </strong>
                </div>
                <div>
                  <span className="text-[#6B7280] block text-[11px]">
                    Quá hạn ({report.liquidityAndRisk.arOverdueCount} đợt)
                  </span>
                  <strong
                    className={`font-mono tabular-nums text-sm ${
                      report.liquidityAndRisk.arOverdueAmount > 0
                        ? 'text-[#B91C1C]'
                        : 'text-[#15803D]'
                    }`}
                  >
                    {formatVND(report.liquidityAndRisk.arOverdueAmount)}
                  </strong>
                </div>
              </div>
            </div>

            <div className="rounded-lg border border-[#DCE2F2] p-4 space-y-2">
              <div className="text-xs font-semibold text-[#232B78]">Công nợ Phải trả (AP)</div>
              <div className="grid grid-cols-2 gap-3 text-xs">
                <div>
                  <span className="text-[#6B7280] block text-[11px]">Tổng còn phải trả</span>
                  <strong className="font-mono tabular-nums text-sm text-[#232B78]">
                    {formatVND(report.liquidityAndRisk.apTotalRemaining)}
                  </strong>
                </div>
                <div>
                  <span className="text-[#6B7280] block text-[11px]">
                    Quá hạn ({report.liquidityAndRisk.apOverdueCount} khoản)
                  </span>
                  <strong
                    className={`font-mono tabular-nums text-sm ${
                      report.liquidityAndRisk.apOverdueAmount > 0
                        ? 'text-[#B91C1C]'
                        : 'text-[#15803D]'
                    }`}
                  >
                    {formatVND(report.liquidityAndRisk.apOverdueAmount)}
                  </strong>
                </div>
              </div>
            </div>
          </div>

          {/* Bảng ma trận từng pháp nhân */}
          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="border-y border-[#DCE2F2] bg-[#F7F9FC] text-[#232B78]">
                  <th className="text-left py-2.5 px-3 font-semibold">Pháp nhân</th>
                  <th className="text-right py-2.5 px-2.5 font-semibold">Thực thu kỳ</th>
                  <th className="text-right py-2.5 px-2.5 font-semibold">Thực chi kỳ</th>
                  <th className="text-right py-2.5 px-2.5 font-semibold">Ròng kỳ</th>
                  <th className="text-right py-2.5 px-2.5 font-semibold">Tiền theo sổ</th>
                  <th className="text-right py-2.5 px-2.5 font-semibold">Khả dụng xác minh</th>
                  <th className="text-right py-2.5 px-2.5 font-semibold">Hạn mức ĐT (A2)</th>
                  <th className="text-right py-2.5 px-2.5 font-semibold">Sao kê</th>
                  <th className="text-right py-2.5 px-3 font-semibold">Đầu tư (NAV)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EEF1F9]">
                {report.entityMatrix.map((ent) => (
                  <tr key={ent.entityId} className="hover:bg-[#F7F9FC]/70">
                    <td className="py-2.5 px-3 font-semibold text-[#232B78]">
                      {ent.entityShortName}
                    </td>
                    <td className="py-2.5 px-2.5 text-right font-mono tabular-nums text-[#15803D]">
                      {formatVND(ent.actualInflow, true)}
                    </td>
                    <td className="py-2.5 px-2.5 text-right font-mono tabular-nums text-[#4B5563]">
                      {formatVND(ent.actualOutflow, true)}
                    </td>
                    <td
                      className={`py-2.5 px-2.5 text-right font-mono tabular-nums font-medium ${
                        ent.netCashflow >= 0 ? 'text-[#15803D]' : 'text-[#B91C1C]'
                      }`}
                    >
                      {ent.netCashflow > 0 ? '+' : ''}
                      {formatVND(ent.netCashflow, true)}
                    </td>
                    <td className="py-2.5 px-2.5 text-right font-mono tabular-nums text-[#111827]">
                      {formatNullableVND(ent.bookCashBalance, true)}
                    </td>
                    <td className="py-2.5 px-2.5 text-right font-mono tabular-nums text-[#1577AA]">
                      {formatNullableVND(ent.verifiedAvailableCash, true)}
                    </td>
                    <td className="py-2.5 px-2.5 text-right font-mono tabular-nums font-semibold text-[#232B78]">
                      {ent.idleCashEligible
                        ? formatNullableVND(ent.potentialInvestableCash, true)
                        : 'Chưa đủ ĐK'}
                    </td>
                    <td className="py-2.5 px-2.5 text-right font-mono tabular-nums text-[#4B5563]">
                      {ent.bankReconciledLabel}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#232B78]">
                      {formatVND(ent.investmentCurrentValue, true)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* Khung ký duyệt chỉ hiển thị khi in PDF bản điều hành */}
        <section className="hidden print:block pt-8 print-avoid-break">
          <div className="grid grid-cols-3 gap-8 text-center text-xs text-[#111827]">
            <div className="space-y-16">
              <div>
                <div className="font-semibold uppercase text-[#232B78]">Người lập báo cáo</div>
                <div className="text-[11px] text-[#6B7280] mt-0.5">(Ký, ghi rõ họ tên)</div>
              </div>
              <div className="border-t border-dotted border-[#9CA3AF] pt-1 text-[11px] text-[#4B5563]">
                {currentUser.displayName}
              </div>
            </div>
            <div className="space-y-16">
              <div>
                <div className="font-semibold uppercase text-[#232B78]">Giám đốc Tài chính (CFO)</div>
                <div className="text-[11px] text-[#6B7280] mt-0.5">(Kiểm soát &amp; xác nhận)</div>
              </div>
              <div className="border-t border-dotted border-[#9CA3AF] pt-1 text-[11px] text-[#4B5563]">
                Ban Tài chính K Capital
              </div>
            </div>
            <div className="space-y-16">
              <div>
                <div className="font-semibold uppercase text-[#232B78]">Tổng Giám đốc (CEO)</div>
                <div className="text-[11px] text-[#6B7280] mt-0.5">(Phê duyệt điều hành)</div>
              </div>
              <div className="border-t border-dotted border-[#9CA3AF] pt-1 text-[11px] text-[#4B5563]">
                Ban Lãnh đạo KNA Group
              </div>
            </div>
          </div>
          <div className="mt-8 pt-3 border-t border-[#DCE2F2] flex items-center justify-between text-[10px] text-[#6B7280]">
            <span>
              Xuất từ KNA Finance Hub · Ngày chốt số liệu: {formatDateVN(report.cutoffDateISO)}
            </span>
            <div className="w-40">
              <KCapitalSignature caption="K Capital · KNA Group" />
            </div>
          </div>
        </section>
      </article>
    </div>
  );
}
