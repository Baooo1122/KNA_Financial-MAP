import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  Check,
  Columns2,
  Eye,
  EyeOff,
  GripVertical,
  LayoutGrid,
  Maximize2,
  MoreHorizontal,
  RotateCcw,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import {
  Bar,
  BarChart,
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
import { CashflowSplitCharts } from '../components/CashflowSplitCharts.tsx';
import {
  ArAgingTop5Widget,
  BudgetApObligationsWidget,
  ExecutiveLensBrief,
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
import { FirstTimeIntroCard } from '../components/FirstTimeIntroCard.tsx';
import { FinancialOverview } from '../components/FinancialOverview.tsx';
import { InfoTooltip } from '../components/InfoTooltip.tsx';
import { KnaEntityGlyph } from '../components/KnaBrandAssets.tsx';
import { ReportScopeBar } from '../components/ReportScopeBar.tsx';
import {
  DashboardSkeleton,
  EmptyStateCard,
  InlineErrorCard,
} from '../components/SystemStateBlocks.tsx';
import { useAccessibleDialog } from '../hooks/useAccessibleDialog.ts';
import { useFinance } from '../context/FinanceContext.tsx';
import { DASHBOARD_PRESETS, DEMO_MONTHLY_BCTC } from '../domain/demoData.ts';
import {
  computeExecutiveFinancialOverview,
  type ExecutiveTimeRange,
} from '../domain/financialOverview.ts';
import {
  findRelatedAlertSuggestion,
  summarizeAlertCategories,
} from '../domain/displayHelpers.ts';
import {
  analyzeReceiptAllocations,
  buildOverdueAssessmentKey,
  compute13WeekForecast,
  computeCashBalanceBridge,
  computeContractSummary,
  computeEntityCurrentCash,
  computeExpenseMetrics,
  computeMonthlyReconciliation,
  computeReceiptTimeliness,
  findLowest13WeekBalance,
  formatDateVN,
  formatVND,
  isActiveRecord,
} from '../domain/engine.ts';
import {
  formatLiquidityMetricValue,
} from '../domain/liquidityMetrics.ts';
import type {
  CashSourceDimension,
  ContractType,
  DashboardPresetId,
  DashboardWidgetConfig,
  DashboardWidgetId,
  ExecutiveDashboardLens,
  ExpensePlanType,
  ForecastScenarioPreset,
  InvestmentAssetClass,
} from '../domain/types.ts';

interface WidgetMeta {
  title: string;
  subtitle: string;
  category: string;
  allowHalfWidth: boolean;
}

const WIDGET_CATALOG: Record<DashboardWidgetId, WidgetMeta> = {
  financial_overview: {
    title: 'Executive Financial Overview (Power BI · 3 nguồn KNA)',
    subtitle: '6 KPI điều hành, Cầu dòng tiền chống cộng trùng, Nguồn thu, Sức khỏe tài chính, Thanh khoản 13T, BCTC tháng & Hành động ưu tiên',
    category: 'Điều hành tổng quan',
    allowHalfWidth: false,
  },
  kpi_strip: {
    title: 'Chỉ số điều hành ưu tiên (bản rút gọn cũ)',
    subtitle: 'Số dư tiền theo sổ, đáy 13 tuần, còn phải thu / còn phải trả và cảnh báo ưu tiên',
    category: 'Ưu tiên 1–4',
    allowHalfWidth: false,
  },
  cashflow_13w: {
    title: 'Biểu đồ dòng tiền & Số dư 13 tuần tới',
    subtitle: 'Tách hai biểu đồ chung trục thời gian: dòng Thu–Chi và đường Số dư tiền theo sổ',
    category: 'Dòng tiền 13 tuần',
    allowHalfWidth: true,
  },
  action_required: {
    title: 'Việc cần xử lý & Cảnh báo đối soát',
    subtitle: 'Quá hạn thu/chi, thiếu ngày dự kiến, lệch phân bổ hoặc thay đổi sau đối chiếu',
    category: 'Ưu tiên hành động',
    allowHalfWidth: true,
  },
  investment_snapshot: {
    title: 'Danh mục Đầu tư tài chính (NAV tách riêng tiền sổ)',
    subtitle: 'Cơ cấu tài sản, vốn gốc, giá trị thị trường (NAV) và lợi suất kỳ vọng',
    category: 'Ưu tiên 5',
    allowHalfWidth: true,
  },
  revenue_mix: {
    title: 'Cơ cấu hợp đồng: Định kỳ vs Dự án',
    subtitle: 'So sánh nhóm Tư vấn thường xuyên và Hợp đồng theo dự án',
    category: 'Phân tích bổ sung',
    allowHalfWidth: true,
  },
  expense_discipline: {
    title: 'Kỷ luật chi phí & Chênh lệch so với dự kiến',
    subtitle: 'Phân loại Trong kế hoạch / Ngoài kế hoạch và Chi phí cố định / biến đổi',
    category: 'Phân tích bổ sung',
    allowHalfWidth: true,
  },
  monthly_reconciliation: {
    title: 'Đối chiếu Thu – Chi & Sao kê theo tháng',
    subtitle: 'Tách bạch Hoạt động kinh doanh, Dòng tiền đầu tư khác và Ngoại lệ chuyển nội bộ',
    category: 'Phân tích bổ sung',
    allowHalfWidth: true,
  },
  receipt_timeliness: {
    title: 'Phân tích Lệch ngày thu thực tế',
    subtitle: 'Chênh lệch giữa ngày tiền về ngân hàng và ngày dự kiến thu theo lịch hợp đồng',
    category: 'Phân tích bổ sung',
    allowHalfWidth: true,
  },
  entity_treasury: {
    title: 'Phân bổ Tiền theo sổ & Công nợ theo Pháp nhân',
    subtitle: 'So sánh số dư tiền theo sổ, phải thu, chi còn phải trả và đầu tư giữa các pháp nhân',
    category: 'Phân tích bổ sung',
    allowHalfWidth: true,
  },
  liquidity_shared_fund: {
    title: 'Hệ thống 8 chỉ số Thanh khoản, Waterfall & Quỹ chi chung',
    subtitle:
      'Phân tách số dư sổ sách vs đã đối chiếu sao kê, tiền hạn chế, quỹ chi chung (không cộng trùng), nghĩa vụ hoàn ứng, đệm an toàn CFO & biểu đồ Waterfall',
    category: 'CFO · Kế toán & Quỹ',
    allowHalfWidth: false,
  },
  budget_ap_obligations: {
    title: 'Ngân sách chi, Nghĩa vụ 3 tầng & Tuổi nợ phải trả',
    subtitle: 'So sánh ngân sách với thực chi & cam kết, tách bạch nghĩa vụ đã phát sinh / đã duyệt / tiềm năng và tuổi nợ AP',
    category: 'CFO · Kế toán',
    allowHalfWidth: false,
  },
  ar_aging_top5: {
    title: 'Hợp đồng, Tuổi công nợ (hạn gốc) & Top 5 Khách hàng',
    subtitle: 'Tách hợp đồng chưa ký/chưa đủ điều kiện, giữ tuổi nợ quá hạn theo hạn gốc, cơ cấu nhóm dịch vụ & tập trung khách hàng',
    category: 'CEO · Hợp đồng & Công nợ',
    allowHalfWidth: false,
  },
  three_way_recon_fva: {
    title: 'Đối chiếu 3 chiều, Cảnh báo nhập liệu & Forecast vs Actual',
    subtitle: 'Kiểm soát gross thu/chi, trùng chứng từ, phân bổ vượt sao kê, chi chưa duyệt, bàn giao 3 bộ phận & độ khớp dự báo',
    category: 'CFO · Kiểm soát nội bộ',
    allowHalfWidth: false,
  },
  three_scenario_idle_cash: {
    title: 'So sánh 3 kịch bản 13 tuần & Cửa sổ tiền nhàn rỗi (A2)',
    subtitle: 'Xác định tiền đủ điều kiện xem xét đầu tư theo 9 yếu tố, đệm an toàn biến thiên từng tuần và tách độc lập từng pháp nhân (không bù trừ chéo)',
    category: 'CFO / CEO · Dự báo',
    allowHalfWidth: false,
  },
};

const CFO_LENS_ORDER: DashboardWidgetId[] = [
  'financial_overview',
  'liquidity_shared_fund',
  'three_way_recon_fva',
  'budget_ap_obligations',
  'three_scenario_idle_cash',
  'action_required',
  'monthly_reconciliation',
];

const CEO_LENS_ORDER: DashboardWidgetId[] = [
  'financial_overview',
  'ar_aging_top5',
  'three_scenario_idle_cash',
  'investment_snapshot',
];

const ASSET_CLASS_LABELS: Record<InvestmentAssetClass, string> = {
  term_deposit: 'Tiền gửi kỳ hạn',
  bond: 'Trái phiếu',
  equity_fund: 'Cổ phiếu & Chứng chỉ quỹ',
  capital_project: 'Góp vốn dự án',
};

const ASSET_CLASS_COLORS: Record<InvestmentAssetClass, string> = {
  term_deposit: '#232B78',
  bond: '#1D95D1',
  equity_fund: '#DF8B42',
  capital_project: '#5661B3',
};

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
    allocationAnalysis,
    investments,
    investmentCashflows,
    overdueAssessments,
    entityFilter,
    setEntityFilter,
    cutoffDateISO,
    selectedYear,
    dashboardLayout,
    updateDashboardWidgets,
    applyDashboardPreset,
    resetDashboardLayout,
    openArchiveView,
    openForecastOverdueEvaluation,
    setActiveTab,
    isSyncingSheet,
    isLoadingLedgers,
    lastSyncError,
    syncLiveGoogleSheetNow,
    nineTabBundle,
    isSyncingNineTab,
    nineTabSyncError,
    syncNineTabFinancialOverviewNow,
    resetCutoffDate,
    cfoAnalytics,
    cfoSafetyBufferAmount,
    setCfoSafetyBufferAmount,
    idleCashPolicy,
    updateIdleCashPolicy,
  } = useFinance();

  const [executiveLens, setExecutiveLens] = useState<ExecutiveDashboardLens>('consolidated');
  const [overviewMonthKey, setOverviewMonthKey] = useState<string>(() => cutoffDateISO.slice(0, 7));
  const [overviewRange, setOverviewRange] = useState<ExecutiveTimeRange>('6m');
  const [overviewDimension, setOverviewDimension] = useState<CashSourceDimension>('service_group');
  const [overviewScenario, setOverviewScenario] = useState<ForecastScenarioPreset>('base');
  const [isCustomizing, setIsCustomizing] = useState(false);
  const [showWidgetDrawer, setShowWidgetDrawer] = useState(false);
  const [showMobileActionsMenu, setShowMobileActionsMenu] = useState(false);
  const [drilldownKind, setDrilldownKind] = useState<DashboardDrilldownKind | null>(null);
  const [selectedWeekIndex, setSelectedWeekIndex] = useState<number | null>(null);
  const [draggedId, setDraggedId] = useState<DashboardWidgetId | null>(null);
  const [dragOverId, setDragOverId] = useState<DashboardWidgetId | null>(null);
  const mobileMenuRef = useRef<HTMLDivElement | null>(null);
  const widgetDrawerRef = useAccessibleDialog<HTMLDivElement>(showWidgetDrawer, () =>
    setShowWidgetDrawer(false),
  );

  // Đóng menu Tùy chỉnh mobile khi nhấn Escape hoặc bấm ngoài
  useEffect(() => {
    if (!showMobileActionsMenu) return;
    const onPointerDown = (e: MouseEvent) => {
      if (mobileMenuRef.current && !mobileMenuRef.current.contains(e.target as Node)) {
        setShowMobileActionsMenu(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowMobileActionsMenu(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [showMobileActionsMenu]);

  // Lọc chéo tương tác ngay trên Dashboard (bấm vào biểu đồ)
  const [crossContractType, setCrossContractType] = useState<ContractType | null>(null);
  const [crossExpensePlan, setCrossExpensePlan] = useState<ExpensePlanType | null>(null);

  const selectedEntity = workspace.entities.find((e) => e.id === entityFilter);
  const entityLabel = selectedEntity ? selectedEntity.name : 'Hợp nhất toàn hệ thống KNA Group';

  // Lọc dữ liệu đang hiệu lực theo pháp nhân toàn cục + lọc chéo
  const scopedContracts = useMemo(() => {
    return contracts.filter((c) => {
      if (!isActiveRecord(c)) return false;
      if (entityFilter !== 'ALL' && c.entityId !== entityFilter) return false;
      if (crossContractType && (c.contractType ?? 'project') !== crossContractType) return false;
      return true;
    });
  }, [contracts, entityFilter, crossContractType]);

  const scopedExpenses = useMemo(() => {
    return expenses.filter((e) => {
      if (!isActiveRecord(e)) return false;
      if (entityFilter !== 'ALL' && e.entityId !== entityFilter) return false;
      if (crossExpensePlan && (e.planType ?? 'planned') !== crossExpensePlan) return false;
      return true;
    });
  }, [expenses, entityFilter, crossExpensePlan]);

  const scopedInvestments = useMemo(() => {
    return investments.filter(
      (i) => isActiveRecord(i) && (entityFilter === 'ALL' || i.entityId === entityFilter),
    );
  }, [investments, entityFilter]);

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
        ),
      ),
    [scopedContracts, transactions, receiptAllocations, scopedAllocationAnalysis, cutoffDateISO],
  );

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

  // Dữ liệu Widget: Kỷ luật Chi phí
  const expenseDisciplineData = useMemo(() => {
    const entityExp = expenses.filter(
      (e) =>
        isActiveRecord(e) &&
        (entityFilter === 'ALL' || e.entityId === entityFilter) &&
        e.status !== 'rejected',
    );
    const groups = {
      planned: {
        planType: 'planned' as ExpensePlanType,
        label: 'Trong kế hoạch',
        planned: 0,
        effective: 0,
        paid: 0,
      },
      unplanned: {
        planType: 'unplanned' as ExpensePlanType,
        label: 'Ngoài kế hoạch',
        planned: 0,
        effective: 0,
        paid: 0,
      },
    };
    let totalVariance = 0;
    let fixedTotal = 0;
    let variableTotal = 0;

    for (const e of entityExp) {
      const m = computeExpenseMetrics(e, cutoffDateISO);
      const key = e.planType === 'unplanned' ? 'unplanned' : 'planned';
      groups[key].planned += e.plannedAmount;
      groups[key].effective += m.effectiveObligation;
      groups[key].paid += e.actualPaidAmount;
      totalVariance += m.variance;
      if (e.costBehavior === 'fixed') fixedTotal += m.effectiveObligation;
      else variableTotal += m.effectiveObligation;
    }

    return {
      chart: [groups.planned, groups.unplanned],
      totalVariance,
      fixedTotal,
      variableTotal,
    };
  }, [expenses, entityFilter, cutoffDateISO]);

  // Dữ liệu Widget: Khoản cần xử lý (Action Required)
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
          actionLabel: 'Mở HĐ quá hạn',
          allowForecastEval: true,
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
      for (const w of s.unmatchedWarnings) {
        items.push({
          id: `um-${w.transactionId}`,
          severity: 'high',
          code: s.contract.code,
          entityId: s.contract.entityId,
          title: `Sai mã đợt (${w.installmentCode}) trên Tiền thực nhận`,
          detail: `Chứng từ ngày ${formatDateVN(w.date)} chưa khớp lịch đợt hợp đồng`,
          amount: w.amount,
          targetTab: 'receipts',
          sheetTabKey: 'receipts',
          actionLabel: 'Sửa khớp đợt thu',
        });
      }
    }

    for (const exp of scopedExpenses) {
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
        title: `Phân bổ vượt mức giao dịch gốc (${formatDateVN(ov.transaction.date)})`,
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
      const topSug = un.suggestions[0];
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
        title: 'Tiền thực nhận chưa ghép giao dịch gốc',
        detail: topSug
          ? `Gợi ý khớp: ${topSug.statementCode || topSug.knaRowId || topSug.transactionId} (${formatDateVN(topSug.date)})`
          : un.reasonMessage || 'Thiếu liên kết tới sổ Giao dịch thu chi',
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
        title: 'Tiền thực thu chưa phân bổ vào hợp đồng',
        detail: `${ua.transaction.description} · Ngày ${formatDateVN(ua.transaction.date)}`,
        amount: ua.unallocatedAmount,
        targetTab: 'receipts',
        sheetTabKey: 'receipts',
        actionLabel: 'Phân bổ vào HĐ',
      });
    }

    // Dòng có cờ Cần rà soát sau khi Google Sheet thay đổi trên bản ghi đã đối chiếu trên Web
    for (const tx of transactions) {
      if (!tx.syncReviewRequired) continue;
      if (entityFilter !== 'ALL' && tx.entityId !== entityFilter) continue;
      items.push({
        id: `sync-rev-tx-${tx.id}`,
        severity: 'medium',
        code: tx.statementCode || tx.knaRowId || tx.id,
        entityId: tx.entityId,
        title: `Cần rà soát thay đổi từ Sheet (${formatDateVN(tx.date)})`,
        detail: tx.syncReviewSummary || 'Google Sheet thay đổi dòng giao dịch đã đối chiếu trên Web',
        amount: tx.amount,
        targetTab: 'reconciliation',
        sheetTabKey: 'transactions',
        actionLabel: 'Rà soát đối chiếu',
      });
    }

    return items.sort((a, b) =>
      a.severity === b.severity ? b.amount - a.amount : a.severity === 'high' ? -1 : 1,
    );
  }, [contractSummaries, scopedExpenses, scopedAllocationAnalysis, transactions, entityFilter, cutoffDateISO]);

  const kpiSummary = useMemo(() => {
    const bookBalance = forecast.buckets[0]?.openingBalance ?? forecast.effectiveOpeningBalance;
    const totalReceivable = contractSummaries.reduce((s, c) => s + c.totalRemaining, 0);
    const totalRemainingExpense = scopedExpenses
      .filter((e) => e.status !== 'rejected')
      .reduce((s, e) => s + computeExpenseMetrics(e, cutoffDateISO).remainingExpected, 0);
    const totalInvestmentNav = scopedInvestments.reduce((s, i) => s + i.currentValue, 0);
    const totalInvestmentPrincipal = scopedInvestments.reduce((s, i) => s + i.principalAmount, 0);
    const investmentGain = totalInvestmentNav - totalInvestmentPrincipal;
    const urgentActionCount = actionItems.filter((i) => i.severity === 'high').length;
    const actionTotalAmount = actionItems.reduce((s, i) => s + i.amount, 0);
    return {
      bookBalance,
      totalReceivable,
      totalRemainingExpense,
      totalInvestmentNav,
      investmentGain,
      closingWeek13: forecast.buckets[12]?.closingBalance ?? bookBalance,
      urgentActionCount,
      actionTotalAmount,
    };
  }, [forecast, contractSummaries, scopedExpenses, scopedInvestments, cutoffDateISO, actionItems]);

  // Dữ liệu Widget: Cơ cấu Hợp đồng Định kỳ vs Dự án
  const revenueMixData = useMemo(() => {
    const base = {
      recurring: {
        type: 'recurring' as ContractType,
        label: 'Tư vấn thường xuyên',
        received: 0,
        remaining: 0,
        count: 0,
      },
      project: {
        type: 'project' as ContractType,
        label: 'Hợp đồng dự án',
        received: 0,
        remaining: 0,
        count: 0,
      },
    };
    const allEntityContracts = contracts.filter(
      (c) => isActiveRecord(c) && (entityFilter === 'ALL' || c.entityId === entityFilter),
    );
    for (const c of allEntityContracts) {
      const sum = computeContractSummary(
        c,
        transactions,
        cutoffDateISO,
        receiptAllocations,
        scopedAllocationAnalysis,
      );
      const key = c.contractType === 'recurring' ? 'recurring' : 'project';
      base[key].received += sum.totalAppliedToSchedule;
      base[key].remaining += sum.totalRemaining;
      base[key].count += 1;
    }
    return [base.recurring, base.project];
  }, [contracts, entityFilter, transactions, receiptAllocations, scopedAllocationAnalysis, cutoffDateISO]);

  // Dữ liệu Widget: Đối chiếu theo tháng
  const monthlyReconciliationAll = useMemo(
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

  const monthlyData = useMemo(() => {
    const active = monthlyReconciliationAll.filter(
      (r) => r.transactionCount > 0 || r.accountsWithCheckpointCount > 0,
    );
    return active.length >= 4 ? active : monthlyReconciliationAll.slice(6);
  }, [monthlyReconciliationAll]);

  const monthlyStatusSummary = useMemo(() => {
    const withData = monthlyReconciliationAll.filter((r) => r.reconciliationStatus !== 'no_data');
    return {
      totalActive: withData.length,
      reconciled: withData.filter((r) => r.reconciliationStatus === 'reconciled').length,
      unreconciled: withData.filter((r) => r.reconciliationStatus === 'unreconciled').length,
      discrepancy: withData.filter((r) => r.reconciliationStatus === 'discrepancy').length,
    };
  }, [monthlyReconciliationAll]);

  // Dữ liệu Widget: Phân tích Lệch ngày thu
  const receiptTimeliness = useMemo(() => {
    const rows = computeReceiptTimeliness(
      scopedContracts,
      transactions,
      receiptAllocations,
      allocationAnalysis,
    ).filter((r) => entityFilter === 'ALL' || r.entityId === entityFilter);
    const counts = {
      early_or_ontime: { label: 'Đúng / sớm hạn', count: 0, amount: 0, fill: '#1D95D1' },
      late_1_7: { label: 'Trễ 1–7 ngày', count: 0, amount: 0, fill: '#D97706' },
      late_over_7: { label: 'Trễ > 7 ngày', count: 0, amount: 0, fill: '#DC2626' },
    };
    let delaySum = 0;
    let delayCount = 0;
    for (const r of rows) {
      if (r.delayDays !== null) {
        delaySum += r.delayDays;
        delayCount += 1;
      }
      if (r.bucket === 'early_or_ontime') {
        counts.early_or_ontime.count += 1;
        counts.early_or_ontime.amount += r.amount;
      } else if (r.bucket === 'late_1_7') {
        counts.late_1_7.count += 1;
        counts.late_1_7.amount += r.amount;
      } else if (r.bucket === 'late_over_7') {
        counts.late_over_7.count += 1;
        counts.late_over_7.amount += r.amount;
      }
    }
    return {
      rows,
      chart: [counts.early_or_ontime, counts.late_1_7, counts.late_over_7],
      avgDelay: delayCount > 0 ? Math.round((delaySum / delayCount) * 10) / 10 : 0,
    };
  }, [scopedContracts, transactions, receiptAllocations, allocationAnalysis, entityFilter]);

  // Dữ liệu Widget: Pháp nhân
  const entityTreasuryRows = useMemo(() => {
    return workspace.entities.map((ent) => {
      const cash = computeEntityCurrentCash({
        entityId: ent.id,
        referenceDateISO: cutoffDateISO,
        fallbackOpeningDate: workspace.openingBalanceDate,
        bankAccounts,
        transactions,
      });
      const receivable = contracts
        .filter((c) => isActiveRecord(c) && c.entityId === ent.id)
        .reduce(
          (s, c) =>
            s +
            computeContractSummary(
              c,
              transactions,
              cutoffDateISO,
              receiptAllocations,
              scopedAllocationAnalysis,
            ).totalRemaining,
          0,
        );
      const payable = expenses
        .filter((e) => isActiveRecord(e) && e.entityId === ent.id && e.status !== 'rejected')
        .reduce((s, e) => s + computeExpenseMetrics(e, cutoffDateISO).remainingExpected, 0);
      const nav = investments
        .filter((i) => isActiveRecord(i) && i.entityId === ent.id)
        .reduce((s, i) => s + i.currentValue, 0);
      return { entity: ent, cash, receivable, payable, nav };
    });
  }, [
    workspace.entities,
    workspace.openingBalanceDate,
    bankAccounts,
    contracts,
    expenses,
    investments,
    transactions,
    receiptAllocations,
    scopedAllocationAnalysis,
    cutoffDateISO,
  ]);

  // Dữ liệu Widget: Danh mục Đầu tư tài chính
  const investmentPieData = useMemo(() => {
    const map = new Map<InvestmentAssetClass, number>();
    for (const inv of scopedInvestments) {
      map.set(inv.assetClass, (map.get(inv.assetClass) ?? 0) + inv.currentValue);
    }
    const total = Array.from(map.values()).reduce((a, b) => a + b, 0);
    const weightedYield =
      total > 0
        ? scopedInvestments.reduce((s, i) => s + i.currentValue * i.expectedYieldPct, 0) / total
        : 0;
    return {
      total,
      weightedYield: Math.round(weightedYield * 10) / 10,
      slices: Array.from(map.entries()).map(([assetClass, value]) => ({
        assetClass,
        name: ASSET_CLASS_LABELS[assetClass],
        value,
        color: ASSET_CLASS_COLORS[assetClass],
        pct: total > 0 ? Math.round((value / total) * 100) : 0,
      })),
    };
  }, [scopedInvestments]);

  // Thao tác Kéo thả (desktop) & Nút lên/xuống (mobile + drawer)
  const reorderWidgets = (sourceId: DashboardWidgetId, targetId: DashboardWidgetId) => {
    if (sourceId === targetId) return;
    const list = [...dashboardLayout.widgets];
    const fromIdx = list.findIndex((w) => w.id === sourceId);
    const toIdx = list.findIndex((w) => w.id === targetId);
    if (fromIdx === -1 || toIdx === -1) return;
    const [moved] = list.splice(fromIdx, 1);
    list.splice(toIdx, 0, moved);
    updateDashboardWidgets(list, 'custom');
  };

  const moveWidgetByStep = (id: DashboardWidgetId, delta: -1 | 1, allWidgets = false) => {
    const targetList = allWidgets
      ? dashboardLayout.widgets
      : dashboardLayout.widgets.filter((w) => w.visible);
    const curIdx = targetList.findIndex((w) => w.id === id);
    const neighbor = targetList[curIdx + delta];
    if (!neighbor) return;
    reorderWidgets(id, neighbor.id);
  };

  const toggleWidgetSpan = (id: DashboardWidgetId) => {
    if (!WIDGET_CATALOG[id].allowHalfWidth) return;
    const next = dashboardLayout.widgets.map((w) =>
      w.id === id ? { ...w, span: (w.span === 12 ? 6 : 12) as 6 | 12 } : w,
    );
    updateDashboardWidgets(next, 'custom');
  };

  const toggleWidgetVisibility = (id: DashboardWidgetId) => {
    const next = dashboardLayout.widgets.map((w) =>
      w.id === id ? { ...w, visible: !w.visible } : w,
    );
    updateDashboardWidgets(next, 'custom');
  };

  const visibleWidgets = useMemo(() => {
    if (executiveLens === 'consolidated' || isCustomizing) {
      return dashboardLayout.widgets.filter((w) => w.visible);
    }
    const order = executiveLens === 'cfo' ? CFO_LENS_ORDER : CEO_LENS_ORDER;
    const byId = new Map(dashboardLayout.widgets.map((w) => [w.id, w]));
    return order.map((id) => {
      const existing = byId.get(id);
      if (existing) return { ...existing, visible: true };
      return {
        id,
        visible: true,
        span: WIDGET_CATALOG[id].allowHalfWidth ? 6 : 12,
      } as DashboardWidgetConfig;
    });
  }, [dashboardLayout.widgets, executiveLens, isCustomizing]);

  if (isLoadingLedgers) {
    return <DashboardSkeleton />;
  }

  const hasAnyScopedData =
    scopedContracts.length > 0 ||
    scopedExpenses.length > 0 ||
    scopedInvestments.length > 0 ||
    cashBridge.accountBalances.length > 0;

  const availableOverviewMonths = useMemo(() => {
    const months = new Set<string>([cutoffDateISO.slice(0, 7)]);
    for (const tx of transactions) {
      if (tx.date && tx.date.length >= 7) months.add(tx.date.slice(0, 7));
    }
    if (mode === 'live' && nineTabBundle) {
      for (const tx of nineTabBundle.bankTransactions) {
        if (tx.date && tx.date.length >= 7) months.add(tx.date.slice(0, 7));
      }
      for (const b of nineTabBundle.monthlyBctc) {
        if (b.monthKey) months.add(b.monthKey);
      }
    } else if (mode === 'demo') {
      for (const b of DEMO_MONTHLY_BCTC) months.add(b.monthKey);
    }
    return Array.from(months).sort().reverse().slice(0, 18);
  }, [cutoffDateISO, transactions, mode, nineTabBundle]);

  const executiveOverview = useMemo(
    () =>
      computeExecutiveFinancialOverview({
        mode,
        user: currentUser,
        entities: workspace.entities,
        entityFilter,
        referenceDateISO: cutoffDateISO,
        selectedMonthKey: overviewMonthKey,
        selectedRange: overviewRange,
        selectedDimension: overviewDimension,
        selectedScenario: overviewScenario,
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
      overviewMonthKey,
      overviewRange,
      overviewDimension,
      overviewScenario,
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

  const renderWidgetBody = (widget: DashboardWidgetConfig) => {
    switch (widget.id) {
      case 'financial_overview':
        return (
          <FinancialOverview
            overview={executiveOverview}
            lens={executiveLens}
            user={currentUser}
            entities={workspace.entities}
            entityFilter={entityFilter}
            onChangeEntityFilter={setEntityFilter}
            selectedMonthKey={overviewMonthKey}
            availableMonthOptions={availableOverviewMonths}
            onChangeMonthKey={setOverviewMonthKey}
            selectedRange={overviewRange}
            onChangeRange={setOverviewRange}
            selectedDimension={overviewDimension}
            onChangeDimension={setOverviewDimension}
            selectedScenario={overviewScenario}
            onChangeScenario={setOverviewScenario}
            isSyncing={isSyncingSheet || isSyncingNineTab}
            lastSyncedAt={nineTabBundle?.fetchedAt || workspace.lastSheetsSyncAt}
            nineTabSources={nineTabBundle?.sources ?? []}
            nineTabError={nineTabSyncError}
            onSyncNow={() => {
              void syncLiveGoogleSheetNow(false, 'manual');
              void syncNineTabFinancialOverviewNow(false);
            }}
            onNavigateTab={setActiveTab}
            onOpenArchive={openArchiveView}
          />
        );

      case 'kpi_strip':
        return (
          <div className="space-y-3">
            {/* 4 KPI ưu tiên hàng đầu: bấm vào từng thẻ để mở Ngăn kéo chi tiết cấu thành */}
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
              {/* 1) Số dư tiền theo sổ theo ngày chốt */}
              <button
                type="button"
                onClick={() => setDrilldownKind('book_balance')}
                className="group p-4 rounded-lg bg-[#F7F9FC] border border-[#DCE2F2] hover:border-[#1D95D1] text-left transition-colors cursor-pointer"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1 min-w-0">
                    <p className="text-xs font-medium text-[#475569]">
                      1. Số dư tiền theo sổ ({formatDateVN(cutoffDateISO)})
                    </p>
                    <InfoTooltip
                      label="Giải thích Số dư tiền theo sổ"
                      title="Số dư tiền theo sổ tại ngày chốt"
                      content="Tổng tiền mặt trên các tài khoản ngân hàng trong phạm vi đang lọc tính đến ngày chốt (chưa trừ tiền bị hạn chế sử dụng và KHÔNG gồm giá trị NAV đầu tư)."
                    />
                  </div>
                  <ArrowUpRight className="w-3.5 h-3.5 text-[#9CA3AF] group-hover:text-[#1577AA] shrink-0" />
                </div>
                <p className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-[#232B78]">
                  {formatLiquidityMetricValue(
                    cfoAnalytics.liquidity.standardized.bookCashBalance,
                    { compact: true },
                  )}
                </p>
                <p className="mt-1 text-xs text-[#475569] leading-snug">
                  {cfoAnalytics.liquidity.standardized.primaryHeadlineLabel}:{' '}
                  <span className="font-mono tabular-nums font-medium text-[#232B78]">
                    {formatLiquidityMetricValue(
                      cfoAnalytics.liquidity.standardized.primaryHeadlineValue,
                      { compact: true },
                    )}
                  </span>{' '}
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
              </button>

              {/* 2) Số dư thấp nhất trong 13 tuần và tuần xảy ra */}
              <button
                type="button"
                onClick={() => {
                  setSelectedWeekIndex(null);
                  setDrilldownKind('lowest_13w');
                }}
                className={`group p-4 rounded-lg border text-left transition-colors cursor-pointer ${
                  lowestPoint && lowestPoint.amount < 0
                    ? 'bg-[#FEF2F2] border-[#DC2626]/35 hover:border-[#DC2626]'
                    : 'bg-[#F7F9FC] border-[#DCE2F2] hover:border-[#1577AA]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1 min-w-0">
                    <p className="text-xs font-medium text-[#475569]">
                      2. Số dư thấp nhất (13 tuần tới)
                    </p>
                    <InfoTooltip
                      label="Giải thích Số dư thấp nhất 13 tuần"
                      title="Mức số dư thấp nhất dự kiến trong 13 tuần"
                      content="Mức tiền mặt cuối tuần thấp nhất theo kịch bản Cơ sở trong 13 tuần tới. Số dư dương chỉ phản ánh dự báo theo kịch bản hiện tại, không thay thế đánh giá hạn mức thanh khoản tối thiểu."
                    />
                  </div>
                  <ArrowUpRight className="w-3.5 h-3.5 text-[#64748B] group-hover:text-[#1577AA] shrink-0" aria-hidden="true" />
                </div>
                <p
                  className={`mt-1.5 text-2xl font-semibold font-mono tabular-nums ${
                    lowestPoint && lowestPoint.amount < 0 ? 'text-[#DC2626]' : 'text-[#232B78]'
                  }`}
                >
                  {lowestPoint ? formatVND(lowestPoint.amount, true) : '—'}
                </p>
                <p className="mt-1 text-xs text-[#475569] leading-snug">
                  {lowestPoint ? (
                    <>
                      Xảy ra tại <strong className="text-[#232B78]">{lowestPoint.weekLabel}</strong>{' '}
                      <span className="font-mono tabular-nums">
                        ({formatDateVN(lowestPoint.startDate)} – {formatDateVN(lowestPoint.endDate)})
                      </span>
                    </>
                  ) : (
                    'Chưa có lịch 13 tuần'
                  )}
                </p>
              </button>

              {/* 3) Còn phải thu / Còn phải trả (P1.1) */}
              <button
                type="button"
                onClick={() => setDrilldownKind('due_inflow_outflow')}
                className="group p-4 rounded-lg bg-[#F7F9FC] border border-[#DCE2F2] hover:border-[#1577AA] text-left transition-colors cursor-pointer"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1 min-w-0">
                    <p className="text-xs font-medium text-[#475569]">
                      3. Còn phải thu / Còn phải trả
                    </p>
                    <InfoTooltip
                      label="Giải thích Còn phải thu và Còn phải trả"
                      title="Nghĩa vụ còn lại tại ngày chốt"
                      content="Tổng nghĩa vụ còn lại tại ngày chốt trong phạm vi đang lọc (không giới hạn riêng một khoảng đến hạn). Khác với phần đã quá hạn và khác với dòng tiền dự kiến nằm trong 13 tuần."
                    />
                  </div>
                  <ArrowUpRight className="w-3.5 h-3.5 text-[#64748B] group-hover:text-[#1577AA] shrink-0" aria-hidden="true" />
                </div>
                <div className="mt-1.5 space-y-0.5 font-mono tabular-nums">
                  <p className="text-base font-semibold text-[#1577AA]">
                    Phải thu: {formatVND(kpiSummary.totalReceivable, true)}
                  </p>
                  <p className="text-base font-semibold text-[#DC2626]">
                    Phải trả: {formatVND(kpiSummary.totalRemainingExpense, true)}
                  </p>
                </div>
                <p className="mt-1 text-xs text-[#475569] leading-snug">
                  Nghĩa vụ còn lại tại ngày chốt · {scopedContracts.length} HĐ · {scopedExpenses.length} khoản chi
                </p>
              </button>

              {/* 4) Cảnh báo cần xử lý (P1.3 — không cộng tổng tiền cảnh báo) */}
              <button
                type="button"
                onClick={() => setDrilldownKind('action_required')}
                className={`group p-4 rounded-lg border text-left transition-colors cursor-pointer ${
                  kpiSummary.urgentActionCount > 0
                    ? 'bg-[#FEF6EE] border-[#DF8B42]/50 hover:border-[#DF8B42]'
                    : 'bg-[#F7F9FC] border-[#DCE2F2] hover:border-[#1577AA]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1 min-w-0">
                    <p className="text-xs font-medium text-[#475569]">4. Cảnh báo cần xử lý</p>
                    <InfoTooltip
                      label="Giải thích Cảnh báo cần xử lý"
                      title="Danh sách cảnh báo theo mức ưu tiên"
                      align="right"
                      content="Đếm số cảnh báo nghiệp vụ cần rà soát (quá hạn, thiếu ngày dự kiến, lệch phân bổ, thay đổi sau đối chiếu). Một số cảnh báo có thể liên quan cùng một khoản tiền nên không cộng gộp tổng tiền."
                    />
                  </div>
                  <ArrowUpRight className="w-3.5 h-3.5 text-[#64748B] group-hover:text-[#1577AA] shrink-0" aria-hidden="true" />
                </div>
                <p
                  className={`mt-1.5 text-2xl font-semibold font-mono tabular-nums ${
                    kpiSummary.urgentActionCount > 0
                      ? 'text-[#9A4A10]'
                      : actionItems.length > 0
                        ? 'text-[#232B78]'
                        : 'text-[#1577AA]'
                  }`}
                >
                  {actionItems.length} mục
                </p>
                <p className="mt-1 text-xs text-[#475569] leading-snug">
                  {actionItems.length > 0
                    ? `${kpiSummary.urgentActionCount} ưu tiên cao · ${actionItems.length - kpiSummary.urgentActionCount} cần rà soát`
                    : 'Không có cảnh báo cần xử lý'}
                </p>
              </button>
            </div>

            {/* Thanh tóm tắt tầng 5: Danh mục Đầu tư (NAV tách riêng tiền theo sổ) */}
            <button
              type="button"
              onClick={() => setDrilldownKind('investments')}
              className="w-full px-4 py-2.5 rounded-lg border border-[#DCE2F2] bg-white hover:bg-[#F8FAFE] flex flex-wrap items-center justify-between gap-2 text-xs text-left transition-colors cursor-pointer"
            >
              <span className="text-[#475569] flex flex-wrap items-center gap-1">
                <strong className="text-[#232B78]">
                  5. Danh mục Đầu tư tài chính (NAV tách riêng tiền theo sổ):
                </strong>
                <InfoTooltip
                  label="Giải thích NAV Đầu tư tách riêng tiền theo sổ"
                  title="Tách bạch NAV Đầu tư và Tiền theo sổ"
                  content="NAV là giá trị thị trường hiện tại của danh mục đầu tư (tiền gửi, trái phiếu, cổ phiếu/CCQ, góp vốn). Không cộng vào Số dư tiền theo sổ; chỉ dòng cổ tức/rút vốn có lịch mới đưa vào Dự báo 13 tuần."
                />
                <span className="font-mono tabular-nums font-semibold text-[#232B78] ml-0.5">
                  {formatVND(kpiSummary.totalInvestmentNav, true)}
                </span>
                <span className="text-[#9CA3AF] mx-1">·</span>
                <span
                  className={`font-mono tabular-nums ${
                    kpiSummary.investmentGain >= 0 ? 'text-[#1577AA]' : 'text-[#DC2626]'
                  }`}
                >
                  {kpiSummary.investmentGain >= 0 ? '+' : ''}
                  {formatVND(kpiSummary.investmentGain, true)} so với vốn gốc ({investmentPieData.weightedYield}
                  %/năm)
                </span>
              </span>
              <span className="font-medium text-[#1577AA] inline-flex items-center gap-1 whitespace-nowrap">
                Xem cấu thành
                <ArrowUpRight className="w-3.5 h-3.5" />
              </span>
            </button>
          </div>
        );

      case 'cashflow_13w':
        return (
          <CashflowSplitCharts
            buckets={forecast.buckets}
            compact
            subtitleNote={`Áp dụng ngày chốt ${formatDateVN(cutoffDateISO)} · Bấm vào bất kỳ tuần nào trên biểu đồ để xem cấu thành Thu – Chi của tuần đó`}
            onSelectWeek={(bucket) => {
              setSelectedWeekIndex(bucket.weekIndex);
              setDrilldownKind('lowest_13w');
            }}
          />
        );

      case 'action_required': {
        const mediumCount = actionItems.length - kpiSummary.urgentActionCount;
        const alertGroups = summarizeAlertCategories(actionItems);
        return (
          <div className="space-y-3">
            {actionItems.length === 0 ? (
              <div className="py-7 text-center text-sm text-[#4B5563]">
                Không có cảnh báo quá hạn, lệch phân bổ hay thay đổi sau đối chiếu nào trong phạm vi đang lọc.
              </div>
            ) : (
              <>
                {/* P1.3: Tóm tắt mức ưu tiên & nhóm cảnh báo — KHÔNG cộng tổng tiền chồng chéo */}
                <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-lg bg-[#F7F9FC] border border-[#E6EBF7] text-xs">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span className="font-semibold text-[#DC2626]">
                      {kpiSummary.urgentActionCount} ưu tiên cao
                    </span>
                    <span className="text-[#9CA3AF]" aria-hidden="true">·</span>
                    <span className="font-semibold text-[#9A4A10]">
                      {mediumCount} cần rà soát
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[#475569]">
                    {alertGroups.slice(0, 4).map((g) => (
                      <span key={g.key}>
                        {g.label}: <strong className="font-mono text-[#232B78]">{g.count}</strong>
                      </span>
                    ))}
                  </div>
                </div>

                <div className="divide-y divide-[#E6EBF7]">
                  {actionItems.slice(0, 6).map((item) => {
                    const related = findRelatedAlertSuggestion(item, actionItems);
                    return (
                      <div
                        key={item.id}
                        className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#475569]">
                            <span className="font-mono font-semibold text-[#232B78]">{item.code}</span>
                            <span aria-hidden="true">·</span>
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
                                <span aria-hidden="true">·</span>
                                <span>Phụ trách: {item.owner}</span>
                              </>
                            )}
                          </div>
                          <p className="text-sm font-medium text-[#111827] leading-snug">
                            {item.title}
                          </p>
                          <p className="text-xs text-[#475569] leading-relaxed">{item.detail}</p>
                          {related && (
                            <button
                              type="button"
                              onClick={() => setDrilldownKind('action_required')}
                              className="text-xs font-medium text-[#1577AA] hover:text-[#232B78] underline underline-offset-2 cursor-pointer"
                            >
                              {related.note}
                            </button>
                          )}
                        </div>
                        <div className="shrink-0 flex flex-wrap items-center justify-between sm:justify-end gap-2">
                          <span className="font-mono tabular-nums text-sm font-semibold text-[#232B78]">
                            {formatVND(item.amount, true)}
                          </span>
                          <div className="flex items-center gap-1.5">
                            {item.allowForecastEval && item.assessmentKey ? (
                              <button
                                type="button"
                                onClick={() =>
                                  openForecastOverdueEvaluation(item.assessmentKey!, {
                                    fromTab: 'dashboard',
                                    fromLabel: 'Tổng quan tài chính',
                                    note: `Đang đánh giá khoản quá hạn ${item.code} từ Tổng quan tài chính.`,
                                  })
                                }
                                className="min-h-[38px] px-3 py-1.5 rounded-[7px] bg-[#232B78] hover:bg-[#1B2261] text-white text-xs font-semibold whitespace-nowrap cursor-pointer"
                              >
                                Đánh giá thu hồi
                              </button>
                            ) : null}
                            <button
                              type="button"
                              onClick={() =>
                                openArchiveView({
                                  subTab: item.targetTab,
                                  search: item.code,
                                  onlyNeedsAttention:
                                    item.targetTab === 'contracts' || item.targetTab === 'expenses',
                                  returnContext: {
                                    fromTab: 'dashboard',
                                    fromLabel: 'Tổng quan tài chính',
                                    note: `Đang lọc bản ghi đích ${item.code} từ mục Việc cần xử lý.`,
                                  },
                                })
                              }
                              className="min-h-[38px] inline-flex items-center gap-1 px-3 py-1.5 rounded-[7px] border border-[#DCE2F2] bg-white hover:bg-[#EDF7FD] hover:border-[#1577AA]/40 text-xs font-semibold text-[#1577AA] whitespace-nowrap cursor-pointer"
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
                <div className="pt-2 border-t border-[#DCE2F2] flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="text-[#475569]">
                    Đang hiển thị {Math.min(6, actionItems.length)}/{actionItems.length} cảnh báo (không cộng gộp tổng tiền giữa các cảnh báo)
                  </span>
                  <button
                    type="button"
                    onClick={() => setDrilldownKind('action_required')}
                    className="font-semibold text-[#1577AA] hover:text-[#232B78] hover:underline inline-flex items-center gap-1 cursor-pointer"
                  >
                    Xem &amp; lọc toàn bộ danh sách ({actionItems.length})
                    <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              </>
            )}
          </div>
        );
      }

      case 'investment_snapshot':
        return (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-center">
            <div className="h-[200px] w-full">
              {investmentPieData.slices.length === 0 ? (
                <div className="h-full flex items-center justify-center text-xs text-[#6B7280]">
                  Chưa có danh mục đầu tư
                </div>
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={investmentPieData.slices}
                      dataKey="value"
                      nameKey="name"
                      innerRadius={50}
                      outerRadius={80}
                      paddingAngle={2}
                    >
                      {investmentPieData.slices.map((s) => (
                        <Cell key={s.assetClass} fill={s.color} />
                      ))}
                    </Pie>
                    <Tooltip
                      formatter={(value: unknown) => [formatVND(Number(value), true), 'Giá trị NAV']}
                      contentStyle={{ borderRadius: 8, borderColor: '#DCE2F2', fontSize: 12 }}
                    />
                  </PieChart>
                </ResponsiveContainer>
              )}
            </div>
            <div className="space-y-2.5">
              {investmentPieData.slices.map((s) => (
                <div key={s.assetClass} className="flex items-center justify-between text-xs">
                  <span className="flex items-center gap-2 text-[#374151]">
                    <span
                      className="w-2.5 h-2.5 rounded-xs shrink-0"
                      style={{ backgroundColor: s.color }}
                    />
                    {s.name}
                  </span>
                  <span className="font-mono tabular-nums text-[#232B78] font-medium">
                    {formatVND(s.value, true)} ({s.pct}%)
                  </span>
                </div>
              ))}
              <div className="pt-2 border-t border-[#DCE2F2] flex items-center justify-between text-xs">
                <span className="text-[#4B5563]">Lợi suất gia quyền</span>
                <button
                  type="button"
                  onClick={() => setActiveTab('investments')}
                  className="font-semibold text-[#1577AA] hover:text-[#1577AA] inline-flex items-center gap-1 cursor-pointer"
                >
                  {investmentPieData.weightedYield}%/năm · Chi tiết
                  <ArrowUpRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>
        );

      case 'revenue_mix':
        return (
          <div className="space-y-3">
            <div className="h-[220px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={revenueMixData.map((r) => ({
                    ...r,
                    daThu: Math.round(r.received / 1_000_000),
                    conThu: Math.round(r.remaining / 1_000_000),
                  }))}
                  margin={{ top: 8, right: 12, left: 0, bottom: 0 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#E6EBF7" vertical={false} />
                  <XAxis
                    dataKey="label"
                    tick={{ fontSize: 12, fill: '#374151' }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    tick={{ fontSize: 11, fill: '#4B5563' }}
                    axisLine={false}
                    tickLine={false}
                    tickFormatter={(v) => `${v}tr`}
                  />
                  <Tooltip
                    formatter={(value: unknown, name?: string | number) => [
                      `${new Intl.NumberFormat('vi-VN').format(Number(value))} triệu ₫`,
                      name === 'daThu' ? 'Đã thu theo lịch' : 'Còn phải thu',
                    ]}
                    contentStyle={{ borderRadius: 8, borderColor: '#DCE2F2', fontSize: 12 }}
                  />
                  <Legend
                    wrapperStyle={{ fontSize: 12 }}
                    formatter={(v) => (v === 'daThu' ? 'Đã thu (triệu ₫)' : 'Còn phải thu (triệu ₫)')}
                  />
                  <Bar
                    dataKey="daThu"
                    stackId="rev"
                    fill="#1D95D1"
                    radius={[0, 0, 4, 4]}
                    maxBarSize={48}
                    className="cursor-pointer"
                    onClick={(data) => {
                      const t = (data as { type?: ContractType }).type;
                      if (t) setCrossContractType((prev) => (prev === t ? null : t));
                    }}
                  />
                  <Bar
                    dataKey="conThu"
                    stackId="rev"
                    fill="#C8D3F5"
                    radius={[4, 4, 0, 0]}
                    maxBarSize={48}
                    className="cursor-pointer"
                    onClick={(data) => {
                      const t = (data as { type?: ContractType }).type;
                      if (t) setCrossContractType((prev) => (prev === t ? null : t));
                    }}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#DCE2F2] text-xs text-[#4B5563]">
              <span>Bấm vào cột để lọc chéo toàn Dashboard theo loại hợp đồng</span>
              <span className="font-mono tabular-nums text-[#232B78]">
                Định kỳ: {revenueMixData[0].count} HĐ · Dự án: {revenueMixData[1].count} HĐ
              </span>
            </div>
          </div>
        );

      case 'expense_discipline':
        return (
          <div className="space-y-3">
            <div className="h-[195px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={expenseDisciplineData.chart.map((g) => ({
                    ...g,
                    duKien: Math.round(g.planned / 1_000_000),
                    phatSinh: Math.round(g.effective / 1_000_000),
                    daChi: Math.round(g.paid / 1_000_000),
                  }))}
                  margin={{ top: 8, right: 12, left: 0, bottom: 0 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#E6EBF7" vertical={false} />
                  <XAxis
                    dataKey="label"
                    tick={{ fontSize: 12, fill: '#374151' }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    tick={{ fontSize: 11, fill: '#4B5563' }}
                    axisLine={false}
                    tickLine={false}
                    tickFormatter={(v) => `${v}tr`}
                  />
                  <Tooltip
                    formatter={(value: unknown, name?: string | number) => [
                      `${new Intl.NumberFormat('vi-VN').format(Number(value))} triệu ₫`,
                      name === 'duKien'
                        ? 'Ngân sách dự kiến'
                        : name === 'phatSinh'
                          ? 'Nghĩa vụ phát sinh'
                          : 'Đã thanh toán',
                    ]}
                    contentStyle={{ borderRadius: 8, borderColor: '#DCE2F2', fontSize: 12 }}
                  />
                  <Legend
                    wrapperStyle={{ fontSize: 12 }}
                    formatter={(v) =>
                      v === 'duKien'
                        ? 'Ngân sách dự kiến'
                        : v === 'phatSinh'
                          ? 'Nghĩa vụ phát sinh'
                          : 'Đã thanh toán'
                    }
                  />
                  <Bar
                    dataKey="duKien"
                    fill="#94A3B8"
                    radius={[4, 4, 0, 0]}
                    maxBarSize={28}
                    className="cursor-pointer"
                    onClick={(d) => {
                      const pt = (d as { planType?: ExpensePlanType }).planType;
                      if (pt) setCrossExpensePlan((prev) => (prev === pt ? null : pt));
                    }}
                  />
                  <Bar
                    dataKey="phatSinh"
                    fill="#232B78"
                    radius={[4, 4, 0, 0]}
                    maxBarSize={28}
                    className="cursor-pointer"
                    onClick={(d) => {
                      const pt = (d as { planType?: ExpensePlanType }).planType;
                      if (pt) setCrossExpensePlan((prev) => (prev === pt ? null : pt));
                    }}
                  />
                  <Bar dataKey="daChi" fill="#1D95D1" radius={[4, 4, 0, 0]} maxBarSize={28} />
                </BarChart>
              </ResponsiveContainer>
            </div>
            <div className="pt-2 border-t border-[#DCE2F2] flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-[#4B5563]">
                Cố định:{' '}
                <strong className="font-mono tabular-nums text-[#232B78]">
                  {formatVND(expenseDisciplineData.fixedTotal, true)}
                </strong>
                {' · '}
                Biến đổi:{' '}
                <strong className="font-mono tabular-nums text-[#232B78]">
                  {formatVND(expenseDisciplineData.variableTotal, true)}
                </strong>
              </span>
              <span className="font-mono tabular-nums text-[#DC2626]">
                Chênh lệch phát sinh so với dự kiến:{' '}
                {expenseDisciplineData.totalVariance >= 0 ? '+' : ''}
                {formatVND(expenseDisciplineData.totalVariance, true)}
              </span>
            </div>
          </div>
        );

      case 'monthly_reconciliation':
        return (
          <div className="space-y-3">
            <div className="h-[220px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={monthlyData.map((m) => ({
                    label: m.label,
                    hoatDongThuan: Math.round((m.operatingIn - m.operatingOut) / 1_000_000),
                    dongTienKhac: Math.round((m.otherIn - m.otherOut) / 1_000_000),
                    noiBo: Math.round(
                      (m.crossPeriodInternalNet + m.unmatchedInternalNet) / 1_000_000,
                    ),
                  }))}
                  margin={{ top: 8, right: 12, left: 0, bottom: 0 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#E6EBF7" vertical={false} />
                  <XAxis
                    dataKey="label"
                    tick={{ fontSize: 11, fill: '#4B5563' }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    tick={{ fontSize: 11, fill: '#4B5563' }}
                    axisLine={false}
                    tickLine={false}
                    tickFormatter={(v) => `${v}tr`}
                  />
                  <Tooltip
                    formatter={(value: unknown, name?: string | number) => [
                      `${new Intl.NumberFormat('vi-VN').format(Number(value))} triệu ₫`,
                      name === 'hoatDongThuan'
                        ? 'Hoạt động kinh doanh thuần'
                        : name === 'dongTienKhac'
                          ? 'Dòng tiền đầu tư khác'
                          : 'Ngoại lệ chuyển nội bộ',
                    ]}
                    contentStyle={{ borderRadius: 8, borderColor: '#DCE2F2', fontSize: 12 }}
                  />
                  <Legend
                    wrapperStyle={{ fontSize: 12 }}
                    formatter={(v) =>
                      v === 'hoatDongThuan'
                        ? 'Hoạt động thuần'
                        : v === 'dongTienKhac'
                          ? 'Dòng tiền khác'
                          : 'Ngoại lệ chuyển nội bộ'
                    }
                  />
                  <Bar dataKey="hoatDongThuan" fill="#1D95D1" radius={[4, 4, 0, 0]} maxBarSize={26} />
                  <Bar dataKey="dongTienKhac" fill="#232B78" radius={[4, 4, 0, 0]} maxBarSize={26} />
                  <Bar dataKey="noiBo" fill="#D97706" radius={[4, 4, 0, 0]} maxBarSize={26} />
                </BarChart>
              </ResponsiveContainer>
            </div>
            <div className="pt-2 border-t border-[#DCE2F2] flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[#4B5563]">
                <span className="font-medium text-[#1577AA]">
                  Đã đối chiếu ({selectedYear}): {monthlyStatusSummary.reconciled}/
                  {monthlyStatusSummary.totalActive} tháng
                </span>
                {monthlyStatusSummary.unreconciled > 0 && (
                  <span className="text-[#D97706]">
                    Chưa đối chiếu: {monthlyStatusSummary.unreconciled}
                  </span>
                )}
                {monthlyStatusSummary.discrepancy > 0 && (
                  <span className="text-[#DC2626] font-medium">
                    Có chênh lệch: {monthlyStatusSummary.discrepancy}
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={() => openArchiveView({ subTab: 'reconciliation' })}
                className="font-medium text-[#1577AA] hover:text-[#1577AA] inline-flex items-center gap-1 cursor-pointer"
              >
                Đối chiếu sao kê
                <ArrowUpRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        );

      case 'receipt_timeliness':
        return (
          <div className="space-y-3">
            <div className="h-[195px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  layout="vertical"
                  data={receiptTimeliness.chart.map((c) => ({
                    ...c,
                    trieu: Math.round(c.amount / 1_000_000),
                  }))}
                  margin={{ top: 4, right: 16, left: 10, bottom: 0 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#E6EBF7" horizontal={false} />
                  <XAxis
                    type="number"
                    tick={{ fontSize: 11, fill: '#4B5563' }}
                    axisLine={false}
                    tickLine={false}
                    tickFormatter={(v) => `${v}tr`}
                  />
                  <YAxis
                    type="category"
                    dataKey="label"
                    width={104}
                    tick={{ fontSize: 12, fill: '#374151' }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    formatter={(value: unknown) => [
                      `${new Intl.NumberFormat('vi-VN').format(Number(value))} triệu ₫`,
                      'Giá trị thực thu',
                    ]}
                    contentStyle={{ borderRadius: 8, borderColor: '#DCE2F2', fontSize: 12 }}
                  />
                  <Bar dataKey="trieu" radius={[0, 4, 4, 0]} maxBarSize={24}>
                    {receiptTimeliness.chart.map((entry) => (
                      <Cell key={entry.label} fill={entry.fill} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
            <div className="pt-2 border-t border-[#DCE2F2] flex items-center justify-between text-xs text-[#4B5563]">
              <span>Tổng số giao dịch thực thu: {receiptTimeliness.rows.length} dòng</span>
              <span className="font-mono tabular-nums text-[#232B78]">
                Lệch trung bình:{' '}
                {receiptTimeliness.avgDelay > 0
                  ? `+${receiptTimeliness.avgDelay}`
                  : receiptTimeliness.avgDelay}{' '}
                ngày
              </span>
            </div>
          </div>
        );

      case 'entity_treasury':
        return (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-[#DCE2F2] text-xs text-[#4B5563]">
                  <th className="py-2 text-left font-medium">Pháp nhân</th>
                  <th className="py-2 text-right font-medium">Số dư tiền theo sổ</th>
                  <th className="py-2 text-right font-medium">Phải thu</th>
                  <th className="py-2 text-right font-medium">Chi còn phải trả</th>
                  <th className="py-2 text-right font-medium">NAV Đầu tư</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E6EBF7]">
                {entityTreasuryRows.map((row) => {
                  const isActive = entityFilter === row.entity.id;
                  return (
                    <tr
                      key={row.entity.id}
                      tabIndex={0}
                      role="button"
                      aria-pressed={isActive}
                      aria-label={`Lọc theo pháp nhân ${row.entity.shortName}`}
                      onClick={() => setEntityFilter(isActive ? 'ALL' : row.entity.id)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setEntityFilter(isActive ? 'ALL' : row.entity.id);
                        }
                      }}
                      className={`cursor-pointer transition-colors focus-visible:outline-2 focus-visible:outline-[#1D95D1] ${
                        isActive ? 'bg-[#EDF7FD]' : 'hover:bg-[#F7F9FC]'
                      }`}
                    >
                      <td className="py-2.5 pr-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <KnaEntityGlyph
                            entityId={row.entity.id}
                            entityName={row.entity.name || row.entity.shortName}
                            className="h-7 w-14"
                          />
                          <div className="min-w-0">
                            <p className="font-medium text-[#232B78] truncate">{row.entity.shortName}</p>
                            <p className="text-xs text-[#475569] font-mono">{row.entity.code}</p>
                          </div>
                        </div>
                      </td>
                      <td className="py-2.5 text-right font-mono tabular-nums text-[#111827]">
                        {formatVND(row.cash, true)}
                      </td>
                      <td className="py-2.5 text-right font-mono tabular-nums text-[#1577AA]">
                        {formatVND(row.receivable, true)}
                      </td>
                      <td className="py-2.5 text-right font-mono tabular-nums text-[#DC2626]">
                        {formatVND(row.payable, true)}
                      </td>
                      <td className="py-2.5 text-right font-mono tabular-nums text-[#232B78]">
                        {formatVND(row.nav, true)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        );

      case 'liquidity_shared_fund':
        return (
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
                  note: 'Mở đối chiếu sao kê ngân hàng để xác minh thanh khoản.',
                },
              })
            }
          />
        );

      case 'budget_ap_obligations':
        return <BudgetApObligationsWidget analytics={cfoAnalytics} />;

      case 'ar_aging_top5':
        return <ArAgingTop5Widget analytics={cfoAnalytics} />;

      case 'three_way_recon_fva':
        return <ThreeWayReconFvaWidget analytics={cfoAnalytics} />;

      case 'three_scenario_idle_cash':
        return (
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
                  note: 'Hoàn thành đối chiếu 100% sao kê ngân hàng để mở khóa hạn mức xem xét đầu tư.',
                },
              })
            }
          />
        );

      default:
        return null;
    }
  };

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* Banner điều hành gọn nhẹ (giảm chiều cao trên mobile để KPI hiển thị ngay) */}
      <section className="rounded-xl bg-gradient-to-br from-[#1A2060] via-[#232B78] to-[#2D3791] text-white px-4 py-3.5 sm:px-5 sm:py-4">
        <div className="flex items-center justify-between gap-3">
          <div className="space-y-0.5 min-w-0">
            <h1 className="font-editorial text-lg sm:text-2xl font-semibold tracking-tight text-balance">
              Tổng quan tài chính
            </h1>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#D5DDF7]">
              <span>{entityLabel}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">
                Ngày chốt: {formatDateVN(cutoffDateISO)}
              </span>
              <span className="hidden md:inline" aria-hidden="true">
                ·
              </span>
              <span className="hidden md:inline">
                Cập nhật:{' '}
                {isSyncingSheet
                  ? 'Đang cập nhật...'
                  : workspace.lastSheetsSyncAt
                    ? new Date(workspace.lastSheetsSyncAt).toLocaleString('vi-VN', {
                        day: '2-digit',
                        month: '2-digit',
                        year: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                      })
                    : 'Chưa đồng bộ'}
              </span>
            </div>
          </div>

          {/* P2.1: Bộ chọn góc nhìn điều hành (Hợp nhất · CFO · CEO) & điểm tùy chỉnh bố cục */}
          <div className="flex flex-wrap items-center justify-end gap-2 shrink-0">
            <div
              role="group"
              aria-label="Chọn góc nhìn điều hành"
              className="inline-flex items-center rounded-[7px] bg-white/10 border border-white/20 p-0.5 text-xs"
            >
              {(
                [
                  { id: 'consolidated', label: 'Hợp nhất' },
                  { id: 'cfo', label: 'Góc nhìn CFO' },
                  { id: 'ceo', label: 'Góc nhìn CEO' },
                ] as Array<{ id: ExecutiveDashboardLens; label: string }>
              ).map((item) => {
                const active = executiveLens === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      setExecutiveLens(item.id);
                      if (item.id !== 'consolidated' && isCustomizing) {
                        setIsCustomizing(false);
                      }
                    }}
                    className={`min-h-[34px] px-2.5 sm:px-3 rounded-[5px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                      active
                        ? 'bg-white text-[#232B78] font-semibold'
                        : 'text-[#DCE4FA] hover:text-white'
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>
            {isCustomizing && (
              <button
                type="button"
                onClick={() => setIsCustomizing(false)}
                className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-[7px] bg-[#FEF6EE] text-[#7C3F12] border border-[#DF8B42] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Check className="w-3.5 h-3.5" aria-hidden="true" />
                Xong sắp xếp
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowWidgetDrawer(true)}
              className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-[7px] bg-[#1577AA] hover:bg-[#11648F] text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Tùy chỉnh giao diện</span>
            </button>
          </div>
        </div>
      </section>

      {/* Thanh phạm vi báo cáo nhất quán trên cả Desktop & Mobile */}
      <ReportScopeBar
        extraScopeLabel={
          crossContractType || crossExpensePlan || executiveLens !== 'consolidated'
            ? [
                executiveLens === 'cfo'
                  ? 'Góc nhìn: CFO (6 câu hỏi thanh khoản & kiểm soát)'
                  : executiveLens === 'ceo'
                    ? 'Góc nhìn: CEO (5 câu hỏi tăng trưởng & vốn nhàn rỗi)'
                    : null,
                crossContractType === 'recurring'
                  ? 'Lọc chéo: Tư vấn thường xuyên'
                  : crossContractType === 'project'
                    ? 'Lọc chéo: Hợp đồng dự án'
                    : null,
                crossExpensePlan === 'planned'
                  ? 'Lọc chéo: Chi phí trong kế hoạch'
                  : crossExpensePlan === 'unplanned'
                    ? 'Lọc chéo: Chi phí ngoài kế hoạch'
                    : null,
              ]
                .filter(Boolean)
                .join(' · ')
            : undefined
        }
        hasLocalFilters={Boolean(
          crossContractType || crossExpensePlan || executiveLens !== 'consolidated',
        )}
        onResetLocalFilters={() => {
          setCrossContractType(null);
          setCrossExpensePlan(null);
          setExecutiveLens('consolidated');
        }}
      />

      {/* Khối tóm tắt điều hành theo góc nhìn Hợp nhất / CFO / CEO từ 3 nguồn nâng cấp */}
      <ExecutiveLensBrief
        lens={executiveLens}
        analytics={cfoAnalytics}
        onOpenForecast={() => setActiveTab('forecast')}
        onOpenAdminSources={() => setActiveTab('admin')}
      />

      {/* P2.5: Hướng dẫn nhanh lần đầu (đóng được, không chặn thao tác) */}
      <FirstTimeIntroCard />

      {/* Báo lỗi tại chỗ kèm nút Thử lại khi đồng bộ / tải sổ gặp sự cố */}
      {lastSyncError && (
        <InlineErrorCard
          message={lastSyncError}
          onRetry={() => syncLiveGoogleSheetNow(false, 'manual')}
          retryLabel="Đồng bộ lại"
          busy={isSyncingSheet}
        />
      )}

      {isCustomizing && (
        <div className="rounded-lg bg-[#EDF7FD] border border-[#1577AA]/30 px-4 py-2.5 text-xs sm:text-sm text-[#232B78] flex flex-wrap items-center justify-between gap-2">
          <span>
            Đang bật chế độ sắp xếp: kéo thả trực tiếp các khối trên máy tính hoặc dùng nút{' '}
            <strong>Lên / Xuống / Ẩn</strong> ở tiêu đề từng khối thông tin.
          </span>
          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={resetDashboardLayout}
              className="inline-flex items-center gap-1 text-xs font-medium text-[#475569] hover:text-[#232B78] cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              Khôi phục mặc định
            </button>
            <button
              type="button"
              onClick={() => setIsCustomizing(false)}
              className="text-xs font-semibold text-[#1577AA] hover:underline cursor-pointer"
            >
              Hoàn tất
            </button>
          </div>
        </div>
      )}

      {/* Trạng thái trống khi bộ lọc không có bản ghi */}
      {!hasAnyScopedData ? (
        <EmptyStateCard
          title="Không có dữ liệu phù hợp bộ lọc hiện tại"
          description="Pháp nhân hoặc điều kiện lọc chéo bạn đang chọn chưa có hợp đồng, khoản chi, đầu tư hay tài khoản ngân hàng nào."
          actionLabel="Đưa bộ lọc về toàn hệ thống"
          onAction={() => {
            setEntityFilter('ALL');
            setCrossContractType(null);
            setCrossExpensePlan(null);
            resetCutoffDate();
          }}
        />
      ) : (
        /* Lưới 12 cột ưu tiên KPI lên đầu (Desktop kéo thả + Mobile nút chạm ≥ 44px) */
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-5">
          {visibleWidgets.map((widget, idx) => {
            const meta = WIDGET_CATALOG[widget.id];
            const colClass = widget.span === 12 ? 'lg:col-span-12' : 'lg:col-span-6';
            const isBeingDragged = draggedId === widget.id;
            const isDropTarget = dragOverId === widget.id && draggedId && draggedId !== widget.id;

            if (widget.id === 'financial_overview' && !isCustomizing) {
              return (
                <div key={widget.id} className="lg:col-span-12">
                  {renderWidgetBody(widget)}
                </div>
              );
            }

            return (
              <article
                key={widget.id}
                draggable={isCustomizing}
                onDragStart={(e) => {
                  if (!isCustomizing) return;
                  setDraggedId(widget.id);
                  e.dataTransfer.effectAllowed = 'move';
                  e.dataTransfer.setData('text/plain', widget.id);
                }}
                onDragOver={(e) => {
                  if (!isCustomizing || !draggedId) return;
                  e.preventDefault();
                  e.dataTransfer.dropEffect = 'move';
                  if (dragOverId !== widget.id) setDragOverId(widget.id);
                }}
                onDragLeave={() => {
                  if (dragOverId === widget.id) setDragOverId(null);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  if (draggedId) reorderWidgets(draggedId, widget.id);
                  setDraggedId(null);
                  setDragOverId(null);
                }}
                onDragEnd={() => {
                  setDraggedId(null);
                  setDragOverId(null);
                }}
                className={`${colClass} bg-white rounded-xl border transition-all duration-150 ${
                  isDropTarget
                    ? 'border-[#1D95D1] border-dashed ring-2 ring-[#1D95D1]/25'
                    : 'border-[#DCE2F2]'
                } ${isBeingDragged ? 'opacity-50 scale-[0.99]' : 'opacity-100'} ${
                  isCustomizing ? 'lg:cursor-grab lg:active:cursor-grabbing' : ''
                }`}
              >
                <div className="px-4 sm:px-5 py-3.5 sm:py-4 border-b border-[#E6EBF7] flex items-start justify-between gap-3">
                  <div className="flex items-start gap-2.5 min-w-0">
                    {isCustomizing && (
                      <span
                        className="hidden lg:inline-block mt-0.5 text-[#1577AA] shrink-0"
                        title="Kéo để thay đổi vị trí"
                      >
                        <GripVertical className="w-4 h-4" />
                      </span>
                    )}
                    <div className="min-w-0">
                      <h2 className="text-sm font-semibold text-[#232B78] truncate">{meta.title}</h2>
                      <p className="text-xs text-[#6B7280] mt-0.5 truncate">{meta.subtitle}</p>
                    </div>
                  </div>

                  {isCustomizing ? (
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => moveWidgetByStep(widget.id, -1)}
                        aria-label={`Đưa ${meta.title} lên trên`}
                        className="min-w-[40px] min-h-[40px] sm:min-w-[32px] sm:min-h-[32px] flex items-center justify-center rounded-lg hover:bg-[#EEF1F9] text-[#4B5563] disabled:opacity-30 cursor-pointer"
                      >
                        <ArrowUp className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === visibleWidgets.length - 1}
                        onClick={() => moveWidgetByStep(widget.id, 1)}
                        aria-label={`Đưa ${meta.title} xuống dưới`}
                        className="min-w-[40px] min-h-[40px] sm:min-w-[32px] sm:min-h-[32px] flex items-center justify-center rounded-lg hover:bg-[#EEF1F9] text-[#4B5563] disabled:opacity-30 cursor-pointer"
                      >
                        <ArrowDown className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                      </button>
                      {meta.allowHalfWidth && (
                        <button
                          type="button"
                          onClick={() => toggleWidgetSpan(widget.id)}
                          title={widget.span === 12 ? 'Thu gọn 1/2 hàng' : 'Mở rộng toàn hàng'}
                          className="hidden lg:flex w-8 h-8 items-center justify-center rounded-lg hover:bg-[#EEF1F9] text-[#4B5563] cursor-pointer"
                        >
                          {widget.span === 12 ? (
                            <Columns2 className="w-3.5 h-3.5" />
                          ) : (
                            <Maximize2 className="w-3.5 h-3.5" />
                          )}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => toggleWidgetVisibility(widget.id)}
                        aria-label={`Ẩn ${meta.title}`}
                        className="min-w-[40px] min-h-[40px] sm:min-w-[32px] sm:min-h-[32px] flex items-center justify-center rounded-lg hover:bg-[#FEF2F2] text-[#6B7280] hover:text-[#DC2626] cursor-pointer"
                      >
                        <EyeOff className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                      </button>
                    </div>
                  ) : (
                    <div className="shrink-0">
                      {widget.id === 'cashflow_13w' && (
                        <button
                          type="button"
                          onClick={() => setActiveTab('forecast')}
                          className="text-xs font-medium text-[#1577AA] hover:text-[#1577AA] inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
                        >
                          Mở dự báo
                          <ArrowUpRight className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {widget.id === 'action_required' && (
                        <button
                          type="button"
                          onClick={() => setDrilldownKind('action_required')}
                          className="text-xs font-medium text-[#1577AA] hover:text-[#1577AA] inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
                        >
                          Tất cả ({actionItems.length})
                          <ArrowUpRight className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  )}
                </div>
                <div className="p-4 sm:p-5">{renderWidgetBody(widget)}</div>
              </article>
            );
          })}
        </div>
      )}

      {/* Dải 3 trạng thái độc lập về độ tin cậy đặt gọn phía dưới để KPI & Việc cần xử lý hiển thị sớm nhất */}
      <DataCompletenessBanner
        compact
        actionAlertsTotal={actionItems.length}
        actionAlertsHigh={kpiSummary.urgentActionCount}
      />

      {/* Ngăn kéo Truy xuất Cấu thành KPI & Cảnh báo về tận nguồn */}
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
        liquidityMetrics={cfoAnalytics.liquidity.standardized}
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

      {/* Ngăn kéo Tùy chỉnh giao diện hợp nhất (P2.1: Bố cục mẫu + Chế độ kéo thả + Khối thông tin) */}
      {showWidgetDrawer && (
        <div
          className="fixed inset-0 z-50 bg-[#232B78]/55 flex justify-end"
          role="dialog"
          aria-modal="true"
          aria-label="Tùy chỉnh giao diện Tổng quan tài chính"
          onClick={() => setShowWidgetDrawer(false)}
        >
          <div
            ref={widgetDrawerRef}
            tabIndex={-1}
            className="w-full max-w-md bg-white h-full flex flex-col border-l border-[#DCE2F2] focus:outline-none"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 sm:px-6 py-4 border-b border-[#DCE2F2] flex items-center justify-between">
              <div>
                <h2 className="font-editorial text-lg font-semibold text-[#232B78]">
                  Tùy chỉnh giao diện
                </h2>
                <p className="text-xs text-[#475569] mt-0.5">
                  Chọn bố cục mẫu, bật sắp xếp kéo thả hoặc ẩn/hiện từng khối thông tin
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowWidgetDrawer(false)}
                aria-label="Đóng bảng tùy chỉnh giao diện"
                className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-lg text-[#4B5563] hover:bg-[#F7F9FC] cursor-pointer"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-5">
              {/* Nhóm 1: Bố cục mẫu */}
              <div className="space-y-2">
                <h3 className="text-xs font-semibold text-[#232B78]">Bố cục mẫu nhanh</h3>
                <div className="grid grid-cols-1 gap-2">
                  {(['executive', 'receivables_cost', 'capital_treasury'] as Array<
                    Exclude<DashboardPresetId, 'custom'>
                  >).map((presetKey) => {
                    const active = dashboardLayout.activePreset === presetKey;
                    return (
                      <button
                        key={presetKey}
                        type="button"
                        onClick={() => applyDashboardPreset(presetKey)}
                        className={`w-full p-3 rounded-lg border text-left transition-colors cursor-pointer ${
                          active
                            ? 'border-[#1577AA] bg-[#EDF7FD] text-[#232B78]'
                            : 'border-[#DCE2F2] bg-white hover:bg-[#F7F9FC] text-[#232B78]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold">
                            {DASHBOARD_PRESETS[presetKey].label}
                          </span>
                          {active && <Check className="w-4 h-4 text-[#1577AA]" aria-hidden="true" />}
                        </div>
                        <p className="text-xs text-[#475569] mt-0.5 leading-snug">
                          {DASHBOARD_PRESETS[presetKey].description}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Nhóm 2: Bật/tắt kéo thả trực tiếp */}
              <div className="p-3.5 rounded-lg border border-[#DCE2F2] bg-[#F7F9FC] flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-[#232B78]">
                    Chế độ sắp xếp trực tiếp trên trang
                  </p>
                  <p className="text-xs text-[#475569] mt-0.5">
                    Bật kéo thả hoặc đổi độ rộng từng khối ngay trên màn hình chính.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setIsCustomizing((prev) => !prev);
                    setShowWidgetDrawer(false);
                  }}
                  className={`min-h-[40px] px-3 py-1.5 rounded-[7px] text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                    isCustomizing
                      ? 'bg-[#FEF6EE] text-[#7C3F12] border border-[#DF8B42]'
                      : 'bg-[#232B78] text-white hover:bg-[#1B2261]'
                  }`}
                >
                  {isCustomizing ? 'Đang bật' : 'Bật sắp xếp'}
                </button>
              </div>

              {/* Nhóm 3: Danh sách khối thông tin */}
              <div className="space-y-2.5">
                <h3 className="text-xs font-semibold text-[#232B78]">
                  Khối thông tin ({visibleWidgets.length}/{dashboardLayout.widgets.length} đang hiện)
                </h3>
                {dashboardLayout.widgets.map((w, idx) => {
                  const meta = WIDGET_CATALOG[w.id];
                  return (
                    <div
                      key={w.id}
                      className={`p-3.5 rounded-xl border space-y-2.5 ${
                        w.visible ? 'border-[#1577AA]/40 bg-[#EDF7FD]/40' : 'border-[#DCE2F2] bg-white'
                      }`}
                    >
                      <div className="min-w-0">
                        <p className="text-xs text-[#475569]">{meta.category}</p>
                        <p className="text-sm font-semibold text-[#232B78] mt-0.5">{meta.title}</p>
                        <p className="text-xs text-[#475569] mt-0.5 leading-snug">{meta.subtitle}</p>
                      </div>
                      <div className="flex items-center justify-between gap-2 pt-1">
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={() => moveWidgetByStep(w.id, -1, true)}
                            aria-label={`Đưa ${meta.title} lên`}
                            className="min-h-[40px] px-2.5 rounded-lg border border-[#DCE2F2] bg-white hover:bg-[#F7F9FC] text-xs font-medium text-[#374151] inline-flex items-center gap-1 disabled:opacity-35 cursor-pointer"
                          >
                            <ArrowUp className="w-3.5 h-3.5" aria-hidden="true" />
                            Lên
                          </button>
                          <button
                            type="button"
                            disabled={idx === dashboardLayout.widgets.length - 1}
                            onClick={() => moveWidgetByStep(w.id, 1, true)}
                            aria-label={`Đưa ${meta.title} xuống`}
                            className="min-h-[40px] px-2.5 rounded-lg border border-[#DCE2F2] bg-white hover:bg-[#F7F9FC] text-xs font-medium text-[#374151] inline-flex items-center gap-1 disabled:opacity-35 cursor-pointer"
                          >
                            <ArrowDown className="w-3.5 h-3.5" aria-hidden="true" />
                            Xuống
                          </button>
                        </div>
                        <button
                          type="button"
                          onClick={() => toggleWidgetVisibility(w.id)}
                          className={`min-h-[40px] inline-flex items-center gap-1.5 px-3 rounded-[7px] text-xs font-semibold shrink-0 cursor-pointer transition-colors ${
                            w.visible
                              ? 'bg-[#1577AA] text-white hover:bg-[#11648F]'
                              : 'bg-[#EEF1F9] text-[#232B78] hover:bg-[#DCE2F2]'
                          }`}
                        >
                          {w.visible ? (
                            <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                          ) : (
                            <EyeOff className="w-3.5 h-3.5" aria-hidden="true" />
                          )}
                          {w.visible ? 'Đang hiện' : 'Đang ẩn'}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="px-5 sm:px-6 py-4 border-t border-[#DCE2F2] flex items-center justify-between">
              <button
                type="button"
                onClick={resetDashboardLayout}
                className="min-h-[40px] inline-flex items-center gap-1.5 text-xs font-medium text-[#475569] hover:text-[#232B78] cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                Khôi phục mặc định
              </button>
              <button
                type="button"
                onClick={() => setShowWidgetDrawer(false)}
                className="min-h-[40px] px-4 py-2 text-xs font-semibold rounded-[7px] bg-[#232B78] text-white hover:bg-[#1B2261] cursor-pointer"
              >
                Xong
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
