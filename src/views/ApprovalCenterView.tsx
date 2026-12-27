import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  FilePlus2,
  Info,
  Link2,
  RefreshCw,
  ShieldCheck,
  UserCheck,
  UserPlus,
  XCircle,
} from 'lucide-react';
import { InfoTooltip } from '../components/InfoTooltip.tsx';
import { Button, KpiCard, PageHeader } from '../design-system/index.ts';
import { useFinance } from '../context/FinanceContext.tsx';
import { formatDateVN, formatVND } from '../domain/engine.ts';
import {
  APPROVAL_REQUEST_TYPE_LABELS,
  IAM_ROLE_DEFINITIONS,
  type ApprovalLifecycleStatus,
  type ApprovalRequestGroup,
  type ApprovalRequestRecord,
  type ApprovalRequestType,
} from '../domain/iamV22.ts';
import { isSoleSystemAdmin } from '../domain/projectManagement.ts';

type ApprovalTabKey =
  | 'all'
  | 'pending_my_action'
  | 'created_by_me'
  | 'access'
  | 'financial'
  | 'processed'
  | 'policies';

const STATUS_STYLE: Record<ApprovalLifecycleStatus, { label: string; cls: string }> = {
  DRAFT: { label: 'Bản nháp', cls: 'bg-[#F3F4F6] text-[#4B5563] border-[#D1D5DB]' },
  SUBMITTED: { label: 'Đã gửi duyệt', cls: 'bg-[#EDF7FD] text-[#1577AA] border-[#BAE6FD]' },
  PENDING_APPROVAL: { label: 'Chờ phê duyệt', cls: 'bg-[#FFFBEB] text-[#B45309] border-[#FDE68A]' },
  NEED_MORE_INFORMATION: { label: 'Cần bổ sung', cls: 'bg-[#FEF6EE] text-[#9A4A10] border-[#FED7AA]' },
  APPROVED: { label: 'Đã phê duyệt', cls: 'bg-[#ECFDF5] text-[#047857] border-[#A7F3D0]' },
  REJECTED: { label: 'Đã từ chối', cls: 'bg-[#FEF2F2] text-[#B91C1C] border-[#FECACA]' },
  CANCELLED: { label: 'Đã hủy', cls: 'bg-[#F3F4F6] text-[#6B7280] border-[#D1D5DB]' },
  EXPIRED: { label: 'Hết hạn duyệt', cls: 'bg-[#F3F4F6] text-[#6B7280] border-[#D1D5DB]' },
  IMPLEMENTED: { label: 'Đã triển khai', cls: 'bg-[#ECFDF5] text-[#047857] border-[#A7F3D0]' },
  CLOSED: { label: 'Đã đóng', cls: 'bg-[#F3F4F6] text-[#4B5563] border-[#D1D5DB]' },
};

const GROUP_A_TYPES: ApprovalRequestType[] = [
  'access_join_workspace',
  'access_add_permission',
  'access_change_role',
  'access_entity_scope',
  'access_export_data',
  'access_restore',
  'access_grant_admin',
];

const GROUP_B_TYPES: ApprovalRequestType[] = [
  'fin_budget_proposal',
  'fin_fund_replenishment',
  'fin_off_budget_expense',
  'fin_cashflow_plan_adjustment',
  'fin_ar_handling',
  'fin_liquidity_threshold_change',
  'fin_idle_cash_allocation',
  'fin_period_reopen',
  'fin_confirmed_data_adjustment',
];

export default function ApprovalCenterView() {
  const {
    workspace,
    activeV22Member,
    v22Members,
    v22ApprovalRequests,
    v22ApprovalPolicies,
    createApprovalRequest,
    decideApprovalRequest,
    reviseApprovalRequest,
    canPerformModuleAction,
    setActiveTab,
    projects,
    collectionForecastChanges,
    memberInviteRequests,
    reviewCollectionForecastChange,
    reviewMemberInviteRequest,
    assignProjectLead,
    getForecastChangeMinBalanceImpact,
  } = useFinance();

  const isAdmin = isSoleSystemAdmin(activeV22Member);
  const [confirmLeadSelection, setConfirmLeadSelection] = useState<Record<string, string>>({});

  const pendingForecastChanges = useMemo(
    () =>
      collectionForecastChanges.filter((c) => c.approvalStatus === 'PENDING_ADMIN_APPROVAL'),
    [collectionForecastChanges],
  );
  const pendingLeadInviteRequests = useMemo(
    () => memberInviteRequests.filter((r) => r.status === 'PENDING'),
    [memberInviteRequests],
  );
  const contractsNeedingAdminLead = useMemo(
    () =>
      projects.filter(
        (p) =>
          p.leadAcceptanceStatus === 'NEEDS_ADMIN_CONFIRMATION' ||
          p.leadAcceptanceStatus === 'MISASSIGNED_REPORTED',
      ),
    [projects],
  );

  const [tab, setTab] = useState<ApprovalTabKey>('all');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [decisionComment, setDecisionComment] = useState('');
  const [busyDecision, setBusyDecision] = useState(false);

  // Modal tạo đề xuất mới
  const [createOpen, setCreateOpen] = useState(false);
  const [newGroup, setNewGroup] = useState<ApprovalRequestGroup>('FINANCIAL');
  const [newType, setNewType] = useState<ApprovalRequestType>('fin_budget_proposal');
  const [newTitle, setNewTitle] = useState('');
  const [newContent, setNewContent] = useState('');
  const [newReason, setNewReason] = useState('');
  const [newEntityId, setNewEntityId] = useState(workspace.entities[0]?.id || 'ALL');
  const [newAmountStr, setNewAmountStr] = useState('');
  const [newSupportingData, setNewSupportingData] = useState('');
  const [newLinkedActionId, setNewLinkedActionId] = useState('');

  // Form chỉnh sửa nội dung khi cần bổ sung (tăng contentVersion → duyệt lại)
  const [reviseOpen, setReviseOpen] = useState(false);
  const [reviseTitle, setReviseTitle] = useState('');
  const [reviseContent, setReviseContent] = useState('');
  const [reviseAmountStr, setReviseAmountStr] = useState('');
  const [reviseReason, setReviseReason] = useState('');

  const canCreate = canPerformModuleAction('approval_center', 'create');
  const canManagePolicy =
    canPerformModuleAction('system_settings', 'manage_approval_policies') ||
    canPerformModuleAction('approval_center', 'manage_approval_policies');

  const isPendingForMe = (reqItem: ApprovalRequestRecord): boolean => {
    if (!activeV22Member) return false;
    if (reqItem.requesterUid === activeV22Member.uid) return false;
    if (reqItem.routingStatus === 'awaiting_policy_config') return false;
    if (reqItem.status !== 'PENDING_APPROVAL' && reqItem.status !== 'SUBMITTED') return false;
    return activeV22Member.roles.some((r) => reqItem.assignedApproverRoles.includes(r));
  };

  const filteredRequests = useMemo(() => {
    return v22ApprovalRequests.filter((r) => {
      if (tab === 'pending_my_action') return isPendingForMe(r);
      if (tab === 'created_by_me') return r.requesterUid === activeV22Member?.uid;
      if (tab === 'access') return r.requestGroup === 'ACCESS';
      if (tab === 'financial') return r.requestGroup === 'FINANCIAL';
      if (tab === 'processed') {
        return ['APPROVED', 'REJECTED', 'CANCELLED', 'EXPIRED', 'IMPLEMENTED', 'CLOSED'].includes(
          r.status,
        );
      }
      return true;
    });
  }, [v22ApprovalRequests, tab, activeV22Member]);

  const selectedRequest = useMemo(
    () =>
      v22ApprovalRequests.find((r) => r.id === selectedId) ??
      filteredRequests[0] ??
      null,
    [v22ApprovalRequests, selectedId, filteredRequests],
  );

  const selectedPolicy = useMemo(() => {
    if (!selectedRequest?.policyId) return null;
    return v22ApprovalPolicies.find((p) => p.id === selectedRequest.policyId) ?? null;
  }, [selectedRequest, v22ApprovalPolicies]);

  const pendingMyCount = useMemo(
    () => v22ApprovalRequests.filter(isPendingForMe).length,
    [v22ApprovalRequests, activeV22Member],
  );

  const awaitingPolicyCount = useMemo(
    () => v22ApprovalRequests.filter((r) => r.routingStatus === 'awaiting_policy_config').length,
    [v22ApprovalRequests],
  );

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const numericAmount = newAmountStr.trim() ? Number(newAmountStr.replace(/[^\d]/g, '')) : null;
    const created = await createApprovalRequest({
      requestGroup: newGroup,
      requestType: newType,
      title: newTitle,
      content: newContent,
      reason: newReason.trim() || newContent.trim(),
      entityId: newEntityId || 'ALL',
      amount: numericAmount && Number.isFinite(numericAmount) ? numericAmount : null,
      supportingDataSummary: newSupportingData || undefined,
      linkedActionId: newLinkedActionId.trim() || undefined,
      submitImmediately: true,
    });
    setSelectedId(created.id);
    setCreateOpen(false);
    setNewTitle('');
    setNewContent('');
    setNewReason('');
    setNewAmountStr('');
    setNewSupportingData('');
    setNewLinkedActionId('');
  };

  const handleDecision = async (action: 'APPROVE' | 'REJECT' | 'REQUEST_MORE_INFO' | 'CANCEL') => {
    if (!selectedRequest) return;
    setBusyDecision(true);
    try {
      const res = await decideApprovalRequest({
        requestId: selectedRequest.id,
        action,
        reason: decisionComment,
      });
      if (res.ok) {
        setDecisionComment('');
      }
    } finally {
      setBusyDecision(false);
    }
  };

  const openReviseForm = (reqItem: ApprovalRequestRecord) => {
    setReviseTitle(reqItem.title);
    setReviseContent(reqItem.content);
    setReviseAmountStr(reqItem.amount ? String(reqItem.amount) : '');
    setReviseReason(reqItem.reason);
    setReviseOpen(true);
  };

  const handleReviseSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedRequest) return;
    const parsedAmt = reviseAmountStr.trim()
      ? Number(reviseAmountStr.replace(/[^\d]/g, ''))
      : selectedRequest.amount ?? null;
    const res = await reviseApprovalRequest({
      requestId: selectedRequest.id,
      nextTitle: reviseTitle,
      nextContent: reviseContent,
      nextAmount: parsedAmt,
      nextReason: reviseReason,
    });
    if (res.ok) {
      setReviseOpen(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <PageHeader
        title="Phê duyệt"
        tooltipTitle="Nguyên tắc phê duyệt KNA Group"
        tooltipContent="Người tạo đề xuất không được tự phê duyệt. Quyết định Phê duyệt trên đề xuất tài chính mang tính xác nhận quản trị nội bộ, không tự động chuyển tiền ngân hàng và không ghi sửa Google Sheets nguồn."
        actions={
          canCreate ? (
            <Button
              variant="primary"
              size="md"
              leftIcon={<FilePlus2 className="w-4 h-4" />}
              onClick={() => setCreateOpen(true)}
            >
              Tạo đề xuất
            </Button>
          ) : undefined
        }
      />

      {/* KPI Summary Strip chuẩn KpiCard */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <KpiCard
          label="Chờ tôi phê duyệt"
          value={
            pendingMyCount +
            (isAdmin
              ? pendingForecastChanges.length +
                pendingLeadInviteRequests.length +
                contractsNeedingAdminLead.length
              : 0)
          }
          tone="brand"
        />
        <KpiCard
          label="Đề xuất đổi ngày thu (13T)"
          value={isAdmin ? pendingForecastChanges.length : 0}
          tone={isAdmin && pendingForecastChanges.length > 0 ? 'warning' : 'default'}
        />
        <KpiCard
          label="Đề nghị mời thành viên / Lead"
          value={
            isAdmin
              ? pendingLeadInviteRequests.length + contractsNeedingAdminLead.length
              : awaitingPolicyCount
          }
          tone={
            isAdmin && pendingLeadInviteRequests.length + contractsNeedingAdminLead.length > 0
              ? 'warning'
              : 'brand'
          }
        />
        <KpiCard
          label="Đã phê duyệt (Quản trị)"
          value={v22ApprovalRequests.filter((r) => r.status === 'APPROVED').length}
          tone="positive"
        />
      </div>

      {/* V3.0 SECTIONS 4, 5, 8: HÀNG CHỜ PHÊ DUYỆT VẬN HÀNH CHO ADMIN */}
      {isAdmin &&
        (pendingForecastChanges.length > 0 ||
          pendingLeadInviteRequests.length > 0 ||
          contractsNeedingAdminLead.length > 0) && (
          <div className="space-y-4">
            {/* Section 8: Phê duyệt đề xuất đổi ngày dự kiến thu kèm tác động số dư thấp nhất 13 tuần */}
            {pendingForecastChanges.length > 0 && (
              <div className="bg-white rounded-xl border border-[#FDE68A] p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-sm font-semibold text-[#232B78] flex items-center gap-2">
                    <CalendarClock className="w-4 h-4 text-[#DF8B42]" />
                    Đề xuất đổi ngày dự kiến thu chờ duyệt ({pendingForecastChanges.length})
                  </h2>
                  <span className="text-[11px] text-[#64748B]">
                    Forecast 13 tuần chỉ thay đổi sau khi Admin bấm Phê duyệt. Hạn gốc hợp đồng luôn được giữ nguyên.
                  </span>
                </div>
                <div className="divide-y divide-[#EEF1F9] text-xs">
                  {pendingForecastChanges.map((chg) => {
                    const impact = getForecastChangeMinBalanceImpact(chg);
                    return (
                      <div
                        key={chg.id}
                        className="py-3 flex flex-col lg:flex-row lg:items-start justify-between gap-3"
                      >
                        <div className="space-y-1.5 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono font-bold text-[#232B78]">
                              {chg.contractCode} · {chg.installmentCode}
                            </span>
                            <span className="font-mono font-semibold text-[#1577AA]">
                              {formatVND(impact.amount)}
                            </span>
                            <span className="text-[#64748B]">
                              · Đề xuất bởi <strong>{chg.actorName}</strong>
                            </span>
                          </div>
                          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono text-[11px]">
                            <div className="rounded bg-[#F8FAFC] border border-[#E6EBF7] px-2.5 py-1.5">
                              <span className="text-[#64748B] block font-sans">Ngày cũ → Ngày mới</span>
                              <strong>
                                {impact.oldDate ? formatDateVN(impact.oldDate) : 'Chưa có'} →{' '}
                                {formatDateVN(impact.newDate)}
                              </strong>
                            </div>
                            <div className="rounded bg-[#F8FAFC] border border-[#E6EBF7] px-2.5 py-1.5">
                              <span className="text-[#64748B] block font-sans">Số ngày thay đổi</span>
                              <strong
                                className={
                                  (impact.deltaDays ?? 0) > 0
                                    ? 'text-[#B91C1C]'
                                    : (impact.deltaDays ?? 0) < 0
                                      ? 'text-[#15803D]'
                                      : 'text-[#111827]'
                                }
                              >
                                {impact.deltaDays !== null
                                  ? `${impact.deltaDays >= 0 ? '+' : ''}${impact.deltaDays} ngày`
                                  : 'Đặt ngày mới'}
                              </strong>
                            </div>
                            <div className="rounded bg-[#F8FAFC] border border-[#E6EBF7] px-2.5 py-1.5">
                              <span className="text-[#64748B] block font-sans">Tuần dự báo 13T</span>
                              <strong>
                                {impact.oldForecastWeek ? `Tuần ${impact.oldForecastWeek}` : 'Ngoài 13T'} →{' '}
                                {impact.newForecastWeek ? `Tuần ${impact.newForecastWeek}` : 'Ngoài 13T'}
                              </strong>
                            </div>
                            <div className="rounded bg-[#FFFBEB] border border-[#FDE68A] px-2.5 py-1.5">
                              <span className="text-[#92400E] block font-sans">
                                Số dư thấp nhất 13 tuần
                              </span>
                              <strong
                                className={
                                  impact.afterMinBalanceVnd < 0
                                    ? 'text-[#B91C1C]'
                                    : 'text-[#232B78]'
                                }
                              >
                                {formatVND(impact.beforeMinBalanceVnd, true)} →{' '}
                                {formatVND(impact.afterMinBalanceVnd, true)}
                              </strong>
                              <span
                                className={`block ${
                                  impact.minBalanceDeltaVnd < 0
                                    ? 'text-[#B91C1C]'
                                    : 'text-[#15803D]'
                                }`}
                              >
                                ({impact.minBalanceDeltaVnd >= 0 ? '+' : ''}
                                {formatVND(impact.minBalanceDeltaVnd, true)})
                              </span>
                            </div>
                          </div>
                          <p className="text-[#334155]">
                            <strong>Lý do:</strong> {chg.reason}
                          </p>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <Button
                            variant="primary"
                            size="sm"
                            onClick={() =>
                              reviewCollectionForecastChange({
                                changeId: chg.id,
                                decision: 'APPROVED',
                                reviewNote: 'Admin phê duyệt cập nhật Dự báo dòng tiền 13 tuần.',
                              })
                            }
                          >
                            Phê duyệt
                          </Button>
                          <Button
                            variant="danger"
                            size="sm"
                            onClick={() =>
                              reviewCollectionForecastChange({
                                changeId: chg.id,
                                decision: 'REJECTED',
                                reviewNote: 'Từ chối đề xuất — giữ nguyên ngày dự báo cũ.',
                              })
                            }
                          >
                            Từ chối
                          </Button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Section 5: Đề nghị mời thành viên chưa có tài khoản từ Lead */}
            {pendingLeadInviteRequests.length > 0 && (
              <div className="bg-white rounded-xl border border-[#DCE2F2] p-4 space-y-3">
                <h2 className="text-sm font-semibold text-[#232B78] flex items-center gap-2">
                  <UserPlus className="w-4 h-4 text-[#1577AA]" />
                  Đề nghị mời thành viên mới từ Lead ({pendingLeadInviteRequests.length})
                </h2>
                <div className="divide-y divide-[#EEF1F9] text-xs">
                  {pendingLeadInviteRequests.map((inv) => (
                    <div
                      key={inv.id}
                      className="py-2.5 flex flex-wrap items-center justify-between gap-3"
                    >
                      <div className="space-y-0.5">
                        <p className="font-semibold text-[#111827]">
                          {inv.requestedEmail}{' '}
                          <span className="font-normal text-[#64748B]">
                            · Hợp đồng {inv.contractCode} · Đề nghị bởi {inv.requestedByName}
                          </span>
                        </p>
                        <p className="text-[#475569]">Nội dung đề xuất: {inv.reason}</p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <Button
                          variant="primary"
                          size="sm"
                          onClick={async () => {
                            const res = await reviewMemberInviteRequest({
                              requestId: inv.id,
                              decision: 'APPROVED',
                              reviewNote: 'Admin chấp thuận — tạo tài khoản & cấp quyền trong Quản trị hệ thống.',
                            });
                            if (res.ok) setActiveTab('admin');
                          }}
                        >
                          Duyệt &amp; Tạo tài khoản
                        </Button>
                        <Button
                          variant="danger"
                          size="sm"
                          onClick={() =>
                            reviewMemberInviteRequest({
                              requestId: inv.id,
                              decision: 'REJECTED',
                              reviewNote: 'Chưa chấp thuận mời thành viên mới.',
                            })
                          }
                        >
                          Từ chối
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Section 4: Hợp đồng chưa khớp Người phụ trách hoặc Lead báo giao nhầm -> Admin xác nhận */}
            {contractsNeedingAdminLead.length > 0 && (
              <div className="bg-white rounded-xl border border-[#FECACA] p-4 space-y-3">
                <h2 className="text-sm font-semibold text-[#991B1B] flex items-center gap-2">
                  <UserCheck className="w-4 h-4" />
                  Hợp đồng cần Admin xác nhận Lead ({contractsNeedingAdminLead.length})
                </h2>
                <div className="divide-y divide-[#EEF1F9] text-xs">
                  {contractsNeedingAdminLead.map((proj) => {
                    const pickedUid = confirmLeadSelection[proj.id] || '';
                    return (
                      <div
                        key={proj.id}
                        className="py-2.5 flex flex-wrap items-center justify-between gap-3"
                      >
                        <div className="space-y-0.5">
                          <p className="font-semibold text-[#111827]">
                            <span className="font-mono text-[#232B78]">{proj.contractCode}</span> ·{' '}
                            {proj.customerName} (
                            {proj.contractClass === 'RETAINER' ? 'Tư vấn thường xuyên' : 'Project'})
                          </p>
                          <p className="text-[#991B1B]">
                            {proj.leadAcceptanceStatus === 'MISASSIGNED_REPORTED'
                              ? `Lead báo giao nhầm: "${proj.leadMisassignedReason || 'Không có ghi chú'}"`
                              : `Người phụ trách trên Google Sheets ("${proj.matchedOwnerText || 'Trống'}") chưa khớp chính xác tài khoản hệ thống.`}
                          </p>
                        </div>
                        <div className="flex items-center gap-2">
                          <select
                            value={pickedUid}
                            onChange={(e) =>
                              setConfirmLeadSelection((prev) => ({
                                ...prev,
                                [proj.id]: e.target.value,
                              }))
                            }
                            className="px-2.5 py-1.5 rounded-[7px] border border-[#DCE2F2] text-xs bg-white"
                          >
                            <option value="">-- Chọn Lead phụ trách --</option>
                            {v22Members
                              .filter((m) => m.status === 'ACTIVE')
                              .map((m) => (
                                <option key={m.uid} value={m.uid}>
                                  {m.displayName} ({m.email})
                                </option>
                              ))}
                          </select>
                          <Button
                            variant="primary"
                            size="sm"
                            disabled={!pickedUid}
                            onClick={async () => {
                              if (!pickedUid) return;
                              await assignProjectLead({
                                contractId: proj.contractId,
                                leadUid: pickedUid,
                              });
                            }}
                          >
                            Xác nhận Lead
                          </Button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}

      {/* 7 Tabs */}
      <div className="flex flex-wrap gap-1.5 border-b border-[#DCE2F2] pb-2">
        {(
          [
            { id: 'all', label: `Tất cả (${v22ApprovalRequests.length})` },
            { id: 'pending_my_action', label: `Chờ tôi phê duyệt (${pendingMyCount})` },
            { id: 'created_by_me', label: 'Tôi đã tạo' },
            { id: 'access', label: 'Yêu cầu truy cập' },
            { id: 'financial', label: 'Phê duyệt tài chính' },
            { id: 'processed', label: 'Đã xử lý' },
            { id: 'policies', label: 'Chính sách phê duyệt' },
          ] as { id: ApprovalTabKey; label: string }[]
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`px-3 py-1.5 rounded-[7px] text-xs font-medium cursor-pointer transition-colors ${
              tab === t.id
                ? 'bg-[#232B78] text-white'
                : 'bg-white border border-[#DCE2F2] text-[#4B5563] hover:bg-[#F7F9FC]'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'policies' ? (
        <div className="bg-white rounded-xl border border-[#DCE2F2] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-[#232B78]">
                Chính sách phê duyệt KNA Group
              </h2>
              <p className="text-xs text-[#6B7280] mt-0.5">
                Hạn mức phê duyệt tài chính sẽ giữ trạng thái chưa cấu hình cho đến khi Chủ sở hữu thiết lập ngưỡng chính thức.
              </p>
            </div>
            {canManagePolicy && (
              <button
                type="button"
                onClick={() => setActiveTab('admin')}
                className="px-3.5 py-2 rounded-[7px] bg-[#1577AA] hover:bg-[#0F5E88] text-white text-xs font-semibold cursor-pointer"
              >
                Cấu hình hạn mức trong Quản trị hệ thống
              </button>
            )}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-[#E6EBF7] text-left text-[#6B7280]">
                  <th className="py-2 pr-3">Chính sách</th>
                  <th className="py-2 px-3">Nhóm</th>
                  <th className="py-2 px-3">Hạn mức VND</th>
                  <th className="py-2 px-3">Luồng duyệt</th>
                  <th className="py-2 pl-3">Trạng thái</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EEF1F9]">
                {v22ApprovalPolicies.map((pol) => (
                  <tr key={pol.id}>
                    <td className="py-2.5 pr-3">
                      <p className="font-semibold text-[#232B78]">{pol.name}</p>
                      <p className="text-[11px] text-[#6B7280]">
                        {APPROVAL_REQUEST_TYPE_LABELS[pol.requestType]?.labelVi} · SLA {pol.slaHours}h
                      </p>
                    </td>
                    <td className="py-2.5 px-3 font-medium">
                      {pol.requestGroup === 'FINANCIAL' ? 'Tài chính (B)' : 'Truy cập (A)'}
                    </td>
                    <td className="py-2.5 px-3 font-mono tabular-nums">
                      {pol.requestGroup === 'ACCESS'
                        ? 'Không áp dụng'
                        : pol.thresholdConfigured
                          ? pol.minAmount !== null || pol.maxAmount !== null
                            ? `${pol.minAmount ? formatVND(pol.minAmount) : '0'} → ${pol.maxAmount ? formatVND(pol.maxAmount) : 'Không giới hạn'}`
                            : 'Theo quy trình quản trị'
                          : 'Chưa cấu hình hạn mức'}
                    </td>
                    <td className="py-2.5 px-3">
                      {pol.steps.map((s) => `${s.level}. ${s.label}`).join(' → ')}
                    </td>
                    <td className="py-2.5 pl-3">
                      <span
                        className={`px-2 py-0.5 rounded border text-[11px] font-medium ${
                          pol.status === 'active'
                            ? 'bg-[#ECFDF5] text-[#047857] border-[#A7F3D0]'
                            : 'bg-[#FFFBEB] text-[#B45309] border-[#FDE68A]'
                        }`}
                      >
                        {pol.status === 'active' ? 'Đang áp dụng' : 'Chưa cấu hình (Draft)'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Request List */}
          <div className="lg:col-span-5 bg-white rounded-xl border border-[#DCE2F2] divide-y divide-[#EEF1F9] max-h-[680px] overflow-y-auto">
            {filteredRequests.length === 0 ? (
              <div className="p-8 text-center text-xs text-[#6B7280]">
                Không có đề xuất phê duyệt nào trong bộ lọc này.
              </div>
            ) : (
              filteredRequests.map((reqItem) => {
                const badge = STATUS_STYLE[reqItem.status];
                const active = selectedRequest?.id === reqItem.id;
                const myTurn = isPendingForMe(reqItem);
                return (
                  <button
                    key={reqItem.id}
                    type="button"
                    onClick={() => setSelectedId(reqItem.id)}
                    className={`w-full text-left p-4 transition-colors cursor-pointer space-y-1.5 ${
                      active ? 'bg-[#EDF7FD]/70' : 'hover:bg-[#F7F9FC]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs font-bold text-[#232B78]">
                        {reqItem.displayCode}
                      </span>
                      <div className="flex items-center gap-1.5">
                        {reqItem.routingStatus === 'awaiting_policy_config' && (
                          <span className="px-2 py-0.5 rounded border text-[10px] font-semibold bg-[#FEF2F2] text-[#B91C1C] border-[#FECACA]">
                            Chờ hạn mức
                          </span>
                        )}
                        <span className={`px-2 py-0.5 rounded border text-[10px] font-semibold ${badge.cls}`}>
                          {badge.label}
                        </span>
                      </div>
                    </div>
                    <p className="text-xs font-semibold text-[#111827] leading-snug">
                      {reqItem.title}
                    </p>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#6B7280]">
                      <span>{reqItem.requesterName}</span>
                      {reqItem.amount ? (
                        <span className="font-mono font-semibold text-[#232B78] tabular-nums">
                          {formatVND(reqItem.amount)}
                        </span>
                      ) : (
                        <span>{APPROVAL_REQUEST_TYPE_LABELS[reqItem.requestType]?.labelVi}</span>
                      )}
                    </div>
                    {myTurn && (
                      <div className="text-[11px] font-semibold text-[#1577AA] inline-flex items-center gap-1">
                        <Clock className="w-3 h-3" />
                        Đang chờ bạn phê duyệt (Cấp {reqItem.currentStepLevel}/{reqItem.totalStepLevels})
                      </div>
                    )}
                  </button>
                );
              })
            )}
          </div>

          {/* Detail Panel */}
          <div className="lg:col-span-7 bg-white rounded-xl border border-[#DCE2F2] p-5 space-y-5">
            {!selectedRequest ? (
              <div className="py-12 text-center text-xs text-[#6B7280]">
                Chọn một đề xuất bên trái để xem chi tiết luồng phê duyệt.
              </div>
            ) : (
              <>
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#E6EBF7] pb-4">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-bold text-[#1577AA]">
                        {selectedRequest.displayCode}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded border text-[11px] font-semibold ${
                          STATUS_STYLE[selectedRequest.status].cls
                        }`}
                      >
                        {STATUS_STYLE[selectedRequest.status].label}
                      </span>
                      <span className="text-[11px] font-mono text-[#6B7280]">
                        Nội dung v{selectedRequest.contentVersion} · Quyết định v{selectedRequest.decisionVersion}
                      </span>
                    </div>
                    <h2 className="text-base font-semibold text-[#232B78]">
                      {selectedRequest.title}
                    </h2>
                    <p className="text-xs text-[#6B7280]">
                      {APPROVAL_REQUEST_TYPE_LABELS[selectedRequest.requestType]?.labelVi} · Người đề xuất:{' '}
                      <strong>{selectedRequest.requesterName}</strong> ({selectedRequest.requesterEmail})
                    </p>
                  </div>
                  {selectedRequest.amount !== null && selectedRequest.amount !== undefined && (
                    <div className="text-right">
                      <p className="text-[11px] text-[#6B7280]">Giá trị đề xuất</p>
                      <p className="text-lg font-bold font-mono tabular-nums text-[#232B78]">
                        {formatVND(selectedRequest.amount)}
                      </p>
                    </div>
                  )}
                </div>

                <div className="space-y-2 text-xs text-[#374151]">
                  <p className="leading-relaxed">{selectedRequest.content}</p>
                  {selectedRequest.reason && selectedRequest.reason !== selectedRequest.content && (
                    <p className="text-[11px] text-[#4B5563]">
                      <strong>Lý do đề xuất:</strong> {selectedRequest.reason}
                    </p>
                  )}
                  {selectedRequest.supportingDataSummary && (
                    <p className="bg-[#F7F9FC] border border-[#E6EBF7] rounded-lg px-3 py-2 text-[11px]">
                      <strong>Chứng từ / Hồ sơ tham chiếu:</strong> {selectedRequest.supportingDataSummary}
                    </p>
                  )}
                  {selectedRequest.linkedActionId && (
                    <p className="inline-flex items-center gap-1.5 text-[11px] text-[#1577AA] font-medium">
                      <Link2 className="w-3.5 h-3.5" />
                      Liên kết Action Center: <span className="font-mono">{selectedRequest.linkedActionId}</span> (1 bản ghi nghiệp vụ duy nhất)
                    </p>
                  )}
                </div>

                {selectedRequest.routingStatus === 'awaiting_policy_config' && (
                  <div className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] p-3.5 text-xs text-[#991B1B] flex items-start gap-2.5">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                    <div>
                      Đề xuất tài chính này đang tạm dừng ở trạng thái <strong>awaiting_policy_config</strong> vì chính sách phê duyệt chưa được Owner thiết lập hạn mức VND. Hệ thống tuyệt đối không tự động phê duyệt.
                    </div>
                  </div>
                )}

                {/* Sequential Steps Tracker */}
                <div className="space-y-2">
                  <h3 className="text-xs font-semibold text-[#232B78]">
                    Tiến trình phê duyệt tuần tự (Cấp hiện tại {selectedRequest.currentStepLevel}/{selectedRequest.totalStepLevels})
                  </h3>
                  <div className="space-y-2">
                    {selectedPolicy && selectedPolicy.steps.length > 0 ? (
                      selectedPolicy.steps.map((st) => {
                        const decisionForStep = selectedRequest.decisions.find(
                          (d) => d.stepLevel === st.level,
                        );
                        const isCurrent =
                          st.level === selectedRequest.currentStepLevel &&
                          selectedRequest.status === 'PENDING_APPROVAL';
                        return (
                          <div
                            key={st.level}
                            className={`rounded-lg border p-3 text-xs flex items-start justify-between gap-3 ${
                              decisionForStep?.action === 'APPROVE'
                                ? 'bg-[#ECFDF5]/70 border-[#A7F3D0]'
                                : decisionForStep?.action === 'REJECT'
                                  ? 'bg-[#FEF2F2] border-[#FECACA]'
                                  : isCurrent
                                    ? 'bg-[#EDF7FD]/60 border-[#1577AA]/40'
                                    : 'bg-[#F7F9FC] border-[#E6EBF7]'
                            }`}
                          >
                            <div className="space-y-0.5">
                              <p className="font-semibold text-[#232B78]">
                                Cấp {st.level}: {st.label}
                              </p>
                              <p className="text-[11px] text-[#6B7280]">
                                Vai trò duyệt:{' '}
                                {st.approverRoles
                                  .map((r) => IAM_ROLE_DEFINITIONS[r]?.nameVi ?? r)
                                  .join(', ')}
                              </p>
                              {decisionForStep && (
                                <>
                                  <p className="text-[11px] text-[#374151]">
                                    Người xử lý: <strong>{decisionForStep.actorEmail}</strong> ·{' '}
                                    {new Date(decisionForStep.decidedAt).toLocaleString('vi-VN')}
                                  </p>
                                  {decisionForStep.reason && (
                                    <p className="text-[11px] text-[#111827] italic">
                                      “{decisionForStep.reason}”
                                    </p>
                                  )}
                                </>
                              )}
                            </div>
                            <span className="text-[11px] font-semibold uppercase text-[#4B5563]">
                              {decisionForStep
                                ? decisionForStep.action
                                : isCurrent
                                  ? 'PENDING'
                                  : 'WAITING'}
                            </span>
                          </div>
                        );
                      })
                    ) : (
                      <div className="rounded-lg border border-[#E6EBF7] bg-[#F7F9FC] p-3 text-xs space-y-1">
                        <p className="font-semibold text-[#232B78]">
                          Vai trò phụ trách cấp {selectedRequest.currentStepLevel}:{' '}
                          {selectedRequest.assignedApproverRoles
                            .map((r) => IAM_ROLE_DEFINITIONS[r]?.nameVi ?? r)
                            .join(', ') || 'Chờ gán theo chính sách'}
                        </p>
                        {selectedRequest.decisions.map((dec) => (
                          <p key={dec.id} className="text-[11px] text-[#374151]">
                            Cấp {dec.stepLevel} · <strong>{dec.action}</strong> bởi {dec.actorEmail} (
                            {new Date(dec.decidedAt).toLocaleString('vi-VN')})
                            {dec.reason ? ` — “${dec.reason}”` : ''}
                          </p>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                {/* Action Box */}
                {['SUBMITTED', 'PENDING_APPROVAL', 'NEED_MORE_INFORMATION'].includes(
                  selectedRequest.status,
                ) && (
                  <div className="border-t border-[#E6EBF7] pt-4 space-y-3">
                    {selectedRequest.requesterUid === activeV22Member?.uid ? (
                      <div className="space-y-3">
                        <div className="rounded-lg bg-[#FFFBEB] border border-[#FDE68A] px-3 py-2 text-xs text-[#92400E] flex items-center gap-2">
                          <Info className="w-4 h-4 shrink-0" />
                          Bạn là người tạo đề xuất này nên không thể tự phê duyệt. Bạn có thể cập nhật nội dung (hệ thống sẽ đặt lại quy trình duyệt từ cấp 1) hoặc hủy đề xuất.
                        </div>
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            onClick={() => openReviseForm(selectedRequest)}
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[7px] bg-[#1577AA] hover:bg-[#0F5E88] text-white text-xs font-semibold cursor-pointer"
                          >
                            <RefreshCw className="w-3.5 h-3.5" />
                            Chỉnh sửa nội dung &amp; Gửi duyệt lại
                          </button>
                          <button
                            type="button"
                            disabled={busyDecision}
                            onClick={() => void handleDecision('CANCEL')}
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[7px] border border-[#DCE2F2] text-[#4B5563] hover:bg-[#F7F9FC] text-xs font-medium cursor-pointer"
                          >
                            Hủy đề xuất
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="space-y-3">
                        <label className="block space-y-1 text-xs">
                          <span className="font-medium text-[#374151]">
                            Ý kiến phê duyệt / Lý do (bắt buộc khi Từ chối hoặc Yêu cầu bổ sung)
                          </span>
                          <textarea
                            rows={2}
                            value={decisionComment}
                            onChange={(e) => setDecisionComment(e.target.value)}
                            placeholder="Nhập nhận xét hoặc lý do..."
                            className="w-full px-3 py-2 rounded-[7px] border border-[#DCE2F2] bg-[#F7F9FC] text-xs"
                          />
                        </label>
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            disabled={busyDecision}
                            onClick={() => void handleDecision('APPROVE')}
                            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-[7px] bg-[#047857] hover:bg-[#065F46] text-white text-xs font-semibold disabled:opacity-60 cursor-pointer"
                          >
                            <CheckCircle2 className="w-4 h-4" />
                            Phê duyệt
                          </button>
                          <button
                            type="button"
                            disabled={busyDecision}
                            onClick={() => void handleDecision('REQUEST_MORE_INFO')}
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[7px] bg-[#DF8B42] hover:bg-[#C6722B] text-white text-xs font-semibold disabled:opacity-60 cursor-pointer"
                          >
                            <ClipboardCheck className="w-4 h-4" />
                            Yêu cầu bổ sung
                          </button>
                          <button
                            type="button"
                            disabled={busyDecision}
                            onClick={() => void handleDecision('REJECT')}
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[7px] bg-[#DC2626] hover:bg-[#B91C1C] text-white text-xs font-semibold disabled:opacity-60 cursor-pointer"
                          >
                            <XCircle className="w-4 h-4" />
                            Từ chối
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {/* Create Proposal Modal */}
      {createOpen && (
        <div
          className="fixed inset-0 z-50 bg-[#1A2060]/55 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => setCreateOpen(false)}
        >
          <form
            onSubmit={(e) => void handleCreateSubmit(e)}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg bg-white rounded-xl border border-[#DCE2F2] p-6 space-y-4 text-xs shadow-lg"
          >
            <h2 className="font-editorial text-lg font-semibold text-[#232B78]">
              Tạo đề xuất phê duyệt mới
            </h2>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="space-y-1">
                <span className="font-medium text-[#374151]">Nhóm phê duyệt</span>
                <select
                  value={newGroup}
                  onChange={(e) => {
                    const g = e.target.value as ApprovalRequestGroup;
                    setNewGroup(g);
                    setNewType(g === 'FINANCIAL' ? 'fin_budget_proposal' : 'access_change_role');
                  }}
                  className="w-full px-3 py-2 rounded-[7px] border border-[#DCE2F2]"
                >
                  <option value="FINANCIAL">Nhóm B — Nghiệp vụ Tài chính</option>
                  <option value="ACCESS">Nhóm A — Truy cập &amp; Hệ thống</option>
                </select>
              </label>

              <label className="space-y-1">
                <span className="font-medium text-[#374151]">Loại đề xuất</span>
                <select
                  value={newType}
                  onChange={(e) => setNewType(e.target.value as ApprovalRequestType)}
                  className="w-full px-3 py-2 rounded-[7px] border border-[#DCE2F2]"
                >
                  {(newGroup === 'FINANCIAL' ? GROUP_B_TYPES : GROUP_A_TYPES).map((tp) => (
                    <option key={tp} value={tp}>
                      {APPROVAL_REQUEST_TYPE_LABELS[tp]?.labelVi}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <label className="block space-y-1">
              <span className="font-medium text-[#374151]">Tiêu đề đề xuất *</span>
              <input
                type="text"
                required
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder="VD: Đề xuất chi phí tổ chức hội thảo pháp lý Q1"
                className="w-full px-3 py-2 rounded-[7px] border border-[#DCE2F2]"
              />
            </label>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="space-y-1">
                <span className="font-medium text-[#374151]">Pháp nhân liên quan</span>
                <select
                  value={newEntityId}
                  onChange={(e) => setNewEntityId(e.target.value)}
                  className="w-full px-3 py-2 rounded-[7px] border border-[#DCE2F2]"
                >
                  <option value="ALL">Toàn hệ thống KNA</option>
                  {workspace.entities.map((ent) => (
                    <option key={ent.id} value={ent.id}>
                      {ent.shortName}
                    </option>
                  ))}
                </select>
              </label>
              {newGroup === 'FINANCIAL' && (
                <label className="space-y-1">
                  <span className="font-medium text-[#374151]">Số tiền đề xuất (VND)</span>
                  <input
                    type="text"
                    value={newAmountStr}
                    onChange={(e) => setNewAmountStr(e.target.value)}
                    placeholder="VD: 150000000"
                    className="w-full px-3 py-2 rounded-[7px] border border-[#DCE2F2] font-mono"
                  />
                </label>
              )}
            </div>

            <label className="block space-y-1">
              <span className="font-medium text-[#374151]">Nội dung chi tiết *</span>
              <textarea
                required
                rows={3}
                value={newContent}
                onChange={(e) => setNewContent(e.target.value)}
                placeholder="Nêu rõ mục đích, nguồn vốn/tài khoản, tác động dòng tiền..."
                className="w-full px-3 py-2 rounded-[7px] border border-[#DCE2F2]"
              />
            </label>

            <label className="block space-y-1">
              <span className="font-medium text-[#374151]">Lý do / Mục tiêu nghiệp vụ</span>
              <input
                type="text"
                value={newReason}
                onChange={(e) => setNewReason(e.target.value)}
                placeholder="Tóm tắt lý do cần phê duyệt..."
                className="w-full px-3 py-2 rounded-[7px] border border-[#DCE2F2]"
              />
            </label>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="space-y-1">
                <span className="font-medium text-[#374151]">Hồ sơ / Chứng từ tham chiếu</span>
                <input
                  type="text"
                  value={newSupportingData}
                  onChange={(e) => setNewSupportingData(e.target.value)}
                  placeholder="Số HĐ, báo giá, tờ trình..."
                  className="w-full px-3 py-2 rounded-[7px] border border-[#DCE2F2]"
                />
              </label>
              <label className="space-y-1">
                <span className="font-medium text-[#374151]">Mã Action Center (nếu có)</span>
                <input
                  type="text"
                  value={newLinkedActionId}
                  onChange={(e) => setNewLinkedActionId(e.target.value)}
                  placeholder="VD: ACT-OVERDUE-01"
                  className="w-full px-3 py-2 rounded-[7px] border border-[#DCE2F2] font-mono"
                />
              </label>
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-[#E6EBF7]">
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="px-4 py-2 rounded-[7px] border border-[#DCE2F2] text-[#4B5563] cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-[7px] bg-[#232B78] hover:bg-[#2D3791] text-white font-semibold cursor-pointer"
              >
                Gửi vào Trung tâm Phê duyệt
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Revise Proposal Modal */}
      {reviseOpen && selectedRequest && (
        <div
          className="fixed inset-0 z-50 bg-[#1A2060]/55 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => setReviseOpen(false)}
        >
          <form
            onSubmit={(e) => void handleReviseSubmit(e)}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg bg-white rounded-xl border border-[#DCE2F2] p-6 space-y-4 text-xs shadow-lg"
          >
            <h2 className="font-editorial text-lg font-semibold text-[#232B78]">
              Chỉnh sửa đề xuất {selectedRequest.displayCode} (Duyệt lại từ đầu)
            </h2>
            <p className="text-[11px] text-[#9A4A10] bg-[#FEF6EE] border border-[#FED7AA] rounded-lg px-3 py-2">
              Khi chỉnh sửa nội dung đề xuất đang chờ duyệt, hệ thống sẽ tăng phiên bản nội dung (v{selectedRequest.contentVersion + 1}) và đặt lại toàn bộ các bước phê duyệt.
            </p>
            <label className="block space-y-1">
              <span className="font-medium text-[#374151]">Tiêu đề</span>
              <input
                type="text"
                required
                value={reviseTitle}
                onChange={(e) => setReviseTitle(e.target.value)}
                className="w-full px-3 py-2 rounded-[7px] border border-[#DCE2F2]"
              />
            </label>
            <label className="block space-y-1">
              <span className="font-medium text-[#374151]">Nội dung chi tiết</span>
              <textarea
                rows={3}
                required
                value={reviseContent}
                onChange={(e) => setReviseContent(e.target.value)}
                className="w-full px-3 py-2 rounded-[7px] border border-[#DCE2F2]"
              />
            </label>
            {selectedRequest.requestGroup === 'FINANCIAL' && (
              <label className="block space-y-1">
                <span className="font-medium text-[#374151]">Số tiền (VND)</span>
                <input
                  type="text"
                  value={reviseAmountStr}
                  onChange={(e) => setReviseAmountStr(e.target.value)}
                  className="w-full px-3 py-2 rounded-[7px] border border-[#DCE2F2] font-mono"
                />
              </label>
            )}
            <label className="block space-y-1">
              <span className="font-medium text-[#374151]">Lý do chỉnh sửa *</span>
              <input
                type="text"
                required
                minLength={5}
                value={reviseReason}
                onChange={(e) => setReviseReason(e.target.value)}
                placeholder="Bổ sung báo giá nhà cung cấp theo yêu cầu CFO..."
                className="w-full px-3 py-2 rounded-[7px] border border-[#DCE2F2]"
              />
            </label>
            <div className="flex justify-end gap-2 pt-3 border-t border-[#E6EBF7]">
              <button
                type="button"
                onClick={() => setReviseOpen(false)}
                className="px-4 py-2 rounded-[7px] border border-[#DCE2F2] text-[#4B5563] cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-[7px] bg-[#1577AA] hover:bg-[#0F5E88] text-white font-semibold cursor-pointer"
              >
                Lưu &amp; Khởi động lại phê duyệt
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
