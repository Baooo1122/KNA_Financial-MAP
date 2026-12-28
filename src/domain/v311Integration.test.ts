import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  executeClosingPriceSheetWrite,
  executeCommonFundSheetWrite,
  executeInvestmentAccountSheetWrite,
  executeStockTransactionSheetWrite,
  executeTermDepositSheetWrite,
  readClosingPricesFromSheet,
  readInvestmentAccountsFromSheet,
  readStockTransactionsFromSheet,
  resetSheetsWriteServiceStateForTests,
} from '../server/sheetsWriteService.ts';
import { AtomicSheetSyncStore } from '../server/sheetSyncStore.ts';
import { COMMON_FUND_COLUMNS } from './commonFundSchema.ts';
import { createRealisticMockGoogleSheetsServer } from './mockRealGoogleSheetsServer.ts';
import {
  DEMO_BANK_ACCOUNTS,
  DEMO_CONTRACTS,
  DEMO_EXPENSES,
  DEMO_INVESTMENTS,
  DEMO_REFERENCE_DATE,
  DEMO_TRANSACTIONS,
  DEMO_WORKSPACE,
} from './demoData.ts';
import { compute13WeekForecast } from './engine.ts';
import { buildDemoV22Members, type WorkspaceMemberRecord } from './iamV22.ts';
import {
  applyLeadCollectionDateUpdate,
  buildForecastPolicyMigrationPlan,
  type ContractCollectionSchedule,
} from './projectManagement.ts';
import { buildDemoProjectBundle, buildDemoProjectV22Members } from './projectDemoData.ts';
import {
  computeStockPortfolioAnalytics,
  DEMO_INVESTMENT_ACCOUNTS,
  DEMO_STOCK_CLOSING_PRICES,
} from './stockPortfolioEngine.ts';
import type { ProjectForecastScheduleInput, WorkspaceConfig } from './types.ts';

function buildWorkspaceForMock(
  mock: ReturnType<typeof createRealisticMockGoogleSheetsServer>,
): WorkspaceConfig {
  return {
    ...DEMO_WORKSPACE,
    closedThroughDate: '2026-11-30',
    periodUnlockWindow: null,
    driveLinks: {
      ...DEMO_WORKSPACE.driveLinks,
      shared_fund: {
        label: 'KNA_Quy_chi_chung',
        url: mock.commonFundSheetUrl,
      },
      investment: {
        label: 'KNA_Dau_tu',
        url: mock.investmentSheetUrl,
      },
    },
  };
}

describe('KNA Finance Hub V3.1.1 — Mandatory Integration Tests (Scenarios A–I & Safety Guards)', () => {
  const baseMembers = buildDemoV22Members();
  const projectMembers = buildDemoProjectV22Members();

  const rootAdmin: WorkspaceMemberRecord =
    baseMembers.find((m) => m.email.toLowerCase() === 'baophamgia.work@gmail.com') ??
    baseMembers[0];

  const chiAFundManager: WorkspaceMemberRecord = {
    ...(baseMembers.find((m) => m.roles.includes('FUND_MANAGER')) ?? baseMembers[0]),
    uid: 'u-chi-a-v311',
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

  const colleagueFundUser: WorkspaceMemberRecord = {
    ...chiAFundManager,
    uid: 'u-chi-b-v311',
    email: 'chib.quy@knagroup.vn',
    displayName: 'Chị B (Hỗ trợ Quỹ chung)',
  };

  const projectLead: WorkspaceMemberRecord =
    projectMembers.find((m) => m.uid === 'demo-project-lead') ?? projectMembers[0];

  let tempStorePath: string;
  let syncStore: AtomicSheetSyncStore;

  beforeEach(() => {
    resetSheetsWriteServiceStateForTests();
    tempStorePath = path.join(
      os.tmpdir(),
      `kna-v311-sync-store-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.json`,
    );
    syncStore = new AtomicSheetSyncStore({ persistenceFilePath: tempStorePath });
  });

  afterEach(() => {
    try {
      if (fs.existsSync(tempStorePath)) fs.unlinkSync(tempStorePath);
    } catch {
      // ignore cleanup error
    }
  });

  it('Test A: Ghi khoản chi 350.000đ bằng Tiền quỹ — đúng 21 cột A–U, bảo toàn Q-000001 & công thức, J=Hợp lệ, S=-350000, T=0, U=350000', async () => {
    const mock = createRealisticMockGoogleSheetsServer();
    const workspace = buildWorkspaceForMock(mock);

    const res = await executeCommonFundSheetWrite({
      actor: chiAFundManager,
      workspace,
      mode: 'live',
      accessToken: 'mock-oauth-token',
      payload: {
        idempotencyKey: 'idem-v311-test-a-350k',
        knaRowId: 'WEB-CF-TEST-A',
        date: '2026-12-18',
        entityId: 'KNA-HOLDINGS',
        txType: 'Chi',
        description: 'Mua giấy in A4 và nước uống văn phòng',
        expenseGroup: 'Văn phòng phẩm',
        amount: 350000,
        vendor: 'Văn phòng phẩm Hồng Hà',
        note: 'HĐ VAT #8821',
        paymentSource: 'Tiền quỹ',
        beneficiaryUnit: 'Hành chính',
        voucherLink: '',
        voucherStatus: 'Chờ kiểm tra',
        sheetUrl: mock.commonFundSheetUrl,
        tabName: mock.commonFundTabTitle,
      },
      deps: {
        allowLiveWriteOverride: true,
        fetchImpl: mock.fetchImpl,
        syncStore,
        nowISO: '2026-12-18T09:00:00.000Z',
      },
    });

    expect(res.ok).toBe(true);
    expect(res.status).toBe('synced');
    expect(res.readbackVerified).toBe(true);
    expect(res.retryLocked).toBe(false);
    expect(res.reservedRowNumber).toBe(8);
    expect(res.sheetFixedRowId).toBe('Q-000001'); // Tách biệt với ID nghiệp vụ web WEB-CF-TEST-A
    expect(res.knaRowId).toBe('WEB-CF-TEST-A');
    expect(res.checkStatus).toBe('Hợp lệ');
    expect(res.controlStatus).toBe('Đã ghi sổ');
    expect(res.verifiedDeltas).toEqual({
      fundCashDelta: -350000,
      personalAdvanceDelta: 0,
      netExpense: 350000,
    });

    // Không bao giờ gọi :append (INSERT_ROWS) và không bao giờ đụng cột bảo vệ C/J/K/R/S/T/U
    expect(mock.forbiddenAppendAttempts).toHaveLength(0);
    expect(mock.protectedColumnOverwriteAttempts).toHaveLength(0);

    // Xác minh dữ liệu thật trên lưới hàng 8
    const formulaRow8 = mock.commonFundFormulaGrid[7];
    expect(formulaRow8[COMMON_FUND_COLUMNS.DATE]).toBe('2026-12-18'); // B
    expect(String(formulaRow8[COMMON_FUND_COLUMNS.FUND_TX_CODE]).startsWith('=')).toBe(true); // C công thức nguyên vẹn
    expect(formulaRow8[COMMON_FUND_COLUMNS.TX_TYPE]).toBe('Chi'); // D
    expect(formulaRow8[COMMON_FUND_COLUMNS.DESCRIPTION]).toBe('Mua giấy in A4 và nước uống văn phòng'); // E
    expect(formulaRow8[COMMON_FUND_COLUMNS.EXPENSE_GROUP]).toBe('Văn phòng phẩm'); // F
    expect(formulaRow8[COMMON_FUND_COLUMNS.AMOUNT]).toBe(350000); // G
    expect(formulaRow8[COMMON_FUND_COLUMNS.VENDOR]).toBe('Văn phòng phẩm Hồng Hà'); // H
    expect(formulaRow8[COMMON_FUND_COLUMNS.FIXED_ID]).toBe('Q-000001'); // K giữ nguyên, KHÔNG ghi email
    expect(formulaRow8[COMMON_FUND_COLUMNS.PAYMENT_SOURCE]).toBe('Tiền quỹ'); // L không ghi timestamp
    expect(formulaRow8[COMMON_FUND_COLUMNS.COUNTER_STATEMENT_KEY]).toBe(''); // M không ghi ID web
    expect(formulaRow8[COMMON_FUND_COLUMNS.BENEFICIARY_UNIT]).toBe('Hành chính'); // O
    expect(formulaRow8[COMMON_FUND_COLUMNS.VOUCHER_CONFIRMATION]).toBe('Chờ kiểm tra'); // Q

    const evalRow8 = mock.evaluateCommonFundRowValues(8);
    expect(evalRow8[COMMON_FUND_COLUMNS.CHECK_STATUS]).toBe('Hợp lệ'); // J
    expect(evalRow8[COMMON_FUND_COLUMNS.TX_CONTROL]).toBe('Đã ghi sổ'); // R
    expect(evalRow8[COMMON_FUND_COLUMNS.FUND_CASH_DELTA]).toBe(-350000); // S
    expect(evalRow8[COMMON_FUND_COLUMNS.PERSONAL_ADVANCE_DELTA]).toBe(0); // T
    expect(evalRow8[COMMON_FUND_COLUMNS.NET_EXPENSE]).toBe(350000); // U
  });

  it('Test B: Ghi khoản chi 350.000đ bằng Tôi ứng trước -> L=Ứng hộ cá nhân, J=Hợp lệ, S=0, T=350000, U=350000', async () => {
    const mock = createRealisticMockGoogleSheetsServer();
    const workspace = buildWorkspaceForMock(mock);

    const res = await executeCommonFundSheetWrite({
      actor: chiAFundManager,
      workspace,
      mode: 'live',
      accessToken: 'mock-oauth-token',
      payload: {
        idempotencyKey: 'idem-v311-test-b-advance',
        knaRowId: 'WEB-CF-TEST-B',
        date: '2026-12-19',
        entityId: 'KNA-HOLDINGS',
        txType: 'Chi',
        description: 'Tiếp khách tư vấn hồ sơ khẩn',
        expenseGroup: 'Tiếp khách',
        amount: 350000,
        vendor: 'Highlands Coffee',
        paymentSource: 'Tôi ứng trước', // UI nhãn thân thiện -> phải ánh xạ sang "Ứng hộ cá nhân"
        beneficiaryUnit: 'Pháp lý',
        voucherLink: 'https://drive.google.com/file/d/mock-receipt-b',
        voucherStatus: 'Chờ kiểm tra',
        sheetUrl: mock.commonFundSheetUrl,
        tabName: mock.commonFundTabTitle,
      },
      deps: {
        allowLiveWriteOverride: true,
        fetchImpl: mock.fetchImpl,
        syncStore,
        nowISO: '2026-12-19T10:00:00.000Z',
      },
    });

    expect(res.ok).toBe(true);
    expect(res.status).toBe('synced');
    expect(res.sheetFixedRowId).toBe('Q-000001');
    expect(res.checkStatus).toBe('Hợp lệ');
    expect(res.verifiedDeltas).toEqual({
      fundCashDelta: 0,
      personalAdvanceDelta: 350000,
      netExpense: 350000,
    });

    const evalRow8 = mock.evaluateCommonFundRowValues(8);
    expect(evalRow8[COMMON_FUND_COLUMNS.PAYMENT_SOURCE]).toBe('Ứng hộ cá nhân');
    expect(evalRow8[COMMON_FUND_COLUMNS.FUND_CASH_DELTA]).toBe(0);
    expect(evalRow8[COMMON_FUND_COLUMNS.PERSONAL_ADVANCE_DELTA]).toBe(350000);
    expect(evalRow8[COMMON_FUND_COLUMNS.NET_EXPENSE]).toBe(350000);
  });

  it('Test C: Ghi Bù ứng hộ 350.000đ liên kết đúng ID giao dịch gốc ở cột P -> S=-350000, T=-350000, U=0 và chặn bù vượt số còn lại', async () => {
    const mock = createRealisticMockGoogleSheetsServer();
    const workspace = buildWorkspaceForMock(mock);

    // 1. Tạo khoản chi ứng hộ cá nhân gốc 350.000đ tại Q-000001
    const origRes = await executeCommonFundSheetWrite({
      actor: chiAFundManager,
      workspace,
      mode: 'live',
      accessToken: 'mock-oauth-token',
      payload: {
        idempotencyKey: 'idem-v311-test-c-orig',
        knaRowId: 'WEB-CF-C-ORIG',
        date: '2026-12-19',
        entityId: 'KNA-HOLDINGS',
        txType: 'Chi',
        description: 'Ứng trước tiền gửi chuyển phát nhanh',
        expenseGroup: 'Đi lại',
        amount: 350000,
        vendor: 'Viettel Post',
        paymentSource: 'Ứng hộ cá nhân',
        beneficiaryUnit: 'Hành chính',
        sheetUrl: mock.commonFundSheetUrl,
        tabName: mock.commonFundTabTitle,
      },
      deps: { allowLiveWriteOverride: true, fetchImpl: mock.fetchImpl, syncStore },
    });
    expect(origRes.ok).toBe(true);
    expect(origRes.sheetFixedRowId).toBe('Q-000001');

    // 2. Bù ứng hộ đúng 350.000đ liên kết cột P = Q-000001
    const reimbRes = await executeCommonFundSheetWrite({
      actor: chiAFundManager,
      workspace,
      mode: 'live',
      accessToken: 'mock-oauth-token',
      payload: {
        idempotencyKey: 'idem-v311-test-c-reimb',
        knaRowId: 'WEB-CF-C-REIMB',
        date: '2026-12-20',
        entityId: 'KNA-HOLDINGS',
        txType: 'Bù ứng hộ',
        description: 'Hoàn ứng khoản chuyển phát nhanh cho Chị A',
        expenseGroup: 'Đi lại',
        amount: 350000,
        vendor: 'Chị A',
        paymentSource: 'Tiền quỹ',
        beneficiaryUnit: 'Hành chính',
        originalTxId: 'Q-000001',
        sheetUrl: mock.commonFundSheetUrl,
        tabName: mock.commonFundTabTitle,
      },
      deps: { allowLiveWriteOverride: true, fetchImpl: mock.fetchImpl, syncStore },
    });

    expect(reimbRes.ok).toBe(true);
    expect(reimbRes.status).toBe('synced');
    expect(reimbRes.sheetFixedRowId).toBe('Q-000002');
    expect(reimbRes.verifiedDeltas).toEqual({
      fundCashDelta: -350000,
      personalAdvanceDelta: -350000,
      netExpense: 0,
    });
    const evalRow9 = mock.evaluateCommonFundRowValues(9);
    expect(evalRow9[COMMON_FUND_COLUMNS.ORIGINAL_TX_ID]).toBe('Q-000001');
    expect(evalRow9[COMMON_FUND_COLUMNS.FUND_CASH_DELTA]).toBe(-350000);
    expect(evalRow9[COMMON_FUND_COLUMNS.PERSONAL_ADVANCE_DELTA]).toBe(-350000);
    expect(evalRow9[COMMON_FUND_COLUMNS.NET_EXPENSE]).toBe(0);

    // 3. Cố tình gửi thêm Bù ứng hộ 50.000đ cho cùng Q-000001 (đã bù hết 350k) -> PHẢI BỊ CHẶN
    const overReimb = await executeCommonFundSheetWrite({
      actor: chiAFundManager,
      workspace,
      mode: 'live',
      accessToken: 'mock-oauth-token',
      payload: {
        idempotencyKey: 'idem-v311-test-c-over',
        knaRowId: 'WEB-CF-C-OVER',
        date: '2026-12-20',
        entityId: 'KNA-HOLDINGS',
        txType: 'Bù ứng hộ',
        description: 'Bù vượt số dư ứng hộ',
        expenseGroup: 'Đi lại',
        amount: 50000,
        vendor: 'Chị A',
        paymentSource: 'Tiền quỹ',
        beneficiaryUnit: 'Hành chính',
        originalTxId: 'Q-000001',
        sheetUrl: mock.commonFundSheetUrl,
        tabName: mock.commonFundTabTitle,
      },
      deps: { allowLiveWriteOverride: true, fetchImpl: mock.fetchImpl, syncStore },
    });
    expect(overReimb.ok).toBe(false);
    expect(overReimb.code).toBe('INVALID_ORIGINAL_TX_REFERENCE');
  });

  it('Test D: Thử lại cùng giao dịch sau khi máy chủ khởi động lại — bền vững trên đĩa, KHÔNG tạo dòng trùng', async () => {
    const mock = createRealisticMockGoogleSheetsServer();
    const workspace = buildWorkspaceForMock(mock);

    const payload = {
      idempotencyKey: 'idem-v311-test-d-restart',
      knaRowId: 'WEB-CF-TEST-D',
      date: '2026-12-20',
      entityId: 'KNA-HOLDINGS',
      txType: 'Chi',
      description: 'Mua mực in máy photo phòng hành chính',
      expenseGroup: 'Văn phòng phẩm',
      amount: 420000,
      vendor: 'VPP Thiên Long',
      paymentSource: 'Tiền quỹ',
      beneficiaryUnit: 'Hành chính',
      sheetUrl: mock.commonFundSheetUrl,
      tabName: mock.commonFundTabTitle,
    };

    const first = await executeCommonFundSheetWrite({
      actor: chiAFundManager,
      workspace,
      mode: 'live',
      accessToken: 'mock-oauth-token',
      payload,
      deps: { allowLiveWriteOverride: true, fetchImpl: mock.fetchImpl, syncStore },
    });
    expect(first.ok).toBe(true);
    expect(first.sheetFixedRowId).toBe('Q-000001');
    const batchCountAfterFirst = mock.batchUpdateLogs.length;

    // MÔ PHỎNG SERVER RESTART: xóa sạch RAM cache, khởi tạo lại store đọc từ tệp đĩa bền vững!
    syncStore.clearInMemoryCacheOnly();
    const freshStoreAfterRestart = new AtomicSheetSyncStore({ persistenceFilePath: tempStorePath });

    const second = await executeCommonFundSheetWrite({
      actor: chiAFundManager,
      workspace,
      mode: 'live',
      accessToken: 'mock-oauth-token',
      payload,
      deps: {
        allowLiveWriteOverride: true,
        fetchImpl: mock.fetchImpl,
        syncStore: freshStoreAfterRestart,
      },
    });

    expect(second.ok).toBe(true);
    expect(second.status).toBe('synced');
    expect(second.deduplicated).toBe(true);
    expect(second.sheetFixedRowId).toBe('Q-000001');
    // Không gửi thêm bất kỳ lệnh batchUpdate nào lên Google Sheets
    expect(mock.batchUpdateLogs.length).toBe(batchCountAfterFirst);
    // Hàng 9 (Q-000002) vẫn hoàn toàn trống
    expect(mock.commonFundFormulaGrid[8][COMMON_FUND_COLUMNS.DESCRIPTION]).toBe('');
  });

  it('Test E: Ghi giao dịch vào bảng đã có 550 dòng dữ liệu -> ghi đúng hàng 558, giữ nguyên Q-000551 và toàn bộ công thức', async () => {
    const mock = createRealisticMockGoogleSheetsServer({
      initialCommonFundPopulatedCount: 550,
    });
    const workspace = buildWorkspaceForMock(mock);

    // Hàng 558 (0-based index 557) là hàng trống đầu tiên với ID sẵn Q-000551
    expect(mock.commonFundFormulaGrid[557][COMMON_FUND_COLUMNS.FIXED_ID]).toBe('Q-000551');
    expect(mock.commonFundFormulaGrid[557][COMMON_FUND_COLUMNS.DESCRIPTION]).toBe('');

    const res = await executeCommonFundSheetWrite({
      actor: chiAFundManager,
      workspace,
      mode: 'live',
      accessToken: 'mock-oauth-token',
      payload: {
        idempotencyKey: 'idem-v311-test-e-row558',
        knaRowId: 'WEB-CF-ROW558',
        date: '2026-12-21',
        entityId: 'KNA-HOLDINGS',
        txType: 'Chi',
        description: 'Chi nước uống tháng 12 tại dòng 558',
        expenseGroup: 'Vận hành văn phòng',
        amount: 280000,
        vendor: 'Lavie VN',
        paymentSource: 'Tiền quỹ',
        beneficiaryUnit: 'Chi phí chung',
        sheetUrl: mock.commonFundSheetUrl,
        tabName: mock.commonFundTabTitle,
      },
      deps: { allowLiveWriteOverride: true, fetchImpl: mock.fetchImpl, syncStore },
    });

    expect(res.ok).toBe(true);
    expect(res.status).toBe('synced');
    expect(res.reservedRowNumber).toBe(558);
    expect(res.sheetFixedRowId).toBe('Q-000551');
    expect(res.checkStatus).toBe('Hợp lệ');
    expect(res.verifiedDeltas).toEqual({
      fundCashDelta: -280000,
      personalAdvanceDelta: 0,
      netExpense: 280000,
    });

    const row558Formula = mock.commonFundFormulaGrid[557];
    expect(row558Formula[COMMON_FUND_COLUMNS.FIXED_ID]).toBe('Q-000551');
    expect(String(row558Formula[COMMON_FUND_COLUMNS.FUND_TX_CODE]).startsWith('=')).toBe(true);
    expect(String(row558Formula[COMMON_FUND_COLUMNS.CHECK_STATUS]).startsWith('=')).toBe(true);
    expect(String(row558Formula[COMMON_FUND_COLUMNS.TX_CONTROL]).startsWith('=')).toBe(true);
    expect(String(row558Formula[COMMON_FUND_COLUMNS.FUND_CASH_DELTA]).startsWith('=')).toBe(true);
    expect(String(row558Formula[COMMON_FUND_COLUMNS.PERSONAL_ADVANCE_DELTA]).startsWith('=')).toBe(true);
    expect(String(row558Formula[COMMON_FUND_COLUMNS.NET_EXPENSE]).startsWith('=')).toBe(true);
  });

  it('Test F: Hai người dùng đồng thời gửi hai giao dịch khác nhau -> đặt chỗ 2 hàng khác nhau (8 & 9), KHÔNG ghi đè nhau', async () => {
    const mock = createRealisticMockGoogleSheetsServer({ batchUpdateDelayMs: 25 });
    const workspace = buildWorkspaceForMock(mock);

    const [resA, resB] = await Promise.all([
      executeCommonFundSheetWrite({
        actor: chiAFundManager,
        workspace,
        mode: 'live',
        accessToken: 'mock-oauth-token',
        payload: {
          idempotencyKey: 'idem-v311-concurrent-A',
          knaRowId: 'WEB-CONC-A',
          date: '2026-12-21',
          entityId: 'KNA-HOLDINGS',
          txType: 'Chi',
          description: 'Giao dịch đồng thời của Chị A',
          expenseGroup: 'Văn phòng phẩm',
          amount: 150000,
          vendor: 'NCC A',
          paymentSource: 'Tiền quỹ',
          beneficiaryUnit: 'Hành chính',
          sheetUrl: mock.commonFundSheetUrl,
          tabName: mock.commonFundTabTitle,
        },
        deps: { allowLiveWriteOverride: true, fetchImpl: mock.fetchImpl, syncStore },
      }),
      executeCommonFundSheetWrite({
        actor: colleagueFundUser,
        workspace,
        mode: 'live',
        accessToken: 'mock-oauth-token',
        payload: {
          idempotencyKey: 'idem-v311-concurrent-B',
          knaRowId: 'WEB-CONC-B',
          date: '2026-12-21',
          entityId: 'KNA-HOLDINGS',
          txType: 'Chi',
          description: 'Giao dịch đồng thời của Chị B',
          expenseGroup: 'Tiếp khách',
          amount: 250000,
          vendor: 'NCC B',
          paymentSource: 'Ứng hộ cá nhân',
          beneficiaryUnit: 'Pháp lý',
          sheetUrl: mock.commonFundSheetUrl,
          tabName: mock.commonFundTabTitle,
        },
        deps: { allowLiveWriteOverride: true, fetchImpl: mock.fetchImpl, syncStore },
      }),
    ]);

    expect(resA.ok).toBe(true);
    expect(resB.ok).toBe(true);
    expect(resA.reservedRowNumber).not.toBe(resB.reservedRowNumber);
    expect(resA.sheetFixedRowId).not.toBe(resB.sheetFixedRowId);
    expect([resA.reservedRowNumber, resB.reservedRowNumber].sort()).toEqual([8, 9]);
    expect([resA.sheetFixedRowId, resB.sheetFixedRowId].sort()).toEqual(['Q-000001', 'Q-000002']);

    // Cả hai dòng đều tồn tại độc lập trên lưới thật, không dòng nào bị ghi đè
    const descs = [
      mock.commonFundFormulaGrid[7][COMMON_FUND_COLUMNS.DESCRIPTION],
      mock.commonFundFormulaGrid[8][COMMON_FUND_COLUMNS.DESCRIPTION],
    ];
    expect(descs).toContain('Giao dịch đồng thời của Chị A');
    expect(descs).toContain('Giao dịch đồng thời của Chị B');
  });

  it('Test G: Từ chối giao dịch sai Loại giao dịch ("Chi quỹ"/"Tạm ứng quỹ"), sai Nhóm chi, hoặc thiếu Nguồn thanh toán', async () => {
    const mock = createRealisticMockGoogleSheetsServer();
    const workspace = buildWorkspaceForMock(mock);

    const invalidTxType = await executeCommonFundSheetWrite({
      actor: chiAFundManager,
      workspace,
      mode: 'live',
      accessToken: 'mock-oauth-token',
      payload: {
        idempotencyKey: 'idem-invalid-txtype',
        knaRowId: 'WEB-INV-1',
        date: '2026-12-21',
        entityId: 'KNA-HOLDINGS',
        txType: 'Chi quỹ', // CẤM — không tồn tại trong Data Validation thực tế
        description: 'Sai loại giao dịch',
        expenseGroup: 'Văn phòng phẩm',
        amount: 100000,
        vendor: 'NCC',
        paymentSource: 'Tiền quỹ',
        beneficiaryUnit: 'Hành chính',
        sheetUrl: mock.commonFundSheetUrl,
        tabName: mock.commonFundTabTitle,
      },
      deps: { allowLiveWriteOverride: true, fetchImpl: mock.fetchImpl, syncStore },
    });
    expect(invalidTxType.ok).toBe(false);
    expect(invalidTxType.code).toBe('INVALID_TX_TYPE');

    const invalidGroup = await executeCommonFundSheetWrite({
      actor: chiAFundManager,
      workspace,
      mode: 'live',
      accessToken: 'mock-oauth-token',
      payload: {
        idempotencyKey: 'idem-invalid-group',
        knaRowId: 'WEB-INV-2',
        date: '2026-12-21',
        entityId: 'KNA-HOLDINGS',
        txType: 'Chi',
        description: 'Sai nhóm chi',
        expenseGroup: 'Chi phí lung tung không nằm trong dropdown',
        amount: 100000,
        vendor: 'NCC',
        paymentSource: 'Tiền quỹ',
        beneficiaryUnit: 'Hành chính',
        sheetUrl: mock.commonFundSheetUrl,
        tabName: mock.commonFundTabTitle,
      },
      deps: { allowLiveWriteOverride: true, fetchImpl: mock.fetchImpl, syncStore },
    });
    expect(invalidGroup.ok).toBe(false);
    expect(invalidGroup.code).toBe('INVALID_EXPENSE_GROUP');

    const missingSource = await executeCommonFundSheetWrite({
      actor: chiAFundManager,
      workspace,
      mode: 'live',
      accessToken: 'mock-oauth-token',
      payload: {
        idempotencyKey: 'idem-missing-source',
        knaRowId: 'WEB-INV-3',
        date: '2026-12-21',
        entityId: 'KNA-HOLDINGS',
        txType: 'Chi',
        description: 'Thiếu nguồn thanh toán',
        expenseGroup: 'Văn phòng phẩm',
        amount: 100000,
        vendor: 'NCC',
        paymentSource: '',
        beneficiaryUnit: 'Hành chính',
        sheetUrl: mock.commonFundSheetUrl,
        tabName: mock.commonFundTabTitle,
      },
      deps: { allowLiveWriteOverride: true, fetchImpl: mock.fetchImpl, syncStore },
    });
    expect(missingSource.ok).toBe(false);
    expect(missingSource.code).toBe('INVALID_PAYMENT_SOURCE');
    expect(mock.batchUpdateLogs).toHaveLength(0);
  });

  it('Test H: Mua 100 cổ phiếu MBB trong KNA_Dau_tu mô phỏng -> ghi tab Giao dịch cổ phiếu, đọc lại & xác minh SL=100, giá vốn BQ=25.038 + kiểm đủ 4 tab riêng', async () => {
    const mock = createRealisticMockGoogleSheetsServer();
    const workspace = buildWorkspaceForMock(mock);

    // 1. Ghi giao dịch mua 100 CP MBB vào tab "Giao dịch cổ phiếu"
    const buyRes = await executeStockTransactionSheetWrite({
      actor: rootAdmin,
      workspace,
      mode: 'live',
      accessToken: 'mock-oauth-token',
      payload: {
        idempotencyKey: 'idem-v311-mbb-100',
        businessId: 'KNA-STK-MBB100',
        record: {
          id: 'stx-v311-mbb-100',
          knaRowId: 'KNA-STK-MBB100',
          date: '2026-12-22',
          entityId: 'KNA-HOLDINGS',
          accountId: DEMO_INVESTMENT_ACCOUNTS[0].id,
          type: 'BUY',
          ticker: 'MBB',
          sector: 'Ngân hàng',
          quantity: 100,
          price: 25000,
          grossAmount: 2500000,
          feeAmount: 3750,
          taxAmount: 0,
          note: 'Mua 100 CP MBB kiểm thử KNA_Dau_tu V3.1.1',
          createdByUid: rootAdmin.uid,
          updatedAt: '2026-12-22T09:00:00.000Z',
        },
        sheetUrl: mock.investmentSheetUrl,
      },
      deps: { allowLiveWriteOverride: true, fetchImpl: mock.fetchImpl, syncStore },
    });

    expect(buyRes.ok).toBe(true);
    expect(buyRes.status).toBe('synced');
    expect(buyRes.readbackVerified).toBe(true);
    expect(buyRes.targetTab).toBe('Giao dịch cổ phiếu');

    // 2. Đọc lại từ tab "Giao dịch cổ phiếu" và tính giá vốn bình quân thực tế
    const readback = await readStockTransactionsFromSheet({
      sheetUrl: mock.investmentSheetUrl,
      accessToken: 'mock-oauth-token',
      fetchImpl: mock.fetchImpl,
    });
    expect(readback.ok).toBe(true);
    expect(readback.records).toHaveLength(1);
    expect(readback.records[0].ticker).toBe('MBB');
    expect(readback.records[0].quantity).toBe(100);
    expect(readback.records[0].price).toBe(25000);

    const analytics = computeStockPortfolioAnalytics({
      transactions: readback.records,
      closingPrices: [
        ...DEMO_STOCK_CLOSING_PRICES,
        {
          ticker: 'MBB',
          companyName: 'Ngân hàng TMCP Quân Đội',
          sector: 'Ngân hàng',
          closePrice: 26500,
          priceDate: '2026-12-22',
          source: 'google_sheets',
          sourceLabel: 'KNA_Dau_tu · Giá đóng cửa',
        },
      ],
      accounts: DEMO_INVESTMENT_ACCOUNTS,
      investments: DEMO_INVESTMENTS,
      accountingBankBalances: [],
      entityFilter: 'ALL',
    });

    const mbb = analytics.holdings.find((h) => h.ticker === 'MBB');
    expect(mbb).toBeDefined();
    expect(mbb?.quantity).toBe(100);
    expect(mbb?.avgCostPerShare).toBe(25038); // Math.round((2_500_000 + 3_750) / 100)
    expect(mbb?.costBasis).toBe(2503750);

    // 3. Kiểm chứng 3 tab còn lại của KNA_Dau_tu đều có writer/reader/validator riêng
    const tdRes = await executeTermDepositSheetWrite({
      actor: rootAdmin,
      workspace,
      mode: 'live',
      accessToken: 'mock-oauth-token',
      payload: {
        idempotencyKey: 'idem-v311-td-01',
        businessId: 'KNA-TD-001',
        code: 'TD-2026-01',
        date: '2026-12-22',
        maturityDate: '2027-06-22',
        entityId: 'KNA-HOLDINGS',
        institution: 'Vietcombank',
        name: 'Tiền gửi kỳ hạn 6 tháng VCB',
        principalAmount: 500_000_000,
        expectedYieldPct: 5.4,
        status: 'active',
        sheetUrl: mock.investmentSheetUrl,
      },
      deps: { allowLiveWriteOverride: true, fetchImpl: mock.fetchImpl, syncStore },
    });
    expect(tdRes.ok).toBe(true);
    expect(tdRes.targetTab).toBe('Tiền gửi');

    const priceRes = await executeClosingPriceSheetWrite({
      actor: rootAdmin,
      workspace,
      mode: 'live',
      accessToken: 'mock-oauth-token',
      payload: {
        idempotencyKey: 'idem-v311-price-mbb',
        businessId: 'PRICE-MBB-2026-12-22',
        record: {
          ticker: 'MBB',
          companyName: 'Ngân hàng TMCP Quân Đội',
          sector: 'Ngân hàng',
          closePrice: 26500,
          priceDate: '2026-12-22',
          source: 'google_sheets',
          sourceLabel: 'HOSE EOD',
        },
        entityId: 'KNA-HOLDINGS',
        sheetUrl: mock.investmentSheetUrl,
      },
      deps: { allowLiveWriteOverride: true, fetchImpl: mock.fetchImpl, syncStore },
    });
    expect(priceRes.ok).toBe(true);
    expect(priceRes.targetTab).toBe('Giá đóng cửa');
    const pricesRead = await readClosingPricesFromSheet({
      sheetUrl: mock.investmentSheetUrl,
      accessToken: 'mock-oauth-token',
      fetchImpl: mock.fetchImpl,
    });
    expect(pricesRead.records.some((p) => p.ticker === 'MBB' && p.closePrice === 26500)).toBe(true);

    const accRes = await executeInvestmentAccountSheetWrite({
      actor: rootAdmin,
      workspace,
      mode: 'live',
      accessToken: 'mock-oauth-token',
      payload: {
        idempotencyKey: 'idem-v311-acc-ssi',
        businessId: 'ACC-SSI-009',
        record: {
          id: 'inv-acc-ssi-009',
          accountCode: 'SSI-KNA-009',
          brokerOrBank: 'Chứng khoán SSI',
          accountType: 'stock_broker',
          entityId: 'KNA-HOLDINGS',
          openingCashBalance: 100_000_000,
          status: 'active',
          updatedAt: '2026-12-22T09:00:00.000Z',
        },
        sheetUrl: mock.investmentSheetUrl,
      },
      deps: { allowLiveWriteOverride: true, fetchImpl: mock.fetchImpl, syncStore },
    });
    expect(accRes.ok).toBe(true);
    expect(accRes.targetTab).toBe('Danh mục tài khoản');
    const accRead = await readInvestmentAccountsFromSheet({
      sheetUrl: mock.investmentSheetUrl,
      accessToken: 'mock-oauth-token',
      fetchImpl: mock.fetchImpl,
    });
    expect(accRead.records.some((a) => a.accountCode === 'SSI-KNA-009')).toBe(true);
  });

  it('Test I: Lead của HD-2026-004 mặc định KHÔNG thể cập nhật trực tiếp Dự báo 13 tuần cho đến khi Root Admin bật ngoại lệ', () => {
    const bundle = buildDemoProjectBundle();
    const proj004 = bundle.projects.find((p) => p.contractCode === 'HD-2026-004')!;
    const contract004 = DEMO_CONTRACTS.find((c) => c.id === 'hd-kna-004')!;
    const dot2Schedule: ContractCollectionSchedule = {
      ...bundle.collectionSchedules.find(
        (s) => s.contractId === 'hd-kna-004' && s.installmentCode === 'DOT-2',
      )!,
      effectiveForecastDate: '2027-01-15',
      originalPaymentDueDate: '2027-01-15',
    };

    // 1. Mặc định toàn hệ thống (kể cả HD-2026-004) phải là ADMIN_APPROVAL_REQUIRED
    expect(proj004.forecastUpdatePolicy).toBe('ADMIN_APPROVAL_REQUIRED');
    for (const p of bundle.projects) {
      expect(p.forecastUpdatePolicy).toBe('ADMIN_APPROVAL_REQUIRED');
    }

    const toForecastInput = (s: ContractCollectionSchedule): ProjectForecastScheduleInput => ({
      contractId: s.contractId,
      installmentCode: s.installmentCode,
      effectiveForecastDate: s.effectiveForecastDate,
      originalPaymentDueDate: s.originalPaymentDueDate,
    });

    const beforeForecast = compute13WeekForecast({
      openingBalanceAmount: DEMO_WORKSPACE.openingBalanceAmount,
      openingBalanceDate: DEMO_WORKSPACE.openingBalanceDate,
      startDateISO: DEMO_REFERENCE_DATE,
      referenceDateISO: DEMO_REFERENCE_DATE,
      cutoffDateISO: DEMO_REFERENCE_DATE,
      entityFilter: 'ALL',
      contracts: [contract004],
      expenses: DEMO_EXPENSES,
      transactions: DEMO_TRANSACTIONS,
      bankAccounts: DEMO_BANK_ACCOUNTS,
      projectCollectionSchedules: [toForecastInput(dot2Schedule)],
    });

    // 2. Lead đề xuất dời ngày dự thu -> chỉ tạo PENDING_ADMIN_APPROVAL, Forecast 13 tuần KHÔNG đổi
    const leadAttempt = applyLeadCollectionDateUpdate({
      actor: projectLead,
      project: proj004,
      contract: contract004,
      schedule: dot2Schedule,
      remainingReceivableAmount: 150_000_000,
      memberships: bundle.projectMemberships,
      nextLeadExpectedDate: '2027-02-05',
      reason: 'Khách hàng đề nghị lùi lịch kiểm chuẩn sang đầu tháng 2',
      forecastStartDateISO: DEMO_REFERENCE_DATE,
      adminRecipientUid: rootAdmin.uid,
    });
    expect(leadAttempt.ok).toBe(true);
    if (!leadAttempt.ok) return;
    expect(leadAttempt.changeRecord.approvalStatus).toBe('PENDING_ADMIN_APPROVAL');
    expect(leadAttempt.updatedSchedule.effectiveForecastDate).toBe('2027-01-15');

    const pendingForecast = compute13WeekForecast({
      openingBalanceAmount: DEMO_WORKSPACE.openingBalanceAmount,
      openingBalanceDate: DEMO_WORKSPACE.openingBalanceDate,
      startDateISO: DEMO_REFERENCE_DATE,
      referenceDateISO: DEMO_REFERENCE_DATE,
      cutoffDateISO: DEMO_REFERENCE_DATE,
      entityFilter: 'ALL',
      contracts: [contract004],
      expenses: DEMO_EXPENSES,
      transactions: DEMO_TRANSACTIONS,
      bankAccounts: DEMO_BANK_ACCOUNTS,
      projectCollectionSchedules: [toForecastInput(leadAttempt.updatedSchedule)],
    });
    expect(pendingForecast.buckets.map((b) => b.closingBalance)).toEqual(
      beforeForecast.buckets.map((b) => b.closingBalance),
    );

    // 3. Chỉ khi Root Admin chủ động bật ngoại lệ DIRECT_UPDATE_WITH_NOTIFICATION cho riêng HD-2026-004 -> mới áp dụng ngay
    const withAdminException = {
      ...proj004,
      forecastUpdatePolicy: 'DIRECT_UPDATE_WITH_NOTIFICATION' as const,
    };
    const exceptionAttempt = applyLeadCollectionDateUpdate({
      actor: projectLead,
      project: withAdminException,
      contract: contract004,
      schedule: dot2Schedule,
      remainingReceivableAmount: 150_000_000,
      memberships: bundle.projectMemberships,
      nextLeadExpectedDate: '2027-02-05',
      reason: 'Áp dụng theo ngoại lệ đã được Root Admin bật riêng cho HD-2026-004',
      forecastStartDateISO: DEMO_REFERENCE_DATE,
      adminRecipientUid: rootAdmin.uid,
    });
    expect(exceptionAttempt.ok).toBe(true);
    if (!exceptionAttempt.ok) return;
    expect(exceptionAttempt.changeRecord.approvalStatus).toBe('AUTO_APPLIED');
    expect(exceptionAttempt.updatedSchedule.effectiveForecastDate).toBe('2027-02-05');

    // 4. Kiểm tra hàm lập kế hoạch migration có kiểm soát (không tự đụng Production)
    const migrationPlan = buildForecastPolicyMigrationPlan([withAdminException, ...bundle.projects.slice(1)]);
    expect(migrationPlan.mutatedProduction).toBe(false);
    expect(migrationPlan.candidatesToMigrate).toHaveLength(1);
    expect(migrationPlan.candidatesToMigrate[0].contractCode).toBe('HD-2026-004');
  });

  it('Safety Guard 1: Mất mạng SAU KHI Google Sheets đã ghi xong -> retry kiểm tra dòng đã đặt chỗ và khôi phục sạch, KHÔNG ghi trùng', async () => {
    const mock = createRealisticMockGoogleSheetsServer({
      dropResponseAfterBatchUpdateOnce: true,
    });
    const workspace = buildWorkspaceForMock(mock);

    const payload = {
      idempotencyKey: 'idem-v311-drop-after-write',
      knaRowId: 'WEB-DROP-001',
      date: '2026-12-22',
      entityId: 'KNA-HOLDINGS',
      txType: 'Chi',
      description: 'Mua thiết bị văn phòng mất mạng sau ghi',
      expenseGroup: 'Vận hành văn phòng',
      amount: 550000,
      vendor: 'Siêu thị điện máy',
      paymentSource: 'Tiền quỹ',
      beneficiaryUnit: 'Hành chính',
      sheetUrl: mock.commonFundSheetUrl,
      tabName: mock.commonFundTabTitle,
    };

    // Lần 1: batchUpdate đã ghi lên hàng 8, rồi kết nối bị đứt trước khi nhận phản hồi -> write_error (giữ writeDispatched & reservedRowNumber=8)
    const first = await executeCommonFundSheetWrite({
      actor: chiAFundManager,
      workspace,
      mode: 'live',
      accessToken: 'mock-oauth-token',
      payload,
      deps: { allowLiveWriteOverride: true, fetchImpl: mock.fetchImpl, syncStore },
    });
    expect(first.ok).toBe(false);
    expect(first.status).toBe('write_error');
    expect(first.code).toBe('NETWORK_ERROR_AFTER_DISPATCH');
    expect(mock.commonFundFormulaGrid[7][COMMON_FUND_COLUMNS.DESCRIPTION]).toBe(
      'Mua thiết bị văn phòng mất mạng sau ghi',
    );
    const batchWritesBeforeRetry = mock.batchUpdateLogs.length;

    // Giả lập máy chủ khởi động lại trước khi người dùng bấm Thử lại
    syncStore.clearInMemoryCacheOnly();

    // Lần 2 (Retry): hệ thống đọc lại dòng giữ chỗ 8 (Q-000001), đối chiếu khớp & khôi phục sạch, KHÔNG gọi thêm batchUpdate và KHÔNG ghi trùng sang hàng 9
    const recovered = await executeCommonFundSheetWrite({
      actor: chiAFundManager,
      workspace,
      mode: 'live',
      accessToken: 'mock-oauth-token',
      payload,
      deps: { allowLiveWriteOverride: true, fetchImpl: mock.fetchImpl, syncStore },
    });
    expect(recovered.ok).toBe(true);
    expect(recovered.status).toBe('synced');
    expect(recovered.deduplicated).toBe(true);
    expect(recovered.sheetFixedRowId).toBe('Q-000001');
    expect(recovered.readbackVerified).toBe(true);
    expect(mock.batchUpdateLogs.length).toBe(batchWritesBeforeRetry);
    // Hàng 9 (Q-000002) hoàn toàn trống
    expect(mock.commonFundFormulaGrid[8][COMMON_FUND_COLUMNS.DESCRIPTION]).toBe('');
  });

  it('Safety Guard 2: Khi đủ 750 dòng dữ liệu -> dừng và báo Admin mở rộng bảng; Khi hỏng header -> dừng ngay không ghi bừa', async () => {
    // 1. Đủ 750 dòng
    const fullMock = createRealisticMockGoogleSheetsServer({
      initialCommonFundPopulatedCount: 750,
    });
    const fullRes = await executeCommonFundSheetWrite({
      actor: chiAFundManager,
      workspace: buildWorkspaceForMock(fullMock),
      mode: 'live',
      accessToken: 'mock-oauth-token',
      payload: {
        idempotencyKey: 'idem-full-750',
        knaRowId: 'WEB-FULL-750',
        date: '2026-12-22',
        entityId: 'KNA-HOLDINGS',
        txType: 'Chi',
        description: 'Ghi khi sổ đã đầy 750 dòng',
        expenseGroup: 'Khác',
        amount: 100000,
        vendor: 'NCC',
        paymentSource: 'Tiền quỹ',
        beneficiaryUnit: 'Chi phí chung',
        sheetUrl: fullMock.commonFundSheetUrl,
        tabName: fullMock.commonFundTabTitle,
      },
      deps: { allowLiveWriteOverride: true, fetchImpl: fullMock.fetchImpl, syncStore },
    });
    expect(fullRes.ok).toBe(false);
    expect(fullRes.code).toBe('SHEET_CAPACITY_FULL');
    expect(fullMock.batchUpdateLogs).toHaveLength(0);

    // 2. Thiếu cột header ở hàng 7
    const brokenHeaderMock = createRealisticMockGoogleSheetsServer({
      corruptHeaderMode: 'missing_column',
    });
    const brokenRes = await executeCommonFundSheetWrite({
      actor: chiAFundManager,
      workspace: buildWorkspaceForMock(brokenHeaderMock),
      mode: 'live',
      accessToken: 'mock-oauth-token',
      payload: {
        idempotencyKey: 'idem-broken-header',
        knaRowId: 'WEB-BROKEN-HDR',
        date: '2026-12-22',
        entityId: 'KNA-HOLDINGS',
        txType: 'Chi',
        description: 'Ghi khi header thiếu cột',
        expenseGroup: 'Khác',
        amount: 100000,
        vendor: 'NCC',
        paymentSource: 'Tiền quỹ',
        beneficiaryUnit: 'Chi phí chung',
        sheetUrl: brokenHeaderMock.commonFundSheetUrl,
        tabName: brokenHeaderMock.commonFundTabTitle,
      },
      deps: { allowLiveWriteOverride: true, fetchImpl: brokenHeaderMock.fetchImpl, syncStore },
    });
    expect(brokenRes.ok).toBe(false);
    expect(brokenRes.code).toBe('MISSING_HEADER_COLUMN');
    expect(brokenHeaderMock.batchUpdateLogs).toHaveLength(0);

    // 3. Trùng tiêu đề cột ở hàng 7 -> dừng ngay, không ghi bừa
    const dupHeaderMock = createRealisticMockGoogleSheetsServer({
      corruptHeaderMode: 'duplicate_column',
    });
    const dupRes = await executeCommonFundSheetWrite({
      actor: chiAFundManager,
      workspace: buildWorkspaceForMock(dupHeaderMock),
      mode: 'live',
      accessToken: 'mock-oauth-token',
      payload: {
        idempotencyKey: 'idem-dup-header',
        knaRowId: 'WEB-DUP-HDR',
        date: '2026-12-22',
        entityId: 'KNA-HOLDINGS',
        txType: 'Chi',
        description: 'Ghi khi header trùng cột',
        expenseGroup: 'Khác',
        amount: 100000,
        vendor: 'NCC',
        paymentSource: 'Tiền quỹ',
        beneficiaryUnit: 'Chi phí chung',
        sheetUrl: dupHeaderMock.commonFundSheetUrl,
        tabName: dupHeaderMock.commonFundTabTitle,
      },
      deps: { allowLiveWriteOverride: true, fetchImpl: dupHeaderMock.fetchImpl, syncStore },
    });
    expect(dupRes.ok).toBe(false);
    expect(dupRes.code).toBe('DUPLICATE_HEADER_COLUMN');
    expect(dupHeaderMock.batchUpdateLogs).toHaveLength(0);
  });

  it('Safety Guard 3: Sau ghi nếu cột J khác "Hợp lệ" -> chuyển sang Cần đối chiếu (needs_reconciliation) và khóa gửi lại tự động', async () => {
    const invalidCheckMock = createRealisticMockGoogleSheetsServer({
      forceInvalidCheckFormulaOnce: true,
    });
    const workspace = buildWorkspaceForMock(invalidCheckMock);
    const payload = {
      idempotencyKey: 'idem-v311-bad-check-j',
      knaRowId: 'WEB-BAD-J',
      date: '2026-12-22',
      entityId: 'KNA-HOLDINGS',
      txType: 'Chi',
      description: 'Dòng bị lỗi công thức kiểm tra cột J',
      expenseGroup: 'Khác',
      amount: 180000,
      vendor: 'NCC',
      paymentSource: 'Tiền quỹ',
      beneficiaryUnit: 'Chi phí chung',
      sheetUrl: invalidCheckMock.commonFundSheetUrl,
      tabName: invalidCheckMock.commonFundTabTitle,
    };

    const res1 = await executeCommonFundSheetWrite({
      actor: chiAFundManager,
      workspace,
      mode: 'live',
      accessToken: 'mock-oauth-token',
      payload,
      deps: { allowLiveWriteOverride: true, fetchImpl: invalidCheckMock.fetchImpl, syncStore },
    });
    expect(res1.ok).toBe(false);
    expect(res1.status).toBe('needs_reconciliation');
    expect(res1.retryLocked).toBe(true);

    // Gọi retry mù -> phải bị khóa bởi RETRY_LOCKED_NEEDS_RECONCILIATION
    const res2 = await executeCommonFundSheetWrite({
      actor: chiAFundManager,
      workspace,
      mode: 'live',
      accessToken: 'mock-oauth-token',
      payload,
      deps: { allowLiveWriteOverride: true, fetchImpl: invalidCheckMock.fetchImpl, syncStore },
    });
    expect(res2.ok).toBe(false);
    expect(res2.status).toBe('needs_reconciliation');
    expect(res2.retryLocked).toBe(true);
    expect(res2.code).toBe('RETRY_LOCKED_NEEDS_RECONCILIATION');
  });
});
