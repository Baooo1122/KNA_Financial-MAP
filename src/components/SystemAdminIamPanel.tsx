import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Copy,
  Eye,
  FileCheck2,
  History,
  KeyRound,
  Lock,
  MailPlus,
  Search,
  ShieldCheck,
  Sliders,
  UserCheck,
  UserMinus,
  Users,
  XCircle,
} from 'lucide-react';
import { useFinance } from '../context/FinanceContext.tsx';
import { formatVND } from '../domain/engine.ts';
import {
  APPROVAL_REQUEST_TYPE_LABELS,
  DEFAULT_ROLE_PERMISSION_MATRIX,
  evaluateEffectivePermissions,
  IAM_MODULES,
  IAM_ROLE_DEFINITIONS,
  REMOVED_LEGACY_ADMIN_EMAIL,
  ROOT_ADMIN_EMAIL,
  type ApprovalPolicyRecord,
  type IamRoleId,
  type MemberStatus,
  type WorkspaceMemberRecord,
} from '../domain/iamV22.ts';
import {
  applyTabCheckboxChange,
  getSidebarTabsByGroup,
  resolveEffectiveAllowedTabs,
  SIDEBAR_GROUP_DEFINITIONS,
  SIDEBAR_TAB_MAP,
  TAB_GRANULAR_ACTIONS,
  type SidebarTabId,
  type TabGranularActionId,
} from '../domain/tabAccessControl.ts';

type IamAdminSubTab =
  | 'members'
  | 'roles_matrix'
  | 'invitations'
  | 'access_requests'
  | 'policies'
  | 'audit_logs'
  | 'security_cutover';

const ALL_ROLES: IamRoleId[] = [
  'ROOT_ADMIN',
  'ADMINISTRATOR',
  'EXECUTIVE',
  'FINANCE_MANAGER',
  'ACCOUNTANT',
  'FUND_MANAGER',
  'VIEWER',
];

const MEMBER_STATUS_BADGE: Record<MemberStatus, { label: string; cls: string }> = {
  ACTIVE: { label: 'Hoạt động', cls: 'bg-[#ECFDF5] text-[#047857] border-[#A7F3D0]' },
  INVITED: { label: 'Đã mời', cls: 'bg-[#EDF7FD] text-[#1577AA] border-[#BAE6FD]' },
  PENDING: { label: 'Chờ duyệt', cls: 'bg-[#FFFBEB] text-[#B45309] border-[#FDE68A]' },
  SUSPENDED: { label: 'Tạm khóa', cls: 'bg-[#FEF6EE] text-[#9A4A10] border-[#FED7AA]' },
  REVOKED: { label: 'Đã thu hồi', cls: 'bg-[#FEF2F2] text-[#B91C1C] border-[#FECACA]' },
  EXPIRED: { label: 'Hết hạn', cls: 'bg-[#F3F4F6] text-[#6B7280] border-[#D1D5DB]' },
  REJECTED: { label: 'Bị từ chối', cls: 'bg-[#FEF2F2] text-[#991B1B] border-[#FECACA]' },
};

function hasFinancialApprovalAuthority(roles: IamRoleId[], approvalLimitVnd: number | null): boolean {
  return (
    roles.includes('EXECUTIVE') ||
    roles.includes('FINANCE_MANAGER') ||
    (approvalLimitVnd !== null && approvalLimitVnd > 0)
  );
}

export function SystemAdminIamPanel() {
  const {
    workspace,
    activeV22Member,
    v22Members,
    v22Invitations,
    v22AccessRequests,
    v22ApprovalPolicies,
    v22AuditLogs,
    createMemberInvitation,
    revokeMemberInvitation,
    updateMemberGovernance,
    reviewAccessRequest,
    saveApprovalPolicy,
    notify,
  } = useFinance();

  const [subTab, setSubTab] = useState<IamAdminSubTab>('members');

  // Search & Filter Members
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [roleFilter, setRoleFilter] = useState<string>('ALL');
  const [editingMember, setEditingMember] = useState<WorkspaceMemberRecord | null>(null);
  const [editRoles, setEditRoles] = useState<IamRoleId[]>([]);
  const [editAllEntities, setEditAllEntities] = useState(true);
  const [editEntities, setEditEntities] = useState<string[]>([]);
  const [editExport, setEditExport] = useState(false);
  const [editLimitStr, setEditLimitStr] = useState('');
  const [editReason, setEditReason] = useState('');
  const [editDraftMember, setEditDraftMember] = useState<WorkspaceMemberRecord | null>(null);
  const [expandedTabId, setExpandedTabId] = useState<SidebarTabId | null>(null);

  // Root Admin Effective Permission Preview
  const [previewMemberUid, setPreviewMemberUid] = useState<string>(
    v22Members[0]?.uid || '',
  );

  // Create Invitation Form
  const [invEmail, setInvEmail] = useState('');
  const [invName, setInvName] = useState('');
  const [invDept, setInvDept] = useState('');
  const [invTitle, setInvTitle] = useState('');
  const [invRoles, setInvRoles] = useState<IamRoleId[]>(['VIEWER']);
  const [invAllEntities, setInvAllEntities] = useState(true);
  const [invEntities, setInvEntities] = useState<string[]>([]);
  const [invExport, setInvExport] = useState(false);
  const [invTtlHours, setInvTtlHours] = useState(72);
  const [createdInviteLink, setCreatedInviteLink] = useState<string | null>(null);

  // Access Request Review Note
  const [reviewNotes, setReviewNotes] = useState<Record<string, string>>({});

  // Policy Threshold Editor
  const [policyDrafts, setPolicyDrafts] = useState<
    Record<string, { min: string; max: string; active: boolean }>
  >({});

  const isRootAdmin = Boolean(activeV22Member?.roles.includes('ROOT_ADMIN'));

  const filteredMembers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return v22Members.filter((m) => {
      if (statusFilter !== 'ALL' && m.status !== statusFilter) return false;
      if (roleFilter !== 'ALL' && !m.roles.includes(roleFilter as IamRoleId)) return false;
      if (q) {
        const hay = `${m.displayName} ${m.email} ${m.department || ''} ${m.title || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [v22Members, searchQuery, statusFilter, roleFilter]);

  const previewMember = useMemo(
    () => v22Members.find((m) => m.uid === previewMemberUid) ?? v22Members[0] ?? null,
    [v22Members, previewMemberUid],
  );
  const previewEffective = useMemo(
    () => evaluateEffectivePermissions(previewMember),
    [previewMember],
  );

  const openMemberEditor = (member: WorkspaceMemberRecord) => {
    setEditingMember(member);
    setEditDraftMember({
      ...member,
      allowedTabs: Array.isArray(member.allowedTabs)
        ? [...member.allowedTabs]
        : resolveEffectiveAllowedTabs(member),
    });
    setExpandedTabId(null);
    setEditRoles([...member.roles]);
    setEditAllEntities(member.allEntitiesAllowed);
    setEditEntities([...member.entityScopes]);
    setEditExport(member.canExportData);
    setEditLimitStr(member.approvalLimitVnd ? String(member.approvalLimitVnd) : '');
    setEditReason('');
  };

  const handleToggleMemberTab = (tabId: SidebarTabId, granted: boolean) => {
    if (!editDraftMember) return;
    const patch = applyTabCheckboxChange({
      member: { ...editDraftMember, roles: editRoles, canExportData: editExport },
      tabId,
      granted,
    });
    setEditDraftMember((prev) => (prev ? { ...prev, ...patch } : prev));
    setEditExport(patch.canExportData);
  };

  const handleToggleMemberTabAction = (
    tabId: SidebarTabId,
    action: TabGranularActionId,
    currentlyEnabled: boolean,
  ) => {
    if (!editDraftMember) return;
    const tabDef = SIDEBAR_TAB_MAP[tabId];
    const eff = evaluateEffectivePermissions({
      ...editDraftMember,
      roles: editRoles,
      canExportData: editExport,
    });
    const currentActions = tabDef.supportedActions.filter((act) => {
      if (act === 'export') return eff.canExportData;
      return (
        tabDef.mappedModules.length === 0 ||
        tabDef.mappedModules.some((m) => (eff.allowedMap[m] ?? []).includes(act))
      );
    });
    const nextActions = currentlyEnabled
      ? currentActions.filter((a) => a !== action)
      : Array.from(new Set<TabGranularActionId>(['view', ...currentActions, action]));

    const patch = applyTabCheckboxChange({
      member: { ...editDraftMember, roles: editRoles, canExportData: editExport },
      tabId,
      granted: true,
      granularActions: nextActions.length > 0 ? nextActions : ['view'],
    });
    setEditDraftMember((prev) => (prev ? { ...prev, ...patch } : prev));
    setEditExport(patch.canExportData);
  };

  const handleSaveMemberEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingMember) return;
    const limitVnd = editLimitStr.trim() ? Number(editLimitStr.replace(/[^\d]/g, '')) : null;
    const res = await updateMemberGovernance({
      targetUid: editingMember.uid,
      roles: editRoles,
      allEntitiesAllowed: editAllEntities,
      entityScopes: editAllEntities ? [] : editEntities,
      allowedTabs: editDraftMember?.allowedTabs,
      allowedModules: editDraftMember?.allowedModules,
      explicitAllows: editDraftMember?.explicitAllows ?? editingMember.explicitAllows,
      explicitDenies: editDraftMember?.explicitDenies ?? editingMember.explicitDenies,
      canExportData: editExport,
      approvalLimitVnd: limitVnd && Number.isFinite(limitVnd) ? limitVnd : null,
      reason: editReason || 'Cập nhật phân quyền theo tab sidebar (V3.0)',
    });
    if (res.ok) {
      setEditingMember(null);
      setEditDraftMember(null);
    }
  };

  const handleCreateInvitation = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const result = await createMemberInvitation({
        email: invEmail,
        fullName: invName,
        department: invDept,
        title: invTitle,
        roles: invRoles,
        entityScopes: invAllEntities ? [] : invEntities,
        allEntitiesAllowed: invAllEntities,
        canExportData: invExport,
        ttlHours: invTtlHours,
      });
      setCreatedInviteLink(result.inviteLink);
      setInvEmail('');
      setInvName('');
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Không thể tạo lời mời.');
    }
  };

  const handleCopyInviteLink = async (link: string) => {
    try {
      await navigator.clipboard.writeText(link);
      notify('success', 'Đã sao chép liên kết lời mời một lần vào bộ nhớ tạm.');
    } catch {
      notify('info', 'Hãy bôi đen và sao chép liên kết lời mời thủ công.');
    }
  };

  const handleSavePolicyThreshold = async (policy: ApprovalPolicyRecord) => {
    const draft = policyDrafts[policy.id];
    const minVal = draft?.min?.trim() ? Number(draft.min.replace(/[^\d]/g, '')) : policy.minAmount;
    const maxVal = draft?.max?.trim() ? Number(draft.max.replace(/[^\d]/g, '')) : policy.maxAmount;
    const nextActive = draft?.active ?? true;
    await saveApprovalPolicy({
      ...policy,
      minAmount: minVal ?? null,
      maxAmount: maxVal ?? null,
      thresholdConfigured:
        policy.requestGroup === 'ACCESS' ? true : minVal !== null || maxVal !== null,
      status: nextActive ? 'active' : 'draft_unconfigured',
    });
  };

  const pendingAccessRequestsCount = v22AccessRequests.filter((r) => r.status === 'PENDING').length;

  return (
    <section className="bg-white rounded-xl border border-[#DCE2F2] p-5 sm:p-6 space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#E6EBF7] pb-4">
        <div className="space-y-1.5">
          <h2 className="font-editorial text-xl font-semibold text-[#232B78] flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-[#1577AA]" />
            Quản trị định danh, Phân quyền theo Tab &amp; Phê duyệt
          </h2>
          <p className="text-xs text-[#4B5563]">
            <strong>Root Admin · Administrator · CFO (duy nhất 1 người):</strong>{' '}
            <strong className="font-mono text-[#232B78]">{ROOT_ADMIN_EMAIL}</strong> ·{' '}
            <strong>CEO</strong> là tài khoản riêng của Giám đốc · Những người còn lại là <strong>Member</strong> được Admin tick cấp quyền từng tab.
          </p>
        </div>
      </div>

      {/* Sub-navigation */}
      <div className="flex flex-wrap gap-1.5">
        {(
          [
            { id: 'members', label: `Thành viên (${v22Members.length})`, icon: Users },
            { id: 'roles_matrix', label: 'Vai trò & Ma trận 20×7', icon: KeyRound },
            { id: 'invitations', label: `Lời mời (${v22Invitations.length})`, icon: MailPlus },
            {
              id: 'access_requests',
              label: `Yêu cầu truy cập (${pendingAccessRequestsCount} chờ)`,
              icon: UserCheck,
            },
            { id: 'policies', label: 'Chính sách phê duyệt', icon: Sliders },
            { id: 'audit_logs', label: `Nhật ký IAM (${v22AuditLogs.length})`, icon: History },
            { id: 'security_cutover', label: 'Bảo mật & Root Admin', icon: Lock },
          ] as { id: IamAdminSubTab; label: string; icon: React.ComponentType<{ className?: string }> }[]
        ).map((tab) => {
          const Icon = tab.icon;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSubTab(tab.id)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[7px] text-xs font-medium cursor-pointer ${
                subTab === tab.id
                  ? 'bg-[#232B78] text-white'
                  : 'bg-[#F7F9FC] border border-[#DCE2F2] text-[#374151] hover:bg-[#EEF1F9]'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* 1. MEMBER MANAGEMENT */}
      {subTab === 'members' && (
        <div className="space-y-4 text-xs">
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-3.5 h-3.5 text-[#6B7280] absolute left-3 top-2.5" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Tìm theo tên, email, phòng ban..."
                className="w-full pl-8 pr-3 py-2 rounded-[7px] border border-[#DCE2F2] bg-[#F7F9FC]"
              />
            </div>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="px-3 py-2 rounded-[7px] border border-[#DCE2F2] bg-white"
            >
              <option value="ALL">Tất cả trạng thái</option>
              {Object.entries(MEMBER_STATUS_BADGE).map(([st, meta]) => (
                <option key={st} value={st}>
                  {meta.label}
                </option>
              ))}
            </select>
            <select
              value={roleFilter}
              onChange={(e) => setRoleFilter(e.target.value)}
              className="px-3 py-2 rounded-[7px] border border-[#DCE2F2] bg-white"
            >
              <option value="ALL">Tất cả vai trò</option>
              {ALL_ROLES.map((r) => (
                <option key={r} value={r}>
                  {IAM_ROLE_DEFINITIONS[r].nameVi}
                </option>
              ))}
            </select>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-[#E6EBF7] text-left text-[#6B7280]">
                  <th className="py-2 pr-3">Thành viên</th>
                  <th className="py-2 px-3">Vai trò</th>
                  <th className="py-2 px-3">Phạm vi pháp nhân</th>
                  <th className="py-2 px-3">Xuất / Hạn mức TC</th>
                  <th className="py-2 px-3">Trạng thái</th>
                  <th className="py-2 pl-3 text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EEF1F9]">
                {filteredMembers.map((member) => {
                  const badge = MEMBER_STATUS_BADGE[member.status];
                  const isTargetRoot = member.roles.includes('ROOT_ADMIN');
                  const finAuth = hasFinancialApprovalAuthority(member.roles, member.approvalLimitVnd);
                  return (
                    <tr key={member.uid}>
                      <td className="py-2.5 pr-3">
                        <p className="font-semibold text-[#232B78]">{member.displayName}</p>
                        <p className="font-mono text-[11px] text-[#6B7280]">{member.email}</p>
                        <p className="text-[10px] text-[#6B7280]">
                          {member.department || 'KNA Group'} · {member.title || 'Thành viên'}
                        </p>
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="flex flex-wrap gap-1">
                          {member.roles.map((r) => (
                            <span
                              key={r}
                              className="px-2 py-0.5 rounded bg-[#EEF1F9] text-[#232B78] font-medium text-[11px]"
                            >
                              {IAM_ROLE_DEFINITIONS[r]?.nameVi ?? r}
                            </span>
                          ))}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-[11px]">
                        {member.allEntitiesAllowed
                          ? 'Toàn hệ thống KNA'
                          : member.entityScopes
                              .map((id) => workspace.entities.find((e) => e.id === id)?.shortName ?? id)
                              .join(', ') || 'Chưa gán'}
                      </td>
                      <td className="py-2.5 px-3 text-[11px]">
                        <p>Xuất: <strong>{member.canExportData ? 'Có' : 'Không'}</strong></p>
                        <p>
                          Duyệt TC:{' '}
                          <strong>
                            {finAuth
                              ? member.approvalLimitVnd
                                ? formatVND(member.approvalLimitVnd)
                                : 'Theo chính sách'
                              : 'Không'}
                          </strong>
                        </p>
                      </td>
                      <td className="py-2.5 px-3">
                        <span className={`px-2 py-0.5 rounded border text-[11px] font-medium ${badge.cls}`}>
                          {badge.label}
                        </span>
                      </td>
                      <td className="py-2.5 pl-3 text-right">
                        <div className="inline-flex flex-wrap justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => openMemberEditor(member)}
                            className="px-2.5 py-1 rounded border border-[#DCE2F2] text-[#232B78] hover:bg-[#F7F9FC] font-medium cursor-pointer"
                          >
                            Phân quyền
                          </button>
                          {!isTargetRoot && member.status === 'ACTIVE' && (
                            <button
                              type="button"
                              onClick={() =>
                                void updateMemberGovernance({
                                  targetUid: member.uid,
                                  status: 'SUSPENDED',
                                  reason: 'Tạm khóa bởi Quản trị viên',
                                })
                              }
                              className="px-2.5 py-1 rounded border border-[#FED7AA] bg-[#FEF6EE] text-[#9A4A10] cursor-pointer"
                            >
                              Tạm khóa
                            </button>
                          )}
                          {!isTargetRoot && member.status !== 'ACTIVE' && (
                            <button
                              type="button"
                              onClick={() =>
                                void updateMemberGovernance({
                                  targetUid: member.uid,
                                  status: 'ACTIVE',
                                  reason: 'Khôi phục quyền truy cập',
                                })
                              }
                              className="px-2.5 py-1 rounded border border-[#A7F3D0] bg-[#ECFDF5] text-[#047857] cursor-pointer"
                            >
                              Khôi phục
                            </button>
                          )}
                          {!isTargetRoot && member.status !== 'REVOKED' && (
                            <button
                              type="button"
                              onClick={() =>
                                void updateMemberGovernance({
                                  targetUid: member.uid,
                                  status: 'REVOKED',
                                  reason: 'Thu hồi quyền truy cập (giữ nguyên lịch sử & audit log)',
                                })
                              }
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C] cursor-pointer"
                            >
                              <UserMinus className="w-3 h-3" />
                              Thu hồi
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Member Edit Modal — Checkbox-per-Sidebar-Tab RBAC */}
          {editingMember && editDraftMember && (
            <div
              className="fixed inset-0 z-50 bg-[#1A2060]/55 flex items-center justify-center p-4"
              onClick={() => {
                setEditingMember(null);
                setEditDraftMember(null);
              }}
            >
              <form
                onSubmit={(e) => void handleSaveMemberEdit(e)}
                onClick={(e) => e.stopPropagation()}
                className="w-full max-w-2xl max-h-[90vh] overflow-y-auto bg-white rounded-xl border border-[#DCE2F2] p-6 space-y-4 shadow-lg"
              >
                <div>
                  <h3 className="font-editorial text-lg font-semibold text-[#232B78]">
                    Phân quyền theo Tab: {editingMember.displayName}
                  </h3>
                  <p className="text-[11px] font-mono text-[#6B7280] mt-0.5">
                    {editingMember.email} · Tick để cấp quyền tab, bỏ tick để thu hồi đồng bộ UI · API · Firestore Rules
                  </p>
                </div>

                {/* Ma trận Checkbox theo 3 nhóm & 12 Tab Sidebar */}
                <div className="rounded-xl border border-[#DCE2F2] bg-[#F7F9FC] p-3.5 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-[#232B78]">
                      Chọn tab được phép truy cập (nhấn “Chi tiết” để mở rộng Xem / Nhập / Sửa / Duyệt / Đối soát / Xuất)
                    </span>
                  </div>
                  <div className="space-y-3">
                    {SIDEBAR_GROUP_DEFINITIONS.map((group) => {
                      const tabs = getSidebarTabsByGroup(group.id);
                      const effPreview = evaluateEffectivePermissions({
                        ...editDraftMember,
                        roles: editRoles,
                        canExportData: editExport,
                      });
                      return (
                        <div key={group.id} className="space-y-1.5">
                          <p className="text-[10px] font-bold uppercase tracking-wider text-[#64748B]">
                            {group.labelVi}
                          </p>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            {tabs.map((tab) => {
                              const checked = (editDraftMember.allowedTabs ?? []).includes(tab.id);
                              const isExpanded = expandedTabId === tab.id;
                              const isPersonalAlways = Boolean(tab.alwaysUnlockedForActiveMember);
                              return (
                                <div
                                  key={tab.id}
                                  className={`rounded-lg border p-2.5 transition ${
                                    checked
                                      ? 'border-[#1577AA]/40 bg-white'
                                      : 'border-[#E2E8F0] bg-slate-50/70'
                                  }`}
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <label className="inline-flex items-center gap-2 text-xs font-medium text-[#1E293B] cursor-pointer">
                                      <input
                                        type="checkbox"
                                        checked={checked}
                                        disabled={isPersonalAlways}
                                        onChange={(e) =>
                                          handleToggleMemberTab(tab.id, e.target.checked)
                                        }
                                        className="rounded border-slate-300 text-[#1577AA] focus:ring-[#1577AA]"
                                      />
                                      <span>{tab.labelVi}</span>
                                    </label>
                                    {checked && !isPersonalAlways && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setExpandedTabId(isExpanded ? null : tab.id)
                                        }
                                        className="text-[11px] font-semibold text-[#1577AA] hover:underline cursor-pointer"
                                      >
                                        {isExpanded ? 'Thu gọn' : 'Chi tiết'}
                                      </button>
                                    )}
                                  </div>
                                  {checked && isExpanded && (
                                    <div className="mt-2 pt-2 border-t border-slate-100 flex flex-wrap gap-1.5">
                                      {TAB_GRANULAR_ACTIONS.filter((a) =>
                                        tab.supportedActions.includes(a.id),
                                      ).map((act) => {
                                        const actOn =
                                          act.id === 'export'
                                            ? editExport
                                            : tab.mappedModules.length === 0 ||
                                              tab.mappedModules.some((m) =>
                                                (effPreview.allowedMap[m] ?? []).includes(act.id),
                                              );
                                        return (
                                          <label
                                            key={act.id}
                                            className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] border cursor-pointer ${
                                              actOn
                                                ? 'border-[#1577AA] bg-[#EDF7FD] text-[#1577AA] font-semibold'
                                                : 'border-slate-200 bg-white text-slate-600'
                                            }`}
                                          >
                                            <input
                                              type="checkbox"
                                              checked={actOn}
                                              disabled={act.id === 'view'}
                                              onChange={() =>
                                                handleToggleMemberTabAction(tab.id, act.id, actOn)
                                              }
                                              className="sr-only"
                                            />
                                            {act.labelVi}
                                          </label>
                                        );
                                      })}
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <span className="font-semibold text-[#374151]">Vai trò cơ sở</span>
                  <div className="flex flex-wrap gap-1.5">
                    {ALL_ROLES.map((r) => {
                      const active = editRoles.includes(r);
                      const disabled = r === 'ROOT_ADMIN' && !isRootAdmin;
                      return (
                        <button
                          key={r}
                          type="button"
                          disabled={disabled}
                          onClick={() =>
                            setEditRoles((prev) =>
                              prev.includes(r)
                                ? prev.length > 1
                                  ? prev.filter((item) => item !== r)
                                  : prev
                                : [...prev, r],
                            )
                          }
                          className={`px-2.5 py-1 rounded border text-[11px] font-medium cursor-pointer disabled:opacity-40 ${
                            active
                              ? 'bg-[#232B78] text-white border-[#232B78]'
                              : 'bg-white text-[#374151] border-[#DCE2F2]'
                          }`}
                        >
                          {IAM_ROLE_DEFINITIONS[r].nameVi}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="space-y-2">
                  <label className="inline-flex items-center gap-2 font-medium text-[#374151]">
                    <input
                      type="checkbox"
                      checked={editAllEntities}
                      onChange={(e) => setEditAllEntities(e.target.checked)}
                    />
                    Cho phép truy cập tất cả pháp nhân KNA Group
                  </label>
                  {!editAllEntities && (
                    <div className="flex flex-wrap gap-1.5">
                      {workspace.entities.map((ent) => {
                        const checked = editEntities.includes(ent.id);
                        return (
                          <button
                            key={ent.id}
                            type="button"
                            onClick={() =>
                              setEditEntities((prev) =>
                                prev.includes(ent.id)
                                  ? prev.filter((x) => x !== ent.id)
                                  : [...prev, ent.id],
                              )
                            }
                            className={`px-2.5 py-1 rounded border text-[11px] cursor-pointer ${
                              checked
                                ? 'bg-[#1577AA] text-white border-[#1577AA]'
                                : 'bg-white border-[#DCE2F2]'
                            }`}
                          >
                            {ent.shortName}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                <label className="inline-flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={editExport}
                    onChange={(e) => setEditExport(e.target.checked)}
                  />
                  Cho phép xuất dữ liệu (CSV / PDF)
                </label>

                <label className="block space-y-1">
                  <span className="font-medium text-[#374151]">
                    Hạn mức phê duyệt tài chính cá nhân (VND — để trống nếu theo chính sách chung)
                  </span>
                  <input
                    type="text"
                    value={editLimitStr}
                    onChange={(e) => setEditLimitStr(e.target.value)}
                    placeholder="VD: 500000000"
                    className="w-full px-3 py-2 rounded-[7px] border border-[#DCE2F2] font-mono"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="font-medium text-[#374151]">Lý do điều chỉnh (ghi vào Audit Log)</span>
                  <input
                    type="text"
                    value={editReason}
                    onChange={(e) => setEditReason(e.target.value)}
                    placeholder="VD: Bổ sung phạm vi K-Tax cho quý I"
                    className="w-full px-3 py-2 rounded-[7px] border border-[#DCE2F2]"
                  />
                </label>

                <div className="flex justify-end gap-2 pt-3 border-t border-[#E6EBF7]">
                  <button
                    type="button"
                    onClick={() => setEditingMember(null)}
                    className="px-4 py-2 rounded-[7px] border border-[#DCE2F2] cursor-pointer"
                  >
                    Hủy
                  </button>
                  <button
                    type="submit"
                    className="px-4 py-2 rounded-[7px] bg-[#232B78] text-white font-semibold cursor-pointer"
                  >
                    Lưu phân quyền
                  </button>
                </div>
              </form>
            </div>
          )}
        </div>
      )}

      {/* 2. ROLES & 20x7 PERMISSION MATRIX + ROOT ADMIN EFFECTIVE PREVIEW */}
      {subTab === 'roles_matrix' && (
        <div className="space-y-6 text-xs">
          {/* Root Admin Effective Permission Preview */}
          <div className="rounded-xl border border-[#1577AA]/30 bg-[#EDF7FD]/50 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-semibold text-[#232B78]">
                <Eye className="w-4 h-4 text-[#1577AA]" />
                Xem trước quyền thực tế (Effective Permissions Preview)
              </div>
              <select
                value={previewMember?.uid || ''}
                onChange={(e) => setPreviewMemberUid(e.target.value)}
                className="px-3 py-1.5 rounded-[7px] border border-[#DCE2F2] bg-white text-xs"
              >
                {v22Members.map((m) => (
                  <option key={m.uid} value={m.uid}>
                    {m.displayName} ({m.roles.join(', ')})
                  </option>
                ))}
              </select>
            </div>
            {previewMember && (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 bg-white rounded-lg border border-[#E6EBF7] p-3">
                <div>
                  <p className="text-[#6B7280]">Hiệu lực &amp; Trạng thái</p>
                  <p className="font-semibold text-[#232B78] mt-0.5">
                    {previewEffective.isActive ? 'Đang có hiệu lực' : 'Không hiệu lực'} ({previewEffective.effectiveStatus})
                  </p>
                </div>
                <div>
                  <p className="text-[#6B7280]">Phạm vi pháp nhân</p>
                  <p className="font-semibold text-[#232B78] mt-0.5">
                    {previewEffective.allEntitiesAllowed
                      ? 'Toàn hệ thống'
                      : previewEffective.allowedEntityIds.join(', ') || 'Không có'}
                  </p>
                </div>
                <div>
                  <p className="text-[#6B7280]">Xuất dữ liệu / Phê duyệt tài chính</p>
                  <p className="font-semibold text-[#232B78] mt-0.5">
                    Xuất: {previewEffective.canExportData ? 'Có' : 'Không'} · Duyệt TC:{' '}
                    {hasFinancialApprovalAuthority(
                      previewEffective.roles,
                      previewEffective.approvalLimitVnd,
                    )
                      ? 'Có'
                      : 'Không'}
                  </p>
                </div>
              </div>
            )}
          </div>

          {/* 20 Modules x 7 Roles Matrix */}
          <div className="overflow-x-auto">
            <table className="w-full text-[11px]">
              <thead>
                <tr className="border-b border-[#E6EBF7] text-left text-[#6B7280]">
                  <th className="py-2 pr-3 sticky left-0 bg-white">20 Phân hệ (Modules)</th>
                  {ALL_ROLES.map((r) => (
                    <th key={r} className="py-2 px-2">
                      {IAM_ROLE_DEFINITIONS[r].nameVi}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EEF1F9]">
                {IAM_MODULES.map((mod) => (
                  <tr key={mod.id}>
                    <td className="py-2 pr-3 font-medium text-[#232B78] sticky left-0 bg-white">
                      {mod.labelVi}
                    </td>
                    {ALL_ROLES.map((r) => {
                      const acts = DEFAULT_ROLE_PERMISSION_MATRIX[r]?.[mod.id] ?? [];
                      return (
                        <td key={r} className="py-2 px-2 font-mono text-[10px]">
                          {acts.length > 0 ? (
                            <span className="text-[#047857]">{acts.join(', ')}</span>
                          ) : (
                            <span className="text-[#CBD5E1]">—</span>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 3. INVITATIONS (COPY LINK — NO FAKE EMAIL DELIVERY) */}
      {subTab === 'invitations' && (
        <div className="space-y-5 text-xs">
          <form
            onSubmit={(e) => void handleCreateInvitation(e)}
            className="rounded-xl border border-[#DCE2F2] bg-[#F7F9FC] p-4 space-y-3"
          >
            <h3 className="text-sm font-semibold text-[#232B78]">
              Mời thành viên mới (Token một lần · Băm SHA-256 · Có thời hạn)
            </h3>
            <p className="text-[11px] text-[#4B5563]">
              Hệ thống không giả lập gửi email tự động khi chưa tích hợp dịch vụ SMTP/Email. Sau khi tạo lời mời, hãy sao chép liên kết và gửi qua kênh nội bộ KNA.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <input
                type="email"
                required
                value={invEmail}
                onChange={(e) => setInvEmail(e.target.value)}
                placeholder="Email Google *"
                className="px-3 py-2 rounded-[7px] border border-[#DCE2F2] bg-white"
              />
              <input
                type="text"
                required
                value={invName}
                onChange={(e) => setInvName(e.target.value)}
                placeholder="Họ và tên *"
                className="px-3 py-2 rounded-[7px] border border-[#DCE2F2] bg-white"
              />
              <input
                type="text"
                value={invDept}
                onChange={(e) => setInvDept(e.target.value)}
                placeholder="Phòng ban"
                className="px-3 py-2 rounded-[7px] border border-[#DCE2F2] bg-white"
              />
              <input
                type="text"
                value={invTitle}
                onChange={(e) => setInvTitle(e.target.value)}
                placeholder="Chức danh"
                className="px-3 py-2 rounded-[7px] border border-[#DCE2F2] bg-white"
              />
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <div className="flex flex-wrap gap-1.5">
                {ALL_ROLES.filter((r) => isRootAdmin || r !== 'ROOT_ADMIN').map((r) => {
                  const checked = invRoles.includes(r);
                  return (
                    <button
                      key={r}
                      type="button"
                      onClick={() =>
                        setInvRoles((prev) =>
                          prev.includes(r)
                            ? prev.length > 1
                              ? prev.filter((x) => x !== r)
                              : prev
                            : [...prev, r],
                        )
                      }
                      className={`px-2.5 py-1 rounded border text-[11px] cursor-pointer ${
                        checked
                          ? 'bg-[#232B78] text-white border-[#232B78]'
                          : 'bg-white border-[#DCE2F2]'
                      }`}
                    >
                      {IAM_ROLE_DEFINITIONS[r].nameVi}
                    </button>
                  );
                })}
              </div>

              <label className="inline-flex items-center gap-1.5">
                <span>Hiệu lực (giờ):</span>
                <input
                  type="number"
                  min={1}
                  max={336}
                  value={invTtlHours}
                  onChange={(e) => setInvTtlHours(Number(e.target.value) || 72)}
                  className="w-16 px-2 py-1 rounded border border-[#DCE2F2] bg-white font-mono"
                />
              </label>

              <label className="inline-flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={invExport}
                  onChange={(e) => setInvExport(e.target.checked)}
                />
                Cho phép xuất
              </label>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <label className="inline-flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={invAllEntities}
                    onChange={(e) => setInvAllEntities(e.target.checked)}
                  />
                  Tất cả pháp nhân
                </label>
                {!invAllEntities &&
                  workspace.entities.map((ent) => (
                    <button
                      key={ent.id}
                      type="button"
                      onClick={() =>
                        setInvEntities((prev) =>
                          prev.includes(ent.id)
                            ? prev.filter((x) => x !== ent.id)
                            : [...prev, ent.id],
                        )
                      }
                      className={`px-2 py-0.5 rounded border text-[11px] cursor-pointer ${
                        invEntities.includes(ent.id)
                          ? 'bg-[#1577AA] text-white border-[#1577AA]'
                          : 'bg-white border-[#DCE2F2]'
                      }`}
                    >
                      {ent.shortName}
                    </button>
                  ))}
              </div>
              <button
                type="submit"
                className="px-4 py-2 rounded-[7px] bg-[#232B78] hover:bg-[#2D3791] text-white font-semibold cursor-pointer"
              >
                Tạo liên kết lời mời một lần
              </button>
            </div>
          </form>

          {createdInviteLink && (
            <div className="rounded-xl border border-[#1577AA]/40 bg-[#EDF7FD] p-4 space-y-2">
              <p className="font-semibold text-[#232B78]">
                Liên kết lời mời một lần vừa tạo (chỉ hiển thị bản gốc 1 lần duy nhất):
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  readOnly
                  value={createdInviteLink}
                  className="flex-1 min-w-[240px] px-3 py-1.5 rounded border border-[#BAE6FD] bg-white font-mono text-[11px]"
                />
                <button
                  type="button"
                  onClick={() => void handleCopyInviteLink(createdInviteLink)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[7px] bg-[#1577AA] text-white font-semibold cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5" />
                  Sao chép liên kết
                </button>
              </div>
            </div>
          )}

          {/* Invitations List */}
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-[#E6EBF7] text-left text-[#6B7280]">
                  <th className="py-2 pr-3">Người được mời</th>
                  <th className="py-2 px-3">Vai trò</th>
                  <th className="py-2 px-3">Hết hạn</th>
                  <th className="py-2 px-3">Trạng thái</th>
                  <th className="py-2 pl-3 text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EEF1F9]">
                {v22Invitations.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-6 text-center text-[#6B7280]">
                      Chưa có lời mời nào được tạo trong phiên này.
                    </td>
                  </tr>
                ) : (
                  v22Invitations.map((inv) => (
                    <tr key={inv.id}>
                      <td className="py-2 pr-3">
                        <p className="font-semibold text-[#232B78]">{inv.fullName}</p>
                        <p className="font-mono text-[11px] text-[#6B7280]">{inv.email}</p>
                      </td>
                      <td className="py-2 px-3">{inv.roles.join(', ')}</td>
                      <td className="py-2 px-3 font-mono text-[11px]">
                        {new Date(inv.expiresAt).toLocaleString('vi-VN')}
                      </td>
                      <td className="py-2 px-3 font-semibold">
                        {inv.status === 'pending'
                          ? 'Chờ chấp nhận'
                          : inv.status === 'accepted'
                            ? 'Đã kích hoạt'
                            : inv.status === 'expired'
                              ? 'Hết hạn'
                              : 'Đã thu hồi'}
                      </td>
                      <td className="py-2 pl-3 text-right">
                        {inv.status === 'pending' && (
                          <button
                            type="button"
                            onClick={() => void revokeMemberInvitation(inv.id, 'Thu hồi bởi Admin')}
                            className="px-2.5 py-1 rounded border border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C] cursor-pointer"
                          >
                            Thu hồi
                          </button>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 4. ACCESS REQUESTS QUEUE */}
      {subTab === 'access_requests' && (
        <div className="space-y-3 text-xs">
          {v22AccessRequests.length === 0 ? (
            <p className="py-6 text-center text-[#6B7280]">Chưa có yêu cầu truy cập nào.</p>
          ) : (
            v22AccessRequests.map((reqItem) => (
              <div
                key={reqItem.id}
                className="rounded-xl border border-[#DCE2F2] bg-[#F7F9FC] p-4 space-y-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="font-semibold text-[#232B78]">
                      <span className="font-mono text-[#1577AA] mr-2">{reqItem.displayCode}</span>
                      {reqItem.fullName} ({reqItem.verifiedEmail})
                    </p>
                    <p className="text-[11px] text-[#4B5563] mt-0.5">
                      {reqItem.department} · {reqItem.title} · Vai trò đề xuất:{' '}
                      <strong>{IAM_ROLE_DEFINITIONS[reqItem.requestedRole]?.nameVi}</strong>
                    </p>
                    {reqItem.requestedTabs && reqItem.requestedTabs.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 mt-1.5">
                        {reqItem.requestedTabs.map((tId) => (
                          <span
                            key={tId}
                            className="inline-flex items-center gap-1 rounded bg-[#EDF7FD] border border-[#BAE6FD] px-2 py-0.5 text-[11px] font-semibold text-[#1577AA]"
                          >
                            Xin mở tab: {SIDEBAR_TAB_MAP[tId as SidebarTabId]?.labelVi ?? tId}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                  <span className="px-2.5 py-0.5 rounded border border-[#DCE2F2] bg-white font-semibold">
                    {reqItem.status === 'PENDING'
                      ? 'Chờ xét duyệt'
                      : reqItem.status === 'NEED_MORE_INFORMATION'
                        ? 'Cần bổ sung'
                        : reqItem.status === 'APPROVED'
                          ? 'Đã duyệt'
                          : reqItem.status === 'REJECTED'
                            ? 'Từ chối'
                            : 'Đã hủy'}
                  </span>
                </div>

                <p className="text-[#374151] bg-white rounded-lg border border-[#E6EBF7] px-3 py-2">
                  <strong>Lý do:</strong> {reqItem.reason}
                </p>

                {reqItem.status === 'PENDING' || reqItem.status === 'NEED_MORE_INFORMATION' ? (
                  <div className="space-y-2">
                    <input
                      type="text"
                      value={reviewNotes[reqItem.id] || ''}
                      onChange={(e) =>
                        setReviewNotes((prev) => ({ ...prev, [reqItem.id]: e.target.value }))
                      }
                      placeholder="Ghi chú xét duyệt / Lý do từ chối hoặc yêu cầu bổ sung..."
                      className="w-full px-3 py-2 rounded-[7px] border border-[#DCE2F2] bg-white"
                    />
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          void reviewAccessRequest({
                            requestId: reqItem.id,
                            decision: 'approve',
                            assignedRoles: [reqItem.requestedRole],
                            assignedEntityScopes: reqItem.requestedEntityScopes,
                            allEntitiesAllowed: reqItem.requestedEntityScopes.length === 0,
                            reason: reviewNotes[reqItem.id] || 'Phê duyệt theo đề xuất',
                          })
                        }
                        className="inline-flex items-center gap-1 px-3.5 py-1.5 rounded-[7px] bg-[#047857] text-white font-semibold cursor-pointer"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Phê duyệt
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void reviewAccessRequest({
                            requestId: reqItem.id,
                            decision: 'approve_with_changes',
                            assignedRoles: ['VIEWER'],
                            assignedEntityScopes: reqItem.requestedEntityScopes,
                            allEntitiesAllowed: false,
                            canExportData: false,
                            reason:
                              reviewNotes[reqItem.id] ||
                              'Phê duyệt kèm thu hẹp về vai trò Người xem (VIEWER)',
                          })
                        }
                        className="px-3 py-1.5 rounded-[7px] bg-[#1577AA] text-white font-medium cursor-pointer"
                      >
                        Duyệt mức VIEWER
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void reviewAccessRequest({
                            requestId: reqItem.id,
                            decision: 'request_more_info',
                            reason: reviewNotes[reqItem.id] || '',
                          })
                        }
                        className="px-3 py-1.5 rounded-[7px] bg-[#DF8B42] text-white font-medium cursor-pointer"
                      >
                        Yêu cầu bổ sung
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void reviewAccessRequest({
                            requestId: reqItem.id,
                            decision: 'reject',
                            reason: reviewNotes[reqItem.id] || '',
                          })
                        }
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-[7px] bg-[#DC2626] text-white font-medium cursor-pointer"
                      >
                        <XCircle className="w-3.5 h-3.5" />
                        Từ chối
                      </button>
                    </div>
                  </div>
                ) : (
                  (reqItem.rejectionReason || reqItem.moreInfoNote) && (
                    <p className="text-[11px] text-[#6B7280]">
                      Quyết định bởi {reqItem.reviewedByEmail}:{' '}
                      {reqItem.rejectionReason || reqItem.moreInfoNote}
                    </p>
                  )
                )}
              </div>
            ))
          )}
        </div>
      )}

      {/* 5. APPROVAL POLICIES CONFIG */}
      {subTab === 'policies' && (
        <div className="space-y-3 text-xs">
          <p className="text-[#4B5563]">
            Các chính sách tài chính chưa thiết lập hạn mức sẽ ở trạng thái chờ cấu hình. Root Admin nhập hạn mức thực tế và lưu để kích hoạt.
          </p>
          {v22ApprovalPolicies.map((pol) => {
            const draft = policyDrafts[pol.id] ?? {
              min: pol.minAmount ? String(pol.minAmount) : '',
              max: pol.maxAmount ? String(pol.maxAmount) : '',
              active: pol.status === 'active',
            };
            return (
              <div
                key={pol.id}
                className="rounded-xl border border-[#DCE2F2] bg-[#F7F9FC] p-4 space-y-2.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-semibold text-[#232B78]">{pol.name}</p>
                    <p className="text-[11px] text-[#6B7280]">
                      {APPROVAL_REQUEST_TYPE_LABELS[pol.requestType]?.labelVi} · SLA {pol.slaHours}h ·{' '}
                      {pol.steps.map((s) => `${s.level}. ${s.label}`).join(' → ')}
                    </p>
                  </div>
                  <span className="text-[11px] font-medium px-2 py-0.5 rounded bg-white border border-[#DCE2F2]">
                    {pol.status === 'active'
                      ? 'Đang áp dụng'
                      : pol.status === 'draft_unconfigured'
                        ? 'Chưa cấu hình hạn mức'
                        : 'Tạm ngưng'}
                  </span>
                </div>
                {pol.requestGroup === 'FINANCIAL' && (
                  <div className="flex flex-wrap items-center gap-3">
                    <label className="inline-flex items-center gap-1.5">
                      <span>Từ (VND):</span>
                      <input
                        type="text"
                        value={draft.min}
                        onChange={(e) =>
                          setPolicyDrafts((prev) => ({
                            ...prev,
                            [pol.id]: { ...draft, min: e.target.value },
                          }))
                        }
                        placeholder="0"
                        className="w-32 px-2.5 py-1 rounded border border-[#DCE2F2] bg-white font-mono"
                      />
                    </label>
                    <label className="inline-flex items-center gap-1.5">
                      <span>Đến (VND):</span>
                      <input
                        type="text"
                        value={draft.max}
                        onChange={(e) =>
                          setPolicyDrafts((prev) => ({
                            ...prev,
                            [pol.id]: { ...draft, max: e.target.value },
                          }))
                        }
                        placeholder="Không giới hạn"
                        className="w-32 px-2.5 py-1 rounded border border-[#DCE2F2] bg-white font-mono"
                      />
                    </label>
                    <label className="inline-flex items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={draft.active}
                        onChange={(e) =>
                          setPolicyDrafts((prev) => ({
                            ...prev,
                            [pol.id]: { ...draft, active: e.target.checked },
                          }))
                        }
                      />
                      Kích hoạt chính sách
                    </label>
                    <button
                      type="button"
                      onClick={() => void handleSavePolicyThreshold(pol)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-[7px] bg-[#232B78] text-white font-semibold cursor-pointer"
                    >
                      <FileCheck2 className="w-3.5 h-3.5" />
                      Lưu cấu hình
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* 6. IMMUTABLE SANITIZED IAM AUDIT LOG */}
      {subTab === 'audit_logs' && (
        <div className="space-y-3 text-xs">
          <p className="text-[#4B5563]">
            Nhật ký IAM &amp; Phê duyệt là <strong>chỉ-ghi-thêm (append-only)</strong>, đã lọc bỏ hoàn toàn token/bí mật/số tài khoản nhạy cảm.
          </p>
          <div className="overflow-x-auto max-h-[420px] overflow-y-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-[#E6EBF7] text-left text-[#6B7280]">
                  <th className="py-2 pr-3">Thời gian</th>
                  <th className="py-2 px-3">Sự kiện</th>
                  <th className="py-2 px-3">Tác nhân</th>
                  <th className="py-2 pl-3">Nội dung</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EEF1F9]">
                {v22AuditLogs.map((log) => (
                  <tr key={log.eventId}>
                    <td className="py-2 pr-3 font-mono text-[11px] whitespace-nowrap">
                      {new Date(log.serverTime).toLocaleString('vi-VN')}
                    </td>
                    <td className="py-2 px-3 font-mono text-[11px] font-semibold text-[#1577AA]">
                      {log.action}
                    </td>
                    <td className="py-2 px-3 font-mono text-[11px]">{log.actorEmail}</td>
                    <td className="py-2 pl-3 text-[#374151]">
                      {log.reason || `${log.targetType}:${log.targetId} (${log.outcome})`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 7. SECURITY & ROOT ADMIN CUTOVER */}
      {subTab === 'security_cutover' && (
        <div className="space-y-4 text-xs">
          <div className="rounded-xl border border-[#A7F3D0] bg-[#ECFDF5] p-4 space-y-1.5 text-[#065F46]">
            <p className="font-semibold flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4" />
              Cấu hình Root Admin duy nhất trong ứng dụng &amp; Firestore Rules
            </p>
            <p>
              • Root Admin duy nhất: <strong className="font-mono">{ROOT_ADMIN_EMAIL}</strong>
            </p>
            <p>
              • Tài khoản cũ đã loại bỏ 100% đặc quyền mặc định:{' '}
              <strong className="font-mono">{REMOVED_LEGACY_ADMIN_EMAIL}</strong> (không còn Root/Admin/Backup/Fallback; lịch sử giao dịch &amp; audit log quá khứ được giữ nguyên).
            </p>
          </div>

          <div className="rounded-xl border border-[#DCE2F2] bg-[#F7F9FC] p-4 space-y-2 text-[#374151]">
            <p className="font-semibold text-[#232B78]">
              Checklist 7 bước chuyển đổi Root Admin Production (scripts/cutover-root-admin.mjs)
            </p>
            <ol className="list-decimal pl-5 space-y-1">
              <li>Xác định đúng Firebase Project (<code>norse-gantry-hv85f</code>) và tài khoản đã xác minh email <code>{ROOT_ADMIN_EMAIL}</code>.</li>
              <li>Xác định chính xác Firebase UID của tài khoản mới sau lần đăng nhập đầu tiên.</li>
              <li>Chuẩn bị phương án khôi phục quyền quản trị ở cấp Firebase Project / Firestore.</li>
              <li>Xác minh <code>{ROOT_ADMIN_EMAIL}</code> đăng nhập thành công trên frontend, backend và Firestore.</li>
              <li>Sau khi xác minh thành công, chạy lệnh thu hồi quyền cũ trong phạm vi Finance Hub.</li>
              <li>Thu hồi phiên đăng nhập (refresh tokens) và Custom Claims cũ nếu môi trường có quyền IAM Auth Admin.</li>
              <li>Kiểm tra tài khoản cũ không còn truy cập được dữ liệu nội bộ và không tự khôi phục quyền khi restart/deploy.</li>
            </ol>
          </div>
        </div>
      )}
    </section>
  );
}
