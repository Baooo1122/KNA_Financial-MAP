import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  buildPendingReimbursementItems,
  createDefaultCommonFundChatDraft,
  extractVietnameseAmountVnd,
  extractVietnameseDateISO,
  parseCommonFundChatByRules,
  validateBatchReimbursementSelection,
  type BatchReimbursementSelectionItem,
} from './commonFundChat.ts';
import { COMMON_FUND_COLUMNS } from './commonFundSchema.ts';
import { DEMO_REFERENCE_DATE, DEMO_WORKSPACE } from './demoData.ts';
import { buildDemoV22Members, type WorkspaceMemberRecord } from './iamV22.ts';
import { createRealisticMockGoogleSheetsServer } from './mockRealGoogleSheetsServer.ts';
import { evaluateMemberTabAccess, resolveMemberDataIsolation } from './tabAccessControl.ts';
import type { NineTabFundJournalRow } from './financialOverview.ts';
import type { WorkspaceConfig } from './types.ts';
import { parseCommonFundChatWithGeminiHybrid } from '../server/commonFundChatAi.ts';
import {
  executeCommonFundSheetWrite,
  resetSheetsWriteServiceStateForTests,
} from '../server/sheetsWriteService.ts';
import { AtomicSheetSyncStore } from '../server/sheetSyncStore.ts';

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

describe('Common Fund Chat AI Entry, Proposal & 1-Tick Reimbursement Workflow', () => {
  const baseMembers = buildDemoV22Members();
  const chiAFundManager: WorkspaceMemberRecord = {
    ...(baseMembers.find((m) => m.roles.includes('FUND_MANAGER')) ?? baseMembers[0]),
    uid: 'u-chi-a-chat',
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
      { module: 'common_fund', action: 'approve' },
    ],
    explicitDenies: [],
  };

  const regularEmployee: WorkspaceMemberRecord = {
    ...(baseMembers.find((m) => m.roles.includes('VIEWER')) ?? baseMembers[0]),
    uid: 'u-emp-chat',
    email: 'nhanvien@knagroup.vn',
    displayName: 'Trần Minh Quân',
    status: 'ACTIVE',
    roles: ['VIEWER'],
    allowedTabs: ['workspace'],
    allowedModules: [],
    entityScopes: ['KNA-HOLDINGS'],
    allEntitiesAllowed: false,
    explicitAllows: [],
    explicitDenies: [],
  };

  let tempStorePath = '';
  let syncStore: AtomicSheetSyncStore;

  beforeEach(() => {
    resetSheetsWriteServiceStateForTests();
    tempStorePath = path.join(
      os.tmpdir(),
      `kna-cf-chat-store-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.json`,
    );
    syncStore = new AtomicSheetSyncStore({ persistenceFilePath: tempStorePath });
  });

  afterEach(() => {
    resetSheetsWriteServiceStateForTests();
    try {
      if (tempStorePath && fs.existsSync(tempStorePath)) fs.unlinkSync(tempStorePath);
    } catch {
      // ignore cleanup error
    }
  });

  it('1. Parses natural Vietnamese chat amounts, dates, expense groups, beneficiary units, and defaults to employee advance', () => {
    expect(extractVietnameseAmountVnd('Em vừa chi 180k mua giấy in')).toBe(180_000);
    expect(extractVietnameseAmountVnd('Ứng trước 1tr5 tiếp khách đối tác')).toBe(1_500_000);
    expect(extractVietnameseAmountVnd('Chuyển khoản 2.450.000đ cho VPP Hồng Hà')).toBe(2_450_000);
    expect(extractVietnameseDateISO('hôm qua em mua nước uống', '2026-12-20')).toBe('2026-12-19');
    expect(extractVietnameseDateISO('ngày 15/12 thanh toán grab', '2026-12-20')).toBe('2026-12-15');

    const firstPass = parseCommonFundChatByRules({
      message: 'Em ứng trước 380k mua giấy in A4 và mực in cho Hành chính, hôm qua, VPP Hồng Hà',
      referenceDateISO: DEMO_REFERENCE_DATE,
      defaultEntityId: 'KNA-HOLDINGS',
      entities: DEMO_WORKSPACE.entities,
    });

    expect(firstPass.draft.operationKind).toBe('personal_advance_expense');
    expect(firstPass.draft.alreadyPaidByEmployee).toBe(true);
    expect(firstPass.draft.amount).toBe(380_000);
    expect(firstPass.draft.expenseGroup).toBe('Văn phòng phẩm');
    expect(firstPass.draft.beneficiaryUnit).toBe('Hành chính');
    expect(firstPass.draft.vendor).toContain('Hồng Hà');
    expect(firstPass.missingFields).toEqual([]);

    // Follow-up turn merges into existing draft without losing earlier fields
    const secondPass = parseCommonFundChatByRules({
      message: 'đổi thành 420k nhé',
      referenceDateISO: DEMO_REFERENCE_DATE,
      defaultEntityId: 'KNA-HOLDINGS',
      entities: DEMO_WORKSPACE.entities,
      currentDraft: firstPass.draft,
    });
    expect(secondPass.draft.amount).toBe(420_000);
    expect(secondPass.draft.expenseGroup).toBe('Văn phòng phẩm');
    expect(secondPass.draft.beneficiaryUnit).toBe('Hành chính');

    // Default draft always assumes employee advance primary
    const def = createDefaultCommonFundChatDraft({
      referenceDateISO: DEMO_REFERENCE_DATE,
      defaultEntityId: 'KNA-HOLDINGS',
    });
    expect(def.operationKind).toBe('personal_advance_expense');
    expect(def.alreadyPaidByEmployee).toBe(true);
  });

  it('2. Writes approved employee advance (Quỹ tạm hết) & direct fund cash (Quỹ còn tiền) to 21-col Google Sheets intact', async () => {
    const mock = createRealisticMockGoogleSheetsServer();
    const workspace = buildWorkspaceForMock(mock);

    // Chị A duyệt đề xuất 1: Quỹ tạm hết -> Chi + Ứng hộ cá nhân
    const advanceRes = await executeCommonFundSheetWrite({
      mode: 'live',
      actor: chiAFundManager,
      workspace,
      accessToken: 'mock-valid-oauth-token',
      payload: {
        idempotencyKey: 'cf-chat-adv-1',
        knaRowId: 'KNA-CP-ADV1',
        businessId: 'exp-chat-adv-1',
        entryCode: 'QCC-ADV1',
        date: '2026-12-18',
        entityId: 'KNA-HOLDINGS',
        txType: 'Chi',
        description: 'Mua giấy in A4 và mực in cho phòng Hành chính',
        expenseGroup: 'Văn phòng phẩm',
        amount: 380_000,
        vendor: 'Trần Minh Quân',
        note: 'Quỹ tạm hết — nhân viên ứng trước',
        paymentSource: 'Ứng hộ cá nhân',
        beneficiaryUnit: 'Hành chính',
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

    expect(advanceRes.ok).toBe(true);
    expect(advanceRes.status).toBe('synced');
    expect(advanceRes.readbackVerified).toBe(true);
    expect(advanceRes.sheetFixedRowId).toBe('Q-000001');
    expect(advanceRes.verifiedDeltas).toEqual({
      fundCashDelta: 0,
      personalAdvanceDelta: 380_000,
      netExpense: 380_000,
    });

    const row8 = mock.commonFundFormulaGrid[7];
    expect(row8[COMMON_FUND_COLUMNS.TX_TYPE]).toBe('Chi');
    expect(row8[COMMON_FUND_COLUMNS.PAYMENT_SOURCE]).toBe('Ứng hộ cá nhân');
    expect(row8[COMMON_FUND_COLUMNS.FIXED_ID]).toBe('Q-000001');
    expect(String(row8[COMMON_FUND_COLUMNS.FUND_TX_CODE]).startsWith('=')).toBe(true);

    // Chị A duyệt đề xuất 2: Quỹ còn tiền -> Chi + Tiền quỹ
    const fundCashRes = await executeCommonFundSheetWrite({
      mode: 'live',
      actor: chiAFundManager,
      workspace,
      accessToken: 'mock-valid-oauth-token',
      payload: {
        idempotencyKey: 'cf-chat-fund-2',
        knaRowId: 'KNA-CP-FUND2',
        businessId: 'exp-chat-fund-2',
        entryCode: 'QCC-FUND2',
        date: '2026-12-19',
        entityId: 'KNA-HOLDINGS',
        txType: 'Chi',
        description: 'Tiếp khách đối tác chiều thứ 6',
        expenseGroup: 'Tiếp khách',
        amount: 620_000,
        vendor: 'Nhà hàng Sen',
        note: 'Quỹ còn tiền — chi trực tiếp',
        paymentSource: 'Tiền quỹ',
        beneficiaryUnit: 'Marketing',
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

    expect(fundCashRes.ok).toBe(true);
    expect(fundCashRes.sheetFixedRowId).toBe('Q-000002');
    expect(fundCashRes.verifiedDeltas).toEqual({
      fundCashDelta: -620_000,
      personalAdvanceDelta: 0,
      netExpense: 620_000,
    });
    const row9 = mock.commonFundFormulaGrid[8];
    expect(row9[COMMON_FUND_COLUMNS.PAYMENT_SOURCE]).toBe('Tiền quỹ');
    expect(mock.forbiddenAppendAttempts).toHaveLength(0);
    expect(mock.protectedColumnOverwriteAttempts).toHaveLength(0);
  });

  it('3. Builds pending reimbursement list from Sheet and processes Chị A 1-tick batch Bù ứng hộ safely', async () => {
    const mock = createRealisticMockGoogleSheetsServer();
    const workspace = buildWorkspaceForMock(mock);

    // 2 nhân viên ứng trước được ghi vào sổ (Q-000001: 380k, Q-000002: 240k)
    const adv1 = await executeCommonFundSheetWrite({
      mode: 'live',
      actor: chiAFundManager,
      workspace,
      accessToken: 'mock-valid-oauth-token',
      payload: {
        idempotencyKey: 'cf-batch-adv-1',
        knaRowId: 'KNA-CP-B1',
        businessId: 'exp-b1',
        entryCode: 'QCC-B1',
        date: '2026-12-18',
        entityId: 'KNA-HOLDINGS',
        txType: 'Chi',
        description: 'Mua giấy in A4',
        expenseGroup: 'Văn phòng phẩm',
        amount: 380_000,
        vendor: 'Trần Minh Quân',
        paymentSource: 'Ứng hộ cá nhân',
        beneficiaryUnit: 'Hành chính',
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
    const adv2 = await executeCommonFundSheetWrite({
      mode: 'live',
      actor: chiAFundManager,
      workspace,
      accessToken: 'mock-valid-oauth-token',
      payload: {
        idempotencyKey: 'cf-batch-adv-2',
        knaRowId: 'KNA-CP-B2',
        businessId: 'exp-b2',
        entryCode: 'QCC-B2',
        date: '2026-12-19',
        entityId: 'KNA-HOLDINGS',
        txType: 'Chi',
        description: 'Chuyển phát nhanh hồ sơ',
        expenseGroup: 'Đi lại',
        amount: 240_000,
        vendor: 'Lê Thu Hà',
        paymentSource: 'Ứng hộ cá nhân',
        beneficiaryUnit: 'Pháp lý',
        voucherStatus: 'Chờ kiểm tra',
        sheetUrl: mock.commonFundSheetUrl,
        tabName: mock.commonFundTabTitle,
      },
      deps: {
        allowLiveWriteOverride: true,
        fetchImpl: mock.fetchImpl,
        syncStore,
        nowISO: '2026-12-19T09:00:00.000Z',
      },
    });
    expect(adv1.sheetFixedRowId).toBe('Q-000001');
    expect(adv2.sheetFixedRowId).toBe('Q-000002');

    // Chuyển dữ liệu Google Sheets thành NineTabFundJournalRow[]
    const readJournalFromMock = (): NineTabFundJournalRow[] => {
      const rows: NineTabFundJournalRow[] = [];
      for (let rowIdx = 7; rowIdx < 15; rowIdx += 1) {
        const vals = mock.commonFundFormulaGrid[rowIdx];
        const txType = String(vals[COMMON_FUND_COLUMNS.TX_TYPE] || '');
        if (!txType) continue;
        rows.push({
          rowNumber: rowIdx + 1,
          date: String(vals[COMMON_FUND_COLUMNS.DATE] || ''),
          fundTxCode: String(vals[COMMON_FUND_COLUMNS.FUND_TX_CODE] || ''),
          txType,
          expenseGroup: String(vals[COMMON_FUND_COLUMNS.EXPENSE_GROUP] || ''),
          amount: Number(vals[COMMON_FUND_COLUMNS.AMOUNT]) || 0,
          fixedId: String(vals[COMMON_FUND_COLUMNS.FIXED_ID] || ''),
          paymentSource: String(vals[COMMON_FUND_COLUMNS.PAYMENT_SOURCE] || ''),
          counterStatementKey: String(vals[COMMON_FUND_COLUMNS.COUNTER_STATEMENT_KEY] || ''),
          beneficiaryUnit: String(vals[COMMON_FUND_COLUMNS.BENEFICIARY_UNIT] || ''),
          originalTxId: String(vals[COMMON_FUND_COLUMNS.ORIGINAL_TX_ID] || ''),
          voucherConfirmed:
            String(vals[COMMON_FUND_COLUMNS.VOUCHER_CONFIRMATION] || '') === 'Đã xác nhận',
          txControl: String(vals[COMMON_FUND_COLUMNS.TX_CONTROL] || ''),
          fundCashDelta: Number(vals[COMMON_FUND_COLUMNS.FUND_CASH_DELTA]) || 0,
          personalAdvanceDelta: Number(vals[COMMON_FUND_COLUMNS.PERSONAL_ADVANCE_DELTA]) || 0,
          netExpense: Number(vals[COMMON_FUND_COLUMNS.NET_EXPENSE]) || 0,
          entityId: 'KNA-HOLDINGS',
          isEligible: true,
        });
      }
      return rows;
    };

    const pendingBefore = buildPendingReimbursementItems({
      fundJournal: readJournalFromMock(),
      actualJournalRecords: [],
      proposals: [],
      entityFilter: 'ALL',
    });
    expect(pendingBefore).toHaveLength(2);
    expect(pendingBefore.map((i) => i.fixedId)).toEqual(['Q-000002', 'Q-000001']);

    // Chặn hoàn vượt số dư còn lại
    const overCheck = validateBatchReimbursementSelection({
      selections: [
        {
          fixedId: 'Q-000001',
          amount: 500_000,
          description: 'Mua giấy in A4',
          employeeOrVendor: 'Trần Minh Quân',
          expenseGroup: 'Văn phòng phẩm',
          beneficiaryUnit: 'Hành chính',
          entityId: 'KNA-HOLDINGS',
        },
      ],
      pendingItems: pendingBefore,
    });
    expect(overCheck.ok).toBe(false);
    if (!overCheck.ok) {
      expect(overCheck.message).toContain('vượt quá');
    }

    // Chị A tick cả 2 khoản và bấm Xác nhận bù ứng hộ
    const selections: BatchReimbursementSelectionItem[] = pendingBefore.map((item) => ({
      fixedId: item.fixedId,
      amount: item.remainingAmount,
      description: item.description,
      employeeOrVendor: item.employeeOrVendor,
      expenseGroup: item.expenseGroup,
      beneficiaryUnit: item.beneficiaryUnit,
      entityId: item.entityId,
    }));
    expect(
      validateBatchReimbursementSelection({ selections, pendingItems: pendingBefore }),
    ).toEqual({ ok: true });

    for (const [idx, sel] of selections.entries()) {
      const res = await executeCommonFundSheetWrite({
        mode: 'live',
        actor: chiAFundManager,
        workspace,
        accessToken: 'mock-valid-oauth-token',
        payload: {
          idempotencyKey: `cf-reimburse-batch-${idx + 1}`,
          knaRowId: `KNA-CP-REIMB-${idx + 1}`,
          businessId: `exp-reimb-${idx + 1}`,
          entryCode: `QCC-REIMB-${idx + 1}`,
          date: '2026-12-20',
          entityId: sel.entityId,
          txType: 'Bù ứng hộ',
          description: `Bù ứng hộ (${sel.employeeOrVendor}): ${sel.description}`,
          expenseGroup: sel.expenseGroup,
          amount: sel.amount,
          vendor: sel.employeeOrVendor,
          paymentSource: 'Tiền quỹ',
          beneficiaryUnit: sel.beneficiaryUnit,
          originalTxId: sel.fixedId,
          voucherStatus: 'Chờ kiểm tra',
          sheetUrl: mock.commonFundSheetUrl,
          tabName: mock.commonFundTabTitle,
        },
        deps: {
          allowLiveWriteOverride: true,
          fetchImpl: mock.fetchImpl,
          syncStore,
          nowISO: '2026-12-20T10:00:00.000Z',
        },
      });
      expect(res.ok).toBe(true);
      expect(res.readbackVerified).toBe(true);
    }

    // Kiểm tra cột P sau khi hoàn ứng
    const row10 = mock.commonFundFormulaGrid[9];
    const row11 = mock.commonFundFormulaGrid[10];
    expect(row10[COMMON_FUND_COLUMNS.TX_TYPE]).toBe('Bù ứng hộ');
    expect(row10[COMMON_FUND_COLUMNS.PAYMENT_SOURCE]).toBe('Tiền quỹ');
    expect(row10[COMMON_FUND_COLUMNS.ORIGINAL_TX_ID]).toBe('Q-000002');
    expect(row11[COMMON_FUND_COLUMNS.ORIGINAL_TX_ID]).toBe('Q-000001');

    // Danh sách chờ hoàn ứng phải về rỗng (remaining = 0)
    const pendingAfter = buildPendingReimbursementItems({
      fundJournal: readJournalFromMock(),
      actualJournalRecords: [],
      proposals: [],
      entityFilter: 'ALL',
    });
    expect(pendingAfter).toHaveLength(0);
  });

  it('4. Falls back cleanly to rules when GEMINI_API_KEY is absent and preserves RBAC isolation', async () => {
    const prevKey = process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_API_KEY;
    try {
      const hybrid = await parseCommonFundChatWithGeminiHybrid({
        message: 'Em trả trước 150k tiền gửi xe + ship hồ sơ cho Pháp lý',
        referenceDateISO: DEMO_REFERENCE_DATE,
        defaultEntityId: 'KNA-HOLDINGS',
        entities: DEMO_WORKSPACE.entities,
      });
      expect(hybrid.source).toBe('rules');
      expect(hybrid.draft.amount).toBe(150_000);
      expect(hybrid.draft.expenseGroup).toBe('Đi lại');
      expect(hybrid.draft.beneficiaryUnit).toBe('Pháp lý');
      expect(hybrid.draft.operationKind).toBe('personal_advance_expense');
    } finally {
      if (prevKey !== undefined) {
        process.env.GEMINI_API_KEY = prevKey;
      }
    }

    // Nhân viên thường được phép đề xuất chat nhưng KHÔNG được xem sổ hay duyệt quỹ
    const empIso = resolveMemberDataIsolation(regularEmployee);
    expect(empIso.canProposeCommonFund).toBe(true);
    expect(empIso.canApproveCommonFund).toBe(false);
    expect(empIso.canReadCommonFund).toBe(false);
    // Không phá vỡ hợp đồng evaluateMemberTabAccess cũ
    expect(evaluateMemberTabAccess(regularEmployee, 'common_fund').locked).toBe(true);

    // Chị A (FUND_MANAGER) có đầy đủ quyền duyệt, ghi, bù ứng hộ
    const chiAIso = resolveMemberDataIsolation(chiAFundManager);
    expect(chiAIso.canProposeCommonFund).toBe(true);
    expect(chiAIso.canApproveCommonFund).toBe(true);
    expect(chiAIso.canWriteCommonFund).toBe(true);
  });
});
