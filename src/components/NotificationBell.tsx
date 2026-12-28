import React, { useEffect, useRef, useState } from 'react';
import { Bell, CheckCheck, ExternalLink, ShieldAlert } from 'lucide-react';
import { useFinance, type MainTabId } from '../context/FinanceContext.tsx';
import type { IamNotificationRecord } from '../domain/iamV22.ts';
import type { SidebarTabId } from '../domain/tabAccessControl.ts';

function normalizeNotificationTargetTab(rawTab: string): SidebarTabId | null {
  switch (rawTab) {
    case 'dashboard':
    case 'reports':
    case 'forecast':
    case 'investments':
    case 'archive':
    case 'common_fund':
    case 'project_control':
    case 'my_projects':
    case 'my_tasks':
    case 'approvals':
    case 'workspace':
    case 'admin':
      return rawTab;
    case 'approval_center':
      return 'approvals';
    case 'feedback':
      return 'workspace';
    default:
      return null;
  }
}

export function NotificationBell() {
  const {
    v22Notifications,
    unreadNotificationsCount,
    markNotificationRead,
    markAllNotificationsRead,
    setActiveTab,
    evaluateTabAccess,
    canPerformModuleAction,
    notify,
  } = useFinance();

  const [open, setOpen] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (panelRef.current && !panelRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const handleOpenNotification = async (item: IamNotificationRecord) => {
    if (!item.read) {
      await markNotificationRead(item.id);
    }
    if (item.targetTab) {
      const normalizedTab = normalizeNotificationTargetTab(item.targetTab);
      if (normalizedTab) {
        const tabAccess = evaluateTabAccess(normalizedTab);
        if (!tabAccess.allowed) {
          notify(
            'error',
            'Quyền truy cập của bạn hiện không cho phép mở mục đích của thông báo này.',
          );
          setOpen(false);
          return;
        }
        setActiveTab(normalizedTab as MainTabId);
      } else {
        const fallbackModule = item.requiredModule ?? null;
        if (fallbackModule && !canPerformModuleAction(fallbackModule, 'view')) {
          notify(
            'error',
            'Quyền truy cập của bạn hiện không cho phép mở mục đích của thông báo này.',
          );
          setOpen(false);
          return;
        }
        setActiveTab(item.targetTab as MainTabId);
      }
    }
    setOpen(false);
  };

  return (
    <div ref={panelRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label={`Trung tâm thông báo (${unreadNotificationsCount} chưa đọc)`}
        aria-expanded={open}
        className="relative h-9 w-9 inline-flex items-center justify-center rounded-[7px] border border-[#DCE2F2] bg-white hover:bg-[#F7F9FC] text-[#232B78] cursor-pointer"
      >
        <Bell className="w-4 h-4" />
        {unreadNotificationsCount > 0 && (
          <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-[#DC2626] text-white text-[10px] font-bold font-mono tabular-nums flex items-center justify-center">
            {unreadNotificationsCount > 99 ? '99+' : unreadNotificationsCount}
          </span>
        )}
      </button>

      {open && (
        <div
          role="region"
          aria-label="Danh sách thông báo nội bộ"
          className="absolute right-0 mt-2 w-[340px] sm:w-[390px] max-w-[92vw] bg-white rounded-xl border border-[#DCE2F2] shadow-lg z-50 overflow-hidden"
        >
          <div className="px-4 py-3 border-b border-[#E6EBF7] flex items-center justify-between gap-2 bg-[#F7F9FC]">
            <div>
              <h3 className="text-xs font-semibold text-[#232B78]">Trung tâm Thông báo</h3>
              <p className="text-[11px] text-[#6B7280]">
                {unreadNotificationsCount} thông báo chưa đọc
              </p>
            </div>
            {unreadNotificationsCount > 0 && (
              <button
                type="button"
                onClick={() => void markAllNotificationsRead()}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-[#1577AA] hover:underline cursor-pointer"
              >
                <CheckCheck className="w-3.5 h-3.5" />
                Đọc tất cả
              </button>
            )}
          </div>

          <div className="max-h-[360px] overflow-y-auto divide-y divide-[#EEF1F9]">
            {v22Notifications.length === 0 ? (
              <div className="px-4 py-8 text-center text-xs text-[#6B7280]">
                Chưa có thông báo nào dành cho tài khoản hiện tại.
              </div>
            ) : (
              v22Notifications.slice(0, 20).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => void handleOpenNotification(item)}
                  className={`w-full text-left px-4 py-3 hover:bg-[#F7F9FC] transition-colors flex items-start gap-2.5 cursor-pointer ${
                    item.read ? 'bg-white' : 'bg-[#EDF7FD]/60'
                  }`}
                >
                  <span
                    className={`mt-1 w-2 h-2 rounded-full shrink-0 ${
                      item.read ? 'bg-[#CBD5E1]' : 'bg-[#1577AA]'
                    }`}
                  />
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex items-start justify-between gap-2">
                      <p className="text-xs font-semibold text-[#232B78] leading-snug">
                        {item.title}
                      </p>
                      {item.targetTab && (
                        <ExternalLink className="w-3 h-3 text-[#6B7280] shrink-0 mt-0.5" />
                      )}
                    </div>
                    <p className="text-[11px] text-[#4B5563] leading-relaxed">{item.summary}</p>
                    <p className="text-[10px] font-mono text-[#6B7280]">
                      {new Date(item.createdAt).toLocaleString('vi-VN')}
                    </p>
                  </div>
                </button>
              ))
            )}
          </div>

          <div className="px-4 py-2.5 border-t border-[#E6EBF7] bg-[#F7F9FC] flex items-center justify-between text-[11px]">
            <span className="inline-flex items-center gap-1 text-[#6B7280]">
              <ShieldAlert className="w-3.5 h-3.5 text-[#1577AA]" />
              Mở trực tiếp việc cần xử lý
            </span>
            <button
              type="button"
              onClick={() => {
                setActiveTab('workspace');
                setOpen(false);
              }}
              className="font-semibold text-[#232B78] hover:underline cursor-pointer"
            >
              Xem trong Không gian cá nhân
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
