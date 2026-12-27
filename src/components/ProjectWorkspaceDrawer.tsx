import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  ExternalLink,
  FileText,
  FolderKanban,
  History,
  Kanban,
  List,
  Lock,
  LockOpen,
  Plus,
  Save,
  Search,
  Send,
  ShieldAlert,
  Table2,
  Trash2,
  UserMinus,
  UserPlus,
  Wallet,
} from 'lucide-react';
import {
  AlertBanner,
  Button,
  Card,
  FormField,
  ModalDialog,
  SegmentedTabs,
  SelectInput,
  SlideOverDrawer,
  StatusBadge,
  TextareaInput,
  TextInput,
} from '../design-system/index.ts';
import { useFinance } from '../context/FinanceContext.tsx';
import { computeContractSummary, formatDateVN, formatVND, safeExternalUrl } from '../domain/engine.ts';
import {
  buildCollectionScheduleId,
  canAssignProjectLead,
  canManageProjectTasks,
  canUpdateExpectedCollectionDate,
  canViewProjectFinancialAmounts,
  computeForecastWeekIndex,
  computeProjectOperationalAlerts,
  computeProjectProgress,
  evaluateContractTeamCompliance,
  formatReconciliationNoticeForAudience,
  getMemberProjectRole,
  getVisibleProjectWorkspaceTabs,
  isSoleSystemAdmin,
  PROJECT_HISTORY_EVENT_LABELS,
  projectSafeProgressHistoryForMember,
  resolveFinancialMessageAudience,
  suggestCollectionDateFromTerms,
  TASK_PRIORITY_META,
  TASK_STATUS_META,
  type ClientAcceptanceStatus,
  type CollectionCertaintyLevel,
  type PaymentEligibilityStatus,
  type ProjectStatus,
  type ProjectTask,
  type ProjectWorkspaceTabId,
  type TaskPriority,
} from '../domain/projectManagement.ts';

type ProgressViewMode = 'LIST' | 'KANBAN' | 'TIMELINE' | 'CALENDAR';

export function ProjectWorkspaceDrawer() {
  const {
    activeProjectWorkspace,
    closeProjectWorkspace,
    activeV22Member,
    v22Members,
    contracts,
    transactions,
    receiptAllocations,
    allocationAnalysis,
    reconciliationOverrides,
    openReconciliationModal,
    projects,
    projectMemberships,
    projectTasks,
    deadlineChangeRequests,
    collectionSchedules,
    collectionForecastChanges,
    projectProgressHistory,
    projectReminderSettings,
    referenceDateISO,
    cutoffDateISO,
    revokeProjectMembership,
    toggleProjectAdminLock,
    updateProjectForecastPolicy,
    updateProjectReminderSettings,
    updateProjectStatuses,
    requestMemberInviteFromLead,
    addProjectTeamMembersByLead,
    createProjectTasksBatch,
    getForecastChangeMinBalanceImpact,
    createProjectTask,
    duplicateProjectTask,
    updateProjectTask,
    transitionProjectTaskStatus,
    reviewTaskDeliverable,
    updateTaskDeadlineByLead,
    decideDeadlineExtensionRequest,
    updateProjectCollectionSchedule,
    reviewCollectionForecastChange,
    assignProjectLead,
  } = useFinance();

  const project = useMemo(
    () =>
      activeProjectWorkspace
        ? projects.find((p) => p.id === activeProjectWorkspace.projectId) ?? null
        : null,
    [activeProjectWorkspace, projects],
  );

  const contract = useMemo(
    () => (project ? contracts.find((c) => c.id === project.contractId) ?? null : null),
    [project, contracts],
  );

  const isAdmin = isSoleSystemAdmin(activeV22Member);
  const memberRole =
    project && activeV22Member
      ? isAdmin
        ? 'ADMIN'
        : getMemberProjectRole(activeV22Member.uid, project.id, projectMemberships)
      : null;
  const visibleTabs = useMemo(
    () =>
      project
        ? getVisibleProjectWorkspaceTabs(activeV22Member, project.id, projectMemberships)
        : [],
    [activeV22Member, project, projectMemberships],
  );

  const [activeTab, setActiveTab] = useState<ProjectWorkspaceTabId>('overview');
  const [progressView, setProgressView] = useState<ProgressViewMode>('LIST');
  const [taskStatusFilter, setTaskStatusFilter] = useState<string>('ALL');

  // Create Task Modal (Form nhanh + Mở rộng Brief 6 phần & Tùy chọn nâng cao)
  const [showCreateTask, setShowCreateTask] = useState(false);
  const [showAdvancedTaskFields, setShowAdvancedTaskFields] = useState(false);
  const [newTaskTitle, setNewTaskTitle] = useState('');
  const [newTaskAssignee, setNewTaskAssignee] = useState('');
  const [newTaskCollaborators, setNewTaskCollaborators] = useState<string[]>([]);
  const [newTaskPriority, setNewTaskPriority] = useState<TaskPriority>('NORMAL');
  const [newTaskWeight, setNewTaskWeight] = useState('1');
  const [newTaskDeadline, setNewTaskDeadline] = useState('');
  const [newTaskInstallment, setNewTaskInstallment] = useState('');
  const [briefObjective, setBriefObjective] = useState('');
  const [briefScope, setBriefScope] = useState('');
  const [briefChecklistText, setBriefChecklistText] = useState('');
  const [briefDeliverables, setBriefDeliverables] = useState('');
  const [briefRefUrl, setBriefRefUrl] = useState('');
  const [briefLeadNotes, setBriefLeadNotes] = useState('');
  const [creatingTask, setCreatingTask] = useState(false);

  // Batch Table Assignment Modal (Giao nhiều việc cùng lúc)
  interface BatchTaskRowDraft {
    key: string;
    title: string;
    assigneeUid: string;
    deadline: string;
    deliverables: string;
    installmentCode: string;
    priority: TaskPriority;
  }
  const [showBatchTasksModal, setShowBatchTasksModal] = useState(false);
  const [batchRows, setBatchRows] = useState<BatchTaskRowDraft[]>([]);
  const [savingBatchTasks, setSavingBatchTasks] = useState(false);
  const [batchDraftStatus, setBatchDraftStatus] = useState<string | null>(null);

  // Quick Team Formation (Section 5: Lead tìm kiếm & chọn nhiều thành viên đã có tài khoản)
  const [memberSearchQuery, setMemberSearchQuery] = useState('');
  const [selectedTeamUids, setSelectedTeamUids] = useState<Record<string, boolean>>({});
  const [memberScopeNotes, setMemberScopeNotes] = useState<Record<string, string>>({});
  const [addingTeamMembers, setAddingTeamMembers] = useState(false);

  // Deadline edit modal
  const [deadlineTask, setDeadlineTask] = useState<ProjectTask | null>(null);
  const [newDeadlineInput, setNewDeadlineInput] = useState('');
  const [deadlineReasonInput, setDeadlineReasonInput] = useState('');
  const [savingDeadline, setSavingDeadline] = useState(false);

  // Deliverable review modal
  const [reviewTask, setReviewTask] = useState<ProjectTask | null>(null);
  const [reviewDecision, setReviewDecision] = useState<'approved' | 'revision_required'>('approved');
  const [reviewNote, setReviewNote] = useState('');
  const [savingReview, setSavingReview] = useState(false);

  // Extension request counter-propose input
  const [extDecisionId, setExtDecisionId] = useState<string | null>(null);
  const [extCounterDate, setExtCounterDate] = useState('');
  const [extNote, setExtNote] = useState('');

  // Invite request modal (Lead -> Admin: chỉ cần email + nội dung đề xuất)
  const [showInviteModal, setShowInviteModal] = useState(false);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteReason, setInviteReason] = useState('');
  const [sendingInvite, setSendingInvite] = useState(false);

  // Collection schedule editing state per installment
  const [editingInstallmentCode, setEditingInstallmentCode] = useState<string | null>(null);
  const [showCollectionAdvanced, setShowCollectionAdvanced] = useState(false);
  const [colWorkDate, setColWorkDate] = useState('');
  const [colAcceptDate, setColAcceptDate] = useState('');
  const [colExpectedDate, setColExpectedDate] = useState('');
  const [colCertainty, setColCertainty] = useState<CollectionCertaintyLevel>('MEDIUM');
  const [colImpactNote, setColImpactNote] = useState('');
  const [colReason, setColReason] = useState('');
  const [savingCol, setSavingCol] = useState(false);

  useEffect(() => {
    if (!activeProjectWorkspace) return;
    const requested = activeProjectWorkspace.initialTab ?? 'overview';
    if (visibleTabs.includes(requested)) {
      setActiveTab(requested);
    } else if (visibleTabs.length > 0) {
      setActiveTab(visibleTabs[0]);
    }
  }, [activeProjectWorkspace, visibleTabs]);

  const canManage = project
    ? canManageProjectTasks(activeV22Member, project, projectMemberships)
    : false;
  const canUpdateCol = project
    ? canUpdateExpectedCollectionDate(activeV22Member, project, projectMemberships)
    : false;
  const financialVisibility = project
    ? {
        canViewContractTotal: canViewProjectFinancialAmounts(
          activeV22Member,
          project.id,
          projectMemberships,
          'contract_total',
        ),
        canViewInstallmentAmounts: canViewProjectFinancialAmounts(
          activeV22Member,
          project.id,
          projectMemberships,
          'installment_amounts',
        ),
      }
    : { canViewContractTotal: false, canViewInstallmentAmounts: false };

  const members = useMemo(
    () => (project ? projectMemberships.filter((m) => m.projectId === project.id) : []),
    [project, projectMemberships],
  );
  const activeMembers = useMemo(() => members.filter((m) => m.active), [members]);

  const tasks = useMemo(
    () => (project ? projectTasks.filter((t) => t.projectId === project.id) : []),
    [project, projectTasks],
  );
  const filteredTasks = useMemo(() => {
    if (taskStatusFilter === 'ALL') return tasks;
    return tasks.filter((t) => t.status === taskStatusFilter);
  }, [tasks, taskStatusFilter]);

  const pendingExtensions = useMemo(
    () =>
      project
        ? deadlineChangeRequests.filter(
            (r) => r.projectId === project.id && r.status === 'PENDING',
          )
        : [],
    [project, deadlineChangeRequests],
  );

  const schedules = useMemo(
    () => (project ? collectionSchedules.filter((s) => s.projectId === project.id) : []),
    [project, collectionSchedules],
  );

  const forecastChanges = useMemo(
    () => (project ? collectionForecastChanges.filter((c) => c.projectId === project.id) : []),
    [project, collectionForecastChanges],
  );

  const contractSummary = useMemo(
    () =>
      contract
        ? computeContractSummary(
            contract,
            transactions,
            referenceDateISO,
            receiptAllocations,
            allocationAnalysis,
            { reconciliationOverrides },
          )
        : null,
    [
      contract,
      transactions,
      referenceDateISO,
      receiptAllocations,
      allocationAnalysis,
      reconciliationOverrides,
    ],
  );

  const progress = useMemo(
    () => (project ? computeProjectProgress(tasks, referenceDateISO) : null),
    [project, tasks, referenceDateISO],
  );

  const financialAudience = useMemo(
    () => resolveFinancialMessageAudience(activeV22Member, project?.id ?? '', projectMemberships),
    [activeV22Member, project?.id, projectMemberships],
  );

  const contractActiveOverrides = useMemo(
    () =>
      contract
        ? reconciliationOverrides.filter(
            (o) => o.status === 'active' && o.contractId === contract.id,
          )
        : [],
    [contract, reconciliationOverrides],
  );

  const alerts = useMemo(
    () =>
      project
        ? computeProjectOperationalAlerts({
            project,
            tasks,
            schedules,
            referenceDateISO,
            settings: projectReminderSettings,
            contractSummary: contractSummary ?? undefined,
            viewer: activeV22Member,
            memberships: projectMemberships,
            audience: financialAudience,
          })
        : [],
    [
      project,
      tasks,
      schedules,
      referenceDateISO,
      projectReminderSettings,
      contractSummary,
      activeV22Member,
      projectMemberships,
      financialAudience,
    ],
  );

  const history = useMemo(() => {
    if (!project) return [];
    const raw = projectProgressHistory
      .filter((h) => h.projectId === project.id)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return projectSafeProgressHistoryForMember(
      raw,
      activeV22Member,
      project.id,
      projectMemberships,
    );
  }, [project, projectProgressHistory, activeV22Member, projectMemberships]);

  if (!activeProjectWorkspace || !project || !contract) {
    return null;
  }

  const folderUrl = safeExternalUrl(contract.folderUrl);

  const openCollectionEditor = (installmentCode: string) => {
    const schId = buildCollectionScheduleId(contract.id, installmentCode);
    const existing = schedules.find((s) => s.id === schId);
    const inst = contract.installments.find((i) => i.code === installmentCode);
    setEditingInstallmentCode(installmentCode);
    setColWorkDate(existing?.estimatedCompletionDate || '');
    setColAcceptDate(existing?.estimatedAcceptanceDate || '');
    setColExpectedDate(
      existing?.leadExpectedCollectionDate ||
        existing?.effectiveForecastDate ||
        inst?.dueDate ||
        '',
    );
    setColCertainty(existing?.certaintyLevel || 'MEDIUM');
    setColImpactNote(existing?.impactNote || '');
    setColReason('');
  };

  const handleSaveCollection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingInstallmentCode || !colExpectedDate || !colReason.trim()) return;
    setSavingCol(true);
    try {
      await updateProjectCollectionSchedule({
        projectId: project.id,
        contractId: contract.id,
        installmentCode: editingInstallmentCode,
        nextEstimatedCompletionDate: colWorkDate || undefined,
        nextEstimatedAcceptanceDate: colAcceptDate || undefined,
        nextLeadExpectedDate: colExpectedDate,
        nextCertaintyLevel: colCertainty,
        nextImpactNote: colImpactNote || undefined,
        reason: colReason,
      });
      setEditingInstallmentCode(null);
      setColReason('');
    } finally {
      setSavingCol(false);
    }
  };

  const handleCreateTaskSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTaskTitle.trim() || !newTaskAssignee || !newTaskDeadline) return;
    setCreatingTask(true);
    try {
      const checklistLabels = briefChecklistText
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean);
      await createProjectTask({
        projectId: project.id,
        title: newTaskTitle.trim(),
        assigneeUid: newTaskAssignee,
        collaboratorUids: newTaskCollaborators,
        priority: newTaskPriority,
        startDate: referenceDateISO,
        deadline: newTaskDeadline,
        weight: Math.max(1, Number(newTaskWeight) || 1),
        installmentCode: newTaskInstallment || undefined,
        brief: {
          objective: briefObjective.trim() || newTaskTitle.trim(),
          scope: briefScope.trim(),
          deliverables: briefDeliverables.trim(),
          referenceLinks: briefRefUrl.trim()
            ? [{ label: 'Tài liệu tham chiếu', url: briefRefUrl.trim() }]
            : [],
          leadNotes: briefLeadNotes.trim(),
        },
        checklistLabels,
      });
      setShowCreateTask(false);
      setShowAdvancedTaskFields(false);
      setNewTaskTitle('');
      setNewTaskCollaborators([]);
      setBriefObjective('');
      setBriefScope('');
      setBriefChecklistText('');
      setBriefDeliverables('');
      setBriefRefUrl('');
      setBriefLeadNotes('');
    } finally {
      setCreatingTask(false);
    }
  };

  const batchDraftKey = `kna_batch_task_draft_${project.id}`;

  const openBatchTasksModal = () => {
    const defaultAssignee =
      activeMembers.find((m) => m.role === 'PROJECT_ASSIGNEE')?.uid ||
      activeMembers[0]?.uid ||
      '';
    setBatchDraftStatus(null);
    try {
      const saved = window.localStorage.getItem(batchDraftKey);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          setBatchRows(parsed);
          setBatchDraftStatus(`Đã khôi phục bản nháp (${parsed.length} dòng).`);
          setShowBatchTasksModal(true);
          return;
        }
      }
    } catch {
      // ignore storage errors
    }
    setBatchRows([
      {
        key: `row_${Date.now()}_1`,
        title: '',
        assigneeUid: defaultAssignee,
        deadline: referenceDateISO,
        deliverables: '',
        installmentCode: '',
        priority: 'NORMAL',
      },
      {
        key: `row_${Date.now()}_2`,
        title: '',
        assigneeUid: defaultAssignee,
        deadline: referenceDateISO,
        deliverables: '',
        installmentCode: '',
        priority: 'NORMAL',
      },
    ]);
    setShowBatchTasksModal(true);
  };

  const handleSaveBatchDraft = () => {
    try {
      window.localStorage.setItem(batchDraftKey, JSON.stringify(batchRows));
      setBatchDraftStatus(`Đã lưu nháp ${batchRows.length} dòng cho hợp đồng ${contract.code}.`);
    } catch {
      setBatchDraftStatus('Không thể lưu nháp vào bộ nhớ trình duyệt.');
    }
  };

  const handleSubmitBatchTasks = async () => {
    const valid = batchRows.filter((r) => r.title.trim() && r.assigneeUid && r.deadline);
    if (valid.length === 0) return;
    setSavingBatchTasks(true);
    try {
      const res = await createProjectTasksBatch({
        projectId: project.id,
        items: valid.map((r) => ({
          title: r.title.trim(),
          assigneeUid: r.assigneeUid,
          deadline: r.deadline,
          deliverables: r.deliverables.trim() || undefined,
          installmentCode: r.installmentCode || undefined,
          priority: r.priority,
        })),
      });
      if (res.ok) {
        try {
          window.localStorage.removeItem(batchDraftKey);
        } catch {
          // ignore
        }
        setShowBatchTasksModal(false);
        setBatchRows([]);
        setBatchDraftStatus(null);
      }
    } finally {
      setSavingBatchTasks(false);
    }
  };

  const handleAddTeamMembersSubmit = async () => {
    const pickedUids = Object.entries(selectedTeamUids)
      .filter(([, checked]) => checked)
      .map(([uid]) => uid);
    if (pickedUids.length === 0) return;
    setAddingTeamMembers(true);
    try {
      const res = await addProjectTeamMembersByLead({
        projectId: project.id,
        additions: pickedUids.map((uid) => ({
          uid,
          workScopeNote: memberScopeNotes[uid] || undefined,
        })),
      });
      if (res.ok) {
        setSelectedTeamUids({});
        setMemberScopeNotes({});
        setMemberSearchQuery('');
      }
    } finally {
      setAddingTeamMembers(false);
    }
  };

  const handleSaveDeadlineEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!deadlineTask || !newDeadlineInput || !deadlineReasonInput.trim()) return;
    setSavingDeadline(true);
    try {
      await updateTaskDeadlineByLead({
        taskId: deadlineTask.id,
        newDeadline: newDeadlineInput,
        reason: deadlineReasonInput.trim(),
      });
      setDeadlineTask(null);
      setDeadlineReasonInput('');
    } finally {
      setSavingDeadline(false);
    }
  };

  const handleReviewSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reviewTask) return;
    setSavingReview(true);
    try {
      const latestDeliverable =
        reviewTask.deliverables[reviewTask.deliverables.length - 1];
      if (latestDeliverable) {
        await reviewTaskDeliverable({
          taskId: reviewTask.id,
          deliverableId: latestDeliverable.id,
          decision: reviewDecision,
          reviewNote: reviewNote.trim() || (reviewDecision === 'approved' ? 'Đã duyệt kết quả.' : 'Cần chỉnh sửa bổ sung.'),
        });
      } else {
        await transitionProjectTaskStatus({
          taskId: reviewTask.id,
          nextStatus: reviewDecision === 'approved' ? 'COMPLETED' : 'REVISION_REQUIRED',
          note: reviewNote.trim() || (reviewDecision === 'approved' ? 'Lead duyệt hoàn thành.' : 'Yêu cầu chỉnh sửa.'),
          progressPct: reviewDecision === 'approved' ? 100 : undefined,
        });
      }
      setReviewTask(null);
      setReviewNote('');
    } finally {
      setSavingReview(false);
    }
  };

  const handleInviteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inviteEmail.trim() || inviteReason.trim().length < 3) return;
    setSendingInvite(true);
    try {
      const res = await requestMemberInviteFromLead({
        projectId: project.id,
        requestedEmail: inviteEmail.trim(),
        reason: inviteReason.trim(),
      });
      if (res.ok) {
        setShowInviteModal(false);
        setInviteEmail('');
        setInviteReason('');
      }
    } finally {
      setSendingInvite(false);
    }
  };

  const tabOptions = visibleTabs.map((tabId) => {
    switch (tabId) {
      case 'overview':
        return { id: tabId, label: 'Tổng quan', icon: <FolderKanban className="w-3.5 h-3.5" /> };
      case 'tasks':
        return { id: tabId, label: 'Công việc', count: tasks.length, icon: <List className="w-3.5 h-3.5" /> };
      case 'progress':
        return { id: tabId, label: 'Tiến độ', icon: <Kanban className="w-3.5 h-3.5" /> };
      case 'collection_plan':
        return { id: tabId, label: 'Kế hoạch thu tiền', count: contract.installments.length, icon: <Wallet className="w-3.5 h-3.5" /> };
      case 'documents':
        return { id: tabId, label: 'Tài liệu', icon: <FileText className="w-3.5 h-3.5" /> };
      case 'activity':
        return { id: tabId, label: 'Hoạt động', count: history.length, icon: <History className="w-3.5 h-3.5" /> };
    }
  });

  const forecastStartISO = cutoffDateISO || referenceDateISO;
  const weekPreviewIndex =
    editingInstallmentCode && colExpectedDate
      ? computeForecastWeekIndex(colExpectedDate, forecastStartISO)
      : null;

  return (
    <>
      <SlideOverDrawer
        open={Boolean(activeProjectWorkspace)}
        onClose={closeProjectWorkspace}
        title={`${contract.code} · ${project.title}`}
        subtitle={
          <div className="flex flex-wrap items-center gap-2 mt-0.5">
            <span>{contract.counterparty}</span>
            <span aria-hidden="true">·</span>
            <span>Lead: {project.leadName || 'Chưa chỉ định'}</span>
            {project.isLockedByAdmin && <StatusBadge tone="warning">Đã khóa bởi Admin</StatusBadge>}
            <StatusBadge tone="info">
              Vai trò: {memberRole === 'ADMIN' ? 'Admin' : memberRole === 'PROJECT_LEAD' ? 'Lead dự án' : 'Chuyên viên'}
            </StatusBadge>
          </div>
        }
        widthClass="max-w-5xl"
      >
        <div className="space-y-5">
          <SegmentedTabs<ProjectWorkspaceTabId>
            ariaLabel="Không gian làm việc dự án"
            variant="underline"
            value={activeTab}
            onChange={setActiveTab}
            items={tabOptions}
          />

          {/* TAB 1: TỔNG QUAN */}
          {activeTab === 'overview' && (
            <div className="space-y-5 text-xs">
              {project.isLockedByAdmin && (
                <AlertBanner
                  tone="warning"
                  title="Dự án đang ở trạng thái khóa tạm bởi Admin"
                >
                  Lead tạm thời không thể giao thêm việc hoặc thay đổi ngày dự kiến thu cho đến khi Admin mở khóa.
                </AlertBanner>
              )}

              {/* 4 Chỉ số tách bạch (Tiến độ công việc ≠ Tỷ lệ thu tiền) */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <Card padding="sm">
                  <p className="text-[#64748B]">1. Tiến độ công việc (trọng số)</p>
                  <p className="mt-1 font-mono text-xl font-bold text-[#232B78]">
                    {progress?.workProgressPct ?? 0}%
                  </p>
                  <p className="text-[11px] text-[#64748B] mt-0.5">
                    {progress?.completedTaskCount ?? 0}/{progress?.validTaskCount ?? 0} việc hoàn thành
                  </p>
                </Card>

                <Card padding="sm">
                  <p className="text-[#64748B]">2. Trạng thái nghiệm thu</p>
                  <p className="mt-1.5 font-semibold text-[#111827]">
                    {project.clientAcceptanceStatus === 'ACCEPTED'
                      ? 'Khách đã nghiệm thu'
                      : project.clientAcceptanceStatus === 'PENDING_CLIENT'
                        ? 'Đang chờ khách duyệt'
                        : project.clientAcceptanceStatus === 'REJECTED'
                          ? 'Khách yêu cầu chỉnh sửa'
                          : 'Chưa gửi nghiệm thu'}
                  </p>
                  <p className="text-[11px] text-[#64748B] mt-0.5">
                    Hoàn thành việc không tự đánh dấu đã thu
                  </p>
                </Card>

                <Card padding="sm">
                  <p className="text-[#64748B]">3. Điều kiện thu tiền</p>
                  <p className="mt-1.5 font-semibold text-[#232B78]">
                    {project.paymentEligibilityStatus === 'ELIGIBLE'
                      ? 'Đủ điều kiện xuất hóa đơn'
                      : project.paymentEligibilityStatus === 'INVOICED'
                        ? 'Đã xuất HĐ · Chờ tiền về'
                        : 'Chưa đủ điều kiện thu'}
                  </p>
                  <p className="text-[11px] text-[#64748B] mt-0.5">
                    Cập nhật theo mốc bàn giao thực tế
                  </p>
                </Card>

                <Card padding="sm">
                  <p className="text-[#64748B]">4. Thông tin tài chính HĐ</p>
                  {financialVisibility.canViewContractTotal ? (
                    <>
                      <p className="mt-1 font-mono text-lg font-bold text-[#1577AA]">
                        {formatVND(contract.totalValue, true)}
                      </p>
                      <p className="text-[11px] text-[#64748B] mt-0.5">
                        Chỉ đọc từ sổ gốc Google Sheets
                      </p>
                    </>
                  ) : (
                    <>
                      <p className="mt-1.5 font-semibold text-[#475569]">Ẩn theo cấu hình quyền</p>
                      <p className="text-[11px] text-[#64748B] mt-0.5">
                        Bảo mật giá trị tài chính hợp đồng
                      </p>
                    </>
                  )}
                </Card>
              </div>

              {/* Trạng thái vận hành & Quyền quản trị dự án */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <Card padding="md" className="space-y-3">
                  <h3 className="text-sm font-semibold text-[#232B78]">
                    Trạng thái triển khai &amp; Nghiệm thu
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <FormField label="Trạng thái dự án">
                      <SelectInput
                        disabled={!canManage}
                        value={project.status}
                        onChange={(e) =>
                          updateProjectStatuses({
                            projectId: project.id,
                            status: e.target.value as ProjectStatus,
                          })
                        }
                      >
                        <option value="PLANNING">Lập kế hoạch</option>
                        <option value="IN_PROGRESS">Đang triển khai</option>
                        <option value="AT_RISK">Có rủi ro</option>
                        <option value="WAITING_ACCEPTANCE">Chờ nghiệm thu</option>
                        <option value="COMPLETED">Hoàn thành</option>
                        <option value="ON_HOLD">Tạm dừng</option>
                        <option value="CANCELLED">Đã hủy</option>
                      </SelectInput>
                    </FormField>

                    <FormField label="Nghiệm thu khách hàng">
                      <SelectInput
                        disabled={!canManage}
                        value={project.clientAcceptanceStatus}
                        onChange={(e) =>
                          updateProjectStatuses({
                            projectId: project.id,
                            clientAcceptanceStatus: e.target.value as ClientAcceptanceStatus,
                          })
                        }
                      >
                        <option value="NOT_STARTED">Chưa gửi</option>
                        <option value="PENDING_CLIENT">Đang chờ khách duyệt</option>
                        <option value="REJECTED">Cần chỉnh sửa</option>
                        <option value="ACCEPTED">Đã nghiệm thu</option>
                      </SelectInput>
                    </FormField>

                    <FormField label="Điều kiện thu tiền">
                      <SelectInput
                        disabled={!canManage}
                        value={project.paymentEligibilityStatus}
                        onChange={(e) =>
                          updateProjectStatuses({
                            projectId: project.id,
                            paymentEligibilityStatus: e.target.value as PaymentEligibilityStatus,
                          })
                        }
                      >
                        <option value="NOT_ELIGIBLE">Chưa đủ ĐK</option>
                        <option value="ELIGIBLE">Đủ ĐK xuất HĐ</option>
                        <option value="INVOICED">Đã xuất HĐ · Chờ thu</option>
                      </SelectInput>
                    </FormField>
                  </div>

                  {isAdmin && (
                    <div className="pt-3 border-t border-[#E6EBF7] space-y-2.5">
                      <p className="font-semibold text-[#232B78]">Kiểm soát của Admin</p>
                      <div className="flex flex-wrap items-center gap-2">
                        <Button
                          variant="secondary"
                          size="sm"
                          leftIcon={
                            project.isLockedByAdmin ? (
                              <LockOpen className="w-3.5 h-3.5" />
                            ) : (
                              <Lock className="w-3.5 h-3.5" />
                            )
                          }
                          onClick={() =>
                            toggleProjectAdminLock(project.id, !project.isLockedByAdmin)
                          }
                        >
                          {project.isLockedByAdmin ? 'Mở khóa dự án' : 'Khóa dự án tạm thời'}
                        </Button>

                        <SelectInput
                          className="max-w-[260px]"
                          value={project.forecastUpdatePolicy}
                          onChange={(e) =>
                            updateProjectForecastPolicy(
                              project.id,
                              e.target.value as
                                | 'DIRECT_UPDATE_WITH_NOTIFICATION'
                                | 'ADMIN_APPROVAL_REQUIRED',
                            )
                          }
                        >
                          <option value="DIRECT_UPDATE_WITH_NOTIFICATION">
                            Cơ chế dự báo: Cập nhật trực tiếp + Thông báo Admin
                          </option>
                          <option value="ADMIN_APPROVAL_REQUIRED">
                            Cơ chế dự báo: Cần Admin duyệt trước khi áp dụng
                          </option>
                        </SelectInput>
                      </div>
                    </div>
                  )}
                </Card>

                {/* Nhân sự dự án */}
                <Card padding="md" className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-[#232B78]">
                      Nhân sự dự án ({activeMembers.length})
                    </h3>
                    {memberRole === 'PROJECT_LEAD' && (
                      <Button
                        variant="secondary"
                        size="sm"
                        leftIcon={<UserPlus className="w-3.5 h-3.5" />}
                        onClick={() => setShowInviteModal(true)}
                      >
                        Đề nghị Admin mời thành viên
                      </Button>
                    )}
                  </div>

                  <div className="divide-y divide-[#E6EBF7] rounded-[8px] border border-[#DCE2F2]">
                    {activeMembers.map((m) => (
                      <div
                        key={m.id}
                        className="px-3 py-2 flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="font-medium text-[#111827]">{m.displayName}</span>
                            <StatusBadge tone={m.role === 'PROJECT_LEAD' ? 'brand' : 'neutral'}>
                              {m.role === 'PROJECT_LEAD' ? 'Lead' : 'Chuyên viên'}
                            </StatusBadge>
                          </div>
                          <p className="text-[11px] text-[#64748B]">
                            {m.email}
                            {m.workScopeNote ? ` · Phụ trách: ${m.workScopeNote}` : ''}
                          </p>
                        </div>
                        {canAssignProjectLead(activeV22Member) && m.role !== 'PROJECT_LEAD' && (
                          <Button
                            variant="ghost"
                            size="sm"
                            leftIcon={<UserMinus className="w-3.5 h-3.5" />}
                            onClick={() =>
                              revokeProjectMembership({
                                projectId: project.id,
                                targetUid: m.uid,
                                reason: 'Thu hồi quyền tham gia dự án (giữ nguyên lịch sử công việc)',
                              })
                            }
                          >
                            Gỡ khỏi nhóm
                          </Button>
                        )}
                      </div>
                    ))}
                  </div>

                  {/* SECTION 5: LẬP NHÓM NHANH — LEAD & ADMIN TÌM KIẾM VÀ CHỌN NHIỀU THÀNH VIÊN ĐÃ CÓ TÀI KHOẢN */}
                  {(() => {
                    const compliance = evaluateContractTeamCompliance(project, projectMemberships);
                    const availableAccounts = v22Members.filter(
                      (m) =>
                        m.status === 'ACTIVE' &&
                        !activeMembers.some((am) => am.uid === m.uid) &&
                        m.uid !== project.leadUid,
                    );
                    const q = memberSearchQuery.trim().toLocaleLowerCase('vi-VN');
                    const filteredAccounts = q
                      ? availableAccounts.filter(
                          (m) =>
                            m.displayName.toLocaleLowerCase('vi-VN').includes(q) ||
                            m.email.toLocaleLowerCase('vi-VN').includes(q) ||
                            (m.department || '').toLocaleLowerCase('vi-VN').includes(q),
                        )
                      : availableAccounts;
                    const selectedCount = Object.values(selectedTeamUids).filter(Boolean).length;

                    return (
                      <div className="pt-2 border-t border-[#E6EBF7] space-y-2.5">
                        {!compliance.isCompliant && compliance.missingLabel && (
                          <AlertBanner tone="warning" title="Yêu cầu cơ cấu nhóm hợp đồng (1 Lead + ≥1 Chuyên viên)">
                            {compliance.missingLabel}. Hãy chọn ít nhất 1 chuyên viên bên dưới rồi chuyển sang giao việc.
                          </AlertBanner>
                        )}

                        {canManage && (
                          <div className="space-y-2">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <p className="font-semibold text-[#232B78]">
                                Lập nhóm triển khai (chọn thành viên đã có tài khoản)
                              </p>
                              <div className="flex items-center gap-1.5">
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  leftIcon={<UserPlus className="w-3.5 h-3.5" />}
                                  onClick={() => setShowInviteModal(true)}
                                >
                                  Đề nghị mời thành viên
                                </Button>
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  onClick={() => setActiveTab('tasks')}
                                >
                                  Sang Giao việc →
                                </Button>
                              </div>
                            </div>

                            <div className="relative">
                              <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-2.5 top-2.5 pointer-events-none" />
                              <TextInput
                                className="pl-8"
                                value={memberSearchQuery}
                                onChange={(e) => setMemberSearchQuery(e.target.value)}
                                placeholder="Tìm nhanh theo họ tên, email hoặc phòng ban..."
                              />
                            </div>

                            {filteredAccounts.length === 0 ? (
                              <p className="text-[11px] text-[#64748B] py-1">
                                {availableAccounts.length === 0
                                  ? 'Tất cả tài khoản đang hoạt động đã có mặt trong nhóm. Nếu người cần thêm chưa có tài khoản, bấm "Đề nghị mời thành viên".'
                                  : 'Không tìm thấy tài khoản phù hợp với từ khóa.'}
                              </p>
                            ) : (
                              <div className="max-h-48 overflow-y-auto rounded-[8px] border border-[#DCE2F2] divide-y divide-[#EEF1F9]">
                                {filteredAccounts.map((acc) => {
                                  const checked = Boolean(selectedTeamUids[acc.uid]);
                                  return (
                                    <div key={acc.uid} className="px-2.5 py-2 space-y-1.5 bg-white">
                                      <label className="flex items-center gap-2 cursor-pointer">
                                        <input
                                          type="checkbox"
                                          checked={checked}
                                          onChange={(e) =>
                                            setSelectedTeamUids((prev) => ({
                                              ...prev,
                                              [acc.uid]: e.target.checked,
                                            }))
                                          }
                                          className="rounded border-[#CBD5E1] text-[#232B78]"
                                        />
                                        <div className="min-w-0 flex-1">
                                          <span className="font-medium text-[#111827]">
                                            {acc.displayName}
                                          </span>{' '}
                                          <span className="text-[11px] text-[#64748B]">
                                            ({acc.email} · {acc.department || 'Nhân sự KNA'})
                                          </span>
                                        </div>
                                      </label>
                                      {checked && (
                                        <TextInput
                                          value={memberScopeNotes[acc.uid] || ''}
                                          onChange={(e) =>
                                            setMemberScopeNotes((prev) => ({
                                              ...prev,
                                              [acc.uid]: e.target.value,
                                            }))
                                          }
                                          placeholder="Ghi ngắn phần việc phụ trách (không bắt buộc)..."
                                        />
                                      )}
                                    </div>
                                  );
                                })}
                              </div>
                            )}

                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="text-[11px] text-[#64748B]">
                                Thông tin hồ sơ tự lấy từ hệ thống. Lead chỉ thêm vai trò Chuyên viên (không cấp quyền hệ thống / tài chính).
                              </span>
                              <Button
                                variant="primary"
                                size="sm"
                                loading={addingTeamMembers}
                                disabled={selectedCount === 0}
                                onClick={handleAddTeamMembersSubmit}
                              >
                                Thêm {selectedCount > 0 ? `${selectedCount} ` : ''}chuyên viên vào nhóm
                              </Button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })()}
                </Card>
              </div>
            </div>
          )}

          {/* TAB 2: CÔNG VIỆC */}
          {activeTab === 'tasks' && (
            <div className="space-y-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <SelectInput
                    className="w-48"
                    value={taskStatusFilter}
                    onChange={(e) => setTaskStatusFilter(e.target.value)}
                  >
                    <option value="ALL">Tất cả trạng thái ({tasks.length})</option>
                    {Object.entries(TASK_STATUS_META).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v.labelVi}
                      </option>
                    ))}
                  </SelectInput>
                </div>

                {canManage && (
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      variant="secondary"
                      size="sm"
                      leftIcon={<Table2 className="w-3.5 h-3.5" />}
                      onClick={openBatchTasksModal}
                    >
                      Giao nhiều việc cùng lúc
                    </Button>
                    <Button
                      variant="primary"
                      size="sm"
                      leftIcon={<Plus className="w-3.5 h-3.5" />}
                      onClick={() => {
                        const defaultAssignee =
                          activeMembers.find((m) => m.role === 'PROJECT_ASSIGNEE')?.uid ||
                          activeMembers[0]?.uid ||
                          '';
                        setNewTaskAssignee(defaultAssignee);
                        setNewTaskDeadline(referenceDateISO);
                        setShowAdvancedTaskFields(false);
                        setShowCreateTask(true);
                      }}
                    >
                      Giao việc nhanh
                    </Button>
                  </div>
                )}
              </div>

              {/* Hàng chờ Lead duyệt đề xuất gia hạn */}
              {canManage && pendingExtensions.length > 0 && (
                <Card padding="sm" tone="subtle" className="space-y-2.5">
                  <p className="font-semibold text-[#9A4A10] flex items-center gap-1.5">
                    <Clock className="w-4 h-4" />
                    Đề xuất gia hạn deadline chờ duyệt ({pendingExtensions.length})
                  </p>
                  <div className="space-y-2">
                    {pendingExtensions.map((req) => {
                      const t = tasks.find((x) => x.id === req.taskId);
                      return (
                        <div
                          key={req.id}
                          className="rounded-[8px] border border-[#DCE2F2] bg-white p-3 space-y-2"
                        >
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div>
                              <p className="font-semibold text-[#232B78]">
                                {t?.displayCode} · {t?.title}
                              </p>
                              <p className="text-[#475569] mt-0.5">
                                {req.requesterName} xin lùi:{' '}
                                <span className="font-mono">
                                  {formatDateVN(req.currentDeadline)} → {formatDateVN(req.proposedDeadline)}
                                </span>
                              </p>
                              <p className="text-[#111827] mt-1">Lý do: {req.reason}</p>
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <Button
                                variant="primary"
                                size="sm"
                                onClick={() =>
                                  decideDeadlineExtensionRequest({
                                    requestId: req.id,
                                    decision: 'APPROVED',
                                    decisionNote: 'Đã chấp thuận gia hạn theo đề xuất.',
                                  })
                                }
                              >
                                Chấp thuận
                              </Button>
                              <Button
                                variant="secondary"
                                size="sm"
                                onClick={() => {
                                  setExtDecisionId(extDecisionId === req.id ? null : req.id);
                                  setExtCounterDate(req.proposedDeadline);
                                  setExtNote('');
                                }}
                              >
                                Đề xuất mốc khác / Phản hồi
                              </Button>
                              <Button
                                variant="danger"
                                size="sm"
                                onClick={() =>
                                  decideDeadlineExtensionRequest({
                                    requestId: req.id,
                                    decision: 'REJECTED',
                                    decisionNote: 'Giữ nguyên deadline để kịp mốc nghiệm thu.',
                                  })
                                }
                              >
                                Từ chối
                              </Button>
                            </div>
                          </div>

                          {extDecisionId === req.id && (
                            <div className="pt-2 border-t border-[#E6EBF7] flex flex-wrap items-end gap-2">
                              <FormField label="Mốc đề xuất lại">
                                <TextInput
                                  type="date"
                                  value={extCounterDate}
                                  onChange={(e) => setExtCounterDate(e.target.value)}
                                />
                              </FormField>
                              <div className="flex-1 min-w-[180px]">
                                <FormField label="Ghi chú phản hồi">
                                  <TextInput
                                    value={extNote}
                                    onChange={(e) => setExtNote(e.target.value)}
                                    placeholder="Lý do đề xuất mốc khác hoặc yêu cầu bổ sung..."
                                  />
                                </FormField>
                              </div>
                              <Button
                                variant="primary"
                                size="sm"
                                onClick={async () => {
                                  await decideDeadlineExtensionRequest({
                                    requestId: req.id,
                                    decision: 'COUNTER_PROPOSED',
                                    decidedDeadline: extCounterDate,
                                    decisionNote: extNote || 'Lead đề xuất mốc trung gian.',
                                  });
                                  setExtDecisionId(null);
                                }}
                              >
                                Chốt mốc mới
                              </Button>
                              <Button
                                variant="secondary"
                                size="sm"
                                onClick={async () => {
                                  await decideDeadlineExtensionRequest({
                                    requestId: req.id,
                                    decision: 'MORE_INFO_REQUIRED',
                                    decisionNote: extNote || 'Cần bổ sung chi tiết vướng mắc.',
                                  });
                                  setExtDecisionId(null);
                                }}
                              >
                                Hỏi thêm thông tin
                              </Button>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </Card>
              )}

              {/* Danh sách công việc */}
              <div className="overflow-x-auto rounded-[10px] border border-[#DCE2F2]">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="bg-[#F7F9FC] border-b border-[#DCE2F2] text-[#475569]">
                      <th className="px-3 py-2.5 text-left font-medium">Mã &amp; Công việc</th>
                      <th className="px-3 py-2.5 text-left font-medium">Thực hiện</th>
                      <th className="px-3 py-2.5 text-left font-medium">Đợt gắn</th>
                      <th className="px-3 py-2.5 text-left font-medium">Trạng thái</th>
                      <th className="px-3 py-2.5 text-right font-medium">Tiến độ</th>
                      <th className="px-3 py-2.5 text-left font-medium">Deadline</th>
                      <th className="px-3 py-2.5 text-right font-medium">Thao tác</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E6EBF7]">
                    {filteredTasks.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="px-4 py-8 text-center text-[#64748B]">
                          Chưa có công việc nào trong bộ lọc này.
                        </td>
                      </tr>
                    ) : (
                      filteredTasks.map((t) => {
                        const sMeta = TASK_STATUS_META[t.status];
                        const pMeta = TASK_PRIORITY_META[t.priority];
                        const isOverdue =
                          t.currentWorkDeadline < referenceDateISO &&
                          t.status !== 'COMPLETED' &&
                          t.status !== 'CANCELLED' &&
                          !t.archived;
                        return (
                          <tr key={t.id} className="hover:bg-[#F7F9FC]/70">
                            <td className="px-3 py-2.5">
                              <div className="flex items-center gap-1.5">
                                <span className="font-mono font-semibold text-[#232B78]">
                                  {t.displayCode}
                                </span>
                                <StatusBadge tone={pMeta.tone}>{pMeta.labelVi}</StatusBadge>
                              </div>
                              <p className="font-medium text-[#111827] mt-0.5">{t.title}</p>
                              {t.brief.objective && (
                                <p className="text-[11px] text-[#64748B] line-clamp-1">
                                  {t.brief.objective}
                                </p>
                              )}
                            </td>
                            <td className="px-3 py-2.5 text-[#334155]">{t.assigneeName}</td>
                            <td className="px-3 py-2.5 font-mono text-[#475569]">
                              {t.installmentCode || '—'}
                            </td>
                            <td className="px-3 py-2.5">
                              <StatusBadge tone={sMeta.tone}>{sMeta.labelVi}</StatusBadge>
                            </td>
                            <td className="px-3 py-2.5 text-right font-mono font-semibold text-[#232B78]">
                              {t.progressPct}%
                            </td>
                            <td className="px-3 py-2.5 font-mono">
                              <span className={isOverdue ? 'text-[#B91C1C] font-semibold' : 'text-[#334155]'}>
                                {formatDateVN(t.currentWorkDeadline)}
                              </span>
                            </td>
                            <td className="px-3 py-2.5 text-right">
                              <div className="inline-flex items-center justify-end gap-1">
                                {canManage && t.status === 'SUBMITTED_FOR_REVIEW' && (
                                  <Button
                                    variant="primary"
                                    size="sm"
                                    onClick={() => {
                                      setReviewTask(t);
                                      setReviewDecision('approved');
                                      setReviewNote('');
                                    }}
                                  >
                                    Duyệt kết quả
                                  </Button>
                                )}
                                {canManage && (
                                  <>
                                    <Button
                                      variant="secondary"
                                      size="sm"
                                      onClick={() => {
                                        setDeadlineTask(t);
                                        setNewDeadlineInput(t.currentWorkDeadline);
                                        setDeadlineReasonInput('');
                                      }}
                                    >
                                      Đổi hạn
                                    </Button>
                                    <Button
                                      variant="ghost"
                                      size="sm"
                                      onClick={() => duplicateProjectTask(t.id)}
                                      title="Nhân bản công việc"
                                    >
                                      <Copy className="w-3.5 h-3.5" />
                                    </Button>
                                    {t.status !== 'ON_HOLD' && t.status !== 'COMPLETED' && (
                                      <Button
                                        variant="ghost"
                                        size="sm"
                                        onClick={() =>
                                          transitionProjectTaskStatus({
                                            taskId: t.id,
                                            nextStatus: 'ON_HOLD',
                                            note: 'Lead tạm dừng công việc',
                                          })
                                        }
                                      >
                                        Tạm dừng
                                      </Button>
                                    )}
                                  </>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB 3: TIẾN ĐỘ (4 CHẾ ĐỘ XEM + CẢNH BÁO + CÀI ĐẶT NHẮC VIỆC) */}
          {activeTab === 'progress' && (
            <div className="space-y-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <SegmentedTabs<ProgressViewMode>
                  ariaLabel="Chế độ xem tiến độ dự án"
                  value={progressView}
                  onChange={setProgressView}
                  items={[
                    { id: 'LIST', label: 'Danh sách' },
                    { id: 'KANBAN', label: 'Kanban' },
                    { id: 'TIMELINE', label: 'Timeline' },
                    { id: 'CALENDAR', label: 'Calendar' },
                  ]}
                />
                <div className="flex items-center gap-3 font-mono">
                  <span className="text-[#475569]">
                    Tiến độ việc: <strong className="text-[#232B78]">{progress?.workProgressPct ?? 0}%</strong>
                  </span>
                  <span className="text-[#475569]">
                    Quá hạn: <strong className="text-[#B91C1C]">{progress?.overdueTaskCount ?? 0}</strong>
                  </span>
                  <span className="text-[#475569]">
                    Chờ duyệt: <strong className="text-[#1577AA]">{progress?.submittedForReviewCount ?? 0}</strong>
                  </span>
                </div>
              </div>

              {/* Cảnh báo vận hành */}
              {alerts.length > 0 && (
                <div className="space-y-2">
                  {alerts.map((al) => (
                    <AlertBanner
                      key={al.id}
                      tone={al.severity === 'danger' ? 'danger' : 'warning'}
                      title={al.title}
                    >
                      {al.detail}
                    </AlertBanner>
                  ))}
                </div>
              )}

              {progressView === 'LIST' && (
                <div className="space-y-2">
                  {tasks.map((t) => (
                    <div
                      key={t.id}
                      className="rounded-[10px] border border-[#DCE2F2] p-3 flex flex-wrap items-center justify-between gap-3"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-semibold text-[#232B78]">{t.displayCode}</span>
                          <span className="font-medium text-[#111827]">{t.title}</span>
                          <StatusBadge tone={TASK_STATUS_META[t.status].tone}>
                            {TASK_STATUS_META[t.status].labelVi}
                          </StatusBadge>
                        </div>
                        <p className="text-[11px] text-[#64748B] mt-1">
                          {t.assigneeName} · Trọng số {t.weight} · Deadline {formatDateVN(t.currentWorkDeadline)}
                        </p>
                      </div>
                      <div className="w-36">
                        <div className="flex justify-between text-[11px] font-mono mb-1">
                          <span>Tiến độ</span>
                          <span className="font-semibold text-[#232B78]">{t.progressPct}%</span>
                        </div>
                        <div className="h-2 rounded-full bg-[#EEF1F9] overflow-hidden">
                          <div
                            className="h-full bg-[#232B78] rounded-full"
                            style={{ width: `${t.progressPct}%` }}
                          />
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {progressView === 'KANBAN' && (
                <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                  {(
                    [
                      {
                        key: 'todo',
                        title: 'Chờ nhận / Mới',
                        statuses: ['ASSIGNED', 'ACCEPTED'],
                      },
                      {
                        key: 'doing',
                        title: 'Đang thực hiện',
                        statuses: ['IN_PROGRESS', 'WAITING_CLIENT', 'WAITING_AUTHORITY', 'WAITING_INTERNAL', 'BLOCKED', 'REVISION_REQUIRED', 'ON_HOLD'],
                      },
                      { key: 'review', title: 'Chờ Lead duyệt', statuses: ['SUBMITTED_FOR_REVIEW'] },
                      { key: 'done', title: 'Hoàn thành', statuses: ['COMPLETED'] },
                    ] as const
                  ).map((col) => {
                    const colTasks = tasks.filter((t) =>
                      (col.statuses as readonly string[]).includes(t.status),
                    );
                    return (
                      <div
                        key={col.key}
                        className="rounded-[10px] border border-[#DCE2F2] bg-[#F8FAFC] p-3 space-y-2"
                      >
                        <p className="font-semibold text-[#232B78] flex justify-between">
                          <span>{col.title}</span>
                          <span className="font-mono text-[#64748B]">{colTasks.length}</span>
                        </p>
                        {colTasks.map((t) => (
                          <div key={t.id} className="rounded-[8px] border border-[#DCE2F2] bg-white p-2.5 space-y-1">
                            <p className="font-mono text-[11px] font-semibold text-[#232B78]">
                              {t.displayCode}
                            </p>
                            <p className="font-medium text-[#111827]">{t.title}</p>
                            <div className="flex justify-between text-[11px] text-[#64748B]">
                              <span>{t.assigneeName}</span>
                              <span className="font-mono">{formatDateVN(t.currentWorkDeadline)}</span>
                            </div>
                          </div>
                        ))}
                      </div>
                    );
                  })}
                </div>
              )}

              {progressView === 'TIMELINE' && (
                <div className="rounded-[10px] border border-[#DCE2F2] divide-y divide-[#E6EBF7]">
                  {[...tasks]
                    .sort((a, b) => a.currentWorkDeadline.localeCompare(b.currentWorkDeadline))
                    .map((t) => (
                      <div key={t.id} className="px-4 py-3 flex items-center gap-4">
                        <span className="font-mono font-semibold text-[#232B78] w-24 shrink-0">
                          {formatDateVN(t.currentWorkDeadline)}
                        </span>
                        <div className="flex-1 min-w-0">
                          <p className="font-medium text-[#111827]">
                            {t.displayCode} · {t.title}
                          </p>
                          <p className="text-[11px] text-[#64748B]">
                            {t.assigneeName} · {TASK_STATUS_META[t.status].labelVi} ({t.progressPct}%)
                          </p>
                        </div>
                        {t.installmentCode && (
                          <StatusBadge tone="brand">{t.installmentCode}</StatusBadge>
                        )}
                      </div>
                    ))}
                </div>
              )}

              {progressView === 'CALENDAR' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {Array.from(
                    tasks.reduce((acc, t) => {
                      const month = t.currentWorkDeadline.slice(0, 7);
                      const arr = acc.get(month) ?? [];
                      arr.push(t);
                      acc.set(month, arr);
                      return acc;
                    }, new Map<string, ProjectTask[]>()),
                  )
                    .sort(([a], [b]) => a.localeCompare(b))
                    .map(([month, mTasks]) => (
                      <Card key={month} padding="sm" className="space-y-2">
                        <p className="font-mono font-semibold text-[#232B78] flex items-center gap-1.5">
                          <Calendar className="w-3.5 h-3.5" />
                          Tháng {month.slice(5)}/{month.slice(0, 4)}
                        </p>
                        <div className="space-y-1.5">
                          {mTasks.map((t) => (
                            <div
                              key={t.id}
                              className="rounded-[6px] bg-[#F8FAFC] border border-[#E6EBF7] px-2.5 py-1.5"
                            >
                              <div className="flex justify-between font-mono text-[11px]">
                                <span className="font-semibold text-[#232B78]">{t.displayCode}</span>
                                <span>{formatDateVN(t.currentWorkDeadline)}</span>
                              </div>
                              <p className="text-[#111827] truncate">{t.title}</p>
                            </div>
                          ))}
                        </div>
                      </Card>
                    ))}
                </div>
              )}

              {/* Cài đặt nhắc việc Admin */}
              {isAdmin && (
                <Card padding="sm" tone="subtle" className="space-y-2.5">
                  <p className="font-semibold text-[#232B78]">
                    Ngưỡng cảnh báo &amp; nhắc hạn nội bộ (Admin)
                  </p>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    <FormField label="Sắp đến hạn (ngày)">
                      <TextInput
                        type="number"
                        min={1}
                        max={30}
                        value={String(projectReminderSettings.upcomingDeadlineDays)}
                        onChange={(e) =>
                          updateProjectReminderSettings({
                            ...projectReminderSettings,
                            upcomingDeadlineDays: Math.max(1, Number(e.target.value) || 3),
                          })
                        }
                      />
                    </FormField>
                    <FormField label="Chưa nhận việc (ngày)">
                      <TextInput
                        type="number"
                        min={1}
                        max={14}
                        value={String(projectReminderSettings.unacceptedTaskDays)}
                        onChange={(e) =>
                          updateProjectReminderSettings({
                            ...projectReminderSettings,
                            unacceptedTaskDays: Math.max(1, Number(e.target.value) || 2),
                          })
                        }
                      />
                    </FormField>
                    <FormField label="Chờ khách hàng (ngày)">
                      <TextInput
                        type="number"
                        min={1}
                        max={30}
                        value={String(projectReminderSettings.waitingClientDays)}
                        onChange={(e) =>
                          updateProjectReminderSettings({
                            ...projectReminderSettings,
                            waitingClientDays: Math.max(1, Number(e.target.value) || 5),
                          })
                        }
                      />
                    </FormField>
                    <FormField label="Chưa cập nhật (ngày)">
                      <TextInput
                        type="number"
                        min={1}
                        max={30}
                        value={String(projectReminderSettings.staleUpdateDays)}
                        onChange={(e) =>
                          updateProjectReminderSettings({
                            ...projectReminderSettings,
                            staleUpdateDays: Math.max(1, Number(e.target.value) || 4),
                          })
                        }
                      />
                    </FormField>
                  </div>
                </Card>
              )}
            </div>
          )}

          {/* TAB 4: KẾ HOẠCH THU TIỀN (CHỈ ADMIN & LEAD — ĐỒNG BỘ DỰ BÁO 13 TUẦN) */}
          {activeTab === 'collection_plan' && (
            <div className="space-y-4 text-xs">
              <AlertBanner
                tone="info"
                title={
                  project.forecastUpdatePolicy === 'ADMIN_APPROVAL_REQUIRED'
                    ? 'Cơ chế mặc định: Lead đề xuất ngày dự kiến thu → Admin phê duyệt trước khi cập nhật Dự báo 13 tuần'
                    : 'Đồng bộ trực tiếp vào Dự báo dòng tiền 13 tuần (không thay đổi hạn gốc hợp đồng)'
                }
              >
                Giá trị hợp đồng, hạn gốc và số tiền thực nhận chỉ đọc từ sổ kế toán. Tách biệt hoàn toàn 4 trạng thái: hoàn thành công việc, nghiệm thu, đủ điều kiện thu và đã nhận tiền.
              </AlertBanner>

              {contractSummary &&
                contractSummary.invalidInstallmentAmount > 0 &&
                financialAudience !== 'assignee' && (
                  <AlertBanner
                    tone="warning"
                    title={
                      financialAudience === 'financial_authorized'
                        ? 'Có khoản tiền thực nhận sai mã đợt — đang chờ Admin đối soát'
                        : 'Khoản thanh toán đang chờ bộ phận tài chính đối soát'
                    }
                    actions={
                      isAdmin ? (
                        <Button
                          variant="primary"
                          size="sm"
                          onClick={() => openReconciliationModal({ contractId: contract.id })}
                        >
                          Đối soát nội bộ
                        </Button>
                      ) : undefined
                    }
                  >
                    {financialAudience === 'financial_authorized' ? (
                      <>
                        Hợp đồng có{' '}
                        <strong>{formatVND(contractSummary.invalidInstallmentAmount)}</strong> ghi
                        nhận sai mã đợt thanh toán trên sổ kế toán. Hệ thống KHÔNG tự đoán và KHÔNG
                        đánh dấu Đã thu đủ khi chưa được Admin đối soát nội bộ.
                      </>
                    ) : (
                      'Khoản thanh toán đang chờ bộ phận tài chính đối soát.'
                    )}
                  </AlertBanner>
                )}

              {isAdmin &&
                contractSummary &&
                (contractActiveOverrides.length > 0 ||
                  contractSummary.reconciliationConflicts.length > 0) && (
                  <AlertBanner
                    tone={contractSummary.reconciliationConflicts.length > 0 ? 'warning' : 'info'}
                    title={
                      contractSummary.reconciliationConflicts.length > 0
                        ? 'Phát hiện xung đột đối soát khi kế toán cập nhật Google Sheets'
                        : `Đang áp dụng ${contractActiveOverrides.length} bản ghi đối soát nội bộ`
                    }
                    actions={
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => openReconciliationModal({ contractId: contract.id })}
                      >
                        Xem / Hoàn tác đối soát
                      </Button>
                    }
                  >
                    {contractSummary.reconciliationConflicts.length > 0
                      ? contractSummary.reconciliationConflicts[0].message
                      : 'Số liệu phân bổ nội bộ được lưu riêng trên Finance Hub và không làm thay đổi Google Sheets gốc.'}
                  </AlertBanner>
                )}

              <div className="space-y-3">
                {contract.installments.map((inst) => {
                  const schId = buildCollectionScheduleId(contract.id, inst.code);
                  const sch = schedules.find((s) => s.id === schId);
                  const instState = contractSummary?.installmentStates.find(
                    (s) => s.code === inst.code,
                  );
                  const pendingChange = sch?.pendingApprovalChangeId
                    ? forecastChanges.find((c) => c.id === sch.pendingApprovalChangeId)
                    : null;
                  const linkedTasks = tasks.filter(
                    (t) => t.installmentCode === inst.code,
                  );
                  const isPaid = Boolean(instState?.isPaid);
                  const isEditing = editingInstallmentCode === inst.code;

                  return (
                    <Card key={inst.code} padding="md" className="space-y-3">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono font-bold text-sm text-[#232B78]">
                              {inst.code}
                            </span>
                            <span className="font-medium text-[#111827]">{inst.label}</span>
                            {instState ? (
                              <StatusBadge tone={instState.unifiedStatusTone}>
                                {instState.unifiedStatusLabel}
                                {isPaid ? ' (chỉ đọc)' : ''}
                              </StatusBadge>
                            ) : null}
                            {!isPaid && pendingChange ? (
                              <StatusBadge tone="warning">Chờ Admin phê duyệt đổi ngày thu</StatusBadge>
                            ) : !isPaid && instState?.hasPendingReconciliation ? (
                              <StatusBadge tone="warning">Tạm giữ đối soát · chưa tự dự báo</StatusBadge>
                            ) : !isPaid && sch?.effectiveForecastDate ? (
                              <StatusBadge tone="info">Đang đưa vào Dự báo 13 tuần</StatusBadge>
                            ) : !isPaid ? (
                              <StatusBadge tone="warning">Chưa có ngày thu dự kiến</StatusBadge>
                            ) : null}
                          </div>

                          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[#475569] font-mono">
                            <span>
                              Hạn gốc HĐ:{' '}
                              <strong className="text-[#111827]">
                                {inst.dueDate ? formatDateVN(inst.dueDate) : 'Chưa có'}
                              </strong>
                            </span>
                            <span>
                              Ngày dự kiến thu (dự báo):{' '}
                              <strong className="text-[#1577AA]">
                                {sch?.effectiveForecastDate
                                  ? formatDateVN(sch.effectiveForecastDate)
                                  : 'Chưa chốt'}
                              </strong>
                            </span>
                            <span>
                              Giá trị đợt:{' '}
                              <strong className="text-[#232B78]">
                                {financialVisibility.canViewInstallmentAmounts
                                  ? formatVND(inst.expectedAmount)
                                  : 'Ẩn theo cấu hình quyền'}
                              </strong>
                            </span>
                            {financialVisibility.canViewInstallmentAmounts && instState && (
                              <>
                                <span>
                                  Đã thu khớp đợt:{' '}
                                  <strong className="text-[#15803D]">
                                    {formatVND(instState.totalApplied)}
                                  </strong>
                                </span>
                                <span>
                                  Còn phải thu:{' '}
                                  <strong
                                    className={
                                      instState.remaining > 0 ? 'text-[#B91C1C]' : 'text-[#15803D]'
                                    }
                                  >
                                    {formatVND(instState.remaining)}
                                  </strong>
                                </span>
                              </>
                            )}
                          </div>

                          {(() => {
                            const safeReconNotice = formatReconciliationNoticeForAudience(
                              instState?.reconciliationContext,
                              financialAudience,
                            );
                            if (!safeReconNotice) return null;
                            return (
                              <p className="text-[11px] text-[#9A4A10] flex items-center gap-1.5">
                                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                                {safeReconNotice}
                              </p>
                            );
                          })()}

                          {linkedTasks.length > 0 && (
                            <p className="text-[11px] text-[#64748B]">
                              Công việc gắn đợt này:{' '}
                              {linkedTasks
                                .map((t) => `${t.displayCode} (${t.progressPct}%)`)
                                .join(' · ')}
                            </p>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          {isAdmin && !isPaid && instState?.hasPendingReconciliation && (
                            <Button
                              variant="primary"
                              size="sm"
                              onClick={() => openReconciliationModal({ contractId: contract.id })}
                            >
                              Đối soát
                            </Button>
                          )}
                          {isAdmin && pendingChange && (() => {
                            const impact = getForecastChangeMinBalanceImpact(pendingChange);
                            return (
                              <div className="w-full rounded-[8px] border border-[#FDE68A] bg-[#FFFBEB] px-3 py-2 text-[11px] space-y-1">
                                <div className="font-semibold text-[#92400E]">
                                  Đề xuất đổi ngày thu từ {pendingChange.actorName}:{' '}
                                  <span className="font-mono">
                                    {impact.oldDate ? formatDateVN(impact.oldDate) : 'Chưa có'} →{' '}
                                    {formatDateVN(impact.newDate)}
                                    {impact.deltaDays !== null
                                      ? ` (${impact.deltaDays >= 0 ? '+' : ''}${impact.deltaDays} ngày)`
                                      : ''}
                                  </span>
                                </div>
                                <div className="flex flex-wrap gap-x-4 gap-y-0.5 text-[#78350F] font-mono">
                                  <span>Số tiền: <strong>{formatVND(impact.amount)}</strong></span>
                                  <span>
                                    Tuần dự báo:{' '}
                                    <strong>
                                      {impact.oldForecastWeek ? `W${impact.oldForecastWeek}` : 'Ngoài 13T'} →{' '}
                                      {impact.newForecastWeek ? `W${impact.newForecastWeek}` : 'Ngoài 13T'}
                                    </strong>
                                  </span>
                                  <span>
                                    Số dư thấp nhất 13T:{' '}
                                    <strong>
                                      {formatVND(impact.beforeMinBalanceVnd, true)} →{' '}
                                      {formatVND(impact.afterMinBalanceVnd, true)}
                                    </strong>{' '}
                                    (
                                    {impact.minBalanceDeltaVnd >= 0 ? '+' : ''}
                                    {formatVND(impact.minBalanceDeltaVnd, true)})
                                  </span>
                                </div>
                                <p className="text-[#78350F]">Lý do: {pendingChange.reason}</p>
                              </div>
                            );
                          })()}
                          {isAdmin && pendingChange && (
                            <>
                              <Button
                                variant="primary"
                                size="sm"
                                onClick={() =>
                                  reviewCollectionForecastChange({
                                    changeId: pendingChange.id,
                                    decision: 'APPROVED',
                                    reviewNote: 'Admin duyệt áp dụng vào Dự báo 13 tuần.',
                                  })
                                }
                              >
                                Duyệt ngày mới ({formatDateVN(pendingChange.proposedNewDate)})
                              </Button>
                              <Button
                                variant="danger"
                                size="sm"
                                onClick={() =>
                                  reviewCollectionForecastChange({
                                    changeId: pendingChange.id,
                                    decision: 'REJECTED',
                                    reviewNote: 'Giữ mốc dự báo hiện hành.',
                                  })
                                }
                              >
                                Từ chối
                              </Button>
                            </>
                          )}
                          {canUpdateCol && !isPaid && (
                            <Button
                              variant={isEditing ? 'ghost' : 'secondary'}
                              size="sm"
                              onClick={() => {
                                if (isEditing) {
                                  setEditingInstallmentCode(null);
                                } else {
                                  setShowCollectionAdvanced(false);
                                  openCollectionEditor(inst.code);
                                }
                              }}
                            >
                              {isEditing
                                ? 'Đóng form'
                                : project.forecastUpdatePolicy === 'ADMIN_APPROVAL_REQUIRED' && !isAdmin
                                  ? 'Đề xuất đổi ngày thu'
                                  : 'Cập nhật ngày dự kiến thu'}
                            </Button>
                          )}
                        </div>
                      </div>

                      {isEditing && (
                        <form
                          onSubmit={handleSaveCollection}
                          className="pt-3 border-t border-[#E6EBF7] space-y-3"
                        >
                          {/* Form tối giản Section 8: Lead chỉ cần nhập Ngày dự kiến thu mới + Lý do */}
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <FormField label="Ngày dự kiến thu mới" required>
                              <TextInput
                                type="date"
                                value={colExpectedDate}
                                onChange={(e) => setColExpectedDate(e.target.value)}
                              />
                            </FormField>
                            <FormField label="Lý do điều chỉnh" required>
                              <TextInput
                                value={colReason}
                                onChange={(e) => setColReason(e.target.value)}
                                placeholder="Ví dụ: Khách hàng yêu cầu bổ sung hồ sơ nghiệm thu."
                              />
                            </FormField>
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2">
                              <Button
                                type="button"
                                variant="secondary"
                                size="sm"
                                onClick={() => {
                                  const suggested = suggestCollectionDateFromTerms(
                                    colAcceptDate || colWorkDate || referenceDateISO,
                                    contract.paymentTermsRule,
                                  );
                                  if (suggested) setColExpectedDate(suggested);
                                }}
                              >
                                Gợi ý theo điều khoản ({contract.paymentTermsRule || 'Net 7'})
                              </Button>
                              <button
                                type="button"
                                onClick={() => setShowCollectionAdvanced((v) => !v)}
                                className="inline-flex items-center gap-1 text-[11px] font-medium text-[#1577AA] hover:underline cursor-pointer"
                              >
                                {showCollectionAdvanced ? (
                                  <>
                                    <ChevronUp className="w-3.5 h-3.5" /> Ẩn tùy chọn bổ sung
                                  </>
                                ) : (
                                  <>
                                    <ChevronDown className="w-3.5 h-3.5" /> Thông tin bổ sung (ngày nghiệm thu, độ chắc chắn...)
                                  </>
                                )}
                              </button>
                            </div>

                            {colExpectedDate && (
                              <span className="font-mono text-[11px] text-[#1577AA]">
                                Dự kiến tuần:{' '}
                                <strong>
                                  {weekPreviewIndex !== null
                                    ? `Tuần ${weekPreviewIndex}`
                                    : colExpectedDate > forecastStartISO
                                      ? 'Ngoài 13 tuần'
                                      : 'Trước mốc dự báo'}
                                </strong>
                              </span>
                            )}
                          </div>

                          {showCollectionAdvanced && (
                            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-2 border-t border-[#EEF1F9]">
                              <FormField label="Dự kiến hoàn thành việc">
                                <TextInput
                                  type="date"
                                  value={colWorkDate}
                                  onChange={(e) => setColWorkDate(e.target.value)}
                                />
                              </FormField>
                              <FormField label="Dự kiến khách nghiệm thu">
                                <TextInput
                                  type="date"
                                  value={colAcceptDate}
                                  onChange={(e) => setColAcceptDate(e.target.value)}
                                />
                              </FormField>
                              <FormField label="Mức độ chắc chắn">
                                <SelectInput
                                  value={colCertainty}
                                  onChange={(e) =>
                                    setColCertainty(e.target.value as CollectionCertaintyLevel)
                                  }
                                >
                                  <option value="HIGH">Cao (đã chốt với khách)</option>
                                  <option value="MEDIUM">Trung bình</option>
                                  <option value="LOW">Thấp (còn rủi ro chậm)</option>
                                </SelectInput>
                              </FormField>
                              <FormField label="Ghi chú thêm cho Admin">
                                <TextInput
                                  value={colImpactNote}
                                  onChange={(e) => setColImpactNote(e.target.value)}
                                  placeholder="Ghi chú ngắn..."
                                />
                              </FormField>
                            </div>
                          )}

                          <div className="flex justify-end gap-2">
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              onClick={() => setEditingInstallmentCode(null)}
                            >
                              Hủy
                            </Button>
                            <Button
                              type="submit"
                              variant="primary"
                              size="sm"
                              loading={savingCol}
                              disabled={!colExpectedDate || colReason.trim().length < 3}
                            >
                              {project.forecastUpdatePolicy === 'ADMIN_APPROVAL_REQUIRED' && !isAdmin
                                ? 'Gửi đề xuất chờ Admin duyệt'
                                : 'Lưu & đồng bộ Dự báo 13 tuần'}
                            </Button>
                          </div>
                        </form>
                      )}
                    </Card>
                  );
                })}
              </div>
            </div>
          )}

          {/* TAB 5: TÀI LIỆU (CHỈ ĐỌC LIÊN KẾT DRIVE, KHÔNG ĐỔI QUYỀN DRIVE) */}
          {activeTab === 'documents' && (
            <div className="space-y-4 text-xs">
              <Card padding="md" className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-[#232B78]">
                    Thư mục hồ sơ Google Drive của hợp đồng
                  </h3>
                  <p className="text-[#64748B] mt-0.5">
                    Liên kết mở ngoài ở chế độ chỉ đọc — hệ thống không tự động sửa quyền chia sẻ Google Drive.
                  </p>
                </div>
                {folderUrl ? (
                  <a
                    href={folderUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="h-9 px-3.5 rounded-[8px] border border-[#DCE2F2] bg-white hover:bg-[#F7F9FC] text-xs font-medium text-[#232B78] inline-flex items-center gap-1.5"
                  >
                    Mở thư mục Drive
                    <ExternalLink className="w-3.5 h-3.5 text-[#1577AA]" />
                  </a>
                ) : (
                  <span className="text-[#64748B]">Chưa gắn liên kết Drive trên Google Sheet.</span>
                )}
              </Card>

              <div className="space-y-2">
                <h3 className="font-semibold text-[#232B78]">Kết quả bàn giao &amp; Tài liệu từ công việc</h3>
                {tasks.every((t) => t.deliverables.length === 0 && t.brief.referenceLinks.length === 0) ? (
                  <p className="text-[#64748B]">Chưa có tài liệu bàn giao nào được đính kèm.</p>
                ) : (
                  <div className="rounded-[10px] border border-[#DCE2F2] divide-y divide-[#E6EBF7]">
                    {tasks.flatMap((t) => [
                      ...t.brief.referenceLinks.map((ref, idx) => ({
                        key: `ref_${t.id}_${idx}`,
                        code: t.displayCode,
                        title: ref.label,
                        url: ref.url,
                      })),
                      ...t.deliverables.map((del) => ({
                        key: `del_${del.id}`,
                        code: t.displayCode,
                        title: del.title,
                        url: del.url || '',
                      })),
                    ]).map((doc) => {
                      const safeUrl = safeExternalUrl(doc.url);
                      return (
                        <div
                          key={doc.key}
                          className="px-4 py-2.5 flex items-center justify-between gap-2"
                        >
                          <div>
                            <span className="font-mono font-semibold text-[#232B78] mr-2">
                              {doc.code}
                            </span>
                            <span className="font-medium text-[#111827]">{doc.title}</span>
                          </div>
                          {safeUrl ? (
                            <a
                              href={safeUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-[#1577AA] hover:underline inline-flex items-center gap-1"
                            >
                              Mở tài liệu
                              <ExternalLink className="w-3.5 h-3.5" />
                            </a>
                          ) : (
                            <span className="text-[#64748B]">Chưa gắn link</span>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 6: HOẠT ĐỘNG (AUDIT TRAIL) */}
          {activeTab === 'activity' && (
            <div className="space-y-3 text-xs">
              {history.length === 0 ? (
                <p className="text-[#64748B] py-4">Chưa có lịch sử hoạt động cho dự án này.</p>
              ) : (
                <div className="rounded-[10px] border border-[#DCE2F2] divide-y divide-[#E6EBF7]">
                  {history.map((h) => (
                    <div key={h.id} className="px-4 py-3 flex items-start justify-between gap-3">
                      <div>
                        <p className="font-medium text-[#111827]">{h.summary}</p>
                        <p className="text-[11px] text-[#64748B] mt-0.5">
                          {h.actorName} · {PROJECT_HISTORY_EVENT_LABELS[h.eventType] ?? 'Hoạt động dự án'}
                        </p>
                      </div>
                      <span className="font-mono text-[11px] text-[#64748B] shrink-0">
                        {h.createdAt.slice(0, 16).replace('T', ' ')}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </SlideOverDrawer>

      {/* MODAL GIAO VIỆC NHANH + MỞ RỘNG BRIEF 6 PHẦN (SECTION 6) */}
      <ModalDialog
        open={showCreateTask}
        onClose={() => setShowCreateTask(false)}
        title="Giao việc mới"
        subtitle={`${contract.code} · ${project.title}`}
        maxWidthClass="max-w-2xl"
        footer={
          <>
            <Button variant="secondary" size="sm" onClick={() => setShowCreateTask(false)}>
              Hủy
            </Button>
            <Button
              variant="primary"
              size="sm"
              loading={creatingTask}
              disabled={!newTaskTitle.trim() || !newTaskAssignee || !newTaskDeadline}
              onClick={(e) => handleCreateTaskSubmit(e)}
            >
              Tạo &amp; Giao việc
            </Button>
          </>
        }
      >
        <form onSubmit={handleCreateTaskSubmit} className="space-y-4">
          {/* 5 trường cốt lõi của Form giao việc nhanh */}
          <FormField label="1. Tên công việc" required>
            <TextInput
              value={newTaskTitle}
              onChange={(e) => setNewTaskTitle(e.target.value)}
              placeholder="Ví dụ: Rà soát điều khoản bảo mật hợp đồng..."
            />
          </FormField>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <FormField label="2. Người thực hiện" required>
              <SelectInput
                value={newTaskAssignee}
                onChange={(e) => setNewTaskAssignee(e.target.value)}
              >
                <option value="">-- Chọn chuyên viên --</option>
                {activeMembers.map((m) => (
                  <option key={m.uid} value={m.uid}>
                    {m.displayName} ({m.role === 'PROJECT_LEAD' ? 'Lead' : 'Chuyên viên'})
                  </option>
                ))}
              </SelectInput>
            </FormField>

            <FormField label="3. Deadline" required>
              <TextInput
                type="date"
                value={newTaskDeadline}
                onChange={(e) => setNewTaskDeadline(e.target.value)}
              />
            </FormField>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <FormField label="4. Kết quả cần bàn giao">
              <TextInput
                value={briefDeliverables}
                onChange={(e) => setBriefDeliverables(e.target.value)}
                placeholder="Ví dụ: Bản dự thảo hợp đồng DOCX + bảng lưu ý rủi ro"
              />
            </FormField>

            <FormField label="5. Mốc hoặc đợt thanh toán liên quan (nếu có)">
              <SelectInput
                value={newTaskInstallment}
                onChange={(e) => setNewTaskInstallment(e.target.value)}
              >
                <option value="">Không gắn đợt thanh toán</option>
                {contract.installments.map((inst) => (
                  <option key={inst.code} value={inst.code}>
                    {inst.code} — {inst.label}
                  </option>
                ))}
              </SelectInput>
            </FormField>
          </div>

          {/* Toggle mở rộng phần nâng cao (Brief 6 phần, mức ưu tiên, người phối hợp, trọng số) */}
          <div className="pt-2 border-t border-[#E6EBF7]">
            <button
              type="button"
              onClick={() => setShowAdvancedTaskFields((v) => !v)}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#1577AA] hover:underline cursor-pointer"
            >
              {showAdvancedTaskFields ? (
                <>
                  <ChevronUp className="w-4 h-4" /> Thu gọn Brief 6 phần &amp; Tùy chọn nâng cao
                </>
              ) : (
                <>
                  <ChevronDown className="w-4 h-4" /> Mở rộng Brief 6 phần &amp; Tùy chọn nâng cao (ưu tiên, phối hợp, checklist, tài liệu...)
                </>
              )}
            </button>
          </div>

          {showAdvancedTaskFields && (
            <div className="space-y-3 pt-2 border-t border-[#EEF1F9]">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <FormField label="Mức độ ưu tiên">
                  <SelectInput
                    value={newTaskPriority}
                    onChange={(e) => setNewTaskPriority(e.target.value as TaskPriority)}
                  >
                    <option value="LOW">Thấp</option>
                    <option value="NORMAL">Trung bình</option>
                    <option value="HIGH">Cao</option>
                    <option value="URGENT">Khẩn cấp</option>
                  </SelectInput>
                </FormField>
                <FormField label="Trọng số tiến độ (1–10)">
                  <TextInput
                    type="number"
                    min={1}
                    max={10}
                    value={newTaskWeight}
                    onChange={(e) => setNewTaskWeight(e.target.value)}
                  />
                </FormField>
              </div>

              {activeMembers.length > 1 && (
                <FormField label="Người phối hợp (tùy chọn)">
                  <div className="flex flex-wrap gap-2">
                    {activeMembers
                      .filter((m) => m.uid !== newTaskAssignee)
                      .map((m) => {
                        const checked = newTaskCollaborators.includes(m.uid);
                        return (
                          <label
                            key={m.uid}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[7px] border border-[#DCE2F2] bg-[#F8FAFC] text-xs cursor-pointer"
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) =>
                                setNewTaskCollaborators((prev) =>
                                  e.target.checked
                                    ? [...prev, m.uid]
                                    : prev.filter((id) => id !== m.uid),
                                )
                              }
                            />
                            <span>{m.displayName}</span>
                          </label>
                        );
                      })}
                  </div>
                </FormField>
              )}

              <p className="text-xs font-semibold text-[#232B78]">Brief chuẩn 6 phần</p>
              <FormField label="1. Mục tiêu công việc">
                <TextInput
                  value={briefObjective}
                  onChange={(e) => setBriefObjective(e.target.value)}
                  placeholder="Kết quả cuối cùng cần đạt được..."
                />
              </FormField>
              <FormField label="2. Nội dung thực hiện">
                <TextareaInput
                  rows={2}
                  value={briefScope}
                  onChange={(e) => setBriefScope(e.target.value)}
                  placeholder="Phạm vi, các bước chính cần triển khai..."
                />
              </FormField>
              <FormField label="3. Checklist đầu mục (mỗi dòng 1 mục)">
                <TextareaInput
                  rows={3}
                  value={briefChecklistText}
                  onChange={(e) => setBriefChecklistText(e.target.value)}
                  placeholder={'Đối chiếu văn bản gốc\nLập bảng so sánh rủi ro\nGửi Lead soát xét'}
                />
              </FormField>
              <FormField label="5. Liên kết tài liệu tham chiếu (HTTPS)">
                <TextInput
                  value={briefRefUrl}
                  onChange={(e) => setBriefRefUrl(e.target.value)}
                  placeholder="https://drive.google.com/..."
                />
              </FormField>
              <FormField label="6. Lưu ý của Lead">
                <TextInput
                  value={briefLeadNotes}
                  onChange={(e) => setBriefLeadNotes(e.target.value)}
                  placeholder="Lưu ý quan trọng khi làm việc với khách..."
                />
              </FormField>
            </div>
          )}
        </form>
      </ModalDialog>

      {/* MODAL GIAO NHIỀU VIỆC CÙNG LÚC DẠNG BẢNG (SECTION 6) */}
      <ModalDialog
        open={showBatchTasksModal}
        onClose={() => setShowBatchTasksModal(false)}
        title="Giao nhiều việc cùng lúc"
        subtitle={`${contract.code} · Nhập nhanh từng dòng công việc, lưu nháp hoặc giao toàn bộ ngay`}
        maxWidthClass="max-w-5xl"
        footer={
          <div className="w-full flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Button
                variant="secondary"
                size="sm"
                leftIcon={<Plus className="w-3.5 h-3.5" />}
                onClick={() =>
                  setBatchRows((prev) => [
                    ...prev,
                    {
                      key: `row_${Date.now()}_${prev.length + 1}`,
                      title: '',
                      assigneeUid:
                        activeMembers.find((m) => m.role === 'PROJECT_ASSIGNEE')?.uid ||
                        activeMembers[0]?.uid ||
                        '',
                      deadline: referenceDateISO,
                      deliverables: '',
                      installmentCode: '',
                      priority: 'NORMAL',
                    },
                  ])
                }
              >
                Thêm dòng
              </Button>
              <Button
                variant="ghost"
                size="sm"
                leftIcon={<Save className="w-3.5 h-3.5" />}
                onClick={handleSaveBatchDraft}
              >
                Lưu nháp
              </Button>
              {batchDraftStatus && (
                <span className="text-[11px] text-[#1577AA]">{batchDraftStatus}</span>
              )}
            </div>
            <div className="flex items-center gap-2">
              <Button variant="secondary" size="sm" onClick={() => setShowBatchTasksModal(false)}>
                Đóng
              </Button>
              <Button
                variant="primary"
                size="sm"
                loading={savingBatchTasks}
                disabled={
                  batchRows.filter((r) => r.title.trim() && r.assigneeUid && r.deadline).length === 0
                }
                onClick={handleSubmitBatchTasks}
              >
                Giao tất cả (
                {batchRows.filter((r) => r.title.trim() && r.assigneeUid && r.deadline).length})
              </Button>
            </div>
          </div>
        }
      >
        <div className="overflow-x-auto">
          <table className="w-full text-xs border-collapse">
            <thead>
              <tr className="border-b border-[#DCE2F2] text-left text-[#475569] bg-[#F8FAFC]">
                <th className="py-2 px-2 w-8">#</th>
                <th className="py-2 px-2 min-w-[200px]">Tên công việc *</th>
                <th className="py-2 px-2 min-w-[155px]">Người thực hiện *</th>
                <th className="py-2 px-2 w-[135px]">Deadline *</th>
                <th className="py-2 px-2 min-w-[160px]">Kết quả bàn giao</th>
                <th className="py-2 px-2 w-[115px]">Đợt thu</th>
                <th className="py-2 px-2 w-[88px] text-right">Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EEF1F9]">
              {batchRows.map((row, idx) => (
                <tr key={row.key}>
                  <td className="py-2 px-2 font-mono text-[#64748B]">{idx + 1}</td>
                  <td className="py-2 px-1.5">
                    <TextInput
                      value={row.title}
                      onChange={(e) =>
                        setBatchRows((prev) =>
                          prev.map((item) =>
                            item.key === row.key ? { ...item, title: e.target.value } : item,
                          ),
                        )
                      }
                      placeholder="Nhập tên công việc..."
                    />
                  </td>
                  <td className="py-2 px-1.5">
                    <SelectInput
                      value={row.assigneeUid}
                      onChange={(e) =>
                        setBatchRows((prev) =>
                          prev.map((item) =>
                            item.key === row.key ? { ...item, assigneeUid: e.target.value } : item,
                          ),
                        )
                      }
                    >
                      <option value="">-- Chọn --</option>
                      {activeMembers.map((m) => (
                        <option key={m.uid} value={m.uid}>
                          {m.displayName}
                        </option>
                      ))}
                    </SelectInput>
                  </td>
                  <td className="py-2 px-1.5">
                    <TextInput
                      type="date"
                      value={row.deadline}
                      onChange={(e) =>
                        setBatchRows((prev) =>
                          prev.map((item) =>
                            item.key === row.key ? { ...item, deadline: e.target.value } : item,
                          ),
                        )
                      }
                    />
                  </td>
                  <td className="py-2 px-1.5">
                    <TextInput
                      value={row.deliverables}
                      onChange={(e) =>
                        setBatchRows((prev) =>
                          prev.map((item) =>
                            item.key === row.key ? { ...item, deliverables: e.target.value } : item,
                          ),
                        )
                      }
                      placeholder="File / biên bản..."
                    />
                  </td>
                  <td className="py-2 px-1.5">
                    <SelectInput
                      value={row.installmentCode}
                      onChange={(e) =>
                        setBatchRows((prev) =>
                          prev.map((item) =>
                            item.key === row.key
                              ? { ...item, installmentCode: e.target.value }
                              : item,
                          ),
                        )
                      }
                    >
                      <option value="">Không</option>
                      {contract.installments.map((inst) => (
                        <option key={inst.code} value={inst.code}>
                          {inst.code}
                        </option>
                      ))}
                    </SelectInput>
                  </td>
                  <td className="py-2 px-1.5 text-right whitespace-nowrap">
                    <button
                      type="button"
                      title="Sao chép dòng"
                      onClick={() =>
                        setBatchRows((prev) => {
                          const clone: BatchTaskRowDraft = {
                            ...row,
                            key: `row_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
                          };
                          const next = [...prev];
                          next.splice(idx + 1, 0, clone);
                          return next;
                        })
                      }
                      className="p-1.5 rounded hover:bg-[#EEF1F9] text-[#1577AA] cursor-pointer"
                    >
                      <Copy className="w-3.5 h-3.5" />
                    </button>
                    {batchRows.length > 1 && (
                      <button
                        type="button"
                        title="Xóa dòng"
                        onClick={() =>
                          setBatchRows((prev) => prev.filter((item) => item.key !== row.key))
                        }
                        className="p-1.5 rounded hover:bg-[#FEF2F2] text-[#B91C1C] cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </ModalDialog>

      {/* MODAL ĐỔI DEADLINE KÈM LÝ DO (LEAD / ADMIN) */}
      <ModalDialog
        open={Boolean(deadlineTask)}
        onClose={() => setDeadlineTask(null)}
        title="Điều chỉnh deadline công việc"
        subtitle={deadlineTask ? `${deadlineTask.displayCode} · ${deadlineTask.title}` : undefined}
        footer={
          <>
            <Button variant="secondary" size="sm" onClick={() => setDeadlineTask(null)}>
              Hủy
            </Button>
            <Button
              variant="primary"
              size="sm"
              loading={savingDeadline}
              disabled={!newDeadlineInput || !deadlineReasonInput.trim()}
              onClick={(e) => handleSaveDeadlineEdit(e)}
            >
              Lưu deadline mới
            </Button>
          </>
        }
      >
        <form onSubmit={handleSaveDeadlineEdit} className="space-y-4">
          <FormField label="Deadline mới" required>
            <TextInput
              type="date"
              value={newDeadlineInput}
              onChange={(e) => setNewDeadlineInput(e.target.value)}
            />
          </FormField>
          <FormField label="Lý do điều chỉnh" required>
            <TextareaInput
              rows={3}
              value={deadlineReasonInput}
              onChange={(e) => setDeadlineReasonInput(e.target.value)}
              placeholder="Ghi rõ nguyên nhân điều chỉnh mốc thời gian..."
            />
          </FormField>
        </form>
      </ModalDialog>

      {/* MODAL DUYỆT KẾT QUẢ BÀN GIAO (LEAD / ADMIN) */}
      <ModalDialog
        open={Boolean(reviewTask)}
        onClose={() => setReviewTask(null)}
        title="Duyệt kết quả bàn giao"
        subtitle={reviewTask ? `${reviewTask.displayCode} · ${reviewTask.title}` : undefined}
        footer={
          <>
            <Button variant="secondary" size="sm" onClick={() => setReviewTask(null)}>
              Hủy
            </Button>
            <Button
              variant={reviewDecision === 'approved' ? 'primary' : 'danger'}
              size="sm"
              loading={savingReview}
              disabled={reviewDecision === 'revision_required' && !reviewNote.trim()}
              onClick={(e) => handleReviewSubmit(e)}
            >
              {reviewDecision === 'approved' ? 'Xác nhận hoàn thành' : 'Yêu cầu chỉnh sửa'}
            </Button>
          </>
        }
      >
        <form onSubmit={handleReviewSubmit} className="space-y-4">
          {reviewTask && reviewTask.deliverables.length > 0 && (
            <div className="rounded-[8px] border border-[#DCE2F2] bg-[#F8FAFC] p-3 text-xs space-y-1">
              <p className="font-semibold text-[#232B78]">Tài liệu nhân sự đã nộp:</p>
              {reviewTask.deliverables.map((d) => (
                <p key={d.id} className="text-[#1577AA] break-all">
                  {d.title}{d.url ? `: ${d.url}` : ''}
                </p>
              ))}
            </div>
          )}
          <FormField label="Quyết định của Lead">
            <SelectInput
              value={reviewDecision}
              onChange={(e) =>
                setReviewDecision(e.target.value as 'approved' | 'revision_required')
              }
            >
              <option value="approved">Chấp nhận hoàn thành (COMPLETED)</option>
              <option value="revision_required">Yêu cầu chỉnh sửa (REVISION_REQUIRED)</option>
            </SelectInput>
          </FormField>
          <FormField
            label="Nhận xét / Yêu cầu chỉnh sửa"
            required={reviewDecision === 'revision_required'}
          >
            <TextareaInput
              rows={3}
              value={reviewNote}
              onChange={(e) => setReviewNote(e.target.value)}
              placeholder="Ghi chú cụ thể cho người thực hiện..."
            />
          </FormField>
        </form>
      </ModalDialog>

      {/* MODAL ĐỀ NGHỊ ADMIN MỜI THÀNH VIÊN (SECTION 5: CHỈ EMAIL + NỘI DUNG ĐỀ XUẤT) */}
      <ModalDialog
        open={showInviteModal}
        onClose={() => setShowInviteModal(false)}
        title="Đề nghị mời thành viên chưa có tài khoản"
        subtitle="Đề nghị sẽ gửi thẳng vào hộp Phê duyệt của Admin để tạo tài khoản và phân quyền. Lead không tự cấp quyền hệ thống."
        footer={
          <>
            <Button variant="secondary" size="sm" onClick={() => setShowInviteModal(false)}>
              Hủy
            </Button>
            <Button
              variant="primary"
              size="sm"
              loading={sendingInvite}
              disabled={!inviteEmail.trim() || inviteReason.trim().length < 3}
              onClick={(e) => handleInviteSubmit(e)}
            >
              Gửi đề nghị cho Admin
            </Button>
          </>
        }
      >
        <form onSubmit={handleInviteSubmit} className="space-y-3">
          <FormField label="Email nhân sự đề nghị mời" required>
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
              placeholder="Ví dụ: Cần chuyên viên hỗ trợ rà soát hồ sơ pháp lý đợt 2..."
            />
          </FormField>
        </form>
      </ModalDialog>
    </>
  );
}
