import { describe, expect, it } from 'vitest';
import {
  DEMO_BANK_ACCOUNTS,
  DEMO_CONTRACTS,
  DEMO_EXPENSES,
  DEMO_INVESTMENTS,
  DEMO_INVESTMENT_CASHFLOWS,
  DEMO_RECEIPT_ALLOCATIONS,
  DEMO_TRANSACTIONS,
  DEMO_WORKSPACE,
} from './demoData.ts';
import { compute13WeekForecast } from './engine.ts';
import { buildDemoV22Members, type WorkspaceMemberRecord } from './iamV22.ts';
import { buildDemoProjectBundle, buildDemoProjectV22Members } from './projectDemoData.ts';
import {
  acceptContractLeadInvitation,
  applyLeadCollectionDateUpdate,
  buildCollectionScheduleId,
  buildLeadAddedAssigneeMemberships,
  canViewProjectFinancialAmounts,
  computeForecastChangeMinBalanceImpact,
  DEFAULT_COLLECTION_FORECAST_POLICY,
  evaluateContractTeamCompliance,
  isPendingLeadInvitationForMember,
  matchContractOwnerExactly,
  reconcileContractsToIntakeProjects,
  reportContractLeadMisassigned,
  reviewPendingCollectionForecastChange,
  type ProjectRecord,
} from './projectManagement.ts';
import { MY_TASKS_KANBAN_COLUMNS } from '../views/MyTasksView.tsx';

const ALL_MEMBERS: WorkspaceMemberRecord[] = [
  ...buildDemoV22Members(),
  ...buildDemoProjectV22Members(),
];
const ROOT_ADMIN = ALL_MEMBERS.find((m) => m.uid === 'demo-admin')!;
const LEAD_TUNG = ALL_MEMBERS.find((m) => m.uid === 'demo-project-lead')!;
const ASSIGNEE_VY = ALL_MEMBERS.find((m) => m.uid === 'demo-assignee-1')!;
const ASSIGNEE_MINH = ALL_MEMBERS.find((m) => m.uid === 'demo-assignee-2')!;
const CFO_DUC = ALL_MEMBERS.find((m) => m.uid === 'demo-cfo')!;

describe('KNA Finance Hub V3.0 — PHẦN 2/3 (Sections 4, 5, 6, 7, 8)', () => {
  describe('Section 4: Contract Intake (RETAINER & PROJECT) & Exact Owner Matching', () => {
    it('matches owner strictly by exact email or exact unique full name — NEVER fuzzy matches similar names', () => {
      const byEmail = matchContractOwnerExactly('  LEAD.PHAPLY@K-CAPITAL.VN ', ALL_MEMBERS);
      expect(byEmail.matched).toBe(true);
      expect(byEmail.matchBy).toBe('exact_email');
      expect(byEmail.member?.uid).toBe('demo-project-lead');

      const byExactName = matchContractOwnerExactly('Nguyễn   Thanh Tùng', ALL_MEMBERS);
      expect(byExactName.matched).toBe(true);
      expect(byExactName.matchBy).toBe('exact_full_name');
      expect(byExactName.member?.uid).toBe('demo-project-lead');

      // Không ghép gần đúng: bỏ dấu, thiếu họ, tên gần giống đều phải từ chối -> chuyển Admin xác nhận
      const noDiacritics = matchContractOwnerExactly('Nguyen Thanh Tung', ALL_MEMBERS);
      expect(noDiacritics.matched).toBe(false);
      expect(noDiacritics.reason).toBe('NO_EXACT_MATCH');

      const partialName = matchContractOwnerExactly('Thanh Tùng', ALL_MEMBERS);
      expect(partialName.matched).toBe(false);
      expect(partialName.reason).toBe('NO_EXACT_MATCH');

      const empty = matchContractOwnerExactly('   ', ALL_MEMBERS);
      expect(empty.matched).toBe(false);
      expect(empty.reason).toBe('EMPTY_OWNER');

      // Trùng tên 2 tài khoản ACTIVE -> AMBIGUOUS_DUPLICATE_NAME -> chuyển Admin xác nhận
      const duplicateMembers: WorkspaceMemberRecord[] = [
        ...ALL_MEMBERS,
        {
          ...LEAD_TUNG,
          uid: 'demo-duplicate-tung',
          email: 'tung2@k-capital.vn',
          displayName: 'Nguyễn Thanh Tùng',
        },
      ];
      const ambiguous = matchContractOwnerExactly('Nguyễn Thanh Tùng', duplicateMembers);
      expect(ambiguous.matched).toBe(false);
      expect(ambiguous.reason).toBe('AMBIGUOUS_DUPLICATE_NAME');
    });

    it('intakes BOTH RETAINER and PROJECT contracts idempotently without creating duplicates on repeated sync', () => {
      const retainerContract = DEMO_CONTRACTS.find((c) => c.id === 'hd-kna-005')!;
      const projectContract = DEMO_CONTRACTS.find((c) => c.id === 'hd-kna-004')!;
      const syncedRetainer = { ...retainerContract, owner: 'Nguyễn Thanh Tùng' };
      const syncedUnmatchedProject = { ...projectContract, owner: 'Chị Hương (ngoài danh sách)' };

      const firstSync = reconcileContractsToIntakeProjects({
        contracts: [syncedRetainer, syncedUnmatchedProject],
        existingProjects: [],
        members: ALL_MEMBERS,
        nowISO: '2026-12-11T09:00:00+07:00',
      });

      expect(firstSync.projects).toHaveLength(2);
      const retainerProj = firstSync.projects.find((p) => p.contractId === 'hd-kna-005')!;
      const unmatchedProj = firstSync.projects.find((p) => p.contractId === 'hd-kna-004')!;

      expect(retainerProj.contractClass).toBe('RETAINER');
      expect(retainerProj.leadAcceptanceStatus).toBe('PENDING_LEAD_ACCEPTANCE');
      expect(retainerProj.invitedLeadUid).toBe('demo-project-lead');
      expect(retainerProj.leadUid).toBeNull();
      expect(retainerProj.forecastUpdatePolicy).toBe('ADMIN_APPROVAL_REQUIRED');

      expect(unmatchedProj.contractClass).toBe('PROJECT');
      expect(unmatchedProj.leadAcceptanceStatus).toBe('NEEDS_ADMIN_CONFIRMATION');
      expect(unmatchedProj.invitedLeadUid).toBeNull();
      expect(unmatchedProj.forecastUpdatePolicy).toBe('ADMIN_APPROVAL_REQUIRED');

      // Đồng bộ lần 2 không bao giờ tạo trùng hợp đồng
      const secondSync = reconcileContractsToIntakeProjects({
        contracts: [syncedRetainer, syncedUnmatchedProject],
        existingProjects: firstSync.projects,
        members: ALL_MEMBERS,
        nowISO: '2026-12-11T10:00:00+07:00',
      });
      expect(secondSync.projects).toHaveLength(2);
      expect(secondSync.newlyCreatedProjects).toHaveLength(0);
    });

    it('supports Lead Nhận phụ trách & Báo giao nhầm transitions and enforces 1 Lead + ≥1 Assignee compliance', () => {
      const bundle = buildDemoProjectBundle();
      const pendingProj = bundle.projects.find((p) => p.id === 'proj_hd-kna-002')!;

      expect(isPendingLeadInvitationForMember(pendingProj, LEAD_TUNG)).toBe(true);
      expect(isPendingLeadInvitationForMember(pendingProj, ASSIGNEE_VY)).toBe(false);

      // Chuyên viên khác không thể bấm Nhận phụ trách thay Lead được mời
      const forbiddenAccept = acceptContractLeadInvitation({
        actor: ASSIGNEE_VY,
        project: pendingProj,
      });
      expect(forbiddenAccept.ok).toBe(false);

      // Lead được mời bấm Nhận phụ trách -> ACCEPTED + tạo membership PROJECT_LEAD (ẩn tiền mặc định)
      const accepted = acceptContractLeadInvitation({
        actor: LEAD_TUNG,
        project: pendingProj,
      });
      expect(accepted.ok).toBe(true);
      if (accepted.ok) {
        expect(accepted.updatedProject.leadAcceptanceStatus).toBe('ACCEPTED');
        expect(accepted.updatedProject.leadUid).toBe(LEAD_TUNG.uid);
        expect(accepted.leadMembership.role).toBe('PROJECT_LEAD');
        expect(accepted.leadMembership.canViewContractTotal).toBe(false);
        expect(accepted.leadMembership.canViewInstallmentAmounts).toBe(false);

        // Ngay sau khi nhận Lead, chưa có chuyên viên -> chưa đạt chuẩn 1 Lead + >=1 Chuyên viên
        const beforeTeam = evaluateContractTeamCompliance(accepted.updatedProject, [
          accepted.leadMembership,
        ]);
        expect(beforeTeam.hasAcceptedLead).toBe(true);
        expect(beforeTeam.hasAtLeastOneAssignee).toBe(false);
        expect(beforeTeam.isCompliant).toBe(false);
      }

      // Luồng Báo giao nhầm -> chuyển Admin xác nhận
      const reported = reportContractLeadMisassigned({
        actor: LEAD_TUNG,
        project: pendingProj,
        reason: 'Hợp đồng thuộc nhóm Tư vấn Doanh nghiệp, không phải nhóm của tôi.',
      });
      expect(reported.ok).toBe(true);
      if (reported.ok) {
        expect(reported.updatedProject.leadAcceptanceStatus).toBe('MISASSIGNED_REPORTED');
        expect(reported.updatedProject.leadUid).toBeNull();
        expect(reported.updatedProject.invitedLeadUid).toBeNull();
      }
    });
  });

  describe('Section 5: Team Formation Security Boundary', () => {
    it('allows Lead to multi-select active accounts strictly as non-financial PROJECT_ASSIGNEE and blocks privilege escalation', () => {
      const bundle = buildDemoProjectBundle();
      const proj003 = bundle.projects.find((p) => p.id === 'proj_hd-kna-003')!;

      // Assignee không phải Lead -> bị chặn lập nhóm
      const blocked = buildLeadAddedAssigneeMemberships({
        actor: ASSIGNEE_VY,
        project: proj003,
        existingMemberships: bundle.projectMemberships,
        workspaceMembers: ALL_MEMBERS,
        additions: [{ uid: ASSIGNEE_MINH.uid, workScopeNote: 'Soạn thảo hồ sơ' }],
      });
      expect(blocked.ok).toBe(false);

      // Lead của proj_hd-kna-003 thêm nhiều chuyên viên cùng lúc kèm ghi chú phần việc
      const added = buildLeadAddedAssigneeMemberships({
        actor: LEAD_TUNG,
        project: proj003,
        existingMemberships: bundle.projectMemberships,
        workspaceMembers: ALL_MEMBERS,
        additions: [
          { uid: ASSIGNEE_VY.uid, workScopeNote: 'Rà soát điều khoản pháp lý' },
          { uid: ASSIGNEE_MINH.uid, workScopeNote: 'Lập checklist chứng nhận xuất khẩu' },
        ],
      });
      expect(added.ok).toBe(true);
      if (added.ok) {
        expect(added.createdOrUpdated).toHaveLength(2);
        for (const mem of added.createdOrUpdated) {
          expect(mem.role).toBe('PROJECT_ASSIGNEE');
          expect(mem.canViewContractTotal).toBe(false);
          expect(mem.canViewInstallmentAmounts).toBe(false);
        }
        expect(added.createdOrUpdated[0].workScopeNote).toBe('Rà soát điều khoản pháp lý');

        // Kiểm tra cơ cấu nhóm đạt chuẩn 1 Lead + >=1 Chuyên viên
        const compliance = evaluateContractTeamCompliance(proj003, [
          ...bundle.projectMemberships,
          ...added.createdOrUpdated,
        ]);
        expect(compliance.isCompliant).toBe(true);
        expect(compliance.leadCount).toBe(1);
        expect(compliance.assigneeCount).toBeGreaterThanOrEqual(2);
      }
    });

    it('supports same user acting as Lead on Contract A and Assignee on Contract B simultaneously', () => {
      const bundle = buildDemoProjectBundle();
      const leadMemA = bundle.projectMemberships.find(
        (m) => m.projectId === 'proj_hd-kna-004' && m.uid === LEAD_TUNG.uid && m.active,
      );
      const assigneeMemB = bundle.projectMemberships.find(
        (m) => m.projectId === 'proj_hd-kna-001' && m.uid === LEAD_TUNG.uid && m.active,
      );
      expect(leadMemA?.role).toBe('PROJECT_LEAD');
      expect(assigneeMemB?.role).toBe('PROJECT_ASSIGNEE');
      // CFO là Lead của HD-2026-001
      const cfoLeadB = bundle.projectMemberships.find(
        (m) => m.projectId === 'proj_hd-kna-001' && m.uid === CFO_DUC.uid && m.active,
      );
      expect(cfoLeadB?.role).toBe('PROJECT_LEAD');
    });
  });

  describe('Section 7: Simplified My Tasks 4-Column Kanban', () => {
    it('defines exactly 4 Kanban columns matching V3.0 specification', () => {
      expect(MY_TASKS_KANBAN_COLUMNS.map((c) => c.title)).toEqual([
        'Mới giao',
        'Đang thực hiện',
        'Chờ Lead duyệt',
        'Hoàn thành',
      ]);
      expect(MY_TASKS_KANBAN_COLUMNS[0].statuses).toContain('ASSIGNED');
      expect(MY_TASKS_KANBAN_COLUMNS[1].statuses).toEqual(
        expect.arrayContaining(['IN_PROGRESS', 'BLOCKED', 'REVISION_REQUIRED', 'WAITING_CLIENT']),
      );
      expect(MY_TASKS_KANBAN_COLUMNS[2].statuses).toContain('SUBMITTED_FOR_REVIEW');
      expect(MY_TASKS_KANBAN_COLUMNS[3].statuses).toContain('COMPLETED');
    });
  });

  describe('Section 8: Admin-Approved Collection Forecast & 13-Week Min-Balance Impact', () => {
    it('defaults to ADMIN_APPROVAL_REQUIRED, keeps 13-week forecast unchanged while pending, and computes exact min-balance impact', () => {
      expect(DEFAULT_COLLECTION_FORECAST_POLICY).toBe('ADMIN_APPROVAL_REQUIRED');

      const bundle = buildDemoProjectBundle();
      const contract003 = DEMO_CONTRACTS.find((c) => c.id === 'hd-kna-003')!;
      // Test fallback when forecastUpdatePolicy is omitted -> must enforce ADMIN_APPROVAL_REQUIRED
      const proj003WithoutExplicitPolicy = {
        ...bundle.projects.find((p) => p.id === 'proj_hd-kna-003')!,
        forecastUpdatePolicy: undefined as unknown as ProjectRecord['forecastUpdatePolicy'],
      };
      const scheduleDot2 = bundle.collectionSchedules.find(
        (s) => s.id === buildCollectionScheduleId('hd-kna-003', 'DOT-2'),
      )!;
      const originalDueBefore = scheduleDot2.originalPaymentDueDate;

      const proposal = applyLeadCollectionDateUpdate({
        actor: LEAD_TUNG,
        project: proj003WithoutExplicitPolicy,
        contract: contract003,
        schedule: scheduleDot2,
        remainingReceivableAmount: 190_000_000,
        memberships: bundle.projectMemberships,
        nextLeadExpectedDate: '2027-01-12',
        reason: 'Khách hàng xác nhận lịch nghiệm thu nhà máy vào tuần 2 tháng 1.',
        forecastStartDateISO: '2026-12-11',
        adminRecipientUid: ROOT_ADMIN.uid,
      });

      expect(proposal.ok).toBe(true);
      if (!proposal.ok) return;

      // 1. Phải ở trạng thái PENDING_ADMIN_APPROVAL, không tự đổi effectiveForecastDate, không sửa hạn gốc
      expect(proposal.changeRecord.approvalStatus).toBe('PENDING_ADMIN_APPROVAL');
      expect(proposal.updatedSchedule.effectiveForecastDate).toBe(scheduleDot2.effectiveForecastDate);
      expect(proposal.updatedSchedule.originalPaymentDueDate).toBe(originalDueBefore);
      expect(proposal.updatedSchedule.pendingApprovalChangeId).toBe(proposal.changeRecord.id);

      // 2. Lead không có quyền xem tiền -> không bị rò rỉ quyền xem số tiền
      expect(
        canViewProjectFinancialAmounts(
          LEAD_TUNG,
          'proj_hd-kna-003',
          bundle.projectMemberships,
          'installment_amounts',
        ),
      ).toBe(false);

      // 3. Tính tác động đến số dư thấp nhất 13 tuần cho Admin xem trước khi duyệt
      const schedulesWithPending = bundle.collectionSchedules.map((s) =>
        s.id === scheduleDot2.id ? proposal.updatedSchedule : s,
      );
      const impact = computeForecastChangeMinBalanceImpact({
        change: proposal.changeRecord,
        openingBalanceAmount: DEMO_WORKSPACE.openingBalanceAmount,
        openingBalanceDate: DEMO_WORKSPACE.openingBalanceDate,
        startDateISO: '2026-12-11',
        contracts: DEMO_CONTRACTS,
        expenses: DEMO_EXPENSES,
        transactions: DEMO_TRANSACTIONS,
        receiptAllocations: DEMO_RECEIPT_ALLOCATIONS,
        bankAccounts: DEMO_BANK_ACCOUNTS,
        referenceDateISO: '2026-12-11',
        cutoffDateISO: '2026-12-11',
        collectionSchedules: schedulesWithPending,
        investments: DEMO_INVESTMENTS,
        investmentCashflows: DEMO_INVESTMENT_CASHFLOWS,
      });

      expect(impact.newDate).toBe('2027-01-12');
      expect(impact.amount).toBe(190_000_000);
      expect(impact.newForecastWeek).toBeGreaterThanOrEqual(1);
      expect(impact.newForecastWeek).toBeLessThanOrEqual(13);
      expect(impact.minBalanceDeltaVnd).toBe(
        impact.afterMinBalanceVnd - impact.beforeMinBalanceVnd,
      );

      // 4. Trước khi Admin duyệt: Forecast 13T bằng đúng beforeMinBalanceVnd
      const beforeFc = compute13WeekForecast({
        openingBalanceAmount: DEMO_WORKSPACE.openingBalanceAmount,
        openingBalanceDate: DEMO_WORKSPACE.openingBalanceDate,
        startDateISO: '2026-12-11',
        entityFilter: 'ALL',
        contracts: DEMO_CONTRACTS,
        expenses: DEMO_EXPENSES,
        transactions: DEMO_TRANSACTIONS,
        receiptAllocations: DEMO_RECEIPT_ALLOCATIONS,
        bankAccounts: DEMO_BANK_ACCOUNTS,
        referenceDateISO: '2026-12-11',
        cutoffDateISO: '2026-12-11',
        projectCollectionSchedules: schedulesWithPending.map((s) => ({
          contractId: s.contractId,
          installmentCode: s.installmentCode,
          effectiveForecastDate: s.effectiveForecastDate,
          originalPaymentDueDate: s.originalPaymentDueDate,
          leadExpectedCollectionDate: s.leadExpectedCollectionDate,
          certaintyLevel: s.certaintyLevel,
          pendingApprovalChangeId: s.pendingApprovalChangeId ?? null,
        })),
        investments: DEMO_INVESTMENTS,
        investmentCashflows: DEMO_INVESTMENT_CASHFLOWS,
      });
      const beforeMinClosing = Math.min(...beforeFc.buckets.map((b) => b.closingBalance));
      expect(beforeMinClosing).toBe(impact.beforeMinBalanceVnd);

      // 5. Sau khi Admin phê duyệt -> Forecast 13T thay đổi khớp 100% afterMinBalanceVnd!
      const reviewed = reviewPendingCollectionForecastChange({
        admin: ROOT_ADMIN,
        schedule: proposal.updatedSchedule,
        change: proposal.changeRecord,
        decision: 'APPROVED',
        reviewNote: 'Admin xác nhận đưa vào Dự báo 13 tuần.',
      });
      expect(reviewed.ok).toBe(true);
      if (!reviewed.ok) return;

      expect(reviewed.updatedSchedule.effectiveForecastDate).toBe('2027-01-12');
      expect(reviewed.updatedSchedule.originalPaymentDueDate).toBe(originalDueBefore);

      const schedulesAfterApproval = bundle.collectionSchedules.map((s) =>
        s.id === scheduleDot2.id ? reviewed.updatedSchedule : s,
      );
      const afterFc = compute13WeekForecast({
        openingBalanceAmount: DEMO_WORKSPACE.openingBalanceAmount,
        openingBalanceDate: DEMO_WORKSPACE.openingBalanceDate,
        startDateISO: '2026-12-11',
        entityFilter: 'ALL',
        contracts: DEMO_CONTRACTS,
        expenses: DEMO_EXPENSES,
        transactions: DEMO_TRANSACTIONS,
        receiptAllocations: DEMO_RECEIPT_ALLOCATIONS,
        bankAccounts: DEMO_BANK_ACCOUNTS,
        referenceDateISO: '2026-12-11',
        cutoffDateISO: '2026-12-11',
        projectCollectionSchedules: schedulesAfterApproval.map((s) => ({
          contractId: s.contractId,
          installmentCode: s.installmentCode,
          effectiveForecastDate: s.effectiveForecastDate,
          originalPaymentDueDate: s.originalPaymentDueDate,
          leadExpectedCollectionDate: s.leadExpectedCollectionDate,
          certaintyLevel: s.certaintyLevel,
          pendingApprovalChangeId: s.pendingApprovalChangeId ?? null,
        })),
        investments: DEMO_INVESTMENTS,
        investmentCashflows: DEMO_INVESTMENT_CASHFLOWS,
      });
      const afterMinClosing = Math.min(...afterFc.buckets.map((b) => b.closingBalance));
      expect(afterMinClosing).toBe(impact.afterMinBalanceVnd);
    });
  });
});
