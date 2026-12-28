import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  RefreshCw,
  ShieldCheck,
  TrendingDown,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Legend,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  Button,
  KNA_CHART_COLORS,
  KNA_CHART_GRID_PROPS,
  KNA_CHART_SERIES_PALETTE,
  KNA_CHART_TOOLTIP_CONTENT_STYLE,
  KNA_CHART_XAXIS_TICK,
  KNA_CHART_YAXIS_TICK,
  PageHeader,
  SegmentedTabs,
} from '../design-system/index.ts';
import {
  BudgetApObligationsWidget,
  LiquiditySharedFundWidget,
  ThreeScenarioIdleCashWidget,
  ThreeWayReconFvaWidget,
} from '../components/CfoMasterWidgets.tsx';
import { DataCompletenessBanner } from '../components/DataCompletenessBanner.tsx';
import {
  DashboardKpiDrilldownDrawer,
  type DashboardActionItem,
  type DashboardDrilldownKind,
} from '../components/DashboardKpiDrilldownDrawer.tsx';
import { InfoTooltip } from '../components/InfoTooltip.tsx';
import {
  DashboardSkeleton,
  EmptyStateCard,
  InlineErrorCard,
} from '../components/SystemStateBlocks.tsx';
import { useFinance } from '../context/FinanceContext.tsx';
import { DEMO_MONTHLY_BCTC } from '../domain/demoData.ts';
import { computeExecutiveFinancialOverview } from '../domain/financialOverview.ts';
import {
  addDaysISO,
  analyzeReceiptAllocations,
  buildOverdueAssessmentKey,
  compute13WeekForecast,
  computeCashBalanceBridge,
  computeContractSummary,
  computeExpenseMetrics,
  findLowest13WeekBalance,
  formatDateVN,
  formatVND,
  isActiveRecord,
} from '../domain/engine.ts';
import { formatLiquidityMetricValue } from '../domain/liquidityMetrics.ts';
import { isSoleSystemAdmin } from '../domain/projectManagement.ts';
import type { ForecastScenarioPreset } from '../domain/types.ts';

type DisplayUnit = 'million' | 'billion' | 'vnd';
type DeepAnalysisTab =
  | 'liquidity_fund'
  | 'three_scenarios'
  | 'budget_ap'
  | 'three_way_recon';

function formatMoneyUnit(value: number | null, unit: DisplayUnit, signed = false): string {
  if (value === null || !Number.isFinite(value)) return 'Chưa đủ dữ liệu';
  const sign = value < 0 ? '-' : signed && value > 0 ? '+' : '';
  const abs = Math.abs(value);
  if (unit === 'billion') {
    return `${sign}${(abs / 1_000_000_000).toLocaleString('vi-VN', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })} tỷ`;
  }
  if (unit === 'million') {
    return `${sign}${(abs / 1_000_000).toLocaleString('vi-VN', {
      maximumFractionDigits: abs >= 100_000_000 ? 0 : 1,
    })} tr`;
  }
  return `${sign}${Math.round(abs).toLocaleString('vi-VN')} đ`;
}

function formatAxisByUnit(value: number, unit: DisplayUnit): string {
  if (!Number.isFinite(value)) return '0';
  if (unit === 'billion') return `${(value / 1_000_000_000).toFixed(1)} tỷ`;
  if (unit === 'million') return `${Math.round(value / 1_000_000)} tr`;
  if (Math.abs(value) >= 1_000_000_000) return `${(value / 1_000_000_000).toFixed(1)} tỷ`;
  if (Math.abs(value) >= 1_000_000) return `${Math.round(value / 1_000_000)} tr`;
  return `${Math.round(value)}`;
}

export default function DashboardView() {
  const {
    workspace,
    mode,
    currentUser,
    contracts,
    expenses,
    bankAccounts,
    bankStatementCheckpoints,
    transactions,
    receiptAllocations,
    investments,
    investmentCashflows,
    overdueAssessments,
    entityFilter,
    setEntityFilter,
    cutoffDateISO,
    openArchiveView,
    openForecastOverdueEvaluation,
    setActiveTab,
    isSyncingSheet,
    isLoadingLedgers,
    lastSyncError,
    syncLiveGoogleSheetNow,
    nineTabBundle,
    isSyncingNineTab,
    syncNineTabFinancialOverviewNow,
    resetCutoffDate,
    cfoAnalytics,
    cfoSafetyBufferAmount,
    setCfoSafetyBufferAmount,
    idleCashPolicy,
    updateIdleCashPolicy,
    projectForecastInputs,
    reconciliationOverrides,
    activeV22Member,
    openReconciliationModal,
  } = useFinance();

  const isRootAdmin = isSoleSystemAdmin(activeV22Member);

  // V3.0 Section 9: Một Dashboard tài chính thống nhất cho CFO (đã bỏ bộ chuyển đổi Hợp nhất / CFO / CEO)
  const [unit, setUnit] = useState<DisplayUnit>('million');
  const [scenario, setScenario] = useState<ForecastScenarioPreset>('base');
  const [drilldownKind, setDrilldownKind] = useState<DashboardDrilldownKind | null>(null);
  const [selectedWeekIndex, setSelectedWeekIndex] = useState<number | null>(null);
  const [deepAnalysisOpen, setDeepAnalysisOpen] = useState(false);
  const [deepAnalysisTab, setDeepAnalysisTab] = useState<DeepAnalysisTab>('liquidity_fund');
  const [showWaterfallDetail, setShowWaterfallDetail] = useState(false);

  const selectedEntity = workspace.entities.find((e) => e.id === entityFilter);
  const entityLabel = selectedEntity ? selectedEntity.name : 'Hợp nhất toàn hệ thống KNA Group';

  // Dữ liệu đang hiệu lực theo pháp nhân đang lọc
  const scopedContracts = useMemo(
    () =>
      contracts.filter(
        (c) => isActiveRecord(c) && (entityFilter === 'ALL' || c.entityId === entityFilter),
      ),
    [contracts, entityFilter],
  );

  const scopedExpenses = useMemo(
    () =>
      expenses.filter(
        (e) => isActiveRecord(e) && (entityFilter === 'ALL' || e.entityId === entityFilter),
      ),
    [expenses, entityFilter],
  );

  const scopedInvestments = useMemo(
    () =>
      investments.filter(
        (i) => isActiveRecord(i) && (entityFilter === 'ALL' || i.entityId === entityFilter),
      ),
    [investments, entityFilter],
  );

  const scopedAllocationAnalysis = useMemo(
    () =>
      analyzeReceiptAllocations({
        transactions,
        allocations: receiptAllocations,
        contracts,
        entityFilter,
        asOfDateISO: cutoffDateISO,
      }),
    [transactions, receiptAllocations, contracts, entityFilter, cutoffDateISO],
  );

  const contractSummaries = useMemo(
    () =>
      scopedContracts.map((c) =>
        computeContractSummary(
          c,
          transactions,
          cutoffDateISO,
          receiptAllocations,
          scopedAllocationAnalysis,
          { reconciliationOverrides },
        ),
      ),
    [
      scopedContracts,
      transactions,
      cutoffDateISO,
      receiptAllocations,
      scopedAllocationAnalysis,
      reconciliationOverrides,
    ],
  );

  // Dự báo 13 tuần theo kịch bản đang chọn (Cơ sở / Thận trọng / Tích cực)
  const forecast = useMemo(
    () =>
      compute13WeekForecast({
        openingBalanceAmount: workspace.openingBalanceAmount,
        openingBalanceDate: workspace.openingBalanceDate,
        startDateISO: cutoffDateISO,
        cutoffDateISO,
        entityFilter,
        contracts: scopedContracts,
        expenses: scopedExpenses,
        transactions,
        receiptAllocations,
        allocationAnalysis: scopedAllocationAnalysis,
        bankAccounts,
        investments: scopedInvestments,
        investmentCashflows,
        overdueAssessments,
        referenceDateISO: cutoffDateISO,
        projectCollectionSchedules: projectForecastInputs,
        reconciliationOverrides,
        scenario: { preset: scenario },
      }),
    [
      workspace.openingBalanceAmount,
      workspace.openingBalanceDate,
      cutoffDateISO,
      entityFilter,
      scopedContracts,
      scopedExpenses,
      transactions,
      receiptAllocations,
      scopedAllocationAnalysis,
      bankAccounts,
      scopedInvestments,
      investmentCashflows,
      overdueAssessments,
      projectForecastInputs,
      reconciliationOverrides,
      scenario,
    ],
  );

  const cashBridge = useMemo(
    () =>
      computeCashBalanceBridge({
        referenceDateISO: cutoffDateISO,
        openingBalanceDate: workspace.openingBalanceDate,
        openingBalanceAmount: workspace.openingBalanceAmount,
        entityFilter,
        bankAccounts,
        transactions,
      }),
    [
      cutoffDateISO,
      workspace.openingBalanceDate,
      workspace.openingBalanceAmount,
      entityFilter,
      bankAccounts,
      transactions,
    ],
  );

  // Cầu dòng tiền Waterfall chuẩn hóa (chống cộng trùng quỹ)
  const executiveOverview = useMemo(
    () =>
      computeExecutiveFinancialOverview({
        mode,
        user: currentUser,
        entities: workspace.entities,
        entityFilter,
        referenceDateISO: cutoffDateISO,
        selectedMonthKey: cutoffDateISO.slice(0, 7),
        selectedRange: '6m',
        selectedDimension: 'service_group',
        selectedScenario: scenario,
        nineTabBundle: mode === 'live' ? nineTabBundle : null,
        contracts,
        expenses,
        bankAccounts,
        bankStatementCheckpoints,
        transactions,
        receiptAllocations,
        investments,
        cfoAnalytics,
        cfoSafetyBufferAmount: cfoSafetyBufferAmount ?? 0,
        monthlyBctcRecords: mode === 'demo' ? DEMO_MONTHLY_BCTC : [],
      }),
    [
      mode,
      currentUser,
      workspace.entities,
      entityFilter,
      cutoffDateISO,
      scenario,
      nineTabBundle,
      contracts,
      expenses,
      bankAccounts,
      bankStatementCheckpoints,
      transactions,
      receiptAllocations,
      investments,
      cfoAnalytics,
      cfoSafetyBufferAmount,
    ],
  );

  const lowestPoint = useMemo(() => findLowest13WeekBalance(forecast.buckets), [forecast.buckets]);
  const lowestBucket = useMemo(
    () =>
      lowestPoint
        ? forecast.buckets.find((b) => b.weekIndex === lowestPoint.weekIndex) ?? null
        : null,
    [forecast.buckets, lowestPoint],
  );
  const selectedChartBucket = useMemo(
    () =>
      selectedWeekIndex !== null
        ? forecast.buckets.find((b) => b.weekIndex === selectedWeekIndex) ?? null
        : null,
    [forecast.buckets, selectedWeekIndex],
  );

  // Tầng 2 KPI #4: Phải chi 7 ngày tới (chỉ tính khoản chưa thanh toán đến hạn trong [ngày chốt, +7 ngày])
  const payableNext7Days = useMemo(() => {
    const horizon7 = addDaysISO(cutoffDateISO, 7);
    let due7Amount = 0;
    let due7Count = 0;
    let overdueApAmount = 0;
    let overdueApCount = 0;

    for (const exp of scopedExpenses) {
      if (exp.status === 'rejected') continue;
      const m = computeExpenseMetrics(exp, cutoffDateISO);
      if (m.remainingExpected <= 0) continue;
      if (m.isOverdue) {
        overdueApAmount += m.remainingExpected;
        overdueApCount += 1;
      } else if (exp.dueDate && exp.dueDate >= cutoffDateISO && exp.dueDate <= horizon7) {
        due7Amount += m.remainingExpected;
        due7Count += 1;
      }
    }
    return { due7Amount, due7Count, overdueApAmount, overdueApCount, horizon7 };
  }, [scopedExpenses, cutoffDateISO]);

  // Danh sách việc cần xử lý ưu tiên (bấm vào mở đúng nghiệp vụ)
  const actionItems = useMemo<DashboardActionItem[]>(() => {
    const items: DashboardActionItem[] = [];

    for (const s of contractSummaries) {
      if (s.isOverdue) {
        const overdueInsts = s.installmentStates.filter((i) => i.isOverdue && i.remaining > 0);
        const overdueAmt = overdueInsts.reduce((acc, i) => acc + i.remaining, 0);
        const firstOverdueInst = overdueInsts[0];
        items.push({
          id: `hd-od-${s.contract.id}`,
          severity: 'high',
          code: s.contract.code,
          entityId: s.contract.entityId,
          title: `Quá hạn thu — ${s.contract.counterparty}`,
          detail: `Mốc quá hạn sớm nhất: ${formatDateVN(s.nextOpenDueDate)}`,
          amount: overdueAmt,
          owner: s.contract.owner || undefined,
          assessmentKey: firstOverdueInst
            ? buildOverdueAssessmentKey(s.contract.id, firstOverdueInst.code)
            : undefined,
          targetTab: 'contracts',
          sheetTabKey: 'contracts',
          actionLabel: 'Đánh giá thu hồi',
          allowForecastEval: true,
        });
      }
      for (const w of s.unmatchedWarnings) {
        items.push({
          id: `um-${w.allocationId || w.transactionId}`,
          severity: 'high',
          code: s.contract.code,
          entityId: s.contract.entityId,
          title: `Sai mã đợt (${w.installmentCode}) chờ đối soát`,
          detail: `Chứng từ ngày ${formatDateVN(w.date)} chưa khớp lịch đợt hợp đồng`,
          amount: w.amount,
          targetTab: 'receipts',
          sheetTabKey: 'receipts',
          actionLabel: 'Đối soát phân bổ',
          reconcileContractId: s.contract.id,
          reconcileSourceId: w.allocationId || w.transactionId,
        });
      }
      if (s.hasUnscheduledBalance) {
        const unschedAmt = s.installmentStates
          .filter((i) => i.remaining > 0 && !i.dueDate)
          .reduce((acc, i) => acc + i.remaining, 0);
        items.push({
          id: `hd-nodate-${s.contract.id}`,
          severity: 'medium',
          code: s.contract.code,
          entityId: s.contract.entityId,
          title: `Thiếu ngày dự kiến thu — ${s.contract.counterparty}`,
          detail: 'Chưa thể phân bổ vào dự báo 13 tuần tới',
          amount: unschedAmt,
          owner: s.contract.owner || undefined,
          targetTab: 'contracts',
          sheetTabKey: 'contracts',
          actionLabel: 'Bổ sung ngày thu',
        });
      }
    }

    for (const exp of scopedExpenses) {
      if (exp.status === 'rejected') continue;
      const m = computeExpenseMetrics(exp, cutoffDateISO);
      if (m.isOverdue) {
        items.push({
          id: `exp-od-${exp.id}`,
          severity: 'high',
          code: exp.code,
          entityId: exp.entityId,
          title: `Khoản chi quá hạn — ${exp.vendor}`,
          detail: `Hạn thanh toán ${formatDateVN(exp.dueDate)} · ${
            exp.planType === 'unplanned' ? 'Ngoài kế hoạch' : 'Trong kế hoạch'
          }`,
          amount: m.remainingExpected,
          targetTab: 'expenses',
          sheetTabKey: 'expenses',
          actionLabel: 'Mở khoản chi',
        });
      }
    }

    for (const ov of scopedAllocationAnalysis.overAllocatedTransactions) {
      const refCode = ov.transaction.statementCode || ov.transaction.knaRowId || ov.transaction.id;
      items.push({
        id: `alloc-over-${ov.transaction.id}`,
        severity: 'high',
        code: refCode,
        entityId: ov.transaction.entityId,
        title: `Phân bổ vượt mức giao dịch (${formatDateVN(ov.transaction.date)})`,
        detail: `Gốc ${formatVND(ov.transaction.amount, true)} · Khai báo ${formatVND(
          ov.totalDeclaredAllocated,
          true,
        )}`,
        amount: ov.blockedExcessAmount,
        targetTab: 'receipts',
        sheetTabKey: 'receipts',
        actionLabel: 'Chỉnh phân bổ',
      });
    }

    for (const un of scopedAllocationAnalysis.unmatchedAllocations) {
      if (un.status === 'invalid_installment') continue;
      const refCode =
        un.allocation.contractCode ||
        un.allocation.statementCode ||
        un.allocation.knaRowId ||
        un.allocation.id;
      items.push({
        id: `alloc-unmatched-${un.allocation.id}`,
        severity: 'high',
        code: refCode,
        entityId: un.allocation.entityId,
        title: 'Tiền thực nhận chưa ghép sao kê',
        detail: un.reasonMessage || 'Thiếu liên kết tới sổ Giao dịch thu chi',
        amount: un.allocation.allocatedAmount,
        targetTab: 'receipts',
        sheetTabKey: 'receipts',
        actionLabel: 'Ghép chứng từ',
      });
    }

    for (const ua of scopedAllocationAnalysis.unallocatedOperatingTransactions) {
      const refCode = ua.transaction.statementCode || ua.transaction.knaRowId || ua.transaction.id;
      items.push({
        id: `tx-unalloc-${ua.transaction.id}`,
        severity: 'medium',
        code: refCode,
        entityId: ua.transaction.entityId,
        title: 'Tiền về tài khoản chưa gắn hợp đồng',
        detail: `${ua.transaction.description} · ${formatDateVN(ua.transaction.date)}`,
        amount: ua.unallocatedAmount,
        targetTab: 'receipts',
        sheetTabKey: 'receipts',
        actionLabel: 'Phân bổ vào HĐ',
      });
    }

    return items.sort((a, b) =>
      a.severity === b.severity ? b.amount - a.amount : a.severity === 'high' ? -1 : 1,
    );
  }, [contractSummaries, scopedExpenses, scopedAllocationAnalysis, cutoffDateISO]);

  // Dữ liệu biểu đồ 13 tuần (Tầng 3 trái)
  const forecastChartData = useMemo(
    () =>
      forecast.buckets.map((b) => ({
        weekIndex: b.weekIndex,
        label: `T${b.weekIndex}`,
        fullLabel: `${b.label} (${formatDateVN(b.startDate)} – ${formatDateVN(b.endDate)})`,
        inflow: Math.round(b.forecastInflow),
        outflow: Math.round(b.forecastOutflow),
        closingBalance: Math.round(b.closingBalance),
        isLowest: lowestPoint?.weekIndex === b.weekIndex,
      })),
    [forecast.buckets, lowestPoint],
  );

  // Dữ liệu Waterfall dòng tiền (Tầng 4 trái)
  const waterfallData = useMemo(
    () =>
      executiveOverview.cashFlowBridge.steps.map((s) => ({
        id: s.id,
        label: s.label,
        amount: s.amount,
        base: s.base,
        delta: s.delta,
        tone: s.tone,
        detail: s.detail,
      })),
    [executiveOverview.cashFlowBridge.steps],
  );

  // Dữ liệu Tuổi công nợ AR Aging (Tầng 4 phải)
  const arAgingSummary = cfoAnalytics.contracts.arAging;
  const overdueInstallmentCount = useMemo(
    () =>
      arAgingSummary.buckets
        .filter((b) => b.key !== 'current')
        .reduce((sum, b) => sum + b.count, 0),
    [arAgingSummary.buckets],
  );
  const arAgingData = useMemo(
    () =>
      arAgingSummary.buckets.map((b, idx) => ({
        key: b.key,
        label: b.label,
        amount: b.amount,
        count: b.count,
        color:
          idx === 0
            ? KNA_CHART_SERIES_PALETTE[1]
            : idx === 1
              ? KNA_CHART_SERIES_PALETTE[2]
              : idx === 2
                ? '#D97706'
                : '#DC2626',
      })),
    [arAgingSummary.buckets],
  );

  const handleOpenPriorityAction = (item: DashboardActionItem) => {
    if (isRootAdmin && item.reconcileContractId) {
      openReconciliationModal({
        contractId: item.reconcileContractId,
        sourceRecordId: item.reconcileSourceId,
      });
      return;
    }
    if (item.allowForecastEval && item.assessmentKey) {
      openForecastOverdueEvaluation(item.assessmentKey, {
        fromTab: 'dashboard',
        fromLabel: 'Tổng quan tài chính',
        note: item.title,
      });
      return;
    }
    openArchiveView({
      subTab: item.targetTab,
      search: item.code,
      returnContext: {
        fromTab: 'dashboard',
        fromLabel: 'Tổng quan tài chính',
        note: item.title,
      },
    });
  };

  if (isLoadingLedgers) {
    return <DashboardSkeleton />;
  }

  const hasAnyScopedData =
    scopedContracts.length > 0 ||
    scopedExpenses.length > 0 ||
    scopedInvestments.length > 0 ||
    cashBridge.accountBalances.length > 0;

  const standardizedLiq = cfoAnalytics.liquidity.standardized;
  const safetyBuffer = cfoSafetyBufferAmount ?? 0;
  const isLowestBelowBuffer =
    lowestPoint !== null && (lowestPoint.amount < 0 || lowestPoint.amount < safetyBuffer);
  const urgentCount = actionItems.filter((i) => i.severity === 'high').length;
  const isSyncBusy = isSyncingSheet || isSyncingNineTab;

  return (
    <div className="space-y-5 pb-8">
      {/* Tiêu đề trang thống nhất cho CFO — một hành động chính duy nhất */}
      <PageHeader
        title="Tổng quan tài chính"
        meta={
          <span className="text-sm text-[#475569]">
            Điều hành thanh khoản, dòng tiền 13 tuần và rủi ro công nợ · {entityLabel}
          </span>
        }
        actions={
          <Button
            variant="primary"
            size="md"
            leftIcon={<RefreshCw className={`w-4 h-4 ${isSyncBusy ? 'animate-spin' : ''}`} />}
            disabled={isSyncBusy}
            onClick={() => {
              void syncLiveGoogleSheetNow(false, 'manual');
              void syncNineTabFinancialOverviewNow(false);
            }}
          >
            {isSyncBusy ? 'Đang đồng bộ...' : 'Đồng bộ dữ liệu'}
          </Button>
        }
      />

      {/* TẦNG 1: Phạm vi đang xem (đọc từ thanh điều khiển chung — không lặp bộ lọc), Đơn vị tiền và Trạng thái xác minh */}
      <section
        aria-label="Phạm vi dữ liệu và trạng thái xác minh"
        className="bg-white rounded-xl border border-[#DCE2F2] px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-sm min-w-0"
      >
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 min-w-0">
          <div className="inline-flex items-center gap-1.5 text-[#232B78] font-medium">
            <Calendar className="w-4 h-4 text-[#1577AA] shrink-0" aria-hidden="true" />
            <span>Ngày chốt:</span>
            <span className="font-mono tabular-nums font-semibold">{formatDateVN(cutoffDateISO)}</span>
          </div>

          <span className="hidden sm:inline text-[#CBD5E1]" aria-hidden="true">|</span>

          <div className="inline-flex items-center gap-1.5 text-[#475569] min-w-0">
            <span>Phạm vi:</span>
            <span className="font-semibold text-[#232B78] truncate">
              {selectedEntity ? selectedEntity.shortName : 'Hợp nhất KNA Group'}
            </span>
          </div>

          <span className="hidden sm:inline text-[#CBD5E1]" aria-hidden="true">|</span>

          <div className="inline-flex items-center gap-1.5">
            <span className="text-[#475569]">Đơn vị:</span>
            <SegmentedTabs
              ariaLabel="Chọn đơn vị hiển thị tiền tệ"
              value={unit}
              onChange={setUnit}
              items={[
                { id: 'million', label: 'Triệu đ' },
                { id: 'billion', label: 'Tỷ đ' },
                { id: 'vnd', label: 'VNĐ' },
              ]}
            />
          </div>
        </div>

        <div className="inline-flex items-center gap-2 text-sm">
          {standardizedLiq.verificationTier === 'verified' ? (
            <ShieldCheck className="w-4 h-4 text-[#15803D] shrink-0" aria-hidden="true" />
          ) : (
            <AlertTriangle className="w-4 h-4 text-[#B45309] shrink-0" aria-hidden="true" />
          )}
          <span
            className={
              standardizedLiq.verificationTier === 'verified'
                ? 'font-medium text-[#15803D]'
                : standardizedLiq.verificationTier === 'partial'
                  ? 'font-medium text-[#1577AA]'
                  : 'font-medium text-[#9A4A10]'
            }
          >
            {standardizedLiq.verificationStatusLabel}
          </span>
        </div>
      </section>

      {lastSyncError && (
        <InlineErrorCard
          message={lastSyncError}
          onRetry={() => syncLiveGoogleSheetNow(false, 'manual')}
          retryLabel="Đồng bộ lại"
          busy={isSyncingSheet}
        />
      )}

      {!hasAnyScopedData ? (
        <EmptyStateCard
          title="Không có dữ liệu phù hợp pháp nhân đang chọn"
          description="Pháp nhân bạn chọn hiện chưa có hợp đồng, khoản chi hoặc số dư tài khoản ngân hàng."
          actionLabel="Xem toàn hệ thống KNA Group"
          onAction={() => {
            setEntityFilter('ALL');
            resetCutoffDate();
          }}
        />
      ) : (
        <>
          {/* TẦNG 2: 4 KPI CỐT LÕI CHO CFO */}
          <section
            aria-label="4 chỉ số thanh khoản và nghĩa vụ trọng yếu"
            className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4"
          >
            {/* KPI 1: Tiền khả dụng */}
            <button
              type="button"
              onClick={() => setDrilldownKind('book_balance')}
              className="group bg-white rounded-xl border border-[#DCE2F2] hover:border-[#1577AA] p-5 text-left transition-colors cursor-pointer"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <span className="text-sm font-medium text-[#475569]">Tiền khả dụng</span>
                  <InfoTooltip
                    label="Giải thích Tiền khả dụng"
                    title="Tiền khả dụng (chuẩn A1)"
                    content="Số dư tiền có thể sử dụng ngay sau khi trừ tiền hạn chế. Tuyệt đối KHÔNG cộng giá trị NAV cổ phiếu hay danh mục đầu tư."
                  />
                </div>
                <ArrowUpRight className="w-4 h-4 text-[#94A3B8] group-hover:text-[#1577AA] shrink-0" />
              </div>
              <p className="mt-2 text-2xl font-bold font-mono tabular-nums text-[#232B78]">
                {standardizedLiq.primaryHeadlineValue !== null
                  ? formatMoneyUnit(standardizedLiq.primaryHeadlineValue, unit)
                  : formatLiquidityMetricValue(standardizedLiq.bookCashBalance, { compact: true })}
              </p>
              <p className="mt-1.5 text-xs text-[#475569] leading-snug">
                Sổ sách:{' '}
                <span className="font-mono tabular-nums font-medium text-[#111827]">
                  {formatMoneyUnit(standardizedLiq.bookCashBalance, unit)}
                </span>{' '}
                · Không gồm NAV đầu tư
              </p>
            </button>

            {/* KPI 2: Đáy tiền 13 tuần */}
            <button
              type="button"
              onClick={() => {
                setSelectedWeekIndex(null);
                setDrilldownKind('lowest_13w');
              }}
              className={`group rounded-xl border p-5 text-left transition-colors cursor-pointer ${
                isLowestBelowBuffer
                  ? 'bg-[#FEF2F2] border-[#DC2626]/40 hover:border-[#DC2626]'
                  : 'bg-white border-[#DCE2F2] hover:border-[#1577AA]'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <span className="text-sm font-medium text-[#475569]">Đáy tiền 13 tuần</span>
                  <InfoTooltip
                    label="Giải thích Đáy tiền 13 tuần"
                    title="Điểm số dư thấp nhất 13 tuần"
                    content="Mức số dư cuối tuần thấp nhất theo kịch bản đang chọn. So sánh trực tiếp với ngưỡng dự trữ an toàn để phát hiện sớm áp lực dòng tiền."
                  />
                </div>
                <ArrowUpRight className="w-4 h-4 text-[#94A3B8] group-hover:text-[#1577AA] shrink-0" />
              </div>
              <p
                className={`mt-2 text-2xl font-bold font-mono tabular-nums ${
                  lowestPoint && lowestPoint.amount < 0
                    ? 'text-[#DC2626]'
                    : isLowestBelowBuffer
                      ? 'text-[#9A4A10]'
                      : 'text-[#232B78]'
                }`}
              >
                {lowestPoint ? formatMoneyUnit(lowestPoint.amount, unit) : '—'}
              </p>
              <p className="mt-1.5 text-xs text-[#475569] leading-snug">
                {lowestPoint ? (
                  <>
                    Tại <strong className="text-[#232B78]">{lowestPoint.weekLabel}</strong> (
                    {formatDateVN(lowestPoint.startDate)})
                    {safetyBuffer > 0 && (
                      <> · Ngưỡng: {formatMoneyUnit(safetyBuffer, unit)}</>
                    )}
                  </>
                ) : (
                  'Chưa có dữ liệu 13 tuần'
                )}
              </p>
            </button>

            {/* KPI 3: Phải thu quá hạn */}
            <button
              type="button"
              onClick={() =>
                openArchiveView({
                  subTab: 'contracts',
                  returnContext: {
                    fromTab: 'dashboard',
                    fromLabel: 'Tổng quan tài chính',
                    note: 'Rà soát công nợ phải thu quá hạn',
                  },
                })
              }
              className={`group rounded-xl border p-5 text-left transition-colors cursor-pointer ${
                arAgingSummary.overdueAmount > 0
                  ? 'bg-[#FEF6EE] border-[#DF8B42]/45 hover:border-[#DF8B42]'
                  : 'bg-white border-[#DCE2F2] hover:border-[#1577AA]'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-medium text-[#475569]">Phải thu quá hạn</span>
                <ArrowUpRight className="w-4 h-4 text-[#94A3B8] group-hover:text-[#1577AA] shrink-0" />
              </div>
              <p
                className={`mt-2 text-2xl font-bold font-mono tabular-nums ${
                  arAgingSummary.overdueAmount > 0 ? 'text-[#9A4A10]' : 'text-[#15803D]'
                }`}
              >
                {formatMoneyUnit(arAgingSummary.overdueAmount, unit)}
              </p>
              <p className="mt-1.5 text-xs text-[#475569] leading-snug">
                {overdueInstallmentCount > 0
                  ? `${overdueInstallmentCount} đợt quá hạn · Tổng AR: ${formatMoneyUnit(arAgingSummary.totalConfirmedAr, unit)}`
                  : `Không có công nợ quá hạn · Tổng AR: ${formatMoneyUnit(arAgingSummary.totalConfirmedAr, unit)}`}
              </p>
            </button>

            {/* KPI 4: Phải chi 7 ngày tới */}
            <button
              type="button"
              onClick={() => setDrilldownKind('due_inflow_outflow')}
              className="group bg-white rounded-xl border border-[#DCE2F2] hover:border-[#1577AA] p-5 text-left transition-colors cursor-pointer"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-medium text-[#475569]">Phải chi 7 ngày tới</span>
                <ArrowUpRight className="w-4 h-4 text-[#94A3B8] group-hover:text-[#1577AA] shrink-0" />
              </div>
              <p className="mt-2 text-2xl font-bold font-mono tabular-nums text-[#232B78]">
                {formatMoneyUnit(payableNext7Days.due7Amount, unit)}
              </p>
              <p className="mt-1.5 text-xs text-[#475569] leading-snug">
                {payableNext7Days.due7Count} khoản đến hạn tới {formatDateVN(payableNext7Days.horizon7)}
                {payableNext7Days.overdueApCount > 0 && (
                  <span className="text-[#DC2626] font-medium">
                    {' '}
                    · +{payableNext7Days.overdueApCount} quá hạn ({formatMoneyUnit(payableNext7Days.overdueApAmount, unit)})
                  </span>
                )}
              </p>
            </button>
          </section>

          {/* TẦNG 3: 65% TRÁI (DỰ BÁO 13 TUẦN) — 35% PHẢI (5 VIỆC CẦN XỬ LÝ ƯU TIÊN) */}
          <section className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-stretch">
            {/* Trái 65% (8/12 cột) */}
            <article className="xl:col-span-8 bg-white rounded-xl border border-[#DCE2F2] p-5 flex flex-col justify-between gap-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="text-base font-semibold text-[#232B78]">
                    Dự báo dòng tiền 13 tuần
                  </h2>
                  <p className="text-xs text-[#475569] mt-0.5">
                    Bấm vào bất kỳ tuần nào để xem chi tiết Thu – Chi · Đáy tiền tại{' '}
                    <strong className="text-[#232B78]">
                      {lowestPoint ? `${lowestPoint.weekLabel} (${formatMoneyUnit(lowestPoint.amount, unit)})` : '—'}
                    </strong>
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <SegmentedTabs
                    ariaLabel="Chọn kịch bản dự báo 13 tuần"
                    value={scenario}
                    onChange={setScenario}
                    items={[
                      { id: 'base', label: 'Cơ sở' },
                      { id: 'conservative', label: 'Thận trọng' },
                      { id: 'optimistic', label: 'Tích cực' },
                    ]}
                  />
                  <button
                    type="button"
                    onClick={() => setActiveTab('forecast')}
                    className="h-9 px-3 rounded-lg border border-[#DCE2F2] text-xs font-medium text-[#1577AA] hover:bg-[#EDF7FD] inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
                  >
                    Xem chi tiết
                    <ArrowUpRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              <div className="h-[310px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart
                    data={forecastChartData}
                    margin={{ top: 12, right: 12, left: 4, bottom: 4 }}
                    onClick={(state) => {
                      const idx =
                        typeof state?.activeTooltipIndex === 'number'
                          ? state.activeTooltipIndex
                          : null;
                      if (idx !== null && forecastChartData[idx]) {
                        setSelectedWeekIndex(forecastChartData[idx].weekIndex);
                        setDrilldownKind('lowest_13w');
                      }
                    }}
                  >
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
                      tickFormatter={(v: number) => formatAxisByUnit(v, unit)}
                      width={72}
                    />
                    <Tooltip
                      contentStyle={KNA_CHART_TOOLTIP_CONTENT_STYLE}
                      labelFormatter={(_label, payload) =>
                        payload?.[0]?.payload?.fullLabel || String(_label)
                      }
                      formatter={(val: unknown, name: unknown) => [
                        formatMoneyUnit(Number(val) || 0, unit),
                        String(name),
                      ]}
                    />
                    <Legend wrapperStyle={{ fontSize: 12 }} />
                    {safetyBuffer > 0 && (
                      <ReferenceLine
                        y={safetyBuffer}
                        stroke="#DF8B42"
                        strokeDasharray="5 4"
                        label={{
                          value: `Ngưỡng dự trữ (${formatMoneyUnit(safetyBuffer, unit)})`,
                          position: 'insideTopRight',
                          fill: '#9A4A10',
                          fontSize: 11,
                        }}
                      />
                    )}
                    <ReferenceLine y={0} stroke="#CBD5E1" />
                    <Bar
                      dataKey="inflow"
                      name="Dự thu"
                      fill={KNA_CHART_COLORS.inflow}
                      radius={[4, 4, 0, 0]}
                      barSize={14}
                    />
                    <Bar
                      dataKey="outflow"
                      name="Dự chi"
                      fill={KNA_CHART_COLORS.accent}
                      radius={[4, 4, 0, 0]}
                      barSize={14}
                    />
                    <Line
                      type="monotone"
                      dataKey="closingBalance"
                      name="Số dư cuối tuần"
                      stroke={KNA_CHART_COLORS.balance}
                      strokeWidth={2.5}
                      dot={(dotProps) => {
                        const isLow = Boolean(dotProps.payload?.isLowest);
                        return (
                          <circle
                            key={`dot-${dotProps.index}`}
                            cx={dotProps.cx}
                            cy={dotProps.cy}
                            r={isLow ? 6 : 3.5}
                            fill={isLow ? '#DC2626' : '#232B78'}
                            stroke="#FFFFFF"
                            strokeWidth={2}
                          />
                        );
                      }}
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>

              <div className="pt-2 border-t border-[#E6EBF7] flex flex-wrap items-center justify-between gap-2 text-xs text-[#475569]">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                  <span>
                    Tổng dự thu 13T:{' '}
                    <strong className="font-mono tabular-nums text-[#1577AA]">
                      {formatMoneyUnit(forecast.totalForecastInflow, unit)}
                    </strong>
                  </span>
                  <span>
                    Tổng dự chi 13T:{' '}
                    <strong className="font-mono tabular-nums text-[#9A4A10]">
                      {formatMoneyUnit(forecast.totalForecastOutflow, unit)}
                    </strong>
                  </span>
                </div>
                {lowestPoint && (
                  <span className="inline-flex items-center gap-1 font-medium text-[#232B78]">
                    <TrendingDown className="w-3.5 h-3.5 text-[#DC2626]" />
                    Tuần thấp nhất: {lowestPoint.weekLabel} ·{' '}
                    <span className="font-mono tabular-nums">
                      {formatMoneyUnit(lowestPoint.amount, unit)}
                    </span>
                  </span>
                )}
              </div>
            </article>

            {/* Phải 35% (4/12 cột): 5 việc cần xử lý ưu tiên */}
            <article className="xl:col-span-4 bg-white rounded-xl border border-[#DCE2F2] p-5 flex flex-col justify-between gap-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-semibold text-[#232B78]">
                    5 việc cần xử lý ưu tiên
                  </h2>
                  <p className="text-xs text-[#475569] mt-0.5">
                    {actionItems.length > 0
                      ? `${urgentCount} ưu tiên cao · Bấm từng mục để xử lý ngay`
                      : 'Không có khoản tồn đọng cần xử lý'}
                  </p>
                </div>
                {actionItems.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setDrilldownKind('action_required')}
                    className="text-xs font-medium text-[#1577AA] hover:text-[#232B78] inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
                  >
                    Tất cả ({actionItems.length})
                    <ArrowUpRight className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              {actionItems.length === 0 ? (
                <div className="flex-1 flex flex-col items-center justify-center py-8 text-center text-sm text-[#475569] gap-2">
                  <CheckCircle2 className="w-7 h-7 text-[#16A34A]" />
                  <p>Mọi khoản thu, chi và đối soát trong phạm vi đang chọn đều ổn định.</p>
                </div>
              ) : (
                <div className="divide-y divide-[#EEF1F9] flex-1">
                  {actionItems.slice(0, 5).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handleOpenPriorityAction(item)}
                      className="w-full py-3 first:pt-1 last:pb-1 text-left hover:bg-[#F7F9FC] rounded-lg px-2 -mx-2 transition-colors flex items-start justify-between gap-3 cursor-pointer"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex items-center gap-1.5 text-xs text-[#475569]">
                          <span className="font-mono font-semibold text-[#232B78]">{item.code}</span>
                          <span aria-hidden="true">·</span>
                          <span
                            className={
                              item.severity === 'high'
                                ? 'text-[#DC2626] font-semibold'
                                : 'text-[#9A4A10] font-medium'
                            }
                          >
                            {item.severity === 'high' ? 'Ưu tiên cao' : 'Cần rà soát'}
                          </span>
                        </div>
                        <p className="text-sm font-medium text-[#111827] leading-snug line-clamp-1">
                          {item.title}
                        </p>
                        <p className="text-xs text-[#475569] line-clamp-1">{item.detail}</p>
                      </div>
                      <div className="shrink-0 text-right space-y-0.5">
                        <div className="text-sm font-semibold font-mono tabular-nums text-[#232B78]">
                          {formatMoneyUnit(item.amount, unit)}
                        </div>
                        <span className="text-xs font-medium text-[#1577AA] inline-flex items-center gap-0.5">
                          {item.actionLabel}
                          <ArrowUpRight className="w-3 h-3" />
                        </span>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </article>
          </section>

          {/* TẦNG 4: WATERFALL DÒNG TIỀN & BIỂU ĐỒ TUỔI CÔNG NỢ */}
          <section className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {/* Waterfall dòng tiền */}
            <article className="bg-white rounded-xl border border-[#DCE2F2] p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-semibold text-[#232B78]">Waterfall dòng tiền</h2>
                  <p className="text-xs text-[#475569] mt-0.5">
                    Cầu biến động tiền mặt kỳ {executiveOverview.selectedMonthKey} (chống cộng trùng luân chuyển nội bộ)
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowWaterfallDetail((v) => !v)}
                  className="text-xs font-medium text-[#1577AA] hover:text-[#232B78] whitespace-nowrap cursor-pointer"
                >
                  {showWaterfallDetail ? 'Thu gọn bảng' : 'Xem chi tiết'}
                </button>
              </div>

              <div className="h-[250px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={waterfallData} margin={{ top: 10, right: 12, left: 4, bottom: 4 }}>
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
                      tickFormatter={(v: number) => formatAxisByUnit(v, unit)}
                      width={70}
                    />
                    <Tooltip
                      contentStyle={KNA_CHART_TOOLTIP_CONTENT_STYLE}
                      formatter={(_val: unknown, _name: unknown, item) => [
                        formatMoneyUnit(Number(item?.payload?.amount) || 0, unit, true),
                        String(item?.payload?.label || ''),
                      ]}
                    />
                    <Bar dataKey="base" stackId="wf" fill="transparent" />
                    <Bar dataKey="delta" stackId="wf" radius={[4, 4, 0, 0]} maxBarSize={44}>
                      {waterfallData.map((step) => (
                        <Cell
                          key={step.id}
                          fill={
                            step.tone === 'balance'
                              ? KNA_CHART_COLORS.balance
                              : step.tone === 'positive'
                                ? KNA_CHART_COLORS.inflow
                                : KNA_CHART_COLORS.accent
                          }
                        />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>

              {showWaterfallDetail && (
                <div className="pt-2 border-t border-[#E6EBF7] divide-y divide-[#EEF1F9] text-xs">
                  {waterfallData.map((step) => (
                    <div key={step.id} className="py-1.5 flex items-center justify-between gap-2">
                      <div>
                        <span className="font-medium text-[#111827]">{step.label}</span>
                        {step.detail && <span className="text-[#64748B] ml-2">{step.detail}</span>}
                      </div>
                      <span className="font-mono tabular-nums font-semibold text-[#232B78]">
                        {formatMoneyUnit(step.amount, unit, step.tone !== 'balance')}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </article>

            {/* Biểu đồ tuổi công nợ AR */}
            <article className="bg-white rounded-xl border border-[#DCE2F2] p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-semibold text-[#232B78]">Tuổi công nợ phải thu</h2>
                  <p className="text-xs text-[#475569] mt-0.5">
                    Phân nhóm theo hạn gốc hợp đồng · Tổng còn phải thu{' '}
                    <strong className="font-mono tabular-nums text-[#232B78]">
                      {formatMoneyUnit(arAgingSummary.totalConfirmedAr, unit)}
                    </strong>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    openArchiveView({
                      subTab: 'contracts',
                      returnContext: {
                        fromTab: 'dashboard',
                        fromLabel: 'Tổng quan tài chính',
                        note: 'Danh mục hợp đồng & tuổi công nợ',
                      },
                    })
                  }
                  className="text-xs font-medium text-[#1577AA] hover:text-[#232B78] inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
                >
                  Xem chi tiết
                  <ArrowUpRight className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="h-[250px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={arAgingData} margin={{ top: 10, right: 12, left: 4, bottom: 4 }}>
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
                      tickFormatter={(v: number) => formatAxisByUnit(v, unit)}
                      width={70}
                    />
                    <Tooltip
                      contentStyle={KNA_CHART_TOOLTIP_CONTENT_STYLE}
                      formatter={(val: unknown, _name: unknown, item) => [
                        `${formatMoneyUnit(Number(val) || 0, unit)} (${item?.payload?.count ?? 0} đợt)`,
                        'Còn phải thu',
                      ]}
                    />
                    <Bar dataKey="amount" name="Còn phải thu" radius={[4, 4, 0, 0]} maxBarSize={48}>
                      {arAgingData.map((row) => (
                        <Cell key={row.key} fill={row.color} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </article>
          </section>

          {/* TẦNG 5: PHÂN TÍCH CHUYÊN SÂU DẠNG MỞ RỘNG (THU GỌN MẶC ĐỊNH) */}
          <section className="bg-white rounded-xl border border-[#DCE2F2] overflow-hidden">
            <button
              type="button"
              onClick={() => setDeepAnalysisOpen((v) => !v)}
              aria-expanded={deepAnalysisOpen}
              className="w-full px-5 py-4 flex items-center justify-between gap-3 text-left hover:bg-[#F7F9FC] transition-colors cursor-pointer"
            >
              <div>
                <h2 className="text-base font-semibold text-[#232B78]">
                  Phân tích chuyên sâu CFO (mở rộng khi cần)
                </h2>
                <p className="text-xs text-[#475569] mt-0.5">
                  Thanh khoản A1 &amp; Quỹ chi chung · 3 kịch bản &amp; Hạn mức tiền nhàn rỗi A2 · Ngân sách chi &amp; Tuổi nợ AP · Đối chiếu 3 chiều
                </p>
              </div>
              <span className="inline-flex items-center gap-1.5 text-sm font-medium text-[#1577AA] shrink-0">
                {deepAnalysisOpen ? 'Thu gọn' : 'Mở rộng'}
                {deepAnalysisOpen ? (
                  <ChevronUp className="w-4 h-4" />
                ) : (
                  <ChevronDown className="w-4 h-4" />
                )}
              </span>
            </button>

            {deepAnalysisOpen && (
              <div className="px-5 pb-5 pt-2 border-t border-[#E6EBF7] space-y-4">
                <SegmentedTabs
                  ariaLabel="Chọn nhóm phân tích chuyên sâu CFO"
                  value={deepAnalysisTab}
                  onChange={setDeepAnalysisTab}
                  items={[
                    { id: 'liquidity_fund', label: 'Thanh khoản & Quỹ chung' },
                    { id: 'three_scenarios', label: 'Kịch bản & Tiền nhàn rỗi' },
                    { id: 'budget_ap', label: 'Ngân sách & Phải trả' },
                    { id: 'three_way_recon', label: 'Đối chiếu 3 chiều' },
                  ]}
                />

                {deepAnalysisTab === 'liquidity_fund' && (
                  <LiquiditySharedFundWidget
                    analytics={cfoAnalytics}
                    cfoSafetyBufferAmount={cfoSafetyBufferAmount}
                    onChangeCfoSafetyBuffer={setCfoSafetyBufferAmount}
                    onOpenReconciliation={() =>
                      openArchiveView({
                        subTab: 'reconciliation',
                        returnContext: {
                          fromTab: 'dashboard',
                          fromLabel: 'Tổng quan tài chính',
                          note: 'Đối chiếu số dư thanh khoản & quỹ chung',
                        },
                      })
                    }
                  />
                )}

                {deepAnalysisTab === 'three_scenarios' && (
                  <ThreeScenarioIdleCashWidget
                    analytics={cfoAnalytics}
                    idleCashPolicy={idleCashPolicy}
                    onUpdateIdleCashPolicy={updateIdleCashPolicy}
                    onOpenForecast={() => setActiveTab('forecast')}
                    onOpenReconciliation={() =>
                      openArchiveView({
                        subTab: 'reconciliation',
                        returnContext: {
                          fromTab: 'dashboard',
                          fromLabel: 'Tổng quan tài chính',
                          note: 'Đối chiếu số liệu tiền nhàn rỗi',
                        },
                      })
                    }
                  />
                )}

                {deepAnalysisTab === 'budget_ap' && (
                  <BudgetApObligationsWidget analytics={cfoAnalytics} />
                )}

                {deepAnalysisTab === 'three_way_recon' && (
                  <ThreeWayReconFvaWidget analytics={cfoAnalytics} />
                )}
              </div>
            )}
          </section>
        </>
      )}

      {/* Cảnh báo thiếu/lỗi dữ liệu nguồn — chỉ hiện khi có bất thường */}
      <DataCompletenessBanner
        compact
        actionAlertsTotal={actionItems.length}
        actionAlertsHigh={urgentCount}
      />

      {/* Ngăn kéo truy xuất chi tiết cấu thành từng KPI & tuần dự báo */}
      <DashboardKpiDrilldownDrawer
        openKind={drilldownKind}
        onClose={() => {
          setDrilldownKind(null);
          setSelectedWeekIndex(null);
        }}
        workspace={workspace}
        userRole={currentUser.role}
        entityLabel={entityLabel}
        cutoffDateISO={cutoffDateISO}
        cashBridge={cashBridge}
        liquidityMetrics={standardizedLiq}
        lowestPoint={lowestPoint}
        lowestBucket={lowestBucket}
        selectedBucket={selectedChartBucket}
        onSelectLowestWeek={() => setSelectedWeekIndex(null)}
        contractSummaries={contractSummaries}
        scopedExpenses={scopedExpenses}
        scopedInvestments={scopedInvestments}
        actionItems={actionItems}
        onOpenArchive={openArchiveView}
        onOpenForecastOverdueEval={openForecastOverdueEvaluation}
        onOpenTab={setActiveTab}
      />
    </div>
  );
}
