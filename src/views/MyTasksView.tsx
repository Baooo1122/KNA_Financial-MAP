import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  Clock,
  ExternalLink,
  MessageSquare,
  Send,
  Upload,
} from 'lucide-react';
import {
  AlertBanner,
  Button,
  Card,
  FormField,
  ModalDialog,
  PageHeader,
  SegmentedTabs,
  SlideOverDrawer,
  StatusBadge,
  TextareaInput,
  TextInput,
} from '../design-system/index.ts';
import { useFinance } from '../context/FinanceContext.tsx';
import { diffDaysISO, formatDateVN, safeExternalUrl } from '../domain/engine.ts';
import {
  isSoleSystemAdmin,
  TASK_PRIORITY_META,
  TASK_STATUS_META,
  type ProjectTask,
} from '../domain/projectManagement.ts';

type MyTaskViewMode = 'LIST' | 'KANBAN' | 'CALENDAR';

export const MY_TASKS_KANBAN_COLUMNS = [
  {
    key: 'new',
    title: 'Mới giao',
    statuses: ['ASSIGNED'],
  },
  {
    key: 'doing',
    title: 'Đang thực hiện',
    statuses: [
      'ACCEPTED',
      'IN_PROGRESS',
      'WAITING_CLIENT',
      'WAITING_AUTHORITY',
      'WAITING_INTERNAL',
      'BLOCKED',
      'REVISION_REQUIRED',
      'ON_HOLD',
    ],
  },
  {
    key: 'review',
    title: 'Chờ Lead duyệt',
    statuses: ['SUBMITTED_FOR_REVIEW'],
  },
  {
    key: 'done',
    title: 'Hoàn thành',
    statuses: ['COMPLETED'],
  },
] as const;

export default function MyTasksView() {
  const {
    activeV22Member,
    projects,
    projectTasks,
    deadlineChangeRequests,
    referenceDateISO,
    transitionProjectTaskStatus,
    toggleTaskChecklistItem,
    addTaskComment,
    submitTaskDeliverable,
    submitDeadlineExtensionRequest,
    updateProjectTask,
  } = useFinance();

  const isAdmin = isSoleSystemAdmin(activeV22Member);
  // Section 7: Mặc định Kanban trên desktop, Danh sách trên mobile
  const [viewMode, setViewMode] = useState<MyTaskViewMode>(() =>
    typeof window !== 'undefined' && window.innerWidth < 768 ? 'LIST' : 'KANBAN',
  );
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);

  // Action states inside drawer
  const [commentText, setCommentText] = useState('');
  const [clarifyNote, setClarifyNote] = useState('');
  const [showClarifyBox, setShowClarifyBox] = useState(false);
  const [blockedNote, setBlockedNote] = useState('');
  const [showBlockedBox, setShowBlockedBox] = useState(false);

  // Deliverable submission form
  const [showDeliverableModal, setShowDeliverableModal] = useState(false);
  const [delivTitle, setDelivTitle] = useState('');
  const [delivUrl, setDelivUrl] = useState('');
  const [delivSummary, setDelivSummary] = useState('');
  const [savingDeliv, setSavingDeliv] = useState(false);

  // Deadline extension request form
  const [showExtModal, setShowExtModal] = useState(false);
  const [extProposedDate, setExtProposedDate] = useState('');
  const [extReason, setExtReason] = useState('');
  const [extBlocker, setExtBlocker] = useState('');
  const [savingExt, setSavingExt] = useState(false);
  const [busyStatusAction, setBusyStatusAction] = useState<string | null>(null);
  const [taskActionFeedback, setTaskActionFeedback] = useState<{
    tone: 'success' | 'error';
    text: string;
  } | null>(null);

  const handleTransitionStatus = async (params: {
    actionKey: string;
    taskId: string;
    nextStatus: ProjectTask['status'];
    note: string;
    successMessage: string;
  }) => {
    if (busyStatusAction) return;
    setBusyStatusAction(params.actionKey);
    setTaskActionFeedback(null);
    try {
      await transitionProjectTaskStatus({
        taskId: params.taskId,
        nextStatus: params.nextStatus,
        note: params.note,
      });
      setTaskActionFeedback({ tone: 'success', text: params.successMessage });
    } catch (err) {
      setTaskActionFeedback({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Không thể cập nhật trạng thái công việc.',
      });
    } finally {
      setBusyStatusAction(null);
    }
  };

  const myTasks = useMemo(() => {
    if (!activeV22Member) return [];
    if (isAdmin) return projectTasks.filter((t) => !t.archived);
    return projectTasks.filter(
      (t) =>
        (t.assigneeUid === activeV22Member.uid || t.collaboratorUids.includes(activeV22Member.uid)) &&
        !t.archived,
    );
  }, [activeV22Member, isAdmin, projectTasks]);

  const classifyTaskTiming = (t: ProjectTask) => {
    const isClosed = t.status === 'COMPLETED' || t.status === 'CANCELLED' || t.archived;
    if (isClosed || !t.currentWorkDeadline) return { isOverdue: false, isDueSoon: false };
    const delta = diffDaysISO(t.currentWorkDeadline, referenceDateISO);
    if (delta === null) return { isOverdue: false, isDueSoon: false };
    return {
      isOverdue: delta < 0,
      isDueSoon: delta >= 0 && delta <= 3,
    };
  };

  const filteredTasks = myTasks;

  const selectedTask = useMemo(
    () => myTasks.find((t) => t.id === selectedTaskId) ?? null,
    [myTasks, selectedTaskId],
  );

  const selectedTaskProject = useMemo(
    () => (selectedTask ? projects.find((p) => p.id === selectedTask.projectId) ?? null : null),
    [selectedTask, projects],
  );

  const selectedTaskExtHistory = useMemo(
    () =>
      selectedTask
        ? deadlineChangeRequests.filter((r) => r.taskId === selectedTask.id)
        : [],
    [selectedTask, deadlineChangeRequests],
  );

  const handleSubmitDeliverable = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTask || !delivTitle.trim()) return;
    setSavingDeliv(true);
    try {
      await submitTaskDeliverable({
        taskId: selectedTask.id,
        title: delivTitle.trim(),
        url: delivUrl.trim() || undefined,
        summary: delivSummary.trim() || 'Đã hoàn thiện sản phẩm bàn giao gửi Lead kiểm tra.',
      });
      setShowDeliverableModal(false);
      setDelivTitle('');
      setDelivUrl('');
      setDelivSummary('');
    } finally {
      setSavingDeliv(false);
    }
  };

  const handleSubmitExtension = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTask || !extProposedDate || !extReason.trim()) return;
    setSavingExt(true);
    try {
      await submitDeadlineExtensionRequest({
        taskId: selectedTask.id,
        proposedDeadline: extProposedDate,
        reason: extReason.trim(),
        blockerDetails: extBlocker.trim() || extReason.trim(),
      });
      setShowExtModal(false);
      setExtProposedDate('');
      setExtReason('');
      setExtBlocker('');
    } finally {
      setSavingExt(false);
    }
  };

  const getTaskAlertBadges = (t: ProjectTask) => {
    const { isOverdue, isDueSoon } = classifyTaskTiming(t);
    const badges: Array<{ label: string; tone: 'danger' | 'warning' }> = [];
    if (isOverdue) badges.push({ label: 'Quá hạn', tone: 'danger' });
    else if (isDueSoon) badges.push({ label: 'Sắp đến hạn', tone: 'warning' });
    if (t.status === 'BLOCKED') badges.push({ label: 'Vướng mắc', tone: 'danger' });
    if (t.status === 'REVISION_REQUIRED') badges.push({ label: 'Cần sửa', tone: 'warning' });
    return { isOverdue, isDueSoon, badges };
  };

  return (
    <div className="space-y-4 sm:space-y-5">
      <PageHeader
        title="Công việc của tôi"
        meta={
          <>
            <span className="font-semibold text-[#232B78]">Tất cả ({myTasks.length})</span>
            <span aria-hidden="true">·</span>
            <span>{activeV22Member?.displayName || 'Thành viên'}</span>
          </>
        }
        actions={
          <SegmentedTabs<MyTaskViewMode>
            ariaLabel="Chế độ hiển thị công việc"
            value={viewMode}
            onChange={setViewMode}
            items={[
              { id: 'KANBAN', label: 'Kanban' },
              { id: 'LIST', label: 'Danh sách' },
              { id: 'CALENDAR', label: 'Lịch' },
            ]}
          />
        }
      />

      {/* 3 VIEW MODES (MẶC ĐỊNH KANBAN 4 CỘT TRÊN DESKTOP — KHÔNG LẶP THẺ KPI VÀ BỘ LỌC DƯ THỪA) */}
      {filteredTasks.length === 0 ? (
        <Card padding="lg" className="text-center text-sm text-[#64748B]">
          Bạn chưa có công việc nào được giao.
        </Card>
      ) : viewMode === 'LIST' ? (
        <div className="space-y-2.5">
          {filteredTasks.map((t) => {
            const proj = projects.find((p) => p.id === t.projectId);
            const sMeta = TASK_STATUS_META[t.status];
            const { isOverdue, badges } = getTaskAlertBadges(t);

            return (
              <Card
                key={t.id}
                padding="md"
                className="hover:border-[#1D95D1]/70 transition-colors cursor-pointer"
              >
                <div
                  role="button"
                  tabIndex={0}
                  onClick={() => setSelectedTaskId(t.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setSelectedTaskId(t.id);
                    }
                  }}
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-mono text-xs font-semibold text-[#232B78]">
                        {t.displayCode}
                      </span>
                      <StatusBadge tone={sMeta.tone}>{sMeta.labelVi}</StatusBadge>
                      {badges.map((b) => (
                        <StatusBadge key={b.label} tone={b.tone}>
                          {b.label}
                        </StatusBadge>
                      ))}
                    </div>
                    <p className="text-sm font-semibold text-[#111827]">{t.title}</p>
                    <p className="text-xs text-[#64748B]">
                      {proj ? `${proj.customerName} · ${proj.contractCode}` : t.contractCode}
                      {t.installmentCode ? ` · Mốc ${t.installmentCode}` : ''}
                    </p>
                  </div>

                  <div className="flex items-center justify-between sm:justify-end gap-4 shrink-0">
                    <div className="text-left sm:text-right text-xs font-mono">
                      <p className={isOverdue ? 'text-[#B91C1C] font-semibold' : 'text-[#232B78]'}>
                        Hạn: {t.currentWorkDeadline ? formatDateVN(t.currentWorkDeadline) : '—'}
                      </p>
                      <p className="text-[#64748B] mt-0.5">Tiến độ: {t.progressPct}%</p>
                    </div>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelectedTaskId(t.id);
                      }}
                    >
                      Mở việc
                    </Button>
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      ) : viewMode === 'KANBAN' ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
          {MY_TASKS_KANBAN_COLUMNS.map((col) => {
            const items = filteredTasks.filter((t) =>
              (col.statuses as readonly string[]).includes(t.status),
            );
            return (
              <div
                key={col.key}
                className="rounded-[12px] border border-[#DCE2F2] bg-[#F8FAFC] p-3 space-y-2.5 min-h-[260px]"
              >
                <div className="flex items-center justify-between text-xs font-semibold text-[#232B78] pb-1 border-b border-[#E6EBF7]">
                  <span>{col.title}</span>
                  <span className="font-mono text-[#64748B] bg-white border border-[#DCE2F2] rounded px-1.5 py-0.5 text-[11px]">
                    {items.length}
                  </span>
                </div>
                {items.length === 0 ? (
                  <p className="text-[11px] text-[#94A3B8] text-center py-6">Chưa có công việc</p>
                ) : (
                  items.map((t) => {
                    const proj = projects.find((p) => p.id === t.projectId);
                    const { isOverdue, badges } = getTaskAlertBadges(t);
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => setSelectedTaskId(t.id)}
                        className={`w-full text-left rounded-[10px] border bg-white p-3 hover:border-[#1D95D1] transition-colors space-y-2 cursor-pointer ${
                          isOverdue ? 'border-[#FECACA]' : 'border-[#DCE2F2]'
                        }`}
                      >
                        {/* 1. Tên việc */}
                        <p className="text-xs font-semibold text-[#111827] leading-snug">
                          {t.title}
                        </p>

                        {/* 2. Khách hàng */}
                        <p className="text-[11px] text-[#475569] truncate">
                          {proj ? proj.customerName : t.contractCode}
                        </p>

                        {/* 3. Nhãn cảnh báo */}
                        {badges.length > 0 && (
                          <div className="flex flex-wrap items-center gap-1">
                            {badges.map((b) => (
                              <StatusBadge key={b.label} tone={b.tone}>
                                {b.label}
                              </StatusBadge>
                            ))}
                          </div>
                        )}

                        {/* 4. Deadline & Tiến độ */}
                        <div className="space-y-1 pt-1 border-t border-[#F1F5F9]">
                          <div className="flex items-center justify-between gap-2 text-[11px] font-mono">
                            <span
                              className={
                                isOverdue ? 'text-[#B91C1C] font-semibold' : 'text-[#475569]'
                              }
                            >
                              Hạn: {t.currentWorkDeadline ? formatDateVN(t.currentWorkDeadline) : '—'}
                            </span>
                            <span className="font-semibold text-[#232B78]">{t.progressPct}%</span>
                          </div>
                          <div className="h-1.5 rounded-full bg-[#EEF1F9] overflow-hidden">
                            <div
                              className={`h-full rounded-full ${
                                t.status === 'COMPLETED'
                                  ? 'bg-[#15803D]'
                                  : isOverdue
                                    ? 'bg-[#DC2626]'
                                    : 'bg-[#232B78]'
                              }`}
                              style={{ width: `${t.progressPct}%` }}
                            />
                          </div>
                        </div>
                      </button>
                    );
                  })
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {Array.from(
            filteredTasks.reduce((acc, t) => {
              const key = (t.currentWorkDeadline || '9999-99').slice(0, 7);
              const list = acc.get(key) ?? [];
              list.push(t);
              acc.set(key, list);
              return acc;
            }, new Map<string, ProjectTask[]>()),
          )
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([monthKey, monthTasks]) => (
              <Card key={monthKey} padding="md" className="space-y-3">
                <p className="text-xs font-mono font-semibold text-[#232B78] flex items-center gap-1.5">
                  <Calendar className="w-4 h-4" />
                  {monthKey === '9999-99'
                    ? `Chưa đặt hạn (${monthTasks.length} việc)`
                    : `Tháng ${monthKey.slice(5)}/${monthKey.slice(0, 4)} (${monthTasks.length} việc)`}
                </p>
                <div className="space-y-2">
                  {monthTasks
                    .sort((a, b) =>
                      (a.currentWorkDeadline || '9999-99-99').localeCompare(
                        b.currentWorkDeadline || '9999-99-99',
                      ),
                    )
                    .map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => setSelectedTaskId(t.id)}
                        className="w-full text-left rounded-[8px] border border-[#E6EBF7] bg-[#F8FAFC] hover:bg-white p-2.5 text-xs cursor-pointer"
                      >
                        <div className="flex justify-between font-mono text-[11px]">
                          <span className="font-semibold text-[#232B78]">{t.displayCode}</span>
                          <span>
                            {t.currentWorkDeadline ? formatDateVN(t.currentWorkDeadline) : '—'}
                          </span>
                        </div>
                        <p className="font-medium text-[#111827] mt-0.5">{t.title}</p>
                      </button>
                    ))}
                </div>
              </Card>
            ))}
        </div>
      )}

      {/* TASK DETAIL DRAWER (MOBILE-OPTIMIZED + 6-SECTION BRIEF + ONE-TAP ACTIONS) */}
      <SlideOverDrawer
        open={Boolean(selectedTask)}
        onClose={() => {
          setSelectedTaskId(null);
          setShowClarifyBox(false);
          setShowBlockedBox(false);
        }}
        title={selectedTask ? `${selectedTask.displayCode} · ${selectedTask.title}` : 'Chi tiết công việc'}
        subtitle={
          selectedTask
            ? `${selectedTaskProject?.title || selectedTask.contractCode} · Deadline ${
                selectedTask.currentWorkDeadline ? formatDateVN(selectedTask.currentWorkDeadline) : 'Chưa đặt'
              }`
            : undefined
        }
        widthClass="max-w-2xl"
      >
        {selectedTask && (
          <div className="space-y-5 text-xs">
            {/* Trạng thái & Thanh thao tác một chạm */}
            <div className="rounded-[10px] border border-[#DCE2F2] bg-[#F8FAFC] p-3.5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <StatusBadge tone={TASK_STATUS_META[selectedTask.status].tone} size="sm">
                    {TASK_STATUS_META[selectedTask.status].labelVi}
                  </StatusBadge>
                  <StatusBadge tone={TASK_PRIORITY_META[selectedTask.priority].tone}>
                    Ưu tiên: {TASK_PRIORITY_META[selectedTask.priority].labelVi}
                  </StatusBadge>
                </div>
                <span className="font-mono font-semibold text-[#232B78]">
                  Tiến độ: {selectedTask.progressPct}%
                </span>
              </div>

              {/* Thanh trượt cập nhật tiến độ nhanh khi đang làm */}
              {(selectedTask.status === 'IN_PROGRESS' ||
                selectedTask.status === 'ACCEPTED' ||
                selectedTask.status === 'REVISION_REQUIRED') && (
                <div className="space-y-1">
                  <label htmlFor="task-progress-range" className="text-[11px] text-[#475569] block">
                    Cập nhật phần trăm hoàn thành công việc
                  </label>
                  <input
                    id="task-progress-range"
                    type="range"
                    min={0}
                    max={95}
                    step={5}
                    value={selectedTask.progressPct}
                    onChange={(e) =>
                      updateProjectTask({
                        taskId: selectedTask.id,
                        progressPct: Number(e.target.value),
                      })
                    }
                    className="w-full accent-[#232B78]"
                  />
                </div>
              )}

              {/* One-tap workflow buttons — dễ chạm trên điện thoại, có trạng thái đang lưu & chống bấm lặp */}
              <div className="flex flex-wrap gap-2">
                {selectedTask.status === 'ASSIGNED' && (
                  <>
                    <Button
                      variant="primary"
                      size="sm"
                      className="min-h-[44px]"
                      disabled={Boolean(busyStatusAction)}
                      leftIcon={<CheckCircle2 className="w-4 h-4" />}
                      onClick={() =>
                        void handleTransitionStatus({
                          actionKey: 'accept',
                          taskId: selectedTask.id,
                          nextStatus: 'ACCEPTED',
                          note: 'Đã nhận việc và xác nhận hiểu rõ yêu cầu.',
                          successMessage: 'Đã xác nhận nhận việc thành công.',
                        })
                      }
                    >
                      {busyStatusAction === 'accept' ? 'Đang lưu...' : 'Nhận việc'}
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      className="min-h-[44px]"
                      disabled={Boolean(busyStatusAction)}
                      onClick={() => setShowClarifyBox((v) => !v)}
                    >
                      Hỏi làm rõ
                    </Button>
                  </>
                )}

                {(selectedTask.status === 'ACCEPTED' ||
                  selectedTask.status === 'WAITING_INTERNAL' ||
                  selectedTask.status === 'REVISION_REQUIRED' ||
                  selectedTask.status === 'BLOCKED') && (
                  <Button
                    variant="primary"
                    size="sm"
                    className="min-h-[44px]"
                    disabled={Boolean(busyStatusAction)}
                    onClick={() =>
                      void handleTransitionStatus({
                        actionKey: 'start',
                        taskId: selectedTask.id,
                        nextStatus: 'IN_PROGRESS',
                        note: 'Bắt đầu triển khai công việc.',
                        successMessage: 'Đã chuyển công việc sang Đang thực hiện.',
                      })
                    }
                  >
                    {busyStatusAction === 'start' ? 'Đang lưu...' : 'Bắt đầu thực hiện'}
                  </Button>
                )}

                {selectedTask.status !== 'COMPLETED' &&
                  selectedTask.status !== 'CANCELLED' &&
                  selectedTask.status !== 'SUBMITTED_FOR_REVIEW' && (
                    <>
                      <Button
                        variant="secondary"
                        size="sm"
                        className="min-h-[44px]"
                        disabled={Boolean(busyStatusAction)}
                        leftIcon={<AlertTriangle className="w-4 h-4" />}
                        onClick={() => setShowBlockedBox((v) => !v)}
                      >
                        Báo vướng mắc
                      </Button>
                      <Button
                        variant="secondary"
                        size="sm"
                        className="min-h-[44px]"
                        disabled={Boolean(busyStatusAction)}
                        leftIcon={<Clock className="w-4 h-4" />}
                        onClick={() => {
                          setExtProposedDate(selectedTask.currentWorkDeadline);
                          setExtReason('');
                          setExtBlocker('');
                          setShowExtModal(true);
                        }}
                      >
                        Đề xuất gia hạn
                      </Button>
                      <Button
                        variant="primary"
                        size="sm"
                        className="min-h-[44px]"
                        disabled={Boolean(busyStatusAction)}
                        leftIcon={<Upload className="w-4 h-4" />}
                        onClick={() => {
                          setDelivTitle(`Kết quả ${selectedTask.displayCode}`);
                          setDelivUrl('');
                          setDelivSummary('');
                          setShowDeliverableModal(true);
                        }}
                      >
                        Gửi kết quả cho Lead duyệt
                      </Button>
                    </>
                  )}
              </div>

              {taskActionFeedback && (
                <div
                  role="status"
                  className={`rounded-lg px-3 py-2 text-xs font-medium border ${
                    taskActionFeedback.tone === 'success'
                      ? 'bg-[#ECFDF5] border-[#BBF7D0] text-[#166534]'
                      : 'bg-[#FEF2F2] border-[#FECACA] text-[#991B1B]'
                  }`}
                >
                  {taskActionFeedback.text}
                </div>
              )}

              {showClarifyBox && (
                <div className="pt-2 border-t border-[#E6EBF7] flex gap-2">
                  <TextInput
                    value={clarifyNote}
                    onChange={(e) => setClarifyNote(e.target.value)}
                    placeholder="Nhập câu hỏi cần Lead làm rõ..."
                  />
                  <Button
                    variant="primary"
                    size="sm"
                    disabled={!clarifyNote.trim()}
                    onClick={async () => {
                      await addTaskComment({
                        taskId: selectedTask.id,
                        message: clarifyNote.trim(),
                        kind: 'clarification',
                      });
                      await transitionProjectTaskStatus({
                        taskId: selectedTask.id,
                        nextStatus: 'WAITING_INTERNAL',
                        note: clarifyNote.trim(),
                      });
                      setClarifyNote('');
                      setShowClarifyBox(false);
                    }}
                  >
                    Gửi
                  </Button>
                </div>
              )}

              {showBlockedBox && (
                <div className="pt-2 border-t border-[#E6EBF7] flex gap-2">
                  <TextInput
                    value={blockedNote}
                    onChange={(e) => setBlockedNote(e.target.value)}
                    placeholder="Mô tả vướng mắc đang chặn tiến độ..."
                  />
                  <Button
                    variant="danger"
                    size="sm"
                    disabled={!blockedNote.trim()}
                    onClick={async () => {
                      await transitionProjectTaskStatus({
                        taskId: selectedTask.id,
                        nextStatus: 'BLOCKED',
                        note: blockedNote.trim(),
                      });
                      setBlockedNote('');
                      setShowBlockedBox(false);
                    }}
                  >
                    Báo chặn
                  </Button>
                </div>
              )}
            </div>

            {selectedTask.status === 'SUBMITTED_FOR_REVIEW' && (
              <AlertBanner tone="info" title="Đang chờ Lead duyệt kết quả">
                Chuyên viên không tự xác nhận hoàn thành cuối cùng — công việc sẽ chuyển Hoàn thành
                sau khi Lead nghiệm thu.
              </AlertBanner>
            )}

            {/* BRIEF CHUẨN 6 PHẦN */}
            <section className="space-y-3 rounded-[10px] border border-[#DCE2F2] p-4">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-[#232B78]">
                Brief công việc (6 phần)
              </h3>
              <div className="space-y-2.5">
                <div>
                  <p className="font-semibold text-[#334155]">1. Mục tiêu công việc</p>
                  <p className="text-[#111827] mt-0.5">{selectedTask.brief.objective || '—'}</p>
                </div>
                <div>
                  <p className="font-semibold text-[#334155]">2. Nội dung thực hiện</p>
                  <p className="text-[#111827] mt-0.5 whitespace-pre-line">
                    {selectedTask.brief.scope || '—'}
                  </p>
                </div>
                <div>
                  <p className="font-semibold text-[#334155] mb-1">
                    3. Checklist công việc ({selectedTask.checklist.filter((c) => c.completed).length}/
                    {selectedTask.checklist.length})
                  </p>
                  {selectedTask.checklist.length === 0 ? (
                    <p className="text-[#64748B]">Chưa có đầu mục checklist.</p>
                  ) : (
                    <div className="space-y-1.5">
                      {selectedTask.checklist.map((item) => (
                        <label
                          key={item.id}
                          className="flex items-start gap-2 rounded-[6px] bg-[#F8FAFC] px-2.5 py-2 cursor-pointer hover:bg-[#EEF1F9]/60"
                        >
                          <input
                            type="checkbox"
                            checked={item.completed}
                            disabled={selectedTask.status === 'COMPLETED'}
                            onChange={() => toggleTaskChecklistItem(selectedTask.id, item.id)}
                            className="mt-0.5"
                          />
                          <span className={item.completed ? 'line-through text-[#64748B]' : 'text-[#111827]'}>
                            {item.label}
                          </span>
                        </label>
                      ))}
                    </div>
                  )}
                </div>
                <div>
                  <p className="font-semibold text-[#334155]">4. Kết quả bàn giao yêu cầu</p>
                  <p className="text-[#111827] mt-0.5">
                    {selectedTask.brief.deliverables || '—'}
                  </p>
                </div>
                <div>
                  <p className="font-semibold text-[#334155]">5. Tài liệu tham chiếu</p>
                  {selectedTask.brief.referenceLinks.length === 0 ? (
                    <p className="text-[#64748B] mt-0.5">Không có tài liệu đính kèm.</p>
                  ) : (
                    <div className="mt-1 space-y-1">
                      {selectedTask.brief.referenceLinks.map((ref, idx) => {
                        const safeUrl = safeExternalUrl(ref.url);
                        return (
                          <div key={`${ref.url}_${idx}`}>
                            {safeUrl ? (
                              <a
                                href={safeUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-[#1577AA] hover:underline inline-flex items-center gap-1"
                              >
                                {ref.label}
                                <ExternalLink className="w-3 h-3" />
                              </a>
                            ) : (
                              <span className="text-[#64748B]">{ref.label}</span>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
                <div>
                  <p className="font-semibold text-[#334155]">6. Lưu ý của Lead</p>
                  <p className="text-[#9A4A10] mt-0.5">{selectedTask.brief.leadNotes || '—'}</p>
                </div>
              </div>
            </section>

            {/* Lịch sử đề xuất gia hạn */}
            {selectedTaskExtHistory.length > 0 && (
              <section className="space-y-2">
                <h3 className="font-semibold text-[#232B78]">Lịch sử đề xuất gia hạn deadline</h3>
                <div className="rounded-[10px] border border-[#DCE2F2] divide-y divide-[#E6EBF7]">
                  {selectedTaskExtHistory.map((r) => (
                    <div key={r.id} className="px-3 py-2.5 space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-[#232B78]">
                          {formatDateVN(r.currentDeadline)} → {formatDateVN(r.proposedDeadline)}
                        </span>
                        <StatusBadge
                          tone={
                            r.status === 'APPROVED'
                              ? 'success'
                              : r.status === 'REJECTED'
                                ? 'danger'
                                : 'warning'
                          }
                        >
                          {r.status === 'APPROVED'
                            ? 'Đã duyệt'
                            : r.status === 'REJECTED'
                              ? 'Từ chối'
                              : r.status === 'COUNTER_PROPOSED'
                                ? 'Đề xuất mốc mới'
                                : 'Chờ Lead duyệt'}
                        </StatusBadge>
                      </div>
                      <p className="text-[#334155]">Lý do: {r.reason}</p>
                      {r.decisionNote && (
                        <p className="text-[#1577AA]">Phản hồi Lead: {r.decisionNote}</p>
                      )}
                    </div>
                  ))}
                </div>
              </section>
            )}

            {/* Trao đổi / Bình luận công việc */}
            <section className="space-y-2.5">
              <h3 className="font-semibold text-[#232B78] flex items-center gap-1.5">
                <MessageSquare className="w-3.5 h-3.5" />
                Trao đổi công việc ({selectedTask.comments.length})
              </h3>
              <div className="rounded-[10px] border border-[#DCE2F2] divide-y divide-[#E6EBF7] max-h-48 overflow-y-auto">
                {selectedTask.comments.length === 0 ? (
                  <p className="px-3 py-3 text-[#64748B]">Chưa có bình luận nào.</p>
                ) : (
                  selectedTask.comments.map((c) => (
                    <div key={c.id} className="px-3 py-2">
                      <div className="flex justify-between text-[11px] text-[#64748B]">
                        <span className="font-semibold text-[#232B78]">{c.authorName}</span>
                        <span className="font-mono">{c.createdAt.slice(0, 16).replace('T', ' ')}</span>
                      </div>
                      <p className="text-[#111827] mt-0.5">{c.message}</p>
                    </div>
                  ))
                )}
              </div>
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!commentText.trim()) return;
                  await addTaskComment({
                    taskId: selectedTask.id,
                    message: commentText.trim(),
                  });
                  setCommentText('');
                }}
                className="flex gap-2"
              >
                <TextInput
                  value={commentText}
                  onChange={(e) => setCommentText(e.target.value)}
                  placeholder="Nhập cập nhật tiến độ hoặc câu hỏi cho Lead..."
                />
                <Button
                  type="submit"
                  variant="primary"
                  size="sm"
                  leftIcon={<Send className="w-3.5 h-3.5" />}
                  disabled={!commentText.trim()}
                >
                  Gửi
                </Button>
              </form>
            </section>
          </div>
        )}
      </SlideOverDrawer>

      {/* MODAL GỬI KẾT QUẢ BÀN GIAO */}
      <ModalDialog
        open={showDeliverableModal}
        onClose={() => setShowDeliverableModal(false)}
        title="Gửi kết quả công việc cho Lead duyệt"
        subtitle={selectedTask ? `${selectedTask.displayCode} · ${selectedTask.title}` : undefined}
        footer={
          <>
            <Button variant="secondary" size="sm" onClick={() => setShowDeliverableModal(false)}>
              Hủy
            </Button>
            <Button
              variant="primary"
              size="sm"
              loading={savingDeliv}
              disabled={!delivTitle.trim()}
              onClick={(e) => handleSubmitDeliverable(e)}
            >
              Gửi Lead nghiệm thu
            </Button>
          </>
        }
      >
        <form onSubmit={handleSubmitDeliverable} className="space-y-3">
          <FormField label="Tên sản phẩm / Tài liệu bàn giao" required>
            <TextInput
              value={delivTitle}
              onChange={(e) => setDelivTitle(e.target.value)}
              placeholder="Ví dụ: Bản rà soát hợp đồng v2.docx"
            />
          </FormField>
          <FormField label="Liên kết Google Drive / Tài liệu (HTTPS)">
            <TextInput
              value={delivUrl}
              onChange={(e) => setDelivUrl(e.target.value)}
              placeholder="https://drive.google.com/..."
            />
          </FormField>
          <FormField label="Tóm tắt kết quả bàn giao">
            <TextareaInput
              rows={2}
              value={delivSummary}
              onChange={(e) => setDelivSummary(e.target.value)}
              placeholder="Tóm tắt các điểm đã hoàn thiện để Lead kiểm tra nhanh..."
            />
          </FormField>
        </form>
      </ModalDialog>

      {/* MODAL ĐỀ XUẤT GIA HẠN DEADLINE */}
      <ModalDialog
        open={showExtModal}
        onClose={() => setShowExtModal(false)}
        title="Đề xuất gia hạn deadline"
        subtitle="Deadline chỉ thay đổi sau khi Lead xem xét và phê duyệt."
        footer={
          <>
            <Button variant="secondary" size="sm" onClick={() => setShowExtModal(false)}>
              Hủy
            </Button>
            <Button
              variant="primary"
              size="sm"
              loading={savingExt}
              disabled={!extProposedDate || !extReason.trim()}
              onClick={(e) => handleSubmitExtension(e)}
            >
              Gửi đề xuất cho Lead
            </Button>
          </>
        }
      >
        <form onSubmit={handleSubmitExtension} className="space-y-3">
          <FormField label="Ngày hoàn thành đề xuất mới" required>
            <TextInput
              type="date"
              value={extProposedDate}
              onChange={(e) => setExtProposedDate(e.target.value)}
            />
          </FormField>
          <FormField label="Lý do cần gia hạn" required>
            <TextareaInput
              rows={2}
              value={extReason}
              onChange={(e) => setExtReason(e.target.value)}
              placeholder="Nêu rõ nguyên nhân khách quan và phương án hoàn tất đúng mốc mới..."
            />
          </FormField>
          <FormField label="Chi tiết vướng mắc / Điểm nghẽn">
            <TextareaInput
              rows={2}
              value={extBlocker}
              onChange={(e) => setExtBlocker(e.target.value)}
              placeholder="Ví dụ: Đang chờ cơ quan nhà nước / khách hàng bổ sung chứng từ..."
            />
          </FormField>
        </form>
      </ModalDialog>
    </div>
  );
}
