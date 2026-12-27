import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { DEMO_WORKSPACE } from './demoData';
import {
  IAM_ROLE_DEFINITIONS,
  ROOT_ADMIN_EMAIL,
  type WorkspaceMemberRecord,
} from './iamV22';
import {
  SIDEBAR_GROUP_DEFINITIONS,
  SIDEBAR_TAB_DEFINITIONS,
  TAB_GRANULAR_ACTIONS,
  applyTabCheckboxChange,
  evaluateMemberTabAccess,
  resolveEffectiveAllowedTabs,
  resolveMemberDataIsolation,
} from './tabAccessControl';
import {
  filterNineTabBundleByMemberScope,
  hasServerCommonFundReadAccess,
  hasServerCustomerReceiptsReadAccess,
  hasServerInvestmentReadAccess,
} from '../server/authMiddleware';
import {
  createEmptyNineTabBundle,
  type NineTabReadOnlyBundle,
} from './financialOverview';
import {
  applyProtectedColumnMask,
  buildProtectedAndFormulaColumnMask,
  executeCommonFundSheetWrite,
  executeInvestmentSheetWrite,
  getSheetWriteStatusByIdempotencyKey,
  resetSheetsWriteServiceStateForTests,
  sanitizeCellTextForSheet,
} from '../server/sheetsWriteService';

function makeMember(overrides: Partial<WorkspaceMemberRecord>): WorkspaceMemberRecord {
  return {
    uid: 'uid-member-01',
    workspaceId: 'kna-main',
    email: 'member@knagroup.vn',
    displayName: 'Thành viên KNA',
    roles: ['VIEWER'],
    entityScopes: ['KNA'],
    allEntitiesAllowed: true,
    departmentScopes: [],
    explicitAllows: [],
    explicitDenies: [],
    canExportData: false,
    approvalLimitVnd: null,
    status: 'ACTIVE',
    updatedAt: '2026-04-20T09:00:00.000Z',
    ...overrides,
  };
}

const ROOT_ADMIN_MEMBER = makeMember({
  uid: 'uid-root',
  email: ROOT_ADMIN_EMAIL,
  displayName: 'Phạm Gia Bảo (Root Admin / CFO)',
  roles: ['ROOT_ADMIN'],
  allEntitiesAllowed: true,
  canExportData: true,
});

const CEO_MEMBER = makeMember({
  uid: 'uid-ceo',
  email: 'ceo@knagroup.vn',
  displayName: 'Giám đốc Điều hành (CEO)',
  roles: ['EXECUTIVE'],
  allEntitiesAllowed: true,
  canExportData: true,
});

const FUND_MANAGER_MEMBER = makeMember({
  uid: 'uid-fund',
  email: 'quychung@knagroup.vn',
  displayName: 'Quản lý Quỹ chung',
  roles: ['FUND_MANAGER'],
  entityScopes: ['KNA', 'LAW', 'IP'],
  allEntitiesAllowed: true,
  allowedModules: ['common_fund'],
});

const INVESTMENT_MEMBER = makeMember({
  uid: 'uid-inv',
  email: 'dautu@knagroup.vn',
  displayName: 'Chuyên viên Đầu tư P03',
  roles: ['VIEWER'],
  entityScopes: ['KNA', 'INVEST'],
  allEntitiesAllowed: false,
  allowedTabs: ['investments', 'workspace'],
  explicitAllows: [
    { module: 'investment_portfolio', action: 'view' },
    { module: 'investment_portfolio', action: 'create' },
  ],
});

describe('V3.0 Part 1 — 3-Group Sidebar & Identity Structure', () => {
  it('defines exactly 3 sidebar groups in the mandated order', () => {
    expect(SIDEBAR_GROUP_DEFINITIONS.map((g) => g.labelVi)).toEqual([
      'ĐIỀU HÀNH',
      'VẬN HÀNH',
      'CÁ NHÂN & HỆ THỐNG',
    ]);
  });

  it('defines exactly 12 sidebar tabs with Quỹ chung separated and Phản hồi moved inside Cá nhân', () => {
    const byGroup = (groupId: string) =>
      SIDEBAR_TAB_DEFINITIONS.filter((t) => t.group === groupId).map((t) => ({
        id: t.id,
        labelVi: t.labelVi,
      }));

    expect(byGroup('executive')).toEqual([
      { id: 'dashboard', labelVi: 'Tổng quan tài chính' },
      { id: 'reports', labelVi: 'Báo cáo quản trị' },
      { id: 'forecast', labelVi: 'Dự báo dòng tiền' },
      { id: 'investments', labelVi: 'Đầu tư tài chính' },
    ]);

    expect(byGroup('operations')).toEqual([
      { id: 'archive', labelVi: 'Sổ sách & Đối chiếu' },
      { id: 'common_fund', labelVi: 'Quỹ chung' },
      { id: 'project_control', labelVi: 'Tiến độ & Dòng tiền' },
      { id: 'my_projects', labelVi: 'Hợp đồng tôi phụ trách' },
      { id: 'my_tasks', labelVi: 'Công việc của tôi' },
    ]);

    expect(byGroup('personal_system')).toEqual([
      { id: 'approvals', labelVi: 'Phê duyệt' },
      { id: 'workspace', labelVi: 'Cá nhân' },
      { id: 'admin', labelVi: 'Quản trị hệ thống' },
    ]);

    // Phản hồi không còn là tab cấp 1 trên sidebar
    expect(SIDEBAR_TAB_DEFINITIONS.find((t) => (t.id as string) === 'feedback')).toBeUndefined();
    expect(SIDEBAR_TAB_DEFINITIONS).toHaveLength(12);
  });

  it('unifies Root Admin, Administrator, and CFO under baophamgia.work@gmail.com and separates CEO', () => {
    expect(ROOT_ADMIN_EMAIL).toBe('baophamgia.work@gmail.com');
    expect(IAM_ROLE_DEFINITIONS.ROOT_ADMIN.nameVi).toContain('CFO');
    expect(IAM_ROLE_DEFINITIONS.EXECUTIVE.nameVi).toContain('CEO');
    expect(IAM_ROLE_DEFINITIONS.FUND_MANAGER.defaultLandingTab).toBe('common_fund');

    // Root Admin mở toàn bộ 12 tab
    const rootTabs = resolveEffectiveAllowedTabs(ROOT_ADMIN_MEMBER);
    expect(rootTabs).toHaveLength(12);

    // CEO xem điều hành, không vào Quản trị hệ thống mặc định
    expect(evaluateMemberTabAccess(CEO_MEMBER, 'dashboard').allowed).toBe(true);
    expect(evaluateMemberTabAccess(CEO_MEMBER, 'reports').allowed).toBe(true);
    expect(evaluateMemberTabAccess(CEO_MEMBER, 'admin').locked).toBe(true);
  });
});

describe('V3.0 Part 1 — Checkbox-Per-Tab RBAC & Granular Actions', () => {
  it('supports all 6 expandable granular actions (Xem, Nhập, Sửa, Duyệt, Đối soát, Xuất dữ liệu)', () => {
    expect(TAB_GRANULAR_ACTIONS.map((a) => a.labelVi)).toEqual([
      'Xem',
      'Nhập',
      'Sửa',
      'Duyệt',
      'Đối soát',
      'Xuất dữ liệu',
    ]);
  });

  it('grants and revokes sidebar tabs cleanly via applyTabCheckboxChange', () => {
    const viewer = makeMember({
      uid: 'uid-viewer',
      email: 'viewer@knagroup.vn',
      roles: ['VIEWER'],
      allowedTabs: ['workspace'],
    });

    expect(evaluateMemberTabAccess(viewer, 'common_fund').locked).toBe(true);
    expect(evaluateMemberTabAccess(viewer, 'investments').locked).toBe(true);

    // Admin tick cấp quyền tab Quỹ chung với quyền Xem + Nhập
    const afterGrant = applyTabCheckboxChange({
      member: viewer,
      tabId: 'common_fund',
      granted: true,
      granularActions: ['view', 'create'],
    });

    const grantedMember: WorkspaceMemberRecord = {
      ...viewer,
      allowedTabs: afterGrant.allowedTabs,
      allowedModules: afterGrant.allowedModules,
      explicitAllows: afterGrant.explicitAllows,
      explicitDenies: afterGrant.explicitDenies,
      canExportData: afterGrant.canExportData,
    };

    expect(evaluateMemberTabAccess(grantedMember, 'common_fund').allowed).toBe(true);
    expect(evaluateMemberTabAccess(grantedMember, 'archive').locked).toBe(true);
    expect(resolveMemberDataIsolation(grantedMember).canReadCommonFund).toBe(true);
    expect(resolveMemberDataIsolation(grantedMember).canWriteCommonFund).toBe(true);
    expect(resolveMemberDataIsolation(grantedMember).canReadContractsAndReceipts).toBe(false);

    // Admin bỏ tick thu hồi tab Quỹ chung
    const afterRevoke = applyTabCheckboxChange({
      member: grantedMember,
      tabId: 'common_fund',
      granted: false,
    });

    const revokedMember: WorkspaceMemberRecord = {
      ...grantedMember,
      allowedTabs: afterRevoke.allowedTabs,
      allowedModules: afterRevoke.allowedModules,
      explicitAllows: afterRevoke.explicitAllows,
      explicitDenies: afterRevoke.explicitDenies,
      canExportData: afterRevoke.canExportData,
    };

    expect(evaluateMemberTabAccess(revokedMember, 'common_fund').locked).toBe(true);
    expect(resolveMemberDataIsolation(revokedMember).canReadCommonFund).toBe(false);
  });
});

describe('V3.0 Part 1 — Critical Security Fix: FUND_MANAGER Zero Leak Across All 4 Layers', () => {
  it('Layer 1 (UI Tab Access): unlocks Quỹ chung but locks Sổ sách & Đối chiếu, Đầu tư, Quản trị', () => {
    expect(evaluateMemberTabAccess(FUND_MANAGER_MEMBER, 'common_fund').allowed).toBe(true);
    expect(evaluateMemberTabAccess(FUND_MANAGER_MEMBER, 'workspace').allowed).toBe(true);
    expect(evaluateMemberTabAccess(FUND_MANAGER_MEMBER, 'archive').locked).toBe(true);
    expect(evaluateMemberTabAccess(FUND_MANAGER_MEMBER, 'investments').locked).toBe(true);
    expect(evaluateMemberTabAccess(FUND_MANAGER_MEMBER, 'dashboard').locked).toBe(true);
    expect(evaluateMemberTabAccess(FUND_MANAGER_MEMBER, 'admin').locked).toBe(true);
  });

  it('Layer 2 (Client Data Isolation): allows ONLY common fund, blocks customer receipts, contracts, banks, investments', () => {
    const iso = resolveMemberDataIsolation(FUND_MANAGER_MEMBER);
    expect(iso.isActive).toBe(true);
    expect(iso.canReadCommonFund).toBe(true);
    expect(iso.canWriteCommonFund).toBe(true);
    expect(iso.canReadContractsAndReceipts).toBe(false);
    expect(iso.canReadBankLedgers).toBe(false);
    expect(iso.canReadOperatingExpenses).toBe(false);
    expect(iso.canReadInvestments).toBe(false);
    expect(iso.canReadExecutiveAndReports).toBe(false);
    expect(iso.canManageSystem).toBe(false);
  });

  it('Layer 3 (Server API): denies customer receipt read access and strips receipts/contracts/banks from 9-tab bundle', () => {
    expect(hasServerCustomerReceiptsReadAccess(FUND_MANAGER_MEMBER)).toBe(false);
    expect(hasServerCommonFundReadAccess(FUND_MANAGER_MEMBER)).toBe(true);
    expect(hasServerInvestmentReadAccess(FUND_MANAGER_MEMBER)).toBe(false);

    expect(hasServerCustomerReceiptsReadAccess(ROOT_ADMIN_MEMBER)).toBe(true);
    expect(hasServerInvestmentReadAccess(INVESTMENT_MEMBER)).toBe(true);
    expect(hasServerCustomerReceiptsReadAccess(INVESTMENT_MEMBER)).toBe(false);

    const mockBundle: NineTabReadOnlyBundle = {
      ...createEmptyNineTabBundle(),
      fetchedAt: '2026-12-15T09:00:00.000Z',
      contracts: [
        {
          rowNumber: 8,
          contractCode: 'HD-2026-001',
          customerCode: 'KH-01',
          customerName: 'Khách hàng A',
          entityId: 'KNA',
          contractType: 'recurring',
          owner: 'Nguyễn A',
          collectionOwner: 'Nguyễn A',
          department: 'Tư vấn',
          serviceGroup: 'Pháp lý',
          contractValue: 500_000_000,
          receivedAmount: 200_000_000,
          remainingAmount: 300_000_000,
          status: 'Đang thực hiện',
        } as unknown as NineTabReadOnlyBundle['contracts'][number],
      ],
      receipts: [
        {
          rowNumber: 8,
          receiptDate: '2026-12-10',
          entityId: 'KNA',
          contractCode: 'HD-2026-001',
          installmentCode: 'DOT-1',
          accountCode: 'VCB-KNA',
          statementCode: 'SK-001',
          amount: 200_000_000,
          statementKey: 'VCB-KNA|SK-001',
          txCheck: 'OK',
        } as NineTabReadOnlyBundle['receipts'][number],
      ],
      bankTransactions: [
        {
          rowNumber: 8,
          date: '2026-12-10',
          accountCode: 'VCB-KNA',
          statementCode: 'SK-001',
          direction: 'inflow',
          flowGroup: 'operating',
          amount: 200_000_000,
          entityId: 'KNA',
          statementKey: 'VCB-KNA|SK-001',
          statementCheck: 'OK',
        } as NineTabReadOnlyBundle['bankTransactions'][number],
      ],
      cashBalances: [
        {
          rowNumber: 8,
          monthKey: '2026-12',
          accountCode: 'VCB-KNA',
          entityId: 'KNA',
          currency: 'VND',
          openingBalance: 1_300_000_000,
          closingBalance: 1_500_000_000,
          restrictedCash: 0,
          verifiedAvailableCash: 1_500_000_000,
          reconciliationResult: 'KHOP',
        } as NineTabReadOnlyBundle['cashBalances'][number],
      ],
      fundJournal: [
        {
          rowNumber: 8,
          date: '2026-12-12',
          fundTxCode: 'QCC-001',
          txType: 'Chi',
          expenseGroup: 'Văn phòng phẩm',
          amount: 1_500_000,
          fixedId: '',
          paymentSource: 'Quỹ chung',
          counterStatementKey: '',
          beneficiaryUnit: 'Thiên Long',
        } as NineTabReadOnlyBundle['fundJournal'][number],
      ],
    };

    const filtered = filterNineTabBundleByMemberScope(mockBundle, FUND_MANAGER_MEMBER);
    expect(filtered.receipts).toEqual([]);
    expect(filtered.contracts).toEqual([]);
    expect(filtered.bankTransactions).toEqual([]);
    expect(filtered.cashBalances).toEqual([]);
    expect(filtered.fundJournal).toHaveLength(1);
    expect(filtered.fundJournal[0].beneficiaryUnit).toBe('Thiên Long');
  });

  it('Layer 4 (Firestore Rules Static Audit): excludes common_fund/shared_fund_expenses from hasFinancialReadAccess and isolates expenses', () => {
    const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
    const rules = fs.readFileSync(rulesPath, 'utf8');

    const finFnMatch = rules.match(/function hasFinancialReadAccess\(\)\s*\{[\s\S]*?\n    \}/);
    expect(finFnMatch).not.toBeNull();
    const finFnBody = finFnMatch![0];

    expect(finFnBody).not.toContain("'common_fund'");
    expect(finFnBody).not.toContain("'shared_fund_expenses'");
    expect(finFnBody).not.toContain("'investments_idle_cash'");

    expect(rules).toContain('function hasCommonFundAccess()');
    expect(rules).toContain('function hasInvestmentReadAccess()');
    expect(rules).toContain("hasCommonFundAccess() && resource.data.sourceRole == 'shared_fund'");
    expect(rules).toContain("'allowedTabs'");
    expect(rules).toContain("'requestedTabs'");
    expect(rules).toContain("'sheetWriteStatus'");
  });
});

describe('V3.0 Part 1 — Google Sheets 4 Sources & Server-Side Safe Writeback (7 Controls)', () => {
  beforeEach(() => {
    resetSheetsWriteServiceStateForTests();
  });

  it('sanitizes formula injection payloads (=, +, -, @)', () => {
    expect(sanitizeCellTextForSheet('=HYPERLINK("http://evil")')).toBe('\'=HYPERLINK("http://evil")');
    expect(sanitizeCellTextForSheet('+cmd|calc')).toBe("'+cmd|calc");
    expect(sanitizeCellTextForSheet('-1+1')).toBe("'-1+1");
    expect(sanitizeCellTextForSheet('@SUM(A1:A5)')).toBe("'@SUM(A1:A5)");
    expect(sanitizeCellTextForSheet('Chi mua văn phòng phẩm')).toBe('Chi mua văn phòng phẩm');
  });

  it('preserves formula columns and protectedRanges via column mask', () => {
    const mask = buildProtectedAndFormulaColumnMask({
      protectedRanges: [{ range: { startColumnIndex: 10, endColumnIndex: 12 } }],
      sampleFormulaRow: ['ID', '2026-04-20', 'KNA', '', '', '', '', '=SUM(F2:F10)', '', '', '', ''],
      totalColumns: 12,
    });

    expect(mask.has(7)).toBe(true); // Formula column H
    expect(mask.has(10)).toBe(true); // Protected column K
    expect(mask.has(11)).toBe(true); // Protected column L
    expect(mask.has(0)).toBe(false); // Data column A

    const rawRow = ['KNA-QCC-1', '2026-04-20', 'KNA', 'PC-1', 'VPP', 'NCC', 'Mô tả', 1500000, 'paid', 'Ghi chú', 'user@kna', '2026-04-20T10:00:00Z'];
    const masked = applyProtectedColumnMask(rawRow, mask);
    expect(masked.maskedRow[0]).toBe('KNA-QCC-1');
    expect(masked.maskedRow[7]).toBe('');
    expect(masked.maskedRow[10]).toBe('');
    expect(masked.maskedRow[11]).toBe('');
    expect(masked.skippedColumns).toEqual([7, 10, 11]);
  });

  it('enforces server permissions: FUND_MANAGER can write common_fund, blocked from investment; entity out of scope blocked', async () => {
    const okFund = await executeCommonFundSheetWrite({
      actor: FUND_MANAGER_MEMBER,
      workspace: DEMO_WORKSPACE,
      mode: 'demo',
      payload: {
        idempotencyKey: 'idem-cf-1',
        knaRowId: 'KNA-QCC-TEST-001',
        entryCode: 'QCC-2026-099',
        date: '2026-12-15',
        entityId: 'KNA',
        category: 'Văn phòng phẩm',
        vendor: 'Thiên Long',
        description: 'Mua giấy A4',
        amount: 950_000,
        paymentStatus: 'paid',
      },
    });
    expect(okFund.ok).toBe(true);
    expect(okFund.status).toBe('synced');
    expect(okFund.sandboxMode).toBe(true);
    expect(okFund.readbackVerified).toBe(true);

    const deniedInv = await executeInvestmentSheetWrite({
      actor: FUND_MANAGER_MEMBER,
      workspace: DEMO_WORKSPACE,
      mode: 'demo',
      payload: {
        idempotencyKey: 'idem-inv-denied',
        knaRowId: 'KNA-INV-DENIED-001',
        code: 'INV-2026-099',
        date: '2026-12-15',
        entityId: 'KNA',
        assetClass: 'term_deposit',
        name: 'Tiền gửi 3 tháng',
        institution: 'Vietcombank',
        principalAmount: 500_000_000,
        expectedYieldPct: 5.5,
      },
    });
    expect(deniedInv.ok).toBe(false);
    expect(deniedInv.status).toBe('write_error');
    expect(deniedInv.code).toBe('FORBIDDEN_INVESTMENT_WRITE');

    const deniedEntityScope = await executeInvestmentSheetWrite({
      actor: INVESTMENT_MEMBER,
      workspace: DEMO_WORKSPACE,
      mode: 'demo',
      payload: {
        idempotencyKey: 'idem-inv-entity-denied',
        knaRowId: 'KNA-INV-SCOPE-001',
        code: 'INV-2026-100',
        date: '2026-12-15',
        entityId: 'LAW', // Ngoài phạm vi ['KNA', 'INVEST'] của INVESTMENT_MEMBER
        assetClass: 'bond',
        name: 'Trái phiếu ngoài phạm vi',
        institution: 'TCBS',
        principalAmount: 200_000_000,
        expectedYieldPct: 8.0,
      },
    });
    expect(deniedEntityScope.ok).toBe(false);
    expect(deniedEntityScope.code).toBe('ENTITY_OUT_OF_SCOPE');
  });

  it('blocks writes dated on or before closedThroughDate (period-close lock)', async () => {
    const lockedWorkspace = {
      ...DEMO_WORKSPACE,
      closedThroughDate: '2026-03-31',
      periodUnlockWindow: null,
    };

    const res = await executeCommonFundSheetWrite({
      actor: ROOT_ADMIN_MEMBER,
      workspace: lockedWorkspace,
      mode: 'demo',
      payload: {
        idempotencyKey: 'idem-locked-1',
        knaRowId: 'KNA-QCC-LOCKED-001',
        entryCode: 'QCC-LOCKED',
        date: '2026-03-15',
        entityId: 'KNA',
        category: 'Tiếp khách',
        vendor: 'Nhà hàng ABC',
        description: 'Chi kỳ đã khóa',
        amount: 2_000_000,
        paymentStatus: 'paid',
      },
    });

    expect(res.ok).toBe(false);
    expect(res.code).toBe('PERIOD_LOCKED');
  });

  it('prevents duplicate rows on double-click and supports safe retry after transient error', async () => {
    // 1. Giả lập lỗi mạng lần đầu -> status = 'write_error'
    const firstTry = await executeCommonFundSheetWrite({
      actor: FUND_MANAGER_MEMBER,
      workspace: DEMO_WORKSPACE,
      mode: 'demo',
      payload: {
        idempotencyKey: 'idem-retry-flow',
        knaRowId: 'KNA-QCC-RETRY-001',
        entryCode: 'QCC-RETRY-01',
        date: '2026-12-15',
        entityId: 'KNA',
        category: 'Di chuyển',
        vendor: 'Grab',
        description: 'Đi gặp khách hàng',
        amount: 350_000,
        paymentStatus: 'paid',
      },
      deps: { simulateNetworkErrorOnce: true },
    });
    expect(firstTry.ok).toBe(false);
    expect(firstTry.status).toBe('write_error');
    expect(firstTry.attempts).toBe(1);

    // 2. Bấm "Thử lại" với cùng idempotencyKey & knaRowId -> thành công lần 2
    const retryRes = await executeCommonFundSheetWrite({
      actor: FUND_MANAGER_MEMBER,
      workspace: DEMO_WORKSPACE,
      mode: 'demo',
      payload: {
        idempotencyKey: 'idem-retry-flow',
        knaRowId: 'KNA-QCC-RETRY-001',
        entryCode: 'QCC-RETRY-01',
        date: '2026-12-15',
        entityId: 'KNA',
        category: 'Di chuyển',
        vendor: 'Grab',
        description: 'Đi gặp khách hàng',
        amount: 350_000,
        paymentStatus: 'paid',
      },
    });
    expect(retryRes.ok).toBe(true);
    expect(retryRes.status).toBe('synced');
    expect(retryRes.attempts).toBe(2);
    expect(retryRes.knaRowId).toBe('KNA-QCC-RETRY-001');

    // 3. Bấm đúp thêm lần nữa -> deduplicated = true, cùng updatedRange, không tạo dòng trùng
    const doubleClick = await executeCommonFundSheetWrite({
      actor: FUND_MANAGER_MEMBER,
      workspace: DEMO_WORKSPACE,
      mode: 'demo',
      payload: {
        idempotencyKey: 'idem-retry-flow',
        knaRowId: 'KNA-QCC-RETRY-001',
        entryCode: 'QCC-RETRY-01',
        date: '2026-12-15',
        entityId: 'KNA',
        category: 'Di chuyển',
        vendor: 'Grab',
        description: 'Đi gặp khách hàng',
        amount: 350_000,
        paymentStatus: 'paid',
      },
    });
    expect(doubleClick.ok).toBe(true);
    expect(doubleClick.deduplicated).toBe(true);
    expect(doubleClick.updatedRange).toBe(retryRes.updatedRange);

    const statusLookup = getSheetWriteStatusByIdempotencyKey('idem-retry-flow');
    expect(statusLookup?.status).toBe('synced');
  });

  it('defaults Live write to pending_sync (never touches real Google Sheets) when ALLOW_LIVE_SHEETS_WRITE is disabled', async () => {
    let fetchCalled = 0;
    const mockFetch = (async () => {
      fetchCalled += 1;
      return new Response('{}', { status: 200 });
    }) as unknown as typeof fetch;

    const liveWorkspace = {
      ...DEMO_WORKSPACE,
      driveLinks: {
        ...DEMO_WORKSPACE.driveLinks,
        investment: {
          label: 'KNA_Dau_tu',
          url: 'https://docs.google.com/spreadsheets/d/1TestMockSheetId1234567890/edit',
          fileType: 'spreadsheet' as const,
        },
      },
    };

    const res = await executeInvestmentSheetWrite({
      actor: ROOT_ADMIN_MEMBER,
      workspace: liveWorkspace,
      mode: 'live',
      accessToken: 'mock-oauth-token',
      payload: {
        idempotencyKey: 'idem-live-guard',
        knaRowId: 'KNA-INV-GUARD-001',
        code: 'INV-GUARD-01',
        date: '2026-12-15',
        entityId: 'KNA',
        assetClass: 'term_deposit',
        name: 'Sổ tiết kiệm VCB',
        institution: 'Vietcombank',
        principalAmount: 300_000_000,
        expectedYieldPct: 5.2,
      },
      deps: { fetchImpl: mockFetch, allowLiveWriteOverride: false },
    });

    expect(res.ok).toBe(true);
    expect(res.status).toBe('pending_sync');
    expect(res.code).toBe('LIVE_WRITE_GUARD_ENABLED');
    expect(fetchCalled).toBe(0);
  });

  it('executes full pre-append scan + protected column mask + append + post-write readback verification when Live write is explicitly enabled in mock', async () => {
    const calls: string[] = [];
    const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push(`${init?.method ?? 'GET'} ${url}`);

      // 1. Metadata & protectedRanges
      if (url.includes('fields=')) {
        return new Response(
          JSON.stringify({
            sheets: [
              {
                properties: { title: 'Nhật ký quỹ' },
                protectedRanges: [{ range: { startColumnIndex: 11, endColumnIndex: 12 } }],
              },
            ],
          }),
          { status: 200 },
        );
      }

      // 2. Pre-append scan + sample formula row (valueRenderOption=FORMULA)
      if (url.includes('valueRenderOption=FORMULA')) {
        return new Response(
          JSON.stringify({
            values: [
              ['knaRowId', 'Ngày', 'Pháp nhân', 'Mã', 'Nhóm', 'NCC', 'Nội dung', 'Số tiền', 'Trạng thái', 'Ghi chú', 'Người nhập', 'Audit'],
              ['KNA-OLD', '2026-12-01', 'KNA', 'PC-01', 'VPP', 'A', 'B', 1000, 'paid', '', 'a@b', '=NOW()'],
            ],
          }),
          { status: 200 },
        );
      }

      // 3. Append POST
      if (init?.method === 'POST' && url.includes(':append')) {
        const body = JSON.parse(String(init.body)) as { values: unknown[][] };
        // Verify protected/formula column 11 was masked to ''
        expect(body.values[0][11]).toBe('');
        return new Response(
          JSON.stringify({
            updates: { updatedRange: "'Nhật ký quỹ'!A3:L3" },
          }),
          { status: 200 },
        );
      }

      // 4. Post-write readback verification
      if (url.includes(encodeURIComponent("'Nhật ký quỹ'!A3:L3"))) {
        return new Response(
          JSON.stringify({
            values: [['KNA-QCC-LIVE-001', '2026-12-15', 'KNA', 'QCC-01']],
          }),
          { status: 200 },
        );
      }

      return new Response('{}', { status: 404 });
    }) as unknown as typeof fetch;

    const liveWorkspace = {
      ...DEMO_WORKSPACE,
      driveLinks: {
        ...DEMO_WORKSPACE.driveLinks,
        shared_fund: {
          label: 'KNA_Quy_chi_chung',
          url: 'https://docs.google.com/spreadsheets/d/1TestLiveFundSheet123456789/edit',
          fileType: 'spreadsheet' as const,
        },
      },
    };

    const res = await executeCommonFundSheetWrite({
      actor: FUND_MANAGER_MEMBER,
      workspace: liveWorkspace,
      mode: 'live',
      accessToken: 'mock-oauth-token',
      payload: {
        idempotencyKey: 'idem-live-mock-001',
        knaRowId: 'KNA-QCC-LIVE-001',
        entryCode: 'QCC-01',
        date: '2026-12-15',
        entityId: 'KNA',
        category: 'VPP',
        vendor: 'Thiên Long',
        description: 'Mua mực in',
        amount: 650_000,
        paymentStatus: 'paid',
      },
      deps: { fetchImpl: mockFetch, allowLiveWriteOverride: true },
    });

    expect(res.ok).toBe(true);
    expect(res.status).toBe('synced');
    expect(res.readbackVerified).toBe(true);
    expect(res.sandboxMode).toBe(false);
    expect(res.updatedRange).toBe("'Nhật ký quỹ'!A3:L3");
    expect(res.protectedColumnsSkipped).toContain(11);
    expect(calls.length).toBe(4);
  });
});
