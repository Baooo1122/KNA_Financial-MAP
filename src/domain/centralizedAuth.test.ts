import { describe, expect, it } from 'vitest';
import {
  buildCopiedPermissionsPatch,
  buildPermissionsFromTabMatrix,
  EMPLOYEE_ACTIVATION_CODE,
  extractTabMatrixFromMember,
  formatMemberLastLoginLabel,
  generateHighEntropyBootstrapPassword,
  isOnboardingActivationCode,
  isProductionHostname,
  isSessionRevokedByTimestamp,
  MEMBER_ROLE_TEMPLATES,
  shouldHideLoginDemoButton,
  TAB_ENTRY_MATRIX_ROWS,
  validatePersonalPassword,
} from './centralizedAuth.ts';
import type { WorkspaceMemberRecord } from './iamV22.ts';
import { evaluateEffectivePermissions } from './iamV22.ts';

function makeMember(overrides: Partial<WorkspaceMemberRecord> = {}): WorkspaceMemberRecord {
  return {
    uid: 'user-test-1',
    workspaceId: 'kna-main',
    email: 'nguyenthia@gmail.com',
    displayName: 'Nguyễn Thị A',
    department: 'Hành chính',
    title: 'Nhân viên hành chính',
    roles: ['FUND_MANAGER'],
    entityScopes: [],
    allEntitiesAllowed: true,
    departmentScopes: [],
    explicitAllows: [],
    explicitDenies: [],
    canExportData: false,
    approvalLimitVnd: null,
    status: 'ACTIVE',
    updatedAt: '2026-12-28T00:00:00.000Z',
    ...overrides,
  };
}

describe('Centralized Account Management domain invariants', () => {
  it('hides login Demo button on official Production domains and keeps it on local/preview hosts', () => {
    expect(isProductionHostname('www.k-capital.vn')).toBe(true);
    expect(isProductionHostname('k-capital.vn')).toBe(true);
    expect(isProductionHostname('https://www.k-capital.vn/login')).toBe(true);
    expect(shouldHideLoginDemoButton('www.k-capital.vn')).toBe(true);
    expect(shouldHideLoginDemoButton('k-capital.vn')).toBe(true);

    expect(isProductionHostname('localhost')).toBe(false);
    expect(isProductionHostname('127.0.0.1')).toBe(false);
    expect(shouldHideLoginDemoButton('localhost')).toBe(false);
  });

  it('recognizes 11223344 strictly as an onboarding activation trigger and rejects it as a personal password', () => {
    expect(isOnboardingActivationCode(EMPLOYEE_ACTIVATION_CODE)).toBe(true);
    expect(isOnboardingActivationCode('  11223344  ')).toBe(true);
    expect(isOnboardingActivationCode('MyStrongPass123')).toBe(false);

    expect(validatePersonalPassword('11223344', '11223344').ok).toBe(false);
    expect(validatePersonalPassword('abc123', 'abc123').ok).toBe(false);
    expect(validatePersonalPassword('KnaFinance2026!', 'KnaFinance2027!').ok).toBe(false);
    expect(validatePersonalPassword('KnaFinance2026!', 'KnaFinance2026!').ok).toBe(true);
  });

  it('generates high-entropy bootstrap passwords distinct from 11223344', () => {
    const p1 = generateHighEntropyBootstrapPassword();
    const p2 = generateHighEntropyBootstrapPassword();
    expect(p1.length).toBeGreaterThanOrEqual(20);
    expect(p1).not.toBe(EMPLOYEE_ACTIVATION_CODE);
    expect(p1).not.toBe(p2);
  });

  it('enforces the 12-tab Access x Entry matrix rules (read-only dashboard/reports, always-on workspace, locked admin)', () => {
    expect(TAB_ENTRY_MATRIX_ROWS.length).toBe(12);

    const built = buildPermissionsFromTabMatrix({
      roles: ['FUND_MANAGER'],
      accessTabs: ['dashboard', 'reports', 'admin'],
      entryTabs: ['dashboard', 'reports', 'common_fund', 'admin'],
      canExportData: false,
    });

    expect(built.allowedTabs.includes('admin')).toBe(false);
    expect(built.editableTabs.includes('admin')).toBe(false);
    expect(built.allowedTabs.includes('workspace')).toBe(true);
    expect(built.editableTabs.includes('workspace')).toBe(true);
    expect(built.allowedTabs.includes('common_fund')).toBe(true);
    expect(built.editableTabs.includes('common_fund')).toBe(true);
    expect(built.allowedTabs.includes('dashboard')).toBe(true);
    expect(built.editableTabs.includes('dashboard')).toBe(false);
    expect(built.allowedTabs.includes('reports')).toBe(true);
    expect(built.editableTabs.includes('reports')).toBe(false);

    const member = makeMember({
      roles: ['FUND_MANAGER'],
      ...buildPermissionsFromTabMatrix({
        roles: ['FUND_MANAGER'],
        accessTabs: ['common_fund'],
        entryTabs: ['common_fund'],
      }),
    });
    const eff = evaluateEffectivePermissions(member);
    expect(eff.allowedMap.common_fund?.includes('create')).toBe(true);
    expect(eff.allowedMap.common_fund?.includes('approve')).toBe(true);
    expect(eff.allowedMap.bank_transactions?.includes('view') ?? false).toBe(false);
    expect(eff.allowedMap.contracts?.includes('view') ?? false).toBe(false);
  });

  it('strips ROOT_ADMIN, ADMINISTRATOR, and admin tab when copying permissions from Root Admin', () => {
    const rootAdmin = makeMember({
      uid: 'root-uid',
      email: 'baophamgia.work@gmail.com',
      roles: ['ROOT_ADMIN', 'ADMINISTRATOR'],
      allowedTabs: TAB_ENTRY_MATRIX_ROWS.map((r) => r.tabId),
      editableTabs: TAB_ENTRY_MATRIX_ROWS.filter((r) => r.supportsEntry).map((r) => r.tabId),
      canExportData: true,
    });

    const patch = buildCopiedPermissionsPatch(rootAdmin);
    expect(patch.roles.includes('ROOT_ADMIN')).toBe(false);
    expect(patch.roles.includes('ADMINISTRATOR')).toBe(false);
    expect(patch.allowedTabs?.includes('admin')).toBe(false);
    expect(patch.editableTabs?.includes('admin')).toBe(false);
    expect(patch.allowedTabs?.includes('workspace')).toBe(true);
  });

  it('round-trips extracted tab matrix accurately', () => {
    const tpl = MEMBER_ROLE_TEMPLATES.find((t) => t.id === 'fund_manager')!;
    const built = buildPermissionsFromTabMatrix({
      roles: tpl.roles,
      accessTabs: tpl.defaultAccessTabs,
      entryTabs: tpl.defaultEntryTabs,
      canExportData: tpl.defaultCanExport,
    });
    const member = makeMember({ ...built });
    const extracted = extractTabMatrixFromMember(member);
    expect(extracted.accessTabs).toEqual(['common_fund', 'workspace']);
    expect(extracted.entryTabs).toEqual(['common_fund', 'workspace']);
  });

  it('detects revoked sessions via sessionRevokedAfterMs timestamp comparison', () => {
    expect(isSessionRevokedByTimestamp(1_700_000_000_000, 1_700_000_500_000)).toBe(true);
    expect(isSessionRevokedByTimestamp(1_700_000_600_000, 1_700_000_500_000)).toBe(false);
    expect(isSessionRevokedByTimestamp(1_700_000_000_000, 0)).toBe(false);
    expect(isSessionRevokedByTimestamp(null, 1_700_000_500_000)).toBe(false);
  });

  it('formats last login labels cleanly as Hôm nay, Hôm qua, DD/MM/YYYY, or Chưa đăng nhập', () => {
    const now = new Date('2026-12-28T10:00:00+07:00');
    expect(formatMemberLastLoginLabel(null, now)).toBe('Chưa đăng nhập');
    expect(formatMemberLastLoginLabel(undefined, now)).toBe('Chưa đăng nhập');
    expect(formatMemberLastLoginLabel('2026-12-28T08:30:00+07:00', now)).toBe('Hôm nay');
    expect(formatMemberLastLoginLabel('2026-12-27T17:15:00+07:00', now)).toBe('Hôm qua');
    expect(formatMemberLastLoginLabel('2026-12-25T09:00:00+07:00', now)).toBe('25/12/2026');
  });
});
