import React, { useMemo, useState } from 'react';
import { CheckCircle2, Clock, Lock, Send, ShieldAlert } from 'lucide-react';
import { useFinance } from '../context/FinanceContext.tsx';
import { ROOT_ADMIN_EMAIL } from '../domain/iamV22.ts';
import {
  SIDEBAR_TAB_MAP,
  TAB_GRANULAR_ACTIONS,
  type SidebarTabId,
  type TabGranularActionId,
} from '../domain/tabAccessControl.ts';

interface LockedTabAccessCardProps {
  tabId: SidebarTabId;
}

export const LockedTabAccessCard: React.FC<LockedTabAccessCardProps> = ({ tabId }) => {
  const {
    workspace,
    activeV22Member,
    v22AccessRequests,
    submitTabAccessRequest,
    evaluateTabAccess,
  } = useFinance();

  const tabDef = SIDEBAR_TAB_MAP[tabId];
  const accessState = evaluateTabAccess(tabId);

  const [selectedActions, setSelectedActions] = useState<TabGranularActionId[]>(['view']);
  const [selectedEntities, setSelectedEntities] = useState<string[]>(() =>
    activeV22Member?.entityScopes && activeV22Member.entityScopes.length > 0
      ? activeV22Member.entityScopes
      : workspace.entities.map((e) => e.id),
  );
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submittedNotice, setSubmittedNotice] = useState<string | null>(null);
  const [errorNotice, setErrorNotice] = useState<string | null>(null);

  const existingPendingRequest = useMemo(() => {
    if (!activeV22Member) return null;
    return (
      v22AccessRequests.find(
        (r) =>
          (r.requesterUid === activeV22Member.uid ||
            r.verifiedEmail.toLowerCase() === activeV22Member.email.toLowerCase()) &&
          (r.status === 'PENDING' || r.status === 'NEED_MORE_INFORMATION') &&
          (r.requestedTabs?.includes(tabId) || r.reason.includes(tabDef.labelVi)),
      ) ?? null
    );
  }, [activeV22Member, v22AccessRequests, tabId, tabDef.labelVi]);

  const toggleAction = (action: TabGranularActionId) => {
    if (action === 'view') return; // Quyền xem luôn đi kèm
    setSelectedActions((prev) =>
      prev.includes(action) ? prev.filter((a) => a !== action) : [...prev, action],
    );
  };

  const toggleEntity = (entityId: string) => {
    setSelectedEntities((prev) =>
      prev.includes(entityId) ? prev.filter((id) => id !== entityId) : [...prev, entityId],
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorNotice(null);
    setSubmittedNotice(null);
    if (reason.trim().length < 10) {
      setErrorNotice('Vui lòng nhập lý do công việc rõ ràng (tối thiểu 10 ký tự) để Admin xét duyệt.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await submitTabAccessRequest({
        tabId,
        requestedActions: selectedActions,
        requestedEntities: selectedEntities,
        reason: reason.trim(),
      });
      if (res.ok) {
        setSubmittedNotice(
          `Đã gửi yêu cầu mở khóa tab "${tabDef.labelVi}" (${res.request?.displayCode ?? ''}) tới Quản trị viên (${ROOT_ADMIN_EMAIL}).`,
        );
        setReason('');
      } else {
        setErrorNotice(res.message);
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="max-w-3xl mx-auto py-4">
      <div className="bg-white rounded-2xl border border-slate-200/90 shadow-sm overflow-hidden">
        {/* Header */}
        <div className="bg-slate-50 border-b border-slate-200 px-6 py-5 flex items-start gap-4">
          <div className="w-11 h-11 rounded-xl bg-amber-100 border border-amber-200 flex items-center justify-center shrink-0">
            <Lock className="w-5 h-5 text-amber-700" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1 rounded-md bg-amber-50 border border-amber-200 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
                Chưa được cấp quyền
              </span>
              <span className="text-xs text-slate-500">
                Bảo vệ đồng bộ UI · API · Firestore Rules
              </span>
            </div>
            <h2 className="mt-1.5 text-lg font-bold text-slate-900">
              Tab “{tabDef.labelVi}” đang bị khóa
            </h2>
            <p className="mt-1 text-sm text-slate-600 leading-relaxed">
              {tabDef.shortDescriptionVi}
            </p>
          </div>
        </div>

        {/* Body */}
        <div className="p-6 space-y-5">
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 px-4 py-3 text-xs text-slate-600 flex items-start gap-2.5">
            <ShieldAlert className="w-4 h-4 text-slate-500 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold text-slate-700">Lý do hiện tại:</p>
              <p className="mt-0.5">{accessState.reason}</p>
              <p className="mt-1 text-slate-500">
                Hệ thống không tải bất kỳ dữ liệu nào của phân hệ này cho tới khi Quản trị viên ({ROOT_ADMIN_EMAIL}) phê duyệt và mở khóa.
              </p>
            </div>
          </div>

          {existingPendingRequest ? (
            <div className="rounded-xl border border-blue-200 bg-blue-50/70 p-4 flex items-start gap-3">
              <Clock className="w-5 h-5 text-blue-600 shrink-0 mt-0.5" />
              <div className="text-sm text-blue-900">
                <p className="font-semibold">
                  Bạn đã có yêu cầu đang chờ duyệt ({existingPendingRequest.displayCode})
                </p>
                <p className="mt-1 text-xs text-blue-800 leading-relaxed">
                  Lý do đã gửi: “{existingPendingRequest.reason}”. Khi Quản trị viên duyệt, tab{' '}
                  <strong>{tabDef.labelVi}</strong> sẽ tự động mở khóa cho tài khoản của bạn.
                </p>
              </div>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wide text-slate-600 mb-2">
                  Quyền thao tác cần đề xuất cho tab này
                </label>
                <div className="flex flex-wrap gap-2">
                  {TAB_GRANULAR_ACTIONS.filter((a) => tabDef.supportedActions.includes(a.id)).map(
                    (action) => {
                      const active = selectedActions.includes(action.id);
                      return (
                        <label
                          key={action.id}
                          className={`inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-medium cursor-pointer transition ${
                            active
                              ? 'border-blue-600 bg-blue-50 text-blue-800'
                              : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={active}
                            disabled={action.id === 'view'}
                            onChange={() => toggleAction(action.id)}
                            className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                          />
                          {action.labelVi}
                        </label>
                      );
                    },
                  )}
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase tracking-wide text-slate-600 mb-2">
                  Phạm vi pháp nhân đề xuất
                </label>
                <div className="flex flex-wrap gap-2">
                  {workspace.entities.map((ent) => {
                    const checked = selectedEntities.includes(ent.id);
                    return (
                      <label
                        key={ent.id}
                        className={`inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-medium cursor-pointer transition ${
                          checked
                            ? 'border-slate-900 bg-slate-900 text-white'
                            : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleEntity(ent.id)}
                          className="sr-only"
                        />
                        {ent.shortName}
                      </label>
                    );
                  })}
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase tracking-wide text-slate-600 mb-1.5">
                  Lý do cần quyền truy cập <span className="text-rose-500">*</span>
                </label>
                <textarea
                  rows={3}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder={`Ví dụ: Cần quyền xem/nhập tại tab ${tabDef.labelVi} để thực hiện công việc phụ trách trong tháng...`}
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                />
              </div>

              {errorNotice && (
                <div className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-700">
                  {errorNotice}
                </div>
              )}

              {submittedNotice && (
                <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-medium text-emerald-800 flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>{submittedNotice}</span>
                </div>
              )}

              <div className="flex items-center justify-between pt-2 border-t border-slate-100">
                <p className="text-xs text-slate-500">
                  Yêu cầu sẽ được gửi trực tiếp tới Root Admin · CFO ({ROOT_ADMIN_EMAIL}).
                </p>
                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50 transition"
                >
                  <Send className="w-4 h-4" />
                  {submitting ? 'Đang gửi yêu cầu...' : 'Gửi yêu cầu truy cập cho Admin'}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
