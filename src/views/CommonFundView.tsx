import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  Clock,
  FileSpreadsheet,
  ImagePlus,
  Link2,
  MessageSquareText,
  PenLine,
  RefreshCw,
  Send,
  ShieldCheck,
  Sparkles,
  Wallet,
  X,
  XCircle,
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
import {
  buildPendingReimbursementItems,
  createDefaultCommonFundChatDraft,
  parseCommonFundChatByRules,
  validateBatchReimbursementSelection,
  type BatchReimbursementSelectionItem,
  type CommonFundChatDraft,
  type CommonFundChatParseResult,
  type CommonFundProposalRecord,
  type PendingReimbursementItem,
} from '../domain/commonFundChat.ts';
import { getCurrentFirebaseIdToken } from '../lib/firebase.ts';

function formatVnd(amount: number): string {
  return `${Math.round(amount).toLocaleString('vi-VN')} ₫`;
}

function formatNullableVnd(amount: number | null): string {
  if (amount === null || !Number.isFinite(amount)) return 'Chưa có số dư nguồn';
  return formatVnd(amount);
}

const MAX_RECEIPT_IMAGE_BYTES = 4 * 1024 * 1024;
const ALLOWED_RECEIPT_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);

const QUICK_CHAT_EXAMPLES = [
  'Em ứng trước 350k mua giấy in A4 và nước uống cho Hành chính, VPP Hồng Hà',
  'Xin duyệt 500k tiếp khách bên đối tác hôm nay cho Kinh doanh, hỏi chị A quỹ còn tiền không',
  'Chuyển phát nhanh hồ sơ pháp lý 180k cho Pháp lý, em đã tự trả trước hôm qua',
];

const MANAGER_OPERATION_OPTIONS: Array<{
  id: CommonFundOperationKind;
  label: string;
  helper: string;
}> = [
  {
    id: 'personal_advance_expense',
    label: 'NV ứng trước',
    helper: 'Mặc định công ty: nhân viên trả trước (Ứng hộ cá nhân), chờ quỹ về sẽ tick hoàn ứng.',
  },
  {
    id: 'actual_fund_expense',
    label: 'Chi từ tiền quỹ',
    helper: 'Chi trực tiếp từ Tiền quỹ khi quỹ đang còn số dư.',
  },
  {
    id: 'expense_refund',
    label: 'Hoàn chi',
    helper: 'Nhà cung cấp hoàn lại tiền cho một khoản chi đã phát sinh (liên kết cột P).',
  },
  {
    id: 'planned_unpaid',
    label: 'Dự kiến chưa chi',
    helper: 'Theo dõi nội bộ các khoản dự kiến, chưa ghi vào Nhật ký quỹ.',
  },
];

type CommonFundTabId = 'proposals' | 'reimburse' | 'journal' | 'planned';

interface PendingLiveConfirmation {
  kind: 'direct_write' | 'approve_proposal' | 'batch_reimburse';
  title: string;
  summary: string;
  rowsPreview: Array<{ label: string; value: string }>;
  onConfirm: () => Promise<void>;
}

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
    currentUser,
    canConfirmCommonFundVoucher,
    createCommonFundExpenseWithSheetSync,
    retryCommonFundSheetWrite,
    updateCommonFundVoucherStatus,
    commonFundProposals,
    submitCommonFundProposal,
    reviewCommonFundProposal,
    reimburseCommonFundAdvances,
    setActiveTab,
    notify,
  } = useFinance();

  const allowedEntities = useMemo(() => {
    if (effectivePermissions.allEntitiesAllowed) return workspace.entities;
    const set = new Set(effectivePermissions.allowedEntityIds);
    const filtered = workspace.entities.filter((e) => set.has(e.id));
    return filtered.length > 0 ? filtered : workspace.entities;
  }, [workspace.entities, effectivePermissions]);

  const defaultEntityId =
    entityFilter !== 'ALL' ? entityFilter : allowedEntities[0]?.id ?? 'KNA-HOLDINGS';

  // Trong Demo mode, Chị A/Admin có thể bật thử góc nhìn Nhân viên để test trọn vòng đề xuất -> duyệt -> tick hoàn
  const [demoPerspective, setDemoPerspective] = useState<'manager' | 'employee'>('manager');
  const isManagerView =
    dataIsolation.canApproveCommonFund && (mode !== 'demo' || demoPerspective === 'manager');
  const canSeeFullLedger =
    dataIsolation.canReadCommonFund && (mode !== 'demo' || demoPerspective === 'manager');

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
      allSharedFundRecords.filter((item) => item.commonFundOperationKind !== 'planned_unpaid'),
    [allSharedFundRecords],
  );

  const plannedUnpaidRecords = useMemo(
    () =>
      allSharedFundRecords.filter((item) => item.commonFundOperationKind === 'planned_unpaid'),
    [allSharedFundRecords],
  );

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

  // Danh sách các khoản nhân viên đã ứng trước & còn chờ hoàn ứng (đọc từ Google Sheets + phiên hiện tại + đề xuất đã duyệt)
  const pendingReimbursements = useMemo<PendingReimbursementItem[]>(
    () =>
      buildPendingReimbursementItems({
        fundJournal: nineTabBundle?.fundJournal,
        actualJournalRecords,
        proposals: commonFundProposals,
        entityFilter,
      }),
    [nineTabBundle?.fundJournal, actualJournalRecords, commonFundProposals, entityFilter],
  );

  const totalPendingReimbursementVnd = useMemo(
    () => pendingReimbursements.reduce((sum, item) => sum + item.remainingAmount, 0),
    [pendingReimbursements],
  );

  // Tập hợp dòng gốc phục vụ đối trừ cột P khi chọn Hoàn chi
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

  const pendingProposals = useMemo(
    () => commonFundProposals.filter((p) => p.status === 'pending_review'),
    [commonFundProposals],
  );

  const visibleProposals = useMemo(() => {
    if (isManagerView) return commonFundProposals;
    return commonFundProposals.filter(
      (p) =>
        p.requesterUid === currentUser.uid ||
        p.requesterEmail.toLowerCase() === currentUser.email.toLowerCase(),
    );
  }, [isManagerView, commonFundProposals, currentUser.uid, currentUser.email]);

  // -------------------------------------------------------------------------
  // CHAT AI ENTRY & EDITABLE DRAFT STATE (Mặc định: Ứng hộ cá nhân)
  // -------------------------------------------------------------------------
  const [chatInput, setChatInput] = useState('');
  const [lastRawChatMessage, setLastRawChatMessage] = useState('');
  const [parsingChat, setParsingChat] = useState(false);
  const [parseResult, setParseResult] = useState<CommonFundChatParseResult | null>(null);
  const [showManualFields, setShowManualFields] = useState(false);

  const [draft, setDraft] = useState<CommonFundChatDraft>(() =>
    createDefaultCommonFundChatDraft({
      referenceDateISO,
      defaultEntityId,
    }),
  );
  const [amountText, setAmountText] = useState('');
  const [voucherStatus, setVoucherStatus] = useState<CommonFundVoucherStatus>('Chờ kiểm tra');

  // Đính kèm ảnh hóa đơn / bill (KHÔNG bắt buộc)
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [receiptImage, setReceiptImage] = useState<{
    fileName: string;
    mimeType: string;
    base64Data: string;
    previewUrl: string;
  } | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [formFeedback, setFormFeedback] = useState<{
    tone: 'success' | 'error' | 'info';
    text: string;
  } | null>(null);

  // Operational tabs
  const [activeSubTab, setActiveSubTab] = useState<CommonFundTabId>('proposals');
  const [retryingId, setRetryingId] = useState<string | null>(null);

  // Chị A Review state per proposal
  const [reviewNotesById, setReviewNotesById] = useState<Record<string, string>>({});
  const [reviewingProposalId, setReviewingProposalId] = useState<string | null>(null);

  // Chị A 1-Tick Reimbursement state
  const [reimburseSearch, setReimburseSearch] = useState('');
  const [selectedReimburseIds, setSelectedReimburseIds] = useState<Record<string, boolean>>({});
  const [reimburseAmountById, setReimburseAmountById] = useState<Record<string, string>>({});
  const [reimburseDate, setReimburseDate] = useState(referenceDateISO);
  const [reimburseBatchNote, setReimburseBatchNote] = useState('');
  const [reimbursing, setReimbursing] = useState(false);

  // Confirmation modal for Live Google Sheets writes
  const [pendingConfirm, setPendingConfirm] = useState<PendingLiveConfirmation | null>(null);

  const targetTabName = workspace.sheetTabNames?.commonFundJournal || 'Nhật ký quỹ';

  const parsedAmount = useMemo(() => {
    const digits = amountText.replace(/[^\d]/g, '');
    return digits ? Number(digits) : 0;
  }, [amountText]);

  // Trạng thái quỹ hiện tại để báo rõ cho nhân viên & Chị A
  const fundStatusMeta = useMemo(() => {
    if (balanceSummary.currentBalance === null) {
      return {
        label: 'Chưa có số dư chốt quỹ từ Google Sheets',
        tone: 'neutral' as const,
        helper: 'Mặc định ghi nhận nhân viên ứng trước; Chị A xác nhận tình trạng quỹ khi duyệt.',
      };
    }
    if (balanceSummary.currentBalance <= 0) {
      return {
        label: 'Quỹ tạm hết · Nhân viên ứng trước',
        tone: 'warn' as const,
        helper: 'Số dư quỹ đang hết hoặc âm — nhân viên tạm ứng trước, quỹ về Chị A tick hoàn lại.',
      };
    }
    return {
      label: `Quỹ còn ${formatVnd(balanceSummary.currentBalance)}`,
      tone: 'ok' as const,
      helper: 'Có thể chi trực tiếp từ Tiền quỹ hoặc dùng để hoàn ứng các khoản nhân viên đã trả trước.',
    };
  }, [balanceSummary.currentBalance]);

  const syncDraftFields = (next: CommonFundChatDraft) => {
    setDraft(next);
    setAmountText(next.amount && next.amount > 0 ? next.amount.toLocaleString('vi-VN') : '');
  };

  const handleAttachReceiptFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!ALLOWED_RECEIPT_MIMES.has(file.type)) {
      setFormFeedback({
        tone: 'error',
        text: 'Chỉ hỗ trợ ảnh hóa đơn định dạng JPG, PNG hoặc WebP.',
      });
      e.target.value = '';
      return;
    }
    if (file.size > MAX_RECEIPT_IMAGE_BYTES) {
      setFormFeedback({
        tone: 'error',
        text: 'Ảnh hóa đơn vượt quá 4MB. Vui lòng chọn ảnh nhẹ hơn hoặc gửi đề xuất không kèm ảnh.',
      });
      e.target.value = '';
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      const commaIdx = dataUrl.indexOf(',');
      const base64Data = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : '';
      if (!base64Data) return;
      setReceiptImage({
        fileName: file.name,
        mimeType: file.type,
        base64Data,
        previewUrl: dataUrl,
      });
      setFormFeedback(null);
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleParseChat = async (overrideMessage?: string) => {
    const message = (overrideMessage ?? chatInput).trim();
    if (!message && !receiptImage) {
      setFormFeedback({
        tone: 'error',
        text: 'Hãy nhập mô tả khoản chi (VD: "Ứng trước 250k mua giấy in A4") hoặc đính kèm ảnh hóa đơn.',
      });
      return;
    }
    if (parsingChat) return;

    setParsingChat(true);
    setFormFeedback(null);
    const effectiveMsg = message || `Đọc thông tin từ ảnh hóa đơn ${receiptImage?.fileName ?? ''}`;
    setLastRawChatMessage(effectiveMsg);

    const requestBody = {
      message: effectiveMsg,
      referenceDateISO,
      defaultEntityId,
      entities: allowedEntities.map((ent) => ({
        id: ent.id,
        shortName: ent.shortName,
        name: ent.name,
      })),
      currentDraft: parseResult ? { ...draft, amount: parsedAmount || draft.amount } : undefined,
      imageAttachment: receiptImage
        ? {
            mimeType: receiptImage.mimeType,
            base64Data: receiptImage.base64Data,
            fileName: receiptImage.fileName,
          }
        : undefined,
    };

    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (mode === 'live') {
        const token = await getCurrentFirebaseIdToken().catch(() => null);
        if (token) headers.Authorization = `Bearer ${token}`;
      }
      const resp = await fetch('/api/common-fund/parse-chat', {
        method: 'POST',
        headers,
        body: JSON.stringify(requestBody),
      });
      const data = (await resp.json()) as {
        ok?: boolean;
        result?: CommonFundChatParseResult;
        message?: string;
      };
      if (resp.ok && data.ok && data.result) {
        setParseResult(data.result);
        syncDraftFields(data.result.draft);
        setShowManualFields(true);
        if (overrideMessage) setChatInput(overrideMessage);
      } else {
        // Fallback cục bộ bằng rule parser để không bao giờ chặn người dùng nhập liệu
        const fallback = parseCommonFundChatByRules({
          message: effectiveMsg,
          referenceDateISO,
          defaultEntityId,
          entities: allowedEntities,
          currentDraft: parseResult ? { ...draft, amount: parsedAmount || draft.amount } : undefined,
        });
        setParseResult(fallback);
        syncDraftFields(fallback.draft);
        setShowManualFields(true);
        if (overrideMessage) setChatInput(overrideMessage);
      }
    } catch {
      const fallback = parseCommonFundChatByRules({
        message: effectiveMsg,
        referenceDateISO,
        defaultEntityId,
        entities: allowedEntities,
        currentDraft: parseResult ? { ...draft, amount: parsedAmount || draft.amount } : undefined,
      });
      setParseResult(fallback);
      syncDraftFields(fallback.draft);
      setShowManualFields(true);
      if (overrideMessage) setChatInput(overrideMessage);
    } finally {
      setParsingChat(false);
    }
  };

  const resetChatComposer = () => {
    setChatInput('');
    setLastRawChatMessage('');
    setParseResult(null);
    setReceiptImage(null);
    syncDraftFields(
      createDefaultCommonFundChatDraft({
        referenceDateISO,
        defaultEntityId,
      }),
    );
    setVoucherStatus('Chờ kiểm tra');
  };

  const eligibleRefundOriginalOptions = useMemo(() => {
    if (draft.operationKind !== 'expense_refund') return [];
    return originalTxReferenceRows
      .filter((row) => row.txType === 'Chi')
      .map((row) => {
        const balance = computeRemainingAmountForOriginalTx({
          originalFixedId: row.fixedId,
          targetTxType: 'Hoàn chi',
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
  }, [draft.operationKind, originalTxReferenceRows, actualJournalRecords]);

  // Gửi đề xuất (Nhân viên) hoặc ghi thẳng vào Google Sheets (Chị A / Admin)
  const executeDirectManagerWrite = async () => {
    if (submitting) return;
    setSubmitting(true);
    setFormFeedback(null);
    try {
      const resolvedTxType =
        draft.operationKind === 'expense_refund'
          ? 'Hoàn chi'
          : draft.operationKind === 'advance_reimbursement'
            ? 'Bù ứng hộ'
            : 'Chi';
      const resolvedPaymentSource =
        draft.operationKind === 'personal_advance_expense' ? 'Ứng hộ cá nhân' : 'Tiền quỹ';
      const res = await createCommonFundExpenseWithSheetSync({
        date: draft.date,
        entityId: draft.entityId || defaultEntityId,
        operationKind: draft.operationKind,
        txType: resolvedTxType,
        expenseGroup: draft.expenseGroup,
        vendor: draft.vendor.trim() || draft.employeeNameHint.trim() || currentUser.displayName,
        description: draft.description.trim(),
        amount: parsedAmount,
        paymentSource: resolvedPaymentSource,
        beneficiaryUnit: draft.beneficiaryUnit,
        voucherLink: draft.voucherLink.trim() || undefined,
        originalTxId:
          draft.operationKind === 'expense_refund' ||
          draft.operationKind === 'advance_reimbursement'
            ? draft.originalTxId.trim()
            : undefined,
        voucherStatus: canConfirmCommonFundVoucher ? voucherStatus : 'Chờ kiểm tra',
        note: draft.note.trim() || undefined,
      });
      if (res.ok) {
        setFormFeedback({
          tone: draft.operationKind === 'planned_unpaid' ? 'info' : 'success',
          text: res.message,
        });
        resetChatComposer();
        setActiveSubTab(draft.operationKind === 'planned_unpaid' ? 'planned' : 'journal');
      } else {
        setFormFeedback({ tone: 'error', text: res.message });
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmitDraft = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setFormFeedback(null);

    if (!draft.description.trim()) {
      setFormFeedback({ tone: 'error', text: 'Vui lòng nhập hoặc kiểm tra lại nội dung khoản chi.' });
      return;
    }
    if (parsedAmount <= 0) {
      setFormFeedback({ tone: 'error', text: 'Vui lòng nhập số tiền hợp lệ (> 0 VNĐ).' });
      return;
    }

    // Luồng 1: Nhân viên gửi đề xuất chi / báo đã ứng trước lên Chị A duyệt
    if (!isManagerView) {
      setSubmitting(true);
      try {
        const res = await submitCommonFundProposal({
          rawChatMessage: lastRawChatMessage || chatInput.trim() || draft.description.trim(),
          date: draft.date,
          entityId: draft.entityId || defaultEntityId,
          description: draft.description.trim(),
          amount: parsedAmount,
          expenseGroup: draft.expenseGroup,
          beneficiaryUnit: draft.beneficiaryUnit,
          vendor: draft.vendor.trim() || currentUser.displayName,
          note: draft.note.trim() || undefined,
          voucherLink: draft.voucherLink.trim() || undefined,
          hasReceiptAttachment: Boolean(receiptImage),
          receiptFileName: receiptImage?.fileName,
          alreadyPaidByEmployee: draft.alreadyPaidByEmployee,
          requestedFundingMode: draft.alreadyPaidByEmployee ? 'personal_advance' : 'fund_cash',
        });
        if (res.ok) {
          setFormFeedback({ tone: 'success', text: res.message });
          resetChatComposer();
          setActiveSubTab('proposals');
        } else {
          setFormFeedback({ tone: 'error', text: res.message });
        }
      } finally {
        setSubmitting(false);
      }
      return;
    }

    // Luồng 2: Chị A / Admin ghi trực tiếp vào Nhật ký quỹ (Google Sheets)
    if (draft.operationKind === 'expense_refund' && !draft.originalTxId.trim()) {
      setFormFeedback({
        tone: 'error',
        text: 'Nghiệp vụ Hoàn chi cần chọn hoặc nhập ID giao dịch chi gốc (cột P).',
      });
      return;
    }

    if (mode === 'live' && draft.operationKind !== 'planned_unpaid') {
      const paymentSourceLabel =
        draft.operationKind === 'personal_advance_expense' ? 'Ứng hộ cá nhân' : 'Tiền quỹ';
      const txTypeLabel = draft.operationKind === 'expense_refund' ? 'Hoàn chi' : 'Chi';
      setPendingConfirm({
        kind: 'direct_write',
        title: `Xác nhận ghi vào ${targetTabName} (Google Sheets)`,
        summary:
          'Giao dịch sẽ được ghi trực tiếp vào dòng Q-xxxxxx trống tiếp theo trên Google Sheets thật và kiểm tra lại dữ liệu ngay sau khi ghi.',
        rowsPreview: [
          { label: 'Loại giao dịch (D)', value: txTypeLabel },
          { label: 'Nguồn thanh toán (L)', value: paymentSourceLabel },
          { label: 'Nội dung (E)', value: draft.description.trim() },
          { label: 'Số tiền (G)', value: formatVnd(parsedAmount) },
          { label: 'Nhóm chi (F) · Đơn vị (O)', value: `${draft.expenseGroup} · ${draft.beneficiaryUnit}` },
        ],
        onConfirm: executeDirectManagerWrite,
      });
      return;
    }

    await executeDirectManagerWrite();
  };

  // -------------------------------------------------------------------------
  // CHỊ A REVIEW PROPOSAL HANDLER
  // -------------------------------------------------------------------------
  const handleReviewProposal = async (
    proposal: CommonFundProposalRecord,
    decision: 'approve_personal_advance' | 'approve_fund_cash' | 'reject',
  ) => {
    if (reviewingProposalId) return;
    const reviewNote = reviewNotesById[proposal.id]?.trim() || '';

    const runReview = async () => {
      setReviewingProposalId(proposal.id);
      try {
        const res = await reviewCommonFundProposal({
          proposalId: proposal.id,
          decision,
          reviewNote: reviewNote || undefined,
        });
        if (res.ok) {
          setReviewNotesById((prev) => {
            const next = { ...prev };
            delete next[proposal.id];
            return next;
          });
        }
      } finally {
        setReviewingProposalId(null);
      }
    };

    if (mode === 'live' && decision !== 'reject') {
      const isAdvance = decision === 'approve_personal_advance';
      setPendingConfirm({
        kind: 'approve_proposal',
        title: isAdvance
          ? `Duyệt ứng trước & ghi ${targetTabName}`
          : `Duyệt chi từ Tiền quỹ & ghi ${targetTabName}`,
        summary: isAdvance
          ? `Hệ thống sẽ ghi dòng Chi (Ứng hộ cá nhân) vào Google Sheets thật và báo cho ${proposal.requesterName} biết quỹ đang tạm hết, ứng trước sẽ được bù lại khi quỹ về.`
          : `Hệ thống sẽ ghi dòng Chi (Tiền quỹ) vào Google Sheets thật và báo cho ${proposal.requesterName} biết quỹ đang còn tiền.`,
        rowsPreview: [
          { label: 'Người đề xuất', value: `${proposal.requesterName} (${proposal.code})` },
          { label: 'Nội dung (E)', value: proposal.description },
          { label: 'Số tiền (G)', value: formatVnd(proposal.amount) },
          { label: 'Nguồn thanh toán (L)', value: isAdvance ? 'Ứng hộ cá nhân' : 'Tiền quỹ' },
          { label: 'Nhóm chi (F) · Đơn vị (O)', value: `${proposal.expenseGroup} · ${proposal.beneficiaryUnit}` },
        ],
        onConfirm: runReview,
      });
      return;
    }

    await runReview();
  };

  // -------------------------------------------------------------------------
  // CHỊ A 1-TICK BATCH REIMBURSEMENT HANDLERS
  // -------------------------------------------------------------------------
  const filteredPendingReimbursements = useMemo(() => {
    const q = reimburseSearch.trim().toLowerCase();
    if (!q) return pendingReimbursements;
    return pendingReimbursements.filter(
      (item) =>
        item.fixedId.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q) ||
        item.employeeOrVendor.toLowerCase().includes(q) ||
        item.beneficiaryUnit.toLowerCase().includes(q),
    );
  }, [pendingReimbursements, reimburseSearch]);

  const getPlannedReimburseAmount = (item: PendingReimbursementItem): number => {
    const raw = reimburseAmountById[item.fixedId];
    if (raw === undefined) return item.remainingAmount;
    const digits = raw.replace(/[^\d]/g, '');
    return digits ? Number(digits) : 0;
  };

  const selectedReimbursementItems = useMemo<BatchReimbursementSelectionItem[]>(() => {
    return pendingReimbursements
      .filter((item) => selectedReimburseIds[item.fixedId])
      .map((item) => ({
        fixedId: item.fixedId,
        amount: getPlannedReimburseAmount(item),
        description: item.description,
        employeeOrVendor: item.employeeOrVendor,
        expenseGroup: item.expenseGroup,
        beneficiaryUnit: item.beneficiaryUnit,
        entityId: item.entityId,
        linkedProposalId: item.linkedProposalId,
        requesterUid: item.requesterUid,
        requesterEmail: item.requesterEmail,
        voucherLink: item.voucherLink,
      }));
  }, [pendingReimbursements, selectedReimburseIds, reimburseAmountById]);

  const selectedReimburseTotalVnd = useMemo(
    () => selectedReimbursementItems.reduce((sum, item) => sum + item.amount, 0),
    [selectedReimbursementItems],
  );

  const allFilteredSelected =
    filteredPendingReimbursements.length > 0 &&
    filteredPendingReimbursements.every((item) => Boolean(selectedReimburseIds[item.fixedId]));

  const toggleSelectAllFiltered = () => {
    if (allFilteredSelected) {
      setSelectedReimburseIds((prev) => {
        const next = { ...prev };
        for (const item of filteredPendingReimbursements) {
          delete next[item.fixedId];
        }
        return next;
      });
    } else {
      setSelectedReimburseIds((prev) => {
        const next = { ...prev };
        for (const item of filteredPendingReimbursements) {
          next[item.fixedId] = true;
        }
        return next;
      });
    }
  };

  const executeBatchReimbursement = async () => {
    if (reimbursing) return;
    setReimbursing(true);
    try {
      const res = await reimburseCommonFundAdvances(selectedReimbursementItems, {
        reimbursementDate: reimburseDate,
        note: reimburseBatchNote.trim() || undefined,
      });
      if (res.succeededCount > 0) {
        setSelectedReimburseIds((prev) => {
          const next = { ...prev };
          for (const r of res.results) {
            if (r.ok) delete next[r.fixedId];
          }
          return next;
        });
        setReimburseBatchNote('');
      }
    } finally {
      setReimbursing(false);
    }
  };

  const handleConfirmBatchReimburse = async () => {
    if (reimbursing) return;
    const validation = validateBatchReimbursementSelection({
      selections: selectedReimbursementItems,
      pendingItems: pendingReimbursements,
    });
    if (!validation.ok) {
      notify('error', validation.message);
      return;
    }

    if (mode === 'live') {
      setPendingConfirm({
        kind: 'batch_reimburse',
        title: `Xác nhận hoàn ứng ${selectedReimbursementItems.length} khoản vào ${targetTabName}`,
        summary: `Mỗi khoản đã tick sẽ được ghi 1 dòng "Bù ứng hộ" (Nguồn: Tiền quỹ, Cột P = mã Q-xxxxxx gốc) vào Google Sheets thật và tự động thông báo cho nhân viên.`,
        rowsPreview: [
          { label: 'Số khoản đã tick', value: `${selectedReimbursementItems.length} khoản` },
          { label: 'Tổng tiền hoàn ứng', value: formatVnd(selectedReimburseTotalVnd) },
          { label: 'Ngày chi hoàn (B)', value: reimburseDate },
          {
            label: 'Danh sách ID gốc (P)',
            value: selectedReimbursementItems.map((i) => i.fixedId).join(', '),
          },
        ],
        onConfirm: executeBatchReimbursement,
      });
      return;
    }

    await executeBatchReimbursement();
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

  const proposalStatusMeta = (proposal: CommonFundProposalRecord) => {
    switch (proposal.status) {
      case 'pending_review':
        return { label: 'Chờ chị A duyệt', className: 'text-[#9A4A10]' };
      case 'approved_personal_advance':
        return { label: 'Đã duyệt · Quỹ tạm hết (Ứng trước)', className: 'text-[#1577AA]' };
      case 'approved_fund_cash':
        return { label: 'Đã duyệt · Quỹ còn tiền (Chi quỹ)', className: 'text-[#15803D]' };
      case 'reimbursed':
        return { label: 'Đã hoàn ứng từ quỹ', className: 'text-[#15803D]' };
      case 'rejected':
        return { label: 'Từ chối', className: 'text-[#DC2626]' };
    }
  };

  return (
    <div className="space-y-5 pb-8 min-w-0 max-w-full overflow-x-hidden">
      {/* TẦNG 1: Header vận hành + Trạng thái quỹ hiện tại */}
      <div className="bg-white rounded-2xl border border-[#DCE2F2] p-4 sm:p-5 flex flex-col gap-3 min-w-0">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 min-w-0">
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#475569]">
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
              <span className="text-[#CBD5E1]" aria-hidden="true">
                ·
              </span>
              <span
                className={`font-semibold ${
                  fundStatusMeta.tone === 'ok'
                    ? 'text-[#15803D]'
                    : fundStatusMeta.tone === 'warn'
                      ? 'text-[#9A4A10]'
                      : 'text-[#475569]'
                }`}
              >
                {fundStatusMeta.label}
              </span>
            </div>
            <h1 className="font-editorial text-xl sm:text-[22px] font-semibold text-[#232B78]">
              {isManagerView
                ? 'Điều phối Quỹ chung · Duyệt chi & Hoàn ứng'
                : 'Đề xuất chi & Báo ứng trước Quỹ chung'}
            </h1>
            <p className="text-sm text-[#475569]">
              {isManagerView
                ? 'Nhập nhanh bằng chat, duyệt đề xuất nhân viên kèm báo quỹ còn hay hết, và tick hoàn ứng 1 chạm khi quỹ về.'
                : 'Nhắn nhanh khoản chi (kèm ảnh hóa đơn nếu có) — hệ thống tự điền thông tin và gửi Chị A duyệt, báo quỹ còn hay tạm ứng trước.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {mode === 'demo' && dataIsolation.canApproveCommonFund && (
              <div
                className="inline-flex rounded-xl bg-[#F1F5F9] p-1 gap-1"
                role="group"
                aria-label="Chuyển góc nhìn thử nghiệm"
              >
                <button
                  type="button"
                  onClick={() => setDemoPerspective('manager')}
                  className={`min-h-[36px] px-3 py-1 rounded-lg text-xs font-semibold transition cursor-pointer ${
                    demoPerspective === 'manager'
                      ? 'bg-white text-[#232B78] shadow-xs'
                      : 'text-[#475569] hover:text-[#232B78]'
                  }`}
                >
                  Góc nhìn Chị A
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setDemoPerspective('employee');
                    setActiveSubTab('proposals');
                  }}
                  className={`min-h-[36px] px-3 py-1 rounded-lg text-xs font-semibold transition cursor-pointer ${
                    demoPerspective === 'employee'
                      ? 'bg-white text-[#232B78] shadow-xs'
                      : 'text-[#475569] hover:text-[#232B78]'
                  }`}
                >
                  Góc nhìn Nhân viên
                </button>
              </div>
            )}

            {isManagerView && (
              <button
                type="button"
                onClick={() => setActiveTab('approvals')}
                className="min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#DCE2F2] bg-white px-4 py-2 text-xs font-semibold text-[#232B78] hover:bg-[#F7F9FC] transition shrink-0 cursor-pointer"
              >
                Xin bổ sung quỹ
                <ArrowRight className="w-3.5 h-3.5 shrink-0" />
              </button>
            )}
          </div>
        </div>

        {/* Thanh 5 chỉ số Quỹ chung phẳng (chỉ hiển thị cho người có quyền xem sổ Quỹ chung) */}
        {canSeeFullLedger && (
          <div className="pt-3 border-t border-[#E6EBF7] grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-y-3 sm:divide-x sm:divide-[#E6EBF7]">
            <div className="pr-3">
              <p className="text-[11px] font-medium text-[#64748B]">Số dư đầu kỳ</p>
              <p
                className={`mt-0.5 text-sm font-bold font-mono tabular-nums ${
                  balanceSummary.openingBalance === null
                    ? 'text-[#9A4A10] text-xs font-sans font-semibold'
                    : 'text-[#232B78]'
                }`}
              >
                {formatNullableVnd(balanceSummary.openingBalance)}
              </p>
            </div>
            <div className="sm:px-3">
              <p className="text-[11px] font-medium text-[#64748B]">Tiền được cấp</p>
              <p
                className={`mt-0.5 text-sm font-bold font-mono tabular-nums ${
                  balanceSummary.replenishmentTotal === null
                    ? 'text-[#9A4A10] text-xs font-sans font-semibold'
                    : 'text-[#1577AA]'
                }`}
              >
                {formatNullableVnd(balanceSummary.replenishmentTotal)}
              </p>
            </div>
            <div className="pr-3 sm:px-3">
              <p className="text-[11px] font-medium text-[#64748B]">Thực chi quỹ</p>
              <p className="mt-0.5 text-sm font-bold font-mono tabular-nums text-[#111827]">
                {formatVnd(balanceSummary.actualSpent)}
              </p>
            </div>
            <div className="sm:px-3">
              <p className="text-[11px] font-medium text-[#64748B]">Số dư quỹ hiện tại</p>
              <p
                className={`mt-0.5 text-sm font-bold font-mono tabular-nums ${
                  balanceSummary.currentBalance === null
                    ? 'text-[#9A4A10] text-xs font-sans font-semibold'
                    : balanceSummary.currentBalance <= 0
                      ? 'text-[#DC2626]'
                      : 'text-[#15803D]'
                }`}
              >
                {formatNullableVnd(balanceSummary.currentBalance)}
              </p>
            </div>
            <div className="col-span-2 sm:col-span-1 sm:pl-3">
              <p className="text-[11px] font-medium text-[#64748B]">Chờ hoàn ứng (NV ứng)</p>
              <p className="mt-0.5 text-sm font-bold font-mono tabular-nums text-[#9A4A10]">
                {formatVnd(totalPendingReimbursementVnd)}
                <span className="ml-1.5 text-[11px] font-sans font-normal text-[#64748B]">
                  ({pendingReimbursements.length} khoản)
                </span>
              </p>
            </div>
          </div>
        )}
      </div>

      {/* TẦNG 2: Không gian làm việc 2 cột — Trái: Chat AI & Phiếu tự điền · Phải: Hàng đợi duyệt, Tick hoàn ứng & Sổ Quỹ */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start min-w-0">
        {/* CỘT TRÁI (5/12): THANH CHAT AI TỰ ĐỘNG PHÂN TÍCH & ĐIỀN PHIẾU */}
        <section
          aria-label="Nhập liệu Quỹ chung bằng chat"
          className="xl:col-span-5 bg-white rounded-2xl border border-[#DCE2F2] overflow-hidden min-w-0"
        >
          <div className="px-4 sm:px-5 py-3.5 border-b border-[#E6EBF7] bg-[#F8FAFD] flex items-center justify-between gap-2">
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-[#232B78] flex items-center gap-2">
                <MessageSquareText className="w-4 h-4 text-[#1577AA] shrink-0" />
                {isManagerView ? 'Chat nhập nhanh Quỹ chung' : 'Chat gửi đề xuất Quỹ chung'}
              </h2>
              <p className="mt-0.5 text-xs text-[#64748B]">
                Gõ tự nhiên như nhắn tin — hệ thống tự bóc tách số tiền, nhóm chi và đơn vị.
              </p>
            </div>

            <button
              type="button"
              onClick={() => setShowManualFields((v) => !v)}
              className="min-h-[36px] inline-flex items-center gap-1 rounded-lg border border-[#DCE2F2] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#232B78] hover:bg-[#F1F5F9] transition shrink-0 cursor-pointer"
            >
              <PenLine className="w-3.5 h-3.5" />
              {showManualFields ? 'Thu gọn phiếu' : 'Điền tay'}
            </button>
          </div>

          <div className="p-4 sm:p-5 space-y-4">
            {/* Thanh chat + đính kèm ảnh hóa đơn (không bắt buộc) */}
            <div className="space-y-2.5">
              <div className="rounded-xl border border-[#CBD5E1] bg-white focus-within:border-[#1577AA] transition overflow-hidden">
                <textarea
                  rows={3}
                  value={chatInput}
                  onChange={(e) => setChatInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      void handleParseChat();
                    }
                  }}
                  placeholder="VD: Em ứng trước 350k mua giấy in A4 cho Hành chính, VPP Hồng Hà..."
                  className="w-full resize-none border-0 px-3.5 pt-3 pb-2 text-sm text-[#111827] placeholder:text-[#94A3B8] focus:outline-none"
                />

                {receiptImage && (
                  <div className="mx-3 mb-2 flex items-center justify-between gap-2 rounded-lg bg-[#F8FAFD] px-2.5 py-1.5 text-xs text-[#334155]">
                    <div className="flex items-center gap-2 min-w-0">
                      <img
                        src={receiptImage.previewUrl}
                        alt={receiptImage.fileName}
                        className="w-8 h-8 rounded object-cover shrink-0 border border-[#DCE2F2]"
                      />
                      <span className="truncate font-medium">{receiptImage.fileName}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setReceiptImage(null)}
                      aria-label="Xóa ảnh hóa đơn đính kèm"
                      className="p-1 text-[#64748B] hover:text-[#DC2626] cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                )}

                <div className="flex items-center justify-between gap-2 px-3 py-2 bg-[#F8FAFD] border-t border-[#E6EBF7]">
                  <div className="flex items-center gap-1.5">
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      onChange={handleAttachReceiptFile}
                      className="hidden"
                    />
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-[#475569] hover:bg-white hover:text-[#232B78] transition cursor-pointer"
                    >
                      <ImagePlus className="w-4 h-4 text-[#1577AA]" />
                      <span>Ảnh hóa đơn</span>
                      <span className="text-[11px] text-[#94A3B8] hidden sm:inline">
                        (không bắt buộc)
                      </span>
                    </button>
                  </div>

                  <button
                    type="button"
                    disabled={parsingChat || (!chatInput.trim() && !receiptImage)}
                    onClick={() => void handleParseChat()}
                    className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg bg-[#1577AA] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#10628E] disabled:opacity-45 transition cursor-pointer"
                  >
                    {parsingChat ? (
                      <>
                        <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                        Đang phân tích...
                      </>
                    ) : (
                      <>
                        <Sparkles className="w-3.5 h-3.5" />
                        Phân tích &amp; điền
                      </>
                    )}
                  </button>
                </div>
              </div>

              {/* Gợi ý nhanh khi chưa nhập */}
              {!parseResult && !showManualFields && (
                <div className="space-y-1.5">
                  <p className="text-[11px] font-medium text-[#64748B]">Mẫu nhắn nhanh (chạm để thử):</p>
                  <div className="space-y-1">
                    {QUICK_CHAT_EXAMPLES.map((example) => (
                      <button
                        key={example}
                        type="button"
                        onClick={() => void handleParseChat(example)}
                        className="w-full text-left rounded-lg px-2.5 py-2 text-xs text-[#334155] bg-[#F8FAFD] hover:bg-[#EEF2FF] hover:text-[#232B78] transition cursor-pointer"
                      >
                        “{example}”
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Phản hồi tóm tắt sau khi AI bóc tách */}
            {parseResult && (
              <div className="rounded-xl bg-[#F0F7FF] px-3.5 py-2.5 text-xs text-[#1E3A5F] space-y-1">
                <p className="font-medium leading-relaxed">{parseResult.assistantReply}</p>
                {parseResult.extractedHighlights.length > 0 && (
                  <p className="text-[11px] text-[#475569]">
                    {parseResult.extractedHighlights.join(' · ')}
                  </p>
                )}
              </div>
            )}

            {/* Biểu mẫu xem trước & chỉnh sửa trực tiếp (mở ngay sau khi phân tích hoặc khi bấm Điền tay) */}
            {(showManualFields || parseResult) && (
              <form onSubmit={handleSubmitDraft} className="space-y-3.5 pt-2 border-t border-[#E6EBF7]">
                {/* Chọn hình thức chi — Mặc định: Nhân viên ứng trước */}
                {!isManagerView ? (
                  <div className="space-y-1.5">
                    <label className="block text-xs font-semibold text-[#334155]">
                      Tình trạng thanh toán của bạn
                    </label>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          setDraft((prev) => ({
                            ...prev,
                            alreadyPaidByEmployee: true,
                            operationKind: 'personal_advance_expense',
                          }))
                        }
                        className={`min-h-[44px] rounded-xl border px-3 py-2 text-left transition cursor-pointer ${
                          draft.alreadyPaidByEmployee
                            ? 'border-[#232B78] bg-[#EEF2FF] text-[#232B78]'
                            : 'border-[#DCE2F2] bg-white text-[#475569] hover:bg-[#F8FAFD]'
                        }`}
                      >
                        <div className="text-xs font-semibold">Tôi đã ứng trước</div>
                        <div className="text-[11px] opacity-80">Xin Chị A duyệt &amp; chờ hoàn khi quỹ về</div>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setDraft((prev) => ({
                            ...prev,
                            alreadyPaidByEmployee: false,
                            operationKind: 'actual_fund_expense',
                          }))
                        }
                        className={`min-h-[44px] rounded-xl border px-3 py-2 text-left transition cursor-pointer ${
                          !draft.alreadyPaidByEmployee
                            ? 'border-[#232B78] bg-[#EEF2FF] text-[#232B78]'
                            : 'border-[#DCE2F2] bg-white text-[#475569] hover:bg-[#F8FAFD]'
                        }`}
                      >
                        <div className="text-xs font-semibold">Đề xuất chi mới</div>
                        <div className="text-[11px] opacity-80">Chị A duyệt &amp; báo quỹ còn hay hết</div>
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    <label className="block text-xs font-semibold text-[#334155]">
                      Loại ghi nhận trên Nhật ký quỹ
                    </label>
                    <div className="grid grid-cols-2 gap-1.5">
                      {MANAGER_OPERATION_OPTIONS.map((opt) => {
                        const active = draft.operationKind === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() =>
                              setDraft((prev) => ({
                                ...prev,
                                operationKind: opt.id,
                                alreadyPaidByEmployee: opt.id === 'personal_advance_expense',
                              }))
                            }
                            className={`min-h-[40px] rounded-lg border px-2.5 py-1.5 text-xs font-semibold text-left transition cursor-pointer ${
                              active
                                ? 'border-[#232B78] bg-[#EEF2FF] text-[#232B78]'
                                : 'border-[#DCE2F2] bg-white text-[#475569] hover:bg-[#F8FAFD]'
                            }`}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                    <p className="text-[11px] text-[#64748B]">
                      {
                        (
                          MANAGER_OPERATION_OPTIONS.find((m) => m.id === draft.operationKind) ??
                          MANAGER_OPERATION_OPTIONS[0]
                        ).helper
                      }
                    </p>
                  </div>
                )}

                {/* Liên kết giao dịch gốc khi Chị A chọn Hoàn chi */}
                {isManagerView && draft.operationKind === 'expense_refund' && (
                  <div className="space-y-1">
                    <label className="block text-xs font-semibold text-[#334155]">
                      Giao dịch chi gốc cần hoàn (Cột P) <span className="text-[#DC2626]">*</span>
                    </label>
                    {eligibleRefundOriginalOptions.length > 0 ? (
                      <select
                        value={draft.originalTxId}
                        onChange={(e) =>
                          setDraft((prev) => ({ ...prev, originalTxId: e.target.value }))
                        }
                        required
                        className="w-full min-h-[44px] rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm text-[#111827] focus:border-[#1577AA] focus:outline-none"
                      >
                        <option value="">-- Chọn giao dịch gốc --</option>
                        {eligibleRefundOriginalOptions.map((opt) => (
                          <option key={opt.fixedId} value={opt.fixedId}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        type="text"
                        value={draft.originalTxId}
                        onChange={(e) =>
                          setDraft((prev) => ({ ...prev, originalTxId: e.target.value }))
                        }
                        placeholder="Nhập ID gốc (VD: Q-000012)"
                        required
                        className="w-full min-h-[44px] rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm font-mono text-[#111827] focus:border-[#1577AA] focus:outline-none"
                      />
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
                      value={draft.date}
                      onChange={(e) => setDraft((prev) => ({ ...prev, date: e.target.value }))}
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
                      value={amountText}
                      onChange={(e) => {
                        const raw = e.target.value.replace(/[^\d]/g, '');
                        setAmountText(raw ? Number(raw).toLocaleString('vi-VN') : '');
                        setDraft((prev) => ({ ...prev, amount: raw ? Number(raw) : null }));
                      }}
                      placeholder="350.000"
                      required
                      className="w-full min-h-[44px] rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm font-semibold font-mono tabular-nums text-[#111827] focus:border-[#1577AA] focus:outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#334155] mb-1">
                    Nội dung chi <span className="text-[#DC2626]">*</span>
                  </label>
                  <input
                    type="text"
                    value={draft.description}
                    onChange={(e) =>
                      setDraft((prev) => ({ ...prev, description: e.target.value }))
                    }
                    placeholder="VD: Mua giấy in A4 và nước uống văn phòng"
                    required
                    className="w-full min-h-[44px] rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm text-[#111827] focus:border-[#1577AA] focus:outline-none"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-[#334155] mb-1">
                      Nhóm chi
                    </label>
                    <select
                      value={draft.expenseGroup}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          expenseGroup: e.target.value as CommonFundExpenseGroup,
                        }))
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
                      Đơn vị hưởng chi
                    </label>
                    <select
                      value={draft.beneficiaryUnit}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          beneficiaryUnit: e.target.value as CommonFundBeneficiaryUnit,
                        }))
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
                      Người ứng / Nhà cung cấp
                    </label>
                    <input
                      type="text"
                      value={draft.vendor}
                      onChange={(e) => setDraft((prev) => ({ ...prev, vendor: e.target.value }))}
                      placeholder={
                        draft.operationKind === 'personal_advance_expense'
                          ? 'VD: Nguyễn Minh / VPP Hồng Hà'
                          : 'VD: VPP Hồng Hà'
                      }
                      className="w-full min-h-[44px] rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm text-[#111827] focus:border-[#1577AA] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#334155] mb-1">
                      Pháp nhân
                    </label>
                    <select
                      value={draft.entityId}
                      onChange={(e) => setDraft((prev) => ({ ...prev, entityId: e.target.value }))}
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

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className={isManagerView && canConfirmCommonFundVoucher ? '' : 'sm:col-span-2'}>
                    <label className="block text-xs font-semibold text-[#334155] mb-1">
                      Link chứng từ (tùy chọn)
                    </label>
                    <div className="relative">
                      <Link2 className="w-4 h-4 text-[#94A3B8] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="text"
                        value={draft.voucherLink}
                        onChange={(e) =>
                          setDraft((prev) => ({ ...prev, voucherLink: e.target.value }))
                        }
                        placeholder="Dán link Drive / hóa đơn..."
                        className="w-full min-h-[44px] rounded-lg border border-[#CBD5E1] pl-9 pr-3 py-2 text-sm text-[#111827] focus:border-[#1577AA] focus:outline-none"
                      />
                    </div>
                  </div>

                  {isManagerView &&
                    canConfirmCommonFundVoucher &&
                    draft.operationKind !== 'planned_unpaid' && (
                      <div>
                        <label className="block text-xs font-semibold text-[#334155] mb-1 flex items-center gap-1">
                          <ShieldCheck className="w-3.5 h-3.5 text-[#15803D]" />
                          Chứng từ (Cột Q)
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

                <div>
                  <label className="block text-xs font-semibold text-[#334155] mb-1">
                    Ghi chú bổ sung (tùy chọn)
                  </label>
                  <input
                    type="text"
                    value={draft.note}
                    onChange={(e) => setDraft((prev) => ({ ...prev, note: e.target.value }))}
                    placeholder="Ghi chú thêm cho Chị A / sổ quỹ..."
                    className="w-full min-h-[44px] rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm text-[#111827] focus:border-[#1577AA] focus:outline-none"
                  />
                </div>

                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="submit"
                    disabled={submitting}
                    className="flex-1 min-h-[46px] inline-flex items-center justify-center gap-2 rounded-xl bg-[#232B78] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#1A2060] disabled:opacity-50 transition cursor-pointer"
                  >
                    {submitting ? (
                      <>
                        <RefreshCw className="w-4 h-4 animate-spin" />
                        Đang xử lý...
                      </>
                    ) : !isManagerView ? (
                      <>
                        <Send className="w-4 h-4" />
                        Gửi Chị A duyệt
                      </>
                    ) : draft.operationKind === 'planned_unpaid' ? (
                      <>
                        <Clock className="w-4 h-4" />
                        Lưu khoản dự kiến chưa chi
                      </>
                    ) : (
                      <>
                        <Check className="w-4 h-4" />
                        Ghi vào Nhật ký quỹ (Google Sheets)
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={resetChatComposer}
                    className="min-h-[46px] rounded-xl border border-[#DCE2F2] bg-white px-3.5 text-xs font-semibold text-[#475569] hover:bg-[#F8FAFD] transition cursor-pointer"
                  >
                    Xóa
                  </button>
                </div>
              </form>
            )}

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
          </div>
        </section>

        {/* CỘT PHẢI (7/12): HÀNG ĐỢI DUYỆT · TICK HOÀN ỨNG · NHẬT KÝ QUỸ (GOOGLE SHEETS) */}
        <section className="xl:col-span-7 bg-white rounded-2xl border border-[#DCE2F2] overflow-hidden min-w-0">
          {/* Thanh chuyển tab nghiệp vụ */}
          <div className="px-4 sm:px-5 py-3 border-b border-[#E6EBF7] bg-[#F8FAFD] flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1 rounded-xl bg-[#EEF2F7] p-1">
              <button
                type="button"
                onClick={() => setActiveSubTab('proposals')}
                className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
                  activeSubTab === 'proposals'
                    ? 'bg-white text-[#232B78] shadow-xs'
                    : 'text-[#475569] hover:text-[#232B78]'
                }`}
              >
                {isManagerView
                  ? `Đề xuất chờ duyệt (${pendingProposals.length})`
                  : `Đề xuất của tôi (${visibleProposals.length})`}
              </button>

              {isManagerView && (
                <button
                  type="button"
                  onClick={() => setActiveSubTab('reimburse')}
                  className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
                    activeSubTab === 'reimburse'
                      ? 'bg-white text-[#232B78] shadow-xs'
                      : 'text-[#475569] hover:text-[#232B78]'
                  }`}
                >
                  Chờ hoàn ứng · Tick bù quỹ ({pendingReimbursements.length})
                </button>
              )}

              {canSeeFullLedger && (
                <>
                  <button
                    type="button"
                    onClick={() => setActiveSubTab('journal')}
                    className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
                      activeSubTab === 'journal'
                        ? 'bg-white text-[#232B78] shadow-xs'
                        : 'text-[#475569] hover:text-[#232B78]'
                    }`}
                  >
                    Nhật ký quỹ ({actualJournalRecords.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveSubTab('planned')}
                    className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
                      activeSubTab === 'planned'
                        ? 'bg-white text-[#232B78] shadow-xs'
                        : 'text-[#475569] hover:text-[#232B78]'
                    }`}
                  >
                    Dự kiến ({plannedUnpaidRecords.length})
                  </button>
                </>
              )}
            </div>

            {canSeeFullLedger &&
              balanceSummary.syncAttentionCount > 0 &&
              activeSubTab === 'journal' && (
                <span className="text-xs font-semibold text-[#B91C1C]">
                  {balanceSummary.syncAttentionCount} dòng cần kiểm tra / đồng bộ lại
                </span>
              )}
          </div>

          {/* TAB 1: ĐỀ XUẤT CHỜ DUYỆT (CHỊ A) / ĐỀ XUẤT CỦA TÔI (NHÂN VIÊN) */}
          {activeSubTab === 'proposals' && (
            <div className="divide-y divide-[#EEF2F7]">
              {visibleProposals.length === 0 ? (
                <div className="py-12 px-5 text-center space-y-1.5">
                  <p className="text-sm font-semibold text-[#232B78]">
                    {isManagerView
                      ? 'Chưa có đề xuất Quỹ chung nào từ nhân viên'
                      : 'Bạn chưa gửi đề xuất Quỹ chung nào'}
                  </p>
                  <p className="text-xs text-[#64748B]">
                    Nhập khoản chi vào thanh chat bên trái — hệ thống sẽ tự điền và gửi lên danh sách này.
                  </p>
                </div>
              ) : (
                visibleProposals.map((proposal) => {
                  const st = proposalStatusMeta(proposal);
                  const isBusy = reviewingProposalId === proposal.id;
                  return (
                    <article key={proposal.id} className="p-4 sm:p-5 space-y-3">
                      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2">
                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#64748B]">
                            <span className="font-mono font-semibold text-[#232B78]">
                              {proposal.code}
                            </span>
                            <span>·</span>
                            <span className="font-medium text-[#111827]">
                              {proposal.requesterName}
                            </span>
                            <span>·</span>
                            <span className="font-mono">{proposal.date}</span>
                            <span>·</span>
                            <span className={`font-semibold ${st.className}`}>{st.label}</span>
                          </div>
                          <h3 className="text-sm font-semibold text-[#111827] leading-snug">
                            {proposal.description}
                          </h3>
                          <p className="text-xs text-[#64748B]">
                            {proposal.expenseGroup} · {proposal.beneficiaryUnit} · NCC/Người nhận:{' '}
                            {proposal.vendor}
                            {proposal.alreadyPaidByEmployee
                              ? ' · NV báo đã ứng trước'
                              : ' · NV hỏi quỹ còn/hết'}
                            {proposal.hasReceiptAttachment && proposal.receiptFileName
                              ? ` · Đính kèm ${proposal.receiptFileName}`
                              : ''}
                          </p>
                        </div>

                        <div className="text-left sm:text-right shrink-0">
                          <div className="text-base font-bold font-mono tabular-nums text-[#111827]">
                            {formatVnd(proposal.amount)}
                          </div>
                          {proposal.sheetFixedRowId && (
                            <div className="text-[11px] font-mono font-semibold text-[#1577AA]">
                              Sổ quỹ: {proposal.sheetFixedRowId}
                            </div>
                          )}
                          {proposal.reimbursementSheetFixedRowId && (
                            <div className="text-[11px] font-mono font-semibold text-[#15803D]">
                              Hoàn ứng: {proposal.reimbursementSheetFixedRowId}
                            </div>
                          )}
                        </div>
                      </div>

                      {proposal.rawChatMessage &&
                        proposal.rawChatMessage !== proposal.description && (
                          <p className="text-xs text-[#475569] bg-[#F8FAFD] rounded-lg px-3 py-2 italic">
                            “{proposal.rawChatMessage}”
                          </p>
                        )}

                      {/* Phản hồi tình trạng quỹ từ Chị A */}
                      {proposal.status !== 'pending_review' && proposal.reviewNote && (
                        <div
                          className={`rounded-lg px-3 py-2 text-xs ${
                            proposal.status === 'rejected'
                              ? 'bg-[#FEF2F2] text-[#991B1B]'
                              : proposal.status === 'approved_personal_advance'
                                ? 'bg-[#EFF6FF] text-[#1E3A8A]'
                                : 'bg-[#ECFDF5] text-[#166534]'
                          }`}
                        >
                          <span className="font-semibold">
                            {proposal.reviewedByName || 'Phụ trách Quỹ chung'}:
                          </span>{' '}
                          {proposal.reviewNote}
                        </div>
                      )}

                      {/* Hành động duyệt của Chị A kèm báo quỹ còn hay hết */}
                      {isManagerView && proposal.status === 'pending_review' && (
                        <div className="space-y-2.5 pt-1">
                          <input
                            type="text"
                            value={reviewNotesById[proposal.id] ?? ''}
                            onChange={(e) =>
                              setReviewNotesById((prev) => ({
                                ...prev,
                                [proposal.id]: e.target.value,
                              }))
                            }
                            placeholder="Lời nhắn cho nhân viên (VD: Quỹ đang tạm hết, em ứng trước thứ 6 chị bù nhé)..."
                            className="w-full min-h-[40px] rounded-lg border border-[#CBD5E1] px-3 py-1.5 text-xs text-[#111827] focus:border-[#1577AA] focus:outline-none"
                          />
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() =>
                                void handleReviewProposal(proposal, 'approve_personal_advance')
                              }
                              className="min-h-[42px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#232B78] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#1A2060] disabled:opacity-50 transition cursor-pointer"
                            >
                              {isBusy ? (
                                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <CheckCircle2 className="w-3.5 h-3.5" />
                              )}
                              Quỹ tạm hết · Duyệt ứng trước
                            </button>

                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() =>
                                void handleReviewProposal(proposal, 'approve_fund_cash')
                              }
                              className="min-h-[42px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#15803D] bg-white px-3.5 py-2 text-xs font-semibold text-[#15803D] hover:bg-[#ECFDF5] disabled:opacity-50 transition cursor-pointer"
                            >
                              <Wallet className="w-3.5 h-3.5" />
                              Quỹ còn tiền · Duyệt chi quỹ
                            </button>

                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleReviewProposal(proposal, 'reject')}
                              className="min-h-[42px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#FCA5A5] bg-white px-3 py-2 text-xs font-semibold text-[#B91C1C] hover:bg-[#FEF2F2] disabled:opacity-50 transition cursor-pointer"
                            >
                              <XCircle className="w-3.5 h-3.5" />
                              Từ chối
                            </button>
                          </div>
                        </div>
                      )}
                    </article>
                  );
                })
              )}
            </div>
          )}

          {/* TAB 2: CHỜ HOÀN ỨNG · TICK 1 CHẠM BÙ QUỸ (CHỊ A) */}
          {activeSubTab === 'reimburse' && isManagerView && (
            <div className="space-y-0">
              <div className="p-4 sm:px-5 border-b border-[#E6EBF7] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex-1 min-w-0">
                  <input
                    type="search"
                    value={reimburseSearch}
                    onChange={(e) => setReimburseSearch(e.target.value)}
                    placeholder="Tìm theo tên nhân viên, mã Q-xxxxxx hoặc nội dung..."
                    className="w-full min-h-[40px] rounded-lg border border-[#CBD5E1] px-3 py-1.5 text-xs text-[#111827] focus:border-[#1577AA] focus:outline-none"
                  />
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <label className="text-xs font-medium text-[#475569] whitespace-nowrap">
                    Ngày hoàn:
                  </label>
                  <input
                    type="date"
                    value={reimburseDate}
                    onChange={(e) => setReimburseDate(e.target.value)}
                    className="min-h-[40px] rounded-lg border border-[#CBD5E1] px-2.5 py-1 text-xs font-mono text-[#111827] focus:border-[#1577AA] focus:outline-none"
                  />
                </div>
              </div>

              {filteredPendingReimbursements.length === 0 ? (
                <div className="py-12 px-5 text-center space-y-1.5">
                  <p className="text-sm font-semibold text-[#232B78]">
                    Không còn khoản ứng hộ cá nhân nào chờ hoàn ứng
                  </p>
                  <p className="text-xs text-[#64748B]">
                    Khi nhân viên được duyệt ứng trước (Nguồn: Ứng hộ cá nhân), khoản chi sẽ tự động hiện tại đây để Chị A tick hoàn khi quỹ về.
                  </p>
                </div>
              ) : (
                <>
                  <div className="overflow-x-auto max-w-full">
                    <table className="w-full min-w-[640px] text-left border-collapse">
                      <thead>
                        <tr className="border-b border-[#E6EBF7] bg-[#F8FAFD] text-[11px] font-semibold uppercase tracking-wide text-[#475569]">
                          <th className="py-3 pl-4 pr-2 w-10">
                            <input
                              type="checkbox"
                              aria-label="Chọn tất cả khoản chờ hoàn ứng"
                              checked={allFilteredSelected}
                              onChange={toggleSelectAllFiltered}
                              className="w-4 h-4 rounded border-[#94A3B8] text-[#232B78] cursor-pointer"
                            />
                          </th>
                          <th className="py-3 px-3">ID gốc / Ngày</th>
                          <th className="py-3 px-3">Nhân viên &amp; Nội dung</th>
                          <th className="py-3 px-3 text-right">Còn phải hoàn</th>
                          <th className="py-3 pl-3 pr-4 text-right w-36">Số tiền hoàn đợt này</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#F1F5F9] text-sm">
                        {filteredPendingReimbursements.map((item) => {
                          const checked = Boolean(selectedReimburseIds[item.fixedId]);
                          const currentVal = getPlannedReimburseAmount(item);
                          return (
                            <tr
                              key={item.fixedId}
                              className={`transition ${
                                checked ? 'bg-[#F0F7FF]' : 'hover:bg-[#F8FAFD]'
                              }`}
                            >
                              <td className="py-3 pl-4 pr-2 align-top">
                                <input
                                  type="checkbox"
                                  aria-label={`Chọn hoàn ứng ${item.fixedId}`}
                                  checked={checked}
                                  onChange={(e) =>
                                    setSelectedReimburseIds((prev) => ({
                                      ...prev,
                                      [item.fixedId]: e.target.checked,
                                    }))
                                  }
                                  className="mt-1 w-4 h-4 rounded border-[#94A3B8] text-[#232B78] cursor-pointer"
                                />
                              </td>
                              <td className="py-3 px-3 align-top whitespace-nowrap">
                                <div className="text-xs font-mono font-semibold text-[#1577AA]">
                                  {item.fixedId}
                                </div>
                                <div className="text-[11px] font-mono text-[#64748B] mt-0.5">
                                  {item.date}
                                </div>
                              </td>
                              <td className="py-3 px-3 align-top">
                                <div className="font-semibold text-[#111827] leading-snug">
                                  {item.employeeOrVendor}
                                </div>
                                <div className="text-xs text-[#334155] mt-0.5">
                                  {item.description}
                                </div>
                                <div className="text-[11px] text-[#64748B] mt-0.5">
                                  {item.expenseGroup} · {item.beneficiaryUnit}
                                  {item.reimbursedAmount > 0
                                    ? ` · Đã hoàn ${formatVnd(item.reimbursedAmount)}`
                                    : ''}
                                </div>
                              </td>
                              <td className="py-3 px-3 align-top text-right whitespace-nowrap">
                                <div className="font-bold font-mono tabular-nums text-[#9A4A10]">
                                  {formatVnd(item.remainingAmount)}
                                </div>
                                <div className="text-[11px] font-mono text-[#64748B]">
                                  Gốc {formatVnd(item.originalAmount)}
                                </div>
                              </td>
                              <td className="py-3 pl-3 pr-4 align-top text-right">
                                <input
                                  type="text"
                                  inputMode="numeric"
                                  aria-label={`Số tiền hoàn cho ${item.fixedId}`}
                                  value={
                                    reimburseAmountById[item.fixedId] !== undefined
                                      ? reimburseAmountById[item.fixedId]
                                      : item.remainingAmount.toLocaleString('vi-VN')
                                  }
                                  onChange={(e) => {
                                    const raw = e.target.value.replace(/[^\d]/g, '');
                                    const num = raw ? Math.min(Number(raw), item.remainingAmount) : 0;
                                    setReimburseAmountById((prev) => ({
                                      ...prev,
                                      [item.fixedId]: num ? num.toLocaleString('vi-VN') : '',
                                    }));
                                  }}
                                  className={`w-32 min-h-[38px] rounded-lg border px-2.5 py-1 text-right text-xs font-mono font-semibold tabular-nums focus:border-[#1577AA] focus:outline-none ${
                                    currentVal > item.remainingAmount
                                      ? 'border-[#DC2626] text-[#DC2626]'
                                      : 'border-[#CBD5E1] text-[#111827]'
                                  }`}
                                />
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  {/* Thanh xác nhận hoàn ứng hàng loạt */}
                  <div className="p-4 sm:px-5 border-t border-[#E6EBF7] bg-[#F8FAFD] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="space-y-1 min-w-0 flex-1">
                      <div className="text-xs text-[#334155]">
                        Đã tick{' '}
                        <strong className="font-mono text-[#232B78]">
                          {selectedReimbursementItems.length}
                        </strong>{' '}
                        khoản · Tổng chi hoàn ứng:{' '}
                        <strong className="font-mono tabular-nums text-[#15803D]">
                          {formatVnd(selectedReimburseTotalVnd)}
                        </strong>
                      </div>
                      <input
                        type="text"
                        value={reimburseBatchNote}
                        onChange={(e) => setReimburseBatchNote(e.target.value)}
                        placeholder="Ghi chú đợt hoàn ứng (VD: Đợt quỹ về ngày 28/03)..."
                        className="w-full min-h-[36px] rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1 text-xs text-[#111827] focus:border-[#1577AA] focus:outline-none"
                      />
                    </div>

                    <button
                      type="button"
                      disabled={reimbursing || selectedReimbursementItems.length === 0}
                      onClick={() => void handleConfirmBatchReimburse()}
                      className="min-h-[46px] inline-flex items-center justify-center gap-2 rounded-xl bg-[#15803D] px-4 py-2.5 text-xs sm:text-sm font-semibold text-white hover:bg-[#166534] disabled:opacity-45 transition shrink-0 cursor-pointer"
                    >
                      {reimbursing ? (
                        <>
                          <RefreshCw className="w-4 h-4 animate-spin" />
                          Đang ghi Bù ứng hộ...
                        </>
                      ) : (
                        <>
                          <CheckCircle2 className="w-4 h-4" />
                          Xác nhận bù ứng hộ ({selectedReimbursementItems.length})
                        </>
                      )}
                    </button>
                  </div>
                </>
              )}
            </div>
          )}

          {/* TAB 3: NHẬT KÝ QUỸ (GOOGLE SHEETS) */}
          {activeSubTab === 'journal' && canSeeFullLedger && (
            <div className="overflow-x-auto max-w-full">
              <table className="w-full min-w-[680px] text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#E6EBF7] bg-[#F8FAFD] text-[11px] font-semibold uppercase tracking-wide text-[#475569]">
                    <th className="py-3 px-4">Ngày / ID sổ</th>
                    <th className="py-3 px-4">Nội dung &amp; Nguồn</th>
                    <th className="py-3 px-4 text-right">Số tiền</th>
                    <th className="py-3 px-4">Chứng từ (Q)</th>
                    <th className="py-3 px-4">Trạng thái Google Sheets</th>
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
                              <span
                                className={
                                  item.commonFundPaymentSource === 'Ứng hộ cá nhân'
                                    ? 'font-semibold text-[#9A4A10]'
                                    : ''
                                }
                              >
                                {item.commonFundPaymentSource || 'Tiền quỹ'}
                              </span>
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
                                  ? () => void handleRetry(item.id)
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
          )}

          {/* TAB 4: DỰ KIẾN CHƯA CHI */}
          {activeSubTab === 'planned' && canSeeFullLedger && (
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
        </section>
      </div>

      {/* Modal xác nhận trước khi ghi Google Sheets thật ở chế độ Dữ liệu thực */}
      {pendingConfirm && (
        <div
          className="fixed inset-0 z-50 bg-[#0F172A]/50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="cf-live-confirm-title"
          onClick={() => setPendingConfirm(null)}
        >
          <div
            className="w-full max-w-md rounded-2xl bg-white border border-[#DCE2F2] p-5 space-y-4 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="space-y-1">
              <h2
                id="cf-live-confirm-title"
                className="text-base font-semibold text-[#232B78]"
              >
                {pendingConfirm.title}
              </h2>
              <p className="text-xs text-[#475569] leading-relaxed">
                {pendingConfirm.summary}
              </p>
            </div>

            <dl className="rounded-xl bg-[#F8FAFD] border border-[#E6EBF7] p-3.5 space-y-2 text-xs">
              {pendingConfirm.rowsPreview.map((row) => (
                <div key={row.label} className="flex items-start justify-between gap-3">
                  <dt className="text-[#64748B] shrink-0">{row.label}</dt>
                  <dd className="font-semibold text-[#111827] text-right">{row.value}</dd>
                </div>
              ))}
            </dl>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setPendingConfirm(null)}
                className="min-h-[42px] rounded-xl border border-[#DCE2F2] bg-white px-4 py-2 text-xs font-semibold text-[#475569] hover:bg-[#F8FAFD] cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="button"
                onClick={() => {
                  const action = pendingConfirm.onConfirm;
                  setPendingConfirm(null);
                  void action();
                }}
                className="min-h-[42px] rounded-xl bg-[#232B78] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1A2060] cursor-pointer"
              >
                Xác nhận ghi Google Sheets
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
