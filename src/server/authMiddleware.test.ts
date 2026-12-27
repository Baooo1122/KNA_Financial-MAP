import { describe, expect, it } from 'vitest';
import {
  authorizeProjectActionServer,
  buildServerScopedContractsForMember,
  filterNineTabBundleByMemberScope,
  hasServerFinancialReadAccess,
} from './authMiddleware.ts';
import { DEMO_CONTRACTS } from '../domain/demoData.ts';
import { buildDemoProjectBundle, buildDemoProjectV22Members } from '../domain/projectDemoData.ts';
import {
  buildDemoV22Members,
  REMOVED_LEGACY_ADMIN_EMAIL,
  type WorkspaceMemberRecord,
} from '../domain/iamV22.ts';
import { createInternalReceiptReconciliationOverride } from '../domain/projectManagement.ts';
import type { NineTabReadOnlyBundle } from '../domain/financialOverview.ts';

function makeMember(overrides: Partial<WorkspaceMemberRecord>): WorkspaceMemberRecord {
  return {
    uid: 'u-test',
    workspaceId: 'kna-main',
    email: 'user@k-capital.vn',
    displayName: 'Test User',
    roles: ['VIEWER'],
    entityScopes: [],
    allEntitiesAllowed: false,
    departmentScopes: [],
    explicitAllows: [],
    explicitDenies: [],
    canExportData: false,
    approvalLimitVnd: null,
    status: 'ACTIVE',
    updatedAt: '2026-12-11T00:00:00Z',
    ...overrides,
  };
}

function makeMinimalNineTabBundle(): NineTabReadOnlyBundle {
  return {
    spreadsheetId: 'demo-sheet',
    syncedAt: '2026-12-11T00:00:00Z',
    sourceMode: 'demo',
    contracts: [
      {
        id: 'ct-004',
        entityId: 'kna-legal',
        contractCode: 'HD-2026-004',
        counterparty: 'Công ty CP Logistics Bắc Nam',
        totalValue: 450_000_000,
      } as any,
    ],
    receipts: [
      {
        id: 'ra-008',
        entityId: 'kna-legal',
        contractCode: 'HD-2026-004',
        amount: 45_000_000,
      } as any,
    ],
    bankTransactions: [
      {
        id: 'tx-015',
        entityId: 'kna-legal',
        date: '2026-12-06',
        amount: 45_000_000,
      } as any,
    ],
    cashBalances: [{ id: 'cb-1', entityId: 'kna-legal', balance: 500_000_000 } as any],
    fixedExpenses: [{ id: 'fe-1', entityId: 'kna-legal', amount: 30_000_000 } as any],
    adHocExpenses: [{ id: 'ae-1', entityId: 'kna-legal', amount: 10_000_000 } as any],
    monthlyBctc: [{ id: 'bctc-1', entityId: 'kna-legal', revenue: 450_000_000 } as any],
    fundJournal: [{ id: 'fj-1', entityId: 'kna-legal', amount: 15_000_000 } as any],
    fundClosings: [{ id: 'fc-1', entityId: 'kna-legal', closingBalance: 120_000_000 } as any],
    tabMeta: {} as any,
    warnings: [],
  } as unknown as NineTabReadOnlyBundle;
}

describe('Second Acceptance Test — Group 3: API Authorization Matrix (All 12 Roles & Account States)', () => {
  const bundle = buildDemoProjectBundle();
  const demoMembers = [...buildDemoV22Members(), ...buildDemoProjectV22Members()];
  const hd004 = DEMO_CONTRACTS.find((c) => c.code === 'HD-2026-004')!;
  const proj004 = bundle.projects.find((p) => p.contractId === hd004.id)!;
  const otherProj = bundle.projects.find((p) => p.id !== proj004.id)!;
  const nineTab = makeMinimalNineTabBundle();

  const rootAdmin = demoMembers.find((m) => m.email === 'baophamgia.work@gmail.com')!;
  const leadNoMoney = demoMembers.find((m) => m.email === 'lead.phaply@k-capital.vn')!;
  const assignee = demoMembers.find((m) => m.email === 'vy.phaply@k-capital.vn')!;

  const dashboardViewerP01 = makeMember({
    uid: 'u-p01',
    email: 'viewer.p01@k-capital.vn',
    roles: ['EXECUTIVE'],
    allEntitiesAllowed: true,
  });

  const sharedFundP02 = makeMember({
    uid: 'u-p02',
    email: 'fund.p02@k-capital.vn',
    roles: ['FUND_MANAGER'],
    allEntitiesAllowed: true,
  });

  const investmentP03 = makeMember({
    uid: 'u-p03',
    email: 'invest.p03@k-capital.vn',
    roles: ['FINANCE_MANAGER'],
    allEntitiesAllowed: true,
    explicitAllows: [
      { module: 'investment_portfolio', action: 'view' },
      { module: 'investment_portfolio', action: 'create' },
      { module: 'investment_portfolio', action: 'edit' },
    ],
  });

  const combinedMultiRole = makeMember({
    uid: leadNoMoney.uid,
    email: leadNoMoney.email,
    roles: ['EXECUTIVE', 'FUND_MANAGER'],
    allEntitiesAllowed: true,
  });

  const lockedUser = makeMember({
    uid: 'u-locked',
    email: 'locked@k-capital.vn',
    roles: ['FINANCE_MANAGER'],
    allEntitiesAllowed: true,
    status: 'SUSPENDED',
  });

  const revokedUser = makeMember({
    uid: 'u-revoked',
    email: 'revoked@k-capital.vn',
    roles: ['EXECUTIVE'],
    allEntitiesAllowed: true,
    status: 'REVOKED',
  });

  const legacyRemovedAdmin = makeMember({
    uid: 'u-legacy-admin',
    email: REMOVED_LEGACY_ADMIN_EMAIL,
    roles: ['ROOT_ADMIN'],
    allEntitiesAllowed: true,
    status: 'ACTIVE',
  });

  it('1. Root Admin has full financial read, cross-project access, and sole reconciliation authority', () => {
    expect(hasServerFinancialReadAccess(rootAdmin)).toBe(true);
    expect(
      authorizeProjectActionServer({
        action: 'APPROVE_COLLECTION_CHANGE',
        actor: rootAdmin,
        project: proj004,
        memberships: bundle.projectMemberships,
      }).ok,
    ).toBe(true);
    expect(
      authorizeProjectActionServer({
        action: 'RECONCILE_RECEIPT_ALLOCATION',
        actor: rootAdmin,
        project: proj004,
        memberships: bundle.projectMemberships,
      }).ok,
    ).toBe(true);
    const recon = createInternalReceiptReconciliationOverride({
      actor: rootAdmin,
      sourceKind: 'receipt_allocation',
      sourceRecordId: 'rcpt-demo-06',
      contract: hd004,
      originalInstallmentCode: 'DOT-99',
      targetInstallmentCode: 'DOT-1',
      reconciledAmount: 45_000_000,
      maxAllocatableAmount: 45_000_000,
      reason: 'Root Admin thực hiện đối soát phân bổ nội bộ hợp lệ.',
    });
    expect(recon.ok).toBe(true);
  });

  it('2–4. P01 Dashboard Viewer, P02 Shared Fund, P03 Investment can read scoped finance APIs but CANNOT reconcile or approve project schedules', () => {
    for (const actor of [dashboardViewerP01, sharedFundP02, investmentP03]) {
      expect(hasServerFinancialReadAccess(actor)).toBe(true);
      expect(
        authorizeProjectActionServer({
          action: 'APPROVE_COLLECTION_CHANGE',
          actor,
          project: proj004,
          memberships: bundle.projectMemberships,
        }).ok,
      ).toBe(false);
      expect(
        authorizeProjectActionServer({
          action: 'RECONCILE_RECEIPT_ALLOCATION',
          actor,
          project: proj004,
          memberships: bundle.projectMemberships,
        }).ok,
      ).toBe(false);
      expect(
        createInternalReceiptReconciliationOverride({
          actor,
          sourceKind: 'receipt_allocation',
          sourceRecordId: 'rcpt-demo-06',
          contract: hd004,
          originalInstallmentCode: 'DOT-99',
          targetInstallmentCode: 'DOT-1',
          reconciledAmount: 45_000_000,
          maxAllocatableAmount: 45_000_000,
          reason: 'Người dùng không phải Root Admin thử đối soát.',
        }).ok,
      ).toBe(false);
    }
  });

  it('5–6. Project Lead WITH vs WITHOUT money permission: scoped contract values match exact membership flag; NO financial-overview access for P04-only Lead', () => {
    // Lead WITHOUT money view
    expect(hasServerFinancialReadAccess(leadNoMoney)).toBe(false);
    const scopedNoMoney = buildServerScopedContractsForMember({
      member: leadNoMoney,
      contracts: DEMO_CONTRACTS,
      projects: bundle.projects,
      memberships: bundle.projectMemberships,
    });
    const leadRowNoMoney = scopedNoMoney.find((c) => c.code === 'HD-2026-004');
    expect(leadRowNoMoney).toBeDefined();
    expect(leadRowNoMoney!.totalValue).toBeNull();
    expect(leadRowNoMoney!.installments.every((i) => i.expectedAmount === null)).toBe(true);
    // Cannot update collection date on unassigned project
    expect(
      authorizeProjectActionServer({
        action: 'UPDATE_COLLECTION_DATE',
        actor: leadNoMoney,
        project: otherProj,
        memberships: bundle.projectMemberships,
      }).ok,
    ).toBe(false);

    // Lead WITH money view
    const membershipsWithMoney = bundle.projectMemberships.map((m) =>
      m.projectId === proj004.id && m.uid === leadNoMoney.uid
        ? { ...m, canViewContractTotal: true, canViewInstallmentAmounts: true }
        : m,
    );
    const scopedWithMoney = buildServerScopedContractsForMember({
      member: leadNoMoney,
      contracts: DEMO_CONTRACTS,
      projects: bundle.projects,
      memberships: membershipsWithMoney,
    });
    const leadRowWithMoney = scopedWithMoney.find((c) => c.code === 'HD-2026-004');
    expect(leadRowWithMoney).toBeDefined();
    expect(leadRowWithMoney!.totalValue).toBe(450_000_000);
    expect(leadRowWithMoney!.installments[0].expectedAmount).toBe(180_000_000);
  });

  it('7. Project Assignee has ZERO financial read access, ZERO contract amounts, and CANNOT view/edit collection schedule', () => {
    expect(hasServerFinancialReadAccess(assignee)).toBe(false);
    const filtered = filterNineTabBundleByMemberScope(nineTab, assignee);
    expect(filtered.contracts).toHaveLength(0);
    expect(filtered.receipts).toHaveLength(0);
    expect(filtered.bankTransactions).toHaveLength(0);
    expect(filtered.cashBalances).toHaveLength(0);
    expect(
      authorizeProjectActionServer({
        action: 'MANAGE_TASKS',
        actor: assignee,
        project: proj004,
        memberships: bundle.projectMemberships,
      }).ok,
    ).toBe(false);
    expect(
      authorizeProjectActionServer({
        action: 'UPDATE_COLLECTION_DATE',
        actor: assignee,
        project: proj004,
        memberships: bundle.projectMemberships,
      }).ok,
    ).toBe(false);
  });

  it('8. Combined multi-role member (P01 + P02 + P04 Lead) retains financial read AND lead actions, still blocked from Admin reconciliation', () => {
    expect(hasServerFinancialReadAccess(combinedMultiRole)).toBe(true);
    expect(
      authorizeProjectActionServer({
        action: 'UPDATE_COLLECTION_DATE',
        actor: combinedMultiRole,
        project: proj004,
        memberships: bundle.projectMemberships,
      }).ok,
    ).toBe(true);
    expect(
      createInternalReceiptReconciliationOverride({
        actor: combinedMultiRole,
        sourceKind: 'receipt_allocation',
        sourceRecordId: 'ra-008',
        contract: hd004,
        originalInstallmentCode: 'DOT-99',
        targetInstallmentCode: 'DOT-1',
        reconciledAmount: 45_000_000,
        maxAllocatableAmount: 45_000_000,
        reason: 'Multi-role non-admin thử đối soát nội bộ.',
      }).ok,
    ).toBe(false);
  });

  it('9–12. Locked, Revoked, Uninvited (null), and Legacy Removed Admin (anhanknguyen05@gmail.com) are strictly DENIED on all APIs', () => {
    for (const denied of [lockedUser, revokedUser, null, legacyRemovedAdmin]) {
      expect(hasServerFinancialReadAccess(denied)).toBe(false);
      expect(
        authorizeProjectActionServer({
          action: 'MANAGE_TASKS',
          actor: denied,
          project: proj004,
          memberships: bundle.projectMemberships,
        }).ok,
      ).toBe(false);
      expect(
        authorizeProjectActionServer({
          action: 'APPROVE_COLLECTION_CHANGE',
          actor: denied,
          project: proj004,
          memberships: bundle.projectMemberships,
        }).ok,
      ).toBe(false);
      expect(
        authorizeProjectActionServer({
          action: 'RECONCILE_RECEIPT_ALLOCATION',
          actor: denied,
          project: proj004,
          memberships: bundle.projectMemberships,
        }).ok,
      ).toBe(false);
      expect(
        createInternalReceiptReconciliationOverride({
          actor: denied as any,
          sourceKind: 'receipt_allocation',
          sourceRecordId: 'ra-008',
          contract: hd004,
          originalInstallmentCode: 'DOT-99',
          targetInstallmentCode: 'DOT-1',
          reconciledAmount: 45_000_000,
          maxAllocatableAmount: 45_000_000,
          reason: 'Tài khoản bị từ chối thử đối soát nội bộ.',
        }).ok,
      ).toBe(false);
    }
  });
});
