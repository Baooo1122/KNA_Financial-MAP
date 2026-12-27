import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FolderKanban,
  Inbox,
  UserPlus,
  Users,
  Wallet,
  XCircle,
} from 'lucide-react';
import {
  AlertBanner,
  Button,
  Card,
  FormField,
  KpiCard,
  ModalDialog,
  PageHeader,
  StatusBadge,
  TextareaInput,
  TextInput,
} from '../design-system/index.ts';
import { useFinance } from '../context/FinanceContext.tsx';
import { computeContractSummary, formatDateVN } from '../domain/engine.ts';
import {
  computeProjectOperationalAlerts,
  computeProjectProgress,
  evaluateContractTeamCompliance,
  isPendingLeadInvitationForMember,
  isSoleSystemAdmin,
  type ProjectStatus,
} from '../domain/projectManagement.ts';

const PROJECT_STATUS_LABELS: Record<
  ProjectStatus,
  { label: string; tone: 'neutral' | 'info' | 'warning' | 'danger' | 'success' }
> = {
  PLANNING: { label: 'Khởi tạo', tone: 'neutral' },
  IN_PROGRESS: { label: 'Đang triển khai', tone: 'info' },
  AT_RISK: { label: 'Có nguy cơ trễ', tone: 'danger' },
  WAITING_ACCEPTANCE: { label: 'Chờ nghiệm thu', tone: 'warning' },
  COMPLETED: { label: 'Hoàn tất', tone: 'success' },
  ON_HOLD: { label: 'Tạm dừng', tone: 'warning' },
  CANCELLED: { label: 'Đã hủy', tone: 'neutral' },
};

export default function MyProjectsView() {
  const {
    activeV22Member,
    contracts,
    transactions,
    receiptAllocations,
    allocationAnalysis,
    reconciliationOverrides,
    projects,
    projectMemberships,
    projectTasks,
    deadlineChangeRequests,
    collectionSchedules,
    referenceDateISO,
    openProjectWorkspace,
    requestMemberInviteFromLead,
    acceptContractLeadInvite,
    reportMisassignedContractLead,
  } = useFinance();

  const isAdmin = isSoleSystemAdmin(activeV22Member);

  // Đề nghị mời thành viên (chỉ cần email + nội dung đề xuất)
  const [inviteProjectId, setInviteProjectId] = useState<string | null>(null);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteReason, setInviteReason] = useState('');
  const [sendingInvite, setSendingInvite] = useState(false);

  // Báo giao nhầm Lead
  const [misassignedProjectId, setMisassignedProjectId] = useState<string | null>(null);
  const [misassignedReason, setMisassignedReason] = useState('');
  const [submittingMisassigned, setSubmittingMisassigned] = useState(false);
  const [acceptingProjectId, setAcceptingProjectId] = useState<string | null>(null);

  // Mục "Chờ tôi nhận" (Section 4 — áp dụng cho cả Tư vấn thường xuyên & Project)
  const pendingMyAcceptance = useMemo(() => {
    if (!activeV22Member) return [];
    return projects.filter((p) => isPendingLeadInvitationForMember(p, activeV22Member));
  }, [projects, activeV22Member]);

  const myLeadProjects = useMemo(() => {
    if (!activeV22Member) return [];
    if (isAdmin) {
      return projects.filter(
        (p) =>
          p.leadAcceptanceStatus !== 'PENDING_LEAD_ACCEPTANCE' ||
          p.invitedLeadUid !== activeV22Member.uid,
      );
    }
    return projects.filter((p) => {
      if (isPendingLeadInvitationForMember(p, activeV22Member)) return false;
      if (p.leadUid === activeV22Member.uid) return true;
      return projectMemberships.some(
        (m) =>
          m.projectId === p.id &&
          m.uid === activeV22Member.uid &&
          m.role === 'PROJECT_LEAD' &&
          m.active,
      );
    });
  }, [activeV22Member, isAdmin, projects, projectMemberships]);

  // Các hợp đồng tôi tham gia với vai trò Chuyên viên (để minh họa 1 người vừa là Lead ở HĐ A vừa là Chuyên viên ở HĐ B)
  const myAssigneeOnlyProjects = useMemo(() => {
    if (!activeV22Member || isAdmin) return [];
    const leadIds = new Set(myLeadProjects.map((p) => p.id));
    return projects.filter(
      (p) =>
        !leadIds.has(p.id) &&
        projectMemberships.some(
          (m) =>
            m.projectId === p.id &&
            m.uid === activeV22Member.uid &&
            m.role === 'PROJECT_ASSIGNEE' &&
            m.active,
        ),
    );
  }, [activeV22Member, isAdmin, myLeadProjects, projects, projectMemberships]);

  const enrichedProjects = useMemo(() => {
    return myLeadProjects.map((project) => {
      const contract = contracts.find((c) => c.id === project.contractId) ?? null;
      const contractSummary = contract
        ? computeContractSummary(
            contract,
            transactions,
            referenceDateISO,
            receiptAllocations,
            allocationAnalysis,
            { reconciliationOverrides },
          )
        : undefined;
      const tasks = projectTasks.filter((t) => t.projectId === project.id);
      const pendingExts = deadlineChangeRequests.filter(
        (r) => r.projectId === project.id && r.status === 'PENDING',
      );
      const schedules = collectionSchedules.filter((s) => s.projectId === project.id);
      const members = projectMemberships.filter(
        (m) => m.projectId === project.id && m.active,
      );
      const compliance = evaluateContractTeamCompliance(project, projectMemberships);
      const progress = computeProjectProgress(tasks, referenceDateISO);
      const alerts = computeProjectOperationalAlerts({
        project,
        tasks,
        schedules,
        referenceDateISO,
        contractSummary,
        viewer: activeV22Member,
        memberships: projectMemberships,
      });
      const nextCollection = schedules.find((s) => {
        const matchedInst = contractSummary?.installmentStates.find(
          (i) => i.code === s.installmentCode,
        );
        return matchedInst ? !matchedInst.isPaid : !s.actualReceiptDate;
      });
      return {
        project,
        tasks,
        pendingExts,
        schedules,
        members,
        compliance,
        progress,
        alerts,
        nextCollection,
      };
    });
  }, [
    myLeadProjects,
    contracts,
    transactions,
    receiptAllocations,
    allocationAnalysis,
    reconciliationOverrides,
    projectTasks,
    deadlineChangeRequests,
    collectionSchedules,
    projectMemberships,
    activeV22Member,
    referenceDateISO,
  ]);

  const totals = useMemo(() => {
    return {
      pendingAccept: pendingMyAcceptance.length,
      totalProjects: enrichedProjects.length,
      pendingReviews: enrichedProjects.reduce((s, p) => s + p.progress.submittedForReviewCount, 0),
      pendingExtensions: enrichedProjects.reduce((s, p) => s + p.pendingExts.length, 0),
      overdueTasks: enrichedProjects.reduce((s, p) => s + p.progress.overdueTaskCount, 0),
    };
  }, [enrichedProjects, pendingMyAcceptance.length]);

  const handleAcceptLead = async (projectId: string) => {
    setAcceptingProjectId(projectId);
    try {
      await acceptContractLeadInvite(projectId);
    } finally {
      setAcceptingProjectId(null);
    }
  };

  const handleReportMisassigned = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!misassignedProjectId || misassignedReason.trim().length < 3) return;
    setSubmittingMisassigned(true);
    try {
      const res = await reportMisassignedContractLead({
        projectId: misassignedProjectId,
        reason: misassignedReason.trim(),
      });
      if (res.ok) {
        setMisassignedProjectId(null);
        setMisassignedReason('');
      }
    } finally {
      setSubmittingMisassigned(false);
    }
  };

  const handleInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inviteProjectId || !inviteEmail.trim() || !inviteReason.trim()) {
      return;
    }
    setSendingInvite(true);
    try {
      const res = await requestMemberInviteFromLead({
        projectId: inviteProjectId,
        requestedEmail: inviteEmail.trim(),
        reason: inviteReason.trim(),
      });
      if (res.ok) {
        setInviteProjectId(null);
        setInviteEmail('');
        setInviteReason('');
      }
    } finally {
      setSendingInvite(false);
    }
  };

  return (
    <div className="space-y-5 sm:space-y-6">
      <PageHeader
        title="Hợp đồng tôi phụ trách"
        meta={
          <>
            <span>Phụ trách: {activeV22Member?.displayName || '—'}</span>
            <span aria-hidden="true">·</span>
            <span>Tiếp nhận hợp đồng, lập nhóm chuyên viên, giao việc &amp; đề xuất ngày dự kiến thu</span>
          </>
        }
      />

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <KpiCard
          label="Chờ tôi nhận"
          value={totals.pendingAccept}
          tone={totals.pendingAccept > 0 ? 'warning' : 'default'}
        />
        <KpiCard label="Hợp đồng đang phụ trách" value={totals.totalProjects} tone="brand" />
        <KpiCard
          label="Chờ Lead duyệt (kết quả & gia hạn)"
          value={totals.pendingReviews + totals.pendingExtensions}
          tone={totals.pendingReviews + totals.pendingExtensions > 0 ? 'warning' : 'default'}
        />
        <KpiCard
          label="Công việc quá hạn"
          value={totals.overdueTasks}
          tone={totals.overdueTasks > 0 ? 'negative' : 'positive'}
        />
      </div>

      {/* SECTION 4: MỤC CHỜ TÔI NHẬN (NHẬN PHỤ TRÁCH / BÁO GIAO NHẦM) */}
      {pendingMyAcceptance.length > 0 && (
        <Card padding="md" className="space-y-3 border-[#DF8B42]/50 bg-[#FFFDF9]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Inbox className="w-4 h-4 text-[#DF8B42]" />
              <h2 className="text-sm font-semibold text-[#232B78]">
                Chờ tôi nhận ({pendingMyAcceptance.length})
              </h2>
            </div>
            <span className="text-xs text-[#64748B]">
              Sau khi bấm <strong>Nhận phụ trách</strong>, hệ thống tự động mở màn hình Lập nhóm &amp; Giao việc.
            </span>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            {pendingMyAcceptance.map((proj) => (
              <div
                key={proj.id}
                className="rounded-[10px] border border-[#F3D5B5] bg-white p-4 space-y-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-mono text-xs font-bold text-[#232B78]">
                        {proj.contractCode}
                      </span>
                      <StatusBadge tone={proj.contractClass === 'RETAINER' ? 'info' : 'brand'}>
                        {proj.contractClass === 'RETAINER' ? 'Tư vấn thường xuyên' : 'Project'}
                      </StatusBadge>
                      <StatusBadge tone="warning">Chờ bạn xác nhận Lead</StatusBadge>
                    </div>
                    <h3 className="text-sm font-semibold text-[#111827]">{proj.title}</h3>
                    <p className="text-xs text-[#64748B]">{proj.customerName}</p>
                    {proj.matchedOwnerText && (
                      <p className="text-[11px] text-[#475569]">
                        Người phụ trách trên Google Sheets: <strong>{proj.matchedOwnerText}</strong>
                      </p>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[#EEF1F9]">
                  <Button
                    variant="primary"
                    size="sm"
                    leftIcon={<CheckCircle2 className="w-3.5 h-3.5" />}
                    loading={acceptingProjectId === proj.id}
                    onClick={() => handleAcceptLead(proj.id)}
                  >
                    Nhận phụ trách
                  </Button>
                  <Button
                    variant="danger"
                    size="sm"
                    leftIcon={<XCircle className="w-3.5 h-3.5" />}
                    onClick={() => {
                      setMisassignedProjectId(proj.id);
                      setMisassignedReason('');
                    }}
                  >
                    Báo giao nhầm
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* DANH SÁCH HỢP ĐỒNG ĐANG PHỤ TRÁCH (LEAD) */}
      {enrichedProjects.length === 0 ? (
        <Card padding="lg" className="text-center text-sm text-[#64748B]">
          {pendingMyAcceptance.length > 0
            ? 'Bạn có hợp đồng mới ở mục "Chờ tôi nhận" phía trên. Bấm Nhận phụ trách để bắt đầu lập nhóm & giao việc.'
            : 'Bạn chưa phụ trách hợp đồng nào với vai trò Lead.'}
        </Card>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {enrichedProjects.map(
            ({ project, progress, pendingExts, members, compliance, alerts, nextCollection }) => {
              const statusMeta = PROJECT_STATUS_LABELS[project.status] ?? {
                label: 'Đang theo dõi',
                tone: 'neutral' as const,
              };
              const isRetainer = project.contractClass === 'RETAINER';
              return (
                <Card key={project.id} padding="md" className="space-y-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono text-xs font-bold text-[#232B78]">
                          {project.contractCode}
                        </span>
                        <StatusBadge tone={isRetainer ? 'info' : 'brand'}>
                          {isRetainer ? 'Tư vấn thường xuyên' : 'Project'}
                        </StatusBadge>
                        <StatusBadge tone={statusMeta.tone}>{statusMeta.label}</StatusBadge>
                        {project.isLockedByAdmin && (
                          <StatusBadge tone="warning">Admin khóa tạm</StatusBadge>
                        )}
                      </div>
                      <h2 className="text-sm font-semibold text-[#111827] mt-1">{project.title}</h2>
                      <p className="text-xs text-[#64748B] mt-0.5">{project.customerName}</p>
                    </div>
                    <div className="text-right font-mono shrink-0">
                      <p className="text-lg font-bold text-[#232B78]">{progress.workProgressPct}%</p>
                      <p className="text-[11px] text-[#64748B]">
                        {progress.completedTaskCount}/{progress.validTaskCount} việc
                      </p>
                    </div>
                  </div>

                  <div className="h-2 rounded-full bg-[#EEF1F9] overflow-hidden">
                    <div
                      className="h-full bg-[#232B78] rounded-full"
                      style={{ width: `${progress.workProgressPct}%` }}
                    />
                  </div>

                  {!compliance.isCompliant && compliance.missingLabel && (
                    <AlertBanner tone="warning" title="Chưa đủ cơ cấu nhóm triển khai (1 Lead + ≥1 Chuyên viên)">
                      {compliance.missingLabel}. Mở <strong>Lập nhóm &amp; Giao việc</strong> để bổ sung chuyên viên.
                    </AlertBanner>
                  )}

                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
                    <div className="rounded-[8px] bg-[#F8FAFC] border border-[#E6EBF7] px-2.5 py-2">
                      <span className="text-[11px] text-[#64748B] block">Cơ cấu nhóm</span>
                      <span className="font-semibold text-[#232B78] inline-flex items-center gap-1">
                        <Users className="w-3.5 h-3.5" />
                        {compliance.leadCount} Lead · {compliance.assigneeCount} CV
                      </span>
                    </div>
                    <div className="rounded-[8px] bg-[#F8FAFC] border border-[#E6EBF7] px-2.5 py-2">
                      <span className="text-[11px] text-[#64748B] block">Ngày thu kế tiếp</span>
                      <span className="font-mono font-semibold text-[#1577AA]">
                        {nextCollection?.effectiveForecastDate
                          ? formatDateVN(nextCollection.effectiveForecastDate)
                          : 'Chưa có'}
                      </span>
                    </div>
                    <div className="rounded-[8px] bg-[#F8FAFC] border border-[#E6EBF7] px-2.5 py-2">
                      <span className="text-[11px] text-[#64748B] block">Chờ Lead xử lý</span>
                      <span className="font-semibold text-[#9A4A10]">
                        {progress.submittedForReviewCount + pendingExts.length} mục
                      </span>
                    </div>
                  </div>

                  {alerts.length > 0 && (
                    <p className="text-xs text-[#9A4A10] flex items-center gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                      {alerts[0].title}
                      {alerts.length > 1 ? ` (+${alerts.length - 1} cảnh báo khác)` : ''}
                    </p>
                  )}

                  <div className="pt-2 border-t border-[#E6EBF7] flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Button
                        variant="primary"
                        size="sm"
                        leftIcon={<FolderKanban className="w-3.5 h-3.5" />}
                        onClick={() =>
                          openProjectWorkspace(
                            project.id,
                            !compliance.hasAtLeastOneAssignee ? 'overview' : 'tasks',
                          )
                        }
                      >
                        {!compliance.hasAtLeastOneAssignee ? 'Lập nhóm & Giao việc' : 'Mở hợp đồng'}
                      </Button>
                      <Button
                        variant="secondary"
                        size="sm"
                        leftIcon={<Users className="w-3.5 h-3.5" />}
                        onClick={() => openProjectWorkspace(project.id, 'overview')}
                      >
                        Lập nhóm ({members.length})
                      </Button>
                      <Button
                        variant="secondary"
                        size="sm"
                        leftIcon={<Wallet className="w-3.5 h-3.5" />}
                        onClick={() => openProjectWorkspace(project.id, 'collection_plan')}
                      >
                        Dự báo ngày thu
                      </Button>
                    </div>
                    {!isAdmin && (
                      <Button
                        variant="ghost"
                        size="sm"
                        leftIcon={<UserPlus className="w-3.5 h-3.5" />}
                        onClick={() => setInviteProjectId(project.id)}
                      >
                        Đề nghị mời thành viên
                      </Button>
                    )}
                  </div>
                </Card>
              );
            },
          )}
        </div>
      )}

      {/* HỢP ĐỒNG THAM GIA VỚI VAI TRÒ CHUYÊN VIÊN (KHÔNG PHẢI LEAD) */}
      {myAssigneeOnlyProjects.length > 0 && (
        <div className="space-y-2.5">
          <h2 className="text-sm font-semibold text-[#232B78]">
            Hợp đồng tôi tham gia với vai trò Chuyên viên ({myAssigneeOnlyProjects.length})
          </h2>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            {myAssigneeOnlyProjects.map((proj) => (
              <Card key={proj.id} padding="md" className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-mono text-xs font-bold text-[#232B78]">
                      {proj.contractCode}
                    </span>
                    <StatusBadge tone="neutral">Chuyên viên pháp lý</StatusBadge>
                    <StatusBadge tone={proj.contractClass === 'RETAINER' ? 'info' : 'brand'}>
                      {proj.contractClass === 'RETAINER' ? 'Tư vấn thường xuyên' : 'Project'}
                    </StatusBadge>
                  </div>
                  <p className="text-xs font-semibold text-[#111827] mt-1 truncate">{proj.title}</p>
                  <p className="text-[11px] text-[#64748B]">
                    {proj.customerName} · Lead: {proj.leadName || 'Chưa xác định'}
                  </p>
                </div>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => openProjectWorkspace(proj.id, 'tasks')}
                >
                  Xem công việc
                </Button>
              </Card>
            ))}
          </div>
        </div>
      )}

      {/* MODAL BÁO GIAO NHẦM LEAD */}
      <ModalDialog
        open={Boolean(misassignedProjectId)}
        onClose={() => setMisassignedProjectId(null)}
        title="Báo giao nhầm hợp đồng"
        subtitle="Hệ thống sẽ chuyển hợp đồng về Admin để xác nhận và chỉ định lại đúng người phụ trách."
        footer={
          <>
            <Button variant="secondary" size="sm" onClick={() => setMisassignedProjectId(null)}>
              Hủy
            </Button>
            <Button
              variant="danger"
              size="sm"
              loading={submittingMisassigned}
              disabled={misassignedReason.trim().length < 3}
              onClick={(e) => handleReportMisassigned(e)}
            >
              Gửi báo giao nhầm cho Admin
            </Button>
          </>
        }
      >
        <form onSubmit={handleReportMisassigned} className="space-y-3">
          <FormField label="Lý do / Gợi ý người phụ trách đúng" required>
            <TextareaInput
              rows={3}
              value={misassignedReason}
              onChange={(e) => setMisassignedReason(e.target.value)}
              placeholder="Ví dụ: Hợp đồng này do nhóm Tư vấn Doanh nghiệp phụ trách, đề nghị Admin chuyển cho chị Lan."
            />
          </FormField>
        </form>
      </ModalDialog>

      {/* MODAL ĐỀ NGHỊ MỜI THÀNH VIÊN MỚI (SECTION 5: CHỈ NHẬP EMAIL + NỘI DUNG ĐỀ XUẤT) */}
      <ModalDialog
        open={Boolean(inviteProjectId)}
        onClose={() => setInviteProjectId(null)}
        title="Đề nghị mời thành viên chưa có tài khoản"
        subtitle="Yêu cầu sẽ gửi thẳng đến hộp Phê duyệt của Admin để tạo tài khoản và cấp quyền. Lead không tự cấp quyền hệ thống."
        footer={
          <>
            <Button variant="secondary" size="sm" onClick={() => setInviteProjectId(null)}>
              Hủy
            </Button>
            <Button
              variant="primary"
              size="sm"
              loading={sendingInvite}
              disabled={!inviteEmail.trim() || inviteReason.trim().length < 3}
              onClick={(e) => handleInvite(e)}
            >
              Gửi đề nghị cho Admin
            </Button>
          </>
        }
      >
        <form onSubmit={handleInvite} className="space-y-3">
          <FormField label="Email nhân sự" required>
            <TextInput
              type="email"
              value={inviteEmail}
              onChange={(e) => setInviteEmail(e.target.value)}
              placeholder="ten.nhansu@k-capital.vn"
            />
          </FormField>
          <FormField label="Nội dung đề xuất" required>
            <TextareaInput
              rows={3}
              value={inviteReason}
              onChange={(e) => setInviteReason(e.target.value)}
              placeholder="Ví dụ: Mời chuyên viên pháp lý hỗ trợ soạn thảo hồ sơ hợp đồng này..."
            />
          </FormField>
        </form>
      </ModalDialog>
    </div>
  );
}
