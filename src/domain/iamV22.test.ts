import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildDefaultKnaApprovalPolicies,
  buildDemoV22AccessRequests,
  buildDemoV22ApprovalRequests,
  buildDemoV22Members,
  buildDemoV22Notifications,
  evaluateEffectivePermissions,
  filterEntitiesForMember,
  generateOneTimeInviteToken,
  hashInvitationToken,
  hasModuleActionPermission,
  IAM_MODULES,
  isDesignatedRootAdminEmail,
  isLegacyRemovedAdminEmail,
  processApprovalDecision,
  REMOVED_LEGACY_ADMIN_EMAIL,
  resolveMatchingApprovalPolicy,
  reviseApprovalRequestContent,
  ROOT_ADMIN_EMAIL,
  sanitizeAuditPayload,
  validateAccessRequestSubmission,
  validateInvitationAcceptance,
  validateMemberGovernanceAction,
  type AccessRequestRecord,
  type ApprovalPolicyRecord,
  type ApprovalRequestRecord,
  type MemberInvitationRecord,
  type WorkspaceMemberRecord,
} from './iamV22.ts';
import {
  isBootstrapAdminEmail,
  resolveEffectiveSessionAccess,
} from './accessControl.ts';
import {
  BOOTSTRAP_ADMIN_EMAIL,
  BOOTSTRAP_ADMIN_EMAILS,
  DEMO_ALLOWED_EMAILS,
  DEMO_USERS,
  DEMO_WORKSPACE,
} from './demoData.ts';
import { filterNineTabBundleByMemberScope } from '../server/authMiddleware.ts';
import { createEmptyNineTabBundle, type NineTabReadOnlyBundle } from './financialOverview.ts';
import { createApiApp } from '../../server.ts';

function makeMember(overrides: Partial<WorkspaceMemberRecord>): WorkspaceMemberRecord {
  const now = '2026-12-24T08:00:00.000Z';
  return {
    uid: 'uid-test',
    workspaceId: 'kna-main',
    email: 'user@k-capital.vn',
    displayName: 'Test User',
    department: 'KNA Group',
    title: 'Staff',
    status: 'ACTIVE',
    roles: ['VIEWER'],
    entityScopes: [],
    allEntitiesAllowed: true,
    departmentScopes: [],
    explicitAllows: [],
    explicitDenies: [],
    canExportData: false,
    approvalLimitVnd: null,
    joinedAt: now,
    lastLoginAt: now,
    accessExpiresAt: null,
    updatedAt: now,
    ...overrides,
  };
}

function makeSampleNineTabBundle(): NineTabReadOnlyBundle {
  const base = createEmptyNineTabBundle();
  return {
    ...base,
    fetchedAt: '2026-12-24T08:00:00.000Z',
    contracts: [
      {
        rowNumber: 2,
        contractCode: 'HD-KL-01',
        customerCode: 'KH-01',
        customerName: 'Khách hàng A',
        entityId: 'KNA-HOLDINGS',
        contractType: 'recurring',
        owner: 'Chuyên viên A',
        collectionOwner: 'Chuyên viên A',
        department: 'Pháp lý',
        serviceGroup: 'Pháp lý',
        serviceDetail: 'Tư vấn thường xuyên',
        renewalStatus: 'active',
        effectiveDate: '2026-01-10',
        endDate: '2026-12-31',
        totalValue: 200_000_000,
        periodicAmount: 20_000_000,
        billingCycle: 'monthly',
        commitmentPeriods: 10,
        confirmedArRemaining: 100_000_000,
        overdueAr: 0,
        contractStatus: 'active',
        cfoControlStatus: 'ok',
        contractLockKey: 'HD-KL-01',
      },
      {
        rowNumber: 3,
        contractCode: 'HD-KT-01',
        customerCode: 'KH-02',
        customerName: 'Khách hàng B',
        entityId: 'KNA-TRADING',
        contractType: 'project',
        owner: 'Chuyên viên B',
        collectionOwner: 'Chuyên viên B',
        department: 'Thuế',
        serviceGroup: 'Thuế',
        serviceDetail: 'Quyết toán thuế',
        renewalStatus: 'completed',
        effectiveDate: '2026-01-12',
        endDate: '2026-11-30',
        totalValue: 150_000_000,
        periodicAmount: 150_000_000,
        billingCycle: 'one_time',
        commitmentPeriods: 1,
        confirmedArRemaining: 0,
        overdueAr: 0,
        contractStatus: 'completed',
        cfoControlStatus: 'ok',
        contractLockKey: 'HD-KT-01',
      },
    ],
    cashBalances: [
      {
        rowNumber: 2,
        monthKey: '2026-12',
        accountCode: 'TK-KL-01',
        entityId: 'KNA-HOLDINGS',
        currency: 'VND',
        openingBalance: 100_000_000,
        closingBalance: 130_000_000,
        restrictedCash: 0,
        verifiedAvailableCash: 130_000_000,
        reconciliationResult: 'matched',
        confirmedBy: 'Kế toán trưởng',
        confirmedDate: '2026-12-24',
        accountStatus: 'active',
        isReconciled: true,
      },
      {
        rowNumber: 3,
        monthKey: '2026-12',
        accountCode: 'TK-KT-01',
        entityId: 'KNA-TRADING',
        currency: 'VND',
        openingBalance: 200_000_000,
        closingBalance: 240_000_000,
        restrictedCash: 0,
        verifiedAvailableCash: 240_000_000,
        reconciliationResult: 'matched',
        confirmedBy: 'Kế toán trưởng',
        confirmedDate: '2026-12-24',
        accountStatus: 'active',
        isReconciled: true,
      },
    ],
    monthlyBctc: [
      {
        id: 'bctc-2026-11-KNA-HOLDINGS',
        monthKey: '2026-11',
        entityId: 'KNA-HOLDINGS',
        netRevenue: 300_000_000,
        costOfGoodsSold: 100_000_000,
        netProfit: 120_000_000,
        ebit: 150_000_000,
        interestExpense: 5_000_000,
        currentAssets: 600_000_000,
        nonCurrentAssets: 400_000_000,
        currentLiabilities: 200_000_000,
        nonCurrentLiabilities: 100_000_000,
        equity: 700_000_000,
        operatingCashFlow: 140_000_000,
        capex: 0,
        autoCheckStatus: 'Khớp',
      },
    ],
    fundJournal: [
      {
        rowNumber: 2,
        date: '2026-12-20',
        fundTxCode: 'QC-2026-001',
        txType: 'chi',
        expenseGroup: 'Vận hành văn phòng',
        amount: 15_000_000,
        fixedId: '',
        paymentSource: 'Quỹ chung',
        counterStatementKey: '',
        beneficiaryUnit: 'KNA-HOLDINGS',
        originalTxId: '',
        voucherConfirmed: true,
        txControl: 'Hợp lệ',
        fundCashDelta: -15_000_000,
        personalAdvanceDelta: 0,
        netExpense: 15_000_000,
        entityId: 'KNA-HOLDINGS',
        isEligible: true,
      },
    ],
  };
}

function buildActiveTwoStepPolicies(): ApprovalPolicyRecord[] {
  const defaults = buildDefaultKnaApprovalPolicies();
  return defaults.map((p) =>
    p.id === 'pol-fin-budget' || p.id === 'pol-fin-fund-replenish'
      ? {
          ...p,
          minAmount: 0,
          maxAmount: 1_000_000_000,
          thresholdConfigured: true,
          status: 'active' as const,
        }
      : p,
  );
}

describe('KNA Finance Hub V2.2 — 30 Mandatory IAM & Approval Acceptance Tests', () => {
  // TEST 01
  it('Test 01: Tài khoản baophamgia.work@gmail.com là Root Admin duy nhất và có đầy đủ quyền hệ thống', () => {
    expect(ROOT_ADMIN_EMAIL).toBe('baophamgia.work@gmail.com');
    expect(BOOTSTRAP_ADMIN_EMAIL).toBe('baophamgia.work@gmail.com');
    expect(BOOTSTRAP_ADMIN_EMAILS).toEqual(['baophamgia.work@gmail.com']);
    expect(isDesignatedRootAdminEmail('BaoPhamGia.Work@gmail.com')).toBe(true);
    expect(isBootstrapAdminEmail('baophamgia.work@gmail.com')).toBe(true);

    const members = buildDemoV22Members();
    const rootAdmins = members.filter((m) => m.roles.includes('ROOT_ADMIN'));
    expect(rootAdmins).toHaveLength(1);
    expect(rootAdmins[0].email).toBe('baophamgia.work@gmail.com');

    const eff = evaluateEffectivePermissions(rootAdmins[0]);
    expect(eff.isActive).toBe(true);
    expect(eff.allEntitiesAllowed).toBe(true);
    expect(eff.allowedMap.user_management).toContain('manage_roles');
    expect(eff.allowedMap.system_settings).toContain('manage_approval_policies');
  });

  // TEST 02
  it('Test 02: Tài khoản anhanknguyen05@gmail.com không còn bất kỳ đặc quyền Root/Admin/Backup/Fallback nào', () => {
    expect(REMOVED_LEGACY_ADMIN_EMAIL).toBe('anhanknguyen05@gmail.com');
    expect(isLegacyRemovedAdminEmail('AnhanKNguyen05@gmail.com')).toBe(true);
    expect(isDesignatedRootAdminEmail('anhanknguyen05@gmail.com')).toBe(false);
    expect(isBootstrapAdminEmail('anhanknguyen05@gmail.com')).toBe(false);

    expect(DEMO_ALLOWED_EMAILS.some((a) => isLegacyRemovedAdminEmail(a.email))).toBe(false);
    expect(DEMO_USERS.some((u) => isLegacyRemovedAdminEmail(u.email))).toBe(false);
    expect(buildDemoV22Members().some((m) => isLegacyRemovedAdminEmail(m.email))).toBe(false);

    const session = resolveEffectiveSessionAccess({
      authUid: 'uid-old',
      authEmail: 'anhanknguyen05@gmail.com',
      allowRecord: null,
      userProfile: null,
    });
    expect(session.allowed).toBe(false);

    const rules = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
    expect(rules).not.toContain('anhanknguyen05@gmail.com');
  });

  // TEST 03
  it('Test 03: Tài khoản anhanknguyen05@gmail.com không tự động được khôi phục quyền khi khởi tạo lại hệ thống', () => {
    const fresh1 = buildDemoV22Members();
    const fresh2 = buildDemoV22Members();
    expect(fresh1.some((m) => isLegacyRemovedAdminEmail(m.email))).toBe(false);
    expect(fresh2.some((m) => isLegacyRemovedAdminEmail(m.email))).toBe(false);

    const accessAfterRestart = resolveEffectiveSessionAccess({
      authUid: 'uid-legacy-restart',
      authEmail: 'anhanknguyen05@gmail.com',
      allowRecord: null,
      userProfile: {
        uid: 'uid-legacy-restart',
        email: 'anhanknguyen05@gmail.com',
        displayName: 'Old Admin',
        role: 'admin',
        entityScopes: [],
        departmentScopes: [],
        canExportMaster: true,
        active: true,
      },
    });
    expect(accessAfterRestart.allowed).toBe(false);
  });

  // TEST 04
  it('Test 04: Tài khoản Google chưa được cấp quyền (deny-by-default) không thấy dữ liệu và thấy màn hình Yêu cầu quyền truy cập', () => {
    const strangerAccess = resolveEffectiveSessionAccess({
      authUid: 'uid-stranger',
      authEmail: 'stranger@gmail.com',
      allowRecord: null,
      userProfile: null,
    });
    expect(strangerAccess.allowed).toBe(false);

    const gateCode = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/AccessRequestGate.tsx'),
      'utf8',
    );
    expect(gateCode).toContain('Bạn chưa được cấp quyền truy cập KNA Finance Hub.');
    expect(gateCode).toContain('Yêu cầu quyền truy cập');
  });

  // TEST 05
  it('Test 05: Người dùng gửi yêu cầu truy cập, chặn trùng yêu cầu PENDING và chặn tự yêu cầu ROOT_ADMIN/ADMINISTRATOR', () => {
    const existing: AccessRequestRecord[] = [];

    const tryRoot = validateAccessRequestSubmission({
      requesterUid: 'uid-new-1',
      verifiedEmail: 'new1@k-capital.vn',
      emailVerified: true,
      fullName: 'Nhân sự mới',
      department: 'Kế toán',
      title: 'Kế toán viên',
      requestedRole: 'ROOT_ADMIN',
      reason: 'Tôi muốn quyền Root Admin toàn hệ thống',
      existingRequests: existing,
    });
    expect(tryRoot.ok).toBe(false);

    const tryAdmin = validateAccessRequestSubmission({
      requesterUid: 'uid-new-1',
      verifiedEmail: 'new1@k-capital.vn',
      emailVerified: true,
      fullName: 'Nhân sự mới',
      department: 'Kế toán',
      title: 'Kế toán viên',
      requestedRole: 'ADMINISTRATOR',
      reason: 'Tôi muốn quyền Administrator để cấu hình',
      existingRequests: existing,
    });
    expect(tryAdmin.ok).toBe(false);

    const validReq = validateAccessRequestSubmission({
      requesterUid: 'uid-new-1',
      verifiedEmail: 'new1@k-capital.vn',
      emailVerified: true,
      fullName: 'Nhân sự mới',
      department: 'Kế toán',
      title: 'Kế toán viên',
      requestedRole: 'ACCOUNTANT',
      reason: 'Phụ trách đối chiếu công nợ và chi phí pháp nhân K-Tax',
      existingRequests: existing,
    });
    expect(validReq.ok).toBe(true);

    existing.push({
      id: 'acc-1',
      displayCode: 'ACC-2026-0001',
      workspaceId: 'kna-main',
      requesterUid: 'uid-new-1',
      verifiedEmail: 'new1@k-capital.vn',
      fullName: 'Nhân sự mới',
      department: 'Kế toán',
      title: 'Kế toán viên',
      requestedRole: 'ACCOUNTANT',
      requestedEntityScopes: ['KNA-TRADING'],
      requestedModules: [],
      reason: 'Phụ trách đối chiếu công nợ và chi phí pháp nhân K-Tax',
      status: 'PENDING',
      submittedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    const dup = validateAccessRequestSubmission({
      requesterUid: 'uid-new-1',
      verifiedEmail: 'new1@k-capital.vn',
      emailVerified: true,
      fullName: 'Nhân sự mới',
      department: 'Kế toán',
      title: 'Kế toán viên',
      requestedRole: 'ACCOUNTANT',
      reason: 'Gửi lại yêu cầu lần 2 trong khi đang chờ duyệt',
      existingRequests: existing,
    });
    expect(dup.ok).toBe(false);
  });

  // TEST 06
  it('Test 06: Admin tạo lời mời token một lần (băm SHA-256), đúng email được chấp nhận, sai email bị chặn', () => {
    const rawToken = generateOneTimeInviteToken();
    const tokenHash = hashInvitationToken(rawToken);
    expect(tokenHash).not.toBe(rawToken);
    expect(tokenHash).toMatch(/^[0-9a-f]{64}$/);

    const inv: MemberInvitationRecord = {
      id: 'inv-test-06',
      workspaceId: 'kna-main',
      email: 'invited@k-capital.vn',
      fullName: 'Invited User',
      department: 'Tài chính',
      title: 'Chuyên viên',
      roles: ['VIEWER'],
      entityScopes: ['KNA-HOLDINGS'],
      allEntitiesAllowed: false,
      allowedModules: [],
      canExportData: false,
      tokenHash,
      ttlHours: 72,
      status: 'pending',
      expiresAt: new Date(Date.now() + 72 * 3600 * 1000).toISOString(),
      invitedByUid: 'demo-admin',
      invitedByEmail: ROOT_ADMIN_EMAIL,
      emailDeliveryStatus: 'not_configured_copy_link',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    const wrongEmail = validateInvitationAcceptance({
      invitation: inv,
      rawToken,
      callerUid: 'uid-other',
      callerEmail: 'other@k-capital.vn',
      emailVerified: true,
    });
    expect(wrongEmail.ok).toBe(false);

    const rightEmail = validateInvitationAcceptance({
      invitation: inv,
      rawToken,
      callerUid: 'uid-invited',
      callerEmail: 'INVITED@k-capital.vn',
      emailVerified: true,
    });
    expect(rightEmail.ok).toBe(true);
  });

  // TEST 07
  it('Test 07: Lời mời hết hạn, bị thu hồi hoặc đã sử dụng không thể kích hoạt lại', () => {
    const rawToken = generateOneTimeInviteToken();
    const tokenHash = hashInvitationToken(rawToken);
    const baseInv: MemberInvitationRecord = {
      id: 'inv-test-07',
      workspaceId: 'kna-main',
      email: 'invited@k-capital.vn',
      fullName: 'Invited',
      department: 'KNA',
      title: 'Staff',
      roles: ['VIEWER'],
      entityScopes: [],
      allEntitiesAllowed: true,
      allowedModules: [],
      canExportData: false,
      tokenHash,
      ttlHours: 72,
      status: 'pending',
      expiresAt: new Date(Date.now() - 60_000).toISOString(),
      invitedByUid: 'demo-admin',
      invitedByEmail: ROOT_ADMIN_EMAIL,
      emailDeliveryStatus: 'not_configured_copy_link',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    expect(
      validateInvitationAcceptance({
        invitation: baseInv,
        rawToken,
        callerUid: 'uid-invited',
        callerEmail: 'invited@k-capital.vn',
        emailVerified: true,
      }).ok,
    ).toBe(false);

    expect(
      validateInvitationAcceptance({
        invitation: {
          ...baseInv,
          expiresAt: new Date(Date.now() + 3600_000).toISOString(),
          status: 'revoked',
        },
        rawToken,
        callerUid: 'uid-invited',
        callerEmail: 'invited@k-capital.vn',
        emailVerified: true,
      }).ok,
    ).toBe(false);

    expect(
      validateInvitationAcceptance({
        invitation: {
          ...baseInv,
          expiresAt: new Date(Date.now() + 3600_000).toISOString(),
          status: 'accepted',
          acceptedAt: new Date().toISOString(),
        },
        rawToken,
        callerUid: 'uid-invited',
        callerEmail: 'invited@k-capital.vn',
        emailVerified: true,
      }).ok,
    ).toBe(false);
  });

  // TEST 08
  it('Test 08: Không thể thu hồi hoặc xóa Root Admin cuối cùng; Administrator không thể gán/gỡ ROOT_ADMIN', () => {
    const members = buildDemoV22Members();
    const root = members.find((m) => m.roles.includes('ROOT_ADMIN'))!;
    const opsAdmin = members.find((m) => m.roles.includes('ADMINISTRATOR'))!;

    expect(
      validateMemberGovernanceAction({
        actor: root,
        target: root,
        action: 'revoke',
        allMembers: members,
      }).ok,
    ).toBe(false);

    expect(
      validateMemberGovernanceAction({
        actor: opsAdmin,
        target: root,
        action: 'suspend',
        allMembers: members,
      }).ok,
    ).toBe(false);

    expect(
      validateMemberGovernanceAction({
        actor: opsAdmin,
        target: null,
        action: 'invite',
        nextRoles: ['ROOT_ADMIN'],
        allMembers: members,
      }).ok,
    ).toBe(false);
  });

  // TEST 09
  it('Test 09: Tách biệt quản trị hệ thống & tài chính — ADMINISTRATOR không tự động có quyền phê duyệt tài chính', () => {
    const opsAdmin = buildDemoV22Members().find((m) => m.roles.includes('ADMINISTRATOR'))!;
    const eff = evaluateEffectivePermissions(opsAdmin);
    expect(eff.allowedMap.user_management).toContain('manage_members');
    expect(eff.allowedMap.bank_transactions).toHaveLength(0);
    expect(eff.allowedMap.financial_statements).toHaveLength(0);
    // ADMINISTRATOR không duyệt được đề xuất tài chính
    const policies = buildActiveTwoStepPolicies();
    const finReq: ApprovalRequestRecord = {
      ...buildDemoV22ApprovalRequests()[0],
      routingStatus: 'routed',
    };
    const res = processApprovalDecision({
      request: finReq,
      actor: opsAdmin,
      action: 'APPROVE',
      expectedDecisionVersion: finReq.decisionVersion,
      policies,
    });
    expect(res.ok).toBe(false);
  });

  // TEST 10
  it('Test 10: Explicit Deny luôn thắng (ngay cả khi vai trò mặc định cho phép)', () => {
    const cfoWithDeny = makeMember({
      uid: 'uid-cfo-deny',
      roles: ['FINANCE_MANAGER'],
      canExportData: true,
      explicitDenies: [
        { module: 'management_reports', action: 'export', reason: 'Hạn chế xuất báo cáo tạm thời' },
      ],
    });
    const eff = evaluateEffectivePermissions(cfoWithDeny);
    expect(hasModuleActionPermission(eff, 'management_reports', 'view')).toBe(true);
    expect(hasModuleActionPermission(eff, 'management_reports', 'export')).toBe(false);
  });

  // TEST 11
  it('Test 11: VIEWER chỉ xem, không thể tạo/sửa/duyệt và mặc định không được xuất dữ liệu', () => {
    const viewer = buildDemoV22Members().find((m) => m.roles.includes('VIEWER'))!;
    expect(viewer.canExportData).toBe(false);
    const eff = evaluateEffectivePermissions(viewer);
    expect(hasModuleActionPermission(eff, 'executive_dashboard', 'view')).toBe(true);
    expect(hasModuleActionPermission(eff, 'executive_dashboard', 'export')).toBe(false);
    expect(hasModuleActionPermission(eff, 'bank_transactions', 'create')).toBe(false);
    expect(hasModuleActionPermission(eff, 'approval_center', 'approve')).toBe(false);
  });

  // TEST 12
  it('Test 12: FUND_MANAGER chỉ xem Quỹ chung, không truy cập được Hợp đồng hay Số dư ngân hàng', () => {
    const fundMgr = buildDemoV22Members().find((m) => m.roles.includes('FUND_MANAGER'))!;
    const eff = evaluateEffectivePermissions(fundMgr);
    expect(hasModuleActionPermission(eff, 'common_fund', 'view')).toBe(true);
    expect(hasModuleActionPermission(eff, 'bank_transactions', 'view')).toBe(false);
    expect(hasModuleActionPermission(eff, 'contracts', 'view')).toBe(false);

    const filtered = filterNineTabBundleByMemberScope(makeSampleNineTabBundle(), fundMgr);
    expect(filtered.fundJournal).toHaveLength(1);
    expect(filtered.cashBalances).toHaveLength(0);
    expect(filtered.contracts).toHaveLength(0);
    expect(filtered.monthlyBctc).toHaveLength(0);
  });

  // TEST 13
  it('Test 13: Giới hạn phạm vi pháp nhân (Entity Scope) lọc đúng cả giao diện và dữ liệu phía máy chủ', () => {
    const singleEntityId = DEMO_WORKSPACE.entities[0]?.id || 'KNA-HOLDINGS';
    const singleEntityMember = makeMember({
      uid: 'uid-entity-only',
      roles: ['ACCOUNTANT'],
      allEntitiesAllowed: false,
      entityScopes: [singleEntityId],
    });
    const eff = evaluateEffectivePermissions(singleEntityMember);
    const visibleEntities = filterEntitiesForMember(eff, DEMO_WORKSPACE.entities);
    expect(visibleEntities.map((e) => e.id)).toEqual([singleEntityId]);
    expect(hasModuleActionPermission(eff, 'bank_transactions', 'view', singleEntityId)).toBe(true);
    expect(hasModuleActionPermission(eff, 'bank_transactions', 'view', 'OTHER-ENTITY')).toBe(false);

    const holdingsMember = makeMember({
      uid: 'uid-holdings-only',
      roles: ['ACCOUNTANT'],
      allEntitiesAllowed: false,
      entityScopes: ['KNA-HOLDINGS'],
    });
    const serverFiltered = filterNineTabBundleByMemberScope(makeSampleNineTabBundle(), holdingsMember);
    expect(serverFiltered.cashBalances.every((b) => b.entityId === 'KNA-HOLDINGS')).toBe(true);
    expect(serverFiltered.cashBalances).toHaveLength(1);
  });

  // TEST 14
  it('Test 14: Thành viên hết hạn hiệu lực (accessExpiresAt trong quá khứ) tự động mất toàn bộ quyền', () => {
    const expiredMember = makeMember({
      uid: 'uid-expired',
      roles: ['FINANCE_MANAGER'],
      accessExpiresAt: '2025-12-31T23:59:59.000Z',
    });
    const eff = evaluateEffectivePermissions(expiredMember, '2026-12-24T00:00:00.000Z');
    expect(eff.isActive).toBe(false);
    expect(eff.effectiveStatus).toBe('EXPIRED');
    expect(hasModuleActionPermission(eff, 'executive_dashboard', 'view')).toBe(false);
  });

  // TEST 15
  it('Test 15: Thành viên bị SUSPENDED hoặc REVOKED mất quyền ngay lập tức nhưng giữ nguyên bản ghi lịch sử', () => {
    const suspended = makeMember({ uid: 'uid-sus', roles: ['EXECUTIVE'], status: 'SUSPENDED' });
    const revoked = makeMember({ uid: 'uid-rev', roles: ['EXECUTIVE'], status: 'REVOKED' });
    expect(evaluateEffectivePermissions(suspended).isActive).toBe(false);
    expect(evaluateEffectivePermissions(revoked).isActive).toBe(false);
    const proposals = buildDemoV22ApprovalRequests();
    expect(proposals.length).toBeGreaterThan(0);
  });

  // TEST 16
  it('Test 16: Quy tắc chống tự phê duyệt (Anti-Self-Approval) chặn mọi vai trò kể cả ROOT_ADMIN / EXECUTIVE', () => {
    const ceo = buildDemoV22Members().find((m) => m.roles.includes('EXECUTIVE'))!;
    const policies = buildActiveTwoStepPolicies();
    const req: ApprovalRequestRecord = {
      ...buildDemoV22ApprovalRequests()[1],
      requesterUid: ceo.uid,
      requesterEmail: ceo.email,
      status: 'PENDING_APPROVAL',
    };
    const res = processApprovalDecision({
      request: req,
      actor: ceo,
      action: 'APPROVE',
      expectedDecisionVersion: req.decisionVersion,
      policies,
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.code).toBe('SELF_APPROVAL_FORBIDDEN');
  });

  // TEST 17
  it('Test 17: Phê duyệt đa cấp tuần tự (Cấp 1 CFO → chuyển Cấp 2 → Cấp 2 CEO → APPROVED)', () => {
    const members = buildDemoV22Members();
    const cfo = members.find((m) => m.roles.includes('FINANCE_MANAGER'))!;
    const ceo = members.find((m) => m.roles.includes('EXECUTIVE'))!;
    const accountant = members.find((m) => m.roles.includes('ACCOUNTANT'))!;
    const policies = buildActiveTwoStepPolicies();

    const twoStepReq: ApprovalRequestRecord = {
      id: 'apr-2step',
      displayCode: 'FIN-2026-0901',
      workspaceId: 'kna-main',
      requestGroup: 'FINANCIAL',
      requestType: 'fin_fund_replenishment',
      title: 'Đề xuất bổ sung quỹ vận hành Q1',
      content: 'Đề xuất bổ sung quỹ vận hành chung Q1',
      reason: 'Đảm bảo thanh khoản chi thường xuyên văn phòng',
      entityId: 'KNA-HOLDINGS',
      amount: 120_000_000,
      currency: 'VND',
      policyId: 'pol-fin-fund-replenish',
      routingStatus: 'routed',
      assignedApproverRoles: ['FINANCE_MANAGER'],
      currentStepLevel: 1,
      totalStepLevels: 2,
      status: 'PENDING_APPROVAL',
      requesterUid: accountant.uid,
      requesterEmail: accountant.email,
      requesterName: accountant.displayName,
      requesterRoles: accountant.roles,
      comments: [],
      decisions: [],
      contentVersion: 1,
      decisionVersion: 1,
      linkedActionId: null,
      executionMode: 'governance_decision_only',
      executesExternalMoneyMovement: false,
      createdAt: '2026-12-24T01:00:00.000Z',
      updatedAt: '2026-12-24T01:00:00.000Z',
    };

    // CEO không thể nhảy cóc duyệt cấp 1
    const skipAttempt = processApprovalDecision({
      request: twoStepReq,
      actor: ceo,
      action: 'APPROVE',
      expectedDecisionVersion: 1,
      policies,
    });
    expect(skipAttempt.ok).toBe(false);

    // Cấp 1: CFO duyệt → PENDING_APPROVAL, currentStepLevel = 2, assignedApproverRoles = ['EXECUTIVE']
    const step1 = processApprovalDecision({
      request: twoStepReq,
      actor: cfo,
      action: 'APPROVE',
      reason: 'Hồ sơ hợp lệ, chuyển Ban Giám đốc duyệt.',
      expectedDecisionVersion: 1,
      policies,
    });
    expect(step1.ok).toBe(true);
    if (!step1.ok) return;
    expect(step1.updatedRequest.status).toBe('PENDING_APPROVAL');
    expect(step1.updatedRequest.currentStepLevel).toBe(2);
    expect(step1.updatedRequest.decisionVersion).toBe(2);

    // Cấp 2: CEO duyệt → APPROVED
    const step2 = processApprovalDecision({
      request: step1.updatedRequest,
      actor: ceo,
      action: 'APPROVE',
      reason: 'Đồng ý triển khai.',
      expectedDecisionVersion: 2,
      policies,
    });
    expect(step2.ok).toBe(true);
    if (!step2.ok) return;
    expect(step2.updatedRequest.status).toBe('APPROVED');
    expect(step2.updatedRequest.executionMode).toBe('governance_decision_only');
    expect(step2.updatedRequest.executesExternalMoneyMovement).toBe(false);
  });

  // TEST 18
  it('Test 18: Vượt hạn mức phê duyệt tài chính của cá nhân bị chặn (EXCEEDS_APPROVER_LIMIT)', () => {
    const limitedCfo = makeMember({
      uid: 'uid-limited-cfo',
      roles: ['FINANCE_MANAGER'],
      approvalLimitVnd: 100_000_000,
    });
    const policies = buildActiveTwoStepPolicies();
    const bigReq: ApprovalRequestRecord = {
      ...buildDemoV22ApprovalRequests()[0],
      requesterUid: 'demo-accountant',
      amount: 250_000_000,
      routingStatus: 'routed',
      policyId: 'pol-fin-fund-replenish',
      status: 'PENDING_APPROVAL',
      assignedApproverRoles: ['FINANCE_MANAGER'],
      currentStepLevel: 1,
      totalStepLevels: 2,
    };
    const res = processApprovalDecision({
      request: bigReq,
      actor: limitedCfo,
      action: 'APPROVE',
      expectedDecisionVersion: bigReq.decisionVersion,
      policies,
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.code).toBe('EXCEEDS_APPROVER_LIMIT');
  });

  // TEST 19
  it('Test 19: Từ chối hoặc Yêu cầu bổ sung BẮT BUỘC nhập lý do rõ ràng', () => {
    const cfo = buildDemoV22Members().find((m) => m.roles.includes('FINANCE_MANAGER'))!;
    const policies = buildActiveTwoStepPolicies();
    const req = buildDemoV22ApprovalRequests()[1];

    const rejectNoReason = processApprovalDecision({
      request: req,
      actor: cfo,
      action: 'REJECT',
      expectedDecisionVersion: req.decisionVersion,
      reason: '   ',
      policies,
    });
    expect(rejectNoReason.ok).toBe(false);
    if (!rejectNoReason.ok) expect(rejectNoReason.code).toBe('REASON_REQUIRED');

    const moreInfoNoReason = processApprovalDecision({
      request: req,
      actor: cfo,
      action: 'REQUEST_MORE_INFO',
      expectedDecisionVersion: req.decisionVersion,
      reason: '',
      policies,
    });
    expect(moreInfoNoReason.ok).toBe(false);

    const rejectWithReason = processApprovalDecision({
      request: req,
      actor: cfo,
      action: 'REJECT',
      expectedDecisionVersion: req.decisionVersion,
      reason: 'Chưa có 3 báo giá so sánh nhà cung cấp theo quy chế KNA.',
      policies,
    });
    expect(rejectWithReason.ok).toBe(true);
    if (rejectWithReason.ok) expect(rejectWithReason.updatedRequest.status).toBe('REJECTED');
  });

  // TEST 20
  it('Test 20: Bản ghi sau khi APPROVED trở nên bất biến; sửa nội dung khi đang mở bắt buộc duyệt lại từ cấp 1', () => {
    const members = buildDemoV22Members();
    const cfo = members.find((m) => m.roles.includes('FINANCE_MANAGER'))!;
    const accountant = members.find((m) => m.roles.includes('ACCOUNTANT'))!;
    const policies = buildActiveTwoStepPolicies();
    const openReq = buildDemoV22ApprovalRequests()[1];

    const revised = reviseApprovalRequestContent({
      request: { ...openReq, requesterUid: accountant.uid, currentStepLevel: 2 },
      actorUid: accountant.uid,
      nextContent: 'Điều chỉnh phạm vi mở khóa theo hóa đơn thuế mới nhất.',
      nextReason: 'Cập nhật chứng từ GTGT theo yêu cầu CFO',
      policies,
    });
    expect(revised.ok).toBe(true);
    if (revised.ok) {
      expect(revised.updatedRequest.contentVersion).toBe(openReq.contentVersion + 1);
      expect(revised.updatedRequest.currentStepLevel).toBe(1);
      expect(revised.updatedRequest.status).toBe('PENDING_APPROVAL');
    }

    const approvedReq: ApprovalRequestRecord = {
      ...openReq,
      requesterUid: accountant.uid,
      status: 'APPROVED',
    };
    const tryEditApproved = reviseApprovalRequestContent({
      request: approvedReq,
      actorUid: accountant.uid,
      nextContent: 'Cố tình sửa sau khi duyệt',
      policies,
    });
    expect(tryEditApproved.ok).toBe(false);

    const tryReApprove = processApprovalDecision({
      request: approvedReq,
      actor: cfo,
      action: 'REJECT',
      expectedDecisionVersion: approvedReq.decisionVersion,
      reason: 'Cố tình đổi quyết định đã chốt',
      policies,
    });
    expect(tryReApprove.ok).toBe(false);
  });

  // TEST 21
  it('Test 21: Khóa lạc quan chống phê duyệt đồng thời (Optimistic Concurrency Control)', () => {
    const cfo = buildDemoV22Members().find((m) => m.roles.includes('FINANCE_MANAGER'))!;
    const policies = buildActiveTwoStepPolicies();
    const req = buildDemoV22ApprovalRequests()[1];

    const staleDecision = processApprovalDecision({
      request: { ...req, decisionVersion: 3 },
      actor: cfo,
      action: 'APPROVE',
      expectedDecisionVersion: 2,
      policies,
    });
    expect(staleDecision.ok).toBe(false);
    if (!staleDecision.ok) expect(staleDecision.code).toBe('CONFLICT_ALREADY_DECIDED');
  });

  // TEST 22
  it('Test 22: Chính sách phê duyệt tài chính theo hạn mức mặc định chưa cấu hình (không bịa số) và không tự động duyệt', () => {
    const defaultPolicies = buildDefaultKnaApprovalPolicies();
    const thresholdPolicies = defaultPolicies.filter(
      (p) => p.requestGroup === 'FINANCIAL' && p.status === 'draft_unconfigured',
    );
    expect(thresholdPolicies.length).toBeGreaterThanOrEqual(5);
    for (const p of thresholdPolicies) {
      expect(p.minAmount).toBeNull();
      expect(p.maxAmount).toBeNull();
      expect(p.thresholdConfigured).toBe(false);
      expect(p.status).toBe('draft_unconfigured');
    }
    const matched = resolveMatchingApprovalPolicy({
      requestType: 'fin_budget_proposal',
      entityId: 'KNA-HOLDINGS',
      amount: 50_000_000,
      policies: defaultPolicies,
    });
    expect(matched.policy).toBeNull();

    // Đề xuất đang awaiting_policy_config không thể duyệt
    const awaitingReq = buildDemoV22ApprovalRequests()[0];
    expect(awaitingReq.routingStatus).toBe('awaiting_policy_config');
    const cfo = buildDemoV22Members().find((m) => m.roles.includes('FINANCE_MANAGER'))!;
    const blocked = processApprovalDecision({
      request: awaitingReq,
      actor: cfo,
      action: 'APPROVE',
      expectedDecisionVersion: awaitingReq.decisionVersion,
      policies: defaultPolicies,
    });
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.code).toBe('POLICY_NOT_CONFIGURED');
  });

  // TEST 23
  it('Test 23: Thông báo cô lập tuyệt đối theo recipientUid (người A không đọc được thông báo người B)', () => {
    const allNotifs = buildDemoV22Notifications();
    const adminNotifs = allNotifs.filter((n) => n.recipientUid === 'demo-admin');
    const ceoNotifs = allNotifs.filter((n) => n.recipientUid === 'demo-ceo');
    expect(adminNotifs.length).toBeGreaterThan(0);
    expect(ceoNotifs.length).toBeGreaterThan(0);
    expect(adminNotifs.some((n) => n.recipientUid === 'demo-ceo')).toBe(false);

    const rules = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
    expect(rules).toContain('resource.data.recipientUid == request.auth.uid');
  });

  // TEST 24
  it('Test 24: Audit Log bất biến (append-only) và lọc sạch bí mật/token/số tài khoản', () => {
    const dirty = {
      action: 'member_invited',
      rawToken: 'secret-raw-token-123456',
      tokenHash: 'abcdef',
      accessToken: 'ya29.secret',
      bankAccountNumber: '0011009998887',
      email: 'finance@k-capital.vn',
    };
    const sanitized = sanitizeAuditPayload(dirty);
    expect(sanitized).not.toBeNull();
    expect(sanitized!.rawToken).toBe('[REDACTED]');
    expect(sanitized!.accessToken).toBe('[REDACTED]');
    expect(sanitized!.bankAccountNumber).toBe('[REDACTED]');
    expect(sanitized!.email).toBe('finance@k-capital.vn');

    const rules = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
    const auditBlock = rules.slice(rules.indexOf('match /iam_audit_logs/{eventId}'));
    expect(auditBlock).toContain('allow update, delete: if false;');
  });

  // TEST 25
  it('Test 25: Ma trận phân quyền đủ 20 phân hệ và 7 vai trò chuẩn V2.2', () => {
    expect(IAM_MODULES).toHaveLength(20);
    const members = buildDemoV22Members();
    const rolesPresent = new Set(members.flatMap((m) => m.roles));
    expect(rolesPresent.has('ROOT_ADMIN')).toBe(true);
    expect(rolesPresent.has('ADMINISTRATOR')).toBe(true);
    expect(rolesPresent.has('EXECUTIVE')).toBe(true);
    expect(rolesPresent.has('FINANCE_MANAGER')).toBe(true);
    expect(rolesPresent.has('ACCOUNTANT')).toBe(true);
    expect(rolesPresent.has('FUND_MANAGER')).toBe(true);
    expect(rolesPresent.has('VIEWER')).toBe(true);
  });

  // TEST 26
  it('Test 26: Không giả lập gửi email tự động — lời mời luôn ghi rõ emailDeliveryStatus=not_configured_copy_link', () => {
    const adminPanelSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/SystemAdminIamPanel.tsx'),
      'utf8',
    );
    expect(adminPanelSrc).toContain('Sao chép liên kết');
    expect(adminPanelSrc).toContain('không giả lập gửi email tự động');
  });

  // TEST 27
  it('Test 27: Phê duyệt tài chính APPROVED chỉ mang tính quản trị, không ghi ngược Google Sheets hay chuyển tiền', () => {
    const requests = buildDemoV22ApprovalRequests();
    const finReqs = requests.filter((r) => r.requestGroup === 'FINANCIAL');
    expect(finReqs.length).toBeGreaterThan(0);
    for (const r of finReqs) {
      expect(r.executionMode).toBe('governance_decision_only');
      expect(r.executesExternalMoneyMovement).toBe(false);
    }
    const viewSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/views/ApprovalCenterView.tsx'),
      'utf8',
    );
    expect(viewSrc).toContain('không tự động chuyển tiền ngân hàng và không ghi sửa Google Sheets nguồn');
  });

  // TEST 28
  it('Test 28: Liên kết Action Center dùng linkedActionId duy nhất, chỉ kích hoạt tạo hành động sau APPROVED mà không nhân đôi', () => {
    const members = buildDemoV22Members();
    const ceo = members.find((m) => m.roles.includes('EXECUTIVE'))!;
    const policies = buildDefaultKnaApprovalPolicies();
    const req = buildDemoV22ApprovalRequests()[1];
    expect(req.displayCode).toMatch(/^REQ-2026-\d{4}$/);

    const approved = processApprovalDecision({
      request: req,
      actor: ceo,
      action: 'APPROVE',
      reason: 'Phê duyệt mở khóa tạm theo quy định',
      expectedDecisionVersion: req.decisionVersion,
      policies,
    });
    expect(approved.ok).toBe(true);
    if (approved.ok) {
      expect(approved.updatedRequest.status).toBe('APPROVED');
      expect(approved.shouldCreateLinkedAction).toBe(true);
      expect(approved.updatedRequest.executesExternalMoneyMovement).toBe(false);
    }
  });

  // TEST 29
  it('Test 29: Backend API V2.2 (/api/iam/invitations/create & /api/iam/approvals/decide) vận hành thực và chặn xung đột', async () => {
    const { app } = createApiApp();
    const server = await new Promise<import('node:http').Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    try {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      const base = `http://127.0.0.1:${port}`;
      const members = buildDemoV22Members();
      const root = members.find((m) => m.roles.includes('ROOT_ADMIN'))!;
      const cfo = members.find((m) => m.roles.includes('FINANCE_MANAGER'))!;
      const policies = buildDefaultKnaApprovalPolicies();

      // 1) Tạo lời mời phía server: trả về invitation với tokenHash SHA-256 + inviteLink chứa raw token
      const invRes = await fetch(`${base}/api/iam/invitations/create`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          actor: root,
          allMembers: members,
          email: 'staff@k-capital.vn',
          fullName: 'Staff KNA',
          roles: ['VIEWER'],
          entityScopes: [],
          allEntitiesAllowed: true,
          ttlHours: 72,
        }),
      });
      expect(invRes.status).toBe(200);
      const invJson = (await invRes.json()) as {
        ok: boolean;
        invitation: MemberInvitationRecord;
        inviteLink: string;
      };
      expect(invJson.ok).toBe(true);
      expect(invJson.invitation.emailDeliveryStatus).toBe('not_configured_copy_link');
      const parsedLink = new URL(invJson.inviteLink);
      const rawToken = parsedLink.searchParams.get('invite') || parsedLink.searchParams.get('token') || '';
      expect(rawToken.length).toBeGreaterThan(10);
      expect(invJson.invitation.tokenHash).toBe(hashInvitationToken(rawToken));

      // 2) Chặn tự phê duyệt qua API (403)
      const selfReq = { ...buildDemoV22ApprovalRequests()[1], requesterUid: cfo.uid };
      const selfDecide = await fetch(`${base}/api/iam/approvals/decide`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          request: selfReq,
          actor: cfo,
          action: 'APPROVE',
          expectedDecisionVersion: selfReq.decisionVersion,
          policies,
        }),
      });
      expect(selfDecide.status).toBe(403);
      const selfJson = (await selfDecide.json()) as { ok: boolean; code: string };
      expect(selfJson.ok).toBe(false);
      expect(selfJson.code).toBe('SELF_APPROVAL_FORBIDDEN');

      // 3) Chặn xung đột phiên bản (409) qua API
      const validReq = buildDemoV22ApprovalRequests()[1];
      const conflictDecide = await fetch(`${base}/api/iam/approvals/decide`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          request: validReq,
          actor: cfo,
          action: 'APPROVE',
          expectedDecisionVersion: validReq.decisionVersion + 99,
          policies,
        }),
      });
      expect(conflictDecide.status).toBe(409);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  // TEST 30
  it('Test 30: Cô lập Demo Mode vs Live Mode & kiểm tra toàn bộ 7 collection V2.2 đã khai báo trong Firestore Rules và Blueprint', () => {
    const rules = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
    const blueprint = JSON.parse(
      fs.readFileSync(path.resolve(process.cwd(), 'firebase-blueprint.json'), 'utf8'),
    ) as { firestore: Record<string, unknown> };

    const v22Collections = [
      'workspace_members',
      'invitations',
      'access_requests',
      'approval_requests',
      'approval_policies',
      'notifications',
      'iam_audit_logs',
    ];
    for (const col of v22Collections) {
      expect(rules).toContain(`match /${col}/`);
      const bpMatch = Object.keys(blueprint.firestore).some((k) => k.startsWith(`/${col}/`));
      expect(bpMatch).toBe(true);
    }

    const ctxSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/context/FinanceContext.tsx'),
      'utf8',
    );
    expect(ctxSrc).toContain("if (mode === 'live') return liveV22Members;");
    expect(ctxSrc).toContain('setLiveV22Members([]);');
    expect(ctxSrc).toContain('setLiveV22Notifications([]);');

    expect(buildDemoV22AccessRequests().length).toBeGreaterThan(0);
  });
});
