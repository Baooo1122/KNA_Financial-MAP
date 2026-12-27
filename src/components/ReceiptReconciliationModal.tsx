import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  GitBranch,
  History,
  RotateCcw,
  ShieldAlert,
  X,
} from 'lucide-react';
import { useFinance } from '../context/FinanceContext.tsx';
import {
  computeContractSummary,
  formatDateVN,
  formatVND,
  normalizeCodeValue,
} from '../domain/engine.ts';
import { isSoleSystemAdmin } from '../domain/projectManagement.ts';
import type {
  ReconciliationAllocationOverride,
  ReconciliationAllocationSplit,
} from '../domain/types.ts';
const cn = (...classes: Array<string | false | null | undefined>) =>
  classes.filter(Boolean).join(' ');

interface PendingSourceItem {
  sourceKind: 'receipt_allocation' | 'transaction';
  sourceRecordId: string;
  statementCode: string;
  receiptDate: string;
  entityId: string;
  contractId: string;
  contractCode: string;
  originalInstallmentCode: string;
  receiptAmount: number;
  unallocatedRemaining: number;
  expectedDueDate?: string;
  note?: string;
}

export function ReceiptReconciliationModal() {
  const {
    activeReconciliationTarget,
    closeReconciliationModal,
    activeV22Member,
    contracts,
    transactions,
    receiptAllocations,
    allocationAnalysis,
    reconciliationOverrides,
    workspace,
    referenceDateISO,
    reconcileReceiptAllocationInternal,
    revertReceiptReconciliationInternal,
  } = useFinance();

  const isRootAdmin = isSoleSystemAdmin(activeV22Member);

  const contract = useMemo(
    () =>
      activeReconciliationTarget
        ? contracts.find((c) => c.id === activeReconciliationTarget.contractId) ?? null
        : null,
    [activeReconciliationTarget, contracts],
  );

  const summary = useMemo(() => {
    if (!contract) return null;
    return computeContractSummary(
      contract,
      transactions,
      referenceDateISO,
      receiptAllocations,
      allocationAnalysis,
      { reconciliationOverrides },
    );
  }, [
    contract,
    transactions,
    referenceDateISO,
    receiptAllocations,
    allocationAnalysis,
    reconciliationOverrides,
  ]);

  const entityName = useMemo(() => {
    if (!contract) return '';
    return workspace.entities.find((e) => e.id === contract.entityId)?.name ?? contract.entityId;
  }, [contract, workspace.entities]);

  // Danh sách chứng từ sai mã đợt chưa phân bổ đủ trên hợp đồng
  const pendingSources = useMemo<PendingSourceItem[]>(() => {
    if (!contract || !summary) return [];
    return summary.unmatchedWarnings.map((w) => {
      const sourceKind: 'receipt_allocation' | 'transaction' =
        w.sourceKind ?? (w.allocationId ? 'receipt_allocation' : 'transaction');
      const sourceRecordId =
        sourceKind === 'receipt_allocation' ? w.allocationId || w.transactionId : w.transactionId;
      const sourceAlloc =
        sourceKind === 'receipt_allocation'
          ? receiptAllocations.find((a) => a.id === sourceRecordId)
          : undefined;
      const sourceTx =
        sourceKind === 'transaction'
          ? transactions.find((t) => t.id === sourceRecordId)
          : undefined;
      return {
        sourceKind,
        sourceRecordId,
        statementCode: w.statementCode || sourceAlloc?.statementCode || sourceRecordId,
        receiptDate: w.date || sourceAlloc?.receiptDate || sourceTx?.date || '',
        entityId: contract.entityId,
        contractId: contract.id,
        contractCode: contract.code,
        originalInstallmentCode:
          w.installmentCode ||
          sourceAlloc?.installmentCode ||
          sourceTx?.installmentCode ||
          'Chưa gắn mã đợt',
        receiptAmount:
          w.originalReceiptAmount ??
          sourceAlloc?.allocatedAmount ??
          sourceTx?.amount ??
          w.amount,
        unallocatedRemaining: w.amount,
        expectedDueDate: w.expectedDueDate,
        note: w.description || sourceAlloc?.description || sourceTx?.description,
      };
    });
  }, [contract, summary, receiptAllocations, transactions]);

  // Danh sách override đang hiệu lực trên hợp đồng
  const activeOverrides = useMemo<ReconciliationAllocationOverride[]>(() => {
    if (!contract) return [];
    return reconciliationOverrides.filter(
      (o) =>
        o.status === 'active' &&
        (o.contractId === contract.id ||
          normalizeCodeValue(o.contractCode) === normalizeCodeValue(contract.code)),
    );
  }, [contract, reconciliationOverrides]);

  const [selectedSourceId, setSelectedSourceId] = useState<string>('');
  const [allocationInputs, setAllocationInputs] = useState<Record<string, string>>({});
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [revertTargetId, setRevertTargetId] = useState<string | null>(null);
  const [revertReason, setRevertReason] = useState('');
  const [reverting, setReverting] = useState(false);

  // Reset form mỗi khi mở modal hoặc đổi chứng từ — TUYỆT ĐỐI KHÔNG tự chọn đợt mục tiêu
  useEffect(() => {
    if (!activeReconciliationTarget) {
      setSelectedSourceId('');
      setAllocationInputs({});
      setReason('');
      setErrorMsg(null);
      setRevertTargetId(null);
      setRevertReason('');
      return;
    }
    const preferred =
      (activeReconciliationTarget.sourceRecordId &&
        pendingSources.find((p) => p.sourceRecordId === activeReconciliationTarget.sourceRecordId)
          ?.sourceRecordId) ||
      pendingSources[0]?.sourceRecordId ||
      '';
    setSelectedSourceId(preferred);
    setAllocationInputs({});
    setReason('');
    setErrorMsg(null);
    setRevertTargetId(null);
    setRevertReason('');
  }, [activeReconciliationTarget, pendingSources]);

  const selectedSource = useMemo(
    () => pendingSources.find((p) => p.sourceRecordId === selectedSourceId) ?? pendingSources[0] ?? null,
    [pendingSources, selectedSourceId],
  );

  // Tính toán trước / sau phân bổ cho từng đợt hợp lệ của hợp đồng
  const installmentRows = useMemo(() => {
    if (!summary) return [];
    return summary.installmentStates.map((st) => {
      const raw = allocationInputs[st.code] ?? '';
      const numeric = Math.max(0, Math.round(Number(raw.replace(/[^\d.-]/g, '')) || 0));
      const beforeRemaining = st.remaining;
      const afterRemaining = Math.max(0, beforeRemaining - numeric);
      const exceedsInstallment = numeric > beforeRemaining;
      return {
        state: st,
        code: st.code,
        label: st.label,
        dueDate: st.dueDate,
        plannedAmount: st.expectedAmount,
        beforePaid: st.totalApplied,
        beforeRemaining,
        proposedAmount: numeric,
        afterRemaining,
        exceedsInstallment,
      };
    });
  }, [summary, allocationInputs]);

  const totalProposed = useMemo(
    () => installmentRows.reduce((sum, r) => sum + r.proposedAmount, 0),
    [installmentRows],
  );

  const maxAllocatable = selectedSource?.unallocatedRemaining ?? 0;
  const remainingUnallocatedAfter = maxAllocatable - totalProposed;
  const isOverReceiptAmount = totalProposed > maxAllocatable;
  const hasAnyOverInstallment = installmentRows.some((r) => r.exceedsInstallment);
  const selectedSplits: ReconciliationAllocationSplit[] = useMemo(
    () =>
      installmentRows
        .filter((r) => r.proposedAmount > 0)
        .map((r) => ({
          installmentCode: r.code,
          amount: r.proposedAmount,
        })),
    [installmentRows],
  );

  const canSubmit =
    isRootAdmin &&
    Boolean(contract) &&
    Boolean(selectedSource) &&
    selectedSplits.length > 0 &&
    totalProposed > 0 &&
    !isOverReceiptAmount &&
    !hasAnyOverInstallment &&
    reason.trim().length >= 10 &&
    !submitting;

  if (!activeReconciliationTarget) return null;

  const handleAmountChange = (installmentCode: string, rawVal: string) => {
    const cleaned = rawVal.replace(/[^\d]/g, '');
    setAllocationInputs((prev) => ({
      ...prev,
      [installmentCode]: cleaned,
    }));
    setErrorMsg(null);
  };

  const handleAssignRemainingToInstallment = (installmentCode: string, beforeRemaining: number) => {
    if (!selectedSource) return;
    const otherAllocated = installmentRows
      .filter((r) => r.code !== installmentCode)
      .reduce((sum, r) => sum + r.proposedAmount, 0);
    const availableFromReceipt = Math.max(0, maxAllocatable - otherAllocated);
    const fillAmount = Math.min(availableFromReceipt, beforeRemaining);
    setAllocationInputs((prev) => ({
      ...prev,
      [installmentCode]: fillAmount > 0 ? String(fillAmount) : '',
    }));
    setErrorMsg(null);
  };

  const handleConfirmReconcile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!contract || !selectedSource || !canSubmit) return;
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const primaryTarget = selectedSplits[0].installmentCode;
      const res = await reconcileReceiptAllocationInternal({
        sourceKind: selectedSource.sourceKind,
        sourceId: selectedSource.sourceRecordId,
        contractId: contract.id,
        originalInstallmentCode: selectedSource.originalInstallmentCode,
        targetInstallmentCode: primaryTarget,
        amount: totalProposed,
        allocations: selectedSplits,
        maxAllocatableAmount: maxAllocatable,
        statementCode: selectedSource.statementCode,
        reason: reason.trim(),
      });
      if (!res.ok) {
        setErrorMsg(res.message);
      } else {
        setAllocationInputs({});
        setReason('');
        if (pendingSources.length <= 1) {
          closeReconciliationModal();
        }
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmRevert = async (overrideId: string) => {
    if (reverting || revertReason.trim().length < 10) return;
    setReverting(true);
    setErrorMsg(null);
    try {
      const res = await revertReceiptReconciliationInternal({
        overrideId,
        reason: revertReason.trim(),
      });
      if (!res.ok) {
        setErrorMsg(res.message);
      } else {
        setRevertTargetId(null);
        setRevertReason('');
      }
    } finally {
      setReverting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-end bg-slate-900/45 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-label="Đối soát và phân bổ chứng từ sai mã đợt"
    >
      <div className="flex h-full w-full max-w-2xl flex-col bg-white shadow-2xl border-l border-slate-200">
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 px-6 py-4 bg-slate-50/70">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-amber-700">
              <GitBranch className="h-4 w-4 shrink-0" />
              <span>Đối soát & Phân bổ nội bộ (Admin)</span>
            </div>
            <h2 className="mt-1 text-lg font-bold text-slate-900 truncate">
              {contract ? `${contract.code} — ${contract.counterparty}` : 'Không tìm thấy hợp đồng'}
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Phân bổ chứng từ sai mã đợt trên Finance Hub — không sửa Google Sheets nguồn, lưu lịch sử Audit Log bất biến.
            </p>
          </div>
          <button
            type="button"
            onClick={closeReconciliationModal}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-200/70 hover:text-slate-700 transition-colors"
            aria-label="Đóng bảng đối soát"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
          {!isRootAdmin ? (
            <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800 flex items-start gap-3">
              <ShieldAlert className="h-5 w-5 shrink-0 mt-0.5 text-rose-600" />
              <div>
                <div className="font-semibold">Chỉ Root Admin mới được thực hiện đối soát phân bổ</div>
                <p className="mt-1 text-xs text-rose-700">
                  Tài khoản hiện tại không có thẩm quyền đối soát hoặc hoàn tác phân bổ chứng từ.
                </p>
              </div>
            </div>
          ) : !contract || !summary ? (
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-600">
              Không tìm thấy dữ liệu hợp đồng để đối soát.
            </div>
          ) : (
            <>
              {/* Cảnh báo xung đột khi kế toán đã sửa Google Sheets */}
              {summary.reconciliationConflicts.length > 0 && (
                <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 space-y-2">
                  <div className="flex items-center gap-2 text-sm font-semibold text-amber-900">
                    <AlertTriangle className="h-4 w-4 text-amber-700 shrink-0" />
                    <span>Phát hiện xung đột nguồn Google Sheets ({summary.reconciliationConflicts.length})</span>
                  </div>
                  {summary.reconciliationConflicts.map((c) => (
                    <div key={`${c.overrideId}_${c.conflictType}`} className="text-xs text-amber-800 leading-relaxed">
                      • <span className="font-semibold">{c.statementCode || c.sourceRecordId}</span>: {c.message}
                    </div>
                  ))}
                  <p className="text-[11px] text-amber-700">
                    Hệ thống đã tự động ưu tiên số liệu Google Sheets chuẩn và ngăn ghi nhận trùng 2 lần. Bạn có thể hoàn tác bản ghi đối soát nội bộ phía dưới để dọn sạch trạng thái.
                  </p>
                </div>
              )}

              {/* Thông tin chứng từ đang chờ đối soát */}
              {pendingSources.length > 0 && selectedSource ? (
                <form id="reconciliation-modal-form" onSubmit={handleConfirmReconcile} className="space-y-5">
                  {pendingSources.length > 1 && (
                    <div className="space-y-1.5">
                      <label className="text-xs font-semibold text-slate-700">
                        Chọn chứng từ sao kê cần đối soát ({pendingSources.length})
                      </label>
                      <div className="flex flex-wrap gap-2">
                        {pendingSources.map((src) => {
                          const active = src.sourceRecordId === selectedSource.sourceRecordId;
                          return (
                            <button
                              key={src.sourceRecordId}
                              type="button"
                              onClick={() => {
                                setSelectedSourceId(src.sourceRecordId);
                                setAllocationInputs({});
                                setErrorMsg(null);
                              }}
                              className={cn(
                                'rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors',
                                active
                                  ? 'border-slate-900 bg-slate-900 text-white'
                                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50',
                              )}
                            >
                              {src.statementCode} · {formatVND(src.unallocatedRemaining)}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Khối thông tin chứng từ bắt buộc theo P0-03 */}
                  <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4">
                    <div className="text-xs font-semibold uppercase tracking-wide text-slate-500 mb-3">
                      Thông tin chứng từ nguồn (Google Sheets · Chỉ đọc)
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
                      <div>
                        <div className="text-slate-500">Mã sao kê</div>
                        <div className="mt-0.5 font-semibold text-slate-900 tabular-nums">
                          {selectedSource.statementCode}
                        </div>
                      </div>
                      <div>
                        <div className="text-slate-500">Ngày thực nhận</div>
                        <div className="mt-0.5 font-semibold text-slate-900 tabular-nums">
                          {selectedSource.receiptDate ? formatDateVN(selectedSource.receiptDate) : '—'}
                        </div>
                      </div>
                      <div>
                        <div className="text-slate-500">Pháp nhân</div>
                        <div className="mt-0.5 font-semibold text-slate-900">{entityName}</div>
                      </div>
                      <div>
                        <div className="text-slate-500">Hợp đồng đã xác định</div>
                        <div className="mt-0.5 font-semibold text-slate-900">{contract.code}</div>
                      </div>
                      <div>
                        <div className="text-slate-500">Số tiền thực nhận</div>
                        <div className="mt-0.5 font-bold text-emerald-700 tabular-nums">
                          {formatVND(selectedSource.receiptAmount)}
                        </div>
                      </div>
                      <div>
                        <div className="text-slate-500">Mã đợt nguồn (chưa khớp)</div>
                        <div className="mt-0.5 inline-flex items-center rounded bg-amber-100 px-1.5 py-0.5 font-semibold text-amber-800">
                          {selectedSource.originalInstallmentCode}
                        </div>
                      </div>
                    </div>
                    {selectedSource.note && (
                      <div className="mt-3 border-t border-slate-200/80 pt-2 text-[11px] text-slate-600">
                        Diễn giải chứng từ: <span className="text-slate-800">{selectedSource.note}</span>
                      </div>
                    )}
                  </div>

                  {/* Bảng chọn đợt hợp lệ và số tiền phân bổ — KHÔNG tự chọn sẵn */}
                  <div className="space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h3 className="text-sm font-semibold text-slate-900">
                          Phân bổ vào các đợt thanh toán hợp lệ
                        </h3>
                        <p className="text-xs text-slate-500">
                          Hệ thống không tự chọn đợt thay Admin. Nhập số tiền phân bổ cho 1 hoặc nhiều đợt (tối đa {formatVND(maxAllocatable)}).
                        </p>
                      </div>
                    </div>

                    <div className="overflow-x-auto rounded-xl border border-slate-200">
                      <table className="min-w-full divide-y divide-slate-200 text-xs">
                        <thead className="bg-slate-50 text-slate-600">
                          <tr>
                            <th className="px-3 py-2.5 text-left font-semibold">Đợt hợp lệ</th>
                            <th className="px-3 py-2.5 text-right font-semibold">Số dư trước PB</th>
                            <th className="px-3 py-2.5 text-right font-semibold">Số tiền đề xuất PB</th>
                            <th className="px-3 py-2.5 text-right font-semibold">Số dư sau PB</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 bg-white">
                          {installmentRows.map((row) => {
                            const disabledRow = row.beforeRemaining <= 0;
                            return (
                              <tr
                                key={row.code}
                                className={cn(
                                  row.proposedAmount > 0 && 'bg-emerald-50/40',
                                  row.exceedsInstallment && 'bg-rose-50/60',
                                )}
                              >
                                <td className="px-3 py-2.5 align-top">
                                  <div className="font-semibold text-slate-900">{row.code}</div>
                                  <div className="text-[11px] text-slate-500">{row.label}</div>
                                  <div className="text-[11px] text-slate-400 tabular-nums">
                                    Hạn: {formatDateVN(row.dueDate)} · Kế hoạch: {formatVND(row.plannedAmount)}
                                  </div>
                                </td>
                                <td className="px-3 py-2.5 text-right align-top font-semibold text-slate-800 tabular-nums">
                                  {formatVND(row.beforeRemaining)}
                                  {row.beforePaid > 0 && (
                                    <div className="text-[11px] font-normal text-slate-400">
                                      Đã thu: {formatVND(row.beforePaid)}
                                    </div>
                                  )}
                                </td>
                                <td className="px-3 py-2.5 text-right align-top">
                                  <div className="flex flex-col items-end gap-1">
                                    <input
                                      type="text"
                                      inputMode="numeric"
                                      disabled={disabledRow || submitting}
                                      value={allocationInputs[row.code] ?? ''}
                                      onChange={(e) => handleAmountChange(row.code, e.target.value)}
                                      placeholder="0"
                                      aria-label={`Số tiền phân bổ cho ${row.code}`}
                                      className={cn(
                                        'w-36 rounded-lg border px-2.5 py-1.5 text-right text-xs font-semibold tabular-nums focus:outline-none focus:ring-2',
                                        disabledRow
                                          ? 'border-slate-200 bg-slate-100 text-slate-400 cursor-not-allowed'
                                          : row.exceedsInstallment
                                            ? 'border-rose-400 bg-rose-50 text-rose-800 focus:ring-rose-200'
                                            : 'border-slate-300 bg-white text-slate-900 focus:border-slate-900 focus:ring-slate-200',
                                      )}
                                    />
                                    {!disabledRow && (
                                      <button
                                        type="button"
                                        disabled={submitting}
                                        onClick={() =>
                                          handleAssignRemainingToInstallment(row.code, row.beforeRemaining)
                                        }
                                        className="text-[11px] font-medium text-sky-700 hover:text-sky-900 hover:underline disabled:opacity-50"
                                      >
                                        Gán phần còn lại
                                      </button>
                                    )}
                                    {row.exceedsInstallment && (
                                      <span className="text-[11px] font-medium text-rose-700">
                                        Vượt số dư đợt
                                      </span>
                                    )}
                                  </div>
                                </td>
                                <td className="px-3 py-2.5 text-right align-top font-semibold tabular-nums">
                                  <span
                                    className={cn(
                                      row.proposedAmount > 0 ? 'text-emerald-700' : 'text-slate-700',
                                    )}
                                  >
                                    {formatVND(row.afterRemaining)}
                                  </span>
                                  {row.proposedAmount > 0 && !row.exceedsInstallment && (
                                    <div className="text-[11px] font-normal text-emerald-700">
                                      -{formatVND(row.proposedAmount)}
                                    </div>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>

                    {/* Thanh tổng kiểm tra chống phân bổ vượt số tiền thực nhận */}
                    <div
                      className={cn(
                        'rounded-xl border px-4 py-3 text-xs flex flex-wrap items-center justify-between gap-2',
                        isOverReceiptAmount || hasAnyOverInstallment
                          ? 'border-rose-300 bg-rose-50 text-rose-800'
                          : totalProposed > 0
                            ? 'border-emerald-200 bg-emerald-50/70 text-emerald-900'
                            : 'border-slate-200 bg-slate-50 text-slate-700',
                      )}
                    >
                      <div className="flex flex-wrap items-center gap-4 tabular-nums">
                        <span>
                          Chưa phân bổ hiện tại:{' '}
                          <strong className="font-semibold">{formatVND(maxAllocatable)}</strong>
                        </span>
                        <span>
                          Đề xuất phân bổ:{' '}
                          <strong className="font-semibold">{formatVND(totalProposed)}</strong>
                        </span>
                        <span>
                          Còn lại sau phân bổ:{' '}
                          <strong className="font-semibold">
                            {formatVND(Math.max(0, remainingUnallocatedAfter))}
                          </strong>
                        </span>
                      </div>
                      {isOverReceiptAmount && (
                        <span className="font-semibold text-rose-700">
                          Vượt số tiền thực nhận {formatVND(totalProposed - maxAllocatable)}!
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Lý do điều chỉnh bắt buộc */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <label htmlFor="reconcile-reason" className="font-semibold text-slate-800">
                        Lý do điều chỉnh đối soát <span className="text-rose-600">*</span>
                      </label>
                      <span
                        className={cn(
                          'tabular-nums text-[11px]',
                          reason.trim().length >= 10 ? 'text-emerald-700' : 'text-slate-400',
                        )}
                      >
                        {reason.trim().length}/10 ký tự tối thiểu
                      </span>
                    </div>
                    <textarea
                      id="reconcile-reason"
                      rows={3}
                      value={reason}
                      disabled={submitting}
                      onChange={(e) => {
                        setReason(e.target.value);
                        setErrorMsg(null);
                      }}
                      placeholder="Ví dụ: Kế toán ghi nhầm mã DOT-99 trên sao kê, đã đối chiếu ủy nhiệm chi Techcombank và xác nhận thanh toán cho DOT-1..."
                      className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-200"
                    />
                  </div>

                  {errorMsg && (
                    <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">
                      {errorMsg}
                    </div>
                  )}
                </form>
              ) : (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-4 flex items-start gap-3 text-xs text-emerald-900">
                  <CheckCircle2 className="h-5 w-5 text-emerald-600 shrink-0 mt-0.5" />
                  <div>
                    <div className="font-semibold text-sm">
                      Không còn chứng từ sai mã đợt chờ phân bổ trên {contract.code}
                    </div>
                    <p className="mt-1 text-emerald-800">
                      Toàn bộ tiền thực nhận của hợp đồng đã được đối soát khớp đợt. Bạn có thể xem lịch sử phân bổ nội bộ hoặc hoàn tác phía dưới nếu cần.
                    </p>
                  </div>
                </div>
              )}

              {/* Lịch sử phân bổ nội bộ đang hiệu lực & nút Hoàn tác */}
              {activeOverrides.length > 0 && (
                <div className="space-y-3 border-t border-slate-200 pt-4">
                  <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-slate-600">
                    <History className="h-4 w-4" />
                    <span>Bản ghi đối soát nội bộ đang hiệu lực ({activeOverrides.length})</span>
                  </div>
                  <div className="space-y-2.5">
                    {activeOverrides.map((ov) => {
                      const splits =
                        ov.allocations && ov.allocations.length > 0
                          ? ov.allocations
                          : [{ installmentCode: ov.targetInstallmentCode, amount: ov.reconciledAmount }];
                      const isRevertingThis = revertTargetId === ov.id;
                      return (
                        <div
                          key={ov.id}
                          className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-2 text-xs"
                        >
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="space-y-0.5">
                              <div className="flex items-center gap-1.5 font-semibold text-slate-900">
                                <span>{ov.statementCode || ov.sourceRecordId}</span>
                                <span className="text-amber-700">{ov.originalInstallmentCode}</span>
                                <ArrowRight className="h-3.5 w-3.5 text-slate-400" />
                                <span className="text-emerald-700">
                                  {splits.map((s) => `${s.installmentCode} (${formatVND(s.amount)})`).join(' + ')}
                                </span>
                              </div>
                              <div className="text-[11px] text-slate-500">
                                Thực hiện bởi {ov.reconciledByName} ({ov.reconciledByEmail}) ·{' '}
                                {new Date(ov.reconciledAt).toLocaleString('vi-VN')}
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => {
                                setRevertTargetId(isRevertingThis ? null : ov.id);
                                setRevertReason('');
                                setErrorMsg(null);
                              }}
                              className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-50 transition-colors"
                            >
                              <RotateCcw className="h-3.5 w-3.5" />
                              <span>Hoàn tác</span>
                            </button>
                          </div>
                          <div className="text-[11px] text-slate-700 bg-white rounded-lg border border-slate-200/80 px-2.5 py-1.5">
                            Lý do: {ov.reason}
                          </div>

                          {isRevertingThis && (
                            <div className="rounded-lg border border-rose-200 bg-rose-50/70 p-3 space-y-2">
                              <label className="block text-[11px] font-semibold text-rose-900">
                                Lý do hoàn tác đối soát (tối thiểu 10 ký tự)
                              </label>
                              <textarea
                                rows={2}
                                value={revertReason}
                                disabled={reverting}
                                onChange={(e) => setRevertReason(e.target.value)}
                                placeholder="Ví dụ: Kế toán đã cập nhật lại mã đợt đúng trên Google Sheets nguồn..."
                                className="w-full rounded-lg border border-rose-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-rose-200"
                              />
                              <div className="flex items-center justify-end gap-2">
                                <button
                                  type="button"
                                  disabled={reverting}
                                  onClick={() => {
                                    setRevertTargetId(null);
                                    setRevertReason('');
                                  }}
                                  className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                                >
                                  Hủy
                                </button>
                                <button
                                  type="button"
                                  disabled={reverting || revertReason.trim().length < 10}
                                  onClick={() => void handleConfirmRevert(ov.id)}
                                  className="rounded-lg bg-rose-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-800 disabled:opacity-50"
                                >
                                  {reverting ? 'Đang hoàn tác...' : 'Xác nhận hoàn tác'}
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-3 border-t border-slate-200 bg-slate-50 px-6 py-3.5">
          <div className="text-[11px] text-slate-500">
            Dữ liệu Google Sheets nguồn luôn được giữ nguyên trạng thái chỉ đọc.
          </div>
          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={closeReconciliationModal}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 transition-colors"
            >
              Đóng
            </button>
            {isRootAdmin && pendingSources.length > 0 && selectedSource && (
              <button
                type="submit"
                form="reconciliation-modal-form"
                disabled={!canSubmit}
                className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-45 disabled:cursor-not-allowed transition-colors"
              >
                {submitting ? 'Đang xác nhận...' : 'Xác nhận đối soát'}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
