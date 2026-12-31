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
import { ChartFrame } from '../components/charts/ChartKit.tsx';
import { DataCompletenessBanner } from '../components/DataCompletenessBanner.tsx';
import { InfoTooltip } from '../components/InfoTooltip.tsx';
import { ReportScopeBar } from '../components/ReportScopeBar.tsx';
import { ReturnContextBar } from '../components/ReturnContextBar.tsx';
import { DashboardSkeleton, InlineErrorCard } from '../components/SystemStateBlocks.tsx';
import { Card, PageHeader } from '../design-system/index.ts';
import { useFinance } from '../context/FinanceContext.tsx';
import { useAccessibleDialog } from '../hooks/useAccessibleDialog.ts';
import { classifyOverdueForecastItems } from '../domain/displayHelpers.ts';
import {
  compute13WeekForecast,
  computeCashBalanceBridge,
  findLowest13WeekBalance,
  formatDateVN,
  formatVND,
  parseAndValidateCalendarDate,
  parseFinancialNumber,
} from '../domain/engine.ts';
import { formatLiquidityMetricValue } from '../domain/liquidityMetrics.ts';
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
    badgeClass: 'bg-[#EDF7FD] text-[#1577AA] border-[#1D95D1]/30',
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
    mode,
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
    pendingOverdueAssessmentKey,
    clearPendingOverdueAssessmentKey,
    cfoAnalytics,
    cfoSafetyBufferAmount,
    projectForecastInputs,
    collectionForecastChanges,
    projects,
    openProjectWorkspace,
    openReconciliationModal,
    activeV22Member,
    reconciliationOverrides,
  } = useFinance();

  const isRootAdmin =
    Boolean(activeV22Member?.roles.includes('ROOT_ADMIN')) && activeV22Member?.status === 'ACTIVE';

  const isSingleEntity = entityFilter !== 'ALL';
  const selectedEntity = workspace.entities.find((e) => e.id === entityFilter);
  const canEditOpening = currentUser.role === 'admin' && !isSingleEntity;

  // Kịch bản dự báo: Thận trọng (conservative) · Cơ sở (base) · Thuận lợi (optimistic) + What-if mô phỏng
  const [scenarioPreset, setScenarioPreset] = useState<ForecastScenarioPreset>('base');
  const [customOverduePct, setCustomOverduePct] = useState<number | null>(null);
  const [expenseShiftWeeks, setExpenseShiftWeeks] = useState<number>(0);

  const effectiveUnassessedPct =
    customOverduePct !== null
      ? customOverduePct
      : scenarioPreset === 'conservative'
        ? 0
        : scenarioPreset === 'optimistic'
          ? 85
          : 50;

  const scenarioLabel =
    scenarioPreset === 'conservative'
      ? 'Thận trọng'
      : scenarioPreset === 'optimistic'
        ? 'Thuận lợi'
        : 'Cơ sở';

  // Thu gọn mặc định chi tiết từng tài khoản & cấu hình dự phòng khi sổ quỹ đã hợp lệ (P3.4)
  const [showAccountBreakdown, setShowAccountBreakdown] = useState(false);
  const [showOpeningFallback, setShowOpeningFallback] = useState(bankAccounts.length === 0);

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
  const overdueModalRef = useAccessibleDialog<HTMLDivElement>(Boolean(editingOverdue), () =>
    setEditingOverdue(null),
  );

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
        projectCollectionSchedules: projectForecastInputs,
        reconciliationOverrides,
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
      projectForecastInputs,
      reconciliationOverrides,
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
      projectCollectionSchedules: projectForecastInputs,
      reconciliationOverrides,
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
    projectForecastInputs,
    reconciliationOverrides,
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

  const overdueClassified = useMemo(
    () => classifyOverdueForecastItems(scenarioForecast.overdueDetails),
    [scenarioForecast.overdueDetails],
  );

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

  // P2.2: Mở thẳng đúng khoản phải thu quá hạn khi đi từ cảnh báo ở Tổng quan tài chính
  useEffect(() => {
    if (!pendingOverdueAssessmentKey) return;
    const matched = scenarioForecast.overdueDetails.find(
      (item) =>
        item.assessmentKey === pendingOverdueAssessmentKey ||
        item.contractCode === pendingOverdueAssessmentKey,
    );
    clearPendingOverdueAssessmentKey();
    if (matched) {
      openOverdueModal(matched);
      const section = document.getElementById('overdue-assessment-section');
      section?.scrollIntoView({ behavior: 'auto', block: 'start' });
    }
  }, [pendingOverdueAssessmentKey, scenarioForecast.overdueDetails, clearPendingOverdueAssessmentKey]);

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

  if (mode === 'live' && !contracts.length && !expenses.length && !bankAccounts.length &&
      !transactions.length && !investments.length && !investmentCashflows.length && !projectForecastInputs.length) {
    return (
      <section role="status" className="space-y-3 rounded-xl border bg-white p-5">
        <h1 className="font-semibold">Dự báo dòng tiền 13 tuần</h1>
        <p>{lastSyncError || 'Chưa đủ dữ liệu sổ để tính dự báo. Kiểm tra số dư đầu kỳ và lịch thu chi trước khi sử dụng.'}</p>
        <button type="button" disabled={isSyncingSheet} onClick={() => void syncLiveGoogleSheetNow(false, 'manual')}>
          {isSyncingSheet ? 'Đang đồng bộ…' : 'Đồng bộ lại'}
        </button>
      </section>
    );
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
      {/* Header gọn gàng chuẩn KNA Design System */}
      <Card as="section" padding="md">
        <PageHeader
          title="Dự báo dòng tiền 13 tuần"
          meta={
            <>
              <span className="font-mono tabular-nums">
                {formatDateVN(scenarioForecast.buckets[0]?.startDate)} →{' '}
                {formatDateVN(scenarioForecast.buckets[12]?.endDate)}
              </span>
              <span aria-hidden="true">·</span>
              <span>Mốc đầu kỳ: {cashBridge.accountOpeningDateSummary}</span>
            </>
          }
          actions={
            <div className="text-left lg:text-right font-mono tabular-nums shrink-0 pt-2 lg:pt-0 border-t border-[#E6EBF7] lg:border-t-0">
              <p className="text-xs text-[#475569] font-sans">
                Dự kiến cuối tuần 13 ({scenarioLabel})
              </p>
              <p className="text-2xl font-bold text-[#232B78] mt-0.5">
                {formatVND(endingScenario)}
              </p>
              <p className="text-xs text-[#64748B] mt-0.5">
                {lowestPoint
                  ? `Đáy 13 tuần: ${formatVND(lowestPoint.amount, true)} (${lowestPoint.weekLabel})`
                  : `Chưa gồm NAV đầu tư (${formatVND(scenarioForecast.investmentNavTotal, true)})`}
              </p>
            </div>
          }
        />
      </Card>

      {/* Chỉ hiện khi kịch bản/mô phỏng cục bộ khác mặc định */}
      <ReportScopeBar
        extraScopeLabel={
          isCustomScenarioActive
            ? `Kịch bản: ${scenarioLabel}${
                customOverduePct !== null || expenseShiftWeeks !== 0
                  ? ` (Thu quá hạn ${effectiveUnassessedPct}% · giãn chi +${expenseShiftWeeks}T)`
                  : ''
              }`
            : undefined
        }
        hasLocalFilters={isCustomScenarioActive}
        onResetLocalFilters={() => {
          setScenarioPreset('base');
          setCustomOverduePct(null);
          setExpenseShiftWeeks(0);
        }}
      />

      <ReturnContextBar />

      {/* Cảnh báo độ tin cậy dữ liệu nguồn */}
      <DataCompletenessBanner compact />

      {/* 4 KPI Cốt lõi — tách bạch rõ Số dư tiền theo sổ vs NAV Đầu tư */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white rounded-xl border border-[#DCE2F2] p-4 sm:p-5">
          <div className="flex items-center gap-1.5">
            <p className="text-xs font-medium text-[#475569]">Số dư tiền theo sổ tại ngày chốt</p>
            <InfoTooltip
              label="Giải thích Số dư tiền theo sổ tại ngày chốt"
              title="Số dư tiền đầu kỳ Tuần 1"
              content="Được tính riêng theo từng tài khoản ngân hàng (từ ngày số dư đầu kỳ riêng + phát sinh thực tế tới ngày chốt), sau đó hợp nhất và loại trừ chuyển nội bộ khớp cặp. Chưa khấu trừ tiền hạn chế sử dụng nếu có."
            />
          </div>
          <p className="mt-1.5 text-xl font-semibold font-mono tabular-nums text-[#232B78]">
            {formatVND(scenarioForecast.buckets[0]?.openingBalance ?? 0, true)}
          </p>
          <p className="mt-1 text-xs text-[#475569] leading-snug">
            {cfoAnalytics.liquidity.standardized.primaryHeadlineLabel}:{' '}
            <strong className="font-mono tabular-nums text-[#232B78]">
              {formatLiquidityMetricValue(
                cfoAnalytics.liquidity.standardized.primaryHeadlineValue,
                { compact: true },
              )}
            </strong>{' '}
            ·{' '}
            <span
              className={
                cfoAnalytics.liquidity.standardized.verificationTier === 'verified'
                  ? 'text-[#15803D] font-medium'
                  : cfoAnalytics.liquidity.standardized.verificationTier === 'partial'
                    ? 'text-[#1577AA] font-medium'
                    : 'text-[#B45309] font-medium'
              }
            >
              {cfoAnalytics.liquidity.standardized.verificationStatusLabel}
            </span>
          </p>
        </div>

        <div className="bg-white rounded-xl border border-[#DCE2F2] p-4 sm:p-5">
          <div className="flex items-center gap-1.5">
            <p className="text-xs font-medium text-[#475569]">Dự kiến thu tiền mặt (13 tuần)</p>
            <InfoTooltip
              label="Giải thích Dự kiến thu 13 tuần"
              title="Nguồn thu dự kiến trong 13 tuần"
              content="Gồm các đợt hợp đồng đến hạn trong 13 tuần, khoản thu hồi nợ quá hạn đưa vào 13 tuần theo đánh giá/kịch bản và dòng cổ tức/rút vốn đầu tư có lịch cụ thể. Các khoản thiếu ngày bị tách riêng."
            />
          </div>
          <p className="mt-1.5 text-xl font-semibold font-mono tabular-nums text-[#1577AA]">
            {formatVND(scenarioForecast.totalForecastInflow, true)}
          </p>
          <p className="mt-1 text-xs text-[#475569] font-mono tabular-nums">
            Quá hạn vào 13T: {formatVND(overdueClassified.forecastIn13WTotal, true)} · ĐT:{' '}
            {formatVND(scenarioForecast.totalForecastInvestmentInflow, true)}
          </p>
        </div>

        <div className="bg-white rounded-xl border border-[#DCE2F2] p-4 sm:p-5">
          <div className="flex items-center gap-1.5">
            <p className="text-xs font-medium text-[#475569]">Dự kiến chi tiền mặt (13 tuần)</p>
            <InfoTooltip
              label="Giải thích Dự kiến chi 13 tuần"
              title="Nghĩa vụ chi phí trong 13 tuần"
              content="Bao gồm toàn bộ khoản chi còn phải trả có hạn thanh toán trong 13 tuần tới (có thể mô phỏng giãn lịch chi thêm 1–4 tuần ở bảng kịch bản) cộng thuế/phí đầu tư có lịch."
            />
          </div>
          <p className="mt-1.5 text-xl font-semibold font-mono tabular-nums text-[#B91C1C]">
            {formatVND(scenarioForecast.totalForecastOutflow, true)}
          </p>
          <p className="mt-1 text-xs text-[#475569] font-mono tabular-nums">
            Chi chưa có ngày: {formatVND(scenarioForecast.unscheduledExpenseTotal, true)}
          </p>
        </div>

        <div className="bg-[#F7F9FC] rounded-xl border border-[#232B78]/20 p-4 sm:p-5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1 min-w-0">
              <p className="text-xs font-medium text-[#232B78]">NAV Đầu tư (Tách riêng tiền theo sổ)</p>
              <InfoTooltip
                label="Giải thích NAV Đầu tư tách riêng"
                title="NAV Đầu tư không cộng vào Tiền theo sổ"
                align="right"
                content="Giá trị thị trường (NAV) chỉ theo dõi tài sản đầu tư. Chỉ các khoản cổ tức, lãi hoặc rút vốn đã lập lịch cụ thể mới ảnh hưởng tới dòng tiền dự báo 13 tuần."
              />
            </div>
            <button
              type="button"
              onClick={() => setActiveTab('investments')}
              className="text-xs font-medium text-[#1577AA] hover:underline inline-flex items-center gap-0.5 cursor-pointer shrink-0"
            >
              Chi tiết
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>
          <p className="mt-1.5 text-xl font-semibold font-mono tabular-nums text-[#232B78]">
            {formatVND(scenarioForecast.investmentNavTotal, true)}
          </p>
          <p className="mt-1 text-xs text-[#475569] font-mono tabular-nums">
            Không cộng vào số dư tiền · Dòng tiền ĐT ròng 13T:{' '}
            <span className="font-semibold text-[#1577AA]">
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
        <section className="rounded-xl border border-[#DC2626]/30 bg-[#FEF2F2] px-4 sm:px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 text-xs sm:text-sm">
          <p className="text-[#991B1B]">
            <strong>Loại trừ tiền nội bộ chưa có chứng từ:</strong>{' '}
            <span className="font-mono tabular-nums font-semibold">
              {formatVND(baselineForecast.excludedUnverifiedInternalInflow)}
            </span>{' '}
            thu chuyển nội bộ chưa xác nhận đối chiếu / thiếu mã sao kê không được cộng vào số dư tiền theo sổ trong dự báo.
          </p>
          <button
            type="button"
            onClick={() =>
              openArchiveView({
                subTab: 'reconciliation',
                returnContext: {
                  fromTab: 'forecast',
                  fromLabel: 'Dự báo 13 tuần',
                  note: 'Đang kiểm tra đối chiếu chứng từ chuyển nội bộ từ Dự báo 13 tuần.',
                },
              })
            }
            className="min-h-[38px] font-semibold text-[#991B1B] hover:underline inline-flex items-center gap-1 cursor-pointer"
          >
            Kiểm tra đối chiếu
            <ArrowUpRight className="w-3.5 h-3.5" />
          </button>
        </section>
      )}

      {/* Biểu đồ 13 tuần + Bộ chọn kịch bản mô phỏng (Trên mobile: Kịch bản nổi trước biểu đồ để xem và thử ngay) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <section className="order-2 lg:order-1 lg:col-span-8 bg-white rounded-xl border border-[#DCE2F2] p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
            <div>
              <h2 className="text-sm font-semibold text-[#232B78]">
                Thu – Chi hàng tuần &amp; Đường số dư tiền theo sổ (13 tuần)
              </h2>
              <p className="text-xs text-[#475569] mt-0.5">
                Hai biểu đồ đồng bộ trục thời gian · Quá hạn chưa đánh giá: {scenarioForecast.unassessedOverdueSpreadLabel}
              </p>
            </div>
            {isCustomScenarioActive && (
              <span className="text-xs font-mono tabular-nums text-[#1577AA] font-semibold">
                Chênh lệch so với Cơ sở cuối tuần 13: {scenarioDelta >= 0 ? '+' : ''}
                {formatVND(scenarioDelta, true)}
              </span>
            )}
          </div>
          <ChartFrame title="Dự báo dòng tiền 13 tuần" tools={<span>Chọn tuần để xem dòng tương ứng trong bảng chi tiết.</span>}>
            {(expanded, close) => (
              <CashflowSplitCharts
                buckets={scenarioForecast.buckets}
                baselineBuckets={isCustomScenarioActive ? baselineForecast.buckets : undefined}
                balanceSeriesLabel={isCustomScenarioActive ? 'Số dư tiền theo sổ cuối tuần (mô phỏng)' : 'Số dư tiền theo sổ cuối tuần'}
                syncId="forecast-13w-split"
                reserve={cfoSafetyBufferAmount ?? 0}
                expanded={expanded}
                onSelectWeek={bucket => {
                  if (expanded) close();
                  const row = document.getElementById('forecast-week-' + bucket.weekIndex);
                  row?.focus({ preventScroll: true });
                  row?.scrollIntoView({ block: 'center', inline: 'nearest' });
                }}
              />
            )}
          </ChartFrame>
        </section>

        {/* Cột chọn kịch bản mô phỏng — tách bạch hoàn toàn với Đánh giá nghiệp vụ đã lưu */}
        <div className="order-1 lg:order-2 lg:col-span-4 space-y-4">
          <section className="bg-white rounded-xl border border-[#DCE2F2] p-4 sm:p-5 space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <span className="inline-block px-2 py-0.5 rounded bg-[#EDF7FD] border border-[#1577AA]/25 text-[#1577AA] text-[11px] font-semibold mb-1.5">
                  Mô phỏng kịch bản · Không lưu dữ liệu
                </span>
                <h2 className="text-sm font-semibold text-[#232B78]">
                  Kịch bản &amp; Giả định quá hạn
                </h2>
                <p className="text-xs text-[#475569] mt-0.5">
                  Chỉ thử nghiệm độ nhạy trên màn hình hiện tại, không thay đổi đánh giá nghiệp vụ đã lưu.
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
                  className="min-h-[36px] text-xs font-medium text-[#1577AA] hover:underline inline-flex items-center gap-1 cursor-pointer shrink-0"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Mặc định
                </button>
              )}
            </div>

            {/* Chọn 3 kịch bản: Thận trọng · Cơ sở · Thuận lợi */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
              <button
                type="button"
                aria-pressed={scenarioPreset === 'conservative'}
                onClick={() => {
                  setScenarioPreset('conservative');
                  setCustomOverduePct(null);
                }}
                className={`min-h-[56px] p-2.5 rounded-lg border text-left transition-colors cursor-pointer ${
                  scenarioPreset === 'conservative'
                    ? 'bg-[#232B78] text-white border-[#232B78]'
                    : 'bg-[#F7F9FC] text-[#1F2937] border-[#DCE2F2] hover:border-[#232B78]/40'
                }`}
              >
                <p className="font-semibold">Thận trọng</p>
                <p
                  className={`text-[11px] mt-0.5 ${
                    scenarioPreset === 'conservative' ? 'text-[#DCE4FA]' : 'text-[#475569]'
                  }`}
                >
                  0% · Lùi +1T
                </p>
              </button>
              <button
                type="button"
                aria-pressed={scenarioPreset === 'base'}
                onClick={() => {
                  setScenarioPreset('base');
                  setCustomOverduePct(null);
                }}
                className={`min-h-[56px] p-2.5 rounded-lg border text-left transition-colors cursor-pointer ${
                  scenarioPreset === 'base'
                    ? 'bg-[#232B78] text-white border-[#232B78]'
                    : 'bg-[#F7F9FC] text-[#1F2937] border-[#DCE2F2] hover:border-[#232B78]/40'
                }`}
              >
                <p className="font-semibold">Cơ sở</p>
                <p
                  className={`text-[11px] mt-0.5 ${
                    scenarioPreset === 'base' ? 'text-[#DCE4FA]' : 'text-[#475569]'
                  }`}
                >
                  50% · Tuần 2–4
                </p>
              </button>
              <button
                type="button"
                aria-pressed={scenarioPreset === 'optimistic'}
                onClick={() => {
                  setScenarioPreset('optimistic');
                  setCustomOverduePct(null);
                }}
                className={`min-h-[56px] p-2.5 rounded-lg border text-left transition-colors cursor-pointer ${
                  scenarioPreset === 'optimistic'
                    ? 'bg-[#232B78] text-white border-[#232B78]'
                    : 'bg-[#F7F9FC] text-[#1F2937] border-[#DCE2F2] hover:border-[#232B78]/40'
                }`}
              >
                <p className="font-semibold">Thuận lợi</p>
                <p
                  className={`text-[11px] mt-0.5 ${
                    scenarioPreset === 'optimistic' ? 'text-[#DCE4FA]' : 'text-[#475569]'
                  }`}
                >
                  85% · Tuần 1–3
                </p>
              </button>
            </div>

            {/* Tóm tắt nhanh đáy thanh khoản & cuối tuần 13 của cả 3 kịch bản */}
            <div className="grid grid-cols-3 gap-2 pt-2 border-t border-[#E6EBF7] text-[11px] font-mono tabular-nums">
              <div className="p-2 rounded-lg bg-[#FEF2F2]/60 border border-[#FECACA]">
                <p className="font-sans text-[#991B1B] font-medium">Đáy Thận trọng</p>
                <p className="font-semibold text-[#991B1B] mt-0.5">
                  {formatVND(cfoAnalytics.forecastComparison.lowestConservative.amount, true)}
                </p>
                <p className="font-sans text-[#64748B]">
                  {cfoAnalytics.forecastComparison.lowestConservative.weekLabel}
                </p>
              </div>
              <div className="p-2 rounded-lg bg-[#F7F9FC] border border-[#DCE2F2]">
                <p className="font-sans text-[#232B78] font-medium">Đáy Cơ sở</p>
                <p className="font-semibold text-[#232B78] mt-0.5">
                  {formatVND(cfoAnalytics.forecastComparison.lowestBase.amount, true)}
                </p>
                <p className="font-sans text-[#64748B]">
                  {cfoAnalytics.forecastComparison.lowestBase.weekLabel}
                </p>
              </div>
              <div className="p-2 rounded-lg bg-[#EDF7FD]/70 border border-[#BAE6FD]">
                <p className="font-sans text-[#1577AA] font-medium">Đáy Thuận lợi</p>
                <p className="font-semibold text-[#1577AA] mt-0.5">
                  {formatVND(cfoAnalytics.forecastComparison.lowestOptimistic.amount, true)}
                </p>
                <p className="font-sans text-[#64748B]">
                  {cfoAnalytics.forecastComparison.lowestOptimistic.weekLabel}
                </p>
              </div>
            </div>

            {/* Đồng bộ hạn mức tiền nhàn rỗi (Phần A2) với Dashboard chính */}
            <div className="p-2.5 rounded-lg bg-[#F8FAFC] border border-[#DCE2F2] text-[11px] space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-[#232B78]">
                  Tiền đủ điều kiện xem xét đầu tư ({cfoAnalytics.forecastComparison.idleCashAssessment.effectiveHorizonWeeks}T)
                </span>
                <span
                  className={`font-mono tabular-nums font-bold ${
                    cfoAnalytics.forecastComparison.idleCashAssessment.isEligible
                      ? 'text-[#15803D]'
                      : 'text-[#B45309]'
                  }`}
                >
                  {cfoAnalytics.forecastComparison.idleCashAssessment.isEligible
                    ? formatLiquidityMetricValue(
                        cfoAnalytics.forecastComparison.idleCashAssessment.potentialInvestableCash,
                        { compact: true },
                      )
                    : 'Chưa đủ điều kiện'}
                </span>
              </div>
              {!cfoAnalytics.forecastComparison.idleCashAssessment.isEligible && (
                <p className="text-[#92400E] leading-snug">
                  {cfoAnalytics.forecastComparison.idleCashAssessment.blockedMessage}
                </p>
              )}
              <p className="text-[#64748B] leading-snug">
                {cfoAnalytics.forecastComparison.idleCashAssessment.disclaimer}
              </p>
            </div>

            <div className="space-y-3 text-xs pt-2 border-t border-[#E6EBF7]">
              <div>
                <div className="flex justify-between mb-1">
                  <label htmlFor="whatif-overdue" className="text-[#1F2937] font-medium">
                    Tỷ lệ thu giả định (chỉ mục chưa đánh giá)
                  </label>
                  <span className="font-mono font-semibold text-[#232B78]">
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
                  className="w-full accent-[#1577AA]"
                />
                <p className="text-xs text-[#475569] mt-1">
                  Các khoản đã được phụ trách HĐ đánh giá bên dưới luôn ưu tiên dùng kết quả &amp; ngày dự kiến đã lưu.
                </p>
              </div>

              <div>
                <div className="flex justify-between mb-1">
                  <label htmlFor="whatif-expense" className="text-[#1F2937] font-medium">
                    Giãn lịch chi dự kiến thêm
                  </label>
                  <span className="font-mono font-semibold text-[#232B78]">+{expenseShiftWeeks} tuần</span>
                </div>
                <input
                  id="whatif-expense"
                  type="range"
                  min={0}
                  max={4}
                  step={1}
                  value={expenseShiftWeeks}
                  onChange={(e) => setExpenseShiftWeeks(Number(e.target.value))}
                  className="w-full accent-[#232B78]"
                />
              </div>
            </div>
          </section>
        </div>
      </div>

      {/* Bàn đánh giá Khoản quá hạn (P1.2: tách rạch ròi giả định kịch bản vs giảm nợ/mất đã lưu vs ngoài 13 tuần) */}
      <section
        id="overdue-assessment-section"
        className="bg-white rounded-xl border border-[#DCE2F2] overflow-hidden"
      >
        <div className="px-4 sm:px-5 py-4 border-b border-[#E6EBF7] space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="flex flex-wrap items-center gap-2 mb-1">
                <span className="inline-block px-2 py-0.5 rounded bg-[#FEF6EE] border border-[#DF8B42] text-[#7C3F12] text-[11px] font-semibold">
                  Đánh giá nghiệp vụ · Lưu vào hệ thống
                </span>
                <span className="text-xs text-[#475569]">
                  Đã đánh giá {overdueClassified.assessedCount}/{overdueClassified.items.length} mục
                </span>
              </div>
              <h2 className="text-sm font-semibold text-[#232B78] flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 text-[#9A4A10]" />
                Đánh giá khoản phải thu quá hạn (3 trường hợp)
              </h2>
              <p className="text-xs sm:text-sm text-[#475569] mt-0.5">
                Phụ trách hợp đồng cập nhật kết quả làm việc thực tế: <strong>Thu đủ 100%</strong>,{' '}
                <strong>Giảm nợ X% để thu tiền</strong>, hoặc <strong>Mất tiền (0%)</strong> kèm ngày dự kiến thu.
              </p>
            </div>
          </div>

          {/* 4–5 chỉ tiêu tổng hợp tách bạch, không cộng trùng (P1.2) */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <div className="p-3 rounded-lg bg-[#F7F9FC] border border-[#E6EBF7]">
              <p className="text-[#475569] font-medium">Tổng nợ quá hạn gốc</p>
              <p className="mt-1 font-mono tabular-nums text-base font-semibold text-[#232B78]">
                {formatVND(overdueClassified.originalTotal, true)}
              </p>
              <p className="text-[11px] text-[#475569] mt-0.5">
                {overdueClassified.items.length} đợt quá hạn tính đến ngày chốt
              </p>
            </div>

            <div className="p-3 rounded-lg bg-[#EDF7FD] border border-[#1577AA]/25">
              <p className="text-[#1577AA] font-medium">Đưa vào dự báo 13 tuần</p>
              <p className="mt-1 font-mono tabular-nums text-base font-semibold text-[#1577AA]">
                {formatVND(overdueClassified.forecastIn13WTotal, true)}
              </p>
              <p className="text-[11px] text-[#1577AA] mt-0.5">
                Tính vào dòng thu dự kiến 13 tuần hiện tại
              </p>
            </div>

            <div className="p-3 rounded-lg bg-[#FEF6EE] border border-[#DF8B42]">
              <div className="flex items-center gap-1">
                <p className="text-[#7C3F12] font-medium">Chưa đưa vào theo giả định</p>
                <InfoTooltip
                  label="Giải thích phần chưa đưa vào theo giả định"
                  title="Phụ thuộc kịch bản hiện tại"
                  content="Là phần tạm chưa tính vào dòng tiền 13 tuần đối với các khoản quá hạn chưa được phụ trách đánh giá (ví dụ kịch bản Cơ sở chỉ tính 50%). Đây KHÔNG phải kết luận giảm nợ hay mất tiền."
                />
              </div>
              <p className="mt-1 font-mono tabular-nums text-base font-semibold text-[#7C3F12]">
                {formatVND(overdueClassified.excludedByAssumptionTotal, true)}
              </p>
              <p className="text-[11px] text-[#7C3F12] mt-0.5">
                Phụ thuộc kịch bản ({effectiveUnassessedPct}%), chưa phải mất tiền
              </p>
            </div>

            <div
              className={`p-3 rounded-lg border ${
                overdueClassified.assessedLossOrDiscountTotal > 0
                  ? 'bg-[#FEF2F2] border-[#DC2626]/30'
                  : 'bg-[#F7F9FC] border-[#E6EBF7]'
              }`}
            >
              <div className="flex items-center gap-1">
                <p
                  className={`font-medium ${
                    overdueClassified.assessedLossOrDiscountTotal > 0
                      ? 'text-[#991B1B]'
                      : 'text-[#475569]'
                  }`}
                >
                  Giảm nợ / mất theo đánh giá đã lưu
                </p>
                <InfoTooltip
                  label="Giải thích giảm nợ hoặc mất theo đánh giá đã lưu"
                  title="Đánh giá dự kiến cho dự báo"
                  align="right"
                  content="Chỉ tổng hợp từ các mục đã lưu đánh giá 'Giảm nợ X%' hoặc 'Mất tiền (0%)'. Số liệu này là đánh giá dự kiến phục vụ dự báo dòng tiền, không phải bút toán hạch toán tổn thất kế toán."
                />
              </div>
              <p
                className={`mt-1 font-mono tabular-nums text-base font-semibold ${
                  overdueClassified.assessedLossOrDiscountTotal > 0
                    ? 'text-[#B91C1C]'
                    : 'text-[#232B78]'
                }`}
              >
                {formatVND(overdueClassified.assessedLossOrDiscountTotal, true)}
              </p>
              <p
                className={`text-[11px] mt-0.5 ${
                  overdueClassified.assessedLossOrDiscountTotal > 0
                    ? 'text-[#991B1B]'
                    : 'text-[#475569]'
                }`}
              >
                Đánh giá dự kiến, không phải hạch toán tổn thất
              </p>
            </div>
          </div>

          {overdueClassified.outside13WOrMissingDateTotal > 0 && (
            <div className="p-2.5 rounded-lg bg-[#F7F9FC] border border-[#DCE2F2] flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-[#374151]">
                <strong>Ngoài kỳ 13 tuần / thiếu ngày dự kiến thu (không phải mất tiền):</strong>
              </span>
              <span className="font-mono tabular-nums font-semibold text-[#1577AA]">
                {formatVND(overdueClassified.outside13WOrMissingDateTotal)}
              </span>
            </div>
          )}

          {overdueClassified.pendingReconciliationTotal > 0 && (
            <div className="p-2.5 rounded-lg bg-[#FFFBEB] border border-[#D97706]/40 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-[#92400E]">
                <strong>
                  Chờ đối soát mã đợt ({overdueClassified.pendingReconciliationCount} mục — tạm giữ ngoài dòng tiền 13 tuần để không dự báo trùng):
                </strong>
              </span>
              <div className="flex items-center gap-3">
                <span className="font-mono tabular-nums font-semibold text-[#92400E]">
                  {formatVND(overdueClassified.pendingReconciliationTotal)}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    const firstPending = overdueClassified.items.find(
                      (itemRow) => itemRow.pendingReconciliationAmount > 0,
                    );
                    if (isRootAdmin && firstPending) {
                      openReconciliationModal({ contractId: firstPending.detail.contractId });
                    } else {
                      openArchiveView({ subTab: 'contracts', onlyNeedsAttention: true });
                    }
                  }}
                  className="text-[#232B78] font-medium hover:underline cursor-pointer"
                >
                  Đối soát ngay
                </button>
              </div>
            </div>
          )}
        </div>

        {overdueClassified.items.length === 0 ? (
          <p className="px-5 py-6 text-sm text-[#475569]">
            Không có đợt phải thu nào quá hạn tính đến ngày chốt {formatDateVN(cutoffDateISO)}.
          </p>
        ) : (
          <>
            {/* Mobile summary cards cho Khoản quá hạn (md:hidden) */}
            <div className="md:hidden divide-y divide-[#E6EBF7]">
              {overdueClassified.items.map((row) => {
                const item = row.detail;
                const assessed = item.assessment;
                const meta = assessed ? OVERDUE_OUTCOME_META[assessed.outcome] : null;
                return (
                  <div key={item.assessmentKey} className="p-4 space-y-2.5 text-xs">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-mono font-semibold text-[#232B78]">
                          {item.contractCode} · {item.installmentCode}
                        </p>
                        <p className="text-sm font-medium text-[#111827] mt-0.5">{item.counterparty}</p>
                        <p className="text-xs text-[#B91C1C] font-mono mt-0.5">
                          Hạn gốc: {formatDateVN(item.originalDueDate)} · {item.entityId}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => openOverdueModal(item)}
                        className="min-h-[40px] inline-flex items-center gap-1 px-3 py-1.5 rounded-[7px] border border-[#232B78]/25 bg-[#F7F9FC] hover:bg-[#232B78] hover:text-white text-[#232B78] font-semibold shrink-0 cursor-pointer"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        {assessed ? 'Cập nhật' : 'Đánh giá'}
                      </button>
                    </div>

                    <div className="grid grid-cols-2 gap-2 pt-1 font-mono tabular-nums">
                      <div className="p-2 rounded bg-[#F7F9FC]">
                        <span className="font-sans text-[11px] text-[#475569] block">Còn nợ gốc</span>
                        <span className="font-semibold text-[#232B78]">{formatVND(row.remainingAmount, true)}</span>
                      </div>
                      <div className="p-2 rounded bg-[#EDF7FD]">
                        <span className="font-sans text-[11px] text-[#1577AA] block">Vào dự báo 13T</span>
                        <span className="font-semibold text-[#1577AA]">{formatVND(row.forecastIn13W, true)}</span>
                      </div>
                    </div>

                    <div className="space-y-1">
                      {assessed && meta ? (
                        <span
                          className={`inline-block px-2 py-0.5 rounded border text-[11px] font-medium ${meta.badgeClass}`}
                        >
                          {assessed.outcome === 'discounted_settlement'
                            ? `Giảm nợ ${assessed.discountPct}% → Thu ${100 - assessed.discountPct}%`
                            : meta.shortLabel}
                        </span>
                      ) : (
                        <span className="inline-block px-2 py-0.5 rounded border border-[#CBD5E1] bg-[#F8FAFC] text-[#334155] text-[11px] font-medium">
                          Chưa đánh giá ({scenarioLabel})
                        </span>
                      )}
                      {row.excludedByAssumptionAmount > 0 && (
                        <p className="text-xs text-[#7C3F12]">
                          Chưa đưa vào theo giả định:{' '}
                          <strong className="font-mono">{formatVND(row.excludedByAssumptionAmount, true)}</strong>{' '}
                          (phụ thuộc kịch bản)
                        </p>
                      )}
                      {row.assessedLossOrDiscountAmount > 0 && (
                        <p className="text-xs text-[#B91C1C]">
                          Giảm nợ / mất theo đánh giá đã lưu:{' '}
                          <strong className="font-mono">-{formatVND(row.assessedLossOrDiscountAmount, true)}</strong>
                        </p>
                      )}
                      {row.outside13WOrMissingDateAmount > 0 && (
                        <p className="text-xs text-[#1577AA]">
                          Ngoài 13 tuần / thiếu ngày:{' '}
                          <strong className="font-mono">{formatVND(row.outside13WOrMissingDateAmount, true)}</strong>
                        </p>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Desktop table (hidden md:block) */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-[#F7F9FC] border-b border-[#DCE2F2] text-[#334155]">
                    <th className="px-4 py-2.5 text-left font-medium">Hợp đồng / Đợt</th>
                    <th className="px-3 py-2.5 text-left font-medium">Đối tác &amp; Hạn gốc</th>
                    <th className="px-3 py-2.5 text-right font-medium">Còn nợ gốc</th>
                    <th className="px-3 py-2.5 text-left font-medium">Đánh giá / Giả định đang áp dụng</th>
                    <th className="px-3 py-2.5 text-right font-medium">Vào dự báo 13 tuần</th>
                    <th className="px-3 py-2.5 text-right font-medium">Phần chưa vào 13 tuần</th>
                    <th className="px-4 py-2.5 text-right font-medium">Thao tác</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E6EBF7]">
                  {overdueClassified.items.map((row) => {
                    const item = row.detail;
                    const assessed = item.assessment;
                    const meta = assessed ? OVERDUE_OUTCOME_META[assessed.outcome] : null;
                    return (
                      <tr key={item.assessmentKey} className="hover:bg-[#F7F9FC]/60">
                        <td className="px-4 py-3">
                          <p className="font-mono font-semibold text-[#232B78]">
                            {item.contractCode} · {item.installmentCode}
                          </p>
                          <p className="text-[11px] text-[#475569]">{item.entityId}</p>
                        </td>
                        <td className="px-3 py-3">
                          <p className="text-[#111827] font-medium">{item.counterparty}</p>
                          <p className="text-[11px] text-[#B91C1C] font-mono">
                            Hạn gốc: {formatDateVN(item.originalDueDate)}
                          </p>
                        </td>
                        <td className="px-3 py-3 text-right font-mono tabular-nums font-semibold text-[#232B78]">
                          {formatVND(row.remainingAmount, true)}
                        </td>
                        <td className="px-3 py-3 max-w-[300px]">
                          {item.isPendingReconciliation ? (
                            <div className="space-y-1">
                              <span className="inline-block px-2 py-0.5 rounded border border-[#D97706]/40 bg-[#FFFBEB] text-[#92400E] text-[11px] font-medium">
                                Chờ đối soát mã đợt
                              </span>
                              <p className="text-[11px] text-[#92400E]">{item.assumptionLabel}</p>
                            </div>
                          ) : assessed && meta ? (
                            <div className="space-y-1">
                              <span
                                className={`inline-block px-2 py-0.5 rounded border text-[11px] font-medium ${meta.badgeClass}`}
                              >
                                {assessed.outcome === 'discounted_settlement'
                                  ? `Phương án thu hồi ${100 - assessed.discountPct}% (dự báo giảm ${assessed.discountPct}%)`
                                  : meta.shortLabel}
                              </span>
                              <p className="text-[11px] text-[#475569]">
                                {assessed.outcome === 'written_off'
                                  ? 'Không đưa vào dòng tiền thu (đánh giá dự kiến)'
                                  : assessed.expectedDate
                                    ? `Ngày dự kiến thu mới: ${formatDateVN(assessed.expectedDate)}`
                                    : 'Chưa chốt ngày thu mới → tách sang mục Chưa có ngày'}
                              </p>
                              {assessed.note && (
                                <p className="text-[11px] text-[#475569] line-clamp-2">{assessed.note}</p>
                              )}
                              <p className="text-[11px] text-[#64748B]">
                                Đánh giá bởi {assessed.assessedByName}
                              </p>
                            </div>
                          ) : (
                            <div className="space-y-1">
                              <span className="inline-block px-2 py-0.5 rounded border border-[#CBD5E1] bg-[#F8FAFC] text-[#334155] text-[11px] font-medium">
                                Chưa đánh giá ({scenarioLabel})
                              </span>
                              <p className="text-[11px] text-[#475569]">{item.assumptionLabel}</p>
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-3 text-right font-mono tabular-nums font-semibold text-[#1577AA]">
                          {formatVND(row.forecastIn13W, true)}
                        </td>
                        <td className="px-3 py-3 text-right">
                          {row.excludedByAssumptionAmount === 0 &&
                          row.assessedLossOrDiscountAmount === 0 &&
                          row.outside13WOrMissingDateAmount === 0 &&
                          row.pendingReconciliationAmount === 0 ? (
                            <span className="font-mono tabular-nums text-[#64748B]">0 ₫</span>
                          ) : (
                            <div className="space-y-1">
                              {row.pendingReconciliationAmount > 0 && (
                                <div>
                                  <span className="font-mono tabular-nums font-semibold text-[#92400E]">
                                    {formatVND(row.pendingReconciliationAmount, true)}
                                  </span>
                                  <span className="block text-[11px] text-[#92400E]">
                                    Tạm giữ chờ đối soát
                                  </span>
                                  {isRootAdmin && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        openReconciliationModal({ contractId: item.contractId })
                                      }
                                      className="mt-1 inline-flex items-center px-2 py-0.5 rounded bg-[#232B78] hover:bg-[#1B2261] text-white text-[10px] font-semibold cursor-pointer"
                                    >
                                      Đối soát
                                    </button>
                                  )}
                                </div>
                              )}
                              {row.excludedByAssumptionAmount > 0 && (
                                <div>
                                  <span className="font-mono tabular-nums font-semibold text-[#7C3F12]">
                                    {formatVND(row.excludedByAssumptionAmount, true)}
                                  </span>
                                  <span className="block text-[11px] text-[#7C3F12]">
                                    Chưa vào theo giả định
                                  </span>
                                </div>
                              )}
                              {row.assessedLossOrDiscountAmount > 0 && (
                                <div>
                                  <span className="font-mono tabular-nums font-semibold text-[#B91C1C]">
                                    -{formatVND(row.assessedLossOrDiscountAmount, true)}
                                  </span>
                                  <span className="block text-[11px] text-[#991B1B]">
                                    Giảm nợ / mất (đã lưu)
                                  </span>
                                </div>
                              )}
                              {row.outside13WOrMissingDateAmount > 0 && (
                                <div>
                                  <span className="font-mono tabular-nums font-semibold text-[#1577AA]">
                                    {formatVND(row.outside13WOrMissingDateAmount, true)}
                                  </span>
                                  <span className="block text-[11px] text-[#475569]">
                                    Ngoài 13 tuần / thiếu ngày
                                  </span>
                                </div>
                              )}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <button
                            type="button"
                            onClick={() => openOverdueModal(item)}
                            className="min-h-[38px] inline-flex items-center gap-1 px-2.5 py-1.5 rounded-[7px] border border-[#232B78]/25 bg-[#F7F9FC] hover:bg-[#232B78] hover:text-white text-[#232B78] font-medium transition-colors cursor-pointer"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                            {assessed ? 'Cập nhật' : 'Đánh giá'}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>

      {/* Bảng chi tiết dòng tiền 13 tuần (tách bạch Thu đúng hạn / Thu quá hạn / Đầu tư / Chi) */}
      <section className="bg-white rounded-xl border border-[#DCE2F2] overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E6EBF7] flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-[#232B78]">Bảng chi tiết dòng tiền 13 tuần</h2>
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
              <tr className="bg-[#F7F9FC] border-b border-[#DCE2F2] text-[#4B5563]">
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
            <tbody className="divide-y divide-[#E6EBF7] font-mono tabular-nums">
              {scenarioForecast.buckets.map((b) => {
                const invNet = b.forecastInvestmentInflow - b.forecastInvestmentOutflow;
                return (
                  <tr key={b.weekIndex} id={'forecast-week-' + b.weekIndex} tabIndex={-1}
                    className="hover:bg-[#EDF7FD]/40 focus:bg-[#DDF2FF] focus:outline-[#1577AA]">
                    <td className="px-4 py-2.5 font-sans">
                      <span className="font-semibold text-[#232B78]">{b.label}</span>
                      <span className="ml-2 text-[#6B7280] font-mono">
                        {formatDateVN(b.startDate)} – {formatDateVN(b.endDate)}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-right text-[#4B5563]">
                      {formatVND(b.openingBalance, true)}
                    </td>
                    <td className="px-3 py-2.5 text-right text-[#1577AA]">
                      {formatVND(b.actualInflow + b.forecastOperatingInflow, true)}
                    </td>
                    <td className="px-3 py-2.5 text-right text-[#B45309]">
                      {b.forecastOverdueInflow > 0 ? formatVND(b.forecastOverdueInflow, true) : '—'}
                    </td>
                    <td
                      className={`px-3 py-2.5 text-right ${
                        invNet > 0 ? 'text-[#232B78]' : invNet < 0 ? 'text-[#DC2626]' : 'text-[#9CA3AF]'
                      }`}
                    >
                      {invNet !== 0 ? `${invNet > 0 ? '+' : ''}${formatVND(invNet, true)}` : '—'}
                    </td>
                    <td className="px-3 py-2.5 text-right text-[#DC2626]">
                      {formatVND(
                        b.actualOutflow + (b.forecastOutflow - b.forecastInvestmentOutflow),
                        true,
                      )}
                    </td>
                    <td
                      className={`px-3 py-2.5 text-right font-semibold ${
                        b.netFlow >= 0 ? 'text-[#1577AA]' : 'text-[#DC2626]'
                      }`}
                    >
                      {b.netFlow >= 0 ? '+' : ''}
                      {formatVND(b.netFlow, true)}
                    </td>
                    <td
                      className={`px-4 py-2.5 text-right font-semibold ${
                        b.closingBalance < 0 ? 'text-[#DC2626]' : 'text-[#232B78]'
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
      <section className="bg-white rounded-xl border border-[#DCE2F2] overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E6EBF7] flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-[#232B78] flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-[#1577AA]" />
              Kết nối lịch dòng tiền Đầu tư vào Dự báo 13 tuần
            </h2>
            <p className="text-xs text-[#6B7280] mt-0.5">
              Cổ phiếu & chứng chỉ quỹ không có ngày đáo hạn chỉ thể hiện ở NAV; chỉ cổ tức, lãi, rút vốn đã lập lịch (sau thuế/phí) mới đi vào tiền mặt dự báo. Tái tục & giao dịch đã thực nhận được tự động loại trừ chống cộng trùng.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setActiveTab('investments')}
            className="text-xs font-medium text-[#1577AA] hover:text-[#1577AA] inline-flex items-center gap-1 cursor-pointer"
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
                <tr className="bg-[#F7F9FC] border-b border-[#DCE2F2] text-[#4B5563]">
                  <th className="px-4 py-2.5 text-left font-medium">Khoản đầu tư</th>
                  <th className="px-3 py-2.5 text-left font-medium">Sự kiện & Ngày dự kiến</th>
                  <th className="px-3 py-2.5 text-right font-medium">Giá trị gộp</th>
                  <th className="px-3 py-2.5 text-right font-medium">Thuế / Phí</th>
                  <th className="px-3 py-2.5 text-right font-medium">Ròng vào tiền mặt</th>
                  <th className="px-4 py-2.5 text-left font-medium">Trạng thái đưa vào 13 tuần</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E6EBF7]">
                {scenarioForecast.investmentDetails.map((ev) => {
                  const signedCash =
                    ev.eventType === 'tax_or_fee'
                      ? -ev.forecastNetCashAmount
                      : ev.forecastNetCashAmount;
                  return (
                    <tr key={ev.id} className="hover:bg-[#F7F9FC]/60">
                      <td className="px-4 py-2.5">
                        <span className="font-mono font-semibold text-[#232B78]">{ev.investmentCode}</span>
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
                              ? 'text-[#1577AA]'
                              : 'text-[#DC2626]'
                            : 'text-[#9CA3AF]'
                        }`}
                      >
                        {ev.includedIn13Week
                          ? `${signedCash >= 0 ? '+' : ''}${formatVND(signedCash, true)}`
                          : '0 ₫'}
                      </td>
                      <td className="px-4 py-2.5">
                        {ev.includedIn13Week ? (
                          <span className="inline-flex items-center gap-1 text-[#1577AA] font-medium">
                            <CheckCircle2 className="w-3.5 h-3.5 text-[#1577AA]" />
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
      <section className="bg-white rounded-xl border border-[#DCE2F2] overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E6EBF7] flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-[#232B78] flex items-center gap-2">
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
          <div className="divide-y divide-[#E6EBF7] text-xs">
            {unscheduledReceivables.map((item) => (
              <div
                key={item.id}
                className="px-5 py-3 flex flex-wrap items-center justify-between gap-2.5 hover:bg-[#F7F9FC]/60"
              >
                <div className="min-w-0">
                  <span className="inline-block px-1.5 py-0.5 rounded bg-[#FEF6EE] text-[#9A4E16] font-medium text-[11px] mr-2">
                    Phải thu
                  </span>
                  <span className="font-mono font-semibold text-[#232B78]">
                    {item.code}
                    {item.subCode ? ` (${item.subCode})` : ''}
                  </span>
                  <span className="mx-2 text-[#9CA3AF]">·</span>
                  <span className="text-[#111827]">{item.party}</span>
                  <span className="mx-2 text-[#9CA3AF]">·</span>
                  <span className="text-[#475569]">
                    {item.reason || UNSCHEDULED_REASON_LABEL[item.kind]}
                  </span>
                </div>
                <div className="flex items-center gap-2.5 shrink-0">
                  <span className="font-mono tabular-nums font-semibold text-[#7C3F12]">
                    +{formatVND(item.amount)}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      openArchiveView({
                        subTab: 'contracts',
                        search: item.code,
                        onlyNeedsAttention: true,
                        returnContext: {
                          fromTab: 'forecast',
                          fromLabel: 'Dự báo 13 tuần',
                          note: `Đang mở hợp đồng ${item.code} để bổ sung ngày dự kiến thu.`,
                        },
                      })
                    }
                    className="min-h-[38px] inline-flex items-center gap-1 px-2.5 py-1 rounded-[7px] border border-[#DCE2F2] bg-white hover:bg-[#EDF7FD] text-xs font-semibold text-[#1577AA] cursor-pointer"
                  >
                    Mở HĐ bổ sung ngày
                    <ArrowUpRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
            {unscheduledExpenses.map((item) => (
              <div
                key={item.id}
                className="px-5 py-3 flex flex-wrap items-center justify-between gap-2.5 hover:bg-[#F7F9FC]/60"
              >
                <div className="min-w-0">
                  <span className="inline-block px-1.5 py-0.5 rounded bg-[#FEF2F2] text-[#B91C1C] font-medium text-[11px] mr-2">
                    Chi phí
                  </span>
                  <span className="font-mono font-semibold text-[#232B78]">{item.code}</span>
                  <span className="mx-2 text-[#9CA3AF]">·</span>
                  <span className="text-[#111827]">{item.party}</span>
                  <span className="mx-2 text-[#9CA3AF]">·</span>
                  <span className="text-[#475569]">
                    {item.reason || UNSCHEDULED_REASON_LABEL[item.kind]}
                  </span>
                </div>
                <div className="flex items-center gap-2.5 shrink-0">
                  <span className="font-mono tabular-nums font-semibold text-[#B91C1C]">
                    -{formatVND(item.amount)}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      openArchiveView({
                        subTab: 'expenses',
                        search: item.code,
                        onlyNeedsAttention: true,
                        returnContext: {
                          fromTab: 'forecast',
                          fromLabel: 'Dự báo 13 tuần',
                          note: `Đang mở khoản chi ${item.code} để bổ sung hạn thanh toán.`,
                        },
                      })
                    }
                    className="min-h-[38px] inline-flex items-center gap-1 px-2.5 py-1 rounded-[7px] border border-[#DCE2F2] bg-white hover:bg-[#EDF7FD] text-xs font-semibold text-[#1577AA] cursor-pointer"
                  >
                    Mở khoản chi
                    <ArrowUpRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Phải thu dài hạn (> 13 tuần) — bảo toàn toàn bộ công nợ lùi ra ngoài cửa sổ 13 tuần */}
      {(scenarioForecast.longTermReceivables.length > 0 || collectionForecastChanges.length > 0) && (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
          <section className="bg-white rounded-xl border border-[#DCE2F2] overflow-hidden">
            <div className="px-4 sm:px-5 py-4 border-b border-[#E6EBF7] flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-[#232B78]">
                  Phải thu dài hạn (ngoài cửa sổ 13 tuần)
                </h2>
                <p className="text-xs text-[#475569] mt-0.5">
                  Các đợt hợp đồng có ngày thu dự kiến sau tuần 13 vẫn được bảo toàn nguyên vẹn công nợ.
                </p>
              </div>
              <div className="px-3 py-1.5 rounded-lg bg-[#F7F9FC] border border-[#DCE2F2] text-right font-mono tabular-nums">
                <span className="font-sans text-[11px] text-[#475569] block">Tổng dài hạn (&gt; 13T)</span>
                <span className="text-sm font-semibold text-[#232B78]">
                  {formatVND(scenarioForecast.longTermReceivableTotal)}
                </span>
              </div>
            </div>
            {scenarioForecast.longTermReceivables.length === 0 ? (
              <p className="px-5 py-5 text-xs text-[#475569]">
                Không có đợt phải thu nào nằm sau cửa sổ 13 tuần hiện tại.
              </p>
            ) : (
              <div className="divide-y divide-[#E6EBF7] text-xs max-h-72 overflow-y-auto">
                {scenarioForecast.longTermReceivables.map((item) => {
                  const linkedProject = projects.find((p) => p.contractId === item.contractId);
                  return (
                    <div
                      key={item.id}
                      className="px-4 sm:px-5 py-3 flex flex-wrap items-center justify-between gap-2 hover:bg-[#F7F9FC]/60"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-mono font-semibold text-[#232B78]">
                            {item.contractCode} · {item.installmentCode}
                          </span>
                          {item.source === 'project_schedule' && (
                            <span className="px-1.5 py-0.5 rounded bg-[#EDF7FD] text-[#1577AA] text-[10px] font-medium">
                              Lead cập nhật
                            </span>
                          )}
                        </div>
                        <p className="text-[#111827] mt-0.5 truncate">{item.counterparty}</p>
                        <p className="text-[#475569] font-mono text-[11px] mt-0.5">
                          Dự kiến thu: {formatDateVN(item.expectedDate)}
                          {item.originalDueDate && item.originalDueDate !== item.expectedDate
                            ? ` (Hạn gốc: ${formatDateVN(item.originalDueDate)})`
                            : ''}
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="font-mono tabular-nums font-semibold text-[#232B78]">
                          {formatVND(item.remainingAmount)}
                        </span>
                        {linkedProject && (
                          <button
                            type="button"
                            onClick={() => openProjectWorkspace(linkedProject.id, 'collection_plan')}
                            className="min-h-[34px] inline-flex items-center gap-1 px-2.5 py-1 rounded-[7px] border border-[#DCE2F2] bg-white hover:bg-[#EDF7FD] text-xs font-medium text-[#1577AA] cursor-pointer"
                          >
                            Mở Project
                            <ArrowUpRight className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          <section className="bg-white rounded-xl border border-[#DCE2F2] overflow-hidden">
            <div className="px-4 sm:px-5 py-4 border-b border-[#E6EBF7] flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-[#232B78]">
                  Biến động ngày dự kiến thu từ Project
                </h2>
                <p className="text-xs text-[#475569] mt-0.5">
                  Đồng bộ trực tiếp từ Kế hoạch thu tiền của Lead dự án vào Dự báo 13 tuần (không đổi hạn gốc HĐ).
                </p>
              </div>
              <span className="text-xs font-mono tabular-nums text-[#475569]">
                {collectionForecastChanges.length} cập nhật
              </span>
            </div>
            {collectionForecastChanges.length === 0 ? (
              <p className="px-5 py-5 text-xs text-[#475569]">
                Chưa có thay đổi ngày dự kiến thu nào từ các hợp đồng Project.
              </p>
            ) : (
              <div className="divide-y divide-[#E6EBF7] text-xs max-h-72 overflow-y-auto">
                {collectionForecastChanges.slice(0, 8).map((chg) => (
                  <div
                    key={chg.id}
                    className="px-4 sm:px-5 py-3 flex flex-wrap items-start justify-between gap-2 hover:bg-[#F7F9FC]/60"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono font-semibold text-[#232B78]">
                          {chg.contractCode} · {chg.installmentCode}
                        </span>
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${
                            chg.approvalStatus === 'PENDING_ADMIN_APPROVAL'
                              ? 'bg-[#FFFBEB] text-[#B45309] border border-[#D97706]/30'
                              : chg.approvalStatus === 'REJECTED'
                                ? 'bg-[#FEF2F2] text-[#B91C1C] border border-[#DC2626]/30'
                                : 'bg-[#EDF7FD] text-[#1577AA] border border-[#1577AA]/25'
                          }`}
                        >
                          {chg.approvalStatus === 'PENDING_ADMIN_APPROVAL'
                            ? 'Chờ Admin duyệt'
                            : chg.approvalStatus === 'REJECTED'
                              ? 'Đã từ chối'
                              : 'Đã áp dụng vào dự báo'}
                        </span>
                      </div>
                      <p className="font-mono text-[11px] text-[#334155]">
                        {chg.previousEffectiveDate ? formatDateVN(chg.previousEffectiveDate) : 'Chưa có'} →{' '}
                        <strong className="text-[#232B78]">{formatDateVN(chg.proposedNewDate)}</strong>
                        {chg.deltaDays !== null && (
                          <span
                            className={`ml-1.5 font-semibold ${
                              chg.deltaDays > 0 ? 'text-[#B91C1C]' : 'text-[#15803D]'
                            }`}
                          >
                            ({chg.deltaDays > 0 ? `+${chg.deltaDays}` : chg.deltaDays} ngày)
                          </span>
                        )}
                      </p>
                      <p className="text-[#475569] line-clamp-1">
                        {chg.actorName}: {chg.reason}
                      </p>
                    </div>
                    <div className="flex flex-col items-end gap-1 shrink-0">
                      <span className="font-mono tabular-nums font-semibold text-[#232B78]">
                        {formatVND(chg.remainingReceivableAmount)}
                      </span>
                      <button
                        type="button"
                        onClick={() => openProjectWorkspace(chg.projectId, 'collection_plan')}
                        className="text-[11px] font-semibold text-[#1577AA] hover:underline inline-flex items-center gap-0.5 cursor-pointer"
                      >
                        Mở Project
                        <ArrowUpRight className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* Lịch sử Dự báo đã chốt vs Thực tế (từ tab "Lịch sử dự báo" — File Hợp đồng) */}
      <section className="bg-white rounded-xl border border-[#DCE2F2] overflow-hidden">
        <div className="px-4 sm:px-5 py-4 border-b border-[#E6EBF7] flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-[#232B78]">
              Lịch sử Dự báo đã chốt vs Thực tế (Forecast vs Actual)
            </h2>
            <p className="text-xs text-[#475569] mt-0.5">
              Đối chiếu các kỳ dự báo đã khóa trên sheet Lịch sử dự báo với dòng tiền thu – chi thực tế phát sinh.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-4 text-xs font-mono tabular-nums">
            <div>
              <span className="font-sans text-[#475569] block">Độ khớp thu TB</span>
              <span className="font-semibold text-[#232B78]">
                {cfoAnalytics.forecastVsActual.avgInflowAccuracyPct}%
              </span>
            </div>
            <div>
              <span className="font-sans text-[#475569] block">Độ khớp chi TB</span>
              <span className="font-semibold text-[#232B78]">
                {cfoAnalytics.forecastVsActual.avgOutflowAccuracyPct}%
              </span>
            </div>
            <div>
              <span className="font-sans text-[#475569] block">Thu đúng/trước ngày chốt</span>
              <span className="font-semibold text-[#1577AA]">
                {cfoAnalytics.forecastVsActual.avgOnTimeReceiptPct}%
              </span>
            </div>
          </div>
        </div>
        {cfoAnalytics.forecastVsActual.periods.length === 0 ? (
          <p className="px-5 py-5 text-xs text-[#475569]">
            Chưa có dữ liệu từ tab Lịch sử dự báo trong phạm vi lọc hiện tại.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-[#F7F9FC] border-b border-[#E6EBF7] text-[#334155]">
                  <th className="px-4 py-2.5 text-left font-medium">Kỳ dự báo</th>
                  <th className="px-3 py-2.5 text-left font-medium">Pháp nhân</th>
                  <th className="px-3 py-2.5 text-right font-medium">Thu dự báo chốt</th>
                  <th className="px-3 py-2.5 text-right font-medium">Thu thực tế</th>
                  <th className="px-3 py-2.5 text-right font-medium">Chi dự báo chốt</th>
                  <th className="px-3 py-2.5 text-right font-medium">Chi thực tế</th>
                  <th className="px-4 py-2.5 text-right font-medium">Đúng / trước hạn</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1F5F9] font-mono tabular-nums">
                {cfoAnalytics.forecastVsActual.periods.map((rec) => {
                  const onTimePct =
                    rec.totalActualReceiptAmount > 0
                      ? Math.round((rec.onTimeOrEarlyReceiptAmount / rec.totalActualReceiptAmount) * 100)
                      : 0;
                  return (
                    <tr key={rec.id} className="hover:bg-[#F8FAFE]">
                      <td className="px-4 py-2.5 font-sans">
                        <span className="font-medium text-[#232B78]">{rec.periodLabel}</span>
                        <span className="block text-[11px] text-[#64748B]">
                          Chốt ngày {formatDateVN(rec.snapshotDate)}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 font-sans text-[#334155]">{rec.entityId}</td>
                      <td className="px-3 py-2.5 text-right text-[#475569]">
                        {formatVND(rec.lockedForecastInflow, true)}
                      </td>
                      <td className="px-3 py-2.5 text-right font-semibold text-[#1577AA]">
                        {formatVND(rec.actualInflow, true)}
                      </td>
                      <td className="px-3 py-2.5 text-right text-[#475569]">
                        {formatVND(rec.lockedForecastOutflow, true)}
                      </td>
                      <td className="px-3 py-2.5 text-right font-semibold text-[#B91C1C]">
                        {formatVND(rec.actualOutflow, true)}
                      </td>
                      <td className="px-4 py-2.5 text-right font-semibold text-[#232B78]">
                        {onTimePct}%
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Cầu nối số dư & Cấu hình số dư đầu dự phòng (thu gọn chi tiết khi sổ quỹ hợp lệ — P3.4) */}
      <section className="bg-white rounded-xl border border-[#DCE2F2] px-4 sm:px-5 py-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#E6EBF7]">
          <div>
            <h2 className="text-sm font-semibold text-[#232B78]">
              Cầu nối số dư đầu kỳ Tuần 1 tại {formatDateVN(cutoffDateISO)}
            </h2>
            <p className="text-xs text-[#475569] mt-0.5">
              Mỗi tài khoản ngân hàng cộng biến động từ đúng ngày số dư đầu kỳ riêng tới ngày chốt trước khi hợp nhất; chuyển nội bộ khớp cặp tự loại trừ.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => setShowAccountBreakdown((v) => !v)}
              aria-expanded={showAccountBreakdown}
              className="min-h-[38px] text-xs font-medium text-[#232B78] hover:text-[#1577AA] inline-flex items-center gap-1 cursor-pointer"
            >
              {showAccountBreakdown
                ? 'Thu gọn từng tài khoản'
                : `Xem từng tài khoản (${cashBridge.accountBalances.length} TK)`}
              {showAccountBreakdown ? (
                <ChevronUp className="w-3.5 h-3.5" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" />
              )}
            </button>
            <button
              type="button"
              onClick={() => setShowOpeningFallback((v) => !v)}
              aria-expanded={showOpeningFallback}
              className="min-h-[38px] text-xs font-medium text-[#475569] hover:text-[#232B78] inline-flex items-center gap-1 cursor-pointer"
            >
              {showOpeningFallback ? 'Ẩn cấu hình dự phòng' : 'Số dư đầu dự phòng'}
              {showOpeningFallback ? (
                <ChevronUp className="w-3.5 h-3.5" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" />
              )}
            </button>
            <button
              type="button"
              onClick={() =>
                openArchiveView({
                  subTab: 'reconciliation',
                  returnContext: {
                    fromTab: 'forecast',
                    fromLabel: 'Dự báo 13 tuần',
                    note: 'Đang đối chiếu sao kê từ Cầu nối số dư của Dự báo 13 tuần.',
                  },
                })
              }
              className="min-h-[38px] text-xs font-medium text-[#1577AA] hover:underline inline-flex items-center gap-1 cursor-pointer"
            >
              Đối chiếu sao kê
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-3 text-xs font-mono tabular-nums">
          <div className="p-2.5 rounded-lg bg-[#F7F9FC] border border-[#E6EBF7]">
            <p className="font-sans text-[11px] text-[#475569]">Tổng số dư đầu các TK</p>
            <p className="mt-1 font-semibold text-[#232B78]">
              {formatVND(cashBridge.forecastBaseOpening, true)}
            </p>
          </div>
          <div className="p-2.5 rounded-lg bg-[#F7F9FC] border border-[#E6EBF7]">
            <p className="font-sans text-[11px] text-[#475569]">Hoạt động thuần</p>
            <p
              className={`mt-1 font-semibold ${
                cashBridge.operatingNetInWindow >= 0 ? 'text-[#1577AA]' : 'text-[#B91C1C]'
              }`}
            >
              {cashBridge.operatingNetInWindow >= 0 ? '+' : ''}
              {formatVND(cashBridge.operatingNetInWindow, true)}
            </p>
          </div>
          <div className="p-2.5 rounded-lg bg-[#F7F9FC] border border-[#E6EBF7]">
            <p className="font-sans text-[11px] text-[#475569]">Dòng tiền khác / ĐT</p>
            <p
              className={`mt-1 font-semibold ${
                cashBridge.otherFinanceNetInWindow >= 0 ? 'text-[#232B78]' : 'text-[#B91C1C]'
              }`}
            >
              {cashBridge.otherFinanceNetInWindow >= 0 ? '+' : ''}
              {formatVND(cashBridge.otherFinanceNetInWindow, true)}
            </p>
          </div>
          <div className="p-2.5 rounded-lg bg-[#F7F9FC] border border-[#E6EBF7]">
            <p className="font-sans text-[11px] text-[#475569]">CNB đã khớp (loại trừ)</p>
            <p className="mt-1 font-semibold text-[#1577AA]">
              0 ₫{' '}
              <span className="font-normal text-[11px] text-[#475569]">
                ({formatVND(cashBridge.eliminatedMatchedInternalVolume, true)})
              </span>
            </p>
          </div>
          <div className="p-2.5 rounded-lg bg-[#F7F9FC] border border-[#E6EBF7]">
            <p className="font-sans text-[11px] text-[#475569]">Ngoại lệ CNB / Đang chuyển</p>
            <p
              className={`mt-1 font-semibold ${
                cashBridge.internalExceptionNetInWindow === 0 ? 'text-[#475569]' : 'text-[#7C3F12]'
              }`}
            >
              {cashBridge.internalExceptionNetInWindow > 0 ? '+' : ''}
              {formatVND(cashBridge.internalExceptionNetInWindow, true)}
            </p>
          </div>
          <div className="p-2.5 rounded-lg bg-[#EDF7FD] border border-[#1577AA]/30">
            <p className="font-sans text-[11px] text-[#1577AA] font-medium">= Đầu Tuần 1 dự báo</p>
            <p className="mt-1 font-semibold text-[#232B78]">
              {formatVND(cashBridge.reconciledForecastOpeningCash, true)}
            </p>
          </div>
        </div>

        {/* Bảng chi tiết từng tài khoản theo ngày số dư đầu riêng */}
        {showAccountBreakdown && cashBridge.accountBalances.length > 0 && (
          <div className="pt-3 border-t border-[#E6EBF7] overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-[#334155] border-b border-[#E6EBF7]">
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
                      <span className="font-mono font-semibold text-[#232B78]">{acc.accountCode}</span>
                      <span className="ml-2 text-[#475569]">{acc.bankName}</span>
                    </td>
                    <td className="py-2 px-3 font-sans text-[#334155]">{acc.entityId}</td>
                    <td className="py-2 px-3 text-[#232B78]">{formatDateVN(acc.openingBalanceDate)}</td>
                    <td className="py-2 px-3 text-right text-[#334155]">
                      {formatVND(acc.openingBalance, true)}
                    </td>
                    <td
                      className={`py-2 px-3 text-right ${
                        acc.netActivityToCutoff >= 0 ? 'text-[#1577AA]' : 'text-[#B91C1C]'
                      }`}
                    >
                      {acc.netActivityToCutoff >= 0 ? '+' : ''}
                      {formatVND(acc.netActivityToCutoff, true)}
                    </td>
                    <td className="py-2 pl-3 text-right font-semibold text-[#232B78]">
                      {formatVND(acc.closingBalanceAtCutoff, true)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Cấu hình số dư đầu dự phòng (chỉ dùng khi chưa có sổ quỹ) */}
        {showOpeningFallback && (
          <div className="pt-3 border-t border-[#E6EBF7] space-y-3">
            <div>
              <h3 className="text-xs font-semibold text-[#232B78]">
                Số dư đầu dự phòng (chỉ áp dụng khi chưa có tài khoản trong sổ quỹ)
              </h3>
              <p className="text-xs text-[#475569] mt-0.5">
                Khi sổ quỹ đã có tài khoản và ngày số dư đầu kỳ riêng, hệ thống tự ưu tiên số dư theo từng tài khoản.
              </p>
            </div>
            {isSingleEntity ? (
              <p className="text-xs text-[#475569] leading-relaxed">
                Đang lọc riêng pháp nhân <strong>{selectedEntity?.shortName}</strong>. Số dư đầu kỳ tự động lấy từ đúng ngày số dư đầu của từng tài khoản thuộc pháp nhân này.
              </p>
            ) : (
              <form onSubmit={handleSaveOpeningBalance} className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end text-xs">
                {(formError || formSuccess) && (
                  <div className="sm:col-span-3">
                    {formError && (
                      <p className="p-2.5 rounded-lg bg-[#FEF2F2] text-[#B91C1C]">{formError}</p>
                    )}
                    {formSuccess && (
                      <p className="p-2.5 rounded-lg bg-[#EDF7FD] text-[#1577AA]">{formSuccess}</p>
                    )}
                  </div>
                )}
                <div>
                  <label htmlFor="fallback-opening-date" className="block font-medium text-[#1F2937] mb-1">
                    Ngày số dư đầu mặc định
                  </label>
                  <input
                    id="fallback-opening-date"
                    type="text"
                    disabled={!canEditOpening}
                    value={openingDateInput}
                    onChange={(e) => setOpeningDateInput(e.target.value)}
                    className="w-full min-h-[38px] px-3 py-2 border border-[#DCE2F2] rounded-[7px] font-mono disabled:bg-[#F7F9FC] focus:outline-none focus:border-[#1577AA]"
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <label htmlFor="fallback-opening-amount" className="font-medium text-[#1F2937]">
                      Số dư đầu dự phòng (VND)
                    </label>
                    {canEditOpening && (
                      <button
                        type="button"
                        onClick={handleFillFromCashbook}
                        className="text-[#1577AA] hover:underline font-medium cursor-pointer"
                      >
                        Điền từ sổ quỹ ({formatVND(cashbookOpeningTotal, true)})
                      </button>
                    )}
                  </div>
                  <input
                    id="fallback-opening-amount"
                    type="text"
                    disabled={!canEditOpening}
                    value={openingAmountInput}
                    onChange={(e) => setOpeningAmountInput(e.target.value)}
                    className="w-full min-h-[38px] px-3 py-2 border border-[#DCE2F2] rounded-[7px] font-mono disabled:bg-[#F7F9FC] focus:outline-none focus:border-[#1577AA]"
                  />
                </div>
                {canEditOpening && (
                  <button
                    type="submit"
                    disabled={saving}
                    className="min-h-[38px] inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-[7px] bg-[#232B78] hover:bg-[#2D3791] text-white font-medium disabled:opacity-60 cursor-pointer"
                  >
                    <Save className="w-3.5 h-3.5" />
                    {saving ? 'Đang lưu...' : 'Lưu cấu hình dự phòng'}
                  </button>
                )}
              </form>
            )}
          </div>
        )}
      </section>

      {/* Modal đánh giá khoản quá hạn trực tiếp (3 trường hợp) */}
      {editingOverdue && (
        <div
          className="fixed inset-0 z-50 bg-[#232B78]/50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label={`Đánh giá khoản quá hạn ${editingOverdue.contractCode}`}
          onClick={() => setEditingOverdue(null)}
        >
          <div
            ref={overdueModalRef}
            tabIndex={-1}
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-xl border border-[#DCE2F2] w-full max-w-lg max-h-[92vh] overflow-y-auto shadow-xl focus:outline-none"
          >
            <div className="px-5 py-4 bg-[#232B78] text-white flex items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold">
                  Đánh giá khoản quá hạn — {editingOverdue.contractCode} ({editingOverdue.installmentCode})
                </h3>
                <p className="text-xs text-[#DCE4FA] mt-0.5">
                  {editingOverdue.counterparty} · Còn nợ gốc:{' '}
                  <span className="font-mono font-semibold text-[#F6C89F]">
                    {formatVND(editingOverdue.remainingAmount)}
                  </span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingOverdue(null)}
                className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-lg hover:bg-white/10 text-[#DCE4FA] hover:text-white cursor-pointer shrink-0"
                aria-label="Đóng hộp thoại đánh giá khoản quá hạn"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveOverdueEval} className="p-5 space-y-4 text-xs">
              {evalError && (
                <p className="p-2.5 rounded-lg bg-[#FEF2F2] text-[#B91C1C] border border-[#DC2626]/20">
                  {evalError}
                </p>
              )}

              <fieldset className="space-y-2">
                <legend className="block font-semibold text-[#232B78] mb-1">
                  Chọn phương án đánh giá thu hồi (lưu vào hệ thống)
                </legend>
                {(['full_collection', 'discounted_settlement', 'written_off'] as OverdueOutcomeType[]).map(
                  (option) => {
                    const meta = OVERDUE_OUTCOME_META[option];
                    const selected = evalOutcome === option;
                    return (
                      <button
                        key={option}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => setEvalOutcome(option)}
                        className={`w-full text-left p-3 rounded-lg border transition-colors cursor-pointer ${
                          selected
                            ? 'border-[#1577AA] bg-[#EDF7FD]/70'
                            : 'border-[#DCE2F2] bg-white hover:bg-[#F7F9FC]'
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-semibold text-[#232B78]">{meta.label}</span>
                          {selected && <CheckCircle2 className="w-4 h-4 text-[#1577AA]" />}
                        </div>
                        <p className="text-xs text-[#475569] mt-0.5">{meta.description}</p>
                      </button>
                    );
                  },
                )}
              </fieldset>

              {evalOutcome === 'discounted_settlement' && (
                <div>
                  <label htmlFor="overdue-eval-discount" className="block font-medium text-[#1F2937] mb-1">
                    Tỷ lệ giảm nợ X% để thu tiền (1% – 99%)
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      id="overdue-eval-discount"
                      type="number"
                      min={1}
                      max={99}
                      step={1}
                      value={evalDiscountPct}
                      onChange={(e) => setEvalDiscountPct(e.target.value)}
                      className="w-28 min-h-[38px] px-3 py-2 border border-[#DCE2F2] rounded-[7px] font-mono focus:outline-none focus:border-[#1577AA]"
                    />
                    <span className="text-[#475569]">% giảm nợ</span>
                  </div>
                </div>
              )}

              {evalOutcome !== 'written_off' && (
                <div>
                  <label htmlFor="overdue-eval-date" className="block font-medium text-[#1F2937] mb-1">
                    Ngày dự kiến thu cập nhật (để trống nếu chưa chốt ngày)
                  </label>
                  <input
                    id="overdue-eval-date"
                    type="date"
                    value={evalExpectedDate}
                    onChange={(e) => setEvalExpectedDate(e.target.value)}
                    className="w-full min-h-[38px] px-3 py-2 border border-[#DCE2F2] rounded-[7px] font-mono focus:outline-none focus:border-[#1577AA]"
                  />
                  <p className="text-xs text-[#475569] mt-1">
                    Nếu để trống ngày dự kiến thu, khoản này sẽ được tách sang danh sách "Chưa có ngày dự báo" thay vì ép vào Tuần 1.
                  </p>
                </div>
              )}

              {/* Tóm tắt tác động dòng tiền */}
              <div className="p-3 rounded-lg bg-[#F7F9FC] border border-[#E6EBF7] space-y-1.5">
                <div className="flex items-center justify-between font-mono tabular-nums">
                  <div>
                    <span className="font-sans text-xs text-[#475569] block">Dự kiến thu hồi</span>
                    <span className="text-sm font-semibold text-[#1577AA]">
                      {formatVND(modalPreviewNet.expectedCash)}
                    </span>
                  </div>
                  <div className="text-right">
                    <span className="font-sans text-xs text-[#475569] block">Giảm nợ / mất (dự kiến)</span>
                    <span className="text-sm font-semibold text-[#B91C1C]">
                      {formatVND(modalPreviewNet.discountLoss)}
                    </span>
                  </div>
                </div>
                <p className="text-[11px] text-[#475569]">
                  Đánh giá dự kiến phục vụ dự báo dòng tiền, không phải bút toán hạch toán tổn thất kế toán.
                </p>
              </div>

              <div>
                <label htmlFor="overdue-eval-note" className="block font-medium text-[#1F2937] mb-1">
                  Ghi chú tình trạng làm việc với khách hàng
                </label>
                <textarea
                  id="overdue-eval-note"
                  rows={2}
                  value={evalNote}
                  onChange={(e) => setEvalNote(e.target.value)}
                  placeholder="VD: Đã chốt công văn giảm 5% công nợ, khách hẹn chuyển khoản ngày 24/12..."
                  className="w-full px-3 py-2 border border-[#DCE2F2] rounded-[7px] focus:outline-none focus:border-[#1577AA]"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#E6EBF7]">
                {editingOverdue.assessment ? (
                  <button
                    type="button"
                    disabled={savingEval}
                    onClick={() => handleResetOverdueEval(editingOverdue.assessment!.id)}
                    className="min-h-[38px] text-[#B91C1C] hover:underline font-medium cursor-pointer"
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
                    className="min-h-[40px] px-3.5 py-2 rounded-[7px] border border-[#DCE2F2] text-[#334155] hover:bg-[#F7F9FC] font-medium cursor-pointer"
                  >
                    Hủy
                  </button>
                  <button
                    type="submit"
                    disabled={savingEval}
                    className="min-h-[40px] px-4 py-2 rounded-[7px] bg-[#232B78] hover:bg-[#2D3791] text-white font-medium inline-flex items-center gap-1.5 disabled:opacity-60 cursor-pointer"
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
