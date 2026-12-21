import { describe, expect, it } from 'vitest';
import {
  DEMO_BANK_ACCOUNTS,
  DEMO_BANK_STATEMENT_CHECKPOINTS,
  DEMO_CONTRACTS,
  DEMO_EXPENSES,
  DEMO_INVESTMENTS,
  DEMO_INVESTMENT_CASHFLOWS,
  DEMO_OVERDUE_ASSESSMENTS,
  DEMO_RECEIPT_ALLOCATIONS,
  DEMO_REFERENCE_DATE,
  DEMO_TRANSACTIONS,
  DEMO_WORKSPACE,
} from './demoData.ts';
import { computeCfoMasterAnalytics, DEMO_CFO_EXTENSIONS } from './cfoExtensions.ts';
import { analyzeReceiptAllocations } from './engine.ts';
import {
  computeExecutiveManagementReport,
  computeMonthlyEntryCycleStatus,
  exportManagementReportToCsv,
  getDefaultActiveEntryMonthKey,
  isDateBlockedByPeriodClose,
  resolveReportPeriodWindow,
} from './managementReportEngine.ts';
import type { ExpenseRecord, WorkspaceConfig } from './types.ts';

describe('managementReportEngine — Monthly Entry Cycles & Executive Reports', () => {
  it('resolves month, quarter, and year periods with accurate cross-year comparison windows', () => {
    const jan = resolveReportPeriodWindow({ granularity: 'month', year: 2026, month: 1 });
    expect(jan.startDate).toBe('2026-01-01');
    expect(jan.endDate).toBe('2026-01-31');
    expect(jan.comparison.periodKey).toBe('2025-12');
    expect(jan.comparison.endDate).toBe('2025-12-31');

    const q1 = resolveReportPeriodWindow({ granularity: 'quarter', year: 2026, quarter: 1 });
    expect(q1.startDate).toBe('2026-01-01');
    expect(q1.endDate).toBe('2026-03-31');
    expect(q1.comparison.periodKey).toBe('2025-Q4');
    expect(q1.comparison.startDate).toBe('2025-10-01');
    expect(q1.comparison.endDate).toBe('2025-12-31');

    const annual = resolveReportPeriodWindow({ granularity: 'year', year: 2026 });
    expect(annual.startDate).toBe('2026-01-01');
    expect(annual.endDate).toBe('2026-12-31');
    expect(annual.comparison.periodKey).toBe('2025');
  });

  it('advances active entry month past closedThroughDate and enforces closed-period guard', () => {
    const activeMonth = getDefaultActiveEntryMonthKey('2026-11-30', '2026-11-28');
    expect(activeMonth).toBe('2026-12');

    const lockedWs: WorkspaceConfig = {
      ...DEMO_WORKSPACE,
      closedThroughDate: '2026-11-30',
      periodUnlockWindow: null,
    };

    const blockedCheck = isDateBlockedByPeriodClose('2026-11-15', lockedWs, 'u-staff');
    expect(blockedCheck.blocked).toBe(true);
    expect(blockedCheck.reason).toContain('chốt sổ');

    const openCheck = isDateBlockedByPeriodClose('2026-12-05', lockedWs, 'u-staff');
    expect(openCheck.blocked).toBe(false);
  });

  it('tracks recurring expense carry-over reminders and marks items complete once entered in the new month', () => {
    const novRecurring: ExpenseRecord = {
      id: 'exp-nov-rent',
      code: 'CP-RENT-11',
      entityId: DEMO_WORKSPACE.entities[0].id,
      sourceRole: 'shared_fund',
      department: 'Hành chính',
      vendor: 'Tòa nhà Bitexco',
      category: 'Mặt bằng & Văn phòng',
      description: 'Thuê văn phòng tháng 11',
      incurredDate: '2026-11-05',
      dueDate: '2026-11-05',
      planType: 'planned',
      recurrenceType: 'recurring',
      recurrenceCycle: 'Hàng tháng',
      costBehavior: 'fixed',
      plannedAmount: 45_000_000,
      incurredAmount: 45_000_000,
      actualPaidAmount: 45_000_000,
      status: 'paid',
      version: 1,
      updatedAt: '2026-11-05T00:00:00Z',
    };

    const beforeEntry = computeMonthlyEntryCycleStatus({
      monthKey: '2026-12',
      expenses: [novRecurring],
      investments: [],
      entities: DEMO_WORKSPACE.entities,
      entityFilter: 'ALL',
      workspace: DEMO_WORKSPACE,
    });

    expect(beforeEntry.recurringTotalCount).toBe(1);
    expect(beforeEntry.recurringPendingCount).toBe(1);
    expect(beforeEntry.recurringChecklist[0].enteredInCurrentMonth).toBe(false);
    expect(beforeEntry.recurringChecklist[0].suggestedChatCommand).toContain('45tr');

    const decEntered: ExpenseRecord = {
      ...novRecurring,
      id: 'exp-dec-rent',
      code: 'CP-RENT-12',
      incurredDate: '2026-12-05',
      dueDate: '2026-12-05',
      description: 'Thuê văn phòng tháng 12',
    };

    const afterEntry = computeMonthlyEntryCycleStatus({
      monthKey: '2026-12',
      expenses: [novRecurring, decEntered],
      investments: [],
      entities: DEMO_WORKSPACE.entities,
      entityFilter: 'ALL',
      workspace: DEMO_WORKSPACE,
    });

    expect(afterEntry.recurringPendingCount).toBe(0);
    expect(afterEntry.recurringCompletedCount).toBe(1);
    expect(afterEntry.recurringCompletionPct).toBe(100);
  });

  it('computes unified monthly, quarterly, and annual executive reports and preserves null-safety when bank recon is incomplete', () => {
    const allocationAnalysis = analyzeReceiptAllocations({
      contracts: DEMO_CONTRACTS,
      transactions: DEMO_TRANSACTIONS,
      allocations: DEMO_RECEIPT_ALLOCATIONS,
      asOfDateISO: DEMO_REFERENCE_DATE,
    });

    // Deliberately pass empty bankStatementCheckpoints -> A1 verifiedAvailableCash & A2 potentialInvestableCash MUST stay null
    const cfoAnalyticsUnverified = computeCfoMasterAnalytics({
      workspace: DEMO_WORKSPACE,
      contracts: DEMO_CONTRACTS,
      expenses: DEMO_EXPENSES,
      bankAccounts: DEMO_BANK_ACCOUNTS,
      bankStatementCheckpoints: [],
      transactions: DEMO_TRANSACTIONS,
      receiptAllocations: DEMO_RECEIPT_ALLOCATIONS,
      allocationAnalysis,
      investments: DEMO_INVESTMENTS,
      investmentCashflows: DEMO_INVESTMENT_CASHFLOWS,
      overdueAssessments: DEMO_OVERDUE_ASSESSMENTS,
      cfoExtensions: DEMO_CFO_EXTENSIONS,
      entityFilter: 'ALL',
      cutoffDateISO: DEMO_REFERENCE_DATE,
      referenceDateISO: DEMO_REFERENCE_DATE,
      selectedYear: 2026,
      cfoSafetyBufferAmount: 500_000_000,
    });

    const monthlyReport = computeExecutiveManagementReport({
      spec: { granularity: 'month', year: 2026, month: 11 },
      entityFilter: 'ALL',
      cutoffDateISO: DEMO_REFERENCE_DATE,
      workspace: DEMO_WORKSPACE,
      contracts: DEMO_CONTRACTS,
      expenses: DEMO_EXPENSES,
      bankAccounts: DEMO_BANK_ACCOUNTS,
      transactions: DEMO_TRANSACTIONS,
      investments: DEMO_INVESTMENTS,
      investmentCashflows: DEMO_INVESTMENT_CASHFLOWS,
      allocationAnalysis,
      cfoAnalytics: cfoAnalyticsUnverified,
    });

    expect(monthlyReport.kpis.verifiedAvailableCash).toBeNull();
    expect(monthlyReport.kpis.potentialInvestableCash).toBeNull();
    expect(monthlyReport.kpis.idleCashEligible).toBe(false);
    expect(monthlyReport.entityMatrix.length).toBe(DEMO_WORKSPACE.entities.length);
    expect(monthlyReport.cashflowTrend.length).toBeGreaterThanOrEqual(4);
    expect(monthlyReport.executiveBrief.riskAlerts.some((r) => r.id === 'risk-bank-recon')).toBe(
      true,
    );

    const annualReport = computeExecutiveManagementReport({
      spec: { granularity: 'year', year: 2026 },
      entityFilter: 'ALL',
      cutoffDateISO: DEMO_REFERENCE_DATE,
      workspace: DEMO_WORKSPACE,
      contracts: DEMO_CONTRACTS,
      expenses: DEMO_EXPENSES,
      bankAccounts: DEMO_BANK_ACCOUNTS,
      transactions: DEMO_TRANSACTIONS,
      investments: DEMO_INVESTMENTS,
      investmentCashflows: DEMO_INVESTMENT_CASHFLOWS,
      allocationAnalysis,
      cfoAnalytics: cfoAnalyticsUnverified,
    });

    expect(annualReport.cashflowTrend.length).toBe(4);
    expect(annualReport.annualMonthlyTrend.length).toBe(12);

    // Export CSV check (UTF-8 BOM + Vietnamese headers + null display)
    const csv = exportManagementReportToCsv(monthlyReport, DEMO_WORKSPACE.entities);
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain('BÁO CÁO QUẢN TRỊ TÀI CHÍNH');
    expect(csv).toContain('Chưa đủ dữ liệu');
    expect(csv).toContain('6. TỔNG HỢP THEO TỪNG PHÁP NHÂN');
  });

  it('reconciles quarterly report smoothly when bank checkpoints are present', () => {
    const allocationAnalysis = analyzeReceiptAllocations({
      contracts: DEMO_CONTRACTS,
      transactions: DEMO_TRANSACTIONS,
      allocations: DEMO_RECEIPT_ALLOCATIONS,
      asOfDateISO: DEMO_REFERENCE_DATE,
    });

    const cfoAnalytics = computeCfoMasterAnalytics({
      workspace: DEMO_WORKSPACE,
      contracts: DEMO_CONTRACTS,
      expenses: DEMO_EXPENSES,
      bankAccounts: DEMO_BANK_ACCOUNTS,
      bankStatementCheckpoints: DEMO_BANK_STATEMENT_CHECKPOINTS,
      transactions: DEMO_TRANSACTIONS,
      receiptAllocations: DEMO_RECEIPT_ALLOCATIONS,
      allocationAnalysis,
      investments: DEMO_INVESTMENTS,
      investmentCashflows: DEMO_INVESTMENT_CASHFLOWS,
      overdueAssessments: DEMO_OVERDUE_ASSESSMENTS,
      cfoExtensions: DEMO_CFO_EXTENSIONS,
      entityFilter: 'ALL',
      cutoffDateISO: DEMO_REFERENCE_DATE,
      referenceDateISO: DEMO_REFERENCE_DATE,
      selectedYear: 2026,
      cfoSafetyBufferAmount: 500_000_000,
    });

    const q4 = computeExecutiveManagementReport({
      spec: { granularity: 'quarter', year: 2026, quarter: 4 },
      entityFilter: 'ALL',
      cutoffDateISO: DEMO_REFERENCE_DATE,
      workspace: DEMO_WORKSPACE,
      contracts: DEMO_CONTRACTS,
      expenses: DEMO_EXPENSES,
      bankAccounts: DEMO_BANK_ACCOUNTS,
      transactions: DEMO_TRANSACTIONS,
      investments: DEMO_INVESTMENTS,
      investmentCashflows: DEMO_INVESTMENT_CASHFLOWS,
      allocationAnalysis,
      cfoAnalytics,
    });

    expect(q4.cashflowTrend.length).toBe(3);
    expect(q4.period.label).toBe('Quý 4/2026');
    expect(q4.kpis.investmentCurrentValue).toBeGreaterThan(0);
  });
});
