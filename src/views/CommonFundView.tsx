import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  FileSpreadsheet,
  Plus,
  RefreshCw,
  ShieldCheck,
  Wallet,
} from 'lucide-react';
import { useFinance } from '../context/FinanceContext.tsx';
import { SheetSyncStatusBadge } from '../components/SheetSyncStatusBadge.tsx';

function formatVnd(amount: number): string {
  return `${Math.round(amount).toLocaleString('vi-VN')} ₫`;
}

const COMMON_FUND_CATEGORIES = [
  'Văn phòng phẩm & Đồ dùng chung',
  'Điện, nước, Internet & Dịch vụ tòa nhà',
  'Tiếp khách & Hội họp nội bộ',
  'Chuyển phát nhanh & Hậu cần',
  'Sửa chữa, bảo trì thiết bị',
  'Ứng hộ / Hoàn ứng quỹ chung',
  'Chi phí hành chính khác',
];

export const CommonFundView: React.FC = () => {
  const {
    mode,
    workspace,
    expenses,
    entityFilter,
    referenceDateISO,
    dataIsolation,
    effectivePermissions,
    createCommonFundExpenseWithSheetSync,
    retryCommonFundSheetWrite,
    setActiveTab,
  } = useFinance();

  const allowedEntities = useMemo(() => {
    if (effectivePermissions.allEntitiesAllowed) return workspace.entities;
    const set = new Set(effectivePermissions.allowedEntityIds);
    const filtered = workspace.entities.filter((e) => set.has(e.id));
    return filtered.length > 0 ? filtered : workspace.entities;
  }, [workspace.entities, effectivePermissions]);

  // Chỉ hiển thị dữ liệu Quỹ chi chung (sourceRole === 'shared_fund') — KHÔNG BAO GIỜ lộ tiền khách hàng / hợp đồng / ngân hàng
  const commonFundExpenses = useMemo(() => {
    return expenses
      .filter((e) => e.sourceRole === 'shared_fund')
      .filter((e) => entityFilter === 'ALL' || e.entityId === entityFilter)
      .sort((a, b) =>
        (b.incurredDate || b.dueDate || b.updatedAt).localeCompare(
          a.incurredDate || a.dueDate || a.updatedAt,
        ),
      );
  }, [expenses, entityFilter]);

  const summary = useMemo(() => {
    const monthPrefix = referenceDateISO.slice(0, 7);
    let totalPaid = 0;
    let totalPending = 0;
    let thisMonthTotal = 0;
    let syncAttentionCount = 0;

    for (const item of commonFundExpenses) {
      totalPaid += item.actualPaidAmount || 0;
      const remaining = Math.max(0, (item.plannedAmount || 0) - (item.actualPaidAmount || 0));
      totalPending += remaining;
      if ((item.incurredDate || item.dueDate || '').startsWith(monthPrefix)) {
        thisMonthTotal += item.plannedAmount || 0;
      }
      if (item.sheetWriteStatus === 'pending_sync' || item.sheetWriteStatus === 'write_error') {
        syncAttentionCount += 1;
      }
    }
    return {
      totalPaid,
      totalPending,
      thisMonthTotal,
      syncAttentionCount,
      count: commonFundExpenses.length,
    };
  }, [commonFundExpenses, referenceDateISO]);

  // Form nhập chi tiêu Quỹ chung (Nhập 1 lần -> Ghi về tab Nhật ký quỹ của KNA_Quy_chi_chung)
  const [date, setDate] = useState(referenceDateISO);
  const [entityId, setEntityId] = useState(
    entityFilter !== 'ALL' ? entityFilter : allowedEntities[0]?.id ?? 'KNA-HOLDINGS',
  );
  const [category, setCategory] = useState(COMMON_FUND_CATEGORIES[0]);
  const [vendor, setVendor] = useState('');
  const [description, setDescription] = useState('');
  const [amountInput, setAmountInput] = useState('');
  const [paymentStatus, setPaymentStatus] = useState<'paid' | 'pending'>('paid');
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [confirmLiveModalOpen, setConfirmLiveModalOpen] = useState(false);
  const [formFeedback, setFormFeedback] = useState<{ tone: 'success' | 'error'; text: string } | null>(
    null,
  );

  const parsedAmount = useMemo(() => {
    const digits = amountInput.replace(/[^\d]/g, '');
    return digits ? Number(digits) : 0;
  }, [amountInput]);

  const targetTabName = workspace.sheetTabNames?.commonFundJournal || 'Nhật ký quỹ';
  const configuredSheetUrl = workspace.driveLinks?.shared_fund?.url || '';

  const performSubmit = async () => {
    setConfirmLiveModalOpen(false);
    setFormFeedback(null);
    setSubmitting(true);
    try {
      const res = await createCommonFundExpenseWithSheetSync({
        date,
        entityId,
        category,
        vendor,
        description,
        amount: parsedAmount,
        paymentStatus,
        note,
      });
      if (res.ok) {
        setFormFeedback({ tone: 'success', text: res.message });
        setVendor('');
        setDescription('');
        setAmountInput('');
        setNote('');
      } else {
        setFormFeedback({ tone: 'error', text: res.message });
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormFeedback(null);
    if (!description.trim()) {
      setFormFeedback({ tone: 'error', text: 'Vui lòng nhập nội dung chi tiêu quỹ chung.' });
      return;
    }
    if (parsedAmount <= 0) {
      setFormFeedback({ tone: 'error', text: 'Vui lòng nhập số tiền lớn hơn 0.' });
      return;
    }
    if (mode === 'live') {
      setConfirmLiveModalOpen(true);
      return;
    }
    await performSubmit();
  };

  const handleRetry = async (expenseId: string) => {
    setRetryingId(expenseId);
    try {
      await retryCommonFundSheetWrite(expenseId);
    } finally {
      setRetryingId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="bg-white rounded-2xl border border-slate-200/90 p-5 shadow-sm flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-md bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 text-xs font-semibold text-emerald-800">
              <Wallet className="w-3.5 h-3.5" />
              Phân hệ Quỹ chung độc lập
            </span>
            <span className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-600">
              <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700" />
              KNA_Quy_chi_chung · Tab “{targetTabName}”
            </span>
          </div>
          <h1 className="text-xl font-bold text-slate-900">Quản lý Quỹ chi chung</h1>
          <p className="text-sm text-slate-600">
            Nhập mỗi khoản chi <strong>một lần duy nhất</strong> trên Web — hệ thống gắn mã dòng bất biến và tự động ghi về tab{' '}
            <strong>{targetTabName}</strong> của sổ <strong>KNA_Quy_chi_chung</strong>.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs text-slate-600 flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>Cô lập dữ liệu: Chỉ hiển thị sổ Quỹ chung</span>
          </div>
          <button
            type="button"
            onClick={() => setActiveTab('approvals')}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition"
          >
            Đề xuất bổ sung quỹ
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white rounded-2xl border border-slate-200/90 p-4 shadow-sm">
          <p className="text-xs font-medium text-slate-500">Tổng đã chi Quỹ chung</p>
          <p className="mt-1.5 text-2xl font-bold tabular-nums text-slate-900">
            {formatVnd(summary.totalPaid)}
          </p>
          <p className="mt-1 text-xs text-slate-500">{summary.count} khoản ghi nhận trong phạm vi</p>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200/90 p-4 shadow-sm">
          <p className="text-xs font-medium text-slate-500">
            Phát sinh tháng {referenceDateISO.slice(5, 7)}/{referenceDateISO.slice(0, 4)}
          </p>
          <p className="mt-1.5 text-2xl font-bold tabular-nums text-slate-900">
            {formatVnd(summary.thisMonthTotal)}
          </p>
          <p className="mt-1 text-xs text-slate-500">Tính theo ngày phát sinh chi tiêu</p>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200/90 p-4 shadow-sm">
          <p className="text-xs font-medium text-slate-500">Khoản chờ chi / chưa quyết toán</p>
          <p className="mt-1.5 text-2xl font-bold tabular-nums text-amber-700">
            {formatVnd(summary.totalPending)}
          </p>
          <p className="mt-1 text-xs text-slate-500">Theo dõi riêng biệt với ngân hàng</p>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200/90 p-4 shadow-sm">
          <p className="text-xs font-medium text-slate-500">Trạng thái ghi Google Sheets</p>
          <p
            className={`mt-1.5 text-2xl font-bold tabular-nums ${
              summary.syncAttentionCount > 0 ? 'text-rose-600' : 'text-emerald-700'
            }`}
          >
            {summary.syncAttentionCount > 0
              ? `${summary.syncAttentionCount} cần kiểm tra`
              : 'Đồng bộ ổn định'}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            {mode === 'demo'
              ? 'Chế độ Demo Sandbox (không ghi Sheets thật)'
              : 'Ghi qua dịch vụ máy chủ có đối chiếu ngược'}
          </p>
        </div>
      </div>

      {/* Main 2-column workspace: Entry Form + Journal Table */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left: Direct Entry Form */}
        <div className="xl:col-span-4 bg-white rounded-2xl border border-slate-200/90 shadow-sm overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 bg-slate-50/70">
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Plus className="w-4 h-4 text-emerald-600" />
              Ghi nhận chi tiêu Quỹ chung
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Tự động gắn mã bất biến &amp; ghi về tab <strong>{targetTabName}</strong>.
            </p>
          </div>

          {!dataIsolation.canWriteCommonFund ? (
            <div className="p-5 text-sm text-slate-600 space-y-2">
              <p className="font-semibold text-slate-800">Chế độ chỉ xem</p>
              <p className="text-xs text-slate-500">
                Tài khoản của bạn hiện chỉ có quyền xem sổ Quỹ chung và chưa được cấp quyền nhập mới.
              </p>
            </div>
          ) : (
            <form onSubmit={handleFormSubmit} className="p-5 space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Ngày chi <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="date"
                    value={date}
                    onChange={(e) => setDate(e.target.value)}
                    required
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Pháp nhân <span className="text-rose-500">*</span>
                  </label>
                  <select
                    value={entityId}
                    onChange={(e) => setEntityId(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
                  >
                    {allowedEntities.map((ent) => (
                      <option key={ent.id} value={ent.id}>
                        {ent.shortName}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Hạng mục chi
                </label>
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
                >
                  {COMMON_FUND_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Nội dung chi tiêu <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="VD: Mua giấy in A4 và nước uống văn phòng tháng 12"
                  required
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Số tiền (VNĐ) <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={amountInput}
                    onChange={(e) => {
                      const raw = e.target.value.replace(/[^\d]/g, '');
                      setAmountInput(raw ? Number(raw).toLocaleString('vi-VN') : '');
                    }}
                    placeholder="1.500.000"
                    required
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold tabular-nums text-slate-900 focus:border-blue-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Trạng thái chi
                  </label>
                  <select
                    value={paymentStatus}
                    onChange={(e) => setPaymentStatus(e.target.value as 'paid' | 'pending')}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
                  >
                    <option value="paid">Đã chi từ quỹ</option>
                    <option value="pending">Chờ chi / tạm ứng</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Nhà cung cấp / Người nhận tiền
                </label>
                <input
                  type="text"
                  value={vendor}
                  onChange={(e) => setVendor(e.target.value)}
                  placeholder="VD: Văn phòng phẩm Hồng Hà"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Ghi chú chứng từ (tùy chọn)
                </label>
                <input
                  type="text"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="Số hóa đơn / biên nhận..."
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
                />
              </div>

              {formFeedback && (
                <div
                  className={`rounded-xl border px-3.5 py-2.5 text-xs flex items-start gap-2 ${
                    formFeedback.tone === 'success'
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                      : 'border-rose-200 bg-rose-50 text-rose-700'
                  }`}
                >
                  {formFeedback.tone === 'success' ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  )}
                  <span>{formFeedback.text}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50 transition"
              >
                {submitting ? (
                  <>
                    <RefreshCw className="w-4 h-4 animate-spin" />
                    Đang lưu &amp; đồng bộ Sheets...
                  </>
                ) : (
                  <>
                    <Plus className="w-4 h-4" />
                    Lưu chi tiêu &amp; Ghi Nhật ký quỹ
                  </>
                )}
              </button>

              <p className="text-[11px] text-slate-500 leading-relaxed">
                Bảo vệ 7 lớp: kiểm tra quyền server · kiểm tra khóa sổ kỳ · chống ghi trùng bấm đúp · giữ nguyên công thức/vùng bảo vệ · đối chiếu đọc ngược sau ghi.
              </p>
            </form>
          )}
        </div>

        {/* Right: Common Fund Journal Table */}
        <div className="xl:col-span-8 bg-white rounded-2xl border border-slate-200/90 shadow-sm overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                Nhật ký chi tiêu Quỹ chung ({commonFundExpenses.length})
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Mỗi dòng có mã bất biến riêng (KNA Row ID) và trạng thái đồng bộ trực tiếp về KNA_Quy_chi_chung.
              </p>
            </div>
            {configuredSheetUrl && (
              <span className="text-[11px] text-slate-500 font-mono truncate max-w-[260px]">
                Nguồn: KNA_Quy_chi_chung
              </span>
            )}
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  <th className="py-3 px-4">Ngày / Mã dòng</th>
                  <th className="py-3 px-4">Nội dung &amp; Hạng mục</th>
                  <th className="py-3 px-4">Pháp nhân</th>
                  <th className="py-3 px-4 text-right">Số tiền</th>
                  <th className="py-3 px-4">Trạng thái Google Sheets</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {commonFundExpenses.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-10 text-center text-sm text-slate-500">
                      Chưa có khoản chi Quỹ chung nào trong phạm vi đang chọn.
                    </td>
                  </tr>
                ) : (
                  commonFundExpenses.map((item) => {
                    const ent = workspace.entities.find((e) => e.id === item.entityId);
                    return (
                      <tr key={item.id} className="hover:bg-slate-50/70 transition">
                        <td className="py-3 px-4 align-top whitespace-nowrap">
                          <div className="text-xs font-semibold text-slate-900">
                            {item.incurredDate || item.dueDate}
                          </div>
                          <div className="text-[11px] font-mono text-slate-500 mt-0.5">
                            {item.code}
                          </div>
                          {item.knaRowId && (
                            <div className="text-[10px] font-mono text-slate-400">
                              ID: {item.knaRowId}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-4 align-top">
                          <div className="font-medium text-slate-900 leading-snug">
                            {item.description}
                          </div>
                          <div className="text-xs text-slate-500 mt-0.5">
                            {item.category} · {item.vendor}
                          </div>
                        </td>
                        <td className="py-3 px-4 align-top whitespace-nowrap">
                          <span className="inline-flex rounded-md bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
                            {ent?.shortName || item.entityId}
                          </span>
                        </td>
                        <td className="py-3 px-4 align-top text-right whitespace-nowrap">
                          <div className="font-bold tabular-nums text-slate-900">
                            {formatVnd(item.plannedAmount)}
                          </div>
                          <div
                            className={`text-[11px] font-medium mt-0.5 ${
                              item.status === 'paid' ? 'text-emerald-700' : 'text-amber-700'
                            }`}
                          >
                            {item.status === 'paid' ? 'Đã chi' : 'Chờ chi'}
                          </div>
                        </td>
                        <td className="py-3 px-4 align-top">
                          <SheetSyncStatusBadge
                            status={item.sheetWriteStatus}
                            updatedRange={item.sheetUpdatedRange}
                            errorMessage={item.sheetWriteError}
                            sandboxMode={item.sheetSandboxMode}
                            readbackVerified={item.sheetReadbackVerified}
                            attempts={item.sheetWriteAttempts}
                            retrying={retryingId === item.id}
                            onRetry={
                              item.sheetWriteStatus === 'write_error' ||
                              item.sheetWriteStatus === 'pending_sync'
                                ? () => handleRetry(item.id)
                                : undefined
                            }
                          />
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Live Write Explicit Confirmation Modal */}
      {confirmLiveModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 max-w-md w-full p-6 shadow-xl space-y-4">
            <h3 className="text-base font-bold text-slate-900">
              Xác nhận ghi chi tiêu về KNA_Quy_chi_chung
            </h3>
            <p className="text-sm text-slate-600 leading-relaxed">
              Khoản chi <strong>{description}</strong> trị giá{' '}
              <strong>{formatVnd(parsedAmount)}</strong> sẽ được lưu kèm mã bất biến và gửi qua dịch vụ máy chủ tới tab{' '}
              <strong>{targetTabName}</strong>.
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfirmLiveModalOpen(false)}
                className="rounded-xl border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Hủy
              </button>
              <button
                type="button"
                onClick={performSubmit}
                className="rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
              >
                Xác nhận lưu &amp; ghi
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
