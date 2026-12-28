import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

import {
  computeStockPortfolioAnalytics,
  createGoogleSheetsPriceProvider,
  DEMO_INVESTMENT_ACCOUNTS,
  DEMO_PORTFOLIO_HISTORY_SNAPSHOTS,
  DEMO_STOCK_CLOSING_PRICES,
  DEMO_STOCK_TRANSACTIONS,
  KNA_DAU_TU_TAB_NAMES,
  STOCK_TX_TYPE_LABELS,
  validateStockTransactionDraft,
  type InvestmentAccountRecord,
  type StockClosingPriceRecord,
  type StockTransactionRecord,
} from './stockPortfolioEngine.ts';
import { computeCeoExecutiveAnalytics } from './ceoReportEngine.ts';
import { computeExecutiveManagementReport } from './managementReportEngine.ts';
import { computeCfoMasterAnalytics, DEMO_CFO_EXTENSIONS } from './cfoExtensions.ts';
import {
  DEMO_BANK_ACCOUNTS,
  DEMO_BANK_STATEMENT_CHECKPOINTS,
  DEMO_CONTRACTS,
  DEMO_EXPENSES,
  DEMO_INVESTMENTS,
  DEMO_INVESTMENT_CASHFLOWS,
  DEMO_MONTHLY_BCTC,
  DEMO_OVERDUE_ASSESSMENTS,
  DEMO_RECEIPT_ALLOCATIONS,
  DEMO_REFERENCE_DATE,
  DEMO_TRANSACTIONS,
  DEMO_WORKSPACE,
} from './demoData.ts';
import { buildDemoProjectBundle } from './projectDemoData.ts';
import {
  analyzeReceiptAllocations,
  computeCashBalanceBridge,
} from './engine.ts';
import { SIDEBAR_TAB_DEFINITIONS } from './tabAccessControl.ts';

const ROOT = process.cwd();

function readSrc(relPath: string): string {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

describe('KNA Finance Hub V3.0 Part 3 — Section 9: Unified CFO Financial Overview Dashboard', () => {
  const dashboardSrc = readSrc('src/views/DashboardView.tsx');

  it('removes Hợp nhất / CFO / CEO executive lens switcher and keeps single unified dashboard', () => {
    expect(dashboardSrc).not.toContain('ExecutiveLensBrief');
    expect(dashboardSrc).not.toContain('setExecutiveLens');
    expect(dashboardSrc).not.toContain('Góc nhìn điều hành');
  });

  it('implements the 5-tier CFO layout with 4 core KPIs, 65/35 forecast & priority actions, Waterfall + AR Aging, and collapsible deep analysis', () => {
    // Tier 1: cutoff date, entity selector, currency unit, verification, sync
    expect(dashboardSrc).toContain('Triệu đ');
    expect(dashboardSrc).toContain('setEntityFilter');
    // Tier 2: 4 core KPIs
    expect(dashboardSrc).toContain('Tiền khả dụng');
    expect(dashboardSrc).toContain('Đáy tiền 13 tuần');
    expect(dashboardSrc).toContain('Phải thu quá hạn');
    expect(dashboardSrc).toContain('Phải chi 7 ngày tới');
    // Tier 3: 65/35 layout (8/12 forecast 13w + 4/12 priority items)
    expect(dashboardSrc).toContain('xl:grid-cols-12');
    expect(dashboardSrc).toContain('xl:col-span-8');
    expect(dashboardSrc).toContain('xl:col-span-4');
    expect(dashboardSrc).toContain('5 việc cần xử lý ưu tiên');
    // Tier 4: Waterfall + AR Aging
    expect(dashboardSrc).toContain('Waterfall dòng tiền');
    expect(dashboardSrc).toContain('Tuổi công nợ phải thu');
    // Tier 5: Collapsible deep analysis
    expect(dashboardSrc).toContain('Phân tích chuyên sâu CFO');
    expect(dashboardSrc).toContain('deepAnalysisOpen');
  });
});

describe('KNA Finance Hub V3.0 Part 3 — Section 10: CEO Management Report & Strict BCTC Separation', () => {
  const cutoffDateISO = DEMO_REFERENCE_DATE;
  const projectBundle = buildDemoProjectBundle();
  const allocationAnalysis = analyzeReceiptAllocations({
    contracts: DEMO_CONTRACTS,
    transactions: DEMO_TRANSACTIONS,
    allocations: DEMO_RECEIPT_ALLOCATIONS,
    asOfDateISO: cutoffDateISO,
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
    cutoffDateISO,
    referenceDateISO: cutoffDateISO,
    selectedYear: 2026,
    cfoSafetyBufferAmount: 500_000_000,
  });
  const baseReport = computeExecutiveManagementReport({
    spec: { granularity: 'month', year: 2026, month: 11 },
    entityFilter: 'ALL',
    cutoffDateISO,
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

  it('places Báo cáo quản trị immediately after Tổng quan tài chính in Sidebar', () => {
    const idxDashboard = SIDEBAR_TAB_DEFINITIONS.findIndex((t) => t.id === 'dashboard');
    const idxReports = SIDEBAR_TAB_DEFINITIONS.findIndex((t) => t.id === 'reports');
    expect(idxDashboard).toBe(0);
    expect(idxReports).toBe(1);
  });

  it('computes Revenue, Net Profit, and Margin strictly from valid BCTC and NEVER substitutes cash receipts', () => {
    const analytics = computeCeoExecutiveAnalytics({
      report: baseReport,
      monthlyBctcRecords: DEMO_MONTHLY_BCTC,
      contracts: DEMO_CONTRACTS,
      expenses: DEMO_EXPENSES,
      transactions: DEMO_TRANSACTIONS,
      receiptAllocations: DEMO_RECEIPT_ALLOCATIONS,
      allocationAnalysis,
      projects: projectBundle.projects,
      collectionSchedules: projectBundle.collectionSchedules,
      entityFilter: 'ALL',
      cutoffDateISO,
    });

    expect(analytics.insights).toHaveLength(3);
    expect(analytics.insights[0].kind).toBe('result');
    expect(analytics.insights[1].kind).toBe('risk');
    expect(analytics.insights[2].kind).toBe('decision');

    expect(analytics.bctc.status).toBe('valid');
    expect(analytics.bctc.netRevenue).not.toBeNull();
    expect(analytics.bctc.netRevenue!).toBeGreaterThan(0);
    expect(analytics.bctc.netProfit).not.toBeNull();
    expect(analytics.bctc.netMarginPct).not.toBeNull();
    // Must never blindly equal actual cash inflow
    expect(analytics.bctc.netRevenue).not.toBe(baseReport.kpis.actualInflow.current);
  });

  it('returns null Revenue/Profit/Margin with clear warning when BCTC is missing (ZERO cash-receipt substitution)', () => {
    const analytics = computeCeoExecutiveAnalytics({
      report: baseReport,
      monthlyBctcRecords: [],
      contracts: DEMO_CONTRACTS,
      expenses: DEMO_EXPENSES,
      transactions: DEMO_TRANSACTIONS,
      projects: projectBundle.projects,
      collectionSchedules: projectBundle.collectionSchedules,
      entityFilter: 'ALL',
      cutoffDateISO,
    });

    expect(analytics.bctc.status).toBe('missing');
    expect(analytics.bctc.netRevenue).toBeNull();
    expect(analytics.bctc.netProfit).toBeNull();
    expect(analytics.bctc.netMarginPct).toBeNull();
    expect(analytics.bctc.statusMessage).toMatch(/KHÔNG dùng Thực thu thay Doanh thu/i);
  });

  it('quarantines duplicate (monthKey, entityId) BCTC records instead of double-counting', () => {
    const novRec = DEMO_MONTHLY_BCTC.find((b) => b.monthKey === '2026-11');
    expect(novRec).toBeDefined();
    const duplicateBctc = [...DEMO_MONTHLY_BCTC, { ...novRec!, id: 'dup-bctc-01' }];

    const analytics = computeCeoExecutiveAnalytics({
      report: baseReport,
      monthlyBctcRecords: duplicateBctc,
      contracts: DEMO_CONTRACTS,
      expenses: DEMO_EXPENSES,
      transactions: DEMO_TRANSACTIONS,
      projects: projectBundle.projects,
      collectionSchedules: projectBundle.collectionSchedules,
      entityFilter: 'ALL',
      cutoffDateISO,
    });

    expect(analytics.bctc.status).toBe('invalid_duplicate');
    expect(analytics.bctc.netRevenue).toBeNull();
    expect(analytics.bctc.netProfit).toBeNull();
    expect(analytics.bctc.statusMessage).toMatch(/trùng bản ghi BCTC/i);
  });

  it('produces 6m/12m actual vs plan, Retainer/Project mix, service group mix, delayed contracts, and project delivery metrics', () => {
    const analytics = computeCeoExecutiveAnalytics({
      report: baseReport,
      monthlyBctcRecords: DEMO_MONTHLY_BCTC,
      contracts: DEMO_CONTRACTS,
      expenses: DEMO_EXPENSES,
      transactions: DEMO_TRANSACTIONS,
      projects: projectBundle.projects,
      collectionSchedules: projectBundle.collectionSchedules,
      entityFilter: 'ALL',
      cutoffDateISO,
    });

    expect(analytics.actualVsPlan6m).toHaveLength(6);
    expect(analytics.actualVsPlan12m).toHaveLength(12);
    expect(analytics.retainerVsProjectMix.length).toBeGreaterThanOrEqual(1);
    expect(analytics.serviceGroupMix.length).toBeGreaterThanOrEqual(1);
    expect(analytics.projectDelivery.totalTrackedProjects).toBeGreaterThanOrEqual(1);
    expect(Array.isArray(analytics.topDelayedContracts)).toBe(true);
  });

  it('includes dedicated 1-page A4 print summary sheet in ManagementReportView', () => {
    const viewSrc = readSrc('src/views/ManagementReportView.tsx');
    expect(viewSrc).toContain('In tóm tắt A4 (1 trang)');
    expect(viewSrc).toContain('ceo-a4-summary-sheet');
    expect(viewSrc).toContain('kna-a4-one-page-sheet');
    expect(viewSrc).toContain('kna-print-a4-summary');
  });
});

describe('KNA Finance Hub V3.0 Part 3 — Section 11: Stock Portfolio & Deposit Engine (KNA_Dau_tu)', () => {
  const accounts: InvestmentAccountRecord[] = [
    {
      id: 'acc-broker-1',
      accountCode: 'SSI-TEST-01',
      entityId: 'KNA-HOLDINGS',
      brokerOrBank: 'SSI',
      accountType: 'stock_broker',
      openingCashBalance: 500_000_000,
      status: 'active',
      updatedAt: '2026-12-01T00:00:00Z',
    },
  ];

  it('defines the exact 4 KNA_Dau_tu Google Sheets tabs and all 7 stock transaction types', () => {
    expect(Object.values(KNA_DAU_TU_TAB_NAMES)).toEqual([
      'Giao dịch cổ phiếu',
      'Tiền gửi',
      'Giá đóng cửa',
      'Danh mục tài khoản',
    ]);
    expect(Object.keys(STOCK_TX_TYPE_LABELS)).toHaveLength(7);
    expect(STOCK_TX_TYPE_LABELS.BUY).toBeTruthy();
    expect(STOCK_TX_TYPE_LABELS.SELL).toBeTruthy();
    expect(STOCK_TX_TYPE_LABELS.DIVIDEND_CASH).toBeTruthy();
    expect(STOCK_TX_TYPE_LABELS.DIVIDEND_STOCK).toBeTruthy();
    expect(STOCK_TX_TYPE_LABELS.FEE_TAX).toBeTruthy();
    expect(STOCK_TX_TYPE_LABELS.CASH_DEPOSIT).toBeTruthy();
    expect(STOCK_TX_TYPE_LABELS.CASH_WITHDRAW).toBeTruthy();
  });

  it('accurately computes weighted-average cost basis across BUY, BUY, DIVIDEND_STOCK, SELL (fee & tax), and DIVIDEND_CASH', () => {
    const txs: StockTransactionRecord[] = [
      {
        id: 't1',
        knaRowId: 'KNA-STK-T1',
        entityId: 'KNA-HOLDINGS',
        accountId: 'acc-broker-1',
        date: '2026-08-01',
        type: 'BUY',
        ticker: 'FPT',
        sector: 'Công nghệ thông tin',
        quantity: 1000,
        price: 100_000,
        grossAmount: 100_000_000,
        feeAmount: 150_000,
        taxAmount: 0,
        updatedAt: '2026-08-01T00:00:00Z',
      },
      {
        id: 't2',
        knaRowId: 'KNA-STK-T2',
        entityId: 'KNA-HOLDINGS',
        accountId: 'acc-broker-1',
        date: '2026-09-01',
        type: 'BUY',
        ticker: 'FPT',
        sector: 'Công nghệ thông tin',
        quantity: 1000,
        price: 120_000,
        grossAmount: 120_000_000,
        feeAmount: 180_000,
        taxAmount: 0,
        updatedAt: '2026-09-01T00:00:00Z',
      },
      // Stock dividend +200 shares -> total 2,200 shares, total cost basis stays 220,330,000
      {
        id: 't3',
        knaRowId: 'KNA-STK-T3',
        entityId: 'KNA-HOLDINGS',
        accountId: 'acc-broker-1',
        date: '2026-10-01',
        type: 'DIVIDEND_STOCK',
        ticker: 'FPT',
        sector: 'Công nghệ thông tin',
        quantity: 200,
        price: 0,
        grossAmount: 0,
        feeAmount: 0,
        taxAmount: 0,
        updatedAt: '2026-10-01T00:00:00Z',
      },
      // Sell 1,100 shares (half of 2,200) @ 130,000 = 143,000,000 gross; fee 200,000; tax 143,000 -> net 142,657,000
      // Cost of sold = 110,165,000 -> realized PnL = 32,492,000
      {
        id: 't4',
        knaRowId: 'KNA-STK-T4',
        entityId: 'KNA-HOLDINGS',
        accountId: 'acc-broker-1',
        date: '2026-11-01',
        type: 'SELL',
        ticker: 'FPT',
        sector: 'Công nghệ thông tin',
        quantity: 1100,
        price: 130_000,
        grossAmount: 143_000_000,
        feeAmount: 200_000,
        taxAmount: 143_000,
        updatedAt: '2026-11-01T00:00:00Z',
      },
      // Cash dividend: 3,000,000 gross - 150,000 tax = 2,850,000 net
      {
        id: 't5',
        knaRowId: 'KNA-STK-T5',
        entityId: 'KNA-HOLDINGS',
        accountId: 'acc-broker-1',
        date: '2026-11-15',
        type: 'DIVIDEND_CASH',
        ticker: 'FPT',
        sector: 'Công nghệ thông tin',
        quantity: 0,
        price: 0,
        grossAmount: 3_000_000,
        feeAmount: 0,
        taxAmount: 150_000,
        updatedAt: '2026-11-15T00:00:00Z',
      },
    ];

    const prices: StockClosingPriceRecord[] = [
      {
        ticker: 'FPT',
        companyName: 'CTCP FPT',
        sector: 'Công nghệ thông tin',
        closePrice: 140_000,
        priceDate: '2026-12-11',
        source: 'google_sheets',
        sourceLabel: 'Google Sheets',
      },
    ];

    const res = computeStockPortfolioAnalytics({
      transactions: txs,
      closingPrices: prices,
      accounts,
      investments: [],
      accountingBankBalances: [],
      entityFilter: 'ALL',
    });

    expect(res.holdings).toHaveLength(1);
    const fpt = res.holdings[0];
    expect(fpt.quantity).toBe(1100);
    expect(fpt.costBasis).toBe(110_165_000);
    expect(fpt.marketValue).toBe(154_000_000);
    expect(fpt.unrealizedPnL).toBe(154_000_000 - 110_165_000);
    expect(fpt.realizedPnL).toBe(32_492_000);
    expect(fpt.dividendsReceived).toBe(2_850_000);
    expect(res.totalRealizedPnL).toBe(32_492_000);
    expect(res.totalDividendsReceived).toBe(2_850_000);
  });

  it('rejects overselling shares beyond current holdings', () => {
    const existing: StockTransactionRecord[] = [
      {
        id: 't1',
        knaRowId: 'KNA-STK-1',
        entityId: 'KNA-HOLDINGS',
        accountId: 'acc-broker-1',
        date: '2026-08-01',
        type: 'BUY',
        ticker: 'VCB',
        quantity: 500,
        price: 90_000,
        grossAmount: 45_000_000,
        feeAmount: 0,
        taxAmount: 0,
        updatedAt: '2026-08-01T00:00:00Z',
      },
    ];

    const check = validateStockTransactionDraft({
      draft: {
        entityId: 'KNA-HOLDINGS',
        accountId: 'acc-broker-1',
        date: '2026-09-01',
        type: 'SELL',
        ticker: 'VCB',
        quantity: 600,
        price: 95_000,
        grossAmount: 57_000_000,
        feeAmount: 0,
        taxAmount: 0,
      },
      existingTransactions: existing,
    });

    expect(check.ok).toBe(false);
    if (!check.ok) {
      expect(check.message).toMatch(/Không thể bán 600 cổ phiếu VCB/i);
    }
  });

  it('flags missing closing prices and NEVER fabricates fake market values or fake VN-Index history', () => {
    const res = computeStockPortfolioAnalytics({
      transactions: DEMO_STOCK_TRANSACTIONS,
      closingPrices: [],
      accounts: DEMO_INVESTMENT_ACCOUNTS,
      investments: DEMO_INVESTMENTS,
      accountingBankBalances: [],
      historySnapshots: [],
      entityFilter: 'ALL',
    });

    expect(res.totalMarketValue).toBe(0);
    expect(res.missingPriceTickers.length).toBeGreaterThanOrEqual(4);
    expect(
      res.holdings.every((h) => h.missingPrice && h.marketValue === null && h.unrealizedPnL === null),
    ).toBe(true);
    expect(res.hasSufficientVnIndexData).toBe(false);
    expect(res.vnIndexUnavailableReason).toBeTruthy();
  });

  it('isolates legacy assets (bond, capital_project) outside main stock/deposit charts & references Accounting demand deposits without double counting', () => {
    const cashBridge = computeCashBalanceBridge({
      openingBalanceAmount: DEMO_WORKSPACE.openingBalanceAmount,
      openingBalanceDate: DEMO_WORKSPACE.openingBalanceDate,
      referenceDateISO: DEMO_REFERENCE_DATE,
      entityFilter: 'ALL',
      bankAccounts: DEMO_BANK_ACCOUNTS,
      transactions: DEMO_TRANSACTIONS,
    });
    const bankBalances = cashBridge.accountBalances;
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
    const portfolio = computeStockPortfolioAnalytics({
      transactions: DEMO_STOCK_TRANSACTIONS,
      closingPrices: DEMO_STOCK_CLOSING_PRICES,
      accounts: DEMO_INVESTMENT_ACCOUNTS,
      investments: DEMO_INVESTMENTS,
      accountingBankBalances: bankBalances,
      historySnapshots: DEMO_PORTFOLIO_HISTORY_SNAPSHOTS,
      entityFilter: 'ALL',
    });

    expect(portfolio.termDeposits.every((d) => d.assetClass === 'term_deposit')).toBe(true);
    expect(
      portfolio.legacyOtherAssets.every(
        (d) => d.assetClass === 'bond' || d.assetClass === 'capital_project',
      ),
    ).toBe(true);
    const expectedBankTotal = bankBalances.reduce((s, b) => s + b.closingBalanceAtCutoff, 0);
    expect(portfolio.demandDepositTotalBalance).toBe(expectedBankTotal);
    // Stock NAV is NEVER counted as Available Cash (Tiền khả dụng)
    expect(portfolio.totalMarketValue).toBeGreaterThan(0);
    expect(cfoAnalytics.liquidity.bookCashTotal).toBe(expectedBankTotal);
    expect(cfoAnalytics.liquidity.verifiedAvailableCash ?? expectedBankTotal).toBeLessThanOrEqual(
      expectedBankTotal,
    );
  });

  it('provides an extensible Google Sheets price adapter contract', async () => {
    const provider = createGoogleSheetsPriceProvider(DEMO_STOCK_CLOSING_PRICES);
    expect(provider.providerId).toBe('google_sheets');
    const fetched = await provider.fetchClosingPrices(['FPT', 'VCB']);
    expect(fetched).toHaveLength(2);
  });
});

describe('KNA Finance Hub V3.0 Part 3 — Section 12: System-Wide UI & Notification Routing', () => {
  it('routes notifications through V3.0 evaluateTabAccess and normalizes legacy aliases', () => {
    const bellSrc = readSrc('src/components/NotificationBell.tsx');
    expect(bellSrc).toContain('evaluateTabAccess');
    expect(bellSrc).toContain('normalizeNotificationTargetTab');
    expect(bellSrc).toContain("case 'approval_center':");
  });

  it('maintains Design System V2.4 cleanliness (no border-l-4, no animate-pulse) across Part 3 rewritten views', () => {
    const files = [
      'src/views/DashboardView.tsx',
      'src/views/ManagementReportView.tsx',
      'src/views/InvestmentsView.tsx',
    ];
    for (const rel of files) {
      const content = readSrc(rel);
      expect(content).not.toContain('border-l-4');
      expect(content).not.toContain('animate-pulse');
      expect(content).toContain('PageHeader');
    }
  });
});
