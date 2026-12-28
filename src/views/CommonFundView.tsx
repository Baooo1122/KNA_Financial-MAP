import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock,
  FileSpreadsheet,
  Link2,
  Plus,
  RefreshCw,
  ShieldCheck,
  Wallet,
} from 'lucide-react';
import { useFinance } from '../context/FinanceContext.tsx';
import { SheetSyncStatusBadge } from '../components/SheetSyncStatusBadge.tsx';
import { computeCommonFundBalanceSummary } from '../domain/commonFundSummary.ts';
import {
  COMMON_FUND_BENEFICIARY_UNITS,
  COMMON_FUND_EXPENSE_GROUPS,
  COMMON_FUND_VOUCHER_STATUSES,
  computeRemainingAmountForOriginalTx,
  type CommonFundBeneficiaryUnit,
  type CommonFundExpenseGroup,
  type CommonFundOperationKind,
  type CommonFundVoucherStatus,
  type OriginalTxReferenceRow,
} from '../domain/commonFundSchema.ts';

function formatVnd(amount: number): string {
  return `${Math.round(amount).toLocaleString('vi-VN')} ₫`;
}

function formatNullableVnd(amount: number | null): string {
  if (amount === null || !Number.isFinite(amount)) return 'Thiếu dữ liệu nguồn';
  return formatVnd(amount);
}

const OPERATION_MODES: Array<{
  id: CommonFundOperationKind;
  label: string;
  shortLabel: string;
  helper: string;
}> = [
  {
    id: 'actual_fund_expense',
    label: 'Chi thực tế từ quỹ',
    shortLabel: 'Chi từ quỹ',
    helper: 'Ghi nhận khoản đã chi bằng Tiền quỹ vào sổ Nhật ký quỹ.',
  },
  {
    id: 'personal_advance_expense',
    label: 'Tôi ứng trước (Ứng hộ)',
    shortLabel: 'Tôi ứng trước',
    helper: 'Cá nhân ứng tiền trả trước — sổ ghi Nguồn thanh toán là Ứng hộ cá nhân.',
  },
  {
    id: 'advance_reimbursement',
    label: 'Bù ứng hộ',
    shortLabel: 'Bù ứng hộ',
    helper: 'Chi tiền quỹ để hoàn trả lại khoản cá nhân đã ứng trước (liên kết giao dịch gốc).',
  },
  {
    id: 'expense_refund',
    label: 'Hoàn chi',
    shortLabel: 'Hoàn chi',
    helper: 'Nhà cung cấp hoàn lại tiền cho một khoản chi đã phát sinh (liên kết giao dịch gốc).',
  },
  {
    id: 'planned_unpaid',
    label: 'Khoản dự kiến chưa chi',
    shortLabel: 'Dự kiến chưa chi',
    helper: 'Lưu theo dõi nội bộ, chưa ghi thành khoản chi thực tế vào Nhật ký quỹ.',
  },
];

export const CommonFundView: React.FC = () => {
  const {
    mode,
    workspace,
    expenses,
    nineTabBundle,
    entityFilter,
    referenceDateISO,
    dataIsolation,
    effectivePermissions,
    canConfirmCommonFundVoucher,
    createCommonFundExpenseWithSheetSync,
    retryCommonFundSheetWrite,
    updateCommonFundVoucherStatus,
    setActiveTab,
  } = useFinance();

  const allowedEntities = useMemo(() => {
    if (effectivePermissions.allEntitiesAllowed) return workspace.entities;
    const set = new Set(effectivePermissions.allowedEntityIds);
    const filtered = workspace.entities.filter((e) => set.has(e.id));
    return filtered.length > 0 ? filtered : workspace.entities;
  }, [workspace.entities, effectivePermissions]);

  // Toàn bộ bản ghi Quỹ chung (tách riêng thực chi/đối trừ và khoản dự kiến chưa chi)
  const allSharedFundRecords = useMemo(() => {
    return expenses
      .filter((e) => e.sourceRole === 'shared_fund')
      .filter((e) => entityFilter === 'ALL' || e.entityId === entityFilter)
      .sort((a, b) =>
        (b.incurredDate || b.dueDate || b.updatedAt).localeCompare(
          a.incurredDate || a.dueDate || a.updatedAt,
        ),
      );
  }, [expenses, entityFilter]);

  const actualJournalRecords = useMemo(
    () =>
      allSharedFundRecords.filter(
        (item) => item.commonFundOperationKind !== 'planned_unpaid',
      ),
    [allSharedFundRecords],
  );

  const plannedUnpaidRecords = useMemo(
    () =>
      allSharedFundRecords.filter(
        (item) => item.commonFundOperationKind === 'planned_unpaid',
      ),
    [allSharedFundRecords],
  );

  // Tập hợp dòng gốc (gồm từ 9-tab bundle & các giao dịch đã ghi nhận trên phiên hiện tại) để đối chiếu cột P
  const originalTxReferenceRows = useMemo<OriginalTxReferenceRow[]>(() => {
    const byId = new Map<string, OriginalTxReferenceRow>();
    for (const item of actualJournalRecords) {
      const fixedId = item.sheetFixedRowId || item.code;
      if (!fixedId) continue;
      byId.set(fixedId, {
        fixedId,
        txType: item.commonFundTxType || 'Chi',
        amount: item.plannedAmount,
        paymentSource: item.commonFundPaymentSource || 'Tiền quỹ',
        originalTxId: item.commonFundOriginalTxId,
      });
    }
    if (nineTabBundle?.fundJournal) {
      for (const row of nineTabBundle.fundJournal) {
        const fixedId = row.fixedId?.trim();
        if (!fixedId || byId.has(fixedId)) continue;
        byId.set(fixedId, {
          fixedId,
          txType: row.txType || 'Chi',
          amount: Math.abs(row.amount || 0),
          paymentSource: row.paymentSource || 'Tiền quỹ',
          originalTxId: row.originalTxId || '',
        });
      }
    }
    return Array.from(byId.values());
  }, [actualJournalRecords, nineTabBundle?.fundJournal]);

  const balanceSummary = useMemo(
    () =>
      computeCommonFundBalanceSummary({
        expenses: actualJournalRecords,
        fundClosings: nineTabBundle?.fundClosings,
        fundJournal: nineTabBundle?.fundJournal,
        entityFilter,
      }),
    [actualJournalRecords, nineTabBundle?.fundClosings, nineTabBundle?.fundJournal, entityFilter],
  );

  // Form Chị A theo đúng nghiệp vụ chuẩn KNA_Quy_chi_chung
  const [operationKind, setOperationKind] = useState<CommonFundOperationKind>('actual_fund_expense');
  const [date, setDate] = useState(referenceDateISO);
  const [entityId, setEntityId] = useState(
    entityFilter !== 'ALL' ? entityFilter : allowedEntities[0]?.id ?? 'KNA-HOLDINGS',
  );
  const [expenseGroup, setExpenseGroup] = useState<CommonFundExpenseGroup>('Văn phòng phẩm');
  const [beneficiaryUnit, setBeneficiaryUnit] =
    useState<CommonFundBeneficiaryUnit>('Hành chính');
  const [vendor, setVendor] = useState('');
  const [description, setDescription] = useState('');
  const [amountInput, setAmountInput] = useState('');
  const [voucherLink, setVoucherLink] = useState('');
  const [originalTxId, setOriginalTxId] = useState('');
  const [note, setNote] = useState('');
  const [voucherStatus, setVoucherStatus] = useState<CommonFundVoucherStatus>('Chờ kiểm tra');
  const [submitting, setSubmitting] = useState(false);
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [confirmLiveModalOpen, setConfirmLiveModalOpen] = useState(false);
  const [historyTab, setHistoryTab] = useState<'journal' | 'planned'>('journal');
  const [formFeedback, setFormFeedback] = useState<{
    tone: 'success' | 'error' | 'info';
    text: string;
  } | null>(null);

  const parsedAmount = useMemo(() => {
    const digits = amountInput.replace(/[^\d]/g, '');
    return digits ? Number(digits) : 0;
  }, [amountInput]);

  const activeModeMeta =
    OPERATION_MODES.find((m) => m.id === operationKind) ?? OPERATION_MODES[0];

  const needsOriginalTxLink =
    operationKind === 'advance_reimbursement' || operationKind === 'expense_refund';

  // Danh sách giao dịch gốc đủ điều kiện để liên kết cột P
  const eligibleOriginalTxOptions = useMemo(() => {
    if (!needsOriginalTxLink) return [];
    const targetType = operationKind === 'advance_reimbursement' ? 'Bù ứng hộ' : 'Hoàn chi';
    return originalTxReferenceRows
      .filter((row) => {
        if (operationKind === 'advance_reimbursement') {
          return row.txType === 'Chi' && row.paymentSource === 'Ứng hộ cá nhân';
        }
        return row.txType === 'Chi';
      })
      .map((row) => {
        const balance = computeRemainingAmountForOriginalTx({
          originalFixedId: row.fixedId,
          targetTxType: targetType,
          existingRows: originalTxReferenceRows,
        });
        const matchingExpense = actualJournalRecords.find(
          (e) => (e.sheetFixedRowId || e.code) === row.fixedId,
        );
        return {
          ...row,
          remainingAmount: balance.remainingAmount,
          label: matchingExpense
            ? `${row.fixedId} · ${matchingExpense.description} (Còn ${formatVnd(balance.remainingAmount)})`
            : `${row.fixedId} · Còn lại ${formatVnd(balance.remainingAmount)}`,
        };
      })
      .filter((row) => row.remainingAmount > 0);
  }, [needsOriginalTxLink, operationKind, originalTxReferenceRows, actualJournalRecords]);

  const selectedOriginalBalance = useMemo(() => {
    if (!needsOriginalTxLink || !originalTxId.trim()) return null;
    const targetType = operationKind === 'advance_reimbursement' ? 'Bù ứng hộ' : 'Hoàn chi';
    return computeRemainingAmountForOriginalTx({
      originalFixedId: originalTxId.trim(),
      targetTxType: targetType,
      existingRows: originalTxReferenceRows,
    });
  }, [needsOriginalTxLink, originalTxId, operationKind, originalTxReferenceRows]);

  const targetTabName = workspace.sheetTabNames?.commonFundJournal || 'Nhật ký quỹ';

  const resolvedTxTypeLabel =
    operationKind === 'advance_reimbursement'
      ? 'Bù ứng hộ'
      : operationKind === 'expense_refund'
        ? 'Hoàn chi'
        : 'Chi';

  const resolvedPaymentSourceLabel =
    operationKind === 'personal_advance_expense' ? 'Ứng hộ cá nhân' : 'Tiền quỹ';

  const validateBeforeSubmit = (): string | null => {
    if (!description.trim()) return 'Vui lòng nhập nội dung giao dịch Quỹ chung.';
    if (parsedAmount <= 0) return 'Vui lòng nhập số tiền lớn hơn 0.';
    if (needsOriginalTxLink) {
      if (!originalTxId.trim()) {
        return operationKind === 'advance_reimbursement'
          ? 'Bù ứng hộ bắt buộc chọn giao dịch ứng hộ gốc.'
          : 'Hoàn chi bắt buộc chọn giao dịch chi gốc.';
      }
      if (selectedOriginalBalance && !selectedOriginalBalance.found) {
        return `Không tìm thấy giao dịch gốc "${originalTxId.trim()}".`;
      }
      if (
        selectedOriginalBalance &&
        selectedOriginalBalance.found &&
        parsedAmount > selectedOriginalBalance.remainingAmount
      ) {
        return `Số tiền (${formatVnd(parsedAmount)}) vượt quá phần còn lại (${formatVnd(
          selectedOriginalBalance.remainingAmount,
        )}) của giao dịch gốc ${originalTxId.trim()}.`;
      }
    }
    return null;
  };

  const performSubmit = async () => {
    if (submitting) return;
    setConfirmLiveModalOpen(false);
    setFormFeedback(null);
    setSubmitting(true);
    try {
      const res = await createCommonFundExpenseWithSheetSync({
        date,
        entityId,
        operationKind,
        txType: resolvedTxTypeLabel,
        expenseGroup,
        vendor,
        description,
        amount: parsedAmount,
        paymentSource: operationKind === 'personal_advance_expense' ? 'Tôi ứng trước' : 'Tiền quỹ',
        beneficiaryUnit,
        voucherLink,
        originalTxId: needsOriginalTxLink ? originalTxId.trim() : undefined,
        voucherStatus: canConfirmCommonFundVoucher ? voucherStatus : 'Chờ kiểm tra',
        note,
      });
      if (res.ok) {
        setFormFeedback({
          tone: operationKind === 'planned_unpaid' ? 'info' : 'success',
          text: res.message,
        });
        setVendor('');
        setDescription('');
        setAmountInput('');
        setVoucherLink('');
        setOriginalTxId('');
        setNote('');
        if (operationKind === 'planned_unpaid') {
          setHistoryTab('planned');
        } else {
          setHistoryTab('journal');
        }
      } else {
        setFormFeedback({ tone: 'error', text: res.message });
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setFormFeedback(null);
    const err = validateBeforeSubmit();
    if (err) {
      setFormFeedback({ tone: 'error', text: err });
      return;
    }
    if (mode === 'live' && operationKind !== 'planned_unpaid') {
      setConfirmLiveModalOpen(true);
      return;
    }
    await performSubmit();
  };

  const handleRetry = async (expenseId: string) => {
    if (retryingId) return;
    setRetryingId(expenseId);
    try {
      await retryCommonFundSheetWrite(expenseId);
    } finally {
      setRetryingId(null);
    }
  };

  return (
    <div className="space-y-5 pb-8 min-w-0 max-w-full overflow-x-hidden">
      {/* Tiêu đề vận hành gọn gàng */}
      <div className="bg-white rounded-2xl border border-[#DCE2F2] p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 min-w-0">
        <div className="space-y-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2 text-xs text-[#475569]">
            <span className="inline-flex items-center gap-1.5 font-semibold text-[#15803D]">
              <Wallet className="w-3.5 h-3.5 shrink-0" />
              Quỹ chi chung
            </span>
            <span className="text-[#CBD5E1]" aria-hidden="true">
              ·
            </span>
            <span className="inline-flex items-center gap-1">
              <FileSpreadsheet className="w-3.5 h-3.5 text-[#1577AA] shrink-0" />
              KNA_Quy_chi_chung ({targetTabName})
            </span>
          </div>
          <h1 className="font-editorial text-xl sm:text-[22px] font-semibold text-[#232B78]">
            Quản lý Quỹ chi chung
          </h1>
          <p className="text-sm text-[#475569]">
            Ghi nhận chi thực tế, cá nhân ứng trước, bù ứng hộ, hoàn chi và theo dõi khoản dự kiến chưa chi.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setActiveTab('approvals')}
          className="min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#DCE2F2] bg-white px-4 py-2 text-xs font-semibold text-[#232B78] hover:bg-[#F7F9FC] transition shrink-0 cursor-pointer"
        >
          Đề xuất bổ sung quỹ
          <ArrowRight className="w-3.5 h-3.5 shrink-0" />
        </button>
      </div>

      {/* Không gian vận hành chính: Form nhập liệu (cột trái) + Số dư & Lịch sử (cột phải) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start min-w-0">
        {/* Cột trái: Form Chị A với 5 nghiệp vụ rõ ràng */}
        <div className="xl:col-span-5 bg-white rounded-2xl border border-[#DCE2F2] overflow-hidden min-w-0">
          <div className="px-4 sm:px-5 py-3.5 border-b border-[#E6EBF7] bg-[#F8FAFD]">
            <h2 className="text-sm font-semibold text-[#232B78] flex items-center gap-2">
              <Plus className="w-4 h-4 text-[#1577AA] shrink-0" />
              Nhập giao dịch Quỹ chung
            </h2>
            <p className="mt-0.5 text-xs text-[#64748B]">{activeModeMeta.helper}</p>
          </div>

          {!dataIsolation.canWriteCommonFund ? (
            <div className="p-5 text-sm text-[#475569] space-y-1.5">
              <p className="font-semibold text-[#232B78]">Chế độ chỉ xem</p>
              <p className="text-xs text-[#64748B]">
                Tài khoản của bạn hiện chỉ có quyền xem sổ Quỹ chung và chưa được cấp quyền nhập mới.
              </p>
            </div>
          ) : (
            <form onSubmit={handleFormSubmit} className="p-4 sm:p-5 space-y-3.5">
              {/* Chọn 1 trong 5 nghiệp vụ */}
              <div>
                <label className="block text-xs font-semibold text-[#334155] mb-1.5">
                  Loại nghiệp vụ <span className="text-[#DC2626]">*</span>
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                  {OPERATION_MODES.map((m) => {
                    const active = operationKind === m.id;
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => {
                          setOperationKind(m.id);
                          setOriginalTxId('');
                          setFormFeedback(null);
                        }}
                        className={`min-h-[40px] rounded-lg border px-2.5 py-1.5 text-xs font-semibold text-left transition cursor-pointer ${
                          active
                            ? 'border-[#232B78] bg-[#EEF2FF] text-[#232B78]'
                            : 'border-[#DCE2F2] bg-white text-[#475569] hover:bg-[#F8FAFD]'
                        }`}
                      >
                        {m.shortLabel}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Tóm tắt cột tự động ánh xạ */}
              {operationKind !== 'planned_unpaid' ? (
                <div className="rounded-xl bg-[#F8FAFD] border border-[#E6EBF7] px-3 py-2 text-[11px] text-[#475569] flex flex-wrap gap-x-4 gap-y-1">
                  <span>
                    Loại GD: <strong className="text-[#232B78]">{resolvedTxTypeLabel}</strong>
                  </span>
                  <span>
                    Nguồn thanh toán:{' '}
                    <strong className="text-[#1577AA]">{resolvedPaymentSourceLabel}</strong>
                  </span>
                </div>
              ) : (
                <div className="rounded-xl bg-[#FFFBEB] border border-[#FDE68A] px-3 py-2 text-[11px] text-[#92400E] flex items-start gap-2">
                  <Clock className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span>
                    Khoản dự kiến chưa chi chỉ lưu trong tab <strong>Dự kiến chưa chi</strong> để theo dõi, không tự động ghi vào <strong>{targetTabName}</strong>.
                  </span>
                </div>
              )}

              {/* Liên kết giao dịch gốc (Cột P) cho Bù ứng hộ & Hoàn chi */}
              {needsOriginalTxLink && (
                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold text-[#334155]">
                    Giao dịch gốc cần đối trừ (Cột P) <span className="text-[#DC2626]">*</span>
                  </label>
                  {eligibleOriginalTxOptions.length > 0 ? (
                    <select
                      value={originalTxId}
                      onChange={(e) => setOriginalTxId(e.target.value)}
                      required
                      className="w-full min-h-[44px] rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm text-[#111827] focus:border-[#1577AA] focus:outline-none"
                    >
                      <option value="">-- Chọn giao dịch gốc còn số dư --</option>
                      {eligibleOriginalTxOptions.map((opt) => (
                        <option key={opt.fixedId} value={opt.fixedId}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      type="text"
                      value={originalTxId}
                      onChange={(e) => setOriginalTxId(e.target.value)}
                      placeholder="Nhập ID gốc trên sổ (VD: Q-000012)"
                      required
                      className="w-full min-h-[44px] rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm font-mono text-[#111827] focus:border-[#1577AA] focus:outline-none"
                    />
                  )}
                  {selectedOriginalBalance && selectedOriginalBalance.found && (
                    <p className="text-[11px] text-[#1577AA] font-medium">
                      Gốc: {formatVnd(selectedOriginalBalance.originalAmount)} · Đã đối trừ:{' '}
                      {formatVnd(selectedOriginalBalance.usedAmount)} · Còn tối đa:{' '}
                      <strong>{formatVnd(selectedOriginalBalance.remainingAmount)}</strong>
                    </p>
                  )}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#334155] mb-1">
                    Ngày chi <span className="text-[#DC2626]">*</span>
                  </label>
                  <input
                    type="date"
                    value={date}
                    onChange={(e) => setDate(e.target.value)}
                    required
                    className="w-full min-h-[44px] rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm text-[#111827] focus:border-[#1577AA] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#334155] mb-1">
                    Số tiền (VNĐ) <span className="text-[#DC2626]">*</span>
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={amountInput}
                    onChange={(e) => {
                      const raw = e.target.value.replace(/[^\d]/g, '');
                      setAmountInput(raw ? Number(raw).toLocaleString('vi-VN') : '');
                    }}
                    placeholder="350.000"
                    required
                    className="w-full min-h-[44px] rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm font-semibold font-mono tabular-nums text-[#111827] focus:border-[#1577AA] focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#334155] mb-1">
                  Nội dung <span className="text-[#DC2626]">*</span>
                </label>
                <input
                  type="text"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="VD: Mua giấy in A4 và nước uống văn phòng"
                  required
                  className="w-full min-h-[44px] rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm text-[#111827] focus:border-[#1577AA] focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#334155] mb-1">
                    Nhóm chi <span className="text-[#DC2626]">*</span>
                  </label>
                  <select
                    value={expenseGroup}
                    onChange={(e) =>
                      setExpenseGroup(e.target.value as CommonFundExpenseGroup)
                    }
                    className="w-full min-h-[44px] rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm text-[#111827] focus:border-[#1577AA] focus:outline-none"
                  >
                    {COMMON_FUND_EXPENSE_GROUPS.map((grp) => (
                      <option key={grp} value={grp}>
                        {grp}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#334155] mb-1">
                    Đơn vị hưởng chi <span className="text-[#DC2626]">*</span>
                  </label>
                  <select
                    value={beneficiaryUnit}
                    onChange={(e) =>
                      setBeneficiaryUnit(e.target.value as CommonFundBeneficiaryUnit)
                    }
                    className="w-full min-h-[44px] rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm text-[#111827] focus:border-[#1577AA] focus:outline-none"
                  >
                    {COMMON_FUND_BENEFICIARY_UNITS.map((unit) => (
                      <option key={unit} value={unit}>
                        {unit}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#334155] mb-1">
                    Người nhận / NCC
                  </label>
                  <input
                    type="text"
                    value={vendor}
                    onChange={(e) => setVendor(e.target.value)}
                    placeholder="VD: VPP Hồng Hà"
                    className="w-full min-h-[44px] rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm text-[#111827] focus:border-[#1577AA] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#334155] mb-1">
                    Pháp nhân ghi nhận
                  </label>
                  <select
                    value={entityId}
                    onChange={(e) => setEntityId(e.target.value)}
                    className="w-full min-h-[44px] rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm text-[#111827] focus:border-[#1577AA] focus:outline-none"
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
                <label className="block text-xs font-semibold text-[#334155] mb-1">
                  Chứng từ / link (tùy chọn)
                </label>
                <div className="relative">
                  <Link2 className="w-4 h-4 text-[#94A3B8] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={voucherLink}
                    onChange={(e) => setVoucherLink(e.target.value)}
                    placeholder="Dán link hóa đơn / ảnh biên nhận..."
                    className="w-full min-h-[44px] rounded-lg border border-[#CBD5E1] pl-9 pr-3 py-2 text-sm text-[#111827] focus:border-[#1577AA] focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className={canConfirmCommonFundVoucher ? '' : 'sm:col-span-2'}>
                  <label className="block text-xs font-semibold text-[#334155] mb-1">
                    Ghi chú (tùy chọn)
                  </label>
                  <input
                    type="text"
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder="Ghi chú bổ sung..."
                    className="w-full min-h-[44px] rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm text-[#111827] focus:border-[#1577AA] focus:outline-none"
                  />
                </div>

                {canConfirmCommonFundVoucher && operationKind !== 'planned_unpaid' && (
                  <div>
                    <label className="block text-xs font-semibold text-[#334155] mb-1 flex items-center gap-1">
                      <ShieldCheck className="w-3.5 h-3.5 text-[#15803D]" />
                      Xác nhận chứng từ
                    </label>
                    <select
                      value={voucherStatus}
                      onChange={(e) =>
                        setVoucherStatus(e.target.value as CommonFundVoucherStatus)
                      }
                      className="w-full min-h-[44px] rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm text-[#111827] focus:border-[#1577AA] focus:outline-none"
                    >
                      {COMMON_FUND_VOUCHER_STATUSES.map((st) => (
                        <option key={st} value={st}>
                          {st}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>

              {formFeedback && (
                <div
                  role="status"
                  className={`rounded-xl border px-3.5 py-2.5 text-xs flex items-start gap-2 ${
                    formFeedback.tone === 'success'
                      ? 'border-[#BBF7D0] bg-[#ECFDF5] text-[#166534]'
                      : formFeedback.tone === 'info'
                        ? 'border-[#BFDBFE] bg-[#EFF6FF] text-[#1D4ED8]'
                        : 'border-[#FECACA] bg-[#FEF2F2] text-[#991B1B]'
                  }`}
                >
                  {formFeedback.tone === 'success' ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                  ) : formFeedback.tone === 'info' ? (
                    <Clock className="w-4 h-4 shrink-0 mt-0.5" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  )}
                  <span>{formFeedback.text}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="w-full min-h-[46px] inline-flex items-center justify-center gap-2 rounded-xl bg-[#232B78] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#1A2060] disabled:opacity-50 transition cursor-pointer"
              >
                {submitting ? (
                  <>
                    <RefreshCw className="w-4 h-4 animate-spin" />
                    Đang lưu...
                  </>
                ) : (
                  <>
                    <Plus className="w-4 h-4" />
                    {operationKind === 'planned_unpaid'
                      ? 'Lưu khoản dự kiến chưa chi'
                      : `Lưu ${activeModeMeta.shortLabel}`}
                  </>
                )}
              </button>
            </form>
          )}
        </div>

        {/* Cột phải: Số dư nguồn + Lịch sử Nhật ký quỹ / Khoản dự kiến */}
        <div className="xl:col-span-7 space-y-5 min-w-0">
          {/* 5 chỉ số số dư Quỹ chung (không suy diễn khi thiếu nguồn) */}
          <section
            aria-label="Tổng hợp số dư Quỹ chung"
            className="bg-white rounded-2xl border border-[#DCE2F2] p-4 space-y-3 min-w-0"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-[#232B78]">Tổng hợp số dư Quỹ chung</h2>
              {!balanceSummary.hasCompleteBalanceSource && (
                <span className="text-xs text-[#9A4A10] font-medium">
                  Một số chỉ số đang thiếu dữ liệu nguồn — không tự ước tính
                </span>
              )}
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
              <div className="rounded-xl border border-[#E6EBF7] bg-[#FBFDFE] p-3">
                <p className="text-[11px] font-medium text-[#64748B]">Số dư quỹ đầu kỳ</p>
                <p
                  className={`mt-1 text-sm font-bold font-mono tabular-nums ${
                    balanceSummary.openingBalance === null
                      ? 'text-[#9A4A10] text-xs font-sans font-semibold'
                      : 'text-[#232B78]'
                  }`}
                >
                  {formatNullableVnd(balanceSummary.openingBalance)}
                </p>
              </div>

              <div className="rounded-xl border border-[#E6EBF7] bg-[#FBFDFE] p-3">
                <p className="text-[11px] font-medium text-[#64748B]">Tiền được cấp</p>
                <p
                  className={`mt-1 text-sm font-bold font-mono tabular-nums ${
                    balanceSummary.replenishmentTotal === null
                      ? 'text-[#9A4A10] text-xs font-sans font-semibold'
                      : 'text-[#1577AA]'
                  }`}
                >
                  {formatNullableVnd(balanceSummary.replenishmentTotal)}
                </p>
              </div>

              <div className="rounded-xl border border-[#E6EBF7] bg-[#FBFDFE] p-3">
                <p className="text-[11px] font-medium text-[#64748B]">Thực chi quỹ</p>
                <p className="mt-1 text-sm font-bold font-mono tabular-nums text-[#111827]">
                  {formatVnd(balanceSummary.actualSpent)}
                </p>
              </div>

              <div className="rounded-xl border border-[#E6EBF7] bg-[#FBFDFE] p-3">
                <p className="text-[11px] font-medium text-[#64748B]">Số dư hiện tại</p>
                <p
                  className={`mt-1 text-sm font-bold font-mono tabular-nums ${
                    balanceSummary.currentBalance === null
                      ? 'text-[#9A4A10] text-xs font-sans font-semibold'
                      : balanceSummary.currentBalance < 0
                        ? 'text-[#DC2626]'
                        : 'text-[#15803D]'
                  }`}
                >
                  {formatNullableVnd(balanceSummary.currentBalance)}
                </p>
              </div>

              <div className="rounded-xl border border-[#E6EBF7] bg-[#FBFDFE] p-3 col-span-2 sm:col-span-1">
                <p className="text-[11px] font-medium text-[#64748B]">Dự kiến chưa chi</p>
                <p className="mt-1 text-sm font-bold font-mono tabular-nums text-[#9A4A10]">
                  {formatVnd(
                    plannedUnpaidRecords.reduce((sum, item) => sum + item.plannedAmount, 0),
                  )}
                </p>
              </div>
            </div>
          </section>

          {/* Chuyển đổi giữa Sổ Nhật ký quỹ thực tế & Danh sách dự kiến chưa chi */}
          <div className="bg-white rounded-2xl border border-[#DCE2F2] overflow-hidden min-w-0">
            <div className="px-4 sm:px-5 py-3 border-b border-[#E6EBF7] flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex rounded-xl bg-[#F1F5F9] p-1 gap-1">
                <button
                  type="button"
                  onClick={() => setHistoryTab('journal')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
                    historyTab === 'journal'
                      ? 'bg-white text-[#232B78] shadow-xs'
                      : 'text-[#475569] hover:text-[#232B78]'
                  }`}
                >
                  Nhật ký quỹ ({actualJournalRecords.length})
                </button>
                <button
                  type="button"
                  onClick={() => setHistoryTab('planned')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
                    historyTab === 'planned'
                      ? 'bg-white text-[#232B78] shadow-xs'
                      : 'text-[#475569] hover:text-[#232B78]'
                  }`}
                >
                  Dự kiến chưa chi ({plannedUnpaidRecords.length})
                </button>
              </div>

              {balanceSummary.syncAttentionCount > 0 && historyTab === 'journal' && (
                <span className="text-xs font-semibold text-[#B91C1C]">
                  {balanceSummary.syncAttentionCount} dòng cần kiểm tra / đồng bộ lại
                </span>
              )}
            </div>

            {historyTab === 'journal' ? (
              <div className="overflow-x-auto max-w-full">
                <table className="w-full min-w-[680px] text-left border-collapse">
                  <thead>
                    <tr className="border-b border-[#E6EBF7] bg-[#F8FAFD] text-[11px] font-semibold uppercase tracking-wide text-[#475569]">
                      <th className="py-3 px-4">Ngày / ID sổ</th>
                      <th className="py-3 px-4">Nội dung &amp; Nguồn</th>
                      <th className="py-3 px-4 text-right">Số tiền</th>
                      <th className="py-3 px-4">Chứng từ (Q)</th>
                      <th className="py-3 px-4">Trạng thái đồng bộ</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F1F5F9] text-sm">
                    {actualJournalRecords.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-10 text-center text-sm text-[#64748B]">
                          Chưa có giao dịch Quỹ chung nào trong phạm vi đang chọn.
                        </td>
                      </tr>
                    ) : (
                      actualJournalRecords.map((item) => {
                        const voucherState: CommonFundVoucherStatus =
                          item.commonFundVoucherStatus === 'Đã xác nhận' ||
                          item.commonFundVoucherStatus === 'Từ chối'
                            ? item.commonFundVoucherStatus
                            : 'Chờ kiểm tra';
                        return (
                          <tr key={item.id} className="hover:bg-[#F8FAFD] transition">
                            <td className="py-3 px-4 align-top whitespace-nowrap">
                              <div className="text-xs font-semibold text-[#111827] font-mono">
                                {item.incurredDate || item.dueDate}
                              </div>
                              <div className="text-[11px] font-mono text-[#1577AA] font-semibold mt-0.5">
                                {item.sheetFixedRowId || item.code}
                              </div>
                            </td>
                            <td className="py-3 px-4 align-top">
                              <div className="font-medium text-[#111827] leading-snug">
                                {item.description}
                              </div>
                              <div className="text-xs text-[#64748B] mt-0.5 flex flex-wrap items-center gap-x-1.5">
                                <span className="font-semibold text-[#232B78]">
                                  {item.commonFundTxType || 'Chi'}
                                </span>
                                <span>·</span>
                                <span>{item.category}</span>
                                <span>·</span>
                                <span>{item.commonFundPaymentSource || 'Tiền quỹ'}</span>
                                {item.commonFundBeneficiaryUnit && (
                                  <>
                                    <span>·</span>
                                    <span>{item.commonFundBeneficiaryUnit}</span>
                                  </>
                                )}
                                {item.commonFundOriginalTxId && (
                                  <>
                                    <span>·</span>
                                    <span className="font-mono text-[#1577AA]">
                                      Gốc: {item.commonFundOriginalTxId}
                                    </span>
                                  </>
                                )}
                              </div>
                            </td>
                            <td className="py-3 px-4 align-top text-right whitespace-nowrap">
                              <div className="font-bold font-mono tabular-nums text-[#111827]">
                                {formatVnd(item.plannedAmount)}
                              </div>
                              {item.vendor && (
                                <div className="text-[11px] text-[#64748B] mt-0.5 truncate max-w-[140px]">
                                  {item.vendor}
                                </div>
                              )}
                            </td>
                            <td className="py-3 px-4 align-top whitespace-nowrap">
                              {canConfirmCommonFundVoucher ? (
                                <select
                                  aria-label={`Xác nhận chứng từ ${item.code}`}
                                  value={voucherState}
                                  onChange={(e) =>
                                    void updateCommonFundVoucherStatus(
                                      item.id,
                                      e.target.value as CommonFundVoucherStatus,
                                    )
                                  }
                                  className="rounded-lg border border-[#CBD5E1] bg-white px-2 py-1 text-xs font-medium text-[#1E293B] focus:border-[#1577AA] focus:outline-none"
                                >
                                  {COMMON_FUND_VOUCHER_STATUSES.map((st) => (
                                    <option key={st} value={st}>
                                      {st}
                                    </option>
                                  ))}
                                </select>
                              ) : (
                                <span
                                  className={`text-xs font-medium ${
                                    voucherState === 'Đã xác nhận'
                                      ? 'text-[#15803D]'
                                      : voucherState === 'Từ chối'
                                        ? 'text-[#DC2626]'
                                        : 'text-[#64748B]'
                                  }`}
                                >
                                  {voucherState}
                                </span>
                              )}
                            </td>
                            <td className="py-3 px-4 align-top">
                              <SheetSyncStatusBadge
                                status={item.sheetWriteStatus}
                                updatedRange={item.sheetUpdatedRange}
                                fixedRowId={item.sheetFixedRowId}
                                controlStatus={item.sheetControlStatus}
                                errorMessage={item.sheetWriteError}
                                sandboxMode={item.sheetSandboxMode}
                                readbackVerified={item.sheetReadbackVerified}
                                retryLocked={item.sheetRetryLocked}
                                attempts={item.sheetWriteAttempts}
                                retrying={retryingId === item.id}
                                onRetry={
                                  !item.sheetRetryLocked &&
                                  (item.sheetWriteStatus === 'write_error' ||
                                    item.sheetWriteStatus === 'pending_sync' ||
                                    item.sheetWriteStatus === 'saved_local')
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
            ) : (
              <div className="overflow-x-auto max-w-full">
                <table className="w-full min-w-[540px] text-left border-collapse">
                  <thead>
                    <tr className="border-b border-[#E6EBF7] bg-[#F8FAFD] text-[11px] font-semibold uppercase tracking-wide text-[#475569]">
                      <th className="py-3 px-4">Ngày dự kiến</th>
                      <th className="py-3 px-4">Nội dung &amp; Đơn vị</th>
                      <th className="py-3 px-4 text-right">Số tiền dự kiến</th>
                      <th className="py-3 px-4">Trạng thái</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F1F5F9] text-sm">
                    {plannedUnpaidRecords.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="py-10 text-center text-sm text-[#64748B]">
                          Chưa có khoản dự kiến chưa chi nào.
                        </td>
                      </tr>
                    ) : (
                      plannedUnpaidRecords.map((item) => (
                        <tr key={item.id} className="hover:bg-[#F8FAFD]">
                          <td className="py-3 px-4 font-mono text-xs text-[#475569]">
                            {item.dueDate}
                          </td>
                          <td className="py-3 px-4">
                            <div className="font-medium text-[#111827]">{item.description}</div>
                            <div className="text-xs text-[#64748B]">
                              {item.category} · {item.commonFundBeneficiaryUnit || 'Chi phí chung'}
                            </div>
                          </td>
                          <td className="py-3 px-4 text-right font-mono font-semibold text-[#9A4A10]">
                            {formatVnd(item.plannedAmount)}
                          </td>
                          <td className="py-3 px-4 text-xs text-[#64748B]">
                            Chưa chi thực tế (chưa ghi Nhật ký quỹ)
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Hộp thoại xác nhận khi ghi vào dữ liệu thực */}
      {confirmLiveModalOpen && (
        <div className="fixed inset-0 z-50 bg-[#1A2060]/45 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-[#DCE2F2] max-w-md w-full p-5 sm:p-6 shadow-xl space-y-4">
            <h3 className="text-base font-semibold text-[#232B78]">
              Xác nhận ghi vào Nhật ký quỹ
            </h3>
            <p className="text-sm text-[#475569] leading-relaxed">
              Giao dịch <strong>{resolvedTxTypeLabel}</strong> — <strong>{description}</strong> trị
              giá <strong className="font-mono">{formatVnd(parsedAmount)}</strong> (
              <strong>{resolvedPaymentSourceLabel}</strong>) sẽ được ghi vào{' '}
              <strong>KNA_Quy_chi_chung ({targetTabName})</strong>.
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfirmLiveModalOpen(false)}
                className="min-h-[44px] rounded-xl border border-[#CBD5E1] px-4 py-2 text-xs font-semibold text-[#334155] hover:bg-[#F8FAFD] cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => void performSubmit()}
                className="min-h-[44px] rounded-xl bg-[#232B78] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1A2060] disabled:opacity-50 cursor-pointer"
              >
                {submitting ? 'Đang lưu...' : 'Xác nhận ghi'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
