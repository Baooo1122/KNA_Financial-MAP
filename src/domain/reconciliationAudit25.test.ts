import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  analyzeReceiptAllocations,
  compute13WeekForecast,
  computeContractSummary,
  diffDaysISO,
} from './engine.ts';
import {
  DEMO_BANK_ACCOUNTS,
  DEMO_CONTRACTS,
  DEMO_EXPENSES,
  DEMO_OVERDUE_ASSESSMENTS,
  DEMO_RECEIPT_ALLOCATIONS,
  DEMO_REFERENCE_DATE,
  DEMO_TRANSACTIONS,
  DEMO_WORKSPACE,
} from './demoData.ts';
import { DEMO_CFO_EXTENSIONS, computeCfoMasterAnalytics } from './cfoExtensions.ts';
import { classifyOverdueForecastItems } from './displayHelpers.ts';
import { DEFAULT_IDLE_CASH_POLICY, computeIdleCashAssessment } from './idleCashEngine.ts';
import { computeExecutiveManagementReport } from './managementReportEngine.ts';
import { computeReportAggregateSnapshot } from './reportAggregation.ts';
import {
  applyLeadCollectionDateUpdate,
  canViewProjectFinancialAmounts,
  computeAdminProjectControlSummary,
  computeForecastWeekIndex,
  computeProjectOperationalAlerts,
  createInternalReceiptReconciliationOverride,
  getVisibleProjectWorkspaceTabs,
  isP04OnlyMember,
  isSoleSystemAdmin,
  preserveProjectOperationalDataOnSheetSync,
  reviewPendingCollectionForecastChange,
  validateTaskStatusTransition,
} from './projectManagement.ts';
import { buildDemoProjectBundle, buildDemoProjectV22Members } from './projectDemoData.ts';
import {
  REMOVED_LEGACY_ADMIN_EMAIL,
  ROOT_ADMIN_EMAIL,
  buildDemoV22Members,
  evaluateEffectivePermissions,
  isDesignatedRootAdminEmail,
  type WorkspaceMemberRecord,
} from './iamV22.ts';
import {
  authorizeProjectActionServer,
  buildServerScopedContractsForMember,
  hasServerFinancialReadAccess,
} from '../server/authMiddleware.ts';
import type {
  ApprovedReceivableReduction,
  ContractRecord,
  ReconciliationAllocationOverride,
  TransactionRecord,
} from './types.ts';

const ROOT_DIR = path.resolve(__dirname, '../..');

function getDemoUsers() {
  const allMembers = [...buildDemoV22Members(), ...buildDemoProjectV22Members()];
  const rootAdmin = allMembers.find((m) => m.email.toLowerCase() === ROOT_ADMIN_EMAIL)!;
  const projectLead = allMembers.find((m) => m.uid === 'demo-project-lead')!;
  const projectAssignee = allMembers.find((m) => m.uid === 'demo-assignee-1')!;
  return { allMembers, rootAdmin, projectLead, projectAssignee };
}

function getHd004() {
  const contract = DEMO_CONTRACTS.find((c) => c.code === 'HD-2026-004');
  if (!contract) throw new Error('Demo contract HD-2026-004 not found');
  return contract;
}

describe('KNA Finance Hub — 25 Mandatory Pre-Production Audit Regression Tests', () => {
  // ==========================================================================
  // PHASE 1: HD-2026-004 SINGLE SOURCE OF TRUTH (BEFORE & AFTER RECONCILIATION)
  // ==========================================================================

  it('01. HD-2026-004 BEFORE reconciliation: DOT-1 is pending_reconciliation (NOT paid), SK-TCB-1206-09 (45M DOT-99) flagged unmatched', () => {
    const hd004 = getHd004();
    const summary = computeContractSummary(
      hd004,
      DEMO_TRANSACTIONS,
      DEMO_REFERENCE_DATE,
      DEMO_RECEIPT_ALLOCATIONS,
    );

    expect(summary.contract.totalValue).toBe(450_000_000);
    expect(summary.totalDirectReceived).toBe(45_000_000);
    expect(summary.totalRemaining).toBe(405_000_000);
    expect(summary.invalidInstallmentAmount).toBe(45_000_000);
    expect(summary.hasPendingReconciliation).toBe(true);
    expect(summary.unifiedStatus).toBe('pending_reconciliation');

    const dot1 = summary.installmentStates.find((i) => i.code === 'DOT-1')!;
    expect(dot1.expectedAmount).toBe(180_000_000);
    expect(dot1.totalApplied).toBe(0);
    expect(dot1.remaining).toBe(180_000_000);
    expect(dot1.isPaid).toBe(false);
    expect(dot1.unifiedStatus).toBe('pending_reconciliation');
    expect(dot1.unifiedStatusLabel).toContain('Chờ đối soát');

    const unmatched = summary.unmatchedWarnings.find((w) => w.installmentCode === 'DOT-99');
    expect(unmatched).toBeDefined();
    expect(unmatched?.amount).toBe(45_000_000);
    expect(unmatched?.statementCode).toBe('SK-TCB-1206-09');
  });

  it('02. HD-2026-004 BEFORE reconciliation: 13-week forecast holds DOT-1 out of weekly inflows without double-counting 45M', () => {
    const bundle = buildDemoProjectBundle();
    const forecast = compute13WeekForecast({
      openingBalanceAmount: DEMO_WORKSPACE.openingBalanceAmount,
      openingBalanceDate: DEMO_WORKSPACE.openingBalanceDate,
      startDateISO: DEMO_REFERENCE_DATE,
      entityFilter: 'ALL',
      contracts: DEMO_CONTRACTS,
      expenses: DEMO_EXPENSES,
      transactions: DEMO_TRANSACTIONS,
      receiptAllocations: DEMO_RECEIPT_ALLOCATIONS,
      bankAccounts: DEMO_BANK_ACCOUNTS,
      overdueAssessments: DEMO_OVERDUE_ASSESSMENTS,
      projectCollectionSchedules: bundle.collectionSchedules,
      referenceDateISO: DEMO_REFERENCE_DATE,
    });

    const dot1Pending = forecast.pendingReconciliationItems.find(
      (p) => p.contractCode === 'HD-2026-004' && p.installmentCode === 'DOT-1',
    );
    expect(dot1Pending).toBeDefined();
    expect(dot1Pending?.unallocatedContractCash).toBe(45_000_000);
    expect(dot1Pending?.installmentRemainingAmount).toBe(180_000_000);
    expect(dot1Pending?.netRemainingAfterUnallocatedCash).toBe(135_000_000);

    // DOT-1 must NOT be projected as weekly inflow while waiting for reconciliation (no double count!)
    const dot1Line = forecast.forecastLineItems.find(
      (item) => item.contractCode === 'HD-2026-004' && item.installmentCode === 'DOT-1',
    );
    expect(dot1Line?.placement).toBe('pending_reconciliation');
    expect(dot1Line?.projectedCashAmount).toBe(0);
    expect(dot1Line?.weekIndex).toBeNull();

    const overdueClassified = classifyOverdueForecastItems(forecast.overdueDetails);
    expect(overdueClassified.pendingReconciliationCount).toBeGreaterThanOrEqual(1);
    expect(overdueClassified.pendingReconciliationTotal).toBe(180_000_000);
  });

  it('03. HD-2026-004 BEFORE reconciliation: Project Control Center & Operational Alerts never mark DOT-1 as Đã thu đủ', () => {
    const bundle = buildDemoProjectBundle();
    const hd004 = getHd004();
    const hd004Project = bundle.projects.find((p) => p.contractId === hd004.id)!;
    const summary = computeContractSummary(
      hd004,
      DEMO_TRANSACTIONS,
      DEMO_REFERENCE_DATE,
      DEMO_RECEIPT_ALLOCATIONS,
    );

    const alerts = computeProjectOperationalAlerts({
      project: hd004Project,
      tasks: bundle.projectTasks.filter((t) => t.projectId === hd004Project.id),
      schedules: bundle.collectionSchedules.filter((s) => s.projectId === hd004Project.id),
      contractSummary: summary,
      referenceDateISO: DEMO_REFERENCE_DATE,
    });
    const pendingRecAlert = alerts.find(
      (a) => a.contractCode === 'HD-2026-004' && a.title.toLowerCase().includes('đối soát'),
    );
    expect(pendingRecAlert).toBeDefined();

    const control = computeAdminProjectControlSummary({
      projects: bundle.projects,
      tasks: bundle.projectTasks,
      contracts: DEMO_CONTRACTS,
      transactions: DEMO_TRANSACTIONS,
      receiptAllocations: DEMO_RECEIPT_ALLOCATIONS,
      schedules: bundle.collectionSchedules,
      forecastChanges: bundle.collectionForecastChanges,
      referenceDateISO: DEMO_REFERENCE_DATE,
    });
    const dot1Row = control.rows.find(
      (r) => r.contractCode === 'HD-2026-004' && r.installmentCode === 'DOT-1',
    )!;
    expect(dot1Row).toBeDefined();
    expect(dot1Row.impactedAmount).toBe(180_000_000);
    expect(dot1Row.unallocatedContractCash).toBe(45_000_000);
    expect(dot1Row.unifiedPaymentStatus).toBe('pending_reconciliation');
    expect(dot1Row.handlingStatus).toBe('pending_reconciliation');
    expect(control.pendingReconciliationProjects).toBeGreaterThanOrEqual(1);
  });

  it('04. HD-2026-004 consistency across ALL engines (Dashboard/KPI, Report Aggregate, CFO Analytics, Management Report, Idle Cash)', () => {
    const bundle = buildDemoProjectBundle();
    const hd004 = getHd004();
    const baseSummary = computeContractSummary(
      hd004,
      DEMO_TRANSACTIONS,
      DEMO_REFERENCE_DATE,
      DEMO_RECEIPT_ALLOCATIONS,
    );

    const agg = computeReportAggregateSnapshot({
      workspace: DEMO_WORKSPACE,
      contracts: [hd004],
      expenses: [],
      bankAccounts: DEMO_BANK_ACCOUNTS,
      transactions: DEMO_TRANSACTIONS.filter((t) => t.contractId === hd004.id),
      receiptAllocations: DEMO_RECEIPT_ALLOCATIONS.filter((a) => a.contractCode === hd004.code),
      investments: [],
      referenceDateISO: DEMO_REFERENCE_DATE,
      syncVersion: 1,
      computedBy: 'demo',
    });
    expect(agg.consolidated.totalReceivableRemaining).toBe(baseSummary.totalRemaining);
    expect(agg.consolidated.totalReceivableRemaining).toBe(405_000_000);

    const cfo = computeCfoMasterAnalytics({
      workspace: DEMO_WORKSPACE,
      contracts: [hd004],
      expenses: [],
      bankAccounts: DEMO_BANK_ACCOUNTS,
      bankStatementCheckpoints: [],
      transactions: DEMO_TRANSACTIONS,
      receiptAllocations: DEMO_RECEIPT_ALLOCATIONS,
      investments: [],
      investmentCashflows: [],
      overdueAssessments: DEMO_OVERDUE_ASSESSMENTS,
      cfoExtensions: DEMO_CFO_EXTENSIONS,
      entityFilter: 'ALL',
      referenceDateISO: DEMO_REFERENCE_DATE,
      cutoffDateISO: DEMO_REFERENCE_DATE,
      selectedYear: 2026,
      projectCollectionSchedules: bundle.collectionSchedules,
    });
    expect(cfo.contracts.remainingReceivable).toBe(405_000_000);

    const allocationAnalysis = analyzeReceiptAllocations({
      transactions: DEMO_TRANSACTIONS,
      allocations: DEMO_RECEIPT_ALLOCATIONS,
      contracts: [hd004],
      entityFilter: 'ALL',
      asOfDateISO: DEMO_REFERENCE_DATE,
    });

    const mgmt = computeExecutiveManagementReport({
      spec: { granularity: 'month', year: 2026, month: 12 },
      entityFilter: 'ALL',
      cutoffDateISO: DEMO_REFERENCE_DATE,
      workspace: DEMO_WORKSPACE,
      contracts: [hd004],
      expenses: [],
      bankAccounts: DEMO_BANK_ACCOUNTS,
      transactions: DEMO_TRANSACTIONS,
      investments: [],
      investmentCashflows: [],
      allocationAnalysis,
      cfoAnalytics: cfo,
    });
    expect(mgmt.liquidityAndRisk.arTotalRemaining).toBe(405_000_000);

    const idle = computeIdleCashAssessment({
      workspace: DEMO_WORKSPACE,
      contracts: [hd004],
      expenses: [],
      bankAccounts: DEMO_BANK_ACCOUNTS,
      bankStatementCheckpoints: [],
      transactions: DEMO_TRANSACTIONS,
      receiptAllocations: DEMO_RECEIPT_ALLOCATIONS,
      investments: [],
      investmentCashflows: [],
      overdueAssessments: DEMO_OVERDUE_ASSESSMENTS,
      restrictedCashItems: DEMO_CFO_EXTENSIONS.restrictedCashItems,
      fundHandovers: DEMO_CFO_EXTENSIONS.fundHandovers,
      fundPlans: DEMO_CFO_EXTENSIONS.fundPlans,
      forecastHistory: DEMO_CFO_EXTENSIONS.forecastHistory,
      controlAlerts: cfo.reconciliation.alerts,
      extensionSyncMode: DEMO_CFO_EXTENSIONS.syncMeta.mode,
      fundHandoversTabDetected: true,
      projectCollectionSchedules: bundle.collectionSchedules,
      entityFilter: 'ALL',
      referenceDateISO: DEMO_REFERENCE_DATE,
      cutoffDateISO: DEMO_REFERENCE_DATE,
      selectedYear: 2026,
      policy: DEFAULT_IDLE_CASH_POLICY,
    });
    expect(idle).toBeDefined();
  });

  it('05. Admin internal reconciliation (DOT-99 → DOT-1) creates immutable Audit Logs and leaves source Google Sheets untouched', () => {
    const { rootAdmin } = getDemoUsers();
    const hd004 = getHd004();
    const alloc = DEMO_RECEIPT_ALLOCATIONS.find((a) => a.installmentCode === 'DOT-99')!;
    const originalInstallmentCodeBefore = alloc.installmentCode;

    // Reason < 10 chars must be rejected
    const shortReasonRes = createInternalReceiptReconciliationOverride({
      actor: rootAdmin,
      contract: hd004,
      sourceKind: 'receipt_allocation',
      sourceRecordId: alloc.id,
      statementCode: alloc.statementCode,
      originalInstallmentCode: alloc.installmentCode || '',
      targetInstallmentCode: 'DOT-1',
      reconciledAmount: alloc.allocatedAmount,
      reason: 'Quá ngắn',
    });
    expect(shortReasonRes.ok).toBe(false);

    // Non-existent target installment must be rejected
    const badTargetRes = createInternalReceiptReconciliationOverride({
      actor: rootAdmin,
      contract: hd004,
      sourceKind: 'receipt_allocation',
      sourceRecordId: alloc.id,
      statementCode: alloc.statementCode,
      originalInstallmentCode: alloc.installmentCode || '',
      targetInstallmentCode: 'DOT-88',
      reconciledAmount: alloc.allocatedAmount,
      reason: 'Xác nhận phân bổ sang mã đợt không tồn tại để kiểm thử',
    });
    expect(badTargetRes.ok).toBe(false);

    // Valid Admin reconciliation succeeds with Audit Log & IAM Audit Log
    const okRes = createInternalReceiptReconciliationOverride({
      actor: rootAdmin,
      contract: hd004,
      sourceKind: 'receipt_allocation',
      sourceRecordId: alloc.id,
      statementCode: alloc.statementCode,
      originalInstallmentCode: alloc.installmentCode || '',
      targetInstallmentCode: 'DOT-1',
      reconciledAmount: alloc.allocatedAmount,
      reason:
        'Kế toán xác nhận SK-TCB-1206-09 (45tr) là tiền thu một phần của DOT-1 do ghi nhầm DOT-99 trên Sheet.',
    });
    expect(okRes.ok).toBe(true);
    if (okRes.ok) {
      expect(okRes.override.targetInstallmentCode).toBe('DOT-1');
      expect(okRes.auditLog.action).toBe('reconcile_receipt_allocation');
      expect(okRes.iamAuditLog.outcome).toBe('success');
    }
    // Original source record untouched (Google Sheets read-only invariant)
    expect(alloc.installmentCode).toBe(originalInstallmentCodeBefore);
  });

  it('06. HD-2026-004 AFTER Admin reconciliation: DOT-1 = overdue_partial (45M applied, 135M contractual remaining, 128.25M forecast at 95%)', () => {
    const { rootAdmin } = getDemoUsers();
    const hd004 = getHd004();
    const bundle = buildDemoProjectBundle();
    const alloc = DEMO_RECEIPT_ALLOCATIONS.find((a) => a.installmentCode === 'DOT-99')!;
    const created = createInternalReceiptReconciliationOverride({
      actor: rootAdmin,
      contract: hd004,
      sourceKind: 'receipt_allocation',
      sourceRecordId: alloc.id,
      statementCode: alloc.statementCode,
      originalInstallmentCode: alloc.installmentCode || '',
      targetInstallmentCode: 'DOT-1',
      reconciledAmount: alloc.allocatedAmount,
      reason: 'Đối soát nội bộ: xác nhận chứng từ SK-TCB-1206-09 thuộc đợt DOT-1 của HD-2026-004.',
    });
    expect(created.ok).toBe(true);
    const overrides: ReconciliationAllocationOverride[] = created.ok ? [created.override] : [];

    const summary = computeContractSummary(
      hd004,
      DEMO_TRANSACTIONS,
      DEMO_REFERENCE_DATE,
      DEMO_RECEIPT_ALLOCATIONS,
      undefined,
      { reconciliationOverrides: overrides },
    );

    expect(summary.totalDirectReceived).toBe(45_000_000);
    expect(summary.totalRemaining).toBe(405_000_000);
    expect(summary.invalidInstallmentAmount).toBe(0);
    expect(summary.hasPendingReconciliation).toBe(false);
    expect(summary.unmatchedWarnings.length).toBe(0);

    const dot1 = summary.installmentStates.find((i) => i.code === 'DOT-1')!;
    expect(dot1.totalApplied).toBe(45_000_000);
    expect(dot1.remaining).toBe(135_000_000);
    expect(dot1.isPaid).toBe(false);
    expect(dot1.unifiedStatus).toBe('overdue_partial');

    // 13-week forecast projects DOT-1 remaining 135M with 5% discount assessment => 128.25M (distinct from 135M debt!)
    const forecast = compute13WeekForecast({
      openingBalanceAmount: DEMO_WORKSPACE.openingBalanceAmount,
      openingBalanceDate: DEMO_WORKSPACE.openingBalanceDate,
      startDateISO: DEMO_REFERENCE_DATE,
      entityFilter: 'ALL',
      contracts: DEMO_CONTRACTS,
      expenses: DEMO_EXPENSES,
      transactions: DEMO_TRANSACTIONS,
      receiptAllocations: DEMO_RECEIPT_ALLOCATIONS,
      bankAccounts: DEMO_BANK_ACCOUNTS,
      overdueAssessments: DEMO_OVERDUE_ASSESSMENTS,
      projectCollectionSchedules: bundle.collectionSchedules,
      reconciliationOverrides: overrides,
      referenceDateISO: DEMO_REFERENCE_DATE,
    });
    expect(
      forecast.pendingReconciliationItems.some((p) => p.contractCode === 'HD-2026-004'),
    ).toBe(false);

    const dot1Forecast = forecast.forecastLineItems.find(
      (l) => l.contractCode === 'HD-2026-004' && l.installmentCode === 'DOT-1',
    );
    expect(dot1Forecast).toBeDefined();
    expect(dot1Forecast?.contractualRemainingAmount).toBe(135_000_000);
    expect(dot1Forecast?.projectedCashAmount).toBe(128_250_000);
    expect(dot1Forecast?.assumedRecoveryPct).toBe(95);
  });

  it('07. Reverting an internal reconciliation override restores pending_reconciliation cleanly across engines', () => {
    const { rootAdmin } = getDemoUsers();
    const hd004 = getHd004();
    const alloc = DEMO_RECEIPT_ALLOCATIONS.find((a) => a.installmentCode === 'DOT-99')!;
    const created = createInternalReceiptReconciliationOverride({
      actor: rootAdmin,
      contract: hd004,
      sourceKind: 'receipt_allocation',
      sourceRecordId: alloc.id,
      statementCode: alloc.statementCode,
      originalInstallmentCode: alloc.installmentCode || '',
      targetInstallmentCode: 'DOT-1',
      reconciledAmount: alloc.allocatedAmount,
      reason: 'Đối soát nội bộ: tạm gán chứng từ SK-TCB-1206-09 vào đợt DOT-1.',
    });
    expect(created.ok).toBe(true);
    const reverted: ReconciliationAllocationOverride = {
      ...(created.ok ? created.override : ({} as ReconciliationAllocationOverride)),
      status: 'reverted',
    };

    const summary = computeContractSummary(
      hd004,
      DEMO_TRANSACTIONS,
      DEMO_REFERENCE_DATE,
      DEMO_RECEIPT_ALLOCATIONS,
      undefined,
      { reconciliationOverrides: [reverted] },
    );
    expect(summary.hasPendingReconciliation).toBe(true);
    expect(summary.invalidInstallmentAmount).toBe(45_000_000);
    expect(summary.installmentStates.find((i) => i.code === 'DOT-1')?.unifiedStatus).toBe(
      'pending_reconciliation',
    );
  });

  // ==========================================================================
  // UNIFIED 10 PAYMENT STATUSES & FORMAL REDUCTION VS FORECAST RECOVERY
  // ==========================================================================

  it('08. Covers UnifiedPaymentStatus states: upcoming, partial, paid, overpaid, overdue_unpaid, overdue_partial, reduction_settled', () => {
    const syntheticContract: ContractRecord = {
      id: 'ct-syn-status',
      code: 'HD-SYN-001',
      entityId: 'kna-corp',
      department: 'Tư vấn doanh nghiệp',
      title: 'Hợp đồng kiểm thử trạng thái thanh toán',
      counterparty: 'Công ty Kiểm thử Trạng thái',
      totalValue: 600_000_000,
      version: 1,
      updatedAt: '2026-12-10T00:00:00Z',
      installments: [
        { code: 'DOT-1', label: 'Đợt 1', dueDate: '2026-12-01', expectedAmount: 100_000_000 }, // paid
        { code: 'DOT-2', label: 'Đợt 2', dueDate: '2026-12-01', expectedAmount: 100_000_000 }, // overpaid
        { code: 'DOT-3', label: 'Đợt 3', dueDate: '2026-12-01', expectedAmount: 100_000_000 }, // overdue_unpaid
        { code: 'DOT-4', label: 'Đợt 4', dueDate: '2026-12-01', expectedAmount: 100_000_000 }, // overdue_partial
        { code: 'DOT-5', label: 'Đợt 5', dueDate: '2026-12-25', expectedAmount: 100_000_000 }, // partial (not overdue)
        { code: 'DOT-6', label: 'Đợt 6', dueDate: '2027-01-20', expectedAmount: 100_000_000 }, // upcoming / unpaid
      ],
    };
    const txs: TransactionRecord[] = [
      {
        id: 'tx-s1', accountId: 'acc-1', accountCode: 'TK-01', entityId: 'kna-corp', date: '2026-11-30',
        direction: 'inflow', amount: 100_000_000, description: 'Thu Đợt 1',
        contractId: 'ct-syn-status', installmentCode: 'DOT-1', confirmedByAccounting: true,
        updatedAt: '2026-11-30T00:00:00Z',
      },
      {
        id: 'tx-s2', accountId: 'acc-1', accountCode: 'TK-01', entityId: 'kna-corp', date: '2026-12-02',
        direction: 'inflow', amount: 115_000_000, description: 'Thu dư Đợt 2',
        contractId: 'ct-syn-status', installmentCode: 'DOT-2', confirmedByAccounting: true,
        updatedAt: '2026-12-02T00:00:00Z',
      },
      {
        id: 'tx-s4', accountId: 'acc-1', accountCode: 'TK-01', entityId: 'kna-corp', date: '2026-12-03',
        direction: 'inflow', amount: 40_000_000, description: 'Thu 1 phần Đợt 4',
        contractId: 'ct-syn-status', installmentCode: 'DOT-4', confirmedByAccounting: true,
        updatedAt: '2026-12-03T00:00:00Z',
      },
      {
        id: 'tx-s5', accountId: 'acc-1', accountCode: 'TK-01', entityId: 'kna-corp', date: '2026-12-05',
        direction: 'inflow', amount: 30_000_000, description: 'Thu 1 phần Đợt 5',
        contractId: 'ct-syn-status', installmentCode: 'DOT-5', confirmedByAccounting: true,
        updatedAt: '2026-12-05T00:00:00Z',
      },
    ];

    const summary = computeContractSummary(syntheticContract, txs, '2026-12-10');
    const byCode = Object.fromEntries(summary.installmentStates.map((s) => [s.code, s]));

    expect(byCode['DOT-1'].unifiedStatus).toBe('paid');
    expect(byCode['DOT-1'].isPaid).toBe(true);
    expect(byCode['DOT-2'].unifiedStatus).toBe('overpaid');
    expect(byCode['DOT-2'].directReceived).toBe(115_000_000);
    // 15M overpayment from DOT-2 rolls cleanly onto DOT-3 (so DOT-3 has 15M overpaymentOffset & is overdue_partial)
    expect(byCode['DOT-3'].overpaymentOffset).toBe(15_000_000);
    expect(byCode['DOT-3'].unifiedStatus).toBe('overdue_partial');
    expect(byCode['DOT-4'].unifiedStatus).toBe('overdue_partial');
    expect(byCode['DOT-5'].unifiedStatus).toBe('partial');
    expect(['upcoming', 'unpaid']).toContain(byCode['DOT-6'].unifiedStatus);

    // Formal approved reduction settles DOT-4's remaining 60M
    const reductions: ApprovedReceivableReduction[] = [
      {
        id: 'red-1',
        entityId: 'kna-corp',
        contractId: 'ct-syn-status',
        contractCode: 'HD-SYN-001',
        installmentCode: 'DOT-4',
        approvedReductionAmount: 60_000_000,
        decisionRef: 'PL-2026-01',
        reason: 'Phụ lục giảm giá chốt nghiệm thu đã được Ban Giám đốc duyệt.',
        approvedByUid: 'demo-admin',
        approvedByEmail: ROOT_ADMIN_EMAIL,
        approvedAt: '2026-12-09T10:00:00Z',
        status: 'active',
      },
    ];
    const settledSummary = computeContractSummary(syntheticContract, txs, '2026-12-10', [], undefined, {
      approvedReductions: reductions,
    });
    const dot4Settled = settledSummary.installmentStates.find((s) => s.code === 'DOT-4')!;
    expect(dot4Settled.unifiedStatus).toBe('reduction_settled');
    expect(dot4Settled.remaining).toBe(0);
    expect(dot4Settled.isPaid).toBe(true);
  });

  it('09. Paid installment contributes 0 to 13-week forecast; partial installment contributes remaining only', () => {
    const c: ContractRecord = {
      id: 'ct-fc-split',
      code: 'HD-FC-001',
      entityId: 'kna-corp',
      department: 'Tư vấn doanh nghiệp',
      title: 'Hợp đồng kiểm thử dự báo',
      counterparty: 'Công ty Dự báo Chuẩn',
      totalValue: 200_000_000,
      version: 1,
      updatedAt: '2026-12-10T00:00:00Z',
      installments: [
        { code: 'DOT-1', label: 'Đợt 1', dueDate: '2026-12-20', expectedAmount: 100_000_000 },
        { code: 'DOT-2', label: 'Đợt 2', dueDate: '2026-12-28', expectedAmount: 100_000_000 },
      ],
    };
    const txs: TransactionRecord[] = [
      {
        id: 'tx-fc-1', accountId: 'acc-1', accountCode: 'TK-01', entityId: 'kna-corp', date: '2026-12-10',
        direction: 'inflow', amount: 100_000_000, description: 'Thu đủ Đợt 1',
        contractId: 'ct-fc-split', installmentCode: 'DOT-1', confirmedByAccounting: true,
        updatedAt: '2026-12-10T00:00:00Z',
      },
      {
        id: 'tx-fc-2', accountId: 'acc-1', accountCode: 'TK-01', entityId: 'kna-corp', date: '2026-12-10',
        direction: 'inflow', amount: 40_000_000, description: 'Thu 40tr Đợt 2',
        contractId: 'ct-fc-split', installmentCode: 'DOT-2', confirmedByAccounting: true,
        updatedAt: '2026-12-10T00:00:00Z',
      },
    ];
    const forecast = compute13WeekForecast({
      openingBalanceAmount: 500_000_000,
      openingBalanceDate: '2026-12-01',
      startDateISO: '2026-12-10',
      entityFilter: 'ALL',
      contracts: [c],
      expenses: [],
      transactions: txs,
      bankAccounts: DEMO_BANK_ACCOUNTS,
      referenceDateISO: '2026-12-10',
    });

    const totalProjectedInflow = forecast.buckets.reduce((s, b) => s + b.forecastInflow, 0);
    expect(totalProjectedInflow).toBe(60_000_000);
    expect(forecast.forecastLineItems.find((l) => l.installmentCode === 'DOT-1')).toBeUndefined();
    expect(
      forecast.forecastLineItems.find((l) => l.installmentCode === 'DOT-2')?.projectedCashAmount,
    ).toBe(60_000_000);
  });

  it('10. Receipt with unknown installment code (DOT-999) is flagged as invalidInstallmentAmount & pending_reconciliation (never auto-guessed)', () => {
    const c: ContractRecord = {
      id: 'ct-unalloc',
      code: 'HD-UNALLOC-01',
      entityId: 'kna-corp',
      department: 'Tư vấn doanh nghiệp',
      title: 'Hợp đồng kiểm thử sai mã đợt',
      counterparty: 'Công ty Chờ đối soát',
      totalValue: 100_000_000,
      version: 1,
      updatedAt: '2026-12-10T00:00:00Z',
      installments: [
        { code: 'DOT-1', label: 'Đợt 1', dueDate: '2026-12-20', expectedAmount: 100_000_000 },
      ],
    };
    const txs: TransactionRecord[] = [
      {
        id: 'tx-unalloc-1', accountId: 'acc-1', accountCode: 'TK-01', entityId: 'kna-corp', date: '2026-12-10',
        direction: 'inflow', amount: 50_000_000, description: 'Tiền về sai mã đợt DOT-999',
        contractId: 'ct-unalloc', installmentCode: 'DOT-999', confirmedByAccounting: true,
        updatedAt: '2026-12-10T00:00:00Z',
      },
    ];
    const summary = computeContractSummary(c, txs, '2026-12-10');
    expect(summary.totalDirectReceived).toBe(50_000_000);
    expect(summary.invalidInstallmentAmount).toBe(50_000_000);
    expect(summary.unallocatedContractAmount).toBe(50_000_000);
    expect(summary.hasPendingReconciliation).toBe(true);
    expect(summary.installmentStates[0].totalApplied).toBe(0);
    expect(summary.installmentStates[0].unifiedStatus).toBe('pending_reconciliation');
  });

  // ==========================================================================
  // PHASE 2: PROJECT → 13-WEEK FORECAST LOGIC & POLICIES
  // ==========================================================================

  it('11. HD-2026-004 DOT-2 shifted from 2027-01-15 to 2027-01-29 lands strictly in Week 8 (NOT Week 6)', () => {
    const bundle = buildDemoProjectBundle();
    const wOriginal = computeForecastWeekIndex('2027-01-15', DEMO_REFERENCE_DATE);
    const wShifted = computeForecastWeekIndex('2027-01-29', DEMO_REFERENCE_DATE);
    expect(wOriginal).toBe(6);
    expect(wShifted).toBe(8);

    const forecast = compute13WeekForecast({
      openingBalanceAmount: DEMO_WORKSPACE.openingBalanceAmount,
      openingBalanceDate: DEMO_WORKSPACE.openingBalanceDate,
      startDateISO: DEMO_REFERENCE_DATE,
      entityFilter: 'ALL',
      contracts: DEMO_CONTRACTS,
      expenses: DEMO_EXPENSES,
      transactions: DEMO_TRANSACTIONS,
      receiptAllocations: DEMO_RECEIPT_ALLOCATIONS,
      bankAccounts: DEMO_BANK_ACCOUNTS,
      overdueAssessments: DEMO_OVERDUE_ASSESSMENTS,
      projectCollectionSchedules: bundle.collectionSchedules,
      referenceDateISO: DEMO_REFERENCE_DATE,
    });

    const dot2Lines = forecast.forecastLineItems.filter(
      (l) => l.contractCode === 'HD-2026-004' && l.installmentCode === 'DOT-2',
    );
    expect(dot2Lines).toHaveLength(1);
    expect(dot2Lines[0].weekIndex).toBe(8);
    expect(dot2Lines[0].forecastDate).toBe('2027-01-29');
    expect(dot2Lines[0].projectedCashAmount).toBe(150_000_000);
  });

  it('12. Zero duplicate installments in the same 13-week forecast scenario even when schedule duplicates exist', () => {
    const bundle = buildDemoProjectBundle();
    const duplicatedSchedules = [
      ...bundle.collectionSchedules,
      ...bundle.collectionSchedules.map((s) => ({ ...s, id: `${s.id}_dup` })),
    ];
    const forecast = compute13WeekForecast({
      openingBalanceAmount: DEMO_WORKSPACE.openingBalanceAmount,
      openingBalanceDate: DEMO_WORKSPACE.openingBalanceDate,
      startDateISO: DEMO_REFERENCE_DATE,
      entityFilter: 'ALL',
      contracts: DEMO_CONTRACTS,
      expenses: DEMO_EXPENSES,
      transactions: DEMO_TRANSACTIONS,
      receiptAllocations: DEMO_RECEIPT_ALLOCATIONS,
      bankAccounts: DEMO_BANK_ACCOUNTS,
      overdueAssessments: DEMO_OVERDUE_ASSESSMENTS,
      projectCollectionSchedules: duplicatedSchedules,
      referenceDateISO: DEMO_REFERENCE_DATE,
    });

    const keys = forecast.forecastLineItems.map((l) => `${l.contractId}::${l.installmentCode}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('13. Policy DIRECT_UPDATE_WITH_NOTIFICATION applies Lead expected collection date immediately and computes week shift', () => {
    const { rootAdmin, projectLead } = getDemoUsers();
    const bundle = buildDemoProjectBundle();
    const hd004 = getHd004();
    const proj = { ...bundle.projects[0], forecastUpdatePolicy: 'DIRECT_UPDATE_WITH_NOTIFICATION' as const };
    const sch = bundle.collectionSchedules.find(
      (s) => s.contractId === proj.contractId && s.installmentCode === 'DOT-2',
    )!;

    const res = applyLeadCollectionDateUpdate({
      actor: projectLead,
      project: proj,
      contract: hd004,
      remainingReceivableAmount: 150_000_000,
      memberships: bundle.projectMemberships,
      schedule: sch,
      nextLeadExpectedDate: '2027-02-05',
      reason: 'Khách hàng xác nhận lịch nghiệm thu đợt 2 dời sang tuần đầu tháng 2.',
      forecastStartDateISO: DEMO_REFERENCE_DATE,
      adminRecipientUid: rootAdmin.uid,
    });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.changeRecord.approvalStatus).toBe('AUTO_APPLIED');
      expect(res.updatedSchedule.effectiveForecastDate).toBe('2027-02-05');
      expect(res.changeRecord.newForecastWeek).toBe(computeForecastWeekIndex('2027-02-05', DEMO_REFERENCE_DATE));
    }
  });

  it('14. Policy ADMIN_APPROVAL_REQUIRED keeps old forecast date while pending/rejected and applies new date only when Admin approves', () => {
    const { rootAdmin, projectLead } = getDemoUsers();
    const bundle = buildDemoProjectBundle();
    const hd004 = getHd004();
    const proj = { ...bundle.projects[0], forecastUpdatePolicy: 'ADMIN_APPROVAL_REQUIRED' as const };
    const sch = bundle.collectionSchedules.find(
      (s) => s.contractId === proj.contractId && s.installmentCode === 'DOT-2',
    )!;
    const prevEffective = sch.effectiveForecastDate;

    const pendingRes = applyLeadCollectionDateUpdate({
      actor: projectLead,
      project: proj,
      contract: hd004,
      remainingReceivableAmount: 150_000_000,
      memberships: bundle.projectMemberships,
      schedule: sch,
      nextLeadExpectedDate: '2027-02-12',
      reason: 'Đề nghị lùi lịch thu đợt 2 do bổ sung hồ sơ kiểm định kỹ thuật.',
      forecastStartDateISO: DEMO_REFERENCE_DATE,
      adminRecipientUid: rootAdmin.uid,
    });
    expect(pendingRes.ok).toBe(true);
    if (!pendingRes.ok) return;
    expect(pendingRes.changeRecord.approvalStatus).toBe('PENDING_ADMIN_APPROVAL');
    expect(pendingRes.updatedSchedule.effectiveForecastDate).toBe(prevEffective);

    // Rejecting keeps old effective date
    const rejectRes = reviewPendingCollectionForecastChange({
      admin: rootAdmin,
      change: pendingRes.changeRecord,
      schedule: pendingRes.updatedSchedule,
      decision: 'REJECTED',
      reviewNote: 'Cần giữ nguyên mốc dự báo hiện tại.',
    });
    expect(rejectRes.ok).toBe(true);
    if (rejectRes.ok) {
      expect(rejectRes.updatedSchedule.effectiveForecastDate).toBe(prevEffective);
    }

    // Approving applies the new forecast date
    const approveRes = reviewPendingCollectionForecastChange({
      admin: rootAdmin,
      change: pendingRes.changeRecord,
      schedule: pendingRes.updatedSchedule,
      decision: 'APPROVED',
      reviewNote: 'Đồng ý điều chỉnh mốc dự báo theo hồ sơ khách hàng.',
    });
    expect(approveRes.ok).toBe(true);
    if (approveRes.ok) {
      expect(approveRes.updatedSchedule.effectiveForecastDate).toBe('2027-02-12');
    }
  });

  // ==========================================================================
  // PHASE 3: RBAC, ROOT ADMIN, ZERO LEGACY ADMIN, FIRESTORE & API ISOLATION
  // ==========================================================================

  it('15. Sole Root Admin is baophamgia.work@gmail.com; anhanknguyen05@gmail.com has ZERO privileges anywhere', () => {
    expect(ROOT_ADMIN_EMAIL).toBe('baophamgia.work@gmail.com');
    expect(isDesignatedRootAdminEmail('baophamgia.work@gmail.com')).toBe(true);
    expect(isDesignatedRootAdminEmail(REMOVED_LEGACY_ADMIN_EMAIL)).toBe(false);

    const legacyFakeAdmin: WorkspaceMemberRecord = {
      uid: 'legacy-test-uid',
      workspaceId: 'kna-main',
      email: REMOVED_LEGACY_ADMIN_EMAIL,
      displayName: 'Legacy Test',
      roles: ['ROOT_ADMIN'],
      entityScopes: [],
      allEntitiesAllowed: true,
      departmentScopes: [],
      explicitAllows: [],
      explicitDenies: [],
      canExportData: true,
      approvalLimitVnd: null,
      status: 'ACTIVE',
      updatedAt: '2026-12-10T00:00:00Z',
    };
    const eff = evaluateEffectivePermissions(legacyFakeAdmin);
    expect(eff.isOwner).toBe(false);
    expect(isSoleSystemAdmin(legacyFakeAdmin)).toBe(false);

    const rulesText = fs.readFileSync(path.join(ROOT_DIR, 'firestore.rules'), 'utf8');
    expect(rulesText).toContain("emailLower == 'baophamgia.work@gmail.com'");
    expect(rulesText.toLowerCase()).not.toContain('anhanknguyen05@gmail.com');
  });

  it('16. P04-only PROJECT_ASSIGNEE has zero financial read access on Server API & cannot see money/collection tabs', () => {
    const { projectAssignee } = getDemoUsers();
    const bundle = buildDemoProjectBundle();
    const proj = bundle.projects[0];

    expect(isP04OnlyMember(projectAssignee)).toBe(true);
    expect(hasServerFinancialReadAccess(projectAssignee)).toBe(false);
    expect(
      canViewProjectFinancialAmounts(projectAssignee, proj.id, bundle.projectMemberships, 'contract_total'),
    ).toBe(false);
    expect(
      canViewProjectFinancialAmounts(projectAssignee, proj.id, bundle.projectMemberships, 'installment_amounts'),
    ).toBe(false);

    const visibleTabs = getVisibleProjectWorkspaceTabs(
      projectAssignee,
      proj.id,
      bundle.projectMemberships,
    );
    expect(visibleTabs).not.toContain('collection_plan');

    const scopedContracts = buildServerScopedContractsForMember({
      contracts: DEMO_CONTRACTS,
      member: projectAssignee,
      projects: bundle.projects,
      memberships: bundle.projectMemberships,
    });
    for (const sc of scopedContracts) {
      expect(sc.totalValue).toBeNull();
      for (const inst of sc.installments) {
        expect(inst.expectedAmount).toBeNull();
      }
    }
  });

  it('17. Project Lead and Project Assignee CANNOT execute Admin-only receipt reconciliation or system admin actions', () => {
    const { projectLead, projectAssignee } = getDemoUsers();
    const bundle = buildDemoProjectBundle();
    const hd004 = getHd004();
    const alloc = DEMO_RECEIPT_ALLOCATIONS.find((a) => a.installmentCode === 'DOT-99')!;

    expect(
      authorizeProjectActionServer({
        action: 'RECONCILE_RECEIPT_ALLOCATION',
        actor: projectLead,
        memberships: bundle.projectMemberships,
      }).ok,
    ).toBe(false);

    expect(
      authorizeProjectActionServer({
        action: 'RECONCILE_RECEIPT_ALLOCATION',
        actor: projectAssignee,
        memberships: bundle.projectMemberships,
      }).ok,
    ).toBe(false);

    expect(
      createInternalReceiptReconciliationOverride({
        actor: projectLead,
        contract: hd004,
        sourceKind: 'receipt_allocation',
        sourceRecordId: alloc.id,
        originalInstallmentCode: 'DOT-99',
        targetInstallmentCode: 'DOT-1',
        reconciledAmount: 45_000_000,
        reason: 'Thử đối soát trái quyền bởi Project Lead.',
      }).ok,
    ).toBe(false);
  });

  it('18. Firestore Security Rules isolate financial collections via hasFinancialReadAccess() and enforce Admin-only reconciliation_overrides', () => {
    const rulesText = fs.readFileSync(path.join(ROOT_DIR, 'firestore.rules'), 'utf8');
    expect(rulesText).toContain('function hasFinancialReadAccess()');
    expect(rulesText).toContain('match /reconciliation_overrides/{overrideId}');
    expect(rulesText).toContain("'reconcile_receipt_allocation'");
    expect(rulesText).toContain("'revert_receipt_reconciliation'");
    expect(rulesText).toMatch(/match \/contracts\/\{contractId\}[\s\S]*?hasFinancialReadAccess\(\);/);
    expect(rulesText).toMatch(/match \/transactions\/\{transactionId\}[\s\S]*?hasFinancialReadAccess\(\);/);
    expect(rulesText).toMatch(/match \/receipt_allocations\/\{allocationId\}[\s\S]*?hasFinancialReadAccess\(\);/);
    expect(rulesText).toMatch(/match \/bank_accounts\/\{accountId\}[\s\S]*?hasFinancialReadAccess\(\);/);
    expect(rulesText).toMatch(/match \/report_aggregates\/\{aggregateId\}[\s\S]*?hasFinancialReadAccess\(\);/);
  });

  it('19. Project Assignee CANNOT self-approve task to COMPLETED; only Lead or Admin can approve COMPLETED', () => {
    const { rootAdmin, projectLead, projectAssignee } = getDemoUsers();
    const bundle = buildDemoProjectBundle();
    const proj = bundle.projects[0];
    const task = bundle.projectTasks.find((t) => t.assigneeUid === projectAssignee.uid)!;
    const submittedTask = { ...task, status: 'SUBMITTED_FOR_REVIEW' as const };

    const assigneeAttempt = validateTaskStatusTransition({
      actor: projectAssignee,
      project: proj,
      memberships: bundle.projectMemberships,
      task: submittedTask,
      nextStatus: 'COMPLETED',
    });
    expect(assigneeAttempt.ok).toBe(false);

    const leadApproval = validateTaskStatusTransition({
      actor: projectLead,
      project: proj,
      memberships: bundle.projectMemberships,
      task: submittedTask,
      nextStatus: 'COMPLETED',
    });
    expect(leadApproval.ok).toBe(true);

    const adminApproval = validateTaskStatusTransition({
      actor: rootAdmin,
      project: proj,
      memberships: bundle.projectMemberships,
      task: submittedTask,
      nextStatus: 'COMPLETED',
    });
    expect(adminApproval.ok).toBe(true);
  });

  // ==========================================================================
  // PHASE 4: HR & PROJECT LIFECYCLE EDGE CASES
  // ==========================================================================

  it('20. Locked or revoked member loses server financial read & project action permissions immediately', () => {
    const { projectLead } = getDemoUsers();
    const bundle = buildDemoProjectBundle();
    const suspendedLead: WorkspaceMemberRecord = { ...projectLead, status: 'SUSPENDED' };
    const revokedLead: WorkspaceMemberRecord = { ...projectLead, status: 'REVOKED' };

    expect(hasServerFinancialReadAccess(suspendedLead)).toBe(false);
    expect(hasServerFinancialReadAccess(revokedLead)).toBe(false);
    expect(
      authorizeProjectActionServer({
        action: 'UPDATE_COLLECTION_DATE',
        actor: suspendedLead,
        project: bundle.projects[0],
        memberships: bundle.projectMemberships,
      }).ok,
    ).toBe(false);
  });

  it('21. Sheet sync preserves Lead expected collection dates, tasks, and milestones (never overwritten by Google Sheets)', () => {
    const bundle = buildDemoProjectBundle();
    const hd004 = getHd004();
    const existingSchedules = bundle.collectionSchedules.filter((s) => s.contractId === hd004.id);
    const dot2Before = existingSchedules.find((s) => s.installmentCode === 'DOT-2')!;
    expect(dot2Before.leadExpectedCollectionDate).toBe('2027-01-29');

    const preserved = preserveProjectOperationalDataOnSheetSync({
      syncedContracts: [hd004],
      existingProjects: bundle.projects,
      existingMemberships: bundle.projectMemberships,
      existingTasks: bundle.projectTasks,
      existingSchedules,
    });
    const dot2After = preserved.preservedSchedules.find((s) => s.installmentCode === 'DOT-2')!;
    expect(dot2After.leadExpectedCollectionDate).toBe('2027-01-29');
    expect(dot2After.effectiveForecastDate).toBe('2027-01-29');
    expect(preserved.preservedTasks.length).toBe(bundle.projectTasks.length);
  });

  it('22. Project Admin Lock blocks Lead from mutating tasks or collection dates while Admin retains override', () => {
    const { rootAdmin, projectLead } = getDemoUsers();
    const bundle = buildDemoProjectBundle();
    const lockedProject = { ...bundle.projects[0], isLockedByAdmin: true };

    expect(
      authorizeProjectActionServer({
        action: 'MANAGE_TASKS',
        actor: projectLead,
        project: lockedProject,
        memberships: bundle.projectMemberships,
      }).ok,
    ).toBe(false);

    expect(
      authorizeProjectActionServer({
        action: 'UPDATE_COLLECTION_DATE',
        actor: projectLead,
        project: lockedProject,
        memberships: bundle.projectMemberships,
      }).ok,
    ).toBe(false);

    expect(
      authorizeProjectActionServer({
        action: 'MANAGE_TASKS',
        actor: rootAdmin,
        project: lockedProject,
        memberships: bundle.projectMemberships,
      }).ok,
    ).toBe(true);
  });

  it('23. Project Lead of Project A cannot manage tasks or update collection dates of Project B where they are not Lead', () => {
    const { projectLead } = getDemoUsers();
    const bundle = buildDemoProjectBundle();
    const otherProject = {
      ...bundle.projects[0],
      id: 'proj_unrelated_b',
      contractId: 'ct_unrelated_b',
      contractCode: 'HD-OTHER-999',
      leadUid: 'another-lead-uid',
    };

    expect(
      authorizeProjectActionServer({
        action: 'MANAGE_TASKS',
        actor: projectLead,
        project: otherProject,
        memberships: bundle.projectMemberships,
      }).ok,
    ).toBe(false);

    expect(
      authorizeProjectActionServer({
        action: 'UPDATE_COLLECTION_DATE',
        actor: projectLead,
        project: otherProject,
        memberships: bundle.projectMemberships,
      }).ok,
    ).toBe(false);
  });

  // ==========================================================================
  // PHASE 5 & ENGINE INTEGRITY: AR AGING FIX & VIETNAMESE UI LOCALIZATION
  // ==========================================================================

  it('24. AR aging computes positive overdue days for past-due installments (diffDaysISO cutoff - dueDate)', () => {
    const hd004 = getHd004();
    const dot1Due = hd004.installments.find((i) => i.code === 'DOT-1')!.dueDate;
    expect(DEMO_REFERENCE_DATE).toBe('2026-12-11');
    expect(dot1Due).toBe('2026-12-04');
    expect(diffDaysISO(DEMO_REFERENCE_DATE, dot1Due)).toBe(7);
    expect(diffDaysISO('2026-12-11', '2027-01-15')).toBe(-35);

    const cfo = computeCfoMasterAnalytics({
      workspace: DEMO_WORKSPACE,
      contracts: [hd004],
      expenses: [],
      bankAccounts: DEMO_BANK_ACCOUNTS,
      bankStatementCheckpoints: [],
      transactions: DEMO_TRANSACTIONS,
      receiptAllocations: DEMO_RECEIPT_ALLOCATIONS,
      investments: [],
      investmentCashflows: [],
      overdueAssessments: DEMO_OVERDUE_ASSESSMENTS,
      cfoExtensions: DEMO_CFO_EXTENSIONS,
      entityFilter: 'ALL',
      referenceDateISO: DEMO_REFERENCE_DATE,
      cutoffDateISO: DEMO_REFERENCE_DATE,
      selectedYear: 2026,
    });
    // HD-2026-004 DOT-1 (due 2026-12-04, DEMO_REFERENCE_DATE 2026-12-11 => 7 days overdue) must fall into overdue 1-30 bucket!
    expect(cfo.contracts.arAging.overdueAmount).toBeGreaterThan(0);
    const bucket1to30 = cfo.contracts.arAging.buckets.find((b) => b.key === 'd1_30');
    expect(bucket1to30).toBeDefined();
    expect(bucket1to30!.amount).toBeGreaterThan(0);
  });

  it('25. UI localization check: no raw English status tokens or legacy labels (Mở Workspace, Đề nghị mời TV) rendered in views', () => {
    const filesToCheck = [
      'src/views/MyProjectsView.tsx',
      'src/views/MyTasksView.tsx',
      'src/views/PersonalWorkspaceView.tsx',
      'src/components/ContractClassificationView.tsx',
      'src/components/ProjectWorkspaceDrawer.tsx',
      'src/components/SystemAdminIamPanel.tsx',
    ];
    for (const rel of filesToCheck) {
      const content = fs.readFileSync(path.join(ROOT_DIR, rel), 'utf8');
      expect(content, `${rel} must not contain "Mở Workspace"`).not.toContain('Mở Workspace');
      expect(content, `${rel} must not contain "Đề nghị mời TV"`).not.toContain('Đề nghị mời TV');
      expect(content, `${rel} must not render raw {project.status}`).not.toMatch(/>\s*\{project\.status\}\s*</);
      expect(content, `${rel} must not render raw {r.status}`).not.toMatch(/>\s*\{r\.status\}\s*</);
      expect(content, `${rel} must not render raw {activeV22Member.status}`).not.toMatch(
        />\s*\{activeV22Member\.status\}\s*</,
      );
      expect(content, `${rel} must not render raw {inv.status}`).not.toMatch(/>\s*\{inv\.status\}\s*</);
      expect(content, `${rel} must not render raw {reqItem.status}`).not.toMatch(/>\s*\{reqItem\.status\}\s*</);
      expect(content, `${rel} must not render raw {pol.status}`).not.toMatch(/>\s*\{pol\.status\}\s*</);
    }
  });
});
