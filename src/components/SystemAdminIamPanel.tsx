import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  Edit3,
  ExternalLink,
  Eye,
  FileCheck2,
  Globe,
  History,
  KeyRound,
  Lock,
  LogOut,
  MailPlus,
  MoreVertical,
  Search,
  Send,
  ShieldCheck,
  Sliders,
  Unlock,
  UserCheck,
  UserPlus,
  Users,
  XCircle,
} from 'lucide-react';
import { useFinance } from '../context/FinanceContext.tsx';
import { formatVND } from '../domain/engine.ts';
import { formatMemberLastLoginLabel } from '../domain/centralizedAuth.ts';
import {
  buildRecommendedAuthorizedDomains,
  getFirebaseAuthorizedDomainsUrl,
  getFirebaseSignInProvidersUrl,
  getGoogleCloudCredentialsUrl,
  OFFICIAL_PRODUCTION_HOSTNAMES,
} from '../domain/firebaseAuthErrors.ts';
import { FIREBASE_AUTH_RUNTIME_META } from '../lib/firebase.ts';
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
  type WorkspaceMemberRecord,
} from '../domain/iamV22.ts';
import {
  CopyMemberPermissionsModal,
  CreateMemberModal,
  EditMemberInfoModal,
  EditMemberPermissionsModal,
  formatMemberRoleGroupLabel,
  MEMBER_STATUS_META,
  MemberDetailModal,
} from './MemberGovernanceModals.tsx';
import { SIDEBAR_TAB_MAP, type SidebarTabId } from '../domain/tabAccessControl.ts';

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
    createMemberAccount,
    copyMemberPermissionsFromSource,
    resendMemberActivationLink,
    requireMemberPasswordReset,
    forceLogoutMemberAllDevices,
    updateMemberGovernance,
    reviewAccessRequest,
    saveApprovalPolicy,
    notify,
  } = useFinance();

  const isRootAdmin = Boolean(activeV22Member?.roles.includes('ROOT_ADMIN'));

  const [subTab, setSubTab] = useState<IamAdminSubTab>('members');

  // Search & Filter Members
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [roleFilter, setRoleFilter] = useState<string>('ALL');

  // Centralized Account Management Modals & Action Menu
  const [showCreateMemberModal, setShowCreateMemberModal] = useState(false);
  const [detailMember, setDetailMember] = useState<WorkspaceMemberRecord | null>(null);
  const [editInfoMember, setEditInfoMember] = useState<WorkspaceMemberRecord | null>(null);
  const [editPermsMember, setEditPermsMember] = useState<WorkspaceMemberRecord | null>(null);
  const [copyPermsMember, setCopyPermsMember] = useState<WorkspaceMemberRecord | null>(null);
  const [openMenuUid, setOpenMenuUid] = useState<string | null>(null);
  const [copiedAuthDomain, setCopiedAuthDomain] = useState<string | null>(null);
  const actionMenuRef = useRef<HTMLDivElement | null>(null);

  const currentBrowserHostname =
    typeof window !== 'undefined' && window.location?.hostname ? window.location.hostname : null;
  const authChecklistDomains = useMemo(
    () => buildRecommendedAuthorizedDomains(currentBrowserHostname),
    [currentBrowserHostname],
  );

  const handleCopyAuthDomain = async (domain: string) => {
    try {
      await navigator.clipboard.writeText(domain);
      setCopiedAuthDomain(domain);
      notify('success', `Đã sao chép tên miền "${domain}" để dán vào Authorized domains.`);
      window.setTimeout(() => {
        setCopiedAuthDomain((prev) => (prev === domain ? null : prev));
      }, 2000);
    } catch {
      notify('info', `Hãy sao chép thủ công tên miền: ${domain}`);
    }
  };

  useEffect(() => {
    if (!openMenuUid) return;
    const onPointerDown = (e: MouseEvent) => {
      if (actionMenuRef.current && !actionMenuRef.current.contains(e.target as Node)) {
        setOpenMenuUid(null);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenMenuUid(null);
    };
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [openMenuUid]);

  // Root Admin Effective Permission Preview
  const [previewMemberUid, setPreviewMemberUid] = useState<string>(
    v22Members[0]?.uid || '',
  );

  // Create Invitation Form (legacy link token flow kept for backward compatibility)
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

  const filteredMembers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return v22Members.filter((m) => {
      if (statusFilter !== 'ALL') {
        if (statusFilter === 'PENDING_ACTIVATION') {
          if (m.status !== 'PENDING_ACTIVATION' && m.status !== 'INVITED') return false;
        } else if (statusFilter === 'SUSPENDED') {
          if (m.status !== 'SUSPENDED' && m.status !== 'REVOKED') return false;
        } else if (m.status !== statusFilter) {
          return false;
        }
      }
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

      {/* 1. MEMBER MANAGEMENT — Centralized Account Table & 8-Action Menu */}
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
              aria-label="Lọc theo trạng thái"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="px-3 py-2 rounded-[7px] border border-[#DCE2F2] bg-white"
            >
              <option value="ALL">Tất cả trạng thái</option>
              <option value="ACTIVE">Hoạt động</option>
              <option value="PENDING_ACTIVATION">Chờ kích hoạt</option>
              <option value="SUSPENDED">Đã khóa</option>
              <option value="EXPIRED">Hết hạn</option>
            </select>
            <select
              aria-label="Lọc theo nhóm quyền"
              value={roleFilter}
              onChange={(e) => setRoleFilter(e.target.value)}
              className="px-3 py-2 rounded-[7px] border border-[#DCE2F2] bg-white"
            >
              <option value="ALL">Tất cả nhóm quyền</option>
              {ALL_ROLES.map((r) => (
                <option key={r} value={r}>
                  {IAM_ROLE_DEFINITIONS[r].nameVi}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => setShowCreateMemberModal(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[7px] bg-[#232B78] hover:bg-[#1B2260] text-white font-semibold cursor-pointer whitespace-nowrap"
            >
              <UserPlus className="w-3.5 h-3.5" />
              Thêm thành viên
            </button>
          </div>

          <div className="overflow-x-auto min-h-[260px]">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-[#E6EBF7] text-left text-[#64748B]">
                  <th className="py-2.5 pr-3 font-semibold">Thành viên</th>
                  <th className="py-2.5 px-3 font-semibold">Nhóm quyền</th>
                  <th className="py-2.5 px-3 font-semibold">Trạng thái</th>
                  <th className="py-2.5 px-3 font-semibold">Đăng nhập gần nhất</th>
                  <th className="py-2.5 pl-3 text-right font-semibold">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EEF1F9]">
                {filteredMembers.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-[#64748B]">
                      Không tìm thấy thành viên phù hợp bộ lọc hiện tại.
                    </td>
                  </tr>
                ) : (
                  filteredMembers.map((member) => {
                    const statusMeta =
                      MEMBER_STATUS_META[member.status] ?? MEMBER_STATUS_META.ACTIVE;
                    const isTargetRoot = member.roles.includes('ROOT_ADMIN');
                    const isLocked =
                      member.status === 'SUSPENDED' || member.status === 'REVOKED';
                    const isMenuOpen = openMenuUid === member.uid;
                    return (
                      <tr key={member.uid} className="hover:bg-[#F8FAFC]/70">
                        <td className="py-3 pr-3">
                          <p className="font-semibold text-[#232B78]">{member.displayName}</p>
                          <p className="font-mono text-[11px] text-[#64748B]">{member.email}</p>
                        </td>
                        <td className="py-3 px-3 font-medium text-[#1E293B]">
                          {formatMemberRoleGroupLabel(member)}
                        </td>
                        <td className="py-3 px-3">
                          <span
                            className={`inline-flex items-center gap-1.5 font-medium ${statusMeta.textClass}`}
                          >
                            <span
                              className={`w-2 h-2 rounded-full shrink-0 ${statusMeta.dotClass}`}
                              aria-hidden="true"
                            />
                            {statusMeta.label}
                          </span>
                        </td>
                        <td className="py-3 px-3 font-mono tabular-nums text-[#334155]">
                          {formatMemberLastLoginLabel(member.lastLoginAt)}
                        </td>
                        <td className="py-3 pl-3 text-right">
                          {isTargetRoot ? (
                            <button
                              type="button"
                              onClick={() => setDetailMember(member)}
                              className="px-2.5 py-1 rounded-md border border-[#DCE2F2] text-[#232B78] hover:bg-[#F7F9FC] font-medium cursor-pointer"
                            >
                              Xem
                            </button>
                          ) : (
                            <div
                              ref={isMenuOpen ? actionMenuRef : null}
                              className="relative inline-block text-left"
                            >
                              <button
                                type="button"
                                aria-label={`Thao tác với ${member.displayName}`}
                                aria-expanded={isMenuOpen}
                                aria-haspopup="menu"
                                onClick={() =>
                                  setOpenMenuUid((prev) =>
                                    prev === member.uid ? null : member.uid,
                                  )
                                }
                                className="p-1.5 rounded-md border border-transparent hover:border-[#DCE2F2] hover:bg-[#F7F9FC] text-[#475569] hover:text-[#232B78] cursor-pointer"
                              >
                                <MoreVertical className="w-4 h-4" />
                              </button>

                              {isMenuOpen && (
                                <div
                                  role="menu"
                                  aria-label={`Tùy chọn tài khoản ${member.displayName}`}
                                  className="absolute right-0 mt-1 w-64 rounded-lg border border-[#DCE2F2] bg-white shadow-lg py-1.5 z-40 text-xs"
                                >
                                  <button
                                    type="button"
                                    role="menuitem"
                                    onClick={() => {
                                      setOpenMenuUid(null);
                                      setDetailMember(member);
                                    }}
                                    className="w-full px-3 py-2 text-left text-[#1E293B] hover:bg-[#F7F9FC] flex items-center gap-2 cursor-pointer"
                                  >
                                    <Eye className="w-3.5 h-3.5 text-[#64748B]" />
                                    Xem thông tin tài khoản
                                  </button>
                                  <button
                                    type="button"
                                    role="menuitem"
                                    onClick={() => {
                                      setOpenMenuUid(null);
                                      setEditInfoMember(member);
                                    }}
                                    className="w-full px-3 py-2 text-left text-[#1E293B] hover:bg-[#F7F9FC] flex items-center gap-2 cursor-pointer"
                                  >
                                    <Edit3 className="w-3.5 h-3.5 text-[#64748B]" />
                                    Chỉnh sửa thông tin
                                  </button>
                                  <button
                                    type="button"
                                    role="menuitem"
                                    onClick={() => {
                                      setOpenMenuUid(null);
                                      setEditPermsMember(member);
                                    }}
                                    className="w-full px-3 py-2 text-left text-[#1E293B] hover:bg-[#F7F9FC] flex items-center gap-2 cursor-pointer"
                                  >
                                    <ShieldCheck className="w-3.5 h-3.5 text-[#1577AA]" />
                                    Chỉnh sửa quyền truy cập
                                  </button>
                                  <button
                                    type="button"
                                    role="menuitem"
                                    onClick={() => {
                                      setOpenMenuUid(null);
                                      setCopyPermsMember(member);
                                    }}
                                    className="w-full px-3 py-2 text-left text-[#1E293B] hover:bg-[#F7F9FC] flex items-center gap-2 cursor-pointer"
                                  >
                                    <Copy className="w-3.5 h-3.5 text-[#64748B]" />
                                    Sao chép bộ quyền từ thành viên khác
                                  </button>

                                  <div className="my-1 border-t border-[#EEF1F9]" />

                                  <button
                                    type="button"
                                    role="menuitem"
                                    onClick={() => {
                                      setOpenMenuUid(null);
                                      void resendMemberActivationLink(member.uid);
                                    }}
                                    className="w-full px-3 py-2 text-left text-[#1E293B] hover:bg-[#F7F9FC] flex items-center gap-2 cursor-pointer"
                                  >
                                    <Send className="w-3.5 h-3.5 text-[#1577AA]" />
                                    Gửi lại liên kết kích hoạt
                                  </button>
                                  <button
                                    type="button"
                                    role="menuitem"
                                    onClick={() => {
                                      setOpenMenuUid(null);
                                      void requireMemberPasswordReset(member.uid);
                                    }}
                                    className="w-full px-3 py-2 text-left text-[#1E293B] hover:bg-[#F7F9FC] flex items-center gap-2 cursor-pointer"
                                  >
                                    <KeyRound className="w-3.5 h-3.5 text-[#D97706]" />
                                    Yêu cầu đặt lại mật khẩu
                                  </button>
                                  <button
                                    type="button"
                                    role="menuitem"
                                    onClick={() => {
                                      setOpenMenuUid(null);
                                      void forceLogoutMemberAllDevices(member.uid);
                                    }}
                                    className="w-full px-3 py-2 text-left text-[#1E293B] hover:bg-[#F7F9FC] flex items-center gap-2 cursor-pointer"
                                  >
                                    <LogOut className="w-3.5 h-3.5 text-[#D97706]" />
                                    Đăng xuất khỏi tất cả thiết bị
                                  </button>

                                  <div className="my-1 border-t border-[#EEF1F9]" />

                                  <button
                                    type="button"
                                    role="menuitem"
                                    onClick={() => {
                                      setOpenMenuUid(null);
                                      void updateMemberGovernance({
                                        targetUid: member.uid,
                                        status: isLocked ? 'ACTIVE' : 'SUSPENDED',
                                        reason: isLocked
                                          ? 'Mở khóa tài khoản bởi Quản trị viên'
                                          : 'Khóa tài khoản bởi Quản trị viên',
                                      });
                                    }}
                                    className={`w-full px-3 py-2 text-left hover:bg-[#F7F9FC] flex items-center gap-2 cursor-pointer font-medium ${
                                      isLocked ? 'text-[#047857]' : 'text-[#BE123C]'
                                    }`}
                                  >
                                    {isLocked ? (
                                      <>
                                        <Unlock className="w-3.5 h-3.5" />
                                        Mở khóa tài khoản
                                      </>
                                    ) : (
                                      <>
                                        <Lock className="w-3.5 h-3.5" />
                                        Khóa tài khoản
                                      </>
                                    )}
                                  </button>
                                </div>
                              )}
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {showCreateMemberModal && (
            <CreateMemberModal
              entities={workspace.entities}
              onClose={() => setShowCreateMemberModal(false)}
              onCreate={createMemberAccount}
            />
          )}

          {detailMember && (
            <MemberDetailModal
              member={detailMember}
              entities={workspace.entities}
              onClose={() => setDetailMember(null)}
            />
          )}

          {editInfoMember && (
            <EditMemberInfoModal
              member={editInfoMember}
              entities={workspace.entities}
              onClose={() => setEditInfoMember(null)}
              onSave={(patch) =>
                updateMemberGovernance({
                  targetUid: editInfoMember.uid,
                  ...patch,
                })
              }
            />
          )}

          {editPermsMember && (
            <EditMemberPermissionsModal
              member={editPermsMember}
              onClose={() => setEditPermsMember(null)}
              onSave={(patch) =>
                updateMemberGovernance({
                  targetUid: editPermsMember.uid,
                  ...patch,
                })
              }
            />
          )}

          {copyPermsMember && (
            <CopyMemberPermissionsModal
              targetMember={copyPermsMember}
              allMembers={v22Members}
              onClose={() => setCopyPermsMember(null)}
              onCopy={(sourceUid) =>
                copyMemberPermissionsFromSource(copyPermsMember.uid, sourceUid)
              }
            />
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

          <div className="rounded-xl border border-[#DCE2F2] bg-white p-4 space-y-3 text-[#374151]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-semibold text-[#232B78] flex items-center gap-1.5">
                <Globe className="w-4 h-4 text-[#1577AA]" />
                Kiểm tra cấu hình xác thực Firebase &amp; Tên miền Production (Authorized domains)
              </p>
              <span className="text-[11px] text-[#64748B]">Chỉ đọc · Khớp cấu hình Production</span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
              <div className="rounded-lg border border-[#E6EBF7] bg-[#F7F9FC] px-3 py-2">
                <span className="block text-[11px] text-[#64748B]">Firebase Project ID</span>
                <code className="font-mono font-semibold text-[#232B78] break-all">
                  {FIREBASE_AUTH_RUNTIME_META.projectId}
                </code>
              </div>
              <div className="rounded-lg border border-[#E6EBF7] bg-[#F7F9FC] px-3 py-2">
                <span className="block text-[11px] text-[#64748B]">Firebase Auth Domain</span>
                <code className="font-mono font-semibold text-[#232B78] break-all">
                  {FIREBASE_AUTH_RUNTIME_META.authDomain}
                </code>
              </div>
              <div className="rounded-lg border border-[#E6EBF7] bg-[#F7F9FC] px-3 py-2">
                <span className="block text-[11px] text-[#64748B]">Tên miền đang truy cập</span>
                <code className="font-mono font-semibold text-[#232B78] break-all">
                  {currentBrowserHostname || '—'}
                </code>
              </div>
            </div>

            <div className="space-y-1.5">
              <p className="font-medium text-[#1E293B]">
                Danh sách tên miền bắt buộc có trong <strong>Authorized domains</strong> (Firebase coi{' '}
                <code className="font-mono text-[#232B78]">www.k-capital.vn</code> và{' '}
                <code className="font-mono text-[#232B78]">k-capital.vn</code> là 2 tên miền độc lập):
              </p>
              <div className="flex flex-wrap gap-2">
                {authChecklistDomains.map((domain) => {
                  const isOfficial = (OFFICIAL_PRODUCTION_HOSTNAMES as readonly string[]).includes(domain);
                  const isCopied = copiedAuthDomain === domain;
                  return (
                    <button
                      key={domain}
                      type="button"
                      onClick={() => void handleCopyAuthDomain(domain)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-[#DCE2F2] bg-[#F7F9FC] hover:bg-[#EEF1F9] text-[#232B78] font-mono text-[11px] font-semibold cursor-pointer"
                      title={`Sao chép ${domain}`}
                    >
                      <span>{domain}</span>
                      <span className="font-sans font-normal text-[10px] text-[#64748B]">
                        {isOfficial ? 'Production' : 'Hiện hành'}
                      </span>
                      {isCopied ? (
                        <Check className="w-3.5 h-3.5 text-[#059669]" />
                      ) : (
                        <Copy className="w-3.5 h-3.5 text-[#475569]" />
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            <ul className="list-disc pl-5 space-y-1 text-[11px] text-[#4B5563]">
              <li>
                <strong>Authorized domains</strong>: phải có đủ cả <code>www.k-capital.vn</code> và{' '}
                <code>k-capital.vn</code> để tránh lỗi <code>auth/unauthorized-domain</code> khi đăng nhập Google và{' '}
                <code>auth/unauthorized-continue-uri</code> khi gửi email kích hoạt nhân viên.
              </li>
              <li>
                <strong>Sign-in method</strong>: đảm bảo đã bật cả <strong>Google</strong> (cho Root Admin) và{' '}
                <strong>Email/Password</strong> (cho tài khoản nhân viên nội bộ).
              </li>
            </ul>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pt-1 border-t border-[#EEF1F9]">
              <a
                href={getFirebaseAuthorizedDomainsUrl(FIREBASE_AUTH_RUNTIME_META.projectId)}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-semibold text-[#1577AA] hover:text-[#232B78] underline underline-offset-2"
              >
                Firebase Console → Authorized domains
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
              <a
                href={getFirebaseSignInProvidersUrl(FIREBASE_AUTH_RUNTIME_META.projectId)}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-semibold text-[#1577AA] hover:text-[#232B78] underline underline-offset-2"
              >
                Firebase Console → Sign-in method
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
              <a
                href={getGoogleCloudCredentialsUrl(FIREBASE_AUTH_RUNTIME_META.projectId)}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-semibold text-[#1577AA] hover:text-[#232B78] underline underline-offset-2"
              >
                Google Cloud Console → Credentials
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>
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
