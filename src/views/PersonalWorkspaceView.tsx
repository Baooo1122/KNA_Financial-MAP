import React, { useEffect, useMemo, useState } from 'react';
import {
  Bell,
  Briefcase,
  CheckCircle2,
  ClipboardList,
  Clock,
  KeyRound,
  MessageSquarePlus,
  ShieldCheck,
  UserCircle2,
} from 'lucide-react';
import { Card, PageHeader, SegmentedTabs } from '../design-system/index.ts';
import { useFinance } from '../context/FinanceContext.tsx';
import { formatVND } from '../domain/engine.ts';
import {
  IAM_MODULES,
  IAM_ROLE_DEFINITIONS,
} from '../domain/iamV22.ts';
import FeedbackView from './FeedbackView.tsx';

type WorkspaceSubTab =
  | 'profile'
  | 'permissions'
  | 'my_tasks'
  | 'my_requests'
  | 'pending_approvals'
  | 'notifications'
  | 'feedback';

const MEMBER_STATUS_VI: Record<string, string> = {
  ACTIVE: 'Đang hoạt động',
  INVITED: 'Đã gửi lời mời',
  PENDING: 'Chờ duyệt',
  SUSPENDED: 'Tạm khóa',
  REVOKED: 'Đã thu hồi quyền',
  EXPIRED: 'Hết hạn truy cập',
  REJECTED: 'Đã từ chối',
};

const APPROVAL_STATUS_VI: Record<string, string> = {
  DRAFT: 'Nháp',
  SUBMITTED: 'Đã gửi',
  PENDING_APPROVAL: 'Chờ phê duyệt',
  NEED_MORE_INFORMATION: 'Cần bổ sung thông tin',
  APPROVED: 'Đã phê duyệt',
  REJECTED: 'Từ chối',
  CANCELLED: 'Đã hủy',
  EXPIRED: 'Hết hạn',
  IMPLEMENTED: 'Đã triển khai',
  CLOSED: 'Đã đóng',
};

export default function PersonalWorkspaceView() {
  const {
    workspace,
    activeV22Member,
    effectivePermissions,
    v22ApprovalRequests,
    v22Notifications,
    feedbackItems,
    markNotificationRead,
    markAllNotificationsRead,
    setActiveTab,
    personalWorkspaceInitialSubTab,
    clearPersonalWorkspaceInitialSubTab,
  } = useFinance();

  const [subTab, setSubTab] = useState<WorkspaceSubTab>(
    personalWorkspaceInitialSubTab ?? 'profile',
  );

  useEffect(() => {
    if (personalWorkspaceInitialSubTab) {
      setSubTab(personalWorkspaceInitialSubTab);
      clearPersonalWorkspaceInitialSubTab();
    }
  }, [personalWorkspaceInitialSubTab, clearPersonalWorkspaceInitialSubTab]);

  const myProposals = useMemo(
    () => v22ApprovalRequests.filter((r) => r.requesterUid === activeV22Member?.uid),
    [v22ApprovalRequests, activeV22Member?.uid],
  );

  const pendingForMe = useMemo(() => {
    if (!activeV22Member) return [];
    return v22ApprovalRequests.filter((r) => {
      if (r.requesterUid === activeV22Member.uid) return false;
      if (r.status !== 'PENDING_APPROVAL' && r.status !== 'SUBMITTED') return false;
      if (r.routingStatus === 'awaiting_policy_config') return false;
      return activeV22Member.roles.some((role) => r.assignedApproverRoles.includes(role));
    });
  }, [v22ApprovalRequests, activeV22Member]);

  const myTasks = useMemo(() => {
    const items: { id: string; title: string; detail: string; actionLabel: string; onGo: () => void }[] = [];
    if (pendingForMe.length > 0) {
      items.push({
        id: 'task-approvals',
        title: `Bạn có ${pendingForMe.length} đề xuất đang chờ phê duyệt`,
        detail: pendingForMe.map((p) => p.displayCode).join(', '),
        actionLabel: 'Mở Trung tâm Phê duyệt',
        onGo: () => setActiveTab('approvals'),
      });
    }
    const needMoreInfo = myProposals.filter((r) => r.status === 'NEED_MORE_INFORMATION');
    if (needMoreInfo.length > 0) {
      items.push({
        id: 'task-more-info',
        title: `${needMoreInfo.length} đề xuất của bạn cần bổ sung thông tin`,
        detail: needMoreInfo.map((p) => `${p.displayCode}: ${p.title}`).join(' · '),
        actionLabel: 'Bổ sung ngay',
        onGo: () => setActiveTab('approvals'),
      });
    }
    const openFeedback = feedbackItems.filter(
      (f) => f.status === 'open' && f.submittedByUid === activeV22Member?.uid,
    );
    if (openFeedback.length > 0) {
      items.push({
        id: 'task-feedback',
        title: `${openFeedback.length} phản hồi dữ liệu bạn đã gửi đang mở`,
        detail: openFeedback[0].title,
        actionLabel: 'Mở Phản hồi',
        onGo: () => setSubTab('feedback'),
      });
    }
    return items;
  }, [pendingForMe, myProposals, feedbackItems, activeV22Member?.uid, setActiveTab]);

  if (!activeV22Member) {
    return (
      <Card padding="lg" className="text-center text-xs text-[#64748B]">
        Chưa có thông tin hồ sơ thành viên KNA Finance Hub cho phiên hiện tại.
      </Card>
    );
  }

  return (
    <div className="space-y-5">
      <PageHeader title="Không gian cá nhân" />

      {/* 6 Sub-tabs chuẩn SegmentedTabs underline */}
      <SegmentedTabs
        variant="underline"
        ariaLabel="Phân khu không gian cá nhân"
        value={subTab}
        onChange={(next) => setSubTab(next)}
        items={[
          { id: 'profile', label: 'Hồ sơ của tôi', icon: <UserCircle2 className="w-3.5 h-3.5" /> },
          { id: 'permissions', label: 'Quyền truy cập', icon: <KeyRound className="w-3.5 h-3.5" /> },
          {
            id: 'my_tasks',
            label: 'Công việc',
            count: myTasks.length,
            icon: <Briefcase className="w-3.5 h-3.5" />,
          },
          {
            id: 'my_requests',
            label: 'Đề xuất của tôi',
            count: myProposals.length,
            icon: <ClipboardList className="w-3.5 h-3.5" />,
          },
          {
            id: 'pending_approvals',
            label: 'Chờ tôi phê duyệt',
            count: pendingForMe.length,
            icon: <CheckCircle2 className="w-3.5 h-3.5" />,
          },
          {
            id: 'notifications',
            label: 'Thông báo',
            count: v22Notifications.filter((n) => !n.read).length,
            icon: <Bell className="w-3.5 h-3.5" />,
          },
          {
            id: 'feedback',
            label: 'Phản hồi',
            count: feedbackItems.filter((f) => f.status === 'open').length,
            icon: <MessageSquarePlus className="w-3.5 h-3.5" />,
          },
        ]}
      />

      {subTab === 'profile' && (
        <div className="bg-white rounded-xl border border-[#DCE2F2] p-6 grid grid-cols-1 md:grid-cols-2 gap-5 text-xs">
          <div className="space-y-2.5">
            <h2 className="text-sm font-semibold text-[#232B78]">Định danh tài khoản KNA Group</h2>
            <p><span className="text-[#6B7280]">Họ và tên:</span> <strong>{activeV22Member.displayName}</strong></p>
            <p><span className="text-[#6B7280]">Email Google:</span> <strong className="font-mono">{activeV22Member.email}</strong></p>
            <p><span className="text-[#6B7280]">Định danh chính (UID):</span> <strong className="font-mono">{activeV22Member.uid}</strong></p>
            <p><span className="text-[#6B7280]">Phòng ban:</span> <strong>{activeV22Member.department}</strong></p>
            <p><span className="text-[#6B7280]">Chức danh:</span> <strong>{activeV22Member.title}</strong></p>
          </div>
          <div className="space-y-2.5">
            <h2 className="text-sm font-semibold text-[#232B78]">Trạng thái &amp; Phạm vi hiệu lực</h2>
            <p>
              <span className="text-[#6B7280]">Trạng thái thành viên:</span>{' '}
              <span className="px-2 py-0.5 rounded bg-[#ECFDF5] text-[#047857] font-semibold">
                {MEMBER_STATUS_VI[activeV22Member.status] ?? activeV22Member.status}
              </span>
            </p>
            <p>
              <span className="text-[#6B7280]">Vai trò hiện tại:</span>{' '}
              <strong>
                {activeV22Member.roles.map((r) => IAM_ROLE_DEFINITIONS[r]?.nameVi ?? r).join(', ')}
              </strong>
            </p>
            <p>
              <span className="text-[#6B7280]">Phạm vi pháp nhân:</span>{' '}
              <strong>
                {effectivePermissions.allEntitiesAllowed
                  ? 'Toàn hệ thống KNA Group'
                  : effectivePermissions.allowedEntityIds
                      .map((id) => workspace.entities.find((e) => e.id === id)?.shortName ?? id)
                      .join(', ') || 'Chưa gán pháp nhân'}
              </strong>
            </p>
            <p>
              <span className="text-[#6B7280]">Quyền xuất dữ liệu (CSV / PDF):</span>{' '}
              <strong>{effectivePermissions.canExportData ? 'Được phép' : 'Bị hạn chế'}</strong>
            </p>
            <p>
              <span className="text-[#6B7280]">Thẩm quyền phê duyệt tài chính:</span>{' '}
              <strong>
                {effectivePermissions.allowedMap.approval_center?.includes('approve') &&
                activeV22Member.roles.some((r) => r === 'EXECUTIVE' || r === 'FINANCE_MANAGER')
                  ? effectivePermissions.approvalLimitVnd
                    ? `Có · Hạn mức ${formatVND(effectivePermissions.approvalLimitVnd)}`
                    : 'Có · Theo chính sách phê duyệt'
                  : 'Không'}
              </strong>
            </p>
          </div>
        </div>
      )}

      {subTab === 'permissions' && (
        <div className="bg-white rounded-xl border border-[#DCE2F2] p-5 space-y-4">
          <div className="flex items-center gap-2 text-xs text-[#232B78]">
            <ShieldCheck className="w-4 h-4 text-[#1577AA]" />
            <strong>Quyền thực tế được tổng hợp theo nguyên tắc: Từ chối tường minh (Explicit Deny) luôn thắng.</strong>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-[#E6EBF7] text-left text-[#6B7280]">
                  <th className="py-2 pr-3">Phân hệ nghiệp vụ</th>
                  <th className="py-2 px-3">Hành động được phép</th>
                  <th className="py-2 pl-3">Bị chặn tường minh</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EEF1F9]">
                {IAM_MODULES.map((mod) => {
                  const allowed = effectivePermissions.allowedMap[mod.id] ?? [];
                  const denied = effectivePermissions.traces
                    .filter((t) => t.module === mod.id && t.explicitlyDenied)
                    .map((t) => t.action);
                  return (
                    <tr key={mod.id}>
                      <td className="py-2 pr-3 font-medium text-[#232B78]">{mod.labelVi}</td>
                      <td className="py-2 px-3">
                        {allowed.length > 0 ? (
                          <span className="text-[#047857] font-mono text-[11px]">
                            {allowed.join(', ')}
                          </span>
                        ) : (
                          <span className="text-[#9CA3AF]">Không có quyền</span>
                        )}
                      </td>
                      <td className="py-2 pl-3">
                        {denied.length > 0 ? (
                          <span className="text-[#B91C1C] font-mono text-[11px]">
                            {denied.join(', ')}
                          </span>
                        ) : (
                          <span className="text-[#9CA3AF]">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {subTab === 'my_tasks' && (
        <div className="bg-white rounded-xl border border-[#DCE2F2] p-5 space-y-3">
          {myTasks.length === 0 ? (
            <p className="text-xs text-[#6B7280] py-6 text-center">
              Tuyệt vời! Bạn không có đầu việc phê duyệt hay phản hồi nào đang tồn đọng.
            </p>
          ) : (
            myTasks.map((task) => (
              <div
                key={task.id}
                className="rounded-lg border border-[#E6EBF7] bg-[#F7F9FC] p-4 flex flex-wrap items-center justify-between gap-3 text-xs"
              >
                <div className="space-y-0.5">
                  <p className="font-semibold text-[#232B78]">{task.title}</p>
                  <p className="text-[#4B5563]">{task.detail}</p>
                </div>
                <button
                  type="button"
                  onClick={task.onGo}
                  className="px-3.5 py-1.5 rounded-[7px] bg-[#1577AA] text-white font-semibold cursor-pointer"
                >
                  {task.actionLabel}
                </button>
              </div>
            ))
          )}
        </div>
      )}

      {subTab === 'my_requests' && (
        <div className="bg-white rounded-xl border border-[#DCE2F2] p-5 space-y-3 text-xs">
          {myProposals.length === 0 ? (
            <p className="text-[#6B7280] text-center py-6">Bạn chưa tạo đề xuất phê duyệt nào.</p>
          ) : (
            myProposals.map((reqItem) => (
              <div
                key={reqItem.id}
                className="rounded-lg border border-[#E6EBF7] p-3.5 flex flex-wrap items-center justify-between gap-2"
              >
                <div>
                  <p className="font-semibold text-[#232B78]">
                    <span className="font-mono text-[#1577AA] mr-2">{reqItem.displayCode}</span>
                    {reqItem.title}
                  </p>
                  <p className="text-[11px] text-[#6B7280] mt-0.5">
                    Trạng thái: <strong>{APPROVAL_STATUS_VI[reqItem.status] ?? reqItem.status}</strong> · Cập nhật:{' '}
                    {new Date(reqItem.updatedAt).toLocaleString('vi-VN')}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveTab('approvals')}
                  className="px-3 py-1.5 rounded-[7px] border border-[#DCE2F2] text-[#232B78] font-medium hover:bg-[#F7F9FC] cursor-pointer"
                >
                  Mở chi tiết
                </button>
              </div>
            ))
          )}
        </div>
      )}

      {subTab === 'pending_approvals' && (
        <div className="bg-white rounded-xl border border-[#DCE2F2] p-5 space-y-3 text-xs">
          {pendingForMe.length === 0 ? (
            <p className="text-[#6B7280] text-center py-6">
              Hiện chưa có đề xuất nào chờ bạn phê duyệt.
            </p>
          ) : (
            pendingForMe.map((reqItem) => (
              <div
                key={reqItem.id}
                className="rounded-lg border border-[#1577AA]/30 bg-[#EDF7FD]/50 p-3.5 flex flex-wrap items-center justify-between gap-2"
              >
                <div>
                  <p className="font-semibold text-[#232B78] flex items-center gap-2">
                    <Clock className="w-3.5 h-3.5 text-[#1577AA]" />
                    <span className="font-mono">{reqItem.displayCode}</span>
                    <span>{reqItem.title}</span>
                  </p>
                  <p className="text-[11px] text-[#4B5563] mt-0.5">
                    Người gửi: {reqItem.requesterName}
                    {reqItem.amount ? ` · ${formatVND(reqItem.amount)}` : ''}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveTab('approvals')}
                  className="px-3.5 py-1.5 rounded-[7px] bg-[#232B78] text-white font-semibold cursor-pointer"
                >
                  Xem &amp; Phê duyệt
                </button>
              </div>
            ))
          )}
        </div>
      )}

      {subTab === 'notifications' && (
        <div className="bg-white rounded-xl border border-[#DCE2F2] p-5 space-y-3 text-xs">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-[#232B78]">
              Thông báo riêng của {activeV22Member.displayName}
            </h2>
            {v22Notifications.some((n) => !n.read) && (
              <button
                type="button"
                onClick={() => void markAllNotificationsRead()}
                className="text-[#1577AA] font-semibold hover:underline cursor-pointer"
              >
                Đánh dấu đã đọc tất cả
              </button>
            )}
          </div>
          {v22Notifications.length === 0 ? (
            <p className="text-[#6B7280] text-center py-6">Chưa có thông báo nào.</p>
          ) : (
            <div className="divide-y divide-[#EEF1F9]">
              {v22Notifications.map((n) => (
                <div
                  key={n.id}
                  className={`py-3 flex items-start justify-between gap-3 ${
                    n.read ? 'opacity-80' : ''
                  }`}
                >
                  <div>
                    <p className="font-semibold text-[#232B78]">{n.title}</p>
                    <p className="text-[#4B5563] mt-0.5">{n.summary}</p>
                    <p className="text-[10px] font-mono text-[#6B7280] mt-0.5">
                      {new Date(n.createdAt).toLocaleString('vi-VN')}
                    </p>
                  </div>
                  {!n.read && (
                    <button
                      type="button"
                      onClick={() => void markNotificationRead(n.id)}
                      className="text-[11px] font-semibold text-[#1577AA] hover:underline shrink-0 cursor-pointer"
                    >
                      Đã đọc
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {subTab === 'feedback' && <FeedbackView />}
    </div>
  );
}
