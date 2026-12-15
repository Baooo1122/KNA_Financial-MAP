import React, { useMemo, useState } from 'react';
import { Send } from 'lucide-react';
import { useFinance } from '../context/FinanceContext.tsx';
import type { FeedbackCategory, FeedbackStatus } from '../domain/types.ts';

const CATEGORY_LABELS: Record<FeedbackCategory, string> = {
  sheet_error: 'Sai lệch dòng Google Sheet',
  metric_request: 'Đề xuất biểu đồ / chỉ số',
  ux_suggestion: 'Góp ý bố cục & trải nghiệm',
};

const STATUS_LABELS: Record<FeedbackStatus, { label: string; color: string }> = {
  open: { label: 'Mới gửi', color: 'text-[#9A4A10]' },
  in_progress: { label: 'Đang xử lý', color: 'text-[#232B78]' },
  resolved: { label: 'Đã giải quyết', color: 'text-[#1577AA]' },
};

export default function FeedbackView() {
  const {
    workspace,
    feedbackItems,
    currentUser,
    submitFeedback,
    updateFeedbackStatus,
  } = useFinance();

  const [category, setCategory] = useState<FeedbackCategory>('sheet_error');
  const [title, setTitle] = useState('');
  const [referenceCode, setReferenceCode] = useState('');
  const [entityId, setEntityId] = useState('');
  const [details, setDetails] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [statusFilter, setStatusFilter] = useState<'ALL' | FeedbackStatus>('ALL');
  const [adminDraftNotes, setAdminDraftNotes] = useState<Record<string, string>>({});
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [statusUpdateError, setStatusUpdateError] = useState<string | null>(null);

  const isAdmin = currentUser.role === 'admin';

  const visibleItems = useMemo(() => {
    return feedbackItems.filter(
      (item) => statusFilter === 'ALL' || item.status === statusFilter,
    );
  }, [feedbackItems, statusFilter]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSubmitting(true);
    try {
      await submitFeedback({
        category,
        title,
        referenceCode: referenceCode || undefined,
        entityId: entityId || undefined,
        details,
      });
      setTitle('');
      setReferenceCode('');
      setEntityId('');
      setDetails('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Không thể gửi phản hồi.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-editorial text-2xl sm:text-3xl font-semibold text-[#232B78] text-balance">
          Gửi <span className="italic text-[#1577AA]">phản hồi</span> & rà soát dữ liệu
        </h1>
        <p className="mt-1 text-sm text-[#4B5563]">
          Báo cáo dòng sai lệch trên Google Sheet, đề xuất thêm biểu đồ cho Tổng quan tài chính hoặc ghi chú trao đổi giữa các thành viên.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Biểu mẫu gửi phản hồi */}
        <section className="lg:col-span-5 bg-white rounded-xl border border-[#DCE2F2] p-6">
          <h2 className="text-sm font-semibold text-[#232B78]">Tạo ghi nhận mới</h2>
          <p className="text-xs text-[#6B7280] mt-0.5">
            Đang gửi với tài khoản {currentUser.email} tới Quản trị viên
          </p>

          <form onSubmit={handleSubmit} className="mt-4 space-y-4 text-xs">
            {errorMsg && (
              <div className="p-3 rounded-lg bg-[#FEF2F2] text-[#DC2626] border border-[#DC2626]/30">
                {errorMsg}
              </div>
            )}

            <div>
              <label className="block font-medium text-[#374151] mb-1.5">Phân loại</label>
              <div className="grid grid-cols-1 gap-1.5">
                {(Object.entries(CATEGORY_LABELS) as Array<[FeedbackCategory, string]>).map(
                  ([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setCategory(key)}
                      className={`px-3 py-2 rounded-[7px] border text-left font-medium transition-colors cursor-pointer ${
                        category === key
                          ? 'bg-[#EDF7FD] border-[#1D95D1] text-[#232B78]'
                          : 'bg-white border-[#DCE2F2] text-[#4B5563] hover:bg-[#F7F9FC]'
                      }`}
                    >
                      {label}
                    </button>
                  ),
                )}
              </div>
            </div>

            <div>
              <label htmlFor="fb-title" className="block font-medium text-[#374151] mb-1">
                Tiêu đề ngắn gọn *
              </label>
              <input
                id="fb-title"
                type="text"
                maxLength={180}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="VD: Kiểm tra lại mã đợt D02 của hợp đồng HD-2026-004"
                className="w-full px-3 py-2 border border-[#DCE2F2] rounded-[7px] text-[#111827] focus:outline-none focus:border-[#1D95D1]"
                required
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="fb-ref" className="block font-medium text-[#374151] mb-1">
                  Mã HĐ / Khoản chi (nếu có)
                </label>
                <input
                  id="fb-ref"
                  type="text"
                  maxLength={100}
                  value={referenceCode}
                  onChange={(e) => setReferenceCode(e.target.value)}
                  placeholder="VD: HD-2026-004"
                  className="w-full px-3 py-2 border border-[#DCE2F2] rounded-[7px] font-mono focus:outline-none focus:border-[#1D95D1]"
                />
              </div>
              <div>
                <label htmlFor="fb-entity" className="block font-medium text-[#374151] mb-1">
                  Pháp nhân liên quan
                </label>
                <select
                  id="fb-entity"
                  value={entityId}
                  onChange={(e) => setEntityId(e.target.value)}
                  className="w-full px-3 py-2 border border-[#DCE2F2] rounded-[7px] bg-white focus:outline-none focus:border-[#1D95D1]"
                >
                  <option value="">Toàn hệ thống</option>
                  {workspace.entities.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.shortName}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label htmlFor="fb-details" className="block font-medium text-[#374151] mb-1">
                Nội dung chi tiết *
              </label>
              <textarea
                id="fb-details"
                rows={4}
                maxLength={1200}
                value={details}
                onChange={(e) => setDetails(e.target.value)}
                placeholder="Mô tả rõ dòng Sheet cần chỉnh hoặc biểu đồ bạn muốn bổ sung..."
                className="w-full px-3 py-2 border border-[#DCE2F2] rounded-[7px] text-[#111827] focus:outline-none focus:border-[#1D95D1]"
                required
              />
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-[7px] bg-[#1577AA] hover:bg-[#0F5E88] text-white font-medium disabled:opacity-60 transition-colors cursor-pointer"
            >
              <Send className="w-3.5 h-3.5" />
              {submitting ? 'Đang gửi...' : 'Gửi phản hồi'}
            </button>
          </form>
        </section>

        {/* Danh sách phản hồi */}
        <section className="lg:col-span-7 bg-white rounded-xl border border-[#DCE2F2] overflow-hidden">
          <div className="px-5 py-4 border-b border-[#E6EBF7] flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-sm font-semibold text-[#232B78]">
              Danh sách phản hồi ({visibleItems.length})
            </h2>
            <div className="flex items-center gap-1 p-1 bg-[#EEF1F9] rounded-lg">
              {(
                [
                  { id: 'ALL', label: 'Tất cả' },
                  { id: 'open', label: 'Mới gửi' },
                  { id: 'in_progress', label: 'Đang xử lý' },
                  { id: 'resolved', label: 'Đã xong' },
                ] as Array<{ id: 'ALL' | FeedbackStatus; label: string }>
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStatusFilter(tab.id)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md cursor-pointer ${
                    statusFilter === tab.id ? 'bg-white text-[#232B78] shadow-sm' : 'text-[#4B5563]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          <div className="divide-y divide-[#E6EBF7]">
            {visibleItems.length === 0 ? (
              <div className="p-8 text-center text-sm text-[#6B7280]">
                Chưa có phản hồi nào ở trạng thái này.
              </div>
            ) : (
              visibleItems.map((item) => {
                const st = STATUS_LABELS[item.status];
                const draftNote = adminDraftNotes[item.id] ?? item.adminNote ?? '';
                return (
                  <article key={item.id} className="p-5 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex flex-wrap items-center gap-2 text-[#6B7280]">
                        <span className="font-medium text-[#232B78]">
                          {CATEGORY_LABELS[item.category]}
                        </span>
                        {item.referenceCode && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono text-[#1577AA] font-semibold">
                              {item.referenceCode}
                            </span>
                          </>
                        )}
                        <span aria-hidden="true">·</span>
                        <span>{item.submittedByName}</span>
                      </div>
                      <span className={`font-semibold ${st.color}`}>{st.label}</span>
                    </div>

                    <h3 className="text-sm font-semibold text-[#111827]">{item.title}</h3>
                    <p className="text-xs text-[#4B5563] leading-relaxed">{item.details}</p>

                    {item.adminNote && !isAdmin && (
                      <div className="p-3 rounded-lg bg-[#EDF7FD] border border-[#1D95D1]/25 text-xs text-[#232B78]">
                        <strong>Phản hồi từ Admin:</strong> {item.adminNote}
                      </div>
                    )}

                    <div className="pt-1 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#6B7280] font-mono">
                      <span>{new Date(item.createdAt).toLocaleString('vi-VN')}</span>
                    </div>

                    {isAdmin && (
                      <div className="pt-3 border-t border-[#E6EBF7] space-y-2">
                        {statusUpdateError && (
                          <p className="text-[11px] text-[#DC2626]">{statusUpdateError}</p>
                        )}
                        <div className="flex flex-col sm:flex-row gap-2">
                          <input
                            type="text"
                            aria-label={`Ghi chú xử lý của Admin cho phản hồi ${item.title}`}
                            maxLength={600}
                            value={draftNote}
                            onChange={(e) =>
                              setAdminDraftNotes((prev) => ({
                                ...prev,
                                [item.id]: e.target.value,
                              }))
                            }
                            placeholder="Ghi chú xử lý của Admin..."
                            className="flex-1 px-3 py-1.5 text-xs border border-[#DCE2F2] rounded-[7px] focus:outline-none focus:border-[#1577AA]"
                          />
                          <div className="flex items-center gap-1.5 shrink-0">
                            {(['open', 'in_progress', 'resolved'] as FeedbackStatus[]).map((nextSt) => (
                              <button
                                key={nextSt}
                                type="button"
                                disabled={updatingId === item.id}
                                onClick={async () => {
                                  setStatusUpdateError(null);
                                  setUpdatingId(item.id);
                                  try {
                                    await updateFeedbackStatus(item.id, nextSt, draftNote);
                                  } catch (err) {
                                    setStatusUpdateError(
                                      err instanceof Error
                                        ? err.message
                                        : 'Không thể cập nhật trạng thái phản hồi.',
                                    );
                                  } finally {
                                    setUpdatingId(null);
                                  }
                                }}
                                className={`px-2.5 py-1.5 text-xs rounded-[7px] font-medium cursor-pointer disabled:opacity-60 transition-colors ${
                                  item.status === nextSt
                                    ? 'bg-[#232B78] text-white'
                                    : 'bg-[#EEF1F9] text-[#374151] hover:bg-[#DCE2F2]'
                                }`}
                              >
                                {STATUS_LABELS[nextSt].label}
                              </button>
                            ))}
                          </div>
                        </div>
                      </div>
                    )}
                  </article>
                );
              })
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
