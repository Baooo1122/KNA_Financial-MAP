import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Edit3,
  Landmark,
  RotateCcw,
  Save,
  ShieldAlert,
  TrendingUp,
  X,
} from 'lucide-react';
import { CashflowSplitCharts } from '../components/CashflowSplitCharts.tsx';
import { DataCompletenessBanner } from '../components/DataCompletenessBanner.tsx';
import { DashboardSkeleton, InlineErrorCard } from '../components/SystemStateBlocks.tsx';
import { useFinance } from '../context/FinanceContext.tsx';
import {
  compute13WeekForecast,
  computeCashBalanceBridge,
  findLowest13WeekBalance,
  formatDateVN,
  formatVND,
  parseAndValidateCalendarDate,
  parseFinancialNumber,
} from '../domain/engine.ts';
import type {
  ForecastScenarioPreset,
  OverdueForecastItemDetail,
  OverdueOutcomeType,
} from '../domain/types.ts';

const OVERDUE_OUTCOME_META: Record<
  OverdueOutcomeType,
  { label: string; shortLabel: string; badgeClass: string; description: string }
> = {
  full_collection: {
    label: 'Thu đủ 100% tiền',
    shortLabel: 'Thu đủ 100%',
    badgeClass: 'bg-[#EEFBF9] text-[#176B5C] border-[#208D79]/30',
    description: 'Khách cam kết thanh toán đủ toàn bộ công nợ còn lại theo ngày dự kiến mới.',
  },
  discounted_settlement: {
    label: 'Giảm nợ X% để thu tiền',
    shortLabel: 'Giảm nợ để thu',
    badgeClass: 'bg-[#FFFBEB] text-[#B45309] border-[#D97706]/30',
    description: 'Thương lượng chiết khấu / giảm một phần công nợ để thu hồi dòng tiền nhanh.',
  },
  written_off: {
    label: 'Mất tiền / Nợ xấu (0%)',
    shortLabel: 'Mất tiền (0%)',
    badgeClass: 'bg-[#FEF2F2] text-[#B91C1C] border-[#DC2626]/30',
    description: 'Xác định không còn khả năng thu hồi, đưa 0đ vào dòng tiền dự báo.',
  },
};

const UNSCHEDULED_REASON_LABEL: Record<string, string> = {
  receivable_missing_date: 'Đợt hợp đồng chưa có ngày đến hạn',
  overdue_missing_expected_date: 'Khoản quá hạn đã đánh giá nhưng chưa có ngày dự kiến thu',
  contract_unallocated_gap: 'Phần giá trị HĐ chưa chia vào lịch đợt',
  expense_missing_date: 'Khoản chi phí chưa có ngày dự kiến thanh toán',
};

const INVESTMENT_EVENT_LABELS: Record<string, string> = {
  dividend_or_interest: 'Cổ tức / Lãi định kỳ',
  planned_redemption: 'Rút vốn / Bán CCQ',
  principal_maturity: 'Đáo hạn gốc',
  tax_or_fee: 'Thuế / Phí',
};

export default function ForecastView() {
  const {
    workspace,
    contracts,
    expenses,
    bankAccounts,
    transactions,
    receiptAllocations,
    allocationAnalysis,
    investments,
    investmentCashflows,
    overdueAssessments,
    entityFilter,
    referenceDateISO,
    cutoffDateISO,
    isCustomCutoff,
    setCutoffDateISO,
    resetCutoffDate,
    isLoadingLedgers,
    isSyncingSheet,
    lastSyncError,
    syncLiveGoogleSheetNow,
    currentUser,
    saveWorkspaceSettings,
    upsertOverdueAssessment,
    removeOverdueAssessment,
    openArchiveView,
    setActiveTab,
  } = useFinance();

  const isSingleEntity = entityFilter !== 'ALL';
  const selectedEntity = workspace.entities.find((e) => e.id === entityFilter);
  const canEditOpening = currentUser.role === 'admin' && !isSingleEntity;

  // Kịch bản dự báo: Cơ sở (base) vs Thận trọng (conservative) + What-if tinh chỉnh
  const [scenarioPreset, setScenarioPreset] = useState<ForecastScenarioPreset>('base');
  const [customOverduePct, setCustomOverduePct] = useState<number | null>(null);
  const [expenseShiftWeeks, setExpenseShiftWeeks] = useState<number>(0);

  const effectiveUnassessedPct =
    customOverduePct !== null ? customOverduePct : scenarioPreset === 'conservative' ? 0 : 50;

  // Hiện/ẩn bảng số dư đầu riêng từng tài khoản trong Cầu nối số dư
  const [showAccountBreakdown, setShowAccountBreakdown] = useState(true);

  // Form cấu hình số dư đầu fallback
  const [openingDateInput, setOpeningDateInput] = useState(workspace.openingBalanceDate);
  const [openingAmountInput, setOpeningAmountInput] = useState(
    String(workspace.openingBalanceAmount),
  );
  const [formError, setFormError] = useState<string | null>(null);
  const [formSuccess, setFormSuccess] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Modal đánh giá khoản quá hạn trực tiếp trên web (3 trường hợp)
  const [editingOverdue, setEditingOverdue] = useState<OverdueForecastItemDetail | null>(null);
  const [evalOutcome, setEvalOutcome] = useState<OverdueOutcomeType>('full_collection');
  const [evalDiscountPct, setEvalDiscountPct] = useState<string>('10');
  const [evalExpectedDate, setEvalExpectedDate] = useState<string>('');
  const [evalNote, setEvalNote] = useState<string>('');
  const [evalError, setEvalError] = useState<string | null>(null);
  const [savingEval, setSavingEval] = useState(false);

  useEffect(() => {
    setOpeningDateInput(workspace.openingBalanceDate);
    setOpeningAmountInput(String(workspace.openingBalanceAmount));
  }, [workspace.openingBalanceDate, workspace.openingBalanceAmount]);

  const cashbookOpeningTotal = useMemo(
    () => bankAccounts.reduce((s, a) => s + a.openingBalance, 0),
    [bankAccounts],
  );

  // Dự báo Cơ sở chuẩn (để so sánh đường gốc trên biểu đồ khi đổi kịch bản)
  const baselineForecast = useMemo(
    () =>
      compute13WeekForecast({
        openingBalanceAmount: workspace.openingBalanceAmount,
        openingBalanceDate: workspace.openingBalanceDate,
        startDateISO: cutoffDateISO,
        cutoffDateISO,
        entityFilter,
        contracts,
        expenses,
        transactions,
        receiptAllocations,
        allocationAnalysis,
        bankAccounts,
        investments,
        investmentCashflows,
        overdueAssessments,
        referenceDateISO: cutoffDateISO,
        scenario: {
          preset: 'base',
        },
      }),
    [
      workspace.openingBalanceAmount,
      workspace.openingBalanceDate,
      cutoffDateISO,
      entityFilter,
      contracts,
      expenses,
      transactions,
      receiptAllocations,
      allocationAnalysis,
      bankAccounts,
      investments,
      investmentCashflows,
      overdueAssessments,
    ],
  );

  const isCustomScenarioActive =
    scenarioPreset !== 'base' || customOverduePct !== null || expenseShiftWeeks !== 0;

  // Dự báo theo kịch bản đang chọn (Cơ sở / Thận trọng / What-if)
  const scenarioForecast = useMemo(() => {
    if (!isCustomScenarioActive) return baselineForecast;
    return compute13WeekForecast({
      openingBalanceAmount: workspace.openingBalanceAmount,
      openingBalanceDate: workspace.openingBalanceDate,
      startDateISO: cutoffDateISO,
      cutoffDateISO,
      entityFilter,
      contracts,
      expenses,
      transactions,
      receiptAllocations,
      allocationAnalysis,
      bankAccounts,
      investments,
      investmentCashflows,
      overdueAssessments,
      referenceDateISO: cutoffDateISO,
      scenario: {
        preset: scenarioPreset,
        ...(customOverduePct !== null ? { overdueCollectionPct: customOverduePct } : {}),
        expenseShiftWeeks,
      },
    });
  }, [
    isCustomScenarioActive,
    baselineForecast,
    workspace.openingBalanceAmount,
    workspace.openingBalanceDate,
    cutoffDateISO,
    entityFilter,
    contracts,
    expenses,
    transactions,
    receiptAllocations,
    allocationAnalysis,
    bankAccounts,
    investments,
    investmentCashflows,
    overdueAssessments,
    scenarioPreset,
    customOverduePct,
    expenseShiftWeeks,
  ]);

  const cashBridge = useMemo(
    () =>
      computeCashBalanceBridge({
        openingBalanceAmount: workspace.openingBalanceAmount,
        openingBalanceDate: workspace.openingBalanceDate,
        referenceDateISO: cutoffDateISO,
        entityFilter,
        bankAccounts,
        transactions,
      }),
    [
      workspace.openingBalanceAmount,
      workspace.openingBalanceDate,
      cutoffDateISO,
      entityFilter,
      bankAccounts,
      transactions,
    ],
  );

  const lowestPoint = useMemo(
    () => findLowest13WeekBalance(scenarioForecast.buckets),
    [scenarioForecast.buckets],
  );

  const overdueTotals = useMemo(() => {
    let originalTotal = 0;
    let forecastIn13W = 0;
    let lossAndDiscount = 0;
    let assessedCount = 0;
    for (const item of scenarioForecast.overdueDetails) {
      originalTotal += item.remainingAmount;
      forecastIn13W += item.projectedCashAmount;
      lossAndDiscount += item.projectedLossOrDiscountAmount;
      if (item.assessment) assessedCount += 1;
    }
    return {
      originalTotal,
      forecastIn13W,
      lossAndDiscount,
      assessedCount,
      unassessedCount: scenarioForecast.overdueDetails.length - assessedCount,
    };
  }, [scenarioForecast.overdueDetails]);

  const unscheduledReceivables = useMemo(
    () => scenarioForecast.unscheduledItems.filter((i) => i.kind !== 'expense_missing_date'),
    [scenarioForecast.unscheduledItems],
  );
  const unscheduledExpenses = useMemo(
    () => scenarioForecast.unscheduledItems.filter((i) => i.kind === 'expense_missing_date'),
    [scenarioForecast.unscheduledItems],
  );

  const openOverdueModal = (item: OverdueForecastItemDetail) => {
    setEditingOverdue(item);
    setEvalOutcome(item.assessment?.outcome ?? 'full_collection');
    setEvalDiscountPct(
      item.assessment?.outcome === 'discounted_settlement'
        ? String(item.assessment.discountPct)
        : '10',
    );
    setEvalExpectedDate(item.assessment?.expectedDate ?? '');
    setEvalNote(item.assessment?.note ?? '');
    setEvalError(null);
  };

  const handleSaveOverdueEval = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingOverdue) return;
    setEvalError(null);
    const parsedDiscount = Number(evalDiscountPct);
    if (
      evalOutcome === 'discounted_settlement' &&
      (!Number.isFinite(parsedDiscount) || parsedDiscount <= 0 || parsedDiscount >= 100)
    ) {
      setEvalError('Vui lòng nhập tỷ lệ giảm nợ X% từ 1 đến 99.');
      return;
    }
    setSavingEval(true);
    try {
      await upsertOverdueAssessment({
        contractId: editingOverdue.contractId,
        contractCode: editingOverdue.contractCode,
        installmentCode: editingOverdue.installmentCode,
        entityId: editingOverdue.entityId,
        outcome: evalOutcome,
        discountPct: evalOutcome === 'discounted_settlement' ? parsedDiscount : 0,
        expectedDate: evalOutcome === 'written_off' ? '' : evalExpectedDate,
        note: evalNote,
      });
      setEditingOverdue(null);
    } catch (err) {
      setEvalError(err instanceof Error ? err.message : 'Không thể lưu đánh giá khoản quá hạn.');
    } finally {
      setSavingEval(false);
    }
  };

  const handleResetOverdueEval = async (assessmentId: string) => {
    setSavingEval(true);
    try {
      await removeOverdueAssessment(assessmentId);
      setEditingOverdue(null);
    } catch (err) {
      setEvalError(err instanceof Error ? err.message : 'Không thể hoàn tác đánh giá.');
    } finally {
      setSavingEval(false);
    }
  };

  const handleFillFromCashbook = () => {
    setOpeningAmountInput(String(cashbookOpeningTotal));
    setFormError(null);
    setFormSuccess('Đã điền tổng số dư sổ quỹ vào biểu mẫu. Hãy bấm "Lưu cấu hình" để áp dụng.');
  };

  const handleSaveOpeningBalance = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setFormSuccess(null);

    const parsedDate = parseAndValidateCalendarDate(openingDateInput);
    if (!parsedDate) {
      setFormError('Ngày số dư đầu không hợp lệ (hỗ trợ YYYY-MM-DD hoặc DD/MM/YYYY).');
      return;
    }
    const parsedAmount = parseFinancialNumber(openingAmountInput);
    if (parsedAmount === null || parsedAmount < 0) {
      setFormError('Số dư đầu ngày không hợp lệ. Chỉ nhập chữ số và dấu phân cách hàng nghìn.');
      return;
    }

    setSaving(true);
    try {
      await saveWorkspaceSettings({
        ...workspace,
        openingBalanceDate: parsedDate,
        openingBalanceAmount: parsedAmount,
      });
      setFormSuccess('Đã lưu cấu hình số dư đầu ngày dự phòng.');
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Không thể lưu số dư đầu ngày.');
    } finally {
      setSaving(false);
    }
  };

  const endingBaseline = baselineForecast.buckets[12]?.closingBalance ?? 0;
  const endingScenario = scenarioForecast.buckets[12]?.closingBalance ?? 0;
  const scenarioDelta = endingScenario - endingBaseline;
  const isHistoricalCutoff = isCustomCutoff || cutoffDateISO !== referenceDateISO;

  // Preview numbers inside overdue modal
  const modalPreviewNet = useMemo(() => {
    if (!editingOverdue) return { expectedCash: 0, discountLoss: 0 };
    if (evalOutcome === 'written_off') {
      return { expectedCash: 0, discountLoss: editingOverdue.remainingAmount };
    }
    if (evalOutcome === 'discounted_settlement') {
      const pct = Math.min(100, Math.max(0, Number(evalDiscountPct) || 0));
      const expectedCash = Math.round((editingOverdue.remainingAmount * (100 - pct)) / 100);
      return {
        expectedCash,
        discountLoss: Math.max(0, editingOverdue.remainingAmount - expectedCash),
      };
    }
    return { expectedCash: editingOverdue.remainingAmount, discountLoss: 0 };
  }, [editingOverdue, evalOutcome, evalDiscountPct]);

  if (isLoadingLedgers) {
    return <DashboardSkeleton />;
  }

  return (
    <div className="space-y-6">
      {lastSyncError && (
        <InlineErrorCard
          title="Không thể cập nhật dữ liệu Dự báo 13 tuần mới nhất"
          message={lastSyncError}
          onRetry={() => syncLiveGoogleSheetNow(false, 'manual')}
          busy={isSyncingSheet}
        />
      )}
      {/* Header Deep Navy + Chọn ngày chốt số thực tế */}
      <section className="rounded-xl bg-gradient-to-br from-[#0F1C3F] via-[#142554] to-[#1C3475] text-white p-6">
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
          <div className="space-y-2.5">
            <h1 className="font-editorial text-2xl sm:text-3xl font-semibold text-balance">
              Dự báo dòng tiền <span className="italic text-[#2FD0B2]">13 tuần</span>
            </h1>
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-[#BECCF0]">
              <span>
                Kỳ dự báo: {formatDateVN(scenarioForecast.buckets[0]?.startDate)} →{' '}
                {formatDateVN(scenarioForecast.buckets[12]?.endDate)}
              </span>
              <span aria-hidden="true">·</span>
              <span>Mốc đầu kỳ TK: {cashBridge.accountOpeningDateSummary}</span>
              <span aria-hidden="true">·</span>
              <span>
                {isSingleEntity
                  ? `Pháp nhân: ${selectedEntity?.shortName || entityFilter}`
                  : 'Hợp nhất toàn KNA (tính riêng từng tài khoản trước khi gộp)'}
              </span>
            </div>

            {/* Ngày chốt số thực tế */}
            <div className="flex flex-wrap items-center gap-2 pt-1 text-xs">
              <label
                htmlFor="forecast-cutoff-date"
                className="inline-flex items-center gap-1.5 text-[#BECCF0] font-medium"
              >
                <Calendar className="w-3.5 h-3.5 text-[#2FD0B2]" />
                Ngày chốt số thực tế:
              </label>
              <input
                id="forecast-cutoff-date"
                type="date"
                value={cutoffDateISO}
                onChange={(e) => {
                  if (e.target.value) setCutoffDateISO(e.target.value);
                }}
                className="px-2.5 py-1 rounded-[7px] bg-white/10 border border-white/20 text-white font-mono text-xs focus:outline-none focus:border-[#2FD0B2]"
              />
              {isHistoricalCutoff && (
                <button
                  type="button"
                  onClick={resetCutoffDate}
                  className="px-2.5 py-1 rounded-[7px] bg-white/10 hover:bg-white/20 text-[#2FD0B2] text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  Về mốc hiện tại ({formatDateVN(referenceDateISO)})
                </button>
              )}
              <span className="text-[11px] text-[#9FB3E3]">
                Bộ lọc ngày chốt được giữ đồng bộ khi chuyển giữa Dashboard, Dự báo và Sổ chi tiết.
              </span>
            </div>
          </div>

          <div className="text-left lg:text-right font-mono tabular-nums shrink-0">
            <p className="text-xs text-[#BECCF0]">
              Số dư tiền theo sổ dự kiến cuối tuần 13 ({scenarioPreset === 'conservative' ? 'Thận trọng' : 'Cơ sở'})
            </p>
            <p className="text-2xl font-semibold text-[#2FD0B2] mt-0.5">
              {formatVND(endingScenario)}
            </p>
            <p className="text-[11px] text-[#9FB3E3] mt-0.5">
              {lowestPoint
                ? `Đáy 13 tuần: ${formatVND(lowestPoint.amount, true)} (${lowestPoint.weekLabel})`
                : `Không gồm NAV Đầu tư (${formatVND(scenarioForecast.investmentNavTotal, true)})`}
            </p>
          </div>
        </div>
      </section>

      {/* Cảnh báo độ đầy đủ dữ liệu nguồn */}
      <DataCompletenessBanner compact />

      {/* 4 KPI Cốt lõi — tách bạch rõ Số dư tiền theo sổ vs NAV Đầu tư */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white rounded-xl border border-[#DFE6F7] p-5">
          <p className="text-xs font-medium text-[#4B5563]">Số dư tiền theo sổ tại ngày chốt</p>
          <p className="mt-1.5 text-xl font-semibold font-mono tabular-nums text-[#0F1C3F]">
            {formatVND(scenarioForecast.buckets[0]?.openingBalance ?? 0, true)}
          </p>
          <p className="mt-1 text-xs text-[#6B7280]">
            Chốt đến {formatDateVN(cutoffDateISO)} ({cashBridge.accountBalances.length} TK) · Chưa trừ tiền hạn chế
          </p>
        </div>

        <div className="bg-white rounded-xl border border-[#DFE6F7] p-5">
          <p className="text-xs font-medium text-[#4B5563]">Dự kiến thu tiền mặt (13 tuần)</p>
          <p className="mt-1.5 text-xl font-semibold font-mono tabular-nums text-[#208D79]">
            {formatVND(scenarioForecast.totalForecastInflow, true)}
          </p>
          <p className="mt-1 text-xs text-[#6B7280] font-mono tabular-nums">
            Quá hạn đưa vào: {formatVND(overdueTotals.forecastIn13W, true)} · ĐT:{' '}
            {formatVND(scenarioForecast.totalForecastInvestmentInflow, true)}
          </p>
        </div>

        <div className="bg-white rounded-xl border border-[#DFE6F7] p-5">
          <p className="text-xs font-medium text-[#4B5563]">Dự kiến chi tiền mặt (13 tuần)</p>
          <p className="mt-1.5 text-xl font-semibold font-mono tabular-nums text-[#E7493E]">
            {formatVND(scenarioForecast.totalForecastOutflow, true)}
          </p>
          <p className="mt-1 text-xs text-[#6B7280] font-mono tabular-nums">
            Chi chưa có ngày: {formatVND(scenarioForecast.unscheduledExpenseTotal, true)}
          </p>
        </div>

        <div className="bg-[#F6F8FC] rounded-xl border border-[#142554]/20 p-5">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-medium text-[#142554]">NAV Đầu tư (Tách riêng tiền theo sổ)</p>
            <button
              type="button"
              onClick={() => setActiveTab('investments')}
              className="text-[11px] font-medium text-[#208D79] hover:underline inline-flex items-center gap-0.5 cursor-pointer"
            >
              Chi tiết
              <ArrowUpRight className="w-3 h-3" />
            </button>
          </div>
          <p className="mt-1.5 text-xl font-semibold font-mono tabular-nums text-[#142554]">
            {formatVND(scenarioForecast.investmentNavTotal, true)}
          </p>
          <p className="mt-1 text-xs text-[#4B5563] font-mono tabular-nums">
            KHÔNG cộng vào số dư tiền theo sổ · Dòng tiền ĐT ròng 13 tuần:{' '}
            <span className="font-semibold text-[#208D79]">
              {scenarioForecast.totalForecastInvestmentInflow -
                scenarioForecast.totalForecastInvestmentOutflow >=
              0
                ? '+'
                : ''}
              {formatVND(
                scenarioForecast.totalForecastInvestmentInflow -
                  scenarioForecast.totalForecastInvestmentOutflow,
                true,
              )}
            </span>
          </p>
        </div>
      </div>

      {/* Cảnh báo vế thu chuyển nội bộ chưa có chứng từ */}
      {baselineForecast.excludedUnverifiedInternalInflow > 0 && (
        <section className="rounded-xl border border-[#DC2626]/30 bg-[#FEF2F2] px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
          <p className="text-[#991B1B]">
            <strong>Loại trừ tiền nội bộ chưa có chứng từ:</strong>{' '}
            <span className="font-mono tabular-nums font-semibold">
              {formatVND(baselineForecast.excludedUnverifiedInternalInflow)}
            </span>{' '}
            thu chuyển nội bộ chưa xác nhận đối chiếu / thiếu mã sao kê không được cộng vào số dư tiền theo sổ trong dự báo.
          </p>
          <button
            type="button"
            onClick={() => openArchiveView({ subTab: 'reconciliation' })}
            className="font-semibold text-[#991B1B] hover:underline inline-flex items-center gap-1 cursor-pointer"
          >
            Kiểm tra đối chiếu
            <ArrowUpRight className="w-3.5 h-3.5" />
          </button>
        </section>
      )}

      {/* Cầu nối số dư & Chi tiết từng tài khoản với ngày số dư đầu riêng */}
      <section className="bg-white rounded-xl border border-[#DFE6F7] px-5 py-4">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#E5ECF8]">
          <div>
            <h2 className="text-sm font-semibold text-[#0F1C3F]">
              Cầu nối số dư tại ngày chốt {formatDateVN(cutoffDateISO)} (từng tài khoản → hợp nhất)
            </h2>
            <p className="text-xs text-[#6B7280] mt-0.5">
              Mỗi tài khoản ngân hàng cộng biến động từ đúng ngày số dư đầu kỳ của chính tài khoản đó đến ngày chốt trước khi hợp nhất; chuyển nội bộ khớp cặp tự loại trừ.
            </p>
          </div>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setShowAccountBreakdown((v) => !v)}
              className="text-xs font-medium text-[#142554] hover:text-[#208D79] inline-flex items-center gap-1 cursor-pointer"
            >
              {showAccountBreakdown ? 'Thu gọn tài khoản' : 'Xem từng tài khoản'}
              {showAccountBreakdown ? (
                <ChevronUp className="w-3.5 h-3.5" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" />
              )}
            </button>
            <button
              type="button"
              onClick={() => openArchiveView({ subTab: 'reconciliation' })}
              className="text-xs font-medium text-[#208D79] hover:text-[#176B5C] inline-flex items-center gap-1 cursor-pointer"
            >
              Đối chiếu sao kê
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        <div className="mt-3 grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-3 text-xs font-mono tabular-nums">
          <div className="p-2.5 rounded-lg bg-[#F6F8FC] border border-[#E5ECF8]">
            <p className="font-sans text-[11px] text-[#6B7280]">Tổng số dư đầu các TK</p>
            <p className="mt-1 font-semibold text-[#0F1C3F]">
              {formatVND(cashBridge.forecastBaseOpening, true)}
            </p>
          </div>
          <div className="p-2.5 rounded-lg bg-[#F6F8FC] border border-[#E5ECF8]">
            <p className="font-sans text-[11px] text-[#6B7280]">Hoạt động thuần</p>
            <p
              className={`mt-1 font-semibold ${
                cashBridge.operatingNetInWindow >= 0 ? 'text-[#208D79]' : 'text-[#E7493E]'
              }`}
            >
              {cashBridge.operatingNetInWindow >= 0 ? '+' : ''}
              {formatVND(cashBridge.operatingNetInWindow, true)}
            </p>
          </div>
          <div className="p-2.5 rounded-lg bg-[#F6F8FC] border border-[#E5ECF8]">
            <p className="font-sans text-[11px] text-[#6B7280]">Dòng tiền khác / ĐT</p>
            <p
              className={`mt-1 font-semibold ${
                cashBridge.otherFinanceNetInWindow >= 0 ? 'text-[#142554]' : 'text-[#E7493E]'
              }`}
            >
              {cashBridge.otherFinanceNetInWindow >= 0 ? '+' : ''}
              {formatVND(cashBridge.otherFinanceNetInWindow, true)}
            </p>
          </div>
          <div className="p-2.5 rounded-lg bg-[#F6F8FC] border border-[#E5ECF8]">
            <p className="font-sans text-[11px] text-[#6B7280]">CNB đã khớp (loại trừ)</p>
            <p className="mt-1 font-semibold text-[#208D79]">
              0 ₫{' '}
              <span className="font-normal text-[10px] text-[#6B7280]">
                ({formatVND(cashBridge.eliminatedMatchedInternalVolume, true)})
              </span>
            </p>
          </div>
          <div className="p-2.5 rounded-lg bg-[#F6F8FC] border border-[#E5ECF8]">
            <p className="font-sans text-[11px] text-[#6B7280]">Ngoại lệ CNB / Đang chuyển</p>
            <p
              className={`mt-1 font-semibold ${
                cashBridge.internalExceptionNetInWindow === 0 ? 'text-[#6B7280]' : 'text-[#D97706]'
              }`}
            >
              {cashBridge.internalExceptionNetInWindow > 0 ? '+' : ''}
              {formatVND(cashBridge.internalExceptionNetInWindow, true)}
            </p>
          </div>
          <div className="p-2.5 rounded-lg bg-[#EEFBF9] border border-[#208D79]/30">
            <p className="font-sans text-[11px] text-[#176B5C] font-medium">= Đầu Tuần 1 dự báo</p>
            <p className="mt-1 font-semibold text-[#0F1C3F]">
              {formatVND(cashBridge.reconciledForecastOpeningCash, true)}
            </p>
          </div>
        </div>

        {/* Bảng chi tiết từng tài khoản theo ngày số dư đầu riêng */}
        {showAccountBreakdown && cashBridge.accountBalances.length > 0 && (
          <div className="mt-4 pt-3 border-t border-[#E5ECF8] overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-[#4B5563] border-b border-[#E5ECF8]">
                  <th className="py-2 pr-3 text-left font-medium">Tài khoản</th>
                  <th className="py-2 px-3 text-left font-medium">Pháp nhân</th>
                  <th className="py-2 px-3 text-left font-medium">Ngày số dư đầu riêng</th>
                  <th className="py-2 px-3 text-right font-medium">Số dư đầu kỳ</th>
                  <th className="py-2 px-3 text-right font-medium">Phát sinh đến ngày chốt</th>
                  <th className="py-2 pl-3 text-right font-medium">Số dư tại {formatDateVN(cutoffDateISO)}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1F5F9] font-mono tabular-nums">
                {cashBridge.accountBalances.map((acc) => (
                  <tr key={acc.accountId}>
                    <td className="py-2 pr-3 font-sans">
                      <span className="font-mono font-semibold text-[#0F1C3F]">{acc.accountCode}</span>
                      <span className="ml-2 text-[#6B7280]">{acc.bankName}</span>
                    </td>
                    <td className="py-2 px-3 font-sans text-[#4B5563]">{acc.entityId}</td>
                    <td className="py-2 px-3 text-[#142554]">{formatDateVN(acc.openingBalanceDate)}</td>
                    <td className="py-2 px-3 text-right text-[#4B5563]">
                      {formatVND(acc.openingBalance, true)}
                    </td>
                    <td
                      className={`py-2 px-3 text-right ${
                        acc.netActivityToCutoff >= 0 ? 'text-[#208D79]' : 'text-[#E7493E]'
                      }`}
                    >
                      {acc.netActivityToCutoff >= 0 ? '+' : ''}
                      {formatVND(acc.netActivityToCutoff, true)}
                    </td>
                    <td className="py-2 pl-3 text-right font-semibold text-[#0F1C3F]">
                      {formatVND(acc.closingBalanceAtCutoff, true)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Hai biểu đồ tách riêng chung trục thời gian + Bộ chọn kịch bản (Cơ sở / Thận trọng) & What-if */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <section className="lg:col-span-8 bg-white rounded-xl border border-[#DFE6F7] p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
            <div>
              <h2 className="text-sm font-semibold text-[#0F1C3F]">
                Thu – Chi hàng tuần &amp; Đường số dư tiền theo sổ (13 tuần)
              </h2>
              <p className="text-xs text-[#6B7280] mt-0.5">
                Hai biểu đồ đồng bộ trục thời gian · Quá hạn chưa đánh giá: {scenarioForecast.unassessedOverdueSpreadLabel}
              </p>
            </div>
            {isCustomScenarioActive && (
              <span className="text-xs font-mono tabular-nums text-[#208D79] font-semibold">
                Chênh lệch so với Cơ sở cuối tuần 13: {scenarioDelta >= 0 ? '+' : ''}
                {formatVND(scenarioDelta, true)}
              </span>
            )}
          </div>
          <CashflowSplitCharts
            buckets={scenarioForecast.buckets}
            baselineBuckets={isCustomScenarioActive ? baselineForecast.buckets : undefined}
            balanceSeriesLabel={
              isCustomScenarioActive
                ? 'Số dư tiền theo sổ cuối tuần (Kịch bản đang xem)'
                : 'Số dư tiền theo sổ cuối tuần'
            }
            syncId="forecast-13w-split"
          />
        </section>

        {/* Cột phải: Kịch bản Cơ sở / Thận trọng + Số dư dự phòng */}
        <div className="lg:col-span-4 space-y-5">
          <section className="bg-white rounded-xl border border-[#DFE6F7] p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-sm font-semibold text-[#0F1C3F]">Kịch bản & Giả định quá hạn</h2>
                <p className="text-xs text-[#6B7280] mt-0.5">
                  Không mặc định thu 100% ở Tuần 1 như tiền chắc chắn
                </p>
              </div>
              {isCustomScenarioActive && (
                <button
                  type="button"
                  onClick={() => {
                    setScenarioPreset('base');
                    setCustomOverduePct(null);
                    setExpenseShiftWeeks(0);
                  }}
                  className="text-xs text-[#208D79] hover:text-[#176B5C] inline-flex items-center gap-1 cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  Mặc định
                </button>
              )}
            </div>

            {/* Chọn kịch bản Cơ sở vs Thận trọng */}
            <div className="grid grid-cols-2 gap-2 text-xs">
              <button
                type="button"
                onClick={() => {
                  setScenarioPreset('base');
                  setCustomOverduePct(null);
                }}
                className={`p-2.5 rounded-lg border text-left transition-colors cursor-pointer ${
                  scenarioPreset === 'base'
                    ? 'bg-[#142554] text-white border-[#142554]'
                    : 'bg-[#F6F8FC] text-[#374151] border-[#DFE6F7] hover:border-[#142554]/40'
                }`}
              >
                <p className="font-semibold">Kịch bản Cơ sở</p>
                <p
                  className={`text-[11px] mt-0.5 ${
                    scenarioPreset === 'base' ? 'text-[#BECCF0]' : 'text-[#6B7280]'
                  }`}
                >
                  Chưa đánh giá: 50% · Tuần 2–4
                </p>
              </button>
              <button
                type="button"
                onClick={() => {
                  setScenarioPreset('conservative');
                  setCustomOverduePct(null);
                }}
                className={`p-2.5 rounded-lg border text-left transition-colors cursor-pointer ${
                  scenarioPreset === 'conservative'
                    ? 'bg-[#142554] text-white border-[#142554]'
                    : 'bg-[#F6F8FC] text-[#374151] border-[#DFE6F7] hover:border-[#142554]/40'
                }`}
              >
                <p className="font-semibold">Kịch bản Thận trọng</p>
                <p
                  className={`text-[11px] mt-0.5 ${
                    scenarioPreset === 'conservative' ? 'text-[#BECCF0]' : 'text-[#6B7280]'
                  }`}
                >
                  Chưa đánh giá: 0% · Lùi +1T
                </p>
              </button>
            </div>

            <div className="space-y-3 text-xs pt-1 border-t border-[#E5ECF8]">
              <div>
                <div className="flex justify-between mb-1">
                  <label htmlFor="whatif-overdue" className="text-[#374151] font-medium">
                    Tỷ lệ thu giả định (chỉ mục chưa đánh giá)
                  </label>
                  <span className="font-mono font-semibold text-[#0F1C3F]">
                    {effectiveUnassessedPct}%
                  </span>
                </div>
                <input
                  id="whatif-overdue"
                  type="range"
                  min={0}
                  max={100}
                  step={10}
                  value={effectiveUnassessedPct}
                  onChange={(e) => setCustomOverduePct(Number(e.target.value))}
                  className="w-full accent-[#208D79]"
                />
                <p className="text-[11px] text-[#6B7280] mt-1">
                  Các khoản đã được phụ trách HĐ đánh giá bên dưới luôn ưu tiên dùng kết quả & ngày dự kiến thực tế của họ.
                </p>
              </div>

              <div>
                <div className="flex justify-between mb-1">
                  <label htmlFor="whatif-expense" className="text-[#374151] font-medium">
                    Giãn lịch chi dự kiến thêm
                  </label>
                  <span className="font-mono font-semibold text-[#0F1C3F]">+{expenseShiftWeeks} tuần</span>
                </div>
                <input
                  id="whatif-expense"
                  type="range"
                  min={0}
                  max={4}
                  step={1}
                  value={expenseShiftWeeks}
                  onChange={(e) => setExpenseShiftWeeks(Number(e.target.value))}
                  className="w-full accent-[#142554]"
                />
              </div>
            </div>
          </section>

          <section className="bg-white rounded-xl border border-[#DFE6F7] p-5 space-y-3">
            <h2 className="text-sm font-semibold text-[#0F1C3F]">Số dư đầu dự phòng (khi chưa có sổ quỹ)</h2>
            {isSingleEntity ? (
              <p className="text-xs text-[#4B5563] leading-relaxed">
                Đang lọc riêng pháp nhân <strong>{selectedEntity?.shortName}</strong>. Số dư đầu kỳ tự động lấy từ đúng ngày số dư đầu của từng tài khoản thuộc pháp nhân này.
              </p>
            ) : (
              <form onSubmit={handleSaveOpeningBalance} className="space-y-3 text-xs">
                {formError && (
                  <p className="p-2.5 rounded-lg bg-[#FEF2F2] text-[#DC2626]">{formError}</p>
                )}
                {formSuccess && (
                  <p className="p-2.5 rounded-lg bg-[#EEFBF9] text-[#208D79]">{formSuccess}</p>
                )}
                <div>
                  <label className="block font-medium text-[#374151] mb-1">Ngày số dư đầu mặc định</label>
                  <input
                    type="text"
                    disabled={!canEditOpening}
                    value={openingDateInput}
                    onChange={(e) => setOpeningDateInput(e.target.value)}
                    className="w-full px-3 py-2 border border-[#DFE6F7] rounded-[7px] font-mono disabled:bg-[#F6F8FC] focus:outline-none focus:border-[#208D79]"
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="font-medium text-[#374151]">Số dư đầu dự phòng (VND)</label>
                    {canEditOpening && (
                      <button
                        type="button"
                        onClick={handleFillFromCashbook}
                        className="text-[#208D79] hover:text-[#176B5C] font-medium cursor-pointer"
                      >
                        Điền từ sổ quỹ ({formatVND(cashbookOpeningTotal, true)})
                      </button>
                    )}
                  </div>
                  <input
                    type="text"
                    disabled={!canEditOpening}
                    value={openingAmountInput}
                    onChange={(e) => setOpeningAmountInput(e.target.value)}
                    className="w-full px-3 py-2 border border-[#DFE6F7] rounded-[7px] font-mono disabled:bg-[#F6F8FC] focus:outline-none focus:border-[#208D79]"
                  />
                </div>
                {canEditOpening && (
                  <button
                    type="submit"
                    disabled={saving}
                    className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-[7px] bg-[#142554] hover:bg-[#1C3475] text-white font-medium disabled:opacity-60 cursor-pointer"
                  >
                    <Save className="w-3.5 h-3.5" />
                    {saving ? 'Đang lưu...' : 'Lưu cấu hình dự phòng'}
                  </button>
                )}
              </form>
            )}
          </section>
        </div>
      </div>

      {/* Bàn đánh giá Khoản quá hạn (3 trường hợp — Phụ trách hợp đồng cập nhật trực tiếp trên Web) */}
      <section className="bg-white rounded-xl border border-[#DFE6F7] overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E5ECF8] flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-[#0F1C3F] flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-[#D97706]" />
              Đánh giá khoản phải thu quá hạn (3 trường hợp)
            </h2>
            <p className="text-xs text-[#6B7280] mt-0.5">
              Phụ trách hợp đồng đánh giá trực tiếp từng đợt quá hạn: <strong>Thu đủ 100%</strong>,{' '}
              <strong>Giảm nợ X% để thu tiền</strong>, hoặc <strong>Mất tiền (0%)</strong> kèm ngày dự kiến thu cập nhật.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-4 text-xs font-mono tabular-nums">
            <div>
              <span className="font-sans text-[#6B7280] block text-[11px]">Tổng nợ quá hạn gốc</span>
              <span className="font-semibold text-[#0F1C3F]">{formatVND(overdueTotals.originalTotal, true)}</span>
            </div>
            <div>
              <span className="font-sans text-[#6B7280] block text-[11px]">Đưa vào dự báo 13 tuần</span>
              <span className="font-semibold text-[#208D79]">{formatVND(overdueTotals.forecastIn13W, true)}</span>
            </div>
            <div>
              <span className="font-sans text-[#6B7280] block text-[11px]">Dự kiến giảm nợ / mất</span>
              <span className="font-semibold text-[#DC2626]">{formatVND(overdueTotals.lossAndDiscount, true)}</span>
            </div>
          </div>
        </div>

        {scenarioForecast.overdueDetails.length === 0 ? (
          <p className="px-5 py-6 text-xs text-[#4B5563]">
            Không có đợt phải thu nào quá hạn tính đến ngày chốt {formatDateVN(cutoffDateISO)}.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-[#F6F8FC] border-b border-[#DFE6F7] text-[#4B5563]">
                  <th className="px-4 py-2.5 text-left font-medium">Hợp đồng / Đợt</th>
                  <th className="px-3 py-2.5 text-left font-medium">Đối tác & Hạn gốc</th>
                  <th className="px-3 py-2.5 text-right font-medium">Còn nợ gốc</th>
                  <th className="px-3 py-2.5 text-left font-medium">Đánh giá / Giả định đang áp dụng</th>
                  <th className="px-3 py-2.5 text-right font-medium">Dự kiến thu 13 tuần</th>
                  <th className="px-3 py-2.5 text-right font-medium">Giảm nợ / Mất</th>
                  <th className="px-4 py-2.5 text-right font-medium">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5ECF8]">
                {scenarioForecast.overdueDetails.map((item) => {
                  const assessed = item.assessment;
                  const meta = assessed ? OVERDUE_OUTCOME_META[assessed.outcome] : null;
                  return (
                    <tr key={item.assessmentKey} className="hover:bg-[#F6F8FC]/60">
                      <td className="px-4 py-3">
                        <p className="font-mono font-semibold text-[#0F1C3F]">
                          {item.contractCode} · {item.installmentCode}
                        </p>
                        <p className="text-[11px] text-[#6B7280]">{item.entityId}</p>
                      </td>
                      <td className="px-3 py-3">
                        <p className="text-[#111827] font-medium">{item.counterparty}</p>
                        <p className="text-[11px] text-[#DC2626] font-mono">
                          Hạn gốc: {formatDateVN(item.originalDueDate)}
                        </p>
                      </td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums font-semibold text-[#0F1C3F]">
                        {formatVND(item.remainingAmount, true)}
                      </td>
                      <td className="px-3 py-3 max-w-[300px]">
                        {assessed && meta ? (
                          <div className="space-y-1">
                            <span
                              className={`inline-block px-2 py-0.5 rounded border text-[11px] font-medium ${meta.badgeClass}`}
                            >
                              {assessed.outcome === 'discounted_settlement'
                                ? `Giảm nợ ${assessed.discountPct}% → Thu ${100 - assessed.discountPct}%`
                                : meta.shortLabel}
                            </span>
                            <p className="text-[11px] text-[#4B5563]">
                              {assessed.outcome === 'written_off'
                                ? 'Không đưa vào dòng tiền thu'
                                : assessed.expectedDate
                                  ? `Ngày dự kiến thu mới: ${formatDateVN(assessed.expectedDate)}`
                                  : 'Chưa chốt ngày thu mới → tách sang mục Chưa có ngày'}
                            </p>
                            {assessed.note && (
                              <p className="text-[11px] text-[#6B7280] line-clamp-2">{assessed.note}</p>
                            )}
                            <p className="text-[10px] text-[#9CA3AF]">
                              Đánh giá bởi {assessed.assessedByName}
                            </p>
                          </div>
                        ) : (
                          <div className="space-y-1">
                            <span className="inline-block px-2 py-0.5 rounded border border-[#CBD5E1] bg-[#F8FAFC] text-[#475569] text-[11px] font-medium">
                              Chưa đánh giá ({scenarioPreset === 'conservative' ? 'Thận trọng' : 'Cơ sở'})
                            </span>
                            <p className="text-[11px] text-[#6B7280]">{item.assumptionLabel}</p>
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums font-semibold text-[#208D79]">
                        {formatVND(item.projectedCashAmount, true)}
                      </td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums text-[#DC2626]">
                        {item.projectedLossOrDiscountAmount > 0
                          ? `-${formatVND(item.projectedLossOrDiscountAmount, true)}`
                          : '0 ₫'}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => openOverdueModal(item)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-[7px] border border-[#142554]/20 bg-[#F6F8FC] hover:bg-[#142554] hover:text-white text-[#142554] font-medium transition-colors cursor-pointer"
                        >
                          <Edit3 className="w-3 h-3" />
                          {assessed ? 'Cập nhật' : 'Đánh giá'}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Bảng chi tiết dòng tiền 13 tuần (tách bạch Thu đúng hạn / Thu quá hạn / Đầu tư / Chi) */}
      <section className="bg-white rounded-xl border border-[#DFE6F7] overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E5ECF8] flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-[#0F1C3F]">Bảng chi tiết dòng tiền 13 tuần</h2>
            <p className="text-xs text-[#6B7280] mt-0.5">
              Phân tách rõ nguồn thu đúng hạn, thu hồi quá hạn (theo đánh giá/kịch bản) và dòng tiền đầu tư ròng (cổ tức / rút vốn sau thuế phí).
            </p>
          </div>
          <span className="text-xs font-mono text-[#6B7280]">
            Thu dư tách riêng: {formatVND(scenarioForecast.totalContractOverpayment, true)}
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="bg-[#F6F8FC] border-b border-[#DFE6F7] text-[#4B5563]">
                <th className="px-4 py-2.5 text-left font-medium">Tuần & Khoảng ngày</th>
                <th className="px-3 py-2.5 text-right font-medium">Số dư đầu</th>
                <th className="px-3 py-2.5 text-right font-medium">Thu đúng hạn</th>
                <th className="px-3 py-2.5 text-right font-medium">Thu quá hạn</th>
                <th className="px-3 py-2.5 text-right font-medium">ĐT ròng</th>
                <th className="px-3 py-2.5 text-right font-medium">Chi dự báo</th>
                <th className="px-3 py-2.5 text-right font-medium">Lưu chuyển thuần</th>
                <th className="px-4 py-2.5 text-right font-medium">Số dư cuối tuần</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5ECF8] font-mono tabular-nums">
              {scenarioForecast.buckets.map((b) => {
                const invNet = b.forecastInvestmentInflow - b.forecastInvestmentOutflow;
                return (
                  <tr key={b.weekIndex} className="hover:bg-[#EEFBF9]/40">
                    <td className="px-4 py-2.5 font-sans">
                      <span className="font-semibold text-[#0F1C3F]">{b.label}</span>
                      <span className="ml-2 text-[#6B7280] font-mono">
                        {formatDateVN(b.startDate)} – {formatDateVN(b.endDate)}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-right text-[#4B5563]">
                      {formatVND(b.openingBalance, true)}
                    </td>
                    <td className="px-3 py-2.5 text-right text-[#208D79]">
                      {formatVND(b.actualInflow + b.forecastOperatingInflow, true)}
                    </td>
                    <td className="px-3 py-2.5 text-right text-[#B45309]">
                      {b.forecastOverdueInflow > 0 ? formatVND(b.forecastOverdueInflow, true) : '—'}
                    </td>
                    <td
                      className={`px-3 py-2.5 text-right ${
                        invNet > 0 ? 'text-[#142554]' : invNet < 0 ? 'text-[#E7493E]' : 'text-[#9CA3AF]'
                      }`}
                    >
                      {invNet !== 0 ? `${invNet > 0 ? '+' : ''}${formatVND(invNet, true)}` : '—'}
                    </td>
                    <td className="px-3 py-2.5 text-right text-[#E7493E]">
                      {formatVND(
                        b.actualOutflow + (b.forecastOutflow - b.forecastInvestmentOutflow),
                        true,
                      )}
                    </td>
                    <td
                      className={`px-3 py-2.5 text-right font-semibold ${
                        b.netFlow >= 0 ? 'text-[#208D79]' : 'text-[#DC2626]'
                      }`}
                    >
                      {b.netFlow >= 0 ? '+' : ''}
                      {formatVND(b.netFlow, true)}
                    </td>
                    <td
                      className={`px-4 py-2.5 text-right font-semibold ${
                        b.closingBalance < 0 ? 'text-[#DC2626]' : 'text-[#0F1C3F]'
                      }`}
                    >
                      {formatVND(b.closingBalance, true)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Kết nối dòng tiền Đầu tư vào Dự báo 13 tuần */}
      <section className="bg-white rounded-xl border border-[#DFE6F7] overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E5ECF8] flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-[#0F1C3F] flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-[#208D79]" />
              Kết nối lịch dòng tiền Đầu tư vào Dự báo 13 tuần
            </h2>
            <p className="text-xs text-[#6B7280] mt-0.5">
              Cổ phiếu & chứng chỉ quỹ không có ngày đáo hạn chỉ thể hiện ở NAV; chỉ cổ tức, lãi, rút vốn đã lập lịch (sau thuế/phí) mới đi vào tiền mặt dự báo. Tái tục & giao dịch đã thực nhận được tự động loại trừ chống cộng trùng.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setActiveTab('investments')}
            className="text-xs font-medium text-[#208D79] hover:text-[#176B5C] inline-flex items-center gap-1 cursor-pointer"
          >
            Quản lý lịch dòng tiền ĐT
            <ArrowUpRight className="w-3.5 h-3.5" />
          </button>
        </div>

        {scenarioForecast.investmentDetails.length === 0 ? (
          <p className="px-5 py-5 text-xs text-[#4B5563]">
            Chưa có lịch dòng tiền đầu tư dự kiến (cổ tức / rút vốn / đáo hạn). Toàn bộ danh mục cổ phiếu & chứng chỉ quỹ hiện chỉ ghi nhận tại NAV ({formatVND(scenarioForecast.investmentNavTotal, true)}).
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-[#F6F8FC] border-b border-[#DFE6F7] text-[#4B5563]">
                  <th className="px-4 py-2.5 text-left font-medium">Khoản đầu tư</th>
                  <th className="px-3 py-2.5 text-left font-medium">Sự kiện & Ngày dự kiến</th>
                  <th className="px-3 py-2.5 text-right font-medium">Giá trị gộp</th>
                  <th className="px-3 py-2.5 text-right font-medium">Thuế / Phí</th>
                  <th className="px-3 py-2.5 text-right font-medium">Ròng vào tiền mặt</th>
                  <th className="px-4 py-2.5 text-left font-medium">Trạng thái đưa vào 13 tuần</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5ECF8]">
                {scenarioForecast.investmentDetails.map((ev) => {
                  const signedCash =
                    ev.eventType === 'tax_or_fee'
                      ? -ev.forecastNetCashAmount
                      : ev.forecastNetCashAmount;
                  return (
                    <tr key={ev.id} className="hover:bg-[#F6F8FC]/60">
                      <td className="px-4 py-2.5">
                        <span className="font-mono font-semibold text-[#0F1C3F]">{ev.investmentCode}</span>
                        <p className="text-[11px] text-[#6B7280]">{ev.investmentName}</p>
                      </td>
                      <td className="px-3 py-2.5">
                        <span className="font-medium text-[#111827]">
                          {INVESTMENT_EVENT_LABELS[ev.eventType] || ev.eventType}
                        </span>
                        <span className="ml-2 font-mono text-[#6B7280]">
                          {formatDateVN(ev.scheduledDate)}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums text-[#374151]">
                        {formatVND(ev.grossAmount, true)}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums text-[#6B7280]">
                        {ev.taxAndFeeAmount > 0 ? `-${formatVND(ev.taxAndFeeAmount, true)}` : '0 ₫'}
                      </td>
                      <td
                        className={`px-3 py-2.5 text-right font-mono tabular-nums font-semibold ${
                          ev.includedIn13Week
                            ? signedCash >= 0
                              ? 'text-[#208D79]'
                              : 'text-[#E7493E]'
                            : 'text-[#9CA3AF]'
                        }`}
                      >
                        {ev.includedIn13Week
                          ? `${signedCash >= 0 ? '+' : ''}${formatVND(signedCash, true)}`
                          : '0 ₫'}
                      </td>
                      <td className="px-4 py-2.5">
                        {ev.includedIn13Week ? (
                          <span className="inline-flex items-center gap-1 text-[#176B5C] font-medium">
                            <CheckCircle2 className="w-3.5 h-3.5 text-[#208D79]" />
                            Đưa vào dự báo ({formatDateVN(ev.scheduledDate)})
                          </span>
                        ) : (
                          <span className="text-[#6B7280]">{ev.exclusionReason}</span>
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

      {/* Danh sách & Tổng riêng các khoản chưa có ngày dự báo */}
      <section className="bg-white rounded-xl border border-[#DFE6F7] overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E5ECF8] flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-[#0F1C3F] flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-[#D97706]" />
              Danh sách & Tổng riêng khoản chưa có ngày dự báo (ngoài dòng tiền 13 tuần)
            </h2>
            <p className="text-xs text-[#6B7280] mt-0.5">
              Các khoản chưa có ngày đến hạn hoặc chưa chốt ngày dự kiến thu mới được theo dõi tách biệt — tuyệt đối không tự ép vào Tuần 1.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-4 text-xs font-mono tabular-nums">
            <div className="px-3 py-1.5 rounded-lg bg-[#FFFBEB] border border-[#D97706]/30">
              <span className="font-sans text-[11px] text-[#B45309] block">Tổng phải thu chưa có ngày</span>
              <span className="font-semibold text-[#92400E]">
                {formatVND(scenarioForecast.unscheduledReceivableTotal)}
              </span>
            </div>
            <div className="px-3 py-1.5 rounded-lg bg-[#FEF2F2] border border-[#DC2626]/20">
              <span className="font-sans text-[11px] text-[#B91C1C] block">Tổng chi phí chưa có ngày</span>
              <span className="font-semibold text-[#991B1B]">
                {formatVND(scenarioForecast.unscheduledExpenseTotal)}
              </span>
            </div>
          </div>
        </div>

        {scenarioForecast.unscheduledItems.length === 0 ? (
          <p className="px-5 py-5 text-xs text-[#4B5563]">
            Tất cả khoản phải thu và chi phí trong phạm vi đều đã có ngày dự báo rõ ràng.
          </p>
        ) : (
          <div className="divide-y divide-[#E5ECF8] text-xs">
            {unscheduledReceivables.map((item) => (
              <div
                key={item.id}
                className="px-5 py-3 flex flex-wrap items-center justify-between gap-2 hover:bg-[#F6F8FC]/60"
              >
                <div>
                  <span className="inline-block px-1.5 py-0.5 rounded bg-[#FFFBEB] text-[#B45309] font-medium text-[11px] mr-2">
                    Phải thu
                  </span>
                  <span className="font-mono font-semibold text-[#0F1C3F]">
                    {item.code}
                    {item.subCode ? ` (${item.subCode})` : ''}
                  </span>
                  <span className="mx-2 text-[#9CA3AF]">·</span>
                  <span className="text-[#111827]">{item.party}</span>
                  <span className="mx-2 text-[#9CA3AF]">·</span>
                  <span className="text-[#6B7280]">
                    {item.reason || UNSCHEDULED_REASON_LABEL[item.kind]}
                  </span>
                </div>
                <span className="font-mono tabular-nums font-semibold text-[#B45309]">
                  +{formatVND(item.amount)}
                </span>
              </div>
            ))}
            {unscheduledExpenses.map((item) => (
              <div
                key={item.id}
                className="px-5 py-3 flex flex-wrap items-center justify-between gap-2 hover:bg-[#F6F8FC]/60"
              >
                <div>
                  <span className="inline-block px-1.5 py-0.5 rounded bg-[#FEF2F2] text-[#B91C1C] font-medium text-[11px] mr-2">
                    Chi phí
                  </span>
                  <span className="font-mono font-semibold text-[#0F1C3F]">{item.code}</span>
                  <span className="mx-2 text-[#9CA3AF]">·</span>
                  <span className="text-[#111827]">{item.party}</span>
                  <span className="mx-2 text-[#9CA3AF]">·</span>
                  <span className="text-[#6B7280]">
                    {item.reason || UNSCHEDULED_REASON_LABEL[item.kind]}
                  </span>
                </div>
                <span className="font-mono tabular-nums font-semibold text-[#DC2626]">
                  -{formatVND(item.amount)}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Modal đánh giá khoản quá hạn trực tiếp (3 trường hợp) */}
      {editingOverdue && (
        <div
          className="fixed inset-0 z-50 bg-[#0F1C3F]/50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white rounded-xl border border-[#DFE6F7] w-full max-w-lg shadow-xl overflow-hidden">
            <div className="px-5 py-4 bg-[#0F1C3F] text-white flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold">
                  Đánh giá khoản quá hạn — {editingOverdue.contractCode} ({editingOverdue.installmentCode})
                </h3>
                <p className="text-xs text-[#BECCF0] mt-0.5">
                  {editingOverdue.counterparty} · Còn nợ gốc:{' '}
                  <span className="font-mono font-semibold text-[#2FD0B2]">
                    {formatVND(editingOverdue.remainingAmount)}
                  </span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingOverdue(null)}
                className="p-1 rounded hover:bg-white/10 text-[#BECCF0] cursor-pointer"
                aria-label="Đóng"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveOverdueEval} className="p-5 space-y-4 text-xs">
              {evalError && (
                <p className="p-2.5 rounded-lg bg-[#FEF2F2] text-[#DC2626] border border-[#DC2626]/20">
                  {evalError}
                </p>
              )}

              <div className="space-y-2">
                <label className="block font-semibold text-[#0F1C3F]">
                  Chọn phương án đánh giá thu hồi (3 trường hợp)
                </label>
                {(['full_collection', 'discounted_settlement', 'written_off'] as OverdueOutcomeType[]).map(
                  (option) => {
                    const meta = OVERDUE_OUTCOME_META[option];
                    const selected = evalOutcome === option;
                    return (
                      <button
                        key={option}
                        type="button"
                        onClick={() => setEvalOutcome(option)}
                        className={`w-full text-left p-3 rounded-lg border transition-colors cursor-pointer ${
                          selected
                            ? 'border-[#208D79] bg-[#EEFBF9]/70'
                            : 'border-[#DFE6F7] bg-white hover:bg-[#F6F8FC]'
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-semibold text-[#0F1C3F]">{meta.label}</span>
                          {selected && <CheckCircle2 className="w-4 h-4 text-[#208D79]" />}
                        </div>
                        <p className="text-[11px] text-[#6B7280] mt-0.5">{meta.description}</p>
                      </button>
                    );
                  },
                )}
              </div>

              {evalOutcome === 'discounted_settlement' && (
                <div>
                  <label className="block font-medium text-[#374151] mb-1">
                    Tỷ lệ giảm nợ X% để thu tiền (1% – 99%)
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      min={1}
                      max={99}
                      step={1}
                      value={evalDiscountPct}
                      onChange={(e) => setEvalDiscountPct(e.target.value)}
                      className="w-28 px-3 py-2 border border-[#DFE6F7] rounded-[7px] font-mono focus:outline-none focus:border-[#208D79]"
                    />
                    <span className="text-[#4B5563]">% giảm nợ</span>
                  </div>
                </div>
              )}

              {evalOutcome !== 'written_off' && (
                <div>
                  <label className="block font-medium text-[#374151] mb-1">
                    Ngày dự kiến thu cập nhật (để trống nếu chưa chốt ngày)
                  </label>
                  <input
                    type="date"
                    value={evalExpectedDate}
                    onChange={(e) => setEvalExpectedDate(e.target.value)}
                    className="w-full px-3 py-2 border border-[#DFE6F7] rounded-[7px] font-mono focus:outline-none focus:border-[#208D79]"
                  />
                  <p className="text-[11px] text-[#6B7280] mt-1">
                    Nếu để trống ngày dự kiến thu, khoản này sẽ được tách sang danh sách "Chưa có ngày dự báo" thay vì ép vào Tuần 1.
                  </p>
                </div>
              )}

              {/* Tóm tắt tác động dòng tiền */}
              <div className="p-3 rounded-lg bg-[#F6F8FC] border border-[#E5ECF8] flex items-center justify-between font-mono tabular-nums">
                <div>
                  <span className="font-sans text-[11px] text-[#6B7280] block">Dự kiến thu hồi</span>
                  <span className="text-sm font-semibold text-[#208D79]">
                    {formatVND(modalPreviewNet.expectedCash)}
                  </span>
                </div>
                <div className="text-right">
                  <span className="font-sans text-[11px] text-[#6B7280] block">Giảm nợ / Mất tiền</span>
                  <span className="text-sm font-semibold text-[#DC2626]">
                    {formatVND(modalPreviewNet.discountLoss)}
                  </span>
                </div>
              </div>

              <div>
                <label className="block font-medium text-[#374151] mb-1">
                  Ghi chú tình trạng làm việc với khách hàng
                </label>
                <textarea
                  rows={2}
                  value={evalNote}
                  onChange={(e) => setEvalNote(e.target.value)}
                  placeholder="VD: Đã chốt công văn giảm 5% công nợ, khách hẹn chuyển khoản ngày 24/12..."
                  className="w-full px-3 py-2 border border-[#DFE6F7] rounded-[7px] focus:outline-none focus:border-[#208D79]"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#E5ECF8]">
                {editingOverdue.assessment ? (
                  <button
                    type="button"
                    disabled={savingEval}
                    onClick={() => handleResetOverdueEval(editingOverdue.assessment!.id)}
                    className="text-[#DC2626] hover:underline font-medium cursor-pointer"
                  >
                    Hoàn tác về giả định kịch bản
                  </button>
                ) : (
                  <span />
                )}
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setEditingOverdue(null)}
                    className="px-3.5 py-2 rounded-[7px] border border-[#DFE6F7] text-[#4B5563] hover:bg-[#F6F8FC] font-medium cursor-pointer"
                  >
                    Hủy
                  </button>
                  <button
                    type="submit"
                    disabled={savingEval}
                    className="px-4 py-2 rounded-[7px] bg-[#142554] hover:bg-[#1C3475] text-white font-medium inline-flex items-center gap-1.5 disabled:opacity-60 cursor-pointer"
                  >
                    <Landmark className="w-3.5 h-3.5" />
                    {savingEval ? 'Đang lưu...' : 'Lưu đánh giá'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
