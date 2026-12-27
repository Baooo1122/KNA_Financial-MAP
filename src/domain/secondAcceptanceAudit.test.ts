import { describe, expect, it } from 'vitest';
import {
  DEMO_BANK_ACCOUNTS,
  DEMO_CONTRACTS,
  DEMO_OVERDUE_ASSESSMENTS,
  DEMO_RECEIPT_ALLOCATIONS,
  DEMO_REFERENCE_DATE,
  DEMO_TRANSACTIONS,
  DEMO_WORKSPACE,
} from './demoData.ts';
import { computeCfoMasterAnalytics, DEMO_CFO_EXTENSIONS } from './cfoExtensions.ts';
import {
  analyzeReceiptAllocations,
  computeContractSummary,
  diffDaysISO,
} from './engine.ts';
import {
  buildDemoProjectBundle,
  buildDemoProjectV22Members,
} from './projectDemoData.ts';
import {
  computeAdminProjectControlSummary,
  computeProjectOperationalAlerts,
  createInternalReceiptReconciliationOverride,
  formatReconciliationNoticeForAudience,
  projectSafeNotificationsForMember,
  projectSafeProgressHistoryForMember,
  resolveFinancialMessageAudience,
  type ProjectMembership,
  type ProjectProgressHistory,
} from './projectManagement.ts';
import {
  buildDemoV22Members,
  type IamNotificationRecord,
  type WorkspaceMemberRecord,
} from './iamV22.ts';
import type { ContractRecord, ReceiptAllocationRecord } from './types.ts';

function getDemoActors() {
  const members = [...buildDemoV22Members(), ...buildDemoProjectV22Members()];
  const rootAdmin = members.find((m) => m.email === 'baophamgia.work@gmail.com')!;
  const projectLead = members.find((m) => m.email === 'lead.phaply@k-capital.vn')!;
  const projectAssignee = members.find((m) => m.email === 'vy.phaply@k-capital.vn')!;
  return { rootAdmin, projectLead, projectAssignee };
}

function getHd004() {
  return DEMO_CONTRACTS.find((c) => c.code === 'HD-2026-004')!;
}

describe('Second Acceptance Test — Group 1: Domain Engine (P0-01, P0-02, P0-03, P1-01)', () => {
  // ==========================================================================
  // P0-01: STRUCTURAL ROLE-SCOPED FINANCIAL REDACTION & LIVE REVOCATION
  // ==========================================================================

  it('P0-01.1: Lead without money permission NEVER receives 45.000.000 or DOT-99 in notices, alerts, notifications, or history', () => {
    const { rootAdmin, projectLead, projectAssignee } = getDemoActors();
    const bundle = buildDemoProjectBundle();
    const hd004 = getHd004();
    const proj004 = bundle.projects.find((p) => p.contractId === hd004.id)!;
    const analysis = analyzeReceiptAllocations({
      transactions: DEMO_TRANSACTIONS,
      allocations: DEMO_RECEIPT_ALLOCATIONS,
      contracts: DEMO_CONTRACTS,
    });
    const summary = computeContractSummary(
      hd004,
      DEMO_TRANSACTIONS,
      DEMO_REFERENCE_DATE,
      DEMO_RECEIPT_ALLOCATIONS,
      analysis,
    );
    const dot1 = summary.installmentStates.find((i) => i.code === 'DOT-1')!;
    expect(dot1.hasPendingReconciliation).toBe(true);
    expect(dot1.reconciliationContext).toBeDefined();

    // Default neutral note on ComputedInstallmentState must NEVER embed money or DOT-99
    expect(dot1.reconciliationNote).toBe('Khoản thanh toán đang chờ bộ phận tài chính đối soát.');
    expect(dot1.reconciliationNote).not.toMatch(/45\.000\.000|DOT-99/);

    // Role-scoped audience resolution
    const adminAudience = resolveFinancialMessageAudience(rootAdmin, proj004.id, bundle.projectMemberships);
    const leadAudience = resolveFinancialMessageAudience(projectLead, proj004.id, bundle.projectMemberships);
    const assigneeAudience = resolveFinancialMessageAudience(projectAssignee, proj004.id, bundle.projectMemberships);

    expect(adminAudience).toBe('financial_authorized');
    expect(leadAudience).toBe('lead_no_amounts');
    expect(assigneeAudience).toBe('assignee');

    // Role-scoped formatting at delivery time
    const adminText = formatReconciliationNoticeForAudience(dot1.reconciliationContext, adminAudience);
    const leadText = formatReconciliationNoticeForAudience(dot1.reconciliationContext, leadAudience);
    const assigneeText = formatReconciliationNoticeForAudience(dot1.reconciliationContext, assigneeAudience);

    expect(adminText).toContain('45.000.000');
    expect(adminText).toContain('DOT-99');
    expect(leadText).toBe('Khoản thanh toán đang chờ bộ phận tài chính đối soát.');
    expect(leadText).not.toMatch(/45|DOT-99|VNĐ|₫/i);
    expect(assigneeText).toBeNull();

    // Alerts per role
    const projTasks = bundle.projectTasks.filter((t) => t.projectId === proj004.id);
    const projSchedules = bundle.collectionSchedules.filter((s) => s.projectId === proj004.id);

    const leadAlerts = computeProjectOperationalAlerts({
      project: proj004,
      tasks: projTasks,
      schedules: projSchedules,
      referenceDateISO: DEMO_REFERENCE_DATE,
      contractSummary: summary,
      viewer: projectLead,
      memberships: bundle.projectMemberships,
    });
    const leadReconAlert = leadAlerts.find((a) => a.alertCode === 'PAYMENT_PENDING_RECONCILIATION');
    expect(leadReconAlert).toBeDefined();
    expect(leadReconAlert!.detail).toBe('Khoản thanh toán đang chờ bộ phận tài chính đối soát.');
    expect(JSON.stringify(leadAlerts)).not.toMatch(/45\.000\.000|DOT-99/);

    const adminAlerts = computeProjectOperationalAlerts({
      project: proj004,
      tasks: projTasks,
      schedules: projSchedules,
      referenceDateISO: DEMO_REFERENCE_DATE,
      contractSummary: summary,
      viewer: rootAdmin,
      memberships: bundle.projectMemberships,
    });
    const adminReconAlert = adminAlerts.find((a) => a.alertCode === 'PAYMENT_PENDING_RECONCILIATION');
    expect(adminReconAlert).toBeDefined();
    expect(adminReconAlert!.detail).toContain('45.000.000');
    expect(adminReconAlert!.detail).toContain('DOT-99');

    const assigneeAlerts = computeProjectOperationalAlerts({
      project: proj004,
      tasks: projTasks,
      schedules: projSchedules,
      referenceDateISO: DEMO_REFERENCE_DATE,
      contractSummary: summary,
      viewer: projectAssignee,
      memberships: bundle.projectMemberships,
    });
    expect(
      assigneeAlerts.some(
        (a) => a.kind === 'collection_impacted' || a.alertCode === 'PAYMENT_PENDING_RECONCILIATION',
      ),
    ).toBe(false);
    expect(JSON.stringify(assigneeAlerts)).not.toMatch(/45\.000\.000|DOT-99|đối soát/i);
  });

  it('P0-01.2: Live revocation of financial view permission immediately removes monetary details from alerts, history, and notifications', () => {
    const { projectLead, projectAssignee } = getDemoActors();
    const bundle = buildDemoProjectBundle();
    const hd004 = getHd004();
    const proj004 = bundle.projects.find((p) => p.contractId === hd004.id)!;
    const analysis = analyzeReceiptAllocations({
      transactions: DEMO_TRANSACTIONS,
      allocations: DEMO_RECEIPT_ALLOCATIONS,
      contracts: DEMO_CONTRACTS,
    });
    const summary = computeContractSummary(
      hd004,
      DEMO_TRANSACTIONS,
      DEMO_REFERENCE_DATE,
      DEMO_RECEIPT_ALLOCATIONS,
      analysis,
    );

    // Step A: Grant Lead financial view permission
    const membershipsWithMoney: ProjectMembership[] = bundle.projectMemberships.map((m) =>
      m.projectId === proj004.id && m.uid === projectLead.uid
        ? { ...m, canViewInstallmentAmounts: true, canViewContractTotal: true }
        : m,
    );
    expect(resolveFinancialMessageAudience(projectLead, proj004.id, membershipsWithMoney)).toBe(
      'financial_authorized',
    );
    const alertsBeforeRevoke = computeProjectOperationalAlerts({
      project: proj004,
      tasks: bundle.projectTasks.filter((t) => t.projectId === proj004.id),
      schedules: bundle.collectionSchedules.filter((s) => s.projectId === proj004.id),
      referenceDateISO: DEMO_REFERENCE_DATE,
      contractSummary: summary,
      viewer: projectLead,
      memberships: membershipsWithMoney,
    });
    expect(alertsBeforeRevoke.find((a) => a.alertCode === 'PAYMENT_PENDING_RECONCILIATION')?.detail).toContain(
      '45.000.000',
    );

    // Step B: Revoke financial view permission immediately (without reload)
    const membershipsRevoked: ProjectMembership[] = membershipsWithMoney.map((m) =>
      m.projectId === proj004.id && m.uid === projectLead.uid
        ? { ...m, canViewInstallmentAmounts: false, canViewContractTotal: false }
        : m,
    );
    expect(resolveFinancialMessageAudience(projectLead, proj004.id, membershipsRevoked)).toBe(
      'lead_no_amounts',
    );
    const alertsAfterRevoke = computeProjectOperationalAlerts({
      project: proj004,
      tasks: bundle.projectTasks.filter((t) => t.projectId === proj004.id),
      schedules: bundle.collectionSchedules.filter((s) => s.projectId === proj004.id),
      referenceDateISO: DEMO_REFERENCE_DATE,
      contractSummary: summary,
      viewer: projectLead,
      memberships: membershipsRevoked,
    });
    expect(JSON.stringify(alertsAfterRevoke)).not.toMatch(/45\.000\.000|DOT-99/);

    // Notifications containing financial numbers are scrubbed after revocation
    const sampleNotifications: IamNotificationRecord[] = [
      {
        id: 'n-fin-1',
        workspaceId: DEMO_WORKSPACE.id,
        recipientUid: projectLead.uid,
        eventType: 'data_quality_alert',
        title: 'Đối soát DOT-1',
        summary: 'Hợp đồng HD-2026-004 có 45.000.000 VNĐ sai mã đợt DOT-99 chờ đối soát.',
        priority: 'high',
        read: false,
        targetTab: 'my_projects',
        channel: 'in_app',
        createdAt: '2026-12-11T08:00:00Z',
      },
      {
        id: 'n-task-1',
        workspaceId: DEMO_WORKSPACE.id,
        recipientUid: projectAssignee.uid,
        eventType: 'action_assigned',
        title: 'Công việc cần hoàn thành',
        summary: 'Hoàn thiện hồ sơ kỹ thuật trước 15/12/2026.',
        priority: 'medium',
        read: false,
        targetTab: 'my_tasks',
        channel: 'in_app',
        createdAt: '2026-12-11T08:05:00Z',
      },
      {
        id: 'n-fin-assignee',
        workspaceId: DEMO_WORKSPACE.id,
        recipientUid: projectAssignee.uid,
        eventType: 'data_quality_alert',
        title: 'Cập nhật dự báo thu',
        summary: 'Đợt DOT-1 trị giá 180.000.000 VNĐ thay đổi ngày thu.',
        priority: 'high',
        read: false,
        targetTab: 'my_projects',
        channel: 'in_app',
        createdAt: '2026-12-11T08:10:00Z',
      },
    ];

    const safeLeadNotifs = projectSafeNotificationsForMember(
      sampleNotifications.filter((n) => n.recipientUid === projectLead.uid),
      projectLead,
      membershipsRevoked,
    );
    expect(safeLeadNotifs).toHaveLength(1);
    expect(safeLeadNotifs[0].summary).toBe('Khoản thanh toán đang chờ bộ phận tài chính đối soát.');
    expect(safeLeadNotifs[0].summary).not.toMatch(/45\.000\.000|DOT-99/);

    const safeAssigneeNotifs = projectSafeNotificationsForMember(
      sampleNotifications.filter((n) => n.recipientUid === projectAssignee.uid),
      projectAssignee,
      membershipsRevoked,
    );
    expect(safeAssigneeNotifs).toHaveLength(1);
    expect(safeAssigneeNotifs[0].id).toBe('n-task-1');

    // Progress history scrubbing
    const sampleHistory: ProjectProgressHistory[] = [
      {
        id: 'h1',
        workspaceId: DEMO_WORKSPACE.id,
        projectId: proj004.id,
        contractId: hd004.id,
        eventType: 'collection_date_updated',
        actorUid: projectLead.uid,
        actorName: projectLead.displayName,
        summary: 'Cập nhật ngày thu DOT-1 (180.000.000 VNĐ) sang 06/12/2026',
        createdAt: '2026-12-05T09:00:00Z',
      },
      {
        id: 'h2',
        workspaceId: DEMO_WORKSPACE.id,
        projectId: proj004.id,
        contractId: hd004.id,
        eventType: 'task_status_changed',
        actorUid: projectAssignee.uid,
        actorName: projectAssignee.displayName,
        summary: 'Chuyển trạng thái việc sang Đang thực hiện',
        createdAt: '2026-12-06T09:00:00Z',
      },
    ];
    const leadHist = projectSafeProgressHistoryForMember(
      sampleHistory,
      projectLead,
      proj004.id,
      membershipsRevoked,
    );
    expect(leadHist).toHaveLength(2);
    expect(leadHist[0].summary).not.toContain('180.000.000');

    const assigneeHist = projectSafeProgressHistoryForMember(
      sampleHistory,
      projectAssignee,
      proj004.id,
      membershipsRevoked,
    );
    expect(assigneeHist).toHaveLength(1);
    expect(assigneeHist[0].eventType).toBe('task_status_changed');
  });

  // ==========================================================================
  // P0-02: RISKY RECEIVABLE KPI (605M NOT 650M) & RECONCILIATION INVARIANTS
  // ==========================================================================

  it('P0-02.1: Risky Receivable KPI equals 605.000.000 VNĐ (not 650M) and stays 605M after reconciling 45M -> DOT-1', () => {
    const { rootAdmin } = getDemoActors();
    const bundle = buildDemoProjectBundle();
    const hd004 = getHd004();

    // BEFORE reconciliation
    const beforeCtrl = computeAdminProjectControlSummary({
      contracts: DEMO_CONTRACTS,
      projects: bundle.projects,
      tasks: bundle.projectTasks,
      schedules: bundle.collectionSchedules,
      forecastChanges: bundle.collectionForecastChanges,
      transactions: DEMO_TRANSACTIONS,
      receiptAllocations: DEMO_RECEIPT_ALLOCATIONS,
      referenceDateISO: DEMO_REFERENCE_DATE,
      reconciliationOverrides: [],
    });

    // HD-2026-004 remaining = 405M (450M - 45M unallocated), HD-2026-003 remaining = 200M => 605M!
    expect(beforeCtrl.totalAtRiskReceivableAmount).toBe(605_000_000);
    expect(beforeCtrl.totalUnmatchedInstallmentObligation).toBe(690_000_000);
    expect(beforeCtrl.totalUnallocatedReceivedCash).toBe(45_000_000);

    // Perform Root Admin reconciliation 45M (DOT-99) -> DOT-1
    const reconRes = createInternalReceiptReconciliationOverride({
      actor: rootAdmin,
      sourceKind: 'receipt_allocation',
      sourceRecordId: 'ra-008',
      contract: hd004,
      originalInstallmentCode: 'DOT-99',
      targetInstallmentCode: 'DOT-1',
      reconciledAmount: 45_000_000,
      maxAllocatableAmount: 45_000_000,
      statementCode: 'SK-TCB-1206-09',
      reason: 'Đối chiếu ủy nhiệm chi TCB xác nhận thanh toán đợt 1 hợp đồng HD-2026-004.',
    });
    expect(reconRes.ok).toBe(true);
    if (!reconRes.ok) return;

    const overrides = [reconRes.override];
    const analysis = analyzeReceiptAllocations({
      transactions: DEMO_TRANSACTIONS,
      allocations: DEMO_RECEIPT_ALLOCATIONS,
      contracts: DEMO_CONTRACTS,
    });
    const afterSummary = computeContractSummary(
      hd004,
      DEMO_TRANSACTIONS,
      DEMO_REFERENCE_DATE,
      DEMO_RECEIPT_ALLOCATIONS,
      analysis,
      { reconciliationOverrides: overrides },
    );

    // Exact post-reconciliation invariants
    expect(afterSummary.totalDirectReceived).toBe(45_000_000); // unchanged
    expect(afterSummary.totalRemaining).toBe(405_000_000); // unchanged
    expect(afterSummary.invalidInstallmentAmount).toBe(0); // 45M -> 0
    expect(afterSummary.installmentStates.find((i) => i.code === 'DOT-1')!.remaining).toBe(135_000_000); // 180M -> 135M
    expect(afterSummary.installmentStates.find((i) => i.code === 'DOT-2')!.remaining).toBe(150_000_000); // unchanged
    expect(afterSummary.installmentStates.find((i) => i.code === 'DOT-3')!.remaining).toBe(120_000_000); // unchanged

    const afterCtrl = computeAdminProjectControlSummary({
      contracts: DEMO_CONTRACTS,
      projects: bundle.projects,
      tasks: bundle.projectTasks,
      schedules: bundle.collectionSchedules,
      forecastChanges: bundle.collectionForecastChanges,
      transactions: DEMO_TRANSACTIONS,
      receiptAllocations: DEMO_RECEIPT_ALLOCATIONS,
      referenceDateISO: DEMO_REFERENCE_DATE,
      reconciliationOverrides: overrides,
    });

    // KPI Risky Receivable stays 605.000.000 VNĐ! Unallocated drops 45M -> 0!
    expect(afterCtrl.totalAtRiskReceivableAmount).toBe(605_000_000);
    expect(afterCtrl.totalUnallocatedReceivedCash).toBe(0);
    expect(afterCtrl.totalUnmatchedInstallmentObligation).toBe(645_000_000);
  });

  it('P0-02.2 & P0-03: Multi-installment split, over-allocation guard, double-submit guard, Sheet-fix conflict guard (zero double-allocation), and non-arbitrary ambiguous scope', () => {
    const { rootAdmin, projectLead } = getDemoActors();
    const hd004 = getHd004();
    const analysis = analyzeReceiptAllocations({
      transactions: DEMO_TRANSACTIONS,
      allocations: DEMO_RECEIPT_ALLOCATIONS,
      contracts: DEMO_CONTRACTS,
    });

    const dot99Allocation = DEMO_RECEIPT_ALLOCATIONS.find(
      (a) => a.statementCode === 'SK-TCB-1206-09' && a.installmentCode === 'DOT-99',
    )!;
    expect(dot99Allocation).toBeDefined();

    // Non-admin rejected
    const leadAttempt = createInternalReceiptReconciliationOverride({
      actor: projectLead,
      sourceKind: 'receipt_allocation',
      sourceRecordId: dot99Allocation.id,
      contract: hd004,
      originalInstallmentCode: 'DOT-99',
      targetInstallmentCode: 'DOT-1',
      reconciledAmount: 45_000_000,
      maxAllocatableAmount: 45_000_000,
      reason: 'Lead không được phép tự đối soát phân bổ.',
    });
    expect(leadAttempt.ok).toBe(false);

    // Over-allocation rejected (46M > 45M)
    const overAttempt = createInternalReceiptReconciliationOverride({
      actor: rootAdmin,
      sourceKind: 'receipt_allocation',
      sourceRecordId: dot99Allocation.id,
      contract: hd004,
      originalInstallmentCode: 'DOT-99',
      targetInstallmentCode: 'DOT-1',
      reconciledAmount: 46_000_000,
      maxAllocatableAmount: 45_000_000,
      reason: 'Thử phân bổ vượt quá số tiền thực nhận trên sao kê.',
    });
    expect(overAttempt.ok).toBe(false);

    // Multi-installment split: 30M -> DOT-1 and 15M -> DOT-2
    const splitRes = createInternalReceiptReconciliationOverride({
      actor: rootAdmin,
      sourceKind: 'receipt_allocation',
      sourceRecordId: dot99Allocation.id,
      contract: hd004,
      originalInstallmentCode: 'DOT-99',
      targetInstallmentCode: 'DOT-1',
      reconciledAmount: 45_000_000,
      allocations: [
        { installmentCode: 'DOT-1', amount: 30_000_000 },
        { installmentCode: 'DOT-2', amount: 15_000_000 },
      ],
      maxAllocatableAmount: 45_000_000,
      statementCode: 'SK-TCB-1206-09',
      reason: 'Phân bổ tách 30 triệu vào DOT-1 và 15 triệu vào DOT-2 theo biên bản đối chiếu.',
    });
    expect(splitRes.ok).toBe(true);
    if (!splitRes.ok) return;

    // Duplicate active override on same sourceRecordId is rejected (concurrency / double-submit guard)
    const dupRes = createInternalReceiptReconciliationOverride({
      actor: rootAdmin,
      sourceKind: 'receipt_allocation',
      sourceRecordId: dot99Allocation.id,
      contract: hd004,
      originalInstallmentCode: 'DOT-99',
      targetInstallmentCode: 'DOT-1',
      reconciledAmount: 45_000_000,
      maxAllocatableAmount: 45_000_000,
      existingActiveOverrides: [splitRes.override],
      reason: 'Thử gửi trùng yêu cầu đối soát cùng một chứng từ sao kê.',
    });
    expect(dupRes.ok).toBe(false);

    const splitSummary = computeContractSummary(
      hd004,
      DEMO_TRANSACTIONS,
      DEMO_REFERENCE_DATE,
      DEMO_RECEIPT_ALLOCATIONS,
      analysis,
      { reconciliationOverrides: [splitRes.override] },
    );
    expect(splitSummary.totalDirectReceived).toBe(45_000_000);
    expect(splitSummary.invalidInstallmentAmount).toBe(0);
    expect(splitSummary.installmentStates.find((i) => i.code === 'DOT-1')!.remaining).toBe(150_000_000);
    expect(splitSummary.installmentStates.find((i) => i.code === 'DOT-2')!.remaining).toBe(135_000_000);

    // Conflict guard: accounting fixes Google Sheets DOT-99 -> DOT-1 while override is still active
    const fixedAllocations: ReceiptAllocationRecord[] = DEMO_RECEIPT_ALLOCATIONS.map((a) =>
      a.id === dot99Allocation.id ? { ...a, installmentCode: 'DOT-1' } : a,
    );
    const fixedAnalysis = analyzeReceiptAllocations({
      transactions: DEMO_TRANSACTIONS,
      allocations: fixedAllocations,
      contracts: DEMO_CONTRACTS,
    });
    const conflictSummary = computeContractSummary(
      hd004,
      DEMO_TRANSACTIONS,
      DEMO_REFERENCE_DATE,
      fixedAllocations,
      fixedAnalysis,
      { reconciliationOverrides: [splitRes.override] },
    );
    // ZERO double-allocation: DOT-1 paid must be 45M (NOT 75M or 90M!), and conflict must be reported
    expect(conflictSummary.reconciliationConflicts.length).toBeGreaterThan(0);
    expect(conflictSummary.reconciliationConflicts[0].conflictType).toBe('sheet_source_already_fixed');
    expect(conflictSummary.totalDirectReceived).toBe(45_000_000);
    expect(conflictSummary.installmentStates.find((i) => i.code === 'DOT-1')!.totalApplied).toBe(45_000_000);
    expect(conflictSummary.installmentStates.find((i) => i.code === 'DOT-2')!.totalApplied).toBe(0);

    // Ambiguous future contract: does NOT arbitrarily blame installment index 0 only
    const futureContract: ContractRecord = {
      ...hd004,
      id: 'ct-ambiguous',
      code: 'HD-2027-AMB',
      installments: [
        { code: 'DOT-1', label: 'Đợt 1', dueDate: '2027-03-01', expectedAmount: 100_000_000 },
        { code: 'DOT-2', label: 'Đợt 2', dueDate: '2027-06-01', expectedAmount: 100_000_000 },
      ],
      totalValue: 200_000_000,
    };
    const ambTx = {
      ...DEMO_TRANSACTIONS.find((t) => t.id === 'tx-hd004-unmatched')!,
      id: 'tx-amb',
      contractId: 'ct-ambiguous',
      installmentCode: 'DOT-88',
      expectedDueDate: undefined,
      amount: 20_000_000,
      date: '2026-12-10',
    };
    const ambSummary = computeContractSummary(futureContract, [ambTx], '2026-12-11');
    expect(ambSummary.pendingReconciliationBasis).toBe('contract_wide_ambiguous');
    expect(ambSummary.installmentStates.every((i) => i.hasPendingReconciliation)).toBe(true);
  });

  // ==========================================================================
  // P1-01: EXACT DEMO DATES & ALL 9 AR AGING THRESHOLDS
  // ==========================================================================

  it('P1-01: Reconciles exact Demo dates (04/12/2026, 06/12/2026, 11/12/2026 => 7 days) and verifies all 9 AR aging thresholds', () => {
    const hd004 = getHd004();
    const bundle = buildDemoProjectBundle();
    const dot1 = hd004.installments.find((i) => i.code === 'DOT-1')!;
    const dot1Schedule = bundle.collectionSchedules.find(
      (s) => s.contractId === hd004.id && s.installmentCode === 'DOT-1',
    )!;

    expect(DEMO_REFERENCE_DATE).toBe('2026-12-11');
    expect(dot1.dueDate).toBe('2026-12-04');
    expect(dot1Schedule.leadExpectedCollectionDate).toBe('2026-12-06');
    expect(diffDaysISO(DEMO_REFERENCE_DATE, dot1.dueDate)).toBe(7);

    // Test all 9 AR aging thresholds against cutoff 2026-12-11
    const cutoff = '2026-12-11';
    const cases: Array<{ label: string; dueDate: string; expectedDays: number; expectedBucket: string }> = [
      { label: 'Chưa đến hạn (-5 ngày)', dueDate: '2026-12-16', expectedDays: -5, expectedBucket: 'current' },
      { label: 'Đúng hạn (0 ngày)', dueDate: '2026-12-11', expectedDays: 0, expectedBucket: 'current' },
      { label: 'Quá hạn 1 ngày', dueDate: '2026-12-10', expectedDays: 1, expectedBucket: 'd1_30' },
      { label: 'Quá hạn 30 ngày', dueDate: '2026-11-11', expectedDays: 30, expectedBucket: 'd1_30' },
      { label: 'Quá hạn 31 ngày', dueDate: '2026-11-10', expectedDays: 31, expectedBucket: 'd31_60' },
      { label: 'Quá hạn 60 ngày', dueDate: '2026-10-12', expectedDays: 60, expectedBucket: 'd31_60' },
      { label: 'Quá hạn 61 ngày', dueDate: '2026-10-11', expectedDays: 61, expectedBucket: 'd61_90' },
      { label: 'Quá hạn 90 ngày', dueDate: '2026-09-12', expectedDays: 90, expectedBucket: 'd61_90' },
      { label: 'Quá hạn >90 ngày (91 ngày)', dueDate: '2026-09-11', expectedDays: 91, expectedBucket: 'over90' },
    ];

    for (const tc of cases) {
      expect(diffDaysISO(cutoff, tc.dueDate), tc.label).toBe(tc.expectedDays);
      const syntheticContract: ContractRecord = {
        ...hd004,
        id: `ct-age-${tc.expectedDays}`,
        code: `HD-AGE-${tc.expectedDays}`,
        totalValue: 100_000_000,
        installments: [
          { code: 'DOT-1', label: tc.label, dueDate: tc.dueDate, expectedAmount: 100_000_000 },
        ],
      };
      const cfo = computeCfoMasterAnalytics({
        workspace: DEMO_WORKSPACE,
        contracts: [syntheticContract],
        expenses: [],
        bankAccounts: DEMO_BANK_ACCOUNTS,
        bankStatementCheckpoints: [],
        transactions: [],
        receiptAllocations: [],
        investments: [],
        investmentCashflows: [],
        overdueAssessments: [],
        cfoExtensions: DEMO_CFO_EXTENSIONS,
        entityFilter: 'ALL',
        referenceDateISO: cutoff,
        cutoffDateISO: cutoff,
        selectedYear: 2026,
      });
      const targetBucket = cfo.contracts.arAging.buckets.find((b) => b.key === tc.expectedBucket);
      expect(targetBucket, `${tc.label} should hit bucket ${tc.expectedBucket}`).toBeDefined();
      expect(targetBucket!.amount, `${tc.label} amount`).toBe(100_000_000);
      if (tc.expectedDays > 0) {
        expect(cfo.contracts.arAging.overdueAmount, `${tc.label} overdueAmount`).toBe(100_000_000);
      } else {
        expect(cfo.contracts.arAging.overdueAmount, `${tc.label} overdueAmount`).toBe(0);
      }
    }
  });
});
