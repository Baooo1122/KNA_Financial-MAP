import React, { useMemo, useState } from 'react';
import {
  Check,
  Copy,
  KeyRound,
  Lock,
  ShieldCheck,
  UserPlus,
  X,
} from 'lucide-react';
import type { WorkspaceConfig } from '../domain/types.ts';
type Entity = WorkspaceConfig['entities'][number];
import {
  IAM_ROLE_DEFINITIONS,
  type IamRoleId,
  type MemberStatus,
  type WorkspaceMemberRecord,
} from '../domain/iamV22.ts';
import {
  buildCopiedPermissionsPatch,
  buildPermissionsFromTabMatrix,
  EMPLOYEE_ACTIVATION_CODE,
  extractTabMatrixFromMember,
  formatMemberLastLoginLabel,
  MEMBER_ROLE_TEMPLATES,
  TAB_ENTRY_MATRIX_ROWS,
  type MemberRoleTemplateId,
} from '../domain/centralizedAuth.ts';
import type { SidebarTabId } from '../domain/tabAccessControl.ts';

const ASSIGNABLE_ROLES: IamRoleId[] = [
  'EXECUTIVE',
  'FINANCE_MANAGER',
  'ACCOUNTANT',
  'FUND_MANAGER',
  'VIEWER',
];

export const MEMBER_STATUS_META: Record<
  MemberStatus,
  { label: string; dotClass: string; textClass: string }
> = {
  ACTIVE: {
    label: 'Hoạt động',
    dotClass: 'bg-[#10B981]',
    textClass: 'text-[#047857]',
  },
  PENDING_ACTIVATION: {
    label: 'Chờ kích hoạt',
    dotClass: 'bg-[#F59E0B]',
    textClass: 'text-[#B45309]',
  },
  INVITED: {
    label: 'Chờ kích hoạt',
    dotClass: 'bg-[#F59E0B]',
    textClass: 'text-[#B45309]',
  },
  PENDING: {
    label: 'Chờ duyệt',
    dotClass: 'bg-[#F59E0B]',
    textClass: 'text-[#B45309]',
  },
  SUSPENDED: {
    label: 'Đã khóa',
    dotClass: 'bg-[#E11D48]',
    textClass: 'text-[#BE123C]',
  },
  REVOKED: {
    label: 'Đã khóa',
    dotClass: 'bg-[#E11D48]',
    textClass: 'text-[#BE123C]',
  },
  EXPIRED: {
    label: 'Hết hạn',
    dotClass: 'bg-[#64748B]',
    textClass: 'text-[#475569]',
  },
  REJECTED: {
    label: 'Bị từ chối',
    dotClass: 'bg-[#DC2626]',
    textClass: 'text-[#991B1B]',
  },
};

export function formatMemberRoleGroupLabel(member: WorkspaceMemberRecord): string {
  if (member.roles.includes('ROOT_ADMIN')) return 'Root Admin';
  if (member.roles.includes('EXECUTIVE')) return 'CEO';
  if (member.roles.includes('FUND_MANAGER')) return 'Quản lý quỹ';
  if (member.roles.includes('FINANCE_MANAGER')) return 'Quản lý tài chính';
  if (member.roles.includes('ACCOUNTANT')) return 'Kế toán';
  if (member.title && member.title.trim()) return member.title.trim();
  if (member.department && member.department.trim()) return member.department.trim();
  return member.roles.map((r) => IAM_ROLE_DEFINITIONS[r]?.nameVi ?? r).join(', ');
}

interface TabAccessEntryMatrixProps {
  accessTabs: SidebarTabId[];
  entryTabs: SidebarTabId[];
  onChange: (next: { accessTabs: SidebarTabId[]; entryTabs: SidebarTabId[] }) => void;
  readOnly?: boolean;
}

export function TabAccessEntryMatrix({
  accessTabs,
  entryTabs,
  onChange,
  readOnly = false,
}: TabAccessEntryMatrixProps) {
  const accessSet = useMemo(() => new Set<SidebarTabId>(accessTabs), [accessTabs]);
  const entrySet = useMemo(() => new Set<SidebarTabId>(entryTabs), [entryTabs]);

  const toggleAccess = (tabId: SidebarTabId, checked: boolean) => {
    const nextAccess = new Set<SidebarTabId>(accessSet);
    const nextEntry = new Set<SidebarTabId>(entrySet);
    if (checked) {
      nextAccess.add(tabId);
    } else {
      nextAccess.delete(tabId);
      nextEntry.delete(tabId);
    }
    nextAccess.add('workspace');
    nextEntry.add('workspace');
    onChange({
      accessTabs: TAB_ENTRY_MATRIX_ROWS.map((r) => r.tabId).filter((id) => nextAccess.has(id)),
      entryTabs: TAB_ENTRY_MATRIX_ROWS.map((r) => r.tabId).filter((id) => nextEntry.has(id)),
    });
  };

  const toggleEntry = (tabId: SidebarTabId, checked: boolean) => {
    const nextAccess = new Set<SidebarTabId>(accessSet);
    const nextEntry = new Set<SidebarTabId>(entrySet);
    if (checked) {
      nextAccess.add(tabId);
      nextEntry.add(tabId);
    } else {
      nextEntry.delete(tabId);
    }
    nextAccess.add('workspace');
    nextEntry.add('workspace');
    onChange({
      accessTabs: TAB_ENTRY_MATRIX_ROWS.map((r) => r.tabId).filter((id) => nextAccess.has(id)),
      entryTabs: TAB_ENTRY_MATRIX_ROWS.map((r) => r.tabId).filter((id) => nextEntry.has(id)),
    });
  };

  return (
    <div className="rounded-lg border border-[#DCE2F2] overflow-hidden bg-white">
      <table className="w-full text-xs">
        <thead className="bg-[#F7F9FC] border-b border-[#E6EBF7] text-[#475569]">
          <tr>
            <th className="py-2.5 px-3 text-left font-semibold">Phân hệ</th>
            <th className="py-2.5 px-3 text-center font-semibold w-36">Cho phép truy cập</th>
            <th className="py-2.5 px-3 text-center font-semibold w-36">Cho phép nhập liệu</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-[#EEF1F9]">
          {TAB_ENTRY_MATRIX_ROWS.map((row) => {
            const hasAccess = row.alwaysUnlocked ? true : accessSet.has(row.tabId);
            const hasEntry = row.alwaysUnlocked ? true : entrySet.has(row.tabId);
            return (
              <tr key={row.tabId} className="hover:bg-[#F8FAFC]/70">
                <td className="py-2 px-3 font-medium text-[#1E293B]">
                  {row.labelVi}
                </td>
                <td className="py-2 px-3 text-center">
                  {row.adminLocked ? (
                    <span
                      className="inline-flex items-center justify-center text-[#D97706]"
                      title="Chỉ dành riêng cho Quản trị viên gốc"
                    >
                      <Lock className="w-3.5 h-3.5" aria-label="Khóa cố định" />
                    </span>
                  ) : (
                    <input
                      type="checkbox"
                      aria-label={`Cho phép truy cập ${row.labelVi}`}
                      checked={hasAccess}
                      disabled={readOnly || Boolean(row.alwaysUnlocked)}
                      onChange={(e) => toggleAccess(row.tabId, e.target.checked)}
                      className="w-4 h-4 rounded border-[#CBD5E1] text-[#232B78] focus:ring-[#1D95D1] cursor-pointer disabled:cursor-default disabled:opacity-60"
                    />
                  )}
                </td>
                <td className="py-2 px-3 text-center">
                  {row.adminLocked ? (
                    <span
                      className="inline-flex items-center justify-center text-[#D97706]"
                      title="Chỉ dành riêng cho Quản trị viên gốc"
                    >
                      <Lock className="w-3.5 h-3.5" aria-label="Khóa cố định" />
                    </span>
                  ) : !row.supportsEntry ? (
                    <span className="text-[#94A3B8] select-none" aria-label="Chỉ xem">
                      —
                    </span>
                  ) : (
                    <input
                      type="checkbox"
                      aria-label={`Cho phép nhập liệu ${row.labelVi}`}
                      checked={hasEntry}
                      disabled={readOnly || Boolean(row.alwaysUnlocked)}
                      onChange={(e) => toggleEntry(row.tabId, e.target.checked)}
                      className="w-4 h-4 rounded border-[#CBD5E1] text-[#1577AA] focus:ring-[#1D95D1] cursor-pointer disabled:cursor-default disabled:opacity-60"
                    />
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

interface CreateMemberModalProps {
  entities: Entity[];
  onClose: () => void;
  onCreate: (input: {
    displayName: string;
    email: string;
    department: string;
    title?: string;
    roles: IamRoleId[];
    entityScopes: string[];
    allEntitiesAllowed: boolean;
    accessTabs: SidebarTabId[];
    entryTabs: SidebarTabId[];
    canExportData?: boolean;
    mustChangePassword?: boolean;
    accessExpiresAt?: string | null;
    notes?: string;
  }) => Promise<{ ok: boolean; member?: WorkspaceMemberRecord; message: string }>;
}

export function CreateMemberModal({
  entities,
  onClose,
  onCreate,
}: CreateMemberModalProps) {
  const defaultTemplate = MEMBER_ROLE_TEMPLATES[0];
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [department, setDepartment] = useState('');
  const [title, setTitle] = useState('');
  const [templateId, setTemplateId] = useState<MemberRoleTemplateId>(defaultTemplate.id);
  const [roles, setRoles] = useState<IamRoleId[]>([...defaultTemplate.roles]);
  const [allEntitiesAllowed, setAllEntitiesAllowed] = useState(true);
  const [entityScopes, setEntityScopes] = useState<string[]>([]);
  const [mustChangePassword, setMustChangePassword] = useState(true);
  const [accessExpiresAt, setAccessExpiresAt] = useState('');
  const [notes, setNotes] = useState('');
  const [canExportData, setCanExportData] = useState(defaultTemplate.defaultCanExport);
  const [accessTabs, setAccessTabs] = useState<SidebarTabId[]>([
    ...defaultTemplate.defaultAccessTabs,
  ]);
  const [entryTabs, setEntryTabs] = useState<SidebarTabId[]>([
    ...defaultTemplate.defaultEntryTabs,
  ]);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleTemplateChange = (nextId: MemberRoleTemplateId) => {
    setTemplateId(nextId);
    const tpl = MEMBER_ROLE_TEMPLATES.find((t) => t.id === nextId);
    if (!tpl) return;
    setRoles([...tpl.roles]);
    setAccessTabs([...tpl.defaultAccessTabs]);
    setEntryTabs([...tpl.defaultEntryTabs]);
    setCanExportData(tpl.defaultCanExport);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setErrorMsg(null);
    if (!allEntitiesAllowed && entityScopes.length === 0) {
      setErrorMsg('Vui lòng chọn ít nhất 1 pháp nhân hoặc bật toàn hệ thống KNA Group.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await onCreate({
        displayName,
        email,
        department,
        title: title.trim() || undefined,
        roles,
        entityScopes: allEntitiesAllowed ? [] : entityScopes,
        allEntitiesAllowed,
        accessTabs,
        entryTabs,
        canExportData,
        mustChangePassword,
        accessExpiresAt: accessExpiresAt ? `${accessExpiresAt}T23:59:59.000Z` : null,
        notes: notes.trim() || undefined,
      });
      if (res.ok) {
        onClose();
      } else {
        setErrorMsg(res.message);
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-[#1A2060]/55 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <form
        onSubmit={(e) => void handleSubmit(e)}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-3xl max-h-[92vh] overflow-y-auto bg-white rounded-xl border border-[#DCE2F2] p-5 sm:p-6 space-y-5 shadow-xl"
      >
        <div className="flex items-start justify-between gap-3 border-b border-[#E6EBF7] pb-3">
          <div>
            <h3 className="font-editorial text-lg font-semibold text-[#232B78] flex items-center gap-2">
              <UserPlus className="w-4 h-4 text-[#1577AA]" />
              Thêm thành viên mới
            </h3>
            <p className="text-xs text-[#64748B] mt-0.5">
              Tạo tài khoản nhân viên trực tiếp qua Firebase Auth. Nhân viên đăng nhập bằng Gmail cá nhân và mật khẩu website độc lập.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="p-1.5 rounded-lg text-[#64748B] hover:bg-[#F1F5F9] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {errorMsg && (
          <div
            role="alert"
            className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-xs text-[#991B1B]"
          >
            {errorMsg}
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 text-xs">
          <label className="space-y-1">
            <span className="font-semibold text-[#1E293B]">
              Họ và tên <span className="text-[#DC2626]">*</span>
            </span>
            <input
              type="text"
              required
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="VD: Nguyễn Thị A"
              className="w-full px-3 py-2 rounded-lg border border-[#CBD5E1] bg-white focus:outline-none focus:border-[#1D95D1]"
            />
          </label>

          <label className="space-y-1">
            <span className="font-semibold text-[#1E293B]">
              Email đăng nhập <span className="text-[#DC2626]">*</span>
            </span>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="VD: nguyenthia@gmail.com"
              className="w-full px-3 py-2 rounded-lg border border-[#CBD5E1] bg-white font-mono focus:outline-none focus:border-[#1D95D1]"
            />
          </label>

          <label className="space-y-1">
            <span className="font-semibold text-[#1E293B]">
              Phòng ban <span className="text-[#DC2626]">*</span>
            </span>
            <input
              type="text"
              required
              value={department}
              onChange={(e) => setDepartment(e.target.value)}
              placeholder="VD: Hành chính"
              className="w-full px-3 py-2 rounded-lg border border-[#CBD5E1] bg-white focus:outline-none focus:border-[#1D95D1]"
            />
          </label>

          <label className="space-y-1">
            <span className="font-semibold text-[#1E293B]">Chức danh</span>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="VD: Nhân viên hành chính"
              className="w-full px-3 py-2 rounded-lg border border-[#CBD5E1] bg-white focus:outline-none focus:border-[#1D95D1]"
            />
          </label>

          <label className="space-y-1">
            <span className="font-semibold text-[#1E293B]">
              Nhóm quyền mẫu <span className="text-[#DC2626]">*</span>
            </span>
            <select
              value={templateId}
              onChange={(e) => handleTemplateChange(e.target.value as MemberRoleTemplateId)}
              className="w-full px-3 py-2 rounded-lg border border-[#CBD5E1] bg-white focus:outline-none focus:border-[#1D95D1]"
            >
              {MEMBER_ROLE_TEMPLATES.map((tpl) => (
                <option key={tpl.id} value={tpl.id}>
                  {tpl.labelVi}
                </option>
              ))}
            </select>
          </label>

          <label className="space-y-1">
            <span className="font-semibold text-[#1E293B]">Ngày hết hạn tài khoản</span>
            <input
              type="date"
              value={accessExpiresAt}
              onChange={(e) => setAccessExpiresAt(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-[#CBD5E1] bg-white font-mono focus:outline-none focus:border-[#1D95D1]"
            />
            <span className="text-[11px] text-[#64748B]">Để trống nếu không giới hạn thời gian.</span>
          </label>
        </div>

        {/* Phạm vi pháp nhân */}
        <div className="space-y-2 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-[#1E293B]">
              Phạm vi pháp nhân <span className="text-[#DC2626]">*</span>
            </span>
            <label className="inline-flex items-center gap-2 text-[#334155] cursor-pointer">
              <input
                type="checkbox"
                checked={allEntitiesAllowed}
                onChange={(e) => setAllEntitiesAllowed(e.target.checked)}
                className="w-4 h-4 rounded border-[#CBD5E1] text-[#232B78]"
              />
              Toàn hệ thống KNA Group
            </label>
          </div>
          {!allEntitiesAllowed && (
            <div className="flex flex-wrap gap-1.5">
              {entities.map((ent) => {
                const selected = entityScopes.includes(ent.id);
                return (
                  <button
                    key={ent.id}
                    type="button"
                    onClick={() =>
                      setEntityScopes((prev) =>
                        prev.includes(ent.id)
                          ? prev.filter((x) => x !== ent.id)
                          : [...prev, ent.id],
                      )
                    }
                    className={`px-2.5 py-1 rounded-md border text-xs cursor-pointer ${
                      selected
                        ? 'bg-[#232B78] text-white border-[#232B78]'
                        : 'bg-white text-[#334155] border-[#CBD5E1] hover:bg-[#F8FAFC]'
                    }`}
                  >
                    {ent.shortName}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Mật khẩu khởi tạo & Ghi chú nội bộ */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 text-xs">
          <div className="rounded-lg border border-[#DCE2F2] bg-[#F8FAFC] p-3 space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-[#1E293B] flex items-center gap-1.5">
                <KeyRound className="w-3.5 h-3.5 text-[#1577AA]" />
                Mật khẩu khởi tạo
              </span>
              <span className="text-[11px] font-medium text-[#1577AA]">Tự động thiết lập</span>
            </div>
            <p className="text-[11px] text-[#475569] leading-relaxed">
              Hệ thống tự tạo mật khẩu ngẫu nhiên bảo mật và gửi liên kết xác minh một lần tới Gmail của nhân viên (hoặc nhân viên nhập mã <code className="font-mono font-semibold text-[#232B78]">{EMPLOYEE_ACTIVATION_CODE}</code> để nhận lại liên kết).
            </p>
            <label className="inline-flex items-center gap-2 text-[#1E293B] cursor-pointer pt-0.5">
              <input
                type="checkbox"
                checked={mustChangePassword}
                onChange={(e) => setMustChangePassword(e.target.checked)}
                className="w-4 h-4 rounded border-[#CBD5E1] text-[#232B78]"
              />
              Yêu cầu đổi mật khẩu lần đầu (mặc định bật)
            </label>
          </div>

          <label className="space-y-1 flex flex-col">
            <span className="font-semibold text-[#1E293B]">Ghi chú nội bộ</span>
            <textarea
              rows={3}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="VD: Phụ trách quỹ chi chung"
              className="w-full flex-1 px-3 py-2 rounded-lg border border-[#CBD5E1] bg-white focus:outline-none focus:border-[#1D95D1]"
            />
          </label>
        </div>

        {/* Ma trận phân quyền 12 phân hệ */}
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[#232B78]">
              Phân quyền theo từng phân hệ (Truy cập × Nhập liệu)
            </span>
            <label className="inline-flex items-center gap-2 text-xs text-[#334155] cursor-pointer">
              <input
                type="checkbox"
                checked={canExportData}
                onChange={(e) => setCanExportData(e.target.checked)}
                className="w-4 h-4 rounded border-[#CBD5E1] text-[#232B78]"
              />
              Cho phép xuất dữ liệu (CSV / PDF)
            </label>
          </div>
          <TabAccessEntryMatrix
            accessTabs={accessTabs}
            entryTabs={entryTabs}
            onChange={({ accessTabs: nextA, entryTabs: nextE }) => {
              setAccessTabs(nextA);
              setEntryTabs(nextE);
            }}
          />
        </div>

        <div className="flex justify-end gap-2 pt-3 border-t border-[#E6EBF7]">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg border border-[#CBD5E1] text-xs font-medium text-[#334155] hover:bg-[#F8FAFC] cursor-pointer"
          >
            Hủy
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="px-4 py-2 rounded-lg bg-[#232B78] hover:bg-[#1B2260] text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
          >
            {submitting ? 'Đang tạo tài khoản...' : 'Tạo tài khoản'}
          </button>
        </div>
      </form>
    </div>
  );
}

interface MemberDetailModalProps {
  member: WorkspaceMemberRecord;
  entities: Entity[];
  onClose: () => void;
}

export function MemberDetailModal({ member, entities, onClose }: MemberDetailModalProps) {
  const statusMeta = MEMBER_STATUS_META[member.status] ?? MEMBER_STATUS_META.ACTIVE;
  const matrix = useMemo(() => extractTabMatrixFromMember(member), [member]);
  const entityScopeText = member.allEntitiesAllowed
    ? 'Toàn hệ thống KNA Group'
    : member.entityScopes
        .map((id) => entities.find((e) => e.id === id)?.shortName ?? id)
        .join(', ') || 'Chưa gán';

  return (
    <div
      className="fixed inset-0 z-50 bg-[#1A2060]/55 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl max-h-[90vh] overflow-y-auto bg-white rounded-xl border border-[#DCE2F2] p-5 sm:p-6 space-y-5 shadow-xl"
      >
        <div className="flex items-start justify-between gap-3 border-b border-[#E6EBF7] pb-3">
          <div>
            <h3 className="font-editorial text-lg font-semibold text-[#232B78]">
              Thông tin tài khoản: {member.displayName}
            </h3>
            <p className="font-mono text-xs text-[#64748B] mt-0.5">{member.email}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="p-1.5 rounded-lg text-[#64748B] hover:bg-[#F1F5F9] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div className="rounded-lg border border-[#E6EBF7] bg-[#F8FAFC] p-3 space-y-1">
            <span className="text-[#64748B]">Nhóm quyền &amp; Vai trò</span>
            <p className="font-semibold text-[#232B78]">{formatMemberRoleGroupLabel(member)}</p>
          </div>
          <div className="rounded-lg border border-[#E6EBF7] bg-[#F8FAFC] p-3 space-y-1">
            <span className="text-[#64748B]">Trạng thái tài khoản</span>
            <p className={`font-semibold inline-flex items-center gap-1.5 ${statusMeta.textClass}`}>
              <span className={`w-2 h-2 rounded-full ${statusMeta.dotClass}`} />
              {statusMeta.label}
            </p>
          </div>
          <div className="rounded-lg border border-[#E6EBF7] bg-[#F8FAFC] p-3 space-y-1">
            <span className="text-[#64748B]">Phương thức đăng nhập</span>
            <p className="font-semibold text-[#1E293B]">
              {member.authProvider === 'password'
                ? 'Email & mật khẩu website'
                : 'Google Sign-in'}
            </p>
          </div>
          <div className="rounded-lg border border-[#E6EBF7] bg-[#F8FAFC] p-3 space-y-1">
            <span className="text-[#64748B]">Đăng nhập gần nhất</span>
            <p className="font-semibold font-mono tabular-nums text-[#1E293B]">
              {formatMemberLastLoginLabel(member.lastLoginAt)}
            </p>
          </div>
          <div className="rounded-lg border border-[#E6EBF7] bg-[#F8FAFC] p-3 space-y-1">
            <span className="text-[#64748B]">Phòng ban / Chức danh</span>
            <p className="font-medium text-[#1E293B]">
              {member.department || 'KNA Group'} · {member.title || 'Thành viên'}
            </p>
          </div>
          <div className="rounded-lg border border-[#E6EBF7] bg-[#F8FAFC] p-3 space-y-1">
            <span className="text-[#64748B]">Phạm vi pháp nhân</span>
            <p className="font-medium text-[#1E293B]">{entityScopeText}</p>
          </div>
          <div className="rounded-lg border border-[#E6EBF7] bg-[#F8FAFC] p-3 space-y-1">
            <span className="text-[#64748B]">Ngày hết hạn tài khoản</span>
            <p className="font-medium font-mono tabular-nums text-[#1E293B]">
              {member.accessExpiresAt
                ? new Date(member.accessExpiresAt).toLocaleDateString('vi-VN')
                : 'Không giới hạn'}
            </p>
          </div>
          <div className="rounded-lg border border-[#E6EBF7] bg-[#F8FAFC] p-3 space-y-1">
            <span className="text-[#64748B]">Xuất dữ liệu &amp; Đổi mật khẩu</span>
            <p className="font-medium text-[#1E293B]">
              Xuất: {member.canExportData ? 'Có' : 'Không'} · Đổi MK lần đầu:{' '}
              {member.mustChangePassword ? 'Bắt buộc' : 'Không'}
            </p>
          </div>
        </div>

        {member.notes && (
          <div className="rounded-lg border border-[#E6EBF7] bg-[#F8FAFC] p-3 text-xs space-y-1">
            <span className="text-[#64748B]">Ghi chú nội bộ</span>
            <p className="text-[#1E293B]">{member.notes}</p>
          </div>
        )}

        <div className="space-y-2">
          <span className="text-xs font-semibold text-[#232B78]">
            Ma trận quyền truy cập hiện hành
          </span>
          <TabAccessEntryMatrix
            accessTabs={matrix.accessTabs}
            entryTabs={matrix.entryTabs}
            onChange={() => {}}
            readOnly
          />
        </div>

        <div className="flex justify-end pt-2 border-t border-[#E6EBF7]">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg bg-[#232B78] text-white text-xs font-semibold cursor-pointer"
          >
            Đóng
          </button>
        </div>
      </div>
    </div>
  );
}

interface EditMemberInfoModalProps {
  member: WorkspaceMemberRecord;
  entities: Entity[];
  onClose: () => void;
  onSave: (patch: {
    displayName: string;
    department: string;
    title: string;
    allEntitiesAllowed: boolean;
    entityScopes: string[];
    accessExpiresAt: string | null;
    notes: string;
    approvalLimitVnd: number | null;
    reason: string;
  }) => Promise<{ ok: boolean; message: string }>;
}

export function EditMemberInfoModal({
  member,
  entities,
  onClose,
  onSave,
}: EditMemberInfoModalProps) {
  const [displayName, setDisplayName] = useState(member.displayName);
  const [department, setDepartment] = useState(member.department || '');
  const [title, setTitle] = useState(member.title || '');
  const [allEntitiesAllowed, setAllEntitiesAllowed] = useState(member.allEntitiesAllowed);
  const [entityScopes, setEntityScopes] = useState<string[]>([...member.entityScopes]);
  const [accessExpiresAt, setAccessExpiresAt] = useState(
    member.accessExpiresAt ? member.accessExpiresAt.slice(0, 10) : '',
  );
  const [notes, setNotes] = useState(member.notes || '');
  const [limitStr, setLimitStr] = useState(
    member.approvalLimitVnd ? String(member.approvalLimitVnd) : '',
  );
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    try {
      const limitNum = limitStr.trim() ? Number(limitStr.replace(/[^\d]/g, '')) : null;
      const res = await onSave({
        displayName: displayName.trim(),
        department: department.trim(),
        title: title.trim(),
        allEntitiesAllowed,
        entityScopes: allEntitiesAllowed ? [] : entityScopes,
        accessExpiresAt: accessExpiresAt ? `${accessExpiresAt}T23:59:59.000Z` : null,
        notes: notes.trim(),
        approvalLimitVnd: limitNum && Number.isFinite(limitNum) ? limitNum : null,
        reason: reason.trim() || 'Cập nhật thông tin tài khoản thành viên',
      });
      if (res.ok) onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-[#1A2060]/55 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <form
        onSubmit={(e) => void handleSubmit(e)}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-xl max-h-[90vh] overflow-y-auto bg-white rounded-xl border border-[#DCE2F2] p-5 sm:p-6 space-y-4 shadow-xl text-xs"
      >
        <div className="flex items-start justify-between gap-3 border-b border-[#E6EBF7] pb-3">
          <div>
            <h3 className="font-editorial text-lg font-semibold text-[#232B78]">
              Chỉnh sửa thông tin: {member.displayName}
            </h3>
            <p className="font-mono text-[11px] text-[#64748B] mt-0.5">{member.email}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="p-1.5 rounded-lg text-[#64748B] hover:bg-[#F1F5F9] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="space-y-1">
            <span className="font-semibold text-[#1E293B]">Họ và tên</span>
            <input
              type="text"
              required
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-[#CBD5E1]"
            />
          </label>
          <label className="space-y-1">
            <span className="font-semibold text-[#1E293B]">Phòng ban</span>
            <input
              type="text"
              required
              value={department}
              onChange={(e) => setDepartment(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-[#CBD5E1]"
            />
          </label>
          <label className="space-y-1">
            <span className="font-semibold text-[#1E293B]">Chức danh</span>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-[#CBD5E1]"
            />
          </label>
          <label className="space-y-1">
            <span className="font-semibold text-[#1E293B]">Ngày hết hạn tài khoản</span>
            <input
              type="date"
              value={accessExpiresAt}
              onChange={(e) => setAccessExpiresAt(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-[#CBD5E1] font-mono"
            />
          </label>
        </div>

        <div className="space-y-2">
          <label className="inline-flex items-center gap-2 font-medium text-[#1E293B] cursor-pointer">
            <input
              type="checkbox"
              checked={allEntitiesAllowed}
              onChange={(e) => setAllEntitiesAllowed(e.target.checked)}
              className="w-4 h-4 rounded border-[#CBD5E1] text-[#232B78]"
            />
            Cho phép truy cập tất cả pháp nhân KNA Group
          </label>
          {!allEntitiesAllowed && (
            <div className="flex flex-wrap gap-1.5">
              {entities.map((ent) => {
                const selected = entityScopes.includes(ent.id);
                return (
                  <button
                    key={ent.id}
                    type="button"
                    onClick={() =>
                      setEntityScopes((prev) =>
                        prev.includes(ent.id)
                          ? prev.filter((x) => x !== ent.id)
                          : [...prev, ent.id],
                      )
                    }
                    className={`px-2.5 py-1 rounded-md border text-xs cursor-pointer ${
                      selected
                        ? 'bg-[#232B78] text-white border-[#232B78]'
                        : 'bg-white text-[#334155] border-[#CBD5E1]'
                    }`}
                  >
                    {ent.shortName}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <label className="block space-y-1">
          <span className="font-semibold text-[#1E293B]">Hạn mức phê duyệt tài chính cá nhân (VND)</span>
          <input
            type="text"
            value={limitStr}
            onChange={(e) => setLimitStr(e.target.value)}
            placeholder="Để trống nếu áp dụng chính sách chung"
            className="w-full px-3 py-2 rounded-lg border border-[#CBD5E1] font-mono"
          />
        </label>

        <label className="block space-y-1">
          <span className="font-semibold text-[#1E293B]">Ghi chú nội bộ</span>
          <textarea
            rows={2}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            className="w-full px-3 py-2 rounded-lg border border-[#CBD5E1]"
          />
        </label>

        <label className="block space-y-1">
          <span className="font-semibold text-[#1E293B]">Lý do cập nhật (ghi Audit Log)</span>
          <input
            type="text"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="VD: Chuyển phòng ban hoặc gia hạn tài khoản"
            className="w-full px-3 py-2 rounded-lg border border-[#CBD5E1]"
          />
        </label>

        <div className="flex justify-end gap-2 pt-3 border-t border-[#E6EBF7]">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg border border-[#CBD5E1] text-[#334155] cursor-pointer"
          >
            Hủy
          </button>
          <button
            type="submit"
            disabled={saving}
            className="px-4 py-2 rounded-lg bg-[#232B78] text-white font-semibold disabled:opacity-50 cursor-pointer"
          >
            {saving ? 'Đang lưu...' : 'Lưu thông tin'}
          </button>
        </div>
      </form>
    </div>
  );
}

interface EditMemberPermissionsModalProps {
  member: WorkspaceMemberRecord;
  onClose: () => void;
  onSave: (patch: {
    roles: IamRoleId[];
    allowedTabs: SidebarTabId[];
    editableTabs: SidebarTabId[];
    allowedModules: WorkspaceMemberRecord['allowedModules'];
    explicitAllows: WorkspaceMemberRecord['explicitAllows'];
    explicitDenies: WorkspaceMemberRecord['explicitDenies'];
    canExportData: boolean;
    reason: string;
  }) => Promise<{ ok: boolean; message: string }>;
}

export function EditMemberPermissionsModal({
  member,
  onClose,
  onSave,
}: EditMemberPermissionsModalProps) {
  const initialMatrix = useMemo(() => extractTabMatrixFromMember(member), [member]);
  const [roles, setRoles] = useState<IamRoleId[]>(
    member.roles.filter((r) => r !== 'ROOT_ADMIN' && r !== 'ADMINISTRATOR').length > 0
      ? member.roles.filter((r) => r !== 'ROOT_ADMIN' && r !== 'ADMINISTRATOR')
      : ['VIEWER'],
  );
  const [accessTabs, setAccessTabs] = useState<SidebarTabId[]>(initialMatrix.accessTabs);
  const [entryTabs, setEntryTabs] = useState<SidebarTabId[]>(initialMatrix.entryTabs);
  const [canExportData, setCanExportData] = useState(member.canExportData);
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);

  const applyTemplate = (templateId: MemberRoleTemplateId) => {
    const tpl = MEMBER_ROLE_TEMPLATES.find((t) => t.id === templateId);
    if (!tpl) return;
    setRoles([...tpl.roles]);
    setAccessTabs([...tpl.defaultAccessTabs]);
    setEntryTabs([...tpl.defaultEntryTabs]);
    setCanExportData(tpl.defaultCanExport);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    try {
      const built = buildPermissionsFromTabMatrix({
        roles,
        accessTabs,
        entryTabs,
        canExportData,
        allowAdminTab: false,
      });
      const res = await onSave({
        roles,
        ...built,
        reason: reason.trim() || 'Cập nhật ma trận quyền truy cập & nhập liệu',
      });
      if (res.ok) onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-[#1A2060]/55 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <form
        onSubmit={(e) => void handleSubmit(e)}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl max-h-[92vh] overflow-y-auto bg-white rounded-xl border border-[#DCE2F2] p-5 sm:p-6 space-y-4 shadow-xl text-xs"
      >
        <div className="flex items-start justify-between gap-3 border-b border-[#E6EBF7] pb-3">
          <div>
            <h3 className="font-editorial text-lg font-semibold text-[#232B78] flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-[#1577AA]" />
              Chỉnh sửa quyền truy cập: {member.displayName}
            </h3>
            <p className="font-mono text-[11px] text-[#64748B] mt-0.5">
              {member.email} · Quyền được đồng bộ giữa giao diện và Firestore Rules
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="p-1.5 rounded-lg text-[#64748B] hover:bg-[#F1F5F9] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="space-y-1">
            <span className="font-semibold text-[#1E293B]">Áp dụng nhanh nhóm quyền mẫu</span>
            <select
              defaultValue=""
              onChange={(e) => {
                if (e.target.value) applyTemplate(e.target.value as MemberRoleTemplateId);
              }}
              className="w-full px-3 py-2 rounded-lg border border-[#CBD5E1] bg-white"
            >
              <option value="">-- Giữ tùy chỉnh hiện tại --</option>
              {MEMBER_ROLE_TEMPLATES.map((tpl) => (
                <option key={tpl.id} value={tpl.id}>
                  {tpl.labelVi}
                </option>
              ))}
            </select>
          </label>

          <div className="space-y-1">
            <span className="font-semibold text-[#1E293B]">Vai trò cơ sở</span>
            <div className="flex flex-wrap gap-1.5 pt-0.5">
              {ASSIGNABLE_ROLES.map((r) => {
                const active = roles.includes(r);
                return (
                  <button
                    key={r}
                    type="button"
                    onClick={() =>
                      setRoles((prev) =>
                        prev.includes(r)
                          ? prev.length > 1
                            ? prev.filter((item) => item !== r)
                            : prev
                          : [...prev, r],
                      )
                    }
                    className={`px-2 py-1 rounded border text-[11px] font-medium cursor-pointer ${
                      active
                        ? 'bg-[#232B78] text-white border-[#232B78]'
                        : 'bg-white text-[#334155] border-[#CBD5E1]'
                    }`}
                  >
                    {IAM_ROLE_DEFINITIONS[r].nameVi}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        <TabAccessEntryMatrix
          accessTabs={accessTabs}
          entryTabs={entryTabs}
          onChange={({ accessTabs: nextA, entryTabs: nextE }) => {
            setAccessTabs(nextA);
            setEntryTabs(nextE);
          }}
        />

        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="inline-flex items-center gap-2 text-[#1E293B] cursor-pointer">
            <input
              type="checkbox"
              checked={canExportData}
              onChange={(e) => setCanExportData(e.target.checked)}
              className="w-4 h-4 rounded border-[#CBD5E1] text-[#232B78]"
            />
            Cho phép xuất dữ liệu (CSV / PDF)
          </label>
        </div>

        <label className="block space-y-1">
          <span className="font-semibold text-[#1E293B]">Lý do điều chỉnh (ghi Audit Log)</span>
          <input
            type="text"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="VD: Bổ sung quyền nhập liệu Quỹ chung"
            className="w-full px-3 py-2 rounded-lg border border-[#CBD5E1]"
          />
        </label>

        <div className="flex justify-end gap-2 pt-3 border-t border-[#E6EBF7]">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg border border-[#CBD5E1] text-[#334155] cursor-pointer"
          >
            Hủy
          </button>
          <button
            type="submit"
            disabled={saving}
            className="px-4 py-2 rounded-lg bg-[#232B78] text-white font-semibold disabled:opacity-50 cursor-pointer"
          >
            {saving ? 'Đang lưu...' : 'Lưu quyền truy cập'}
          </button>
        </div>
      </form>
    </div>
  );
}

interface CopyMemberPermissionsModalProps {
  targetMember: WorkspaceMemberRecord;
  allMembers: WorkspaceMemberRecord[];
  onClose: () => void;
  onCopy: (sourceUid: string) => Promise<{ ok: boolean; message: string }>;
}

export function CopyMemberPermissionsModal({
  targetMember,
  allMembers,
  onClose,
  onCopy,
}: CopyMemberPermissionsModalProps) {
  const candidates = useMemo(
    () => allMembers.filter((m) => m.uid !== targetMember.uid),
    [allMembers, targetMember.uid],
  );
  const [sourceUid, setSourceUid] = useState(candidates[0]?.uid ?? '');
  const [submitting, setSubmitting] = useState(false);

  const selectedSource = candidates.find((c) => c.uid === sourceUid) ?? null;
  const previewPatch = useMemo(
    () => (selectedSource ? buildCopiedPermissionsPatch(selectedSource) : null),
    [selectedSource],
  );

  const handleConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sourceUid || submitting) return;
    setSubmitting(true);
    try {
      const res = await onCopy(sourceUid);
      if (res.ok) onClose();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-[#1A2060]/55 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <form
        onSubmit={(e) => void handleConfirm(e)}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg bg-white rounded-xl border border-[#DCE2F2] p-5 sm:p-6 space-y-4 shadow-xl text-xs"
      >
        <div className="flex items-start justify-between gap-3 border-b border-[#E6EBF7] pb-3">
          <div>
            <h3 className="font-editorial text-lg font-semibold text-[#232B78] flex items-center gap-2">
              <Copy className="w-4 h-4 text-[#1577AA]" />
              Sao chép bộ quyền cho {targetMember.displayName}
            </h3>
            <p className="text-[#64748B] mt-0.5">
              Chọn thành viên mẫu để sao chép ma trận truy cập &amp; nhập liệu. Quyền Root Admin / Quản trị hệ thống luôn được tự động loại trừ để chống leo thang đặc quyền.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="p-1.5 rounded-lg text-[#64748B] hover:bg-[#F1F5F9] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <label className="block space-y-1.5">
          <span className="font-semibold text-[#1E293B]">Sao chép từ thành viên</span>
          <select
            value={sourceUid}
            onChange={(e) => setSourceUid(e.target.value)}
            className="w-full px-3 py-2 rounded-lg border border-[#CBD5E1] bg-white"
          >
            {candidates.map((c) => (
              <option key={c.uid} value={c.uid}>
                {c.displayName} ({formatMemberRoleGroupLabel(c)}) — {c.email}
              </option>
            ))}
          </select>
        </label>

        {previewPatch && (
          <div className="rounded-lg border border-[#DCE2F2] bg-[#F8FAFC] p-3.5 space-y-2">
            <p className="font-semibold text-[#232B78]">Xem trước bộ quyền sẽ áp dụng:</p>
            <div className="flex flex-wrap gap-1.5">
              {(previewPatch.allowedTabs ?? []).map((tabId) => {
                const row = TAB_ENTRY_MATRIX_ROWS.find((r) => r.tabId === tabId);
                const canEdit = (previewPatch.editableTabs ?? []).includes(tabId);
                return (
                  <span
                    key={tabId}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-[#CBD5E1] bg-white text-[11px] text-[#1E293B]"
                  >
                    <Check className="w-3 h-3 text-[#059669]" />
                    {row?.labelVi ?? tabId}
                    {canEdit && row?.supportsEntry ? ' (Nhập liệu)' : ''}
                  </span>
                );
              })}
            </div>
          </div>
        )}

        <div className="flex justify-end gap-2 pt-3 border-t border-[#E6EBF7]">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg border border-[#CBD5E1] text-[#334155] cursor-pointer"
          >
            Hủy
          </button>
          <button
            type="submit"
            disabled={!sourceUid || submitting}
            className="px-4 py-2 rounded-lg bg-[#232B78] text-white font-semibold disabled:opacity-50 cursor-pointer"
          >
            {submitting ? 'Đang sao chép...' : 'Áp dụng bộ quyền'}
          </button>
        </div>
      </form>
    </div>
  );
}
