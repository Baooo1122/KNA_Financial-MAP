import { describe, expect, it } from 'vitest';
import {
  CFO_EXTENSION_TAB_CATALOG,
  DEMO_CFO_EXTENSIONS,
  computeCfoMasterAnalytics,
  createEmptyCfoExtensionBundle,
} from './cfoExtensions.ts';
import {
  DEMO_BANK_ACCOUNTS,
  DEMO_BANK_STATEMENT_CHECKPOINTS,
  DEMO_CONTRACTS,
  DEMO_EXPENSES,
  DEMO_INVESTMENTS,
  DEMO_INVESTMENT_CASHFLOWS,
  DEMO_OVERDUE_ASSESSMENTS,
  DEMO_RECEIPT_ALLOCATIONS,
  DEMO_TRANSACTIONS,
  DEMO_WORKSPACE,
} from './demoData.ts';
import { analyzeReceiptAllocations, compute13WeekForecast } from './engine.ts';
import { parseCfoExtensionTabsFromRawSheets } from '../lib/cfoSheetsParser.ts';

const CUTOFF = '2026-12-11';

function buildAnalytics(
  cfoExtensions = DEMO_CFO_EXTENSIONS,
  entityFilter: string = 'ALL',
) {
  const allocationAnalysis = analyzeReceiptAllocations({
    transactions: DEMO_TRANSACTIONS,
    allocations: DEMO_RECEIPT_ALLOCATIONS,
    contracts: DEMO_CONTRACTS,
    entityFilter,
    asOfDateISO: CUTOFF,
  });

  return computeCfoMasterAnalytics({
    workspace: DEMO_WORKSPACE,
    referenceDateISO: CUTOFF,
    cutoffDateISO: CUTOFF,
    selectedYear: 2026,
    entityFilter,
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
    cfoExtensions,
  });
}

describe('KNA CFO/CEO Extensions — Analytics & Edge Cases', () => {
  it('standardizes 8 liquidity metrics without labeling unverified cash as truly available or conflating unreimbursed advances with restricted cash', () => {
    const res = buildAnalytics();
    const std = res.liquidity.standardized;
    expect(std.metrics.length).toBe(8);
    expect(std.waterfall.length).toBe(6);
    expect(res.liquidity.restrictedCashTotal).toBeGreaterThan(0);
    expect(res.liquidity.sharedFundUnreimbursedAdvances).toBeGreaterThan(0);
    // Estimated available cash = Book cash - Restricted cash (unreimbursed advances stay in obligations layer)
    expect(res.liquidity.estimatedAvailableCash).toBe(
      Math.max(0, res.liquidity.bookCashTotal - res.liquidity.restrictedCashTotal),
    );
    // Demo T12/2026 intentionally has 0/3 reconciled accounts -> verified & investable MUST be null (never 0)
    expect(res.liquidity.bankAccountsReconciled).toBe(0);
    expect(res.liquidity.reconciledBankBalance).toBeNull();
    expect(res.liquidity.verifiedAvailableCash).toBeNull();
    expect(res.liquidity.potentialInvestableCash).toBeNull();
    expect(res.forecastComparison.idleCashWindow.status).toBe('blocked_unverified');
    expect(res.forecastComparison.idleCashWindow.deployableAmount).toBeNull();
    expect(std.primaryHeadlineLabel).not.toContain('Tiền thực sự khả dụng');
  });

  it('detects gross mismatch even when net fund balances match, plus duplicate vouchers, over-allocated statements, unapproved payments & handover discrepancies', () => {
    const res = buildAnalytics();
    const categories = new Set(res.reconciliation.alerts.map((a) => a.category));
    expect(categories.has('fund_gross_mismatch')).toBe(true);
    expect(categories.has('fund_duplicate_voucher')).toBe(true);
    expect(categories.has('expense_over_statement')).toBe(true);
    expect(categories.has('unapproved_payment')).toBe(true);
    expect(categories.has('fund_over_budget')).toBe(true);
    expect(categories.has('handover_mismatch')).toBe(true);
    expect(categories.has('refund_unreconciled')).toBe(true);
    expect(categories.has('overpayment_or_risk')).toBe(true);
    expect(categories.has('contract_ineligible')).toBe(true);

    // Ensure gross-mismatch reconciliation alert is raised even when net balances match
    expect(res.sharedFund.grossMismatchCount).toBeGreaterThan(0);
    expect(res.sharedFund.duplicateVoucherCount).toBeGreaterThan(0);
  });

  it('separates unsigned/ineligible contracts from reliable forecast and preserves original due dates in AR aging', () => {
    const res = buildAnalytics();
    expect(res.contracts.unsignedOrIneligibleCount).toBeGreaterThan(0);
    expect(res.contracts.unsignedOrIneligibleValue).toBeGreaterThan(0);
    expect(res.contracts.top5Customers.length).toBeGreaterThan(0);
    expect(res.contracts.top5Customers.length).toBeLessThanOrEqual(5);
    expect(res.contracts.arByServiceGroup.length).toBeGreaterThan(0);

    // Shifted due dates must NOT mask overdue status based on original due date
    expect(res.contracts.arAging.overdueAmount).toBeGreaterThan(0);
    expect(res.contracts.arAging.buckets.length).toBe(5);
  });

  it('maintains 3-scenario ordering (Thận trọng <= Cơ sở <= Thuận lợi) while keeping base & conservative formulas unchanged', () => {
    const res = buildAnalytics();
    const { weeks, lowestConservative, lowestBase, lowestOptimistic } = res.forecastComparison;
    expect(weeks.length).toBe(13);
    expect(lowestConservative.amount).toBeLessThanOrEqual(lowestBase.amount);
    expect(lowestBase.amount).toBeLessThanOrEqual(lowestOptimistic.amount);

    const allocationAnalysis = analyzeReceiptAllocations({
      transactions: DEMO_TRANSACTIONS,
      allocations: DEMO_RECEIPT_ALLOCATIONS,
      contracts: DEMO_CONTRACTS,
      entityFilter: 'ALL',
      asOfDateISO: CUTOFF,
    });
    const baseDirect = compute13WeekForecast({
      openingBalanceAmount: DEMO_WORKSPACE.openingBalanceAmount,
      openingBalanceDate: DEMO_WORKSPACE.openingBalanceDate,
      startDateISO: CUTOFF,
      cutoffDateISO: CUTOFF,
      entityFilter: 'ALL',
      contracts: DEMO_CONTRACTS,
      expenses: DEMO_EXPENSES,
      transactions: DEMO_TRANSACTIONS,
      receiptAllocations: DEMO_RECEIPT_ALLOCATIONS,
      allocationAnalysis,
      bankAccounts: DEMO_BANK_ACCOUNTS,
      investments: DEMO_INVESTMENTS,
      investmentCashflows: DEMO_INVESTMENT_CASHFLOWS,
      overdueAssessments: DEMO_OVERDUE_ASSESSMENTS,
      referenceDateISO: CUTOFF,
      scenario: { preset: 'base' },
    });
    const optimisticDirect = compute13WeekForecast({
      openingBalanceAmount: DEMO_WORKSPACE.openingBalanceAmount,
      openingBalanceDate: DEMO_WORKSPACE.openingBalanceDate,
      startDateISO: CUTOFF,
      cutoffDateISO: CUTOFF,
      entityFilter: 'ALL',
      contracts: DEMO_CONTRACTS,
      expenses: DEMO_EXPENSES,
      transactions: DEMO_TRANSACTIONS,
      receiptAllocations: DEMO_RECEIPT_ALLOCATIONS,
      allocationAnalysis,
      bankAccounts: DEMO_BANK_ACCOUNTS,
      investments: DEMO_INVESTMENTS,
      investmentCashflows: DEMO_INVESTMENT_CASHFLOWS,
      overdueAssessments: DEMO_OVERDUE_ASSESSMENTS,
      referenceDateISO: CUTOFF,
      scenario: { preset: 'optimistic' },
    });

    expect(optimisticDirect.totalForecastInflow).toBeGreaterThanOrEqual(
      baseDirect.totalForecastInflow,
    );
    expect(weeks[12].baseClosing).toBe(baseDirect.buckets[12].closingBalance);
    expect(weeks[12].optimisticClosing).toBe(optimisticDirect.buckets[12].closingBalance);
  });

  it('computes Forecast vs Actual accuracy and on-time/early collection ratio', () => {
    const res = buildAnalytics();
    expect(res.forecastVsActual.periods.length).toBeGreaterThan(0);
    expect(res.forecastVsActual.avgInflowAccuracyPct).toBeGreaterThan(0);
    expect(res.forecastVsActual.avgInflowAccuracyPct).toBeLessThanOrEqual(100);
    expect(res.forecastVsActual.avgOnTimeReceiptPct).toBeGreaterThan(0);
    expect(res.forecastVsActual.avgOnTimeReceiptPct).toBeLessThanOrEqual(100);
  });

  it('handles empty/legacy 5-tab bundles gracefully without throwing or faking zeros for missing restricted cash', () => {
    const emptyBundle = createEmptyCfoExtensionBundle('live_not_configured');
    const res = buildAnalytics(emptyBundle);
    expect(res.tabStatusSummary.totalExpectedTabs).toBe(CFO_EXTENSION_TAB_CATALOG.length);
    expect(res.tabStatusSummary.detectedTabsCount).toBe(0);
    expect(res.liquidity.standardized.restrictedCash).toBeNull();
    expect(res.liquidity.standardized.sharedFundActualCash).toBeNull();
    expect(res.liquidity.standardized.unreimbursedAdvances).toBeNull();
    expect(res.liquidity.estimatedAvailableCash).toBe(res.liquidity.bookCashTotal);
  });
});

describe('KNA CFO Sheets Parser — Flexible Alias Detection for 11 New Tabs', () => {
  it('parses all 8 data tabs and detects all 3 Dashboard CFO tabs with varied Vietnamese column aliases', () => {
    const parsed = parseCfoExtensionTabsFromRawSheets(
      [
        {
          spreadsheetId: 'sheet-fund-01',
          sourceHint: 'shared_fund',
          tabs: {
            'Bàn giao GD quỹ': [
              ['Khóa nguồn', 'Pháp nhân', 'Ngày GD', 'Loại giao dịch', 'Nhóm chi phí', 'Số tiền', 'Đã bù ứng', 'Số chứng từ', 'Trạng thái'],
              ['QCC-01', 'KNA_CERT', '05/12/2026', 'Ứng hộ', 'Tiếp khách', '18,000,000', 'Chưa bù', 'PC-901', 'Đã khớp'],
              ['QCC-02', 'KNA_CERT', '06/12/2026', 'Chi trực tiếp', 'Văn phòng phẩm', '12,000,000', 'Đã bù', 'PC-901', 'Cần xác minh'],
            ],
            'Kế hoạch quỹ': [
              ['Pháp nhân', 'Tháng', 'Nhóm chi phí', 'Ngân sách duyệt', 'Đã cam kết', 'Thực chi', 'Ngày dự kiến'],
              ['KNA_CERT', '2026-12', 'Hành chính văn phòng', '80,000,000', '65,000,000', '50,000,000', '2026-12-20'],
            ],
            'Dashboard CFO': [['Tổng hợp Quỹ chi chung']],
          },
        },
        {
          spreadsheetId: 'sheet-acc-02',
          sourceHint: 'accounting',
          tabs: {
            'Phân bổ chi': [
              ['Pháp nhân', 'Mã sao kê', 'Số tiền sao kê', 'Mã nghĩa vụ', 'Số tiền phân bổ', 'Đã duyệt', 'Ngày chi'],
              ['KNA_CERT', 'SK-100', '100,000,000', 'CHI-01', '120,000,000', 'Chưa duyệt', '2026-12-08'],
            ],
            'Đối chiếu quỹ': [
              ['Pháp nhân', 'Kỳ', 'KT Tổng vào', 'Quỹ Tổng vào', 'KT Tổng ra', 'Quỹ Tổng ra', 'Số chứng từ'],
              ['KNA_CERT', '2026-12', '200,000,000', '185,000,000', '120,000,000', '105,000,000', 'DC-01'],
            ],
            'Ngân sách chi': [
              ['Tháng', 'Pháp nhân', 'Loại chi', 'Ngân sách', 'Thực chi', 'Tổng chi dự kiến'],
              ['2026-12', 'KNA_CERT', 'Marketing', '100,000,000', '115,000,000', '125,000,000'],
            ],
            'Dashboard CFO': [['Tổng hợp Kế toán']],
          },
        },
        {
          spreadsheetId: 'sheet-ctr-03',
          sourceHint: 'contracts',
          tabs: {
            'Điều chỉnh thu': [
              ['Pháp nhân', 'Mã thu gốc', 'Mã HĐ', 'Loại điều chỉnh', 'Số tiền', 'Ngày', 'Lý do', 'Đối chiếu KT'],
              ['KNA_CERT', 'THU-01', 'HD-2026-01', 'Hoàn tiền', '15,000,000', '2026-12-07', 'Giảm phạm vi', 'Chưa'],
            ],
            'Đối chiếu bàn giao': [
              ['Pháp nhân', 'Kỳ', 'SL GD Kế toán', 'SL GD Hợp đồng', 'Tổng tiền KT', 'Tổng tiền HĐ'],
              ['KNA_CERT', '2026-12', '10', '9', '500,000,000', '460,000,000'],
            ],
            'Lịch sử dự báo': [
              ['Pháp nhân', 'Ngày chốt', 'Kỳ dự báo', 'Thu dự báo', 'Thu thực tế', 'Chi dự báo', 'Chi thực tế', 'Thu đúng hạn'],
              ['KNA_CERT', '2026-11-30', 'Tuần 49', '300,000,000', '285,000,000', '200,000,000', '195,000,000', '240,000,000'],
            ],
            'Dashboard CFO': [['Tổng hợp Hợp đồng']],
          },
        },
      ],
      DEMO_WORKSPACE.entities,
    );

    expect(parsed.syncMeta.mode).toBe('live_detected');
    expect(parsed.syncMeta.detectedTabs.filter((t) => t.detected).length).toBe(11);
    expect(parsed.fundHandovers.length).toBe(2);
    expect(parsed.fundHandovers[0].fundMovementType).toBe('ung_ho');
    expect(parsed.fundHandovers[0].reimbursed).toBe(false);
    expect(parsed.fundHandovers[0].voucherCode).toBe('PC-901');
    expect(parsed.fundPlans.length).toBe(1);
    expect(parsed.expenseAllocations.length).toBe(1);
    expect(parsed.expenseAllocations[0].approvedBeforePayment).toBe(false);
    expect(parsed.fundReconciliations.length).toBe(1);
    expect(parsed.fundReconciliations[0].accountingGrossIn).toBe(200_000_000);
    expect(parsed.fundReconciliations[0].fundGrossIn).toBe(185_000_000);
    expect(parsed.expenseBudgets.length).toBe(1);
    expect(parsed.receiptAdjustments.length).toBe(1);
    expect(parsed.receiptAdjustments[0].adjustmentType).toBe('refund');
    expect(parsed.handoverReconciliations.length).toBe(1);
    expect(parsed.forecastHistory.length).toBe(1);
    expect(parsed.forecastHistory[0].onTimeOrEarlyReceiptAmount).toBe(240_000_000);
  });

  it('returns live_not_configured safely when only legacy 5-tab spreadsheet is provided', () => {
    const parsed = parseCfoExtensionTabsFromRawSheets(
      [
        {
          spreadsheetId: 'legacy-sheet',
          tabs: {
            'Hợp đồng': [['Mã HĐ']],
            'Khoản chi': [['Mã chi']],
          },
        },
      ],
      DEMO_WORKSPACE.entities,
    );
    expect(parsed.syncMeta.mode).toBe('live_not_configured');
    expect(parsed.syncMeta.detectedTabs.filter((t) => t.detected).length).toBe(0);
  });

  it('extracts optional unsigned/ineligible contract columns and restricted cash columns from core tabs', () => {
    const parsed = parseCfoExtensionTabsFromRawSheets(
      [
        {
          spreadsheetId: 'core-upgraded-sheet',
          tabs: {
            'Hợp đồng': [
              ['Mã HĐ', 'Pháp nhân', 'Khách hàng', 'Nhóm dịch vụ', 'Trạng thái ký', 'Tổng giá trị'],
              ['HD-DRAFT-01', 'KNA_CERT', 'Công ty ABC', 'ISO 9001', 'Chưa ký', '250,000,000'],
              ['HD-INEL-02', 'KNA_CERT', 'Công ty XYZ', 'Đào tạo', 'Chưa đủ điều kiện', '120,000,000'],
            ],
            'Tài khoản ngân hàng': [
              ['Mã TK', 'Pháp nhân', 'Ngân hàng', 'Số dư đầu kỳ', 'Tiền hạn chế sử dụng'],
              ['VCB-01', 'KNA_CERT', 'Vietcombank Ký quỹ', '900,000,000', '150,000,000'],
            ],
          },
        },
      ],
      DEMO_WORKSPACE.entities,
    );

    expect(parsed.contractPipelineSupplements.length).toBe(2);
    expect(parsed.contractPipelineSupplements[0].eligibilityStatus).toBe('unsigned');
    expect(parsed.contractPipelineSupplements[1].eligibilityStatus).toBe('ineligible');
    expect(parsed.restrictedCashItems.length).toBe(1);
    expect(parsed.restrictedCashItems[0].amount).toBe(150_000_000);
  });
});
