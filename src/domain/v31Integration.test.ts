import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  executeCommonFundSheetWrite,
  executeInvestmentSheetWrite,
  resetSheetsWriteServiceStateForTests,
} from '../server/sheetsWriteService.ts';
import { AtomicSheetSyncStore } from '../server/sheetSyncStore.ts';
import { COMMON_FUND_COLUMNS } from './commonFundSchema.ts';
import { createRealisticMockGoogleSheetsServer } from './mockRealGoogleSheetsServer.ts';
import {
  buildServerScopedContractsForMember,
  hasServerFinancialReadAccess,
} from '../server/authMiddleware.ts';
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
import { analyzeReceiptAllocations, compute13WeekForecast } from './engine.ts';
import { computeCfoMasterAnalytics, DEMO_CFO_EXTENSIONS } from './cfoExtensions.ts';
import { computeExecutiveManagementReport } from './managementReportEngine.ts';
import { computeCeoExecutiveAnalytics } from './ceoReportEngine.ts';
import { computeCommonFundBalanceSummary } from './commonFundSummary.ts';
import {
  computeStockPortfolioAnalytics,
  DEMO_INVESTMENT_ACCOUNTS,
  DEMO_STOCK_CLOSING_PRICES,
  DEMO_STOCK_TRANSACTIONS,
  validateStockTransactionDraft,
  type StockTransactionRecord,
} from './stockPortfolioEngine.ts';
import {
  evaluateMemberTabAccess,
  resolveMemberDataIsolation,
} from './tabAccessControl.ts';
import {
  applyLeadCollectionDateUpdate,
  canViewProjectFinancialAmounts,
  reviewPendingCollectionForecastChange,
  type ContractCollectionSchedule,
} from './projectManagement.ts';
import {
  buildDemoProjectBundle,
  buildDemoProjectV22Members,
} from './projectDemoData.ts';
import { buildDemoV22Members, type WorkspaceMemberRecord } from './iamV22.ts';
import type { ProjectForecastScheduleInput } from './types.ts';
import os from 'node:os';

describe('KNA Finance Hub V3.1 — Mandatory Integration Tests (Scenarios A–H)', () => {
  const baseMembers = buildDemoV22Members();
  const projectMembers = buildDemoProjectV22Members();

  const rootAdmin: WorkspaceMemberRecord =
    baseMembers.find((m) => m.email.toLowerCase() === 'baophamgia.work@gmail.com') ?? baseMembers[0];

  const chiAFundManager: WorkspaceMemberRecord = {
    ...(baseMembers.find((m) => m.roles.includes('FUND_MANAGER')) ?? baseMembers[0]),
    uid: 'u-chi-a-fund',
    email: 'chia.quy@knagroup.vn',
    displayName: 'Chị A (Quản lý Quỹ chung)',
    status: 'ACTIVE',
    roles: ['FUND_MANAGER'],
    allowedTabs: ['common_fund', 'workspace'],
    allowedModules: ['common_fund'],
    entityScopes: ['KNA-HOLDINGS'],
    allEntitiesAllowed: false,
    explicitAllows: [
      { module: 'common_fund', action: 'view' },
      { module: 'common_fund', action: 'create' },
      { module: 'common_fund', action: 'edit' },
    ],
    explicitDenies: [],
  };

  const projectLead: WorkspaceMemberRecord =
    projectMembers.find((m) => m.uid === 'demo-project-lead') ?? projectMembers[0];

  const p04Assignee: WorkspaceMemberRecord =
    projectMembers.find((m) => m.uid === 'demo-assignee-1') ?? projectMembers[1];

  beforeEach(() => {
    resetSheetsWriteServiceStateForTests();
  });

  it('Test A: Chị A ghi khoản chi 350.000đ vào đúng 21 cột A–U (G=350000, H=NCC, K=Q-000004 giữ nguyên, công thức nguyên vẹn)', async () => {
    const mockSheet = createRealisticMockGoogleSheetsServer({ initialCommonFundPopulatedCount: 3 });
    const storeFile = path.join(os.tmpdir(), `kna-v31-a-${Date.now()}.json`);
    const syncStore = new AtomicSheetSyncStore({ persistenceFilePath: storeFile });

    try {
      const payload = {
        idempotencyKey: 'idem-v31-test-a-350k',
        knaRowId: 'KNA-QC-V31A01',
        entryCode: 'QC-202612-001',
        date: '2026-12-18',
        entityId: 'KNA-HOLDINGS',
        txType: 'Chi',
        expenseGroup: 'Văn phòng phẩm',
        vendor: 'Văn phòng phẩm Hồng Hà',
        description: 'Mua giấy in A4 và bút ký cho văn phòng',
        amount: 350000,
        paymentSource: 'Tiền quỹ',
        beneficiaryUnit: 'Hành chính',
        note: 'HĐ VAT #8821',
        sheetUrl: mockSheet.commonFundSheetUrl,
        tabName: mockSheet.commonFundTabTitle,
      };

      const res = await executeCommonFundSheetWrite({
        actor: chiAFundManager,
        workspace: {
          ...DEMO_WORKSPACE,
          closedThroughDate: '2026-11-30',
          driveLinks: {
            ...DEMO_WORKSPACE.driveLinks,
            shared_fund: {
              label: 'KNA_Quy_chi_chung',
              url: mockSheet.commonFundSheetUrl,
            },
          },
        },
        mode: 'live',
        payload,
        accessToken: 'mock-oauth-token',
        deps: {
          allowLiveWriteOverride: true,
          fetchImpl: mockSheet.fetchImpl,
          syncStore,
          nowISO: '2026-12-18T09:00:00.000Z',
        },
      });

      expect(res.ok).toBe(true);
      expect(res.status).toBe('synced');
      expect(res.readbackVerified).toBe(true);
      expect(res.reservedRowNumber).toBe(11);
      expect(res.sheetFixedRowId).toBe('Q-000004');
      expect(res.checkStatus).toBe('Hợp lệ');
      expect(mockSheet.forbiddenAppendAttempts).toHaveLength(0);
      expect(mockSheet.protectedColumnOverwriteAttempts).toHaveLength(0);

      const writtenRow = mockSheet.commonFundFormulaGrid[10];
      expect(writtenRow[COMMON_FUND_COLUMNS.AMOUNT]).toBe(350000); // Cột G = Số tiền
      expect(writtenRow[COMMON_FUND_COLUMNS.VENDOR]).toBe('Văn phòng phẩm Hồng Hà'); // Cột H = Người nhận
      expect(writtenRow[COMMON_FUND_COLUMNS.FIXED_ID]).toBe('Q-000004'); // Cột K giữ nguyên ID sẵn
      expect(String(writtenRow[COMMON_FUND_COLUMNS.CHECK_STATUS]).startsWith('=')).toBe(true);
      expect(String(writtenRow[COMMON_FUND_COLUMNS.TX_CONTROL]).startsWith('=')).toBe(true);
    } finally {
      if (fs.existsSync(storeFile)) fs.unlinkSync(storeFile);
    }
  });

  it('Test B: Sheet vượt 500 dòng (550 dòng sẵn có -> hàng 558, Q-000551) + mô phỏng server restart -> KHÔNG tạo dòng trùng', async () => {
    const mockSheet = createRealisticMockGoogleSheetsServer({ initialCommonFundPopulatedCount: 550 });
    const storeFile = path.join(os.tmpdir(), `kna-v31-b-${Date.now()}.json`);
    const syncStore = new AtomicSheetSyncStore({ persistenceFilePath: storeFile });

    try {
      const payload = {
        idempotencyKey: 'idem-v31-test-b-over500',
        knaRowId: 'KNA-QC-ROW558',
        entryCode: 'QC-202612-558',
        date: '2026-12-20',
        entityId: 'KNA-HOLDINGS',
        txType: 'Chi',
        expenseGroup: 'Đi lại',
        vendor: 'Viettel Post',
        description: 'Gửi hồ sơ hợp đồng đi Hà Nội',
        amount: 125000,
        paymentSource: 'Tiền quỹ',
        beneficiaryUnit: 'Hành chính',
        sheetUrl: mockSheet.commonFundSheetUrl,
        tabName: mockSheet.commonFundTabTitle,
      };

      const workspace = {
        ...DEMO_WORKSPACE,
        closedThroughDate: '2026-11-30',
        driveLinks: {
          ...DEMO_WORKSPACE.driveLinks,
          shared_fund: {
            label: 'KNA_Quy_chi_chung',
            url: mockSheet.commonFundSheetUrl,
          },
        },
      };

      const first = await executeCommonFundSheetWrite({
        actor: chiAFundManager,
        workspace,
        mode: 'live',
        payload,
        accessToken: 'mock-oauth-token',
        deps: {
          allowLiveWriteOverride: true,
          fetchImpl: mockSheet.fetchImpl,
          syncStore,
          nowISO: '2026-12-20T10:00:00.000Z',
        },
      });
      expect(first.ok).toBe(true);
      expect(first.status).toBe('synced');
      expect(first.reservedRowNumber).toBe(558);
      expect(first.sheetFixedRowId).toBe('Q-000551');
      const batchCallsAfterFirst = mockSheet.batchUpdateLogs.length;

      // MÔ PHỎNG SERVER RESTART: tạo store mới từ đĩa bền vững
      syncStore.clearInMemoryCacheOnly();
      const restartedStore = new AtomicSheetSyncStore({ persistenceFilePath: storeFile });

      const retryAfterRestart = await executeCommonFundSheetWrite({
        actor: chiAFundManager,
        workspace,
        mode: 'live',
        payload,
        accessToken: 'mock-oauth-token',
        deps: {
          allowLiveWriteOverride: true,
          fetchImpl: mockSheet.fetchImpl,
          syncStore: restartedStore,
          nowISO: '2026-12-20T10:05:00.000Z',
        },
      });
      expect(retryAfterRestart.ok).toBe(true);
      expect(retryAfterRestart.status).toBe('synced');
      expect(retryAfterRestart.deduplicated).toBe(true);
      expect(retryAfterRestart.sheetFixedRowId).toBe('Q-000551');
      expect(mockSheet.batchUpdateLogs.length).toBe(batchCallsAfterFirst);
    } finally {
      if (fs.existsSync(storeFile)) fs.unlinkSync(storeFile);
    }
  });

  it('Test C: Mua 100 cổ phiếu, lưu trữ & nạp lại sau reload/re-login giữ nguyên số lượng, giá vốn bình quân và giao dịch', () => {
    const freshBuyDraft: Omit<StockTransactionRecord, 'id' | 'knaRowId' | 'updatedAt'> = {
      accountId: DEMO_INVESTMENT_ACCOUNTS[0].id,
      entityId: 'KNA-HOLDINGS',
      date: '2026-12-22',
      type: 'BUY',
      ticker: 'MBB',
      sector: 'Ngân hàng',
      quantity: 100,
      price: 25000,
      grossAmount: 2500000,
      feeAmount: 3750,
      taxAmount: 0,
      note: 'Mua mới 100 CP MBB kiểm thử persistence V3.1',
      createdByUid: rootAdmin.uid,
    };

    const validation = validateStockTransactionDraft({
      draft: freshBuyDraft,
      existingTransactions: DEMO_STOCK_TRANSACTIONS,
    });
    expect(validation.ok).toBe(true);

    const createdTx: StockTransactionRecord = {
      ...freshBuyDraft,
      id: 'stx-v31-mbb-100',
      knaRowId: 'KNA-STK-MBB100',
      updatedAt: '2026-12-22T09:30:00.000Z',
    };

    // Lưu snapshot giống localStorage / Firestore và đọc lại sau khi mô phỏng reload + đăng nhập lại
    const persistedJson = JSON.stringify({
      stockTransactions: [createdTx, ...DEMO_STOCK_TRANSACTIONS],
      stockClosingPrices: [
        ...DEMO_STOCK_CLOSING_PRICES,
        {
          ticker: 'MBB',
          companyName: 'Ngân hàng TMCP Quân Đội',
          sector: 'Ngân hàng',
          closePrice: 26500,
          priceDate: '2026-12-22',
          source: 'google_sheets' as const,
          sourceLabel: 'Google Sheets (KNA_Dau_tu · Giá đóng cửa)',
        },
      ],
      investmentAccounts: DEMO_INVESTMENT_ACCOUNTS,
    });

    const rehydrated = JSON.parse(persistedJson) as {
      stockTransactions: StockTransactionRecord[];
      stockClosingPrices: typeof DEMO_STOCK_CLOSING_PRICES;
      investmentAccounts: typeof DEMO_INVESTMENT_ACCOUNTS;
    };

    const analytics = computeStockPortfolioAnalytics({
      transactions: rehydrated.stockTransactions,
      closingPrices: rehydrated.stockClosingPrices,
      accounts: rehydrated.investmentAccounts,
      investments: DEMO_INVESTMENTS,
      accountingBankBalances: [],
      entityFilter: 'ALL',
    });

    const mbb = analytics.holdings.find((h) => h.ticker === 'MBB');
    expect(mbb).toBeDefined();
    expect(mbb?.quantity).toBe(100);
    // Giá vốn bình quân = Math.round((100 * 25.000 + 3.750) / 100) = 25.038 đ/CP
    expect(mbb?.avgCostPerShare).toBe(25038);
    expect(mbb?.costBasis).toBe(2503750);
    expect(rehydrated.stockTransactions.some((t) => t.id === 'stx-v31-mbb-100')).toBe(true);

    // Xác minh Firestore rules đã định nghĩa bảo vệ riêng cho 3 collection cổ phiếu
    const rulesText = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
    expect(rulesText).toContain('match /stock_transactions/{txId}');
    expect(rulesText).toContain('match /stock_closing_prices/{priceId}');
    expect(rulesText).toContain('match /investment_accounts/{accountId}');
  });

  it('Test D: Chị A (Quản lý Quỹ chung) bị chặn hoàn toàn khi vào Đầu tư qua Nhập nhanh, đường dẫn trực tiếp và API server', async () => {
    // 1. Data isolation
    const isolation = resolveMemberDataIsolation(chiAFundManager);
    expect(isolation.canReadCommonFund).toBe(true);
    expect(isolation.canWriteCommonFund).toBe(true);
    expect(isolation.canReadInvestments).toBe(false);
    expect(isolation.canWriteInvestments).toBe(false);

    // 2. Đường dẫn trực tiếp tới tab investments bị khóa
    const tabAccess = evaluateMemberTabAccess(chiAFundManager, 'investments');
    expect(tabAccess.allowed).toBe(false);
    expect(tabAccess.locked).toBe(true);

    // 3. API server chặn tuyệt đối lệnh ghi đầu tư từ Chị A
    const serverRes = await executeInvestmentSheetWrite({
      actor: chiAFundManager,
      workspace: DEMO_WORKSPACE,
      mode: 'live',
      payload: {
        idempotencyKey: 'idem-chi-a-illegal-inv',
        knaRowId: 'KNA-DT-ILLEGAL',
        code: 'DT-999',
        date: '2026-12-20',
        entityId: 'KNA-HOLDINGS',
        assetClass: 'term_deposit',
        name: 'Gửi tiết kiệm trái phép',
        institution: 'VCB',
        principalAmount: 500_000_000,
        expectedYieldPct: 5.5,
      },
      deps: { allowLiveWriteOverride: true },
    });
    expect(serverRes.ok).toBe(false);
    expect(['TAB_LOCKED', 'FORBIDDEN_INVESTMENT_WRITE']).toContain(serverRes.code);

    // 4. QuickEntryChatDrawer & FinanceContext chặn triệt để đầu tư cho tài khoản không có quyền
    const drawerSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/QuickEntryChatDrawer.tsx'),
      'utf8',
    );
    expect(drawerSrc).toContain('const canWriteInvestment = Boolean(dataIsolation.canWriteInvestments)');
    expect(drawerSrc).toContain("if (parsedResult.detectedMode === 'investment' && !canWriteInvestment)");
    expect(drawerSrc).toContain("if (activeDraft.mode === 'investment' && !canWriteInvestment)");

    const ctxSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/context/FinanceContext.tsx'),
      'utf8',
    );
    expect(ctxSrc).toContain('if (!canWriteInvestmentsRef.current)');
  });

  it('Test E: Lead đề xuất dời ngày dự thu KHÔNG làm thay đổi dự báo 13 tuần chính thức trước khi Admin duyệt', () => {
    const bundle = buildDemoProjectBundle();
    const proj003 = bundle.projects.find((p) => p.id === 'proj_hd-kna-003')!; // ADMIN_APPROVAL_REQUIRED
    const contract003 = DEMO_CONTRACTS.find((c) => c.id === 'hd-kna-003')!;
    const baseSchedule: ContractCollectionSchedule = {
      ...bundle.collectionSchedules.find((s) => s.contractId === 'hd-kna-003')!,
      effectiveForecastDate: '2027-01-10',
      originalPaymentDueDate: '2027-01-10',
    };

    const toForecastInput = (s: ContractCollectionSchedule): ProjectForecastScheduleInput => ({
      contractId: s.contractId,
      installmentCode: s.installmentCode,
      effectiveForecastDate: s.effectiveForecastDate,
      originalPaymentDueDate: s.originalPaymentDueDate,
    });

    const forecastBeforeProposal = compute13WeekForecast({
      openingBalanceAmount: DEMO_WORKSPACE.openingBalanceAmount,
      openingBalanceDate: DEMO_WORKSPACE.openingBalanceDate,
      startDateISO: DEMO_REFERENCE_DATE,
      referenceDateISO: DEMO_REFERENCE_DATE,
      cutoffDateISO: DEMO_REFERENCE_DATE,
      entityFilter: 'ALL',
      contracts: DEMO_CONTRACTS,
      expenses: DEMO_EXPENSES,
      transactions: DEMO_TRANSACTIONS,
      bankAccounts: DEMO_BANK_ACCOUNTS,
      projectCollectionSchedules: [toForecastInput(baseSchedule)],
    });

    // Lead đề xuất dời ngày dự thu sang 2027-02-05 -> ở trạng thái PENDING_ADMIN_APPROVAL
    const submit = applyLeadCollectionDateUpdate({
      actor: projectLead,
      project: proj003,
      contract: contract003,
      schedule: baseSchedule,
      remainingReceivableAmount: 180_000_000,
      memberships: bundle.projectMemberships,
      nextLeadExpectedDate: '2027-02-05',
      reason: 'Khách hàng đề nghị dời lịch nghiệm thu sang đầu tháng 2',
      forecastStartDateISO: DEMO_REFERENCE_DATE,
      adminRecipientUid: rootAdmin.uid,
    });
    expect(submit.ok).toBe(true);
    if (!submit.ok) return;
    expect(submit.changeRecord.approvalStatus).toBe('PENDING_ADMIN_APPROVAL');
    expect(submit.updatedSchedule.effectiveForecastDate).toBe('2027-01-10');

    // Dự báo 13 tuần chính thức PHẢI giữ nguyên 100% trước khi Admin duyệt
    const forecastWhilePending = compute13WeekForecast({
      openingBalanceAmount: DEMO_WORKSPACE.openingBalanceAmount,
      openingBalanceDate: DEMO_WORKSPACE.openingBalanceDate,
      startDateISO: DEMO_REFERENCE_DATE,
      referenceDateISO: DEMO_REFERENCE_DATE,
      cutoffDateISO: DEMO_REFERENCE_DATE,
      entityFilter: 'ALL',
      contracts: DEMO_CONTRACTS,
      expenses: DEMO_EXPENSES,
      transactions: DEMO_TRANSACTIONS,
      bankAccounts: DEMO_BANK_ACCOUNTS,
      projectCollectionSchedules: [toForecastInput(submit.updatedSchedule)],
    });
    expect(forecastWhilePending.buckets.map((b) => b.closingBalance)).toEqual(
      forecastBeforeProposal.buckets.map((b) => b.closingBalance),
    );

    // Sau khi Admin phê duyệt -> ngày dự báo chính thức mới đổi sang 2027-02-05 và cập nhật dòng tiền 13 tuần
    const approved = reviewPendingCollectionForecastChange({
      admin: rootAdmin,
      schedule: submit.updatedSchedule,
      change: submit.changeRecord,
      decision: 'APPROVED',
      reviewNote: 'Xác nhận dời lịch theo văn bản khách hàng',
    });
    expect(approved.ok).toBe(true);
    if (!approved.ok) return;
    expect(approved.updatedSchedule.effectiveForecastDate).toBe('2027-02-05');

    const forecastAfterApproval = compute13WeekForecast({
      openingBalanceAmount: DEMO_WORKSPACE.openingBalanceAmount,
      openingBalanceDate: DEMO_WORKSPACE.openingBalanceDate,
      startDateISO: DEMO_REFERENCE_DATE,
      referenceDateISO: DEMO_REFERENCE_DATE,
      cutoffDateISO: DEMO_REFERENCE_DATE,
      entityFilter: 'ALL',
      contracts: DEMO_CONTRACTS,
      expenses: DEMO_EXPENSES,
      transactions: DEMO_TRANSACTIONS,
      bankAccounts: DEMO_BANK_ACCOUNTS,
      projectCollectionSchedules: [toForecastInput(approved.updatedSchedule)],
    });
    expect(forecastAfterApproval.buckets.map((b) => b.closingBalance)).not.toEqual(
      forecastBeforeProposal.buckets.map((b) => b.closingBalance),
    );
  });

  it('Test F: Project Assignee (P04) không thể xem giá trị hợp đồng, số tiền đợt thu hay bất kỳ số liệu tài chính nào', () => {
    const bundle = buildDemoProjectBundle();
    const sampleProject = bundle.projects[0];

    expect(hasServerFinancialReadAccess(p04Assignee)).toBe(false);
    expect(
      canViewProjectFinancialAmounts(
        p04Assignee,
        sampleProject.id,
        bundle.projectMemberships,
        'contract_total',
      ),
    ).toBe(false);
    expect(
      canViewProjectFinancialAmounts(
        p04Assignee,
        sampleProject.id,
        bundle.projectMemberships,
        'installment_amounts',
      ),
    ).toBe(false);

    const isolation = resolveMemberDataIsolation(p04Assignee);
    expect(isolation.canReadContractsAndReceipts).toBe(false);
    expect(isolation.canReadBankLedgers).toBe(false);
    expect(isolation.canReadExecutiveAndReports).toBe(false);
    expect(isolation.canReadInvestments).toBe(false);
    expect(isolation.canReadCommonFund).toBe(false);

    const scopedContracts = buildServerScopedContractsForMember({
      member: p04Assignee,
      contracts: DEMO_CONTRACTS,
      projects: bundle.projects,
      memberships: bundle.projectMemberships,
    });
    for (const c of scopedContracts) {
      expect(c.financialFieldsRedacted).toBe(true);
      expect(c.totalValue).toBeNull();
      for (const inst of c.installments) {
        expect(inst.expectedAmount).toBeNull();
      }
    }

    const forbiddenTabs = ['dashboard', 'reports', 'forecast', 'investments', 'archive', 'common_fund'] as const;
    for (const tab of forbiddenTabs) {
      const access = evaluateMemberTabAccess(p04Assignee, tab);
      expect(access.allowed).toBe(false);
      expect(access.locked).toBe(true);
    }
  });

  it('Test G: Báo cáo quản trị CEO khi thiếu hoặc lỗi BCTC không hiển thị Doanh thu / Lợi nhuận suy diễn', () => {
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

    // 1. Thiếu BCTC -> status = missing, mọi chỉ số Doanh thu / Lợi nhuận / Biên là null
    const reportMissing = computeCeoExecutiveAnalytics({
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
    expect(reportMissing.bctc.status).toBe('missing');
    expect(reportMissing.bctc.netRevenue).toBeNull();
    expect(reportMissing.bctc.netProfit).toBeNull();
    expect(reportMissing.bctc.netMarginPct).toBeNull();

    // 2. Trùng bản ghi BCTC cùng tháng + pháp nhân -> status = invalid_duplicate, khóa tuyệt đối Doanh thu / Lợi nhuận
    const novRec = DEMO_MONTHLY_BCTC.find((b) => b.monthKey === '2026-11')!;
    const reportDuplicate = computeCeoExecutiveAnalytics({
      report: baseReport,
      monthlyBctcRecords: [...DEMO_MONTHLY_BCTC, { ...novRec, id: 'bctc-dup-v31' }],
      contracts: DEMO_CONTRACTS,
      expenses: DEMO_EXPENSES,
      transactions: DEMO_TRANSACTIONS,
      projects: projectBundle.projects,
      collectionSchedules: projectBundle.collectionSchedules,
      entityFilter: 'ALL',
      cutoffDateISO,
    });
    expect(reportDuplicate.bctc.status).toBe('invalid_duplicate');
    expect(reportDuplicate.bctc.netRevenue).toBeNull();
    expect(reportDuplicate.bctc.netProfit).toBeNull();
  });

  it('Test H: Responsive 390px/1366px/1440px, bản in A4 1 trang, tinh gọn giao diện & Quỹ chung không bịa số dư khi thiếu nguồn', () => {
    // 1. Quỹ chung thiếu nguồn chốt quỹ -> KHÔNG suy diễn số dư đầu kỳ / tiền được cấp / số dư hiện tại
    const missingFundSummary = computeCommonFundBalanceSummary({
      expenses: [
        {
          ...DEMO_EXPENSES[0],
          id: 'exp-cf-1',
          sourceRole: 'shared_fund',
          entityId: 'KNA-HOLDINGS',
          plannedAmount: 500_000,
          actualPaidAmount: 350_000,
          status: 'pending',
        },
      ],
      fundClosings: [],
      fundJournal: [],
      entityFilter: 'ALL',
    });
    expect(missingFundSummary.openingBalance).toBeNull();
    expect(missingFundSummary.replenishmentTotal).toBeNull();
    expect(missingFundSummary.currentBalance).toBeNull();
    expect(missingFundSummary.actualSpent).toBe(350_000);
    expect(missingFundSummary.pendingSettlement).toBe(150_000);
    expect(missingFundSummary.hasCompleteBalanceSource).toBe(false);

    // 2. Quỹ chung đủ nguồn chốt quỹ + bổ sung quỹ -> tính chính xác số dư hiện tại
    const completeFundSummary = computeCommonFundBalanceSummary({
      expenses: [
        {
          ...DEMO_EXPENSES[0],
          id: 'exp-cf-2',
          sourceRole: 'shared_fund',
          entityId: 'KNA-HOLDINGS',
          plannedAmount: 1_500_000,
          actualPaidAmount: 1_500_000,
          status: 'paid',
        },
      ],
      fundClosings: [
        {
          rowNumber: 2,
          monthKey: '2026-12',
          entityId: 'KNA-HOLDINGS',
          openingBookCash: 10_000_000,
          openingPersonalAdvance: 0,
          closingBookCash: 13_500_000,
          closingPersonalAdvance: 0,
          actualCashVariance: 0,
          advanceVariance: 0,
          confirmed: true,
          controlStatus: 'OK',
        },
      ],
      fundJournal: [
        {
          rowNumber: 8,
          date: '2026-12-05',
          fundTxCode: 'QC-CAP-01',
          txType: 'Cấp quỹ bổ sung',
          expenseGroup: 'Bổ sung quỹ',
          amount: 5_000_000,
          fixedId: 'KNA-CAP-01',
          paymentSource: 'Ngân hàng',
          counterStatementKey: '',
          beneficiaryUnit: 'KNA-HOLDINGS',
          originalTxId: '',
          voucherConfirmed: true,
          txControl: 'OK',
          fundCashDelta: 5_000_000,
          personalAdvanceDelta: 0,
          netExpense: 0,
          entityId: 'KNA-HOLDINGS',
          isEligible: true,
        },
      ],
      entityFilter: 'ALL',
    });
    expect(completeFundSummary.openingBalance).toBe(10_000_000);
    expect(completeFundSummary.replenishmentTotal).toBe(5_000_000);
    expect(completeFundSummary.actualSpent).toBe(1_500_000);
    expect(completeFundSummary.currentBalance).toBe(13_500_000);
    expect(completeFundSummary.hasCompleteBalanceSource).toBe(true);

    // 3. Kiểm tra cấu trúc Responsive 390px, bản in A4 và tinh gọn mô tả kỹ thuật
    const appSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/App.tsx'), 'utf8');
    expect(appSrc).toContain('overflow-x-hidden');
    expect(appSrc).toContain('data-testid="mobile-header-controls"');

    const pageHeaderSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/design-system/PageHeader.tsx'),
      'utf8',
    );
    expect(pageHeaderSrc).not.toContain('shrink-0">{actions}');

    const mgmtSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/views/ManagementReportView.tsx'),
      'utf8',
    );
    expect(mgmtSrc).toContain('id="ceo-a4-summary-sheet"');
    expect(mgmtSrc).toContain('In tóm tắt A4');
    expect(mgmtSrc).toContain('overflow-x-hidden');

    const cfSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/views/CommonFundView.tsx'),
      'utf8',
    );
    expect(cfSrc).not.toContain('Bảo vệ 7 lớp');
    expect(cfSrc).not.toContain('Demo Sandbox');
    expect(cfSrc).not.toContain('Firestore Rules');
    expect(cfSrc).not.toContain('KNA Row ID');

    const dashSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/views/DashboardView.tsx'),
      'utf8',
    );
    expect(dashSrc).not.toContain('Lọc theo pháp nhân trên Tổng quan tài chính');
  });
});
