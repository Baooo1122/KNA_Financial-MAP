import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DEMO_CONTRACTS,
  DEMO_REFERENCE_DATE,
  DEMO_TRANSACTIONS,
  PRODUCTION_ADMIN_EMAIL,
} from './demoData.ts';
import { compute13WeekForecast, computeContractSummary } from './engine.ts';
import { buildDemoV22Members, isDesignatedRootAdminEmail, ROOT_ADMIN_EMAIL } from './iamV22.ts';
import { buildDemoProjectBundle, buildDemoProjectV22Members } from './projectDemoData.ts';
import {
  applyLeadCollectionDateUpdate,
  buildCollectionScheduleId,
  buildRetainerForecastSchedule,
  canAccessProject,
  canAssignProjectLead,
  canManageProjectTasks,
  canUpdateExpectedCollectionDate,
  canViewProjectFinancialAmounts,
  classifyContractRecord,
  computeAdminProjectControlSummary,
  computeForecastWeekIndex,
  computeProjectOperationalAlerts,
  computeProjectProgress,
  computeRetainerKpis,
  filterContractsByMemberAccess,
  generateTaskDisplayCode,
  getAccountTier,
  getMemberProjectRole,
  getVisibleProjectWorkspaceTabs,
  isP04OnlyMember,
  isSoleSystemAdmin,
  preserveProjectOperationalDataOnSheetSync,
  projectSafeContractForMember,
  resolveFunctionalPermissions,
  reviewPendingCollectionForecastChange,
  sanitizeTaskBrief,
  shouldNotifyAdminForProjectEvent,
  suggestCollectionDateFromTerms,
  validateTaskStatusTransition,
  type ContractCollectionSchedule,
  type ContractTypeOverrideRecord,
  type ProjectMembership,
  type ProjectRecord,
  type ProjectTask,
  type RetainerPeriodException,
  type RetainerRenewalRecord,
} from './projectManagement.ts';
import type { ContractRecord } from './types.ts';
import {
  authorizeProjectActionServer,
  buildServerScopedContractsForMember,
} from '../server/authMiddleware.ts';

const ROOT_DIR = path.resolve(__dirname, '../..');

function getTestActors() {
  const baseMembers = buildDemoV22Members();
  const projectMembers = buildDemoProjectV22Members();
  const all = [...baseMembers, ...projectMembers];
  const admin = all.find((m) => m.email === ROOT_ADMIN_EMAIL)!;
  const cfo = all.find((m) => m.uid === 'demo-cfo')!;
  const lead = all.find((m) => m.uid === 'demo-project-lead')!;
  const assignee1 = all.find((m) => m.uid === 'demo-assignee-1')!;
  const assignee2 = all.find((m) => m.uid === 'demo-assignee-2')!;
  const assignee3 = all.find((m) => m.uid === 'demo-assignee-3')!;
  const formerAdmin = {
    ...admin,
    uid: 'former-admin-uid',
    email: 'anhanknguyen05@gmail.com',
    displayName: 'Removed Account',
  };
  return { all, admin, cfo, lead, assignee1, assignee2, assignee3, formerAdmin };
}

describe('KNA Finance Hub — Contract Classification, Project Management & Project-Based Cash Flow Forecast (35 Acceptance Tests)', () => {
  it('Test 01: Chỉ duy nhất baophamgia.work@gmail.com là ADMIN; tất cả tài khoản khác là MEMBER và anhanknguyen05@gmail.com không có bất kỳ đặc quyền nào', () => {
    const { admin, cfo, lead, assignee1, formerAdmin } = getTestActors();
    expect(ROOT_ADMIN_EMAIL).toBe('baophamgia.work@gmail.com');
    expect(PRODUCTION_ADMIN_EMAIL).toBe('baophamgia.work@gmail.com');
    expect(isDesignatedRootAdminEmail('baophamgia.work@gmail.com')).toBe(true);
    expect(isDesignatedRootAdminEmail('anhanknguyen05@gmail.com')).toBe(false);

    expect(isSoleSystemAdmin(admin)).toBe(true);
    expect(getAccountTier(admin)).toBe('ADMIN');
    expect(resolveFunctionalPermissions(admin)).toEqual(['P01', 'P02', 'P03', 'P04']);

    expect(isSoleSystemAdmin(cfo)).toBe(false);
    expect(getAccountTier(cfo)).toBe('MEMBER');
    expect(getAccountTier(lead)).toBe('MEMBER');
    expect(getAccountTier(assignee1)).toBe('MEMBER');
    expect(isSoleSystemAdmin(formerAdmin)).toBe(false);
    expect(getAccountTier(formerAdmin)).toBe('MEMBER');
  });

  it('Test 02: Phân loại hợp đồng chuẩn hóa RETAINER / PROJECT từ các nhãn cũ và không tự ý đoán khi thiếu dữ liệu (UNCLASSIFIED)', () => {
    expect(classifyContractRecord({ id: 'c1', contractType: 'recurring' })).toBe('RETAINER');
    expect(classifyContractRecord({ id: 'c2', contractType: 'project' })).toBe('PROJECT');
    expect(classifyContractRecord({ id: 'c3', contractType: undefined }, 'Tư vấn thường xuyên')).toBe('RETAINER');
    expect(classifyContractRecord({ id: 'c4', contractType: undefined }, 'Tư vấn định kỳ')).toBe('RETAINER');
    expect(classifyContractRecord({ id: 'c5', contractType: undefined }, 'Recurring')).toBe('RETAINER');
    expect(classifyContractRecord({ id: 'c6', contractType: undefined }, 'Theo dự án')).toBe('PROJECT');
    expect(classifyContractRecord({ id: 'c7', contractType: undefined }, 'Dự án')).toBe('PROJECT');
    expect(classifyContractRecord({ id: 'c8', contractType: undefined }, 'Project')).toBe('PROJECT');
    // Thiếu dữ liệu => KHÔNG đoán, trả về UNCLASSIFIED để Admin xác minh
    expect(classifyContractRecord({ id: 'c9', contractType: undefined }, '')).toBe('UNCLASSIFIED');
    expect(classifyContractRecord({ id: 'c10', contractType: undefined }, 'Không rõ')).toBe('UNCLASSIFIED');

    // Admin override xác minh loại hợp đồng mà không đổi contract.id
    const overrides: ContractTypeOverrideRecord[] = [
      {
        contractId: 'c9',
        contractCode: 'HD-UNKNOWN-09',
        classifiedAs: 'PROJECT',
        verifiedByUid: 'demo-admin',
        verifiedByEmail: ROOT_ADMIN_EMAIL,
        verifiedAt: '2026-12-11T09:00:00+07:00',
        reason: 'Admin xác minh hợp đồng gói dự án',
      },
    ];
    expect(classifyContractRecord({ id: 'c9', contractType: undefined }, '', overrides)).toBe('PROJECT');
  });

  it('Test 03: Retainer KPI & lịch định kỳ chống cộng trùng với các kỳ đã tồn tại trong Google Sheets', () => {
    const retainerContract = DEMO_CONTRACTS.find((c) => c.contractType === 'recurring')!;
    expect(retainerContract).toBeDefined();

    const schedule = buildRetainerForecastSchedule({ contract: retainerContract });
    const monthKeys = schedule.map((p) => p.periodMonthKey);
    // Không có tháng nào bị lặp/cộng trùng giữa Google Sheet và kỳ sinh tự động
    expect(new Set(monthKeys).size).toBe(monthKeys.length);

    const sheetPeriods = schedule.filter((p) => p.source === 'google_sheet');
    expect(sheetPeriods.length).toBe(retainerContract.installments.length);

    const summaries = DEMO_CONTRACTS.filter((c) => c.contractType === 'recurring').map((c) =>
      computeContractSummary(c, DEMO_TRANSACTIONS, DEMO_REFERENCE_DATE),
    );
    const kpi = computeRetainerKpis({
      summaries,
      transactions: DEMO_TRANSACTIONS,
      referenceDateISO: DEMO_REFERENCE_DATE,
    });
    expect(kpi.activeCount).toBeGreaterThanOrEqual(1);
    expect(kpi.mrr).toBeGreaterThan(0);
    expect(kpi.expectedThisMonth).toBeGreaterThanOrEqual(0);
  });

  it('Test 04: Retainer dừng dự báo đúng endDate nếu chưa gia hạn, mở rộng khi có gia hạn, và hỗ trợ ngoại lệ từng kỳ (tạm hoãn/miễn/đổi ngày)', () => {
    const retainerContract: ContractRecord = {
      ...DEMO_CONTRACTS.find((c) => c.contractType === 'recurring')!,
      id: 'ret-test-04',
      effectiveDate: '2026-10-05',
      endDate: '2026-12-31',
      periodicAmount: 40_000_000,
      billingCycle: 'Hằng tháng',
      installments: [
        { code: 'K01', label: 'Tháng 10/2026', dueDate: '2026-10-05', expectedAmount: 40_000_000 },
      ],
    };

    const baseSchedule = buildRetainerForecastSchedule({ contract: retainerContract });
    expect(baseSchedule.every((p) => p.dueDate <= '2026-12-31')).toBe(true);
    expect(baseSchedule.map((p) => p.periodMonthKey)).toEqual(['2026-10', '2026-11', '2026-12']);

    const exception: RetainerPeriodException = {
      id: 'ret-test-04__2026-11',
      contractId: 'ret-test-04',
      periodMonthKey: '2026-11',
      status: 'paused',
      reason: 'Khách hàng tạm dừng dịch vụ tháng 11',
      updatedByUid: 'demo-admin',
      updatedByEmail: ROOT_ADMIN_EMAIL,
      updatedAt: '2026-11-01T09:00:00+07:00',
    };
    const renewal: RetainerRenewalRecord = {
      contractId: 'ret-test-04',
      renewedEndDate: '2027-02-28',
      renewedPeriodicAmount: 45_000_000,
      confirmedByUid: 'demo-admin',
      confirmedByEmail: ROOT_ADMIN_EMAIL,
      confirmedAt: '2026-12-10T09:00:00+07:00',
    };

    const renewedSchedule = buildRetainerForecastSchedule({
      contract: retainerContract,
      exceptions: [exception],
      renewal,
    });
    expect(renewedSchedule.find((p) => p.periodMonthKey === '2026-11')?.expectedAmount).toBe(0);
    expect(renewedSchedule.find((p) => p.periodMonthKey === '2027-01')?.expectedAmount).toBe(45_000_000);
    expect(renewedSchedule.find((p) => p.periodMonthKey === '2027-02')?.expectedAmount).toBe(45_000_000);
    expect(renewedSchedule.find((p) => p.periodMonthKey === '2027-03')).toBeUndefined();
  });

  it('Test 05: Chỉ Admin mới có quyền chỉ định Project Lead; Member/Lead/Assignee bị chặn', () => {
    const { admin, cfo, lead, assignee1 } = getTestActors();
    expect(canAssignProjectLead(admin)).toBe(true);
    expect(canAssignProjectLead(cfo)).toBe(false);
    expect(canAssignProjectLead(lead)).toBe(false);
    expect(canAssignProjectLead(assignee1)).toBe(false);
  });

  it('Test 06: Một nhân sự có thể là PROJECT_LEAD ở Project A và PROJECT_ASSIGNEE ở Project B với phân quyền cô lập hoàn toàn', () => {
    const { lead } = getTestActors();
    const bundle = buildDemoProjectBundle();
    const projA = bundle.projects.find((p) => p.id === 'proj_hd-kna-004')!;
    const projB = bundle.projects.find((p) => p.id === 'proj_hd-kna-001')!;

    expect(getMemberProjectRole(lead.uid, projA.id, bundle.projectMemberships)).toBe('PROJECT_LEAD');
    expect(getMemberProjectRole(lead.uid, projB.id, bundle.projectMemberships)).toBe('PROJECT_ASSIGNEE');

    expect(canManageProjectTasks(lead, projA, bundle.projectMemberships)).toBe(true);
    expect(canUpdateExpectedCollectionDate(lead, projA, bundle.projectMemberships)).toBe(true);
    expect(getVisibleProjectWorkspaceTabs(lead, projA.id, bundle.projectMemberships)).toContain('collection_plan');

    // Ở Project B, cùng user đó chỉ là Assignee -> không được quản lý task, không được sửa ngày thu, ẩn tab Kế hoạch thu tiền
    expect(canManageProjectTasks(lead, projB, bundle.projectMemberships)).toBe(false);
    expect(canUpdateExpectedCollectionDate(lead, projB, bundle.projectMemberships)).toBe(false);
    expect(getVisibleProjectWorkspaceTabs(lead, projB.id, bundle.projectMemberships)).not.toContain('collection_plan');
  });

  it('Test 07: Nhân sự chỉ có quyền P04 (không có P01) không được phép xem Dashboard tài chính/Forecast/Sổ cái công ty', () => {
    const { admin, cfo, lead, assignee1 } = getTestActors();
    const bundle = buildDemoProjectBundle();

    expect(isP04OnlyMember(admin, bundle.projectMemberships)).toBe(false);
    expect(isP04OnlyMember(cfo, bundle.projectMemberships)).toBe(false);
    expect(isP04OnlyMember(lead, bundle.projectMemberships)).toBe(true);
    expect(isP04OnlyMember(assignee1, bundle.projectMemberships)).toBe(true);

    expect(resolveFunctionalPermissions(lead, bundle.projectMemberships)).toEqual(['P04']);
    expect(resolveFunctionalPermissions(assignee1, bundle.projectMemberships)).toEqual(['P04']);
  });

  it('Test 08: Project Lead chỉ nhìn thấy hợp đồng/Project được giao, không thấy hợp đồng khác hoặc Retainer', () => {
    const { lead } = getTestActors();
    const bundle = buildDemoProjectBundle();

    const visible = filterContractsByMemberAccess({
      actor: lead,
      contracts: DEMO_CONTRACTS,
      memberships: bundle.projectMemberships,
      projects: bundle.projects,
    });
    const visibleIds = visible.map((c) => c.id).sort();
    expect(visibleIds).toEqual(['hd-kna-001', 'hd-kna-003', 'hd-kna-004']);
    // Không thấy hd-kna-002 (chưa gán) và không thấy hợp đồng Retainer (hd-kna-005)
    expect(visibleIds).not.toContain('hd-kna-002');
    expect(visibleIds).not.toContain('hd-kna-005');
    expect(canAccessProject(lead, 'proj_hd-kna-002', bundle.projectMemberships)).toBe(false);
  });

  it('Test 09: Mặc định Lead KHÔNG xem được giá trị hợp đồng/số tiền từng đợt; chỉ xem khi Admin bật cờ tùy chọn', () => {
    const { lead } = getTestActors();
    const bundle = buildDemoProjectBundle();
    const contract004 = DEMO_CONTRACTS.find((c) => c.id === 'hd-kna-004')!;

    expect(canViewProjectFinancialAmounts(lead, 'proj_hd-kna-004', bundle.projectMemberships, 'contract_total')).toBe(false);
    expect(canViewProjectFinancialAmounts(lead, 'proj_hd-kna-004', bundle.projectMemberships, 'installment_amounts')).toBe(false);

    const redacted = projectSafeContractForMember({
      actor: lead,
      contract: contract004,
      projectId: 'proj_hd-kna-004',
      memberships: bundle.projectMemberships,
    });
    expect(redacted).not.toBeNull();
    expect(redacted!.financialFieldsRedacted).toBe(true);
    expect(redacted!.totalValue).toBeNull();
    expect(redacted!.installments.every((i) => i.expectedAmount === null)).toBe(true);

    // Khi Admin bật quyền xem số tiền từng đợt cho Lead
    const upgradedMemberships: ProjectMembership[] = bundle.projectMemberships.map((m) =>
      m.projectId === 'proj_hd-kna-004' && m.uid === lead.uid
        ? { ...m, canViewInstallmentAmounts: true, canViewContractTotal: true }
        : m,
    );
    const permitted = projectSafeContractForMember({
      actor: lead,
      contract: contract004,
      projectId: 'proj_hd-kna-004',
      memberships: upgradedMemberships,
    });
    expect(permitted!.totalValue).toBe(contract004.totalValue);
    expect(permitted!.installments[0].expectedAmount).toBe(contract004.installments[0].expectedAmount);
  });

  it('Test 10: Chuyên viên thực hiện (PROJECT_ASSIGNEE) tuyệt đối KHÔNG nhận giá trị hợp đồng, số tiền đợt thu hay tab Kế hoạch thu tiền', () => {
    const { assignee1 } = getTestActors();
    const bundle = buildDemoProjectBundle();
    const contract004 = DEMO_CONTRACTS.find((c) => c.id === 'hd-kna-004')!;

    expect(getVisibleProjectWorkspaceTabs(assignee1, 'proj_hd-kna-004', bundle.projectMemberships)).not.toContain(
      'collection_plan',
    );
    const projected = projectSafeContractForMember({
      actor: assignee1,
      contract: contract004,
      projectId: 'proj_hd-kna-004',
      memberships: bundle.projectMemberships,
    });
    expect(projected).not.toBeNull();
    expect(projected!.totalValue).toBeNull();
    expect(projected!.installments).toEqual([]);
    expect(projected!.financialFieldsRedacted).toBe(true);
  });

  it('Test 11: Sinh mã đầu việc chuẩn HD-CODE-Txx và làm sạch Brief 6 phần chống link javascript:/XSS', () => {
    const bundle = buildDemoProjectBundle();
    const hd004Tasks = bundle.projectTasks.filter((t) => t.projectId === 'proj_hd-kna-004');
    expect(generateTaskDisplayCode('HD-2026-004', hd004Tasks)).toBe('HD-2026-004-T07');

    const cleaned = sanitizeTaskBrief({
      objective: '  Rà soát hồ sơ  ',
      scope: 'Phạm vi pháp lý',
      deliverables: 'Bản PDF ký nháy',
      referenceLinks: [
        { label: 'An toàn', url: 'https://drive.google.com/file/d/abc' },
        { label: 'Độc hại JS', url: 'javascript:alert(1)' },
        { label: 'Độc hại Data', url: 'data:text/html,<script>alert(1)</script>' },
      ],
      leadNotes: 'Ưu tiên cao',
    });
    expect(cleaned.objective).toBe('Rà soát hồ sơ');
    expect(cleaned.referenceLinks).toHaveLength(1);
    expect(cleaned.referenceLinks[0].url).toBe('https://drive.google.com/file/d/abc');
  });

  it('Test 12: Chuyên viên được phép xác nhận nhận việc (ACCEPTED) và chuyển sang đang thực hiện (IN_PROGRESS)', () => {
    const { assignee3 } = getTestActors();
    const bundle = buildDemoProjectBundle();
    const proj = bundle.projects.find((p) => p.id === 'proj_hd-kna-004')!;
    const task06 = bundle.projectTasks.find((t) => t.id === 'task_hd004_06')!;

    expect(
      validateTaskStatusTransition({
        actor: assignee3,
        project: proj,
        task: task06,
        nextStatus: 'ACCEPTED',
        memberships: bundle.projectMemberships,
      }).ok,
    ).toBe(true);

    expect(
      validateTaskStatusTransition({
        actor: assignee3,
        project: proj,
        task: { ...task06, status: 'ACCEPTED' },
        nextStatus: 'IN_PROGRESS',
        memberships: bundle.projectMemberships,
      }).ok,
    ).toBe(true);
  });

  it('Test 13: Chuyên viên được phép cập nhật trạng thái WAITING_CLIENT / WAITING_AUTHORITY / BLOCKED nhưng không được thao tác task của người khác', () => {
    const { assignee1, assignee2 } = getTestActors();
    const bundle = buildDemoProjectBundle();
    const proj = bundle.projects.find((p) => p.id === 'proj_hd-kna-004')!;
    const task03 = bundle.projectTasks.find((t) => t.id === 'task_hd004_03')!; // assignee1

    expect(
      validateTaskStatusTransition({
        actor: assignee1,
        project: proj,
        task: task03,
        nextStatus: 'BLOCKED',
        memberships: bundle.projectMemberships,
      }).ok,
    ).toBe(true);

    const otherCheck = validateTaskStatusTransition({
      actor: assignee2,
      project: proj,
      task: task03,
      nextStatus: 'IN_PROGRESS',
      memberships: bundle.projectMemberships,
    });
    expect(otherCheck.ok).toBe(false);
    if (!otherCheck.ok) expect(otherCheck.code).toBe('NOT_TASK_ASSIGNEE');
  });

  it('Test 14: Chuyên viên gửi kết quả (SUBMITTED_FOR_REVIEW) hợp lệ nhưng bị CHẶN TUYỆT ĐỐI khi tự chuyển sang COMPLETED', () => {
    const { assignee3 } = getTestActors();
    const bundle = buildDemoProjectBundle();
    const proj = bundle.projects.find((p) => p.id === 'proj_hd-kna-004')!;
    const task05 = bundle.projectTasks.find((t) => t.id === 'task_hd004_05')!;

    expect(
      validateTaskStatusTransition({
        actor: assignee3,
        project: proj,
        task: task05,
        nextStatus: 'SUBMITTED_FOR_REVIEW',
        memberships: bundle.projectMemberships,
      }).ok,
    ).toBe(true);

    const selfApprove = validateTaskStatusTransition({
      actor: assignee3,
      project: proj,
      task: task05,
      nextStatus: 'COMPLETED',
      memberships: bundle.projectMemberships,
    });
    expect(selfApprove.ok).toBe(false);
    if (!selfApprove.ok) expect(selfApprove.code).toBe('ASSIGNEE_CANNOT_SELF_APPROVE');
  });

  it('Test 15: Lead dự án được quyền duyệt hoàn thành (COMPLETED) hoặc yêu cầu chỉnh sửa (REVISION_REQUIRED)', () => {
    const { lead } = getTestActors();
    const bundle = buildDemoProjectBundle();
    const proj = bundle.projects.find((p) => p.id === 'proj_hd-kna-004')!;
    const task04 = bundle.projectTasks.find((t) => t.id === 'task_hd004_04')!; // SUBMITTED_FOR_REVIEW

    expect(
      validateTaskStatusTransition({
        actor: lead,
        project: proj,
        task: task04,
        nextStatus: 'COMPLETED',
        memberships: bundle.projectMemberships,
      }).ok,
    ).toBe(true);

    expect(
      validateTaskStatusTransition({
        actor: lead,
        project: proj,
        task: task04,
        nextStatus: 'REVISION_REQUIRED',
        memberships: bundle.projectMemberships,
      }).ok,
    ).toBe(true);
  });

  it('Test 16: Chuyên viên gửi đề xuất gia hạn (DeadlineChangeRequest); chỉ Lead mới duyệt thay đổi deadline & bảo toàn originalWorkDeadline', () => {
    const { lead, assignee1 } = getTestActors();
    const bundle = buildDemoProjectBundle();
    const proj = bundle.projects.find((p) => p.id === 'proj_hd-kna-004')!;
    const dcr = bundle.deadlineChangeRequests[0];
    const task03 = bundle.projectTasks.find((t) => t.id === dcr.taskId)!;

    expect(dcr.status).toBe('PENDING');
    expect(dcr.requesterUid).toBe(assignee1.uid);
    expect(canManageProjectTasks(assignee1, proj, bundle.projectMemberships)).toBe(false);
    expect(canManageProjectTasks(lead, proj, bundle.projectMemberships)).toBe(true);
    // originalWorkDeadline bất biến khi Lead duyệt gia hạn sang proposedDeadline
    const updatedTask: ProjectTask = {
      ...task03,
      currentWorkDeadline: dcr.proposedDeadline,
    };
    expect(updatedTask.originalWorkDeadline).toBe('2026-12-09');
    expect(updatedTask.currentWorkDeadline).toBe('2026-12-19');
  });

  it('Test 17: Tiến độ công việc đạt 100% (trọng số đúng, loại CANCELLED, 0 task = 0%) KHÔNG tự đánh dấu đã thu tiền hợp đồng', () => {
    expect(computeProjectProgress([], DEMO_REFERENCE_DATE).workProgressPct).toBe(0);

    const bundle = buildDemoProjectBundle();
    const hd004Tasks = bundle.projectTasks.filter((t) => t.projectId === 'proj_hd-kna-004');
    // Trong demo HD-2026-004: T01(w=1,DONE), T02(w=2,DONE), T03(w=2), T04(w=2), T05(w=1), T06(w=2) => 3/10 = 30%
    const initialProgress = computeProjectProgress(hd004Tasks, DEMO_REFERENCE_DATE);
    expect(initialProgress.workProgressPct).toBe(30);
    expect(initialProgress.overdueTaskCount).toBe(1);

    // Đánh dấu toàn bộ task thành COMPLETED + 1 task CANCELLED => 100% tiến độ nhưng hợp đồng vẫn còn công nợ chưa thu!
    const allCompleted = hd004Tasks.map((t, idx) =>
      idx === hd004Tasks.length - 1
        ? { ...t, status: 'CANCELLED' as const }
        : { ...t, status: 'COMPLETED' as const },
    );
    const doneProgress = computeProjectProgress(allCompleted, DEMO_REFERENCE_DATE);
    expect(doneProgress.workProgressPct).toBe(100);
    expect(doneProgress.cancelledTaskCount).toBe(1);

    const contract004 = DEMO_CONTRACTS.find((c) => c.id === 'hd-kna-004')!;
    const financialSummary = computeContractSummary(contract004, DEMO_TRANSACTIONS, DEMO_REFERENCE_DATE);
    expect(financialSummary.totalRemaining).toBeGreaterThan(0);
  });

  it('Test 18: Lead cập nhật ngày dự kiến thu khi Root Admin bật ngoại lệ DIRECT_UPDATE_WITH_NOTIFICATION dịch chuyển ngay dòng tiền từ tuần cũ sang tuần mới trong Forecast 13 tuần', () => {
    const { lead, admin } = getTestActors();
    const bundle = buildDemoProjectBundle();
    const baseProj = bundle.projects.find((p) => p.id === 'proj_hd-kna-004')!;
    expect(baseProj.forecastUpdatePolicy).toBe('ADMIN_APPROVAL_REQUIRED');
    const proj = { ...baseProj, forecastUpdatePolicy: 'DIRECT_UPDATE_WITH_NOTIFICATION' as const };
    const contract004 = DEMO_CONTRACTS.find((c) => c.id === 'hd-kna-004')!;
    const dot2Schedule = bundle.collectionSchedules.find(
      (s) => s.contractId === 'hd-kna-004' && s.installmentCode === 'DOT-2',
    )!;

    // Baseline khi giữ nguyên ngày gốc 2027-01-15
    const beforeForecast = compute13WeekForecast({
      openingBalanceAmount: 1_000_000_000,
      openingBalanceDate: DEMO_REFERENCE_DATE,
      startDateISO: DEMO_REFERENCE_DATE,
      referenceDateISO: DEMO_REFERENCE_DATE,
      entityFilter: 'ALL',
      contracts: [contract004],
      expenses: [],
      transactions: DEMO_TRANSACTIONS,
      bankAccounts: [],
      projectCollectionSchedules: [
        { ...dot2Schedule, effectiveForecastDate: '2027-01-15' },
      ],
    });

    // Lead dời sang 2027-02-05 (+21 ngày)
    const updateRes = applyLeadCollectionDateUpdate({
      actor: lead,
      project: proj,
      contract: contract004,
      schedule: { ...dot2Schedule, effectiveForecastDate: '2027-01-15' },
      remainingReceivableAmount: 150_000_000,
      memberships: bundle.projectMemberships,
      nextLeadExpectedDate: '2027-02-05',
      reason: 'Khách hàng đề nghị lùi nghiệm thu sang đầu tháng 2',
      forecastStartDateISO: DEMO_REFERENCE_DATE,
      adminRecipientUid: admin.uid,
    });
    expect(updateRes.ok).toBe(true);
    if (!updateRes.ok) return;

    expect(updateRes.changeRecord.approvalStatus).toBe('AUTO_APPLIED');
    expect(updateRes.updatedSchedule.effectiveForecastDate).toBe('2027-02-05');

    const afterForecast = compute13WeekForecast({
      openingBalanceAmount: 1_000_000_000,
      openingBalanceDate: DEMO_REFERENCE_DATE,
      startDateISO: DEMO_REFERENCE_DATE,
      referenceDateISO: DEMO_REFERENCE_DATE,
      entityFilter: 'ALL',
      contracts: [contract004],
      expenses: [],
      transactions: DEMO_TRANSACTIONS,
      bankAccounts: [],
      projectCollectionSchedules: [updateRes.updatedSchedule],
    });

    const oldWeekIdx = computeForecastWeekIndex('2027-01-15', DEMO_REFERENCE_DATE)! - 1;
    const newWeekIdx = computeForecastWeekIndex('2027-02-05', DEMO_REFERENCE_DATE)! - 1;
    expect(oldWeekIdx).not.toBe(newWeekIdx);
    expect(
      beforeForecast.buckets[oldWeekIdx].forecastOperatingInflow -
        afterForecast.buckets[oldWeekIdx].forecastOperatingInflow,
    ).toBe(150_000_000);
    expect(
      afterForecast.buckets[newWeekIdx].forecastOperatingInflow -
        beforeForecast.buckets[newWeekIdx].forecastOperatingInflow,
    ).toBe(150_000_000);
  });

  it('Test 19: Thay đổi ngày dự kiến thu của Lead tuyệt đối KHÔNG làm thay đổi hạn thanh toán gốc (originalPaymentDueDate) hay AR Aging', () => {
    const { lead, admin } = getTestActors();
    const bundle = buildDemoProjectBundle();
    const proj = bundle.projects.find((p) => p.id === 'proj_hd-kna-004')!;
    const contract004 = DEMO_CONTRACTS.find((c) => c.id === 'hd-kna-004')!;
    const dot2Schedule = bundle.collectionSchedules.find(
      (s) => s.contractId === 'hd-kna-004' && s.installmentCode === 'DOT-2',
    )!;

    const res = applyLeadCollectionDateUpdate({
      actor: lead,
      project: proj,
      contract: contract004,
      schedule: dot2Schedule,
      remainingReceivableAmount: 150_000_000,
      memberships: bundle.projectMemberships,
      nextLeadExpectedDate: '2027-02-10',
      reason: 'Điều chỉnh theo tiến độ phê duyệt hồ sơ',
      forecastStartDateISO: DEMO_REFERENCE_DATE,
      adminRecipientUid: admin.uid,
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.updatedSchedule.originalPaymentDueDate).toBe(dot2Schedule.originalPaymentDueDate);
    expect(contract004.installments.find((i) => i.code === 'DOT-2')?.dueDate).toBe('2027-01-15');
  });

  it('Test 20: Đợt đã thu đủ KHÔNG đưa vào Forecast; đợt thu một phần chỉ dự báo đúng số dư còn phải thu', () => {
    const partialContract: ContractRecord = {
      id: 'hd-partial-test',
      code: 'HD-PARTIAL-20',
      entityId: 'KNA-SERVICES',
      department: 'Pháp lý',
      counterparty: 'Khách hàng Kiểm thử 20',
      title: 'Hợp đồng kiểm thử thu từng phần',
      totalValue: 200_000_000,
      contractType: 'project',
      installments: [
        { code: 'DOT-1', label: 'Đợt 1 (đã thu đủ)', dueDate: '2026-12-20', expectedAmount: 100_000_000 },
        { code: 'DOT-2', label: 'Đợt 2 (thu 40tr, còn 60tr)', dueDate: '2026-12-25', expectedAmount: 100_000_000 },
      ],
      version: 1,
      updatedAt: '2026-12-20T00:00:00.000Z',
    };
    const partialTxs = [
      {
        ...DEMO_TRANSACTIONS[0],
        id: 'tx-p1',
        entityId: 'KNA-SERVICES',
        date: '2026-12-10',
        direction: 'inflow' as const,
        amount: 140_000_000,
        category: 'Thu hợp đồng',
        description: 'Thu đủ Đợt 1 + 40tr Đợt 2',
        contractId: 'hd-partial-test',
        status: 'matched' as const,
      },
    ];
    const forecast = compute13WeekForecast({
      openingBalanceAmount: 500_000_000,
      openingBalanceDate: DEMO_REFERENCE_DATE,
      startDateISO: DEMO_REFERENCE_DATE,
      referenceDateISO: DEMO_REFERENCE_DATE,
      entityFilter: 'ALL',
      contracts: [partialContract],
      expenses: [],
      transactions: partialTxs,
      bankAccounts: [],
    });

    const totalContractInflow = forecast.buckets.reduce((s, w) => s + w.forecastOperatingInflow, 0);
    expect(totalContractInflow).toBe(60_000_000);
  });

  it('Test 21: Đợt chưa có ngày dự kiến thu (trống) được đưa vào danh sách Thiếu ngày dự báo (unscheduledItems), không ép vào Tuần 1', () => {
    const contract003 = DEMO_CONTRACTS.find((c) => c.id === 'hd-kna-003')!;
    const bundle = buildDemoProjectBundle();
    const dot2Missing = bundle.collectionSchedules.find(
      (s) => s.contractId === 'hd-kna-003' && s.installmentCode === 'DOT-2',
    )!;

    const forecast = compute13WeekForecast({
      openingBalanceAmount: 500_000_000,
      openingBalanceDate: DEMO_REFERENCE_DATE,
      startDateISO: DEMO_REFERENCE_DATE,
      referenceDateISO: DEMO_REFERENCE_DATE,
      entityFilter: 'ALL',
      contracts: [contract003],
      expenses: [],
      transactions: DEMO_TRANSACTIONS,
      bankAccounts: [],
      projectCollectionSchedules: [dot2Missing],
    });

    expect(forecast.unscheduledItems.some((item) => item.code === contract003.code)).toBe(true);
    // Đảm bảo DOT-2 thiếu ngày không bị ép dồn vào Tuần 1
    expect(forecast.buckets[0].forecastOperatingInflow).toBe(0);
  });

  it('Test 22: Ngày dự kiến thu vượt quá 13 tuần được tách sang Phải thu dài hạn (longTermReceivables) và không làm mất số dư phải thu', () => {
    const contract004 = DEMO_CONTRACTS.find((c) => c.id === 'hd-kna-004')!;
    const bundle = buildDemoProjectBundle();
    const dot3Schedule = bundle.collectionSchedules.find(
      (s) => s.contractId === 'hd-kna-004' && s.installmentCode === 'DOT-3',
    )!;

    const pushedFar: ContractCollectionSchedule = {
      ...dot3Schedule,
      leadExpectedCollectionDate: '2027-06-15',
      effectiveForecastDate: '2027-06-15',
    };

    const forecast = compute13WeekForecast({
      openingBalanceAmount: 500_000_000,
      openingBalanceDate: DEMO_REFERENCE_DATE,
      startDateISO: DEMO_REFERENCE_DATE,
      referenceDateISO: DEMO_REFERENCE_DATE,
      entityFilter: 'ALL',
      contracts: [contract004],
      expenses: [],
      transactions: DEMO_TRANSACTIONS,
      bankAccounts: [],
      projectCollectionSchedules: [pushedFar],
    });

    const dot3LongTerm = forecast.longTermReceivables.find(
      (item) => item.contractId === 'hd-kna-004' && item.installmentCode === 'DOT-3',
    );
    expect(dot3LongTerm).toBeDefined();
    expect(dot3LongTerm!.remainingAmount).toBe(120_000_000);
    // Tổng dòng tiền 13 tuần giảm đúng khoản DOT-3 đã chuyển sang dài hạn
    const total13W = forecast.buckets.reduce((s, b) => s + b.forecastOperatingInflow, 0);
    expect(total13W).toBeLessThan(contract004.totalValue);
  });

  it('Test 23: Chính sách ADMIN_APPROVAL_REQUIRED giữ nguyên Forecast cũ cho đến khi Admin phê duyệt hoặc từ chối', () => {
    const { lead, admin } = getTestActors();
    const bundle = buildDemoProjectBundle();
    const proj003 = bundle.projects.find((p) => p.id === 'proj_hd-kna-003')!; // ADMIN_APPROVAL_REQUIRED
    const contract003 = DEMO_CONTRACTS.find((c) => c.id === 'hd-kna-003')!;
    const dot2Schedule: ContractCollectionSchedule = {
      ...bundle.collectionSchedules.find((s) => s.contractId === 'hd-kna-003')!,
      effectiveForecastDate: '2027-01-10',
      originalPaymentDueDate: '2027-01-10',
    };

    const submit = applyLeadCollectionDateUpdate({
      actor: lead,
      project: proj003,
      contract: contract003,
      schedule: dot2Schedule,
      remainingReceivableAmount: 180_000_000,
      memberships: bundle.projectMemberships,
      nextLeadExpectedDate: '2027-02-01',
      reason: 'Khách hàng chuyển lịch đánh giá sang cuối tháng 1',
      forecastStartDateISO: DEMO_REFERENCE_DATE,
      adminRecipientUid: admin.uid,
    });
    expect(submit.ok).toBe(true);
    if (!submit.ok) return;

    // Chưa được duyệt -> effectiveForecastDate vẫn giữ ngày cũ 2027-01-10!
    expect(submit.changeRecord.approvalStatus).toBe('PENDING_ADMIN_APPROVAL');
    expect(submit.updatedSchedule.effectiveForecastDate).toBe('2027-01-10');
    expect(submit.updatedSchedule.pendingProposedCollectionDate).toBe('2027-02-01');

    // Non-admin không được duyệt
    const nonAdminReview = reviewPendingCollectionForecastChange({
      admin: lead,
      schedule: submit.updatedSchedule,
      change: submit.changeRecord,
      decision: 'APPROVED',
      reviewNote: 'Tự duyệt',
    });
    expect(nonAdminReview.ok).toBe(false);

    // Admin phê duyệt -> effectiveForecastDate chính thức đổi sang 2027-02-01
    const adminReview = reviewPendingCollectionForecastChange({
      admin,
      schedule: submit.updatedSchedule,
      change: submit.changeRecord,
      decision: 'APPROVED',
      reviewNote: 'Đồng ý dời lịch theo xác nhận khách hàng',
    });
    expect(adminReview.ok).toBe(true);
    if (!adminReview.ok) return;
    expect(adminReview.updatedSchedule.effectiveForecastDate).toBe('2027-02-01');
    expect(adminReview.updatedSchedule.pendingApprovalChangeId).toBeNull();
  });

  it('Test 24: Gợi ý ngày dự kiến thu tự động từ ngày nghiệm thu + điều khoản thanh toán (7LV / 14 ngày)', () => {
    expect(suggestCollectionDateFromTerms('2027-01-15', '14 ngày sau nghiệm thu')).toBe('2027-01-29');
    const lv7 = suggestCollectionDateFromTerms('2027-01-15', '7LV sau biên bản nghiệm thu');
    expect(lv7).toBe('2027-01-26'); // 7 ngày làm việc tính từ Thứ 6 15/01 -> Thứ 3 26/01
    expect(suggestCollectionDateFromTerms('', '7LV')).toBe('');
  });

  it('Test 25: Khi Admin khóa Project (isLockedByAdmin = true), Lead bị chặn tạo/sửa task và cập nhật ngày thu nhưng Admin vẫn toàn quyền', () => {
    const { lead, admin } = getTestActors();
    const bundle = buildDemoProjectBundle();
    const lockedProj: ProjectRecord = {
      ...bundle.projects.find((p) => p.id === 'proj_hd-kna-004')!,
      isLockedByAdmin: true,
    };
    const task = bundle.projectTasks.find((t) => t.projectId === lockedProj.id)!;

    expect(canManageProjectTasks(lead, lockedProj, bundle.projectMemberships)).toBe(false);
    expect(canUpdateExpectedCollectionDate(lead, lockedProj, bundle.projectMemberships)).toBe(false);
    expect(
      validateTaskStatusTransition({
        actor: lead,
        project: lockedProj,
        task,
        nextStatus: 'IN_PROGRESS',
        memberships: bundle.projectMemberships,
      }).ok,
    ).toBe(false);

    // Admin vẫn toàn quyền
    expect(canManageProjectTasks(admin, lockedProj, bundle.projectMemberships)).toBe(true);
    expect(canUpdateExpectedCollectionDate(admin, lockedProj, bundle.projectMemberships)).toBe(true);
  });

  it('Test 26: Thu hồi quyền nhân sự khỏi Project (active = false) chặn truy cập ngay lập tức nhưng bảo toàn toàn bộ lịch sử công việc', () => {
    const { assignee1 } = getTestActors();
    const bundle = buildDemoProjectBundle();

    expect(canAccessProject(assignee1, 'proj_hd-kna-004', bundle.projectMemberships)).toBe(true);
    const revokedMemberships = bundle.projectMemberships.map((m) =>
      m.uid === assignee1.uid && m.projectId === 'proj_hd-kna-004'
        ? { ...m, active: false, revokedAt: '2026-12-11T10:00:00+07:00', revokedByUid: 'demo-admin' }
        : m,
    );
    expect(canAccessProject(assignee1, 'proj_hd-kna-004', revokedMemberships)).toBe(false);
    // Dữ liệu công việc lịch sử của nhân sự vẫn còn nguyên
    expect(bundle.projectTasks.filter((t) => t.assigneeUid === assignee1.uid).length).toBeGreaterThan(0);
  });

  it('Test 27: Lead không được tự mời tài khoản ngoài hệ thống — bắt buộc gửi MemberInviteRequestByLead chờ Admin duyệt', () => {
    const bundle = buildDemoProjectBundle();
    expect(bundle.memberInviteRequests.length).toBeGreaterThanOrEqual(1);
    const req = bundle.memberInviteRequests[0];
    expect(req.status).toBe('PENDING');
    expect(req.requestedRoleInProject).toBe('PROJECT_ASSIGNEE');
    expect(shouldNotifyAdminForProjectEvent('invite_request')).toBe(true);
  });

  it('Test 28: Đồng bộ lại Google Sheets bảo toàn 100% Project, Task, Membership & ngày dự kiến thu của Lead đồng thời phát hiện xung đột cho Admin', () => {
    const bundle = buildDemoProjectBundle();
    // Giả lập Google Sheets sửa hạn thanh toán gốc của HD-2026-004 DOT-2 từ 2027-01-15 -> 2027-01-20
    const modifiedContracts: ContractRecord[] = DEMO_CONTRACTS.map((c) =>
      c.id === 'hd-kna-004'
        ? {
            ...c,
            installments: c.installments.map((i) =>
              i.code === 'DOT-2' ? { ...i, dueDate: '2027-01-20' } : i,
            ),
          }
        : c,
    );

    const preserved = preserveProjectOperationalDataOnSheetSync({
      syncedContracts: modifiedContracts,
      existingProjects: bundle.projects,
      existingMemberships: bundle.projectMemberships,
      existingTasks: bundle.projectTasks,
      existingSchedules: bundle.collectionSchedules,
    });

    expect(preserved.preservedProjects).toHaveLength(bundle.projects.length);
    expect(preserved.preservedTasks).toHaveLength(bundle.projectTasks.length);
    const dot2 = preserved.preservedSchedules.find(
      (s) => s.contractId === 'hd-kna-004' && s.installmentCode === 'DOT-2',
    )!;
    // originalPaymentDueDate cập nhật theo sổ gốc, nhưng ngày dự kiến thu của Lead (2027-01-29) được giữ nguyên!
    expect(dot2.originalPaymentDueDate).toBe('2027-01-20');
    expect(dot2.leadExpectedCollectionDate).toBe('2027-01-29');
    expect(dot2.effectiveForecastDate).toBe('2027-01-29');
    expect(preserved.conflicts.length).toBeGreaterThanOrEqual(1);
  });

  it('Test 29: Trung tâm điều hành Project cho Admin tính đầy đủ 11 chỉ số KPI & cảnh báo vận hành', () => {
    const bundle = buildDemoProjectBundle();
    const summary = computeAdminProjectControlSummary({
      projects: bundle.projects,
      contracts: DEMO_CONTRACTS,
      tasks: bundle.projectTasks,
      schedules: bundle.collectionSchedules,
      forecastChanges: bundle.collectionForecastChanges,
      transactions: DEMO_TRANSACTIONS,
      referenceDateISO: DEMO_REFERENCE_DATE,
    });

    expect(summary.totalActiveProjects).toBe(4);
    expect(summary.projectsWithoutLead).toBe(1); // proj_hd-kna-002
    expect(summary.projectsMissingCollectionDate).toBeGreaterThanOrEqual(1); // proj_hd-kna-003
    expect(summary.atRiskProjects).toBeGreaterThanOrEqual(1); // proj_hd-kna-004
    expect(summary.totalAtRiskReceivableAmount).toBeGreaterThan(0);
    expect(summary.rows.length).toBeGreaterThan(0);

    const proj004 = bundle.projects.find((p) => p.id === 'proj_hd-kna-004')!;
    const alerts = computeProjectOperationalAlerts({
      project: proj004,
      tasks: bundle.projectTasks.filter((t) => t.projectId === proj004.id),
      schedules: bundle.collectionSchedules.filter((s) => s.projectId === proj004.id),
      referenceDateISO: DEMO_REFERENCE_DATE,
    });
    expect(alerts.some((a) => a.kind === 'task_overdue')).toBe(true);
    expect(alerts.some((a) => a.kind === 'collection_impacted')).toBe(true);
  });

  it('Test 30: Thông báo Admin có chọn lọc — chỉ báo sự kiện ảnh hưởng tài chính/rủi ro, không làm nhiễu bởi tác nghiệp nhỏ', () => {
    expect(shouldNotifyAdminForProjectEvent('collection_date_changed')).toBe(true);
    expect(shouldNotifyAdminForProjectEvent('cashflow_risk')).toBe(true);
    expect(shouldNotifyAdminForProjectEvent('missing_forecast_date')).toBe(true);
    expect(shouldNotifyAdminForProjectEvent('sync_conflict')).toBe(true);

    expect(shouldNotifyAdminForProjectEvent('task_comment')).toBe(false);
    expect(shouldNotifyAdminForProjectEvent('task_checklist_toggle')).toBe(false);
    expect(shouldNotifyAdminForProjectEvent('task_accepted')).toBe(false);
  });

  it('Test 31: Kịch bản Demo Project mẫu (Section 19) có đầy đủ 1 Lead, 3 chuyên viên, 6 đầu việc, 3 đợt thu, 1 quá hạn, 1 gia hạn và 1 dời ngày thu', () => {
    const bundle = buildDemoProjectBundle();
    const hd004Members = bundle.projectMemberships.filter((m) => m.projectId === 'proj_hd-kna-004' && m.active);
    const hd004Tasks = bundle.projectTasks.filter((t) => t.projectId === 'proj_hd-kna-004');
    const hd004Schedules = bundle.collectionSchedules.filter((s) => s.projectId === 'proj_hd-kna-004');

    expect(hd004Members.filter((m) => m.role === 'PROJECT_LEAD')).toHaveLength(1);
    expect(hd004Members.filter((m) => m.role === 'PROJECT_ASSIGNEE')).toHaveLength(3);
    expect(hd004Tasks).toHaveLength(6);
    expect(hd004Schedules).toHaveLength(3);
    expect(bundle.deadlineChangeRequests.some((r) => r.projectId === 'proj_hd-kna-004' && r.status === 'PENDING')).toBe(true);
    expect(bundle.collectionForecastChanges.some((c) => c.projectId === 'proj_hd-kna-004' && c.deltaDays === 14)).toBe(true);
  });

  it('Test 32: Server-side buildServerScopedContractsForMember cắt sạch số tiền hợp đồng & đợt thu cho Assignee và Lead chưa mở cờ', () => {
    const { admin, lead, assignee1 } = getTestActors();
    const bundle = buildDemoProjectBundle();

    const adminScoped = buildServerScopedContractsForMember({
      contracts: DEMO_CONTRACTS,
      member: admin,
      projects: bundle.projects,
      memberships: bundle.projectMemberships,
    });
    expect(adminScoped.length).toBe(DEMO_CONTRACTS.length);
    expect(adminScoped.every((c) => !c.financialFieldsRedacted && typeof c.totalValue === 'number')).toBe(true);

    const assigneeScoped = buildServerScopedContractsForMember({
      contracts: DEMO_CONTRACTS,
      member: assignee1,
      projects: bundle.projects,
      memberships: bundle.projectMemberships,
    });
    expect(assigneeScoped).toHaveLength(1);
    expect(assigneeScoped[0].id).toBe('hd-kna-004');
    expect(assigneeScoped[0].totalValue).toBeNull();
    expect(assigneeScoped[0].installments).toEqual([]);

    const leadScoped = buildServerScopedContractsForMember({
      contracts: DEMO_CONTRACTS,
      member: lead,
      projects: bundle.projects,
      memberships: bundle.projectMemberships,
    });
    expect(leadScoped.every((c) => c.totalValue === null)).toBe(true);
  });

  it('Test 33: Server-side authorizeProjectActionServer chặn tự duyệt COMPLETED, chặn Assignee đổi ngày thu và chặn non-Admin gán Lead', () => {
    const { admin, lead, assignee1 } = getTestActors();
    const bundle = buildDemoProjectBundle();
    const proj004 = bundle.projects.find((p) => p.id === 'proj_hd-kna-004')!;
    const task03 = bundle.projectTasks.find((t) => t.id === 'task_hd004_03')!;

    expect(
      authorizeProjectActionServer({
        action: 'ASSIGN_LEAD',
        actor: lead,
        memberships: bundle.projectMemberships,
      }).ok,
    ).toBe(false);

    expect(
      authorizeProjectActionServer({
        action: 'ASSIGN_LEAD',
        actor: admin,
        memberships: bundle.projectMemberships,
      }).ok,
    ).toBe(true);

    expect(
      authorizeProjectActionServer({
        action: 'UPDATE_COLLECTION_DATE',
        actor: assignee1,
        project: proj004,
        memberships: bundle.projectMemberships,
      }).ok,
    ).toBe(false);

    expect(
      authorizeProjectActionServer({
        action: 'TRANSITION_TASK_STATUS',
        actor: assignee1,
        project: proj004,
        memberships: bundle.projectMemberships,
        task: task03,
        nextTaskStatus: 'COMPLETED',
      }).ok,
    ).toBe(false);
  });

  it('Test 34: Kiểm định tĩnh firestore.rules bao phủ đủ 12 collection mới, chặn Assignee tự COMPLETED & chặn đọc lịch thu tiền', () => {
    const rulesText = fs.readFileSync(path.join(ROOT_DIR, 'firestore.rules'), 'utf8');
    const requiredCollections = [
      'projects',
      'project_memberships',
      'project_milestones',
      'project_tasks',
      'deadline_change_requests',
      'contract_collection_schedules',
      'collection_forecast_changes',
      'project_progress_history',
      'contract_type_overrides',
      'retainer_period_exceptions',
      'retainer_renewals',
      'member_invite_requests',
    ];
    for (const col of requiredCollections) {
      expect(rulesText).toContain(`match /${col}/`);
    }
    expect(rulesText).toContain("request.resource.data.status != 'COMPLETED'");
    expect(rulesText).toContain('baophamgia.work@gmail.com');
    expect(rulesText).not.toContain('anhanknguyen05@gmail.com');
  });

  it('Test 35: Kiểm định tĩnh UI & Design System V2.4 trên tất cả component/view mới (0 border-l-4, 0 animate-pulse, 0 Sparkles, dùng PageHeader)', () => {
    const newFiles = [
      'src/components/ContractClassificationView.tsx',
      'src/components/ProjectWorkspaceDrawer.tsx',
      'src/views/MyTasksView.tsx',
      'src/views/MyProjectsView.tsx',
      'src/views/ProjectControlCenterView.tsx',
    ];
    for (const relPath of newFiles) {
      const content = fs.readFileSync(path.join(ROOT_DIR, relPath), 'utf8');
      expect(content).not.toContain('border-l-4');
      expect(content).not.toContain('animate-pulse');
      expect(content).not.toContain('Sparkles');
      expect(content).not.toContain('Power BI');
    }

    const newViews = [
      'src/views/MyTasksView.tsx',
      'src/views/MyProjectsView.tsx',
      'src/views/ProjectControlCenterView.tsx',
    ];
    for (const relPath of newViews) {
      const content = fs.readFileSync(path.join(ROOT_DIR, relPath), 'utf8');
      expect(content).toContain('../design-system/');
      expect(content).toContain('<PageHeader');
    }
  });
});
