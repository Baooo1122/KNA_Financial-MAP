// ============================================================================
// KNA FINANCE HUB V3.0 — SECTION 10: CEO EXECUTIVE MANAGEMENT REPORT ENGINE
// Pure, deterministic domain module for CEO-level governance & 1-page A4 print.
//
// NON-NEGOTIABLE ACCOUNTING INVARIANTS:
// 1. NEVER treat Actual Cash Receipts (Thực thu) as Revenue (Doanh thu).
// 2. NEVER treat Net Cashflow (Chênh lệch thu - chi) as Profit (Lợi nhuận).
// 3. Revenue, Net Profit, and Net Profit Margin come STRICTLY from validated
//    Monthly BCTC records (autoCheckStatus === 'Khớp', no duplicate (monthKey, entityId)).
// 4. When valid BCTC data is missing or invalid for the selected period, explicitly
//    return null values + clear diagnostic message.
// ============================================================================

import {
  addDaysISO,
  computeContractSummary,
  computeExpenseMetrics,
  diffDaysISO,
  formatVND,
  isActiveRecord,
  isExcludedUnverifiedInternalInflow,
  resolveTransactionFlowGroup,
} from './engine.ts';
import { getMonthDateRange, shiftMonthKey, type ExecutiveManagementReport } from './managementReportEngine.ts';
import {
  classifyContractRecord,
  type ContractCollectionSchedule,
  type ContractTypeOverrideRecord,
  type ProjectRecord,
  type RetainerRenewalRecord,
} from './projectManagement.ts';
import type {
  ContractRecord,
  ExpenseRecord,
  MonthlyFinancialStatementRecord,
  ReceiptAllocationAnalysis,
  ReceiptAllocationRecord,
  ReconciliationAllocationOverride,
  TransactionRecord,
} from './types.ts';

export interface CeoKeyInsight {
  kind: 'result' | 'risk' | 'decision';
  label: string;
  headline: string;
  detail: string;
  tone: 'positive' | 'warning' | 'danger' | 'info';
}

export interface CeoBctcMetrics {
  status: 'valid' | 'partial_entities' | 'missing' | 'invalid_duplicate';
  statusMessage: string;
  validRecordCount: number;
  netRevenue: number | null;
  netProfit: number | null;
  netMarginPct: number | null;
  coveredMonths: string[];
}

export interface CeoActualVsPlanPoint {
  monthKey: string;
  label: string;
  actualInflow: number;
  plannedInflow: number;
  actualOutflow: number;
  plannedOutflow: number;
}

export interface CeoRevenueMixBucket {
  key: string;
  label: string;
  contractCount: number;
  contractValue: number;
  receivedAmount: number;
  remainingAmount: number;
  sharePct: number;
}

export interface CeoDelayedContractRow {
  contractId: string;
  contractCode: string;
  customerName: string;
  entityId: string;
  contractClass: 'RETAINER' | 'PROJECT' | 'UNCLASSIFIED';
  overdueAmount: number;
  remainingAmount: number;
  maxDelayDays: number;
  reason: string;
  owner: string;
}

export interface CeoProjectDeliverySummary {
  totalTrackedProjects: number;
  completedProjectsCount: number;
  completedOnTimeCount: number;
  onTimeCompletionPct: number | null;
  awaitingAcceptanceCount: number;
  awaitingAcceptanceProjects: Array<{
    projectId: string;
    contractCode: string;
    customerName: string;
    title: string;
    leadName: string;
    targetDeadline: string;
  }>;
  upcomingRenewalCount: number;
  upcomingRenewals: Array<{
    contractId: string;
    contractCode: string;
    customerName: string;
    contractClass: 'RETAINER' | 'PROJECT' | 'UNCLASSIFIED';
    endDate: string;
    daysRemaining: number;
    totalValue: number;
  }>;
}

export interface CeoExecutiveAnalytics {
  insights: [CeoKeyInsight, CeoKeyInsight, CeoKeyInsight];
  bctc: CeoBctcMetrics;
  netCashflow: number;
  actualVsPlan6m: CeoActualVsPlanPoint[];
  actualVsPlan12m: CeoActualVsPlanPoint[];
  retainerVsProjectMix: CeoRevenueMixBucket[];
  serviceGroupMix: CeoRevenueMixBucket[];
  topDelayedContracts: CeoDelayedContractRow[];
  projectDelivery: CeoProjectDeliverySummary;
}

function isBctcRecordValid(rec: MonthlyFinancialStatementRecord): boolean {
  const status = (rec.autoCheckStatus || '').trim().toLowerCase();
  if (
    status &&
    status !== 'khớp' &&
    status !== 'khop' &&
    status !== 'ok' &&
    status !== 'hop le' &&
    status !== 'hợp lệ' &&
    status !== 'valid'
  ) {
    return false;
  }
  return (
    Number.isFinite(rec.netRevenue) &&
    Number.isFinite(rec.netProfit) &&
    (rec.netRevenue !== 0 || rec.netProfit !== 0)
  );
}

function getPeriodMonthKeys(startDate: string, endDate: string): string[] {
  const startMk = startDate.slice(0, 7);
  const endMk = endDate.slice(0, 7);
  if (!/^\d{4}-\d{2}$/.test(startMk) || !/^\d{4}-\d{2}$/.test(endMk)) return [];
  const list: string[] = [];
  let cursor = startMk;
  let guard = 0;
  while (cursor <= endMk && guard < 24) {
    list.push(cursor);
    cursor = shiftMonthKey(cursor, 1);
    guard += 1;
  }
  return list;
}

export function computeCeoExecutiveAnalytics(params: {
  report: ExecutiveManagementReport;
  monthlyBctcRecords: readonly MonthlyFinancialStatementRecord[];
  contracts: readonly ContractRecord[];
  expenses: readonly ExpenseRecord[];
  transactions: readonly TransactionRecord[];
  receiptAllocations?: readonly ReceiptAllocationRecord[];
  allocationAnalysis?: ReceiptAllocationAnalysis;
  reconciliationOverrides?: readonly ReconciliationAllocationOverride[];
  contractTypeOverrides?: readonly ContractTypeOverrideRecord[];
  retainerRenewals?: readonly RetainerRenewalRecord[];
  projects?: readonly ProjectRecord[];
  collectionSchedules?: readonly ContractCollectionSchedule[];
  entityFilter: string;
  cutoffDateISO: string;
}): CeoExecutiveAnalytics {
  const {
    report,
    monthlyBctcRecords,
    contracts,
    expenses,
    transactions,
    receiptAllocations = [],
    allocationAnalysis,
    reconciliationOverrides = [],
    contractTypeOverrides = [],
    retainerRenewals = [],
    projects = [],
    collectionSchedules = [],
    entityFilter,
    cutoffDateISO,
  } = params;

  // 1. Strict BCTC Validation (NEVER substitute cash receipts for revenue or net cashflow for profit)
  const periodMonths = new Set(getPeriodMonthKeys(report.period.startDate, report.period.endDate));
  const scopedBctc = monthlyBctcRecords.filter(
    (b) =>
      periodMonths.has(b.monthKey) &&
      (entityFilter === 'ALL' || b.entityId === entityFilter),
  );

  // Detect duplicate (monthKey, entityId) keys — quarantine entire duplicate group
  const pairCount = new Map<string, number>();
  for (const b of scopedBctc) {
    const k = `${b.monthKey}__${b.entityId}`;
    pairCount.set(k, (pairCount.get(k) ?? 0) + 1);
  }
  const hasDuplicates = Array.from(pairCount.values()).some((c) => c > 1);
  const validBctc = hasDuplicates
    ? []
    : scopedBctc.filter((b) => isBctcRecordValid(b));

  let bctc: CeoBctcMetrics;
  if (hasDuplicates) {
    bctc = {
      status: 'invalid_duplicate',
      statusMessage:
        'Phát hiện trùng bản ghi BCTC theo cùng Tháng & Pháp nhân. Đã khóa chỉ số Doanh thu / Lợi nhuận để tránh cộng trùng — KHÔNG dùng thực thu thay thế.',
      validRecordCount: 0,
      netRevenue: null,
      netProfit: null,
      netMarginPct: null,
      coveredMonths: [],
    };
  } else if (validBctc.length === 0) {
    bctc = {
      status: 'missing',
      statusMessage: `Thiếu dữ liệu BCTC hợp lệ cho ${report.period.label}. Hệ thống KHÔNG dùng Thực thu thay Doanh thu và KHÔNG dùng Dòng tiền ròng thay Lợi nhuận.`,
      validRecordCount: 0,
      netRevenue: null,
      netProfit: null,
      netMarginPct: null,
      coveredMonths: [],
    };
  } else {
    const netRevenue = validBctc.reduce((s, r) => s + (r.netRevenue ?? 0), 0);
    const netProfit = validBctc.reduce((s, r) => s + (r.netProfit ?? 0), 0);
    const netMarginPct =
      netRevenue > 0 ? Math.round((netProfit / netRevenue) * 1000) / 10 : null;
    const coveredMonths = Array.from(new Set(validBctc.map((r) => r.monthKey))).sort();
    const isFullPeriod = coveredMonths.length >= periodMonths.size;
    bctc = {
      status: isFullPeriod ? 'valid' : 'partial_entities',
      statusMessage: isFullPeriod
        ? `Tổng hợp từ ${validBctc.length} bản ghi BCTC đã kiểm định khớp.`
        : `Mới có BCTC hợp lệ của ${coveredMonths.length}/${periodMonths.size} tháng trong kỳ (${coveredMonths.join(', ')}) — cần bổ sung đủ BCTC để chốt toàn kỳ.`,
      validRecordCount: validBctc.length,
      netRevenue: Math.round(netRevenue),
      netProfit: Math.round(netProfit),
      netMarginPct,
      coveredMonths,
    };
  }

  // 2. Actual vs Plan 6–12 months (anchored at period end month)
  const anchorMonthKey = report.period.endDate.slice(0, 7);
  const buildActualVsPlanSeries = (monthCount: number): CeoActualVsPlanPoint[] => {
    const points: CeoActualVsPlanPoint[] = [];
    const activeContracts = contracts.filter(
      (c) => isActiveRecord(c) && (entityFilter === 'ALL' || c.entityId === entityFilter),
    );
    const activeExpenses = expenses.filter(
      (e) =>
        isActiveRecord(e) &&
        e.status !== 'rejected' &&
        (entityFilter === 'ALL' || e.entityId === entityFilter),
    );
    const activeTxs = transactions.filter(
      (t) =>
        isActiveRecord(t) &&
        (entityFilter === 'ALL' || t.entityId === entityFilter) &&
        resolveTransactionFlowGroup(t) === 'operating' &&
        !isExcludedUnverifiedInternalInflow(t),
    );

    for (let offset = -(monthCount - 1); offset <= 0; offset += 1) {
      const mk = shiftMonthKey(anchorMonthKey, offset);
      const range = getMonthDateRange(mk);

      const actualInflow = activeTxs
        .filter((t) => t.direction === 'inflow' && t.date >= range.startDate && t.date <= range.endDate)
        .reduce((s, t) => s + t.amount, 0);
      const actualOutflow = activeTxs
        .filter((t) => t.direction === 'outflow' && t.date >= range.startDate && t.date <= range.endDate)
        .reduce((s, t) => s + t.amount, 0);

      let plannedInflow = 0;
      for (const c of activeContracts) {
        for (const inst of c.installments) {
          if (inst.dueDate && inst.dueDate >= range.startDate && inst.dueDate <= range.endDate) {
            plannedInflow += inst.expectedAmount;
          }
        }
      }

      let plannedOutflow = 0;
      for (const e of activeExpenses) {
        const refDate = e.dueDate || e.incurredDate;
        if (refDate && refDate >= range.startDate && refDate <= range.endDate) {
          const metrics = computeExpenseMetrics(e, cutoffDateISO);
          plannedOutflow += e.plannedAmount > 0 ? e.plannedAmount : metrics.effectiveObligation;
        }
      }

      points.push({
        monthKey: mk,
        label: range.shortLabel,
        actualInflow: Math.round(actualInflow),
        plannedInflow: Math.round(plannedInflow),
        actualOutflow: Math.round(actualOutflow),
        plannedOutflow: Math.round(plannedOutflow),
      });
    }
    return points;
  };

  const actualVsPlan12m = buildActualVsPlanSeries(12);
  const actualVsPlan6m = actualVsPlan12m.slice(-6);

  // 3. Contract Mix: Retainer vs Project & by Service Group
  const scopedContracts = contracts.filter(
    (c) => isActiveRecord(c) && (entityFilter === 'ALL' || c.entityId === entityFilter),
  );
  const summaries = scopedContracts.map((c) =>
    computeContractSummary(
      c,
      transactions as TransactionRecord[],
      cutoffDateISO,
      receiptAllocations as ReceiptAllocationRecord[],
      allocationAnalysis,
      { reconciliationOverrides },
    ),
  );

  const totalContractValueAll = summaries.reduce((s, sm) => s + sm.contract.totalValue, 0);

  const classMap = new Map<'RETAINER' | 'PROJECT' | 'UNCLASSIFIED', CeoRevenueMixBucket>();
  const serviceMap = new Map<string, CeoRevenueMixBucket>();
  const delayedRows: CeoDelayedContractRow[] = [];

  for (const sm of summaries) {
    const cls = classifyContractRecord(sm.contract, undefined, contractTypeOverrides);
    const clsLabel =
      cls === 'RETAINER'
        ? 'Tư vấn thường xuyên (Retainer)'
        : cls === 'PROJECT'
          ? 'Hợp đồng dự án (Project)'
          : 'Chưa xác định loại';

    const cBucket = classMap.get(cls) ?? {
      key: cls,
      label: clsLabel,
      contractCount: 0,
      contractValue: 0,
      receivedAmount: 0,
      remainingAmount: 0,
      sharePct: 0,
    };
    cBucket.contractCount += 1;
    cBucket.contractValue += sm.contract.totalValue;
    cBucket.receivedAmount += sm.totalDirectReceived;
    cBucket.remainingAmount += sm.totalRemaining;
    classMap.set(cls, cBucket);

    const svcName = (sm.contract.serviceGroup || sm.contract.serviceDetail || 'Dịch vụ khác').trim();
    const sBucket = serviceMap.get(svcName) ?? {
      key: svcName,
      label: svcName,
      contractCount: 0,
      contractValue: 0,
      receivedAmount: 0,
      remainingAmount: 0,
      sharePct: 0,
    };
    sBucket.contractCount += 1;
    sBucket.contractValue += sm.contract.totalValue;
    sBucket.receivedAmount += sm.totalDirectReceived;
    sBucket.remainingAmount += sm.totalRemaining;
    serviceMap.set(svcName, sBucket);

    // Delayed collection risk: overdue installments OR shifted forecast date > original due date
    let overdueAmt = 0;
    let maxDelay = 0;
    const reasons: string[] = [];

    for (const inst of sm.installmentStates) {
      if (inst.remaining > 0 && inst.isOverdue && inst.dueDate) {
        overdueAmt += inst.remaining;
        const days = Math.max(0, diffDaysISO(inst.dueDate, cutoffDateISO) ?? 0);
        if (days > maxDelay) maxDelay = days;
      }
      const sch = collectionSchedules.find(
        (s) => s.contractId === sm.contract.id && s.installmentCode === inst.code,
      );
      if (sch && sch.originalPaymentDueDate && sch.effectiveForecastDate) {
        const shift = diffDaysISO(sch.originalPaymentDueDate, sch.effectiveForecastDate) ?? 0;
        if (shift > 0) {
          if (shift > maxDelay) maxDelay = shift;
          reasons.push(`${inst.code} lùi +${shift} ngày`);
        }
      }
    }
    if (overdueAmt > 0) {
      reasons.unshift(`Quá hạn ${formatVND(overdueAmt, true)}`);
    }
    if (sm.hasPendingReconciliation) {
      reasons.push('Có khoản thu chờ đối soát mã đợt');
    }

    if ((overdueAmt > 0 || maxDelay > 0 || sm.hasPendingReconciliation) && sm.totalRemaining > 0) {
      delayedRows.push({
        contractId: sm.contract.id,
        contractCode: sm.contract.code,
        customerName: sm.contract.counterparty,
        entityId: sm.contract.entityId,
        contractClass: cls,
        overdueAmount: overdueAmt,
        remainingAmount: sm.totalRemaining,
        maxDelayDays: maxDelay,
        reason: reasons.slice(0, 2).join(' · ') || 'Cần theo dõi tiến độ thu',
        owner: sm.contract.owner || 'Chưa gắn phụ trách',
      });
    }
  }

  const finalizeMix = (rows: CeoRevenueMixBucket[]) =>
    rows
      .map((r) => ({
        ...r,
        sharePct:
          totalContractValueAll > 0
            ? Math.round((r.contractValue / totalContractValueAll) * 1000) / 10
            : 0,
      }))
      .sort((a, b) => b.contractValue - a.contractValue);

  const retainerVsProjectMix = finalizeMix(Array.from(classMap.values()));
  const serviceGroupMix = finalizeMix(Array.from(serviceMap.values()));
  const topDelayedContracts = delayedRows
    .sort((a, b) => b.overdueAmount - a.overdueAmount || b.maxDelayDays - a.maxDelayDays)
    .slice(0, 6);

  // 4. Project Delivery: On-Time Completion %, Awaiting Acceptance, Upcoming Renewals (0..90 days)
  const scopedProjects = projects.filter(
    (p) => p.status !== 'CANCELLED' && (entityFilter === 'ALL' || p.entityId === entityFilter),
  );
  const completedProjects = scopedProjects.filter((p) => p.status === 'COMPLETED');
  const completedOnTimeCount = completedProjects.filter((p) => {
    if (!p.targetDeadline) return true;
    const finishedDate = (p.updatedAt || cutoffDateISO).slice(0, 10);
    return finishedDate <= p.targetDeadline;
  }).length;
  const onTimeCompletionPct =
    completedProjects.length > 0
      ? Math.round((completedOnTimeCount / completedProjects.length) * 1000) / 10
      : null;

  const awaitingAcceptanceProjects = scopedProjects
    .filter(
      (p) =>
        p.status === 'WAITING_ACCEPTANCE' ||
        p.clientAcceptanceStatus === 'PENDING_CLIENT',
    )
    .map((p) => ({
      projectId: p.id,
      contractCode: p.contractCode,
      customerName: p.customerName,
      title: p.title,
      leadName: p.leadName || 'Chưa gắn Lead',
      targetDeadline: p.targetDeadline || '',
    }));

  const renewalMap = new Map(retainerRenewals.map((r) => [r.contractId, r]));
  const horizon90 = addDaysISO(cutoffDateISO, 90);
  const upcomingRenewals: CeoProjectDeliverySummary['upcomingRenewals'] = [];
  for (const c of scopedContracts) {
    const renewal = renewalMap.get(c.id);
    const effectiveEnd = renewal?.renewedEndDate || c.endDate;
    if (!effectiveEnd || !/^\d{4}-\d{2}-\d{2}$/.test(effectiveEnd)) continue;
    if (effectiveEnd >= cutoffDateISO && effectiveEnd <= horizon90) {
      const daysRemaining = Math.max(0, diffDaysISO(cutoffDateISO, effectiveEnd) ?? 0);
      upcomingRenewals.push({
        contractId: c.id,
        contractCode: c.code,
        customerName: c.counterparty,
        contractClass: classifyContractRecord(c, undefined, contractTypeOverrides),
        endDate: effectiveEnd,
        daysRemaining,
        totalValue: c.totalValue,
      });
    }
  }
  upcomingRenewals.sort((a, b) => a.daysRemaining - b.daysRemaining);

  const projectDelivery: CeoProjectDeliverySummary = {
    totalTrackedProjects: scopedProjects.length,
    completedProjectsCount: completedProjects.length,
    completedOnTimeCount,
    onTimeCompletionPct,
    awaitingAcceptanceCount: awaitingAcceptanceProjects.length,
    awaitingAcceptanceProjects,
    upcomingRenewalCount: upcomingRenewals.length,
    upcomingRenewals,
  };

  // 5. Three Executive Insights (Result, Risk, Decision)
  const netCashflow = report.kpis.netCashflow.current ?? 0;

  const resultInsight: CeoKeyInsight =
    bctc.netRevenue !== null && bctc.netProfit !== null
      ? {
          kind: 'result',
          label: '1. Kết quả kinh doanh & Dòng tiền',
          headline: `Doanh thu ${formatVND(bctc.netRevenue, true)} · Lãi ròng ${formatVND(bctc.netProfit, true)} (Biên ${bctc.netMarginPct ?? 0}%)`,
          detail: `Dòng tiền ròng thực tế đạt ${netCashflow >= 0 ? '+' : ''}${formatVND(netCashflow, true)} (Thực thu ${formatVND(report.kpis.actualInflow.current ?? 0, true)} · Thực chi ${formatVND(report.kpis.actualOutflow.current ?? 0, true)}).`,
          tone: bctc.netProfit >= 0 && netCashflow >= 0 ? 'positive' : 'warning',
        }
      : {
          kind: 'result',
          label: '1. Kết quả kinh doanh & Dòng tiền',
          headline: `Dòng tiền ròng ${netCashflow >= 0 ? '+' : ''}${formatVND(netCashflow, true)} · Thiếu BCTC hợp lệ`,
          detail: `${bctc.statusMessage} Thực thu kỳ đạt ${formatVND(report.kpis.actualInflow.current ?? 0, true)}, thực chi ${formatVND(report.kpis.actualOutflow.current ?? 0, true)}.`,
          tone: 'warning',
        };

  const riskInsight: CeoKeyInsight =
    topDelayedContracts.length > 0
      ? {
          kind: 'risk',
          label: '2. Rủi ro trọng yếu cần theo dõi',
          headline: `${topDelayedContracts.length} hợp đồng có nguy cơ chậm thu · Công nợ quá hạn ${formatVND(report.liquidityAndRisk.arOverdueAmount, true)}`,
          detail: `Đứng đầu là ${topDelayedContracts[0].contractCode} (${topDelayedContracts[0].customerName}) — ${topDelayedContracts[0].reason}.`,
          tone: report.liquidityAndRisk.arOverdueAmount > 0 ? 'danger' : 'warning',
        }
      : {
          kind: 'risk',
          label: '2. Rủi ro trọng yếu cần theo dõi',
          headline: 'Chưa ghi nhận rủi ro chậm thu trọng yếu',
          detail:
            report.dataVerification.verificationTone !== 'verified'
              ? `Cần hoàn tất đối chiếu sao kê (${report.dataVerification.verificationBadgeLabel}) để xác nhận độ tin cậy thanh khoản.`
              : 'Công nợ quá hạn và đối chiếu sao kê đều ở ngưỡng kiểm soát tốt.',
          tone: report.dataVerification.verificationTone !== 'verified' ? 'warning' : 'positive',
        };

  const decisionParts: string[] = [];
  if (awaitingAcceptanceProjects.length > 0) {
    decisionParts.push(
      `Thúc đẩy ký nghiệm thu ${awaitingAcceptanceProjects.length} dự án để giải phóng dòng tiền thu`,
    );
  }
  if (upcomingRenewals.length > 0) {
    decisionParts.push(
      `Làm việc gia hạn sớm ${upcomingRenewals.length} hợp đồng sắp hết hạn trong 90 ngày tới`,
    );
  }
  if (topDelayedContracts.length > 0) {
    decisionParts.push(
      `Chỉ đạo thu hồi công nợ tại ${topDelayedContracts[0].contractCode}`,
    );
  }
  if (bctc.status !== 'valid') {
    decisionParts.push('Yêu cầu Kế toán hoàn thiện BCTC tháng để chốt Doanh thu & Lợi nhuận chính thức');
  }
  if (decisionParts.length === 0) {
    decisionParts.push('Duy trì kỷ luật thu hồi công nợ và rà soát hạn mức tiền nhàn rỗi trước khi giải ngân đầu tư mới');
  }

  const decisionInsight: CeoKeyInsight = {
    kind: 'decision',
    label: '3. Quyết định cần CEO xem xét',
    headline: decisionParts[0],
    detail:
      decisionParts.length > 1
        ? `Ưu tiên tiếp theo: ${decisionParts.slice(1).join('; ')}.`
        : 'Các chỉ số điều hành đang ổn định trong phạm vi kế hoạch.',
    tone: 'info',
  };

  return {
    insights: [resultInsight, riskInsight, decisionInsight],
    bctc,
    netCashflow,
    actualVsPlan6m,
    actualVsPlan12m,
    retainerVsProjectMix,
    serviceGroupMix,
    topDelayedContracts,
    projectDelivery,
  };
}
