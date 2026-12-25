import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  KeyRound,
  Send,
  ShieldAlert,
  UserCheck,
} from 'lucide-react';
import { useFinance } from '../context/FinanceContext.tsx';
import {
  IAM_ROLE_DEFINITIONS,
  ROOT_ADMIN_EMAIL,
  type IamRoleId,
} from '../domain/iamV22.ts';

const REQUESTABLE_ROLES: IamRoleId[] = [
  'VIEWER',
  'ACCOUNTANT',
  'FUND_MANAGER',
  'FINANCE_MANAGER',
  'EXECUTIVE',
];

const STATUS_BADGE: Record<string, { label: string; cls: string }> = {
  PENDING: { label: 'Đang chờ duyệt', cls: 'bg-[#FFFBEB] text-[#B45309] border-[#FDE68A]' },
  APPROVED: { label: 'Đã phê duyệt', cls: 'bg-[#ECFDF5] text-[#047857] border-[#A7F3D0]' },
  REJECTED: { label: 'Bị từ chối', cls: 'bg-[#FEF2F2] text-[#B91C1C] border-[#FECACA]' },
  NEED_MORE_INFORMATION: { label: 'Cần bổ sung thông tin', cls: 'bg-[#EDF7FD] text-[#1577AA] border-[#BAE6FD]' },
  CANCELLED: { label: 'Đã hủy', cls: 'bg-[#F3F4F6] text-[#6B7280] border-[#D1D5DB]' },
};

interface AccessRequestGateProps {
  pendingInvite?: { invitationId: string; rawToken: string } | null;
  onClearPendingInvite?: () => void;
}

export function AccessRequestGate({
  pendingInvite,
  onClearPendingInvite,
}: AccessRequestGateProps) {
  const {
    liveAuthEmail,
    liveAuthUid,
    liveAuthDisplayName,
    accessDeniedReason,
    workspace,
    v22AccessRequests,
    submitAccessRequest,
    acceptMemberInvitation,
    signOutGoogle,
    setMode,
  } = useFinance();

  const [showRequestForm, setShowRequestForm] = useState(false);
  const [fullName, setFullName] = useState(liveAuthDisplayName || '');
  const [department, setDepartment] = useState('');
  const [title, setTitle] = useState('');
  const [requestedRole, setRequestedRole] = useState<IamRoleId>('VIEWER');
  const [requestedEntities, setRequestedEntities] = useState<string[]>([]);
  const [reason, setReason] = useState('');
  const [managerNote, setManagerNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [acceptingInvite, setAcceptingInvite] = useState(false);
  const [feedbackMsg, setFeedbackMsg] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);

  const myRequests = useMemo(
    () =>
      v22AccessRequests.filter(
        (r) =>
          (liveAuthUid && r.requesterUid === liveAuthUid) ||
          (liveAuthEmail && r.verifiedEmail.toLowerCase() === liveAuthEmail.toLowerCase()),
      ),
    [v22AccessRequests, liveAuthUid, liveAuthEmail],
  );

  const availableEntities =
    workspace.entities.length > 0
      ? workspace.entities
      : [
          { id: 'kna-holding', shortName: 'KNA Group' },
          { id: 'k-law', shortName: 'K-Law' },
          { id: 'k-tax', shortName: 'K-Tax' },
          { id: 'k-capital', shortName: 'K-Capital' },
          { id: 'k-tech', shortName: 'K-Tech' },
        ];

  const toggleEntity = (id: string) => {
    setRequestedEntities((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const handleSubmitRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setFeedbackMsg(null);
    try {
      const res = await submitAccessRequest({
        fullName: fullName.trim() || liveAuthDisplayName || liveAuthEmail || 'Nhân sự KNA',
        department: department.trim() || 'KNA Group',
        title: title.trim() || 'Chuyên viên',
        requestedRole,
        requestedEntities,
        reason,
        managerNote,
      });
      if (res.ok) {
        setFeedbackMsg({ tone: 'ok', text: res.message });
        setShowRequestForm(false);
        setReason('');
      } else {
        setFeedbackMsg({ tone: 'err', text: res.message });
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleAcceptInvite = async () => {
    if (!pendingInvite) return;
    setAcceptingInvite(true);
    setFeedbackMsg(null);
    try {
      const res = await acceptMemberInvitation(pendingInvite);
      if (res.ok) {
        setFeedbackMsg({
          tone: 'ok',
          text: 'Lời mời đã được xác thực và kích hoạt! Vui lòng tải lại hoặc chờ vài giây để phiên truy cập cập nhật.',
        });
        onClearPendingInvite?.();
      } else {
        setFeedbackMsg({ tone: 'err', text: res.message });
      }
    } finally {
      setAcceptingInvite(false);
    }
  };

  return (
    <div className="max-w-2xl mx-auto mt-6 bg-white rounded-xl border border-[#DCE2F2] p-6 sm:p-8 space-y-6">
      <div className="text-center space-y-3">
        <div className="w-12 h-12 rounded-full bg-[#FEF2F2] text-[#DC2626] flex items-center justify-center mx-auto">
          <ShieldAlert className="w-6 h-6" />
        </div>
        <h1 className="font-editorial text-2xl font-semibold text-[#232B78]">
          Bạn chưa được cấp quyền truy cập KNA Finance Hub.
        </h1>
        {liveAuthEmail && (
          <p className="text-xs font-mono text-[#4B5563]">
            Tài khoản Google đang đăng nhập: <strong>{liveAuthEmail}</strong>
          </p>
        )}
        {accessDeniedReason && (
          <p className="text-sm text-[#4B5563] leading-relaxed max-w-xl mx-auto">
            {accessDeniedReason}
          </p>
        )}
      </div>

      {/* Thẻ chấp nhận lời mời nếu người dùng mở liên kết ?invite=...&inviteId=... */}
      {pendingInvite && (
        <div className="rounded-xl border border-[#1577AA]/35 bg-[#EDF7FD] p-4 space-y-3">
          <div className="flex items-start gap-3">
            <KeyRound className="w-5 h-5 text-[#1577AA] shrink-0 mt-0.5" />
            <div className="space-y-1 flex-1">
              <h2 className="text-sm font-semibold text-[#232B78]">
                Phát hiện liên kết lời mời thành viên KNA Finance Hub
              </h2>
              <p className="text-xs text-[#374151]">
                Mã lời mời: <span className="font-mono">{pendingInvite.invitationId}</span> · Hệ thống sẽ xác thực mã token một lần và đối chiếu đúng địa chỉ email đã đăng nhập.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={acceptingInvite}
              onClick={() => void handleAcceptInvite()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-[7px] bg-[#1577AA] hover:bg-[#0F5E88] text-white text-xs font-semibold disabled:opacity-60 cursor-pointer"
            >
              <UserCheck className="w-4 h-4" />
              {acceptingInvite ? 'Đang xác thực lời mời...' : 'Xác nhận và kích hoạt lời mời'}
            </button>
          </div>
        </div>
      )}

      {feedbackMsg && (
        <div
          className={`rounded-lg border px-4 py-3 text-xs font-medium ${
            feedbackMsg.tone === 'ok'
              ? 'bg-[#ECFDF5] border-[#A7F3D0] text-[#047857]'
              : 'bg-[#FEF2F2] border-[#FECACA] text-[#B91C1C]'
          }`}
        >
          {feedbackMsg.text}
        </div>
      )}

      {/* Trạng thái yêu cầu truy cập trước đây của chính người dùng */}
      {myRequests.length > 0 && (
        <div className="rounded-xl border border-[#DCE2F2] bg-[#F7F9FC] p-4 space-y-2.5">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#232B78]">
            <Clock className="w-4 h-4 text-[#1577AA]" />
            Lịch sử yêu cầu quyền truy cập của bạn ({myRequests.length})
          </div>
          <div className="space-y-2">
            {myRequests.map((reqItem) => {
              const badge = STATUS_BADGE[reqItem.status] ?? STATUS_BADGE.PENDING;
              return (
                <div
                  key={reqItem.id}
                  className="bg-white rounded-lg border border-[#E6EBF7] p-3 text-xs space-y-1"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono font-semibold text-[#232B78]">
                      {reqItem.displayCode} · {IAM_ROLE_DEFINITIONS[reqItem.requestedRole]?.nameVi}
                    </span>
                    <span className={`px-2 py-0.5 rounded border text-[11px] font-medium ${badge.cls}`}>
                      {badge.label}
                    </span>
                  </div>
                  <p className="text-[#4B5563]">{reqItem.reason}</p>
                  {(reqItem.rejectionReason || reqItem.moreInfoNote) && (
                    <p className="text-[11px] text-[#232B78] bg-[#F7F9FC] px-2.5 py-1.5 rounded">
                      Phản hồi từ Quản trị viên: {reqItem.rejectionReason || reqItem.moreInfoNote}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Form gửi yêu cầu quyền truy cập */}
      {!showRequestForm ? (
        <div className="flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            onClick={() => setShowRequestForm(true)}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-[7px] bg-[#1577AA] hover:bg-[#0F5E88] text-white text-xs font-semibold cursor-pointer"
          >
            <Send className="w-3.5 h-3.5" />
            Yêu cầu quyền truy cập
          </button>
          <button
            type="button"
            onClick={() => void signOutGoogle()}
            className="px-4 py-2.5 rounded-[7px] bg-[#232B78] hover:bg-[#2D3791] text-white text-xs font-medium cursor-pointer"
          >
            Đổi tài khoản Google
          </button>
          <button
            type="button"
            onClick={() => setMode('demo')}
            className="px-4 py-2.5 rounded-[7px] border border-[#DCE2F2] text-xs font-medium text-[#4B5563] hover:bg-[#F7F9FC] cursor-pointer"
          >
            Chuyển sang Dữ liệu mẫu
          </button>
        </div>
      ) : (
        <form
          onSubmit={(e) => void handleSubmitRequest(e)}
          className="rounded-xl border border-[#DCE2F2] bg-[#F7F9FC] p-5 space-y-4 text-xs"
        >
          <div className="flex items-center justify-between gap-2 border-b border-[#DCE2F2] pb-2.5">
            <h2 className="text-sm font-semibold text-[#232B78]">
              Biểu mẫu yêu cầu cấp quyền KNA Finance Hub
            </h2>
            <button
              type="button"
              onClick={() => setShowRequestForm(false)}
              className="text-[#6B7280] hover:text-[#232B78] cursor-pointer"
            >
              Đóng
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="space-y-1">
              <span className="font-medium text-[#374151]">Họ và tên *</span>
              <input
                type="text"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="Nguyễn Văn A"
                className="w-full px-3 py-2 rounded-[7px] border border-[#DCE2F2] bg-white text-[#111827]"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium text-[#374151]">Phòng ban / Bộ phận *</span>
              <input
                type="text"
                required
                value={department}
                onChange={(e) => setDepartment(e.target.value)}
                placeholder="Phòng Kế toán / Tài chính / Pháp lý"
                className="w-full px-3 py-2 rounded-[7px] border border-[#DCE2F2] bg-white text-[#111827]"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium text-[#374151]">Chức danh *</span>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Kế toán tổng hợp"
                className="w-full px-3 py-2 rounded-[7px] border border-[#DCE2F2] bg-white text-[#111827]"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium text-[#374151]">Vai trò đề xuất *</span>
              <select
                value={requestedRole}
                onChange={(e) => setRequestedRole(e.target.value as IamRoleId)}
                className="w-full px-3 py-2 rounded-[7px] border border-[#DCE2F2] bg-white text-[#111827]"
              >
                {REQUESTABLE_ROLES.map((roleId) => (
                  <option key={roleId} value={roleId}>
                    {IAM_ROLE_DEFINITIONS[roleId].nameVi}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="space-y-1.5">
            <span className="font-medium text-[#374151]">
              Phạm vi pháp nhân cần truy cập (để trống nếu chưa rõ để Admin gán)
            </span>
            <div className="flex flex-wrap gap-2">
              {availableEntities.map((ent) => {
                const checked = requestedEntities.includes(ent.id);
                return (
                  <button
                    key={ent.id}
                    type="button"
                    onClick={() => toggleEntity(ent.id)}
                    className={`px-2.5 py-1.5 rounded-[7px] border text-xs font-medium cursor-pointer ${
                      checked
                        ? 'bg-[#232B78] text-white border-[#232B78]'
                        : 'bg-white text-[#374151] border-[#DCE2F2] hover:bg-[#EEF1F9]'
                    }`}
                  >
                    {ent.shortName}
                  </button>
                );
              })}
            </div>
          </div>

          <label className="space-y-1 block">
            <span className="font-medium text-[#374151]">Lý do cần truy cập (tối thiểu 10 ký tự) *</span>
            <textarea
              required
              minLength={10}
              rows={3}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Mô tả rõ nghiệp vụ bạn phụ trách và dữ liệu cần xem/xử lý..."
              className="w-full px-3 py-2 rounded-[7px] border border-[#DCE2F2] bg-white text-[#111827]"
            />
          </label>

          <label className="space-y-1 block">
            <span className="font-medium text-[#374151]">Người quản lý trực tiếp / Ghi chú bổ sung</span>
            <input
              type="text"
              value={managerNote}
              onChange={(e) => setManagerNote(e.target.value)}
              placeholder="VD: Chị Lan - Trưởng phòng Tài chính xác nhận"
              className="w-full px-3 py-2 rounded-[7px] border border-[#DCE2F2] bg-white text-[#111827]"
            />
          </label>

          <p className="text-[11px] text-[#6B7280] flex items-center gap-1.5">
            <CheckCircle2 className="w-3.5 h-3.5 text-[#1577AA] shrink-0" />
            Lưu ý: Không thể tự yêu cầu vai trò Root Admin hoặc Administrator; mọi cấp quyền do Root Admin ({ROOT_ADMIN_EMAIL}) và Ban quản trị phê duyệt.
          </p>

          <div className="flex justify-end gap-2 pt-2 border-t border-[#DCE2F2]">
            <button
              type="button"
              onClick={() => setShowRequestForm(false)}
              className="px-3.5 py-2 rounded-[7px] border border-[#DCE2F2] bg-white text-[#4B5563] cursor-pointer"
            >
              Hủy
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-[7px] bg-[#232B78] hover:bg-[#2D3791] text-white font-semibold disabled:opacity-60 cursor-pointer"
            >
              <Send className="w-3.5 h-3.5" />
              {submitting ? 'Đang gửi...' : 'Gửi yêu cầu cấp quyền'}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
