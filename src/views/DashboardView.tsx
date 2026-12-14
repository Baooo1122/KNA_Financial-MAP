import React, { useMemo, useState } from 'react';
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
  RotateCcw,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Legend,
  Line,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { DataCompletenessBanner } from '../components/DataCompletenessBanner.tsx';
import { useFinance } from '../context/FinanceContext.tsx';
import { DASHBOARD_PRESETS } from '../domain/demoData.ts';
import {
  analyzeReceiptAllocations,
  compute13WeekForecast,
  computeContractSummary,
  computeEntityCurrentCash,
  computeExpenseMetrics,
  computeMonthlyReconciliation,
  computeReceiptTimeliness,
  formatDateVN,
  formatVND,
  isActiveRecord,
} from '../domain/engine.ts';
import type {
  ContractType,
  DashboardPresetId,
  DashboardWidgetConfig,
  DashboardWidgetId,
  ExpensePlanType,
  InvestmentAssetClass,
} from '../domain/types.ts';

interface WidgetMeta {
  title: string;
  subtitle: string;
  category: string;
  allowHalfWidth: boolean;
}

const WIDGET_CATALOG: Record<DashboardWidgetId, WidgetMeta> = {
  kpi_strip: {
    title: 'Chỉ số tài chính cốt lõi',
    subtitle: '4 chỉ tiêu tổng hợp: Số dư, Phải thu, Dự kiến chi & Đầu tư K Capital',
    category: 'Tổng quan',
    allowHalfWidth: false,
  },
  cashflow_13w: {
    title: 'Diễn biến dòng tiền 13 tuần',
    subtitle: 'Thu thực/dự báo, chi phí và đường số dư cuối kỳ từng tuần',
    category: 'Dòng tiền',
    allowHalfWidth: true,
  },
  revenue_mix: {
    title: 'Cơ cấu hợp đồng: Định kỳ vs Dự án',
    subtitle: 'So sánh nhóm Tư vấn thường xuyên (W–AB) và Theo dự án (N–V)',
    category: 'Doanh thu',
    allowHalfWidth: true,
  },
  expense_discipline: {
    title: 'Kỷ luật chi phí & Chênh lệch',
    subtitle: 'Phân loại Kế hoạch / Ngoài kế hoạch (G) và Cố định / Biến đổi (K)',
    category: 'Chi phí',
    allowHalfWidth: true,
  },
  action_required: {
    title: 'Cần xử lý & Cảnh báo đối soát',
    subtitle: 'Khoản quá hạn, thiếu ngày dự báo, lệch mã đợt hoặc chi phí trễ hạn',
    category: 'Cảnh báo',
    allowHalfWidth: true,
  },
  monthly_reconciliation: {
    title: 'Đối chiếu Thu – Chi theo tháng',
    subtitle: 'Tách bạch Hoạt động kinh doanh, Dòng tiền khác và Chuyển nội bộ',
    category: 'Đối chiếu',
    allowHalfWidth: true,
  },
  receipt_timeliness: {
    title: 'Phân tích Lệch ngày thu',
    subtitle: 'Chênh lệch giữa ngày tiền về thực tế và ngày dự báo trên tab Tiền thực nhận',
    category: 'Công nợ',
    allowHalfWidth: true,
  },
  entity_treasury: {
    title: 'Phân bổ Quỹ & Công nợ theo Pháp nhân',
    subtitle: 'So sánh thanh khoản, phải thu và nghĩa vụ chi giữa các pháp nhân KNA',
    category: 'Pháp nhân',
    allowHalfWidth: true,
  },
  investment_snapshot: {
    title: 'Danh mục Đầu tư tài chính K Capital',
    subtitle: 'Cơ cấu phân bổ tài sản, vốn gốc, giá trị NAV và lợi suất kỳ vọng',
    category: 'Đầu tư',
    allowHalfWidth: true,
  },
};

const ASSET_CLASS_LABELS: Record<InvestmentAssetClass, string> = {
  term_deposit: 'Tiền gửi kỳ hạn',
  bond: 'Trái phiếu',
  equity_fund: 'Quỹ mở & Cổ phiếu',
  capital_project: 'Góp vốn dự án',
};

const ASSET_CLASS_COLORS: Record<InvestmentAssetClass, string> = {
  term_deposit: '#142554',
  bond: '#208D79',
  equity_fund: '#2FD0B2',
  capital_project: '#5B7DD8',
};

export default function DashboardView() {
  const {
    workspace,
    contracts,
    expenses,
    bankAccounts,
    bankStatementCheckpoints,
    transactions,
    receiptAllocations,
    allocationAnalysis,
    investments,
    entityFilter,
    setEntityFilter,
    referenceDateISO,
    dashboardLayout,
    updateDashboardWidgets,
    applyDashboardPreset,
    resetDashboardLayout,
    openArchiveView,
    setActiveTab,
    isSyncingSheet,
  } = useFinance();

  const [isCustomizing, setIsCustomizing] = useState(false);
  const [showWidgetDrawer, setShowWidgetDrawer] = useState(false);
  const [draggedId, setDraggedId] = useState<DashboardWidgetId | null>(null);
  const [dragOverId, setDragOverId] = useState<DashboardWidgetId | null>(null);

  // Lọc chéo tương tác ngay trên Dashboard (bấm vào biểu đồ)
  const [crossContractType, setCrossContractType] = useState<ContractType | null>(null);
  const [crossExpensePlan, setCrossExpensePlan] = useState<ExpensePlanType | null>(null);

  const selectedEntity = workspace.entities.find((e) => e.id === entityFilter);
  const yearOfRef = Number(referenceDateISO.slice(0, 4)) || 2026;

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
      }),
    [transactions, receiptAllocations, contracts, entityFilter],
  );

  const contractSummaries = useMemo(
    () =>
      scopedContracts.map((c) =>
        computeContractSummary(c, transactions, referenceDateISO, receiptAllocations, allocationAnalysis),
      ),
    [scopedContracts, transactions, receiptAllocations, allocationAnalysis, referenceDateISO],
  );

  const forecast = useMemo(
    () =>
      compute13WeekForecast({
        openingBalanceAmount: workspace.openingBalanceAmount,
        openingBalanceDate: workspace.openingBalanceDate,
        startDateISO: referenceDateISO,
        entityFilter,
        contracts: scopedContracts,
        expenses: scopedExpenses,
        transactions,
        receiptAllocations,
        allocationAnalysis,
        bankAccounts,
        referenceDateISO,
      }),
    [
      workspace.openingBalanceAmount,
      workspace.openingBalanceDate,
      referenceDateISO,
      entityFilter,
      scopedContracts,
      scopedExpenses,
      transactions,
      receiptAllocations,
      allocationAnalysis,
      bankAccounts,
    ],
  );

  const kpiSummary = useMemo(() => {
    const currentCash = forecast.buckets[0]?.openingBalance ?? forecast.effectiveOpeningBalance;
    const totalReceivable = contractSummaries.reduce((s, c) => s + c.totalRemaining, 0);
    const totalOverpayment = contractSummaries.reduce((s, c) => s + c.contractOverpayment, 0);
    const totalRemainingExpense = scopedExpenses
      .filter((e) => e.status !== 'rejected')
      .reduce((s, e) => s + computeExpenseMetrics(e, referenceDateISO).remainingExpected, 0);
    const totalInvestmentNav = scopedInvestments.reduce((s, i) => s + i.currentValue, 0);
    const totalInvestmentPrincipal = scopedInvestments.reduce((s, i) => s + i.principalAmount, 0);
    const investmentGain = totalInvestmentNav - totalInvestmentPrincipal;
    return {
      currentCash,
      totalReceivable,
      totalOverpayment,
      totalRemainingExpense,
      totalInvestmentNav,
      investmentGain,
      closingWeek13: forecast.buckets[12]?.closingBalance ?? currentCash,
    };
  }, [forecast, contractSummaries, scopedExpenses, scopedInvestments, referenceDateISO]);

  // Dữ liệu Widget: Cơ cấu Hợp đồng Định kỳ vs Dự án
  const revenueMixData = useMemo(() => {
    const base = {
      recurring: { type: 'recurring' as ContractType, label: 'Tư vấn thường xuyên', received: 0, remaining: 0, count: 0 },
      project: { type: 'project' as ContractType, label: 'Theo dự án', received: 0, remaining: 0, count: 0 },
    };
    const allEntityContracts = contracts.filter(
      (c) => isActiveRecord(c) && (entityFilter === 'ALL' || c.entityId === entityFilter),
    );
    for (const c of allEntityContracts) {
      const sum = computeContractSummary(
        c,
        transactions,
        referenceDateISO,
        receiptAllocations,
        allocationAnalysis,
      );
      const key = c.contractType === 'recurring' ? 'recurring' : 'project';
      base[key].received += sum.totalAppliedToSchedule;
      base[key].remaining += sum.totalRemaining;
      base[key].count += 1;
    }
    return [base.recurring, base.project];
  }, [contracts, entityFilter, transactions, receiptAllocations, allocationAnalysis, referenceDateISO]);

  // Dữ liệu Widget: Kỷ luật Chi phí (Theo kế hoạch vs Ngoài kế hoạch)
  const expenseDisciplineData = useMemo(() => {
    const entityExp = expenses.filter(
      (e) =>
        isActiveRecord(e) &&
        (entityFilter === 'ALL' || e.entityId === entityFilter) &&
        e.status !== 'rejected',
    );
    const groups = {
      planned: { planType: 'planned' as ExpensePlanType, label: 'Trong kế hoạch', planned: 0, effective: 0, paid: 0 },
      unplanned: { planType: 'unplanned' as ExpensePlanType, label: 'Ngoài kế hoạch', planned: 0, effective: 0, paid: 0 },
    };
    let totalVariance = 0;
    let fixedTotal = 0;
    let variableTotal = 0;
    const unplannedHighlights: Array<{ code: string; reason: string; amount: number }> = [];

    for (const e of entityExp) {
      const m = computeExpenseMetrics(e, referenceDateISO);
      const key = e.planType === 'unplanned' ? 'unplanned' : 'planned';
      groups[key].planned += e.plannedAmount;
      groups[key].effective += m.effectiveObligation;
      groups[key].paid += e.actualPaidAmount;
      totalVariance += m.variance;
      if (e.costBehavior === 'fixed') fixedTotal += m.effectiveObligation;
      else variableTotal += m.effectiveObligation;
      if (key === 'unplanned') {
        unplannedHighlights.push({
          code: e.code,
          reason: e.unplannedReason || e.description,
          amount: m.effectiveObligation,
        });
      }
    }

    return {
      chart: [groups.planned, groups.unplanned],
      totalVariance,
      fixedTotal,
      variableTotal,
      unplannedHighlights: unplannedHighlights.slice(0, 2),
    };
  }, [expenses, entityFilter, referenceDateISO]);

  // Dữ liệu Widget: Cần xử lý (Action Required)
  const actionItems = useMemo(() => {
    const items: Array<{
      id: string;
      severity: 'high' | 'medium';
      code: string;
      entityId: string;
      title: string;
      detail: string;
      amount: number;
      targetTab: 'contracts' | 'receipts' | 'expenses';
    }> = [];

    for (const s of contractSummaries) {
      if (s.isOverdue) {
        const overdueAmt = s.installmentStates
          .filter((i) => i.isOverdue)
          .reduce((acc, i) => acc + i.remaining, 0);
        items.push({
          id: `ov-${s.contract.id}`,
          severity: 'high',
          code: s.contract.code,
          entityId: s.contract.entityId,
          title: `Quá hạn thu — ${s.contract.counterparty}`,
          detail: `Mốc quá hạn sớm nhất: ${formatDateVN(s.nextOpenDueDate)}`,
          amount: overdueAmt,
          targetTab: 'contracts',
        });
      }
      if (s.hasUnscheduledBalance) {
        const unschedAmt = s.installmentStates
          .filter((i) => i.remaining > 0 && !i.dueDate)
          .reduce((acc, i) => acc + i.remaining, 0);
        items.push({
          id: `un-${s.contract.id}`,
          severity: 'medium',
          code: s.contract.code,
          entityId: s.contract.entityId,
          title: `Thiếu ngày dự báo — ${s.contract.counterparty}`,
          detail: 'Chưa thể phân bổ vào dự báo 13 tuần',
          amount: unschedAmt,
          targetTab: 'contracts',
        });
      }
      for (const w of s.unmatchedWarnings) {
        items.push({
          id: `um-${w.transactionId}`,
          severity: 'high',
          code: s.contract.code,
          entityId: s.contract.entityId,
          title: `Sai mã đợt (${w.installmentCode}) trên Tiền thực nhận`,
          detail: `Chứng từ ngày ${formatDateVN(w.date)} chưa khớp lịch đợt`,
          amount: w.amount,
          targetTab: 'receipts',
        });
      }
    }

    for (const exp of scopedExpenses) {
      const m = computeExpenseMetrics(exp, referenceDateISO);
      if (m.isOverdue) {
        items.push({
          id: `exp-ov-${exp.id}`,
          severity: 'high',
          code: exp.code,
          entityId: exp.entityId,
          title: `Khoản chi quá hạn — ${exp.vendor}`,
          detail: `Hạn dự kiến chi ${formatDateVN(exp.dueDate)} · ${exp.planType === 'unplanned' ? 'Ngoài kế hoạch' : 'Trong kế hoạch'}`,
          amount: m.remainingExpected,
          targetTab: 'expenses',
        });
      }
    }

    // Cảnh báo phân bổ Tiền thực nhận vượt số tiền giao dịch gốc
    for (const ov of scopedAllocationAnalysis.overAllocatedTransactions) {
      const refCode = ov.transaction.statementCode || ov.transaction.knaRowId || ov.transaction.id;
      items.push({
        id: `alloc-over-${ov.transaction.id}`,
        severity: 'high',
        code: refCode,
        entityId: ov.transaction.entityId,
        title: `Phân bổ vượt mức giao dịch gốc (${formatDateVN(ov.transaction.date)})`,
        detail: `Gốc ${formatVND(ov.transaction.amount, true)} · Khai báo ${formatVND(ov.totalDeclaredAllocated, true)} · Đã chặn vượt`,
        amount: ov.blockedExcessAmount,
        targetTab: 'receipts',
      });
    }

    // Cảnh báo dòng Tiền thực nhận chưa ghép được giao dịch gốc (kèm gợi ý đầu tiên)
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
        title: `Tiền thực nhận chưa ghép giao dịch gốc`,
        detail: topSug
          ? `Gợi ý khớp: ${topSug.statementCode || topSug.knaRowId || topSug.transactionId} (${formatDateVN(topSug.date)})`
          : un.reasonMessage || 'Thiếu liên kết tới sổ Giao dịch thu chi',
        amount: un.allocation.allocatedAmount,
        targetTab: 'receipts',
      });
    }

    // Tiền thực thu hoạt động chưa phân bổ vào hợp đồng
    for (const ua of scopedAllocationAnalysis.unallocatedOperatingTransactions) {
      const refCode = ua.transaction.statementCode || ua.transaction.knaRowId || ua.transaction.id;
      items.push({
        id: `tx-unalloc-${ua.transaction.id}`,
        severity: 'medium',
        code: refCode,
        entityId: ua.transaction.entityId,
        title: `Tiền thực thu chưa phân bổ vào hợp đồng`,
        detail: `${ua.transaction.description} · Ngày ${formatDateVN(ua.transaction.date)}`,
        amount: ua.unallocatedAmount,
        targetTab: 'receipts',
      });
    }

    return items.sort((a, b) => (a.severity === b.severity ? b.amount - a.amount : a.severity === 'high' ? -1 : 1));
  }, [contractSummaries, scopedExpenses, scopedAllocationAnalysis, referenceDateISO]);

  // Dữ liệu Widget: Đối chiếu theo tháng (kèm trạng thái sao kê ngân hàng & chuyển nội bộ thống nhất)
  const monthlyReconciliationAll = useMemo(
    () =>
      computeMonthlyReconciliation({
        year: yearOfRef,
        transactions,
        entityFilter,
        bankAccounts,
        bankStatementCheckpoints,
      }),
    [yearOfRef, transactions, entityFilter, bankAccounts, bankStatementCheckpoints],
  );

  const monthlyData = useMemo(() => {
    const active = monthlyReconciliationAll.filter(
      (r) =>
        r.transactionCount > 0 || r.accountsWithCheckpointCount > 0,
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
      early_or_ontime: { label: 'Đúng / sớm hạn', count: 0, amount: 0, fill: '#208D79' },
      late_1_7: { label: 'Trễ 1–7 ngày', count: 0, amount: 0, fill: '#D97706' },
      late_over_7: { label: 'Trễ > 7 ngày', count: 0, amount: 0, fill: '#E7493E' },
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
        referenceDateISO,
        fallbackOpeningDate: workspace.openingBalanceDate,
        bankAccounts,
        transactions,
      });
      const receivable = contracts
        .filter((c) => isActiveRecord(c) && c.entityId === ent.id)
        .reduce(
          (s, c) =>
            s +
            computeContractSummary(c, transactions, referenceDateISO, receiptAllocations, allocationAnalysis)
              .totalRemaining,
          0,
        );
      const payable = expenses
        .filter((e) => isActiveRecord(e) && e.entityId === ent.id && e.status !== 'rejected')
        .reduce((s, e) => s + computeExpenseMetrics(e, referenceDateISO).remainingExpected, 0);
      const nav = investments
        .filter((i) => isActiveRecord(i) && i.entityId === ent.id)
        .reduce((s, i) => s + i.currentValue, 0);
      return { entity: ent, cash, receivable, payable, nav };
    });
  }, [
    workspace.entities,
    bankAccounts,
    contracts,
    expenses,
    investments,
    transactions,
    receiptAllocations,
    allocationAnalysis,
    referenceDateISO,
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

  // Thao tác Kéo thả & Tùy biến Widget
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

  const moveWidgetByStep = (id: DashboardWidgetId, delta: -1 | 1) => {
    const visibleList = dashboardLayout.widgets.filter((w) => w.visible);
    const visIdx = visibleList.findIndex((w) => w.id === id);
    const targetVis = visibleList[visIdx + delta];
    if (!targetVis) return;
    reorderWidgets(id, targetVis.id);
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

  const visibleWidgets = dashboardLayout.widgets.filter((w) => w.visible);

  const renderWidgetBody = (widget: DashboardWidgetConfig) => {
    switch (widget.id) {
      case 'kpi_strip':
        return (
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <div className="p-4 rounded-lg bg-[#F6F8FC] border border-[#DFE6F7]">
              <p className="text-xs font-medium text-[#4B5563]">Số dư khả dụng đầu kỳ</p>
              <p className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-[#0F1C3F]">
                {formatVND(kpiSummary.currentCash, true)}
              </p>
              <p className="mt-1 text-xs text-[#6B7280] font-mono tabular-nums">
                Dự kiến cuối T13: {formatVND(kpiSummary.closingWeek13, true)}
              </p>
            </div>
            <div className="p-4 rounded-lg bg-[#F6F8FC] border border-[#DFE6F7]">
              <p className="text-xs font-medium text-[#4B5563]">Còn phải thu theo lịch</p>
              <p className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-[#208D79]">
                {formatVND(kpiSummary.totalReceivable, true)}
              </p>
              <p className="mt-1 text-xs text-[#6B7280] font-mono tabular-nums">
                {scopedContracts.length} hợp đồng · Thu dư: {formatVND(kpiSummary.totalOverpayment, true)}
              </p>
            </div>
            <div className="p-4 rounded-lg bg-[#F6F8FC] border border-[#DFE6F7]">
              <p className="text-xs font-medium text-[#4B5563]">Còn dự kiến chi (Y)</p>
              <p className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-[#E7493E]">
                {formatVND(kpiSummary.totalRemainingExpense, true)}
              </p>
              <p className="mt-1 text-xs text-[#6B7280] font-mono tabular-nums">
                {scopedExpenses.length} khoản chi · Chênh X: {formatVND(expenseDisciplineData.totalVariance, true)}
              </p>
            </div>
            <div className="p-4 rounded-lg bg-[#F6F8FC] border border-[#DFE6F7]">
              <p className="text-xs font-medium text-[#4B5563]">Danh mục Đầu tư K Capital</p>
              <p className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-[#142554]">
                {formatVND(kpiSummary.totalInvestmentNav, true)}
              </p>
              <p
                className={`mt-1 text-xs font-mono tabular-nums ${
                  kpiSummary.investmentGain >= 0 ? 'text-[#208D79]' : 'text-[#DC2626]'
                }`}
              >
                {kpiSummary.investmentGain >= 0 ? '+' : ''}
                {formatVND(kpiSummary.investmentGain, true)} so với vốn gốc ({investmentPieData.weightedYield}%/năm)
              </p>
            </div>
          </div>
        );

      case 'cashflow_13w':
        return (
          <div className="h-[290px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart
                data={forecast.buckets.map((b) => ({
                  label: b.label,
                  thu: Math.round((b.actualInflow + b.forecastInflow) / 1_000_000),
                  chi: Math.round((b.actualOutflow + b.forecastOutflow) / 1_000_000),
                  soDu: Math.round(b.closingBalance / 1_000_000),
                }))}
                margin={{ top: 8, right: 12, left: 0, bottom: 0 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#E5ECF8" vertical={false} />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#4B5563' }} axisLine={false} tickLine={false} />
                <YAxis
                  tick={{ fontSize: 11, fill: '#4B5563' }}
                  axisLine={false}
                  tickLine={false}
                  tickFormatter={(v) => `${v}tr`}
                />
                <Tooltip
                  formatter={(value: unknown, name?: string | number) => [
                    `${new Intl.NumberFormat('vi-VN').format(Number(value))} tr ₫`,
                    name === 'thu' ? 'Tổng thu' : name === 'chi' ? 'Tổng chi' : 'Số dư cuối kỳ',
                  ]}
                  contentStyle={{
                    borderRadius: 8,
                    borderColor: '#DFE6F7',
                    fontSize: 12,
                  }}
                />
                <Legend
                  wrapperStyle={{ fontSize: 12 }}
                  formatter={(v) => (v === 'thu' ? 'Thu (tr ₫)' : v === 'chi' ? 'Chi (tr ₫)' : 'Số dư cuối kỳ (tr ₫)')}
                />
                <Bar dataKey="thu" fill="#208D79" radius={[4, 4, 0, 0]} maxBarSize={24} />
                <Bar dataKey="chi" fill="#E7493E" radius={[4, 4, 0, 0]} maxBarSize={24} />
                <Line
                  type="monotone"
                  dataKey="soDu"
                  stroke="#142554"
                  strokeWidth={2.5}
                  dot={{ r: 3, fill: '#142554' }}
                  activeDot={{ r: 5, fill: '#2FD0B2', stroke: '#0F1C3F', strokeWidth: 2 }}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        );

      case 'revenue_mix':
        return (
          <div className="space-y-3">
            <div className="h-[225px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={revenueMixData.map((r) => ({
                    ...r,
                    daThu: Math.round(r.received / 1_000_000),
                    conThu: Math.round(r.remaining / 1_000_000),
                  }))}
                  margin={{ top: 8, right: 12, left: 0, bottom: 0 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#E5ECF8" vertical={false} />
                  <XAxis dataKey="label" tick={{ fontSize: 12, fill: '#374151' }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fontSize: 11, fill: '#4B5563' }} axisLine={false} tickLine={false} tickFormatter={(v) => `${v}tr`} />
                  <Tooltip
                    formatter={(value: unknown, name?: string | number) => [
                      `${new Intl.NumberFormat('vi-VN').format(Number(value))} tr ₫`,
                      name === 'daThu' ? 'Đã thu theo lịch' : 'Còn phải thu',
                    ]}
                    contentStyle={{ borderRadius: 8, borderColor: '#DFE6F7', fontSize: 12 }}
                  />
                  <Legend wrapperStyle={{ fontSize: 12 }} formatter={(v) => (v === 'daThu' ? 'Đã thu' : 'Còn phải thu')} />
                  <Bar
                    dataKey="daThu"
                    stackId="rev"
                    fill="#208D79"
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
                    fill="#BECCF0"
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
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#DFE6F7] text-xs text-[#4B5563]">
              <span>Bấm vào cột để lọc chéo toàn Dashboard theo loại hợp đồng</span>
              <span className="font-mono tabular-nums text-[#0F1C3F]">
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
                  <CartesianGrid strokeDasharray="3 3" stroke="#E5ECF8" vertical={false} />
                  <XAxis dataKey="label" tick={{ fontSize: 12, fill: '#374151' }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fontSize: 11, fill: '#4B5563' }} axisLine={false} tickLine={false} tickFormatter={(v) => `${v}tr`} />
                  <Tooltip
                    formatter={(value: unknown, name?: string | number) => [
                      `${new Intl.NumberFormat('vi-VN').format(Number(value))} tr ₫`,
                      name === 'duKien' ? 'Số dự kiến (N)' : name === 'phatSinh' ? 'Nghĩa vụ phát sinh (O)' : 'Đã chi lũy kế (V)',
                    ]}
                    contentStyle={{ borderRadius: 8, borderColor: '#DFE6F7', fontSize: 12 }}
                  />
                  <Legend
                    wrapperStyle={{ fontSize: 12 }}
                    formatter={(v) => (v === 'duKien' ? 'Dự kiến (N)' : v === 'phatSinh' ? 'Phát sinh (O)' : 'Đã chi (V)')}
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
                    fill="#142554"
                    radius={[4, 4, 0, 0]}
                    maxBarSize={28}
                    className="cursor-pointer"
                    onClick={(d) => {
                      const pt = (d as { planType?: ExpensePlanType }).planType;
                      if (pt) setCrossExpensePlan((prev) => (prev === pt ? null : pt));
                    }}
                  />
                  <Bar dataKey="daChi" fill="#208D79" radius={[4, 4, 0, 0]} maxBarSize={28} />
                </BarChart>
              </ResponsiveContainer>
            </div>
            <div className="pt-2 border-t border-[#DFE6F7] flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-[#4B5563]">
                Cố định: <strong className="font-mono tabular-nums text-[#0F1C3F]">{formatVND(expenseDisciplineData.fixedTotal, true)}</strong>
                {' · '}
                Biến đổi: <strong className="font-mono tabular-nums text-[#0F1C3F]">{formatVND(expenseDisciplineData.variableTotal, true)}</strong>
              </span>
              <span className="font-mono tabular-nums text-[#E7493E]">
                Chênh lệch (X): {expenseDisciplineData.totalVariance >= 0 ? '+' : ''}
                {formatVND(expenseDisciplineData.totalVariance, true)}
              </span>
            </div>
          </div>
        );

      case 'action_required':
        return (
          <div className="space-y-2">
            {actionItems.length === 0 ? (
              <div className="py-8 text-center text-sm text-[#4B5563]">
                Tất cả hợp đồng, khoản chi và phân bổ Tiền thực nhận đều khớp sổ tiền thực.
              </div>
            ) : (
              <>
                <div className="divide-y divide-[#E5ECF8]">
                  {actionItems.slice(0, 6).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() =>
                        openArchiveView({
                          subTab: item.targetTab,
                          search: item.targetTab === 'receipts' ? '' : item.code,
                          onlyNeedsAttention: item.targetTab !== 'receipts',
                        })
                      }
                      className="w-full py-2.5 px-2 -mx-2 rounded-lg flex items-center justify-between gap-3 text-left hover:bg-[#EEFBF9]/60 transition-colors cursor-pointer"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 text-xs text-[#4B5563]">
                          <span className="font-mono font-semibold text-[#0F1C3F]">{item.code}</span>
                          <span aria-hidden="true">·</span>
                          <span className={item.severity === 'high' ? 'text-[#DC2626] font-medium' : 'text-[#D97706] font-medium'}>
                            {item.severity === 'high' ? 'Ưu tiên xử lý' : 'Cần đối chiếu'}
                          </span>
                        </div>
                        <p className="text-sm font-medium text-[#111827] truncate mt-0.5">{item.title}</p>
                        <p className="text-xs text-[#6B7280] truncate">{item.detail}</p>
                      </div>
                      <div className="shrink-0 text-right flex items-center gap-2">
                        <span className="font-mono tabular-nums text-sm font-semibold text-[#0F1C3F]">
                          {formatVND(item.amount, true)}
                        </span>
                        <ArrowUpRight className="w-4 h-4 text-[#208D79]" />
                      </div>
                    </button>
                  ))}
                </div>
                {actionItems.length > 6 && (
                  <div className="pt-2 border-t border-[#DFE6F7] flex items-center justify-between text-xs">
                    <span className="text-[#6B7280]">
                      Đang hiển thị 6/{actionItems.length} mục cần xử lý
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        openArchiveView({
                          subTab: 'receipts',
                          search: '',
                          onlyNeedsAttention: false,
                        })
                      }
                      className="font-medium text-[#208D79] hover:text-[#176B5C] inline-flex items-center gap-1 cursor-pointer"
                    >
                      Mở đối chiếu tại Sổ sách
                      <ArrowUpRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        );

      case 'monthly_reconciliation':
        return (
          <div className="space-y-3">
            <div className="h-[225px] w-full">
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
                  <CartesianGrid strokeDasharray="3 3" stroke="#E5ECF8" vertical={false} />
                  <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#4B5563' }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fontSize: 11, fill: '#4B5563' }} axisLine={false} tickLine={false} tickFormatter={(v) => `${v}tr`} />
                  <Tooltip
                    formatter={(value: unknown, name?: string | number) => [
                      `${new Intl.NumberFormat('vi-VN').format(Number(value))} tr ₫`,
                      name === 'hoatDongThuan'
                        ? 'Hoạt động thuần'
                        : name === 'dongTienKhac'
                          ? 'Dòng tiền khác (Đầu tư)'
                          : 'Ngoại lệ chuyển nội bộ',
                    ]}
                    contentStyle={{ borderRadius: 8, borderColor: '#DFE6F7', fontSize: 12 }}
                  />
                  <Legend
                    wrapperStyle={{ fontSize: 12 }}
                    formatter={(v) =>
                      v === 'hoatDongThuan'
                        ? 'Hoạt động thuần'
                        : v === 'dongTienKhac'
                          ? 'Dòng tiền khác'
                          : 'Ngoại lệ CNB'
                    }
                  />
                  <Bar dataKey="hoatDongThuan" fill="#208D79" radius={[4, 4, 0, 0]} maxBarSize={26} />
                  <Bar dataKey="dongTienKhac" fill="#142554" radius={[4, 4, 0, 0]} maxBarSize={26} />
                  <Bar dataKey="noiBo" fill="#D97706" radius={[4, 4, 0, 0]} maxBarSize={26} />
                </BarChart>
              </ResponsiveContainer>
            </div>
            <div className="pt-2 border-t border-[#DFE6F7] flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[#4B5563]">
                <span className="font-medium text-[#208D79]">
                  Đã đối chiếu: {monthlyStatusSummary.reconciled}/{monthlyStatusSummary.totalActive} tháng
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
                className="font-medium text-[#208D79] hover:text-[#176B5C] inline-flex items-center gap-1 cursor-pointer"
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
                  <CartesianGrid strokeDasharray="3 3" stroke="#E5ECF8" horizontal={false} />
                  <XAxis type="number" tick={{ fontSize: 11, fill: '#4B5563' }} axisLine={false} tickLine={false} tickFormatter={(v) => `${v}tr`} />
                  <YAxis type="category" dataKey="label" width={104} tick={{ fontSize: 12, fill: '#374151' }} axisLine={false} tickLine={false} />
                  <Tooltip
                    formatter={(value: unknown) => [`${new Intl.NumberFormat('vi-VN').format(Number(value))} tr ₫`, 'Giá trị thực thu']}
                    contentStyle={{ borderRadius: 8, borderColor: '#DFE6F7', fontSize: 12 }}
                  />
                  <Bar dataKey="trieu" radius={[0, 4, 4, 0]} maxBarSize={24}>
                    {receiptTimeliness.chart.map((entry) => (
                      <Cell key={entry.label} fill={entry.fill} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
            <div className="pt-2 border-t border-[#DFE6F7] flex items-center justify-between text-xs text-[#4B5563]">
              <span>Tổng số giao dịch thực thu: {receiptTimeliness.rows.length} dòng</span>
              <span className="font-mono tabular-nums text-[#0F1C3F]">
                Lệch trung bình: {receiptTimeliness.avgDelay > 0 ? `+${receiptTimeliness.avgDelay}` : receiptTimeliness.avgDelay} ngày
              </span>
            </div>
          </div>
        );

      case 'entity_treasury':
        return (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-[#DFE6F7] text-xs text-[#4B5563]">
                  <th className="py-2 text-left font-medium">Pháp nhân</th>
                  <th className="py-2 text-right font-medium">Tiền mặt hiện có</th>
                  <th className="py-2 text-right font-medium">Phải thu</th>
                  <th className="py-2 text-right font-medium">Dự kiến chi</th>
                  <th className="py-2 text-right font-medium">Đầu tư</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5ECF8]">
                {entityTreasuryRows.map((row) => {
                  const isActive = entityFilter === row.entity.id;
                  return (
                    <tr
                      key={row.entity.id}
                      onClick={() =>
                        setEntityFilter(isActive ? 'ALL' : row.entity.id)
                      }
                      className={`cursor-pointer transition-colors ${
                        isActive ? 'bg-[#EEFBF9]' : 'hover:bg-[#F6F8FC]'
                      }`}
                    >
                      <td className="py-2.5 pr-2">
                        <p className="font-medium text-[#0F1C3F]">{row.entity.shortName}</p>
                        <p className="text-xs text-[#6B7280] font-mono">{row.entity.code}</p>
                      </td>
                      <td className="py-2.5 text-right font-mono tabular-nums text-[#111827]">
                        {formatVND(row.cash, true)}
                      </td>
                      <td className="py-2.5 text-right font-mono tabular-nums text-[#208D79]">
                        {formatVND(row.receivable, true)}
                      </td>
                      <td className="py-2.5 text-right font-mono tabular-nums text-[#E7493E]">
                        {formatVND(row.payable, true)}
                      </td>
                      <td className="py-2.5 text-right font-mono tabular-nums text-[#142554]">
                        {formatVND(row.nav, true)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        );

      case 'investment_snapshot':
        return (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-center">
            <div className="h-[205px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={investmentPieData.slices}
                    dataKey="value"
                    nameKey="name"
                    innerRadius={52}
                    outerRadius={82}
                    paddingAngle={2}
                  >
                    {investmentPieData.slices.map((s) => (
                      <Cell key={s.assetClass} fill={s.color} />
                    ))}
                  </Pie>
                  <Tooltip
                    formatter={(value: unknown) => [formatVND(Number(value), true), 'Giá trị NAV']}
                    contentStyle={{ borderRadius: 8, borderColor: '#DFE6F7', fontSize: 12 }}
                  />
                </PieChart>
              </ResponsiveContainer>
            </div>
            <div className="space-y-2.5">
              {investmentPieData.slices.map((s) => (
                <div key={s.assetClass} className="flex items-center justify-between text-xs">
                  <span className="flex items-center gap-2 text-[#374151]">
                    <span className="w-2.5 h-2.5 rounded-sm shrink-0" style={{ backgroundColor: s.color }} />
                    {s.name}
                  </span>
                  <span className="font-mono tabular-nums text-[#0F1C3F] font-medium">
                    {formatVND(s.value, true)} ({s.pct}%)
                  </span>
                </div>
              ))}
              <div className="pt-2 border-t border-[#DFE6F7] flex items-center justify-between text-xs">
                <span className="text-[#4B5563]">Lợi suất gia quyền</span>
                <button
                  type="button"
                  onClick={() => setActiveTab('investments')}
                  className="font-semibold text-[#208D79] hover:text-[#176B5C] inline-flex items-center gap-1 cursor-pointer"
                >
                  {investmentPieData.weightedYield}%/năm · Chi tiết
                  <ArrowUpRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>
        );

      default:
        return null;
    }
  };

  return (
    <div className="space-y-6">
      {/* Banner điều hành FISC Deep Navy */}
      <section className="rounded-xl bg-gradient-to-br from-[#0F1C3F] via-[#142554] to-[#1C3475] text-white p-6">
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
          <div className="space-y-2 max-w-2xl">
            <h1 className="font-editorial text-2xl sm:text-3xl font-semibold tracking-tight text-balance">
              Dashboard <span className="italic text-[#2FD0B2]">quản trị</span> tài chính
            </h1>
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-[#BECCF0]">
              <span>{selectedEntity ? selectedEntity.name : 'Hợp nhất toàn hệ thống KNA Group'}</span>
              <span aria-hidden="true">·</span>
              <span>Mốc đối chiếu: {formatDateVN(referenceDateISO)}</span>
              <span aria-hidden="true">·</span>
              <span>
                Đồng bộ Sheet:{' '}
                {isSyncingSheet
                  ? 'Đang cập nhật...'
                  : workspace.lastSheetsSyncAt
                    ? new Date(workspace.lastSheetsSyncAt).toLocaleString('vi-VN')
                    : 'Chưa đồng bộ'}
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setIsCustomizing((prev) => !prev)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-[7px] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                isCustomizing
                  ? 'bg-[#2FD0B2] text-[#0F1C3F]'
                  : 'bg-white/10 text-white hover:bg-white/20 border border-white/15'
              }`}
            >
              {isCustomizing ? <Check className="w-3.5 h-3.5" /> : <SlidersHorizontal className="w-3.5 h-3.5" />}
              {isCustomizing ? 'Hoàn tất tùy chỉnh' : 'Tùy chỉnh kéo thả'}
            </button>
            <button
              type="button"
              onClick={() => setShowWidgetDrawer(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-[7px] bg-[#208D79] hover:bg-[#27AF95] text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <LayoutGrid className="w-3.5 h-3.5" />
              Thư viện Widget ({visibleWidgets.length}/{dashboardLayout.widgets.length})
            </button>
          </div>
        </div>
      </section>

      {/* Thanh kiểm tra độ đầy đủ dữ liệu, 5 tab bắt buộc & thời điểm cập nhật */}
      <DataCompletenessBanner />

      {/* Thanh Preset bố cục nhanh & Bộ lọc chéo */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-[#EEF2FA] rounded-lg overflow-x-auto">
          {(['executive', 'receivables_cost', 'capital_treasury'] as Array<Exclude<DashboardPresetId, 'custom'>>).map(
            (presetKey) => {
              const active = dashboardLayout.activePreset === presetKey;
              return (
                <button
                  key={presetKey}
                  type="button"
                  onClick={() => applyDashboardPreset(presetKey)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'bg-white text-[#0F1C3F] shadow-sm'
                      : 'text-[#4B5563] hover:text-[#0F1C3F]'
                  }`}
                >
                  {DASHBOARD_PRESETS[presetKey].label}
                </button>
              );
            },
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs">
          {(crossContractType || crossExpensePlan) && (
            <div className="flex items-center gap-2 text-[#0F1C3F]">
              <span>
                Lọc chéo:{' '}
                <strong>
                  {[
                    crossContractType === 'recurring'
                      ? 'Tư vấn thường xuyên'
                      : crossContractType === 'project'
                        ? 'Theo dự án'
                        : null,
                    crossExpensePlan === 'planned'
                      ? 'Chi phí trong kế hoạch'
                      : crossExpensePlan === 'unplanned'
                        ? 'Chi phí ngoài kế hoạch'
                        : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </strong>
              </span>
              <button
                type="button"
                onClick={() => {
                  setCrossContractType(null);
                  setCrossExpensePlan(null);
                }}
                className="text-[#208D79] hover:text-[#176B5C] font-medium underline cursor-pointer"
              >
                Bỏ lọc
              </button>
            </div>
          )}

          {isCustomizing && (
            <button
              type="button"
              onClick={resetDashboardLayout}
              className="inline-flex items-center gap-1 text-[#4B5563] hover:text-[#0F1C3F] font-medium cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Khôi phục mặc định
            </button>
          )}
        </div>
      </div>

      {isCustomizing && (
        <div className="rounded-lg bg-[#EEFBF9] border border-[#208D79]/30 px-4 py-2.5 text-xs text-[#0F1C3F] flex flex-wrap items-center justify-between gap-2">
          <span>
            Kéo thả trực tiếp các thẻ biểu đồ để đổi vị trí, dùng nút đổi bề rộng (1/2 ↔ Toàn hàng) hoặc ẩn bớt thẻ không cần thiết. Bố cục được lưu tự động cho riêng tài khoản của bạn.
          </span>
        </div>
      )}

      {/* Lưới 12 cột kéo thả động */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {visibleWidgets.map((widget, idx) => {
          const meta = WIDGET_CATALOG[widget.id];
          const colClass = widget.span === 12 ? 'lg:col-span-12' : 'lg:col-span-6';
          const isBeingDragged = draggedId === widget.id;
          const isDropTarget = dragOverId === widget.id && draggedId && draggedId !== widget.id;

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
                  ? 'border-[#208D79] border-dashed ring-2 ring-[#208D79]/25'
                  : 'border-[#DFE6F7]'
              } ${isBeingDragged ? 'opacity-50 scale-[0.99]' : 'opacity-100'} ${
                isCustomizing ? 'cursor-grab active:cursor-grabbing' : ''
              }`}
            >
              <div className="px-5 py-4 border-b border-[#E5ECF8] flex items-start justify-between gap-3">
                <div className="flex items-start gap-2.5 min-w-0">
                  {isCustomizing && (
                    <span
                      className="mt-0.5 text-[#208D79] shrink-0"
                      title="Kéo để thay đổi vị trí"
                    >
                      <GripVertical className="w-4 h-4" />
                    </span>
                  )}
                  <div className="min-w-0">
                    <h2 className="text-sm font-semibold text-[#0F1C3F] truncate">{meta.title}</h2>
                    <p className="text-xs text-[#6B7280] mt-0.5 truncate">{meta.subtitle}</p>
                  </div>
                </div>

                {isCustomizing ? (
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() => moveWidgetByStep(widget.id, -1)}
                      aria-label="Di chuyển lên"
                      className="p-1.5 rounded hover:bg-[#EEF2FA] text-[#4B5563] disabled:opacity-30 cursor-pointer"
                    >
                      <ArrowUp className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === visibleWidgets.length - 1}
                      onClick={() => moveWidgetByStep(widget.id, 1)}
                      aria-label="Di chuyển xuống"
                      className="p-1.5 rounded hover:bg-[#EEF2FA] text-[#4B5563] disabled:opacity-30 cursor-pointer"
                    >
                      <ArrowDown className="w-3.5 h-3.5" />
                    </button>
                    {meta.allowHalfWidth && (
                      <button
                        type="button"
                        onClick={() => toggleWidgetSpan(widget.id)}
                        title={widget.span === 12 ? 'Thu gọn 1/2 hàng' : 'Mở rộng toàn hàng'}
                        className="p-1.5 rounded hover:bg-[#EEF2FA] text-[#4B5563] cursor-pointer"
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
                      title="Ẩn widget này"
                      className="p-1.5 rounded hover:bg-[#FEF2F2] text-[#6B7280] hover:text-[#DC2626] cursor-pointer"
                    >
                      <EyeOff className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ) : (
                  <div className="shrink-0">
                    {widget.id === 'cashflow_13w' && (
                      <button
                        type="button"
                        onClick={() => setActiveTab('forecast')}
                        className="text-xs font-medium text-[#208D79] hover:text-[#176B5C] inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
                      >
                        Mở dự báo
                        <ArrowUpRight className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {widget.id === 'action_required' && (
                      <button
                        type="button"
                        onClick={() => openArchiveView({ subTab: 'contracts', onlyNeedsAttention: true })}
                        className="text-xs font-medium text-[#208D79] hover:text-[#176B5C] inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
                      >
                        Sổ sách ({actionItems.length})
                        <ArrowUpRight className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                )}
              </div>
              <div className="p-5">{renderWidgetBody(widget)}</div>
            </article>
          );
        })}
      </div>

      {/* Ngăn kéo Thư viện Widget */}
      {showWidgetDrawer && (
        <div
          className="fixed inset-0 z-50 bg-[#0F1C3F]/55 flex justify-end"
          role="dialog"
          aria-modal="true"
          aria-label="Thư viện Widget Dashboard"
          onClick={() => setShowWidgetDrawer(false)}
        >
          <div
            className="w-full max-w-md bg-white h-full flex flex-col border-l border-[#DFE6F7]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-6 py-4 border-b border-[#DFE6F7] flex items-center justify-between">
              <div>
                <h2 className="font-editorial text-lg font-semibold text-[#0F1C3F]">
                  Thư viện Widget
                </h2>
                <p className="text-xs text-[#6B7280]">
                  Bật hoặc tắt các biểu đồ hiển thị trên Dashboard quản trị
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowWidgetDrawer(false)}
                aria-label="Đóng"
                className="p-2 rounded-lg text-[#4B5563] hover:bg-[#F6F8FC] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-6 space-y-3">
              {dashboardLayout.widgets.map((w) => {
                const meta = WIDGET_CATALOG[w.id];
                return (
                  <div
                    key={w.id}
                    className={`p-3.5 rounded-xl border flex items-start justify-between gap-3 ${
                      w.visible ? 'border-[#208D79]/40 bg-[#EEFBF9]/40' : 'border-[#DFE6F7] bg-white'
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="text-xs text-[#6B7280]">{meta.category}</p>
                      <p className="text-sm font-semibold text-[#0F1C3F] mt-0.5">{meta.title}</p>
                      <p className="text-xs text-[#4B5563] mt-0.5">{meta.subtitle}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => toggleWidgetVisibility(w.id)}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[7px] text-xs font-medium shrink-0 cursor-pointer transition-colors ${
                        w.visible
                          ? 'bg-[#208D79] text-white hover:bg-[#27AF95]'
                          : 'bg-[#EEF2FA] text-[#374151] hover:bg-[#DFE6F7]'
                      }`}
                    >
                      {w.visible ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                      {w.visible ? 'Đang hiện' : 'Đang ẩn'}
                    </button>
                  </div>
                );
              })}
            </div>

            <div className="px-6 py-4 border-t border-[#DFE6F7] flex items-center justify-between">
              <button
                type="button"
                onClick={resetDashboardLayout}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-[#4B5563] hover:text-[#0F1C3F] cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Khôi phục mặc định
              </button>
              <button
                type="button"
                onClick={() => setShowWidgetDrawer(false)}
                className="px-4 py-2 text-xs font-medium rounded-[7px] bg-[#142554] text-white hover:bg-[#1C3475] cursor-pointer"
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
