import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Calendar,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardCopy,
  FileBarChart2,
  HelpCircle,
  Lock,
  MessageSquareText,
  RotateCcw,
  Send,
  Sheet,
  TrendingUp,
  Wallet,
  X,
} from 'lucide-react';
import { useFinance } from '../context/FinanceContext.tsx';
import { formatDateVN, formatVND } from '../domain/engine.ts';
import {
  applyPatchToDraft,
  buildAssetClassLabel,
  buildRecurringExpenseTemplates,
  evaluateDraftMissingFields,
  finalizeParseResult,
  parseQuickEntryByRules,
  type MissingFieldDescriptor,
  type QuickEntryDraft,
  type QuickEntryMode,
  type QuickEntryParseResult,
  type QuickExpenseDraft,
  type QuickInvestmentDraft,
} from '../domain/quickEntryParser.ts';
import {
  IDLE_CASH_DECISION_DISCLAIMER,
  IDLE_CASH_INELIGIBLE_MESSAGE,
} from '../domain/idleCashEngine.ts';
import {
  computeMonthlyEntryCycleStatus,
  getDefaultActiveEntryMonthKey,
  getMonthDateRange,
  isDateBlockedByPeriodClose,
  shiftMonthKey,
} from '../domain/managementReportEngine.ts';
import type { ExpenseRecord, InvestmentAssetClass, InvestmentMaturityAction, InvestmentRecord } from '../domain/types.ts';
import type { SheetAppendResult } from '../lib/googleSheetsQuickAppend.ts';
import { useAccessibleDialog } from '../hooks/useAccessibleDialog.ts';

interface ChatMessageItem {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  timestamp: string;
  parsedBy?: 'rules' | 'gemini_hybrid';
  missingFields?: MissingFieldDescriptor[];
  savedReceipt?: {
    mode: QuickEntryMode;
    code: string;
    label: string;
    amount: number;
    entityName: string;
    knaRowId?: string;
    record: ExpenseRecord | InvestmentRecord;
    sheetResult: SheetAppendResult;
    cashflowNote?: string;
  };
}

function nowTimeShort(): string {
  return new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
}

function makeMsgId(): string {
  return `qe-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

export function QuickEntryChatDrawer() {
  const {
    mode: appMode,
    quickEntryOpen,
    quickEntryDefaultMode,
    activeEntryMonthKey,
    setActiveEntryMonthKey,
    closeMonthlyEntryPeriod,
    closeQuickEntry,
    workspace,
    currentUser,
    expenses,
    investments,
    entityFilter,
    referenceDateISO,
    sheetsTokenAvailable,
    cfoAnalytics,
    quickCreateExpense,
    quickCreateInvestment,
    pushSavedExpenseToSheet,
    pushSavedInvestmentToSheet,
    openArchiveView,
    setActiveTab,
    notify,
    dataIsolation,
    canPerformModuleAction,
  } = useFinance();

  const canWriteExpense = Boolean(
    dataIsolation.canWriteCommonFund || canPerformModuleAction('bank_transactions', 'create'),
  );
  const canWriteInvestment = Boolean(dataIsolation.canWriteInvestments);

  const [entryMode, setEntryMode] = useState<QuickEntryMode>(
    quickEntryDefaultMode === 'investment' && !canWriteInvestment ? 'expense' : quickEntryDefaultMode,
  );
  const [inputText, setInputText] = useState('');
  const [showSyntaxGuide, setShowSyntaxGuide] = useState(true);
  const [showRecurringPanel, setShowRecurringPanel] = useState(true);
  const [confirmCloseMonthOpen, setConfirmCloseMonthOpen] = useState(false);
  const [isClosingMonth, setIsClosingMonth] = useState(false);
  const [isParsing, setIsParsing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [pushToSheetOnSave, setPushToSheetOnSave] = useState(false);
  const [activeDraft, setActiveDraft] = useState<QuickEntryDraft | null>(null);
  const [messages, setMessages] = useState<ChatMessageItem[]>([]);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [pushingReceiptId, setPushingReceiptId] = useState<string | null>(null);
  const [copiedReceiptId, setCopiedReceiptId] = useState<string | null>(null);

  const drawerRef = useAccessibleDialog<HTMLDivElement>(quickEntryOpen, closeQuickEntry);
  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  // Sync mode when opened from a specific tab trigger — strictly clamped to permitted mode
  useEffect(() => {
    if (quickEntryOpen) {
      const safeMode: QuickEntryMode =
        quickEntryDefaultMode === 'investment' && !canWriteInvestment
          ? 'expense'
          : quickEntryDefaultMode === 'expense' && !canWriteExpense && canWriteInvestment
            ? 'investment'
            : quickEntryDefaultMode;
      setEntryMode(safeMode);
      setPushToSheetOnSave(appMode === 'live' && sheetsTokenAvailable);
      window.setTimeout(() => inputRef.current?.focus(), 80);
    }
  }, [quickEntryOpen, quickEntryDefaultMode, appMode, sheetsTokenAvailable, canWriteInvestment, canWriteExpense]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages, activeDraft, isParsing]);

  const expenseTemplates = useMemo(
    () => buildRecurringExpenseTemplates(expenses, workspace.entities),
    [expenses, workspace.entities],
  );

  const defaultEntityShort = useMemo(() => {
    const picked =
      workspace.entities.find((e) => e.id === entityFilter) || workspace.entities[0];
    return picked?.shortName.replace(/^KNA\s+/i, '') || 'Holdings';
  }, [entityFilter, workspace.entities]);

  const investmentTemplates = useMemo(
    () => [
      {
        id: 'inv-vcb-3m',
        label: 'Gửi VCB 3 tháng 5.2%',
        commandText: `dt 500tr gửi VCB 3t 5.2% ${defaultEntityShort}`,
      },
      {
        id: 'inv-tcb-6m',
        label: 'Gửi TCB 6 tháng rút gốc',
        commandText: `dt 800tr gửi TCB 6t 5.6% ${defaultEntityShort} rút gốc`,
      },
      {
        id: 'inv-vcbf',
        label: 'CCQ VCBF linh hoạt',
        commandText: `dt 1.2ty ccq VCBF ${defaultEntityShort}`,
      },
    ],
    [defaultEntityShort],
  );

  const recentVendors = useMemo(() => {
    const set = new Set<string>();
    for (const e of expenses) {
      if (e.vendor?.trim()) set.add(e.vendor.trim());
      if (set.size >= 15) break;
    }
    return [...set];
  }, [expenses]);

  const recentCategories = useMemo(() => {
    const set = new Set<string>();
    for (const e of expenses) {
      if (e.category?.trim()) set.add(e.category.trim());
      if (set.size >= 15) break;
    }
    return [...set];
  }, [expenses]);

  // Monthly Entry Cycle status for the selected entry month
  const monthlyCycle = useMemo(
    () =>
      computeMonthlyEntryCycleStatus({
        monthKey: activeEntryMonthKey,
        expenses,
        investments,
        entities: workspace.entities,
        entityFilter,
        workspace,
      }),
    [activeEntryMonthKey, expenses, investments, workspace, entityFilter],
  );

  // Effective reference date anchored to the active entry month (keeps today's date if same month, else 1st of active month)
  const effectiveEntryReferenceDate = useMemo(() => {
    if (referenceDateISO.startsWith(activeEntryMonthKey)) return referenceDateISO;
    return `${activeEntryMonthKey}-01`;
  }, [activeEntryMonthKey, referenceDateISO]);

  // Evaluate missing fields for live draft
  const draftMissingFields = useMemo(() => {
    if (!activeDraft) return [];
    return evaluateDraftMissingFields(activeDraft, workspace.entities);
  }, [activeDraft, workspace.entities]);

  const draftPeriodLockCheck = useMemo(() => {
    if (!activeDraft) return { blocked: false, reason: null };
    const targetDate =
      activeDraft.mode === 'expense' ? activeDraft.incurredDate : activeDraft.startDate;
    return isDateBlockedByPeriodClose(targetDate, workspace, currentUser.uid);
  }, [activeDraft, workspace, currentUser.uid]);

  const isDraftComplete =
    Boolean(activeDraft) && draftMissingFields.length === 0 && !draftPeriodLockCheck.blocked;

  // A2 Idle-cash assessment cross-check for investment draft
  const idleCashCheck = useMemo(() => {
    if (!activeDraft || activeDraft.mode !== 'investment') return null;
    const assessment = cfoAnalytics.forecastComparison.idleCashAssessment;
    const entityRow = activeDraft.entityId
      ? assessment.entityEvaluations.find((r) => r.entityId === activeDraft.entityId) ?? null
      : null;

    if (entityRow) {
      const limit = entityRow.potentialInvestableCash;
      const exceeds =
        limit !== null &&
        activeDraft.principalAmount !== null &&
        activeDraft.principalAmount > limit;
      return {
        scopeLabel: entityRow.entityShortName,
        isVerified: entityRow.isEligible,
        limit,
        exceeds,
        message: entityRow.isEligible
          ? IDLE_CASH_DECISION_DISCLAIMER
          : entityRow.blockingReasons[0] || IDLE_CASH_INELIGIBLE_MESSAGE,
      };
    }

    const limit = assessment.potentialInvestableCash;
    const exceeds =
      limit !== null &&
      activeDraft.principalAmount !== null &&
      activeDraft.principalAmount > limit;
    return {
      scopeLabel: 'Hợp nhất KNA',
      isVerified: assessment.isEligible,
      limit,
      exceeds,
      message: assessment.isEligible
        ? assessment.disclaimer || IDLE_CASH_DECISION_DISCLAIMER
        : assessment.blockedMessage || IDLE_CASH_INELIGIBLE_MESSAGE,
    };
  }, [activeDraft, cfoAnalytics.forecastComparison.idleCashAssessment]);

  if (!quickEntryOpen) return null;

  const handleResetSession = (nextMode?: QuickEntryMode) => {
    if (nextMode) setEntryMode(nextMode);
    setActiveDraft(null);
    setSaveError(null);
    setInputText('');
  };

  const handleSwitchMode = (nextMode: QuickEntryMode) => {
    if (nextMode === 'investment' && !canWriteInvestment) {
      notify('error', 'Tài khoản của bạn chưa được cấp quyền nhập liệu Đầu tư tài chính.');
      return;
    }
    if (nextMode === 'expense' && !canWriteExpense) {
      notify('error', 'Tài khoản của bạn chưa được cấp quyền nhập chi phí.');
      return;
    }
    setEntryMode(nextMode);
    if (activeDraft && activeDraft.mode !== nextMode) {
      setActiveDraft(null);
    }
    setSaveError(null);
  };

  const handleSendMessage = async (overrideText?: string) => {
    const raw = (overrideText ?? inputText).trim();
    if (!raw || isParsing) return;

    setInputText('');
    setSaveError(null);
    setShowSyntaxGuide(false);

    const userMsg: ChatMessageItem = {
      id: makeMsgId(),
      role: 'user',
      text: raw,
      timestamp: nowTimeShort(),
    };
    setMessages((prev) => [...prev, userMsg]);
    setIsParsing(true);

    try {
      // Call server-side Gemini hybrid parser (falls back seamlessly to deterministic rules)
      let parsedResult: QuickEntryParseResult | null = null;
      try {
        const res = await fetch('/api/quick-entry/parse', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            message: raw,
            currentDraft: activeDraft,
            preferredMode: entryMode,
            entities: workspace.entities,
            referenceDateISO: effectiveEntryReferenceDate,
            recentVendors,
            recentCategories,
          }),
        });
        if (res.ok) {
          const json = (await res.json()) as { ok?: boolean; result?: QuickEntryParseResult };
          if (json.ok && json.result) {
            parsedResult = json.result;
          }
        }
      } catch {
        // Fallback silently to client deterministic parser
      }

      if (!parsedResult) {
        parsedResult = parseQuickEntryByRules({
          message: raw,
          currentDraft: activeDraft,
          preferredMode: entryMode,
          entities: workspace.entities,
          referenceDateISO: effectiveEntryReferenceDate,
          existingExpenses: expenses,
        });
      }

      // Chặn tuyệt đối chuyển sang nghiệp vụ Đầu tư nếu tài khoản không có quyền (kể cả gõ lệnh "dt ...")
      if (parsedResult.detectedMode === 'investment' && !canWriteInvestment) {
        setMessages((prev) => [
          ...prev,
          {
            id: makeMsgId(),
            role: 'assistant',
            text: 'Tài khoản của bạn không được cấp quyền nhập hoặc truy cập nghiệp vụ Đầu tư tài chính. Vui lòng nhập khoản chi trong phạm vi được phân quyền hoặc gửi yêu cầu cấp quyền cho Quản trị viên.',
            timestamp: nowTimeShort(),
            parsedBy: 'rules',
          },
        ]);
        return;
      }

      // If current entityFilter is a single specific entity and user didn't mention one yet, keep it blank so user confirms explicitly — OR let quick-tap buttons fill it in 1 click
      setEntryMode(parsedResult.detectedMode);
      setActiveDraft(parsedResult.draft);

      const assistantMsg: ChatMessageItem = {
        id: makeMsgId(),
        role: 'assistant',
        text: parsedResult.assistantMessage,
        timestamp: nowTimeShort(),
        parsedBy: parsedResult.parsedBy,
        missingFields: parsedResult.missingFields,
      };
      setMessages((prev) => [...prev, assistantMsg]);
    } finally {
      setIsParsing(false);
      window.setTimeout(() => inputRef.current?.focus(), 40);
    }
  };

  const handleQuickSuggestionTap = (label: string, patch: Record<string, unknown>) => {
    if (!activeDraft) return;
    setSaveError(null);
    const updated = applyPatchToDraft(activeDraft, patch, workspace.entities);
    setActiveDraft(updated.draft);
    setMessages((prev) => [
      ...prev,
      {
        id: makeMsgId(),
        role: 'user',
        text: label,
        timestamp: nowTimeShort(),
      },
      {
        id: makeMsgId(),
        role: 'assistant',
        text: updated.assistantMessage,
        timestamp: nowTimeShort(),
        parsedBy: 'rules',
        missingFields: updated.missingFields,
      },
    ]);
  };

  const updateExpenseField = <K extends keyof QuickExpenseDraft>(
    key: K,
    val: QuickExpenseDraft[K],
  ) => {
    setActiveDraft((prev) => {
      if (!prev || prev.mode !== 'expense') return prev;
      return { ...prev, [key]: val };
    });
  };

  const updateInvestmentField = <K extends keyof QuickInvestmentDraft>(
    key: K,
    val: QuickInvestmentDraft[K],
  ) => {
    setActiveDraft((prev) => {
      if (!prev || prev.mode !== 'investment') return prev;
      const next = { ...prev, [key]: val };
      if (key === 'maturityAction') {
        next.createMaturityCashflow = val === 'withdraw';
      }
      return next;
    });
  };

  const handleConfirmSave = async () => {
    if (!activeDraft || !isDraftComplete || isSaving) return;
    if (activeDraft.mode === 'investment' && !canWriteInvestment) {
      const msg = 'Tài khoản hiện tại không có quyền ghi nghiệp vụ Đầu tư tài chính.';
      setSaveError(msg);
      notify('error', msg);
      return;
    }
    if (activeDraft.mode === 'expense' && !canWriteExpense) {
      const msg = 'Tài khoản hiện tại không có quyền ghi chi phí.';
      setSaveError(msg);
      notify('error', msg);
      return;
    }
    setIsSaving(true);
    setSaveError(null);

    try {
      const entityName =
        workspace.entities.find((e) => e.id === activeDraft.entityId)?.shortName ||
        activeDraft.entityId;

      if (activeDraft.mode === 'expense') {
        const res = await quickCreateExpense(activeDraft, { pushToSheet: pushToSheetOnSave });
        setMessages((prev) => [
          ...prev,
          {
            id: makeMsgId(),
            role: 'assistant',
            text: `Đã ghi nhận khoản chi ${res.record.code} vào hệ thống KNA Finance Hub.`,
            timestamp: nowTimeShort(),
            savedReceipt: {
              mode: 'expense',
              code: res.record.code,
              label: `${res.record.vendor} · ${res.record.description}`,
              amount: res.record.plannedAmount,
              entityName,
              knaRowId: res.record.knaRowId,
              record: res.record,
              sheetResult: res.sheetResult,
            },
          },
        ]);
        setActiveDraft(null);
      } else {
        const res = await quickCreateInvestment(activeDraft, { pushToSheet: pushToSheetOnSave });
        setMessages((prev) => [
          ...prev,
          {
            id: makeMsgId(),
            role: 'assistant',
            text: `Đã ghi nhận khoản đầu tư ${res.record.code} vào danh mục K Capital.`,
            timestamp: nowTimeShort(),
            savedReceipt: {
              mode: 'investment',
              code: res.record.code,
              label: `${res.record.name} (${res.record.expectedYieldPct}%/năm)`,
              amount: res.record.principalAmount,
              entityName,
              knaRowId: res.record.knaRowId,
              record: res.record,
              sheetResult: res.sheetResult,
              cashflowNote: res.createdCashflowEvent
                ? `Đã tự động thêm lịch rút gốc & lãi ngày ${formatDateVN(res.createdCashflowEvent.scheduledDate)} vào Dự báo 13 tuần.`
                : undefined,
            },
          },
        ]);
        setActiveDraft(null);
      }
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Không thể lưu bản ghi. Vui lòng thử lại.');
    } finally {
      setIsSaving(false);
    }
  };

  const handlePushReceiptToSheet = async (msgId: string) => {
    const target = messages.find((m) => m.id === msgId)?.savedReceipt;
    if (!target) return;
    setPushingReceiptId(msgId);
    try {
      const sheetResult =
        target.mode === 'expense'
          ? await pushSavedExpenseToSheet(target.record as ExpenseRecord)
          : await pushSavedInvestmentToSheet(target.record as InvestmentRecord);

      setMessages((prev) =>
        prev.map((m) =>
          m.id === msgId && m.savedReceipt
            ? {
                ...m,
                savedReceipt: {
                  ...m.savedReceipt,
                  sheetResult,
                },
              }
            : m,
        ),
      );
    } finally {
      setPushingReceiptId(null);
    }
  };

  const handleCopyTsv = async (msgId: string, tsvLine: string) => {
    try {
      await navigator.clipboard.writeText(tsvLine);
      setCopiedReceiptId(msgId);
      notify('success', 'Đã sao chép dòng chuẩn TSV — bạn có thể dán thẳng (Ctrl+V) vào Google Sheets.');
      window.setTimeout(() => setCopiedReceiptId((cur) => (cur === msgId ? null : cur)), 2500);
    } catch {
      notify('error', 'Trình duyệt không cho phép sao chép tự động. Vui lòng thử lại.');
    }
  };

  const handleOpenInLedger = (targetMode: QuickEntryMode, code: string) => {
    closeQuickEntry();
    if (targetMode === 'expense') {
      openArchiveView({ subTab: 'expenses', search: code });
    } else {
      setActiveTab('investments');
    }
  };

  const handleCloseCurrentMonth = async () => {
    if (isClosingMonth) return;
    setIsClosingMonth(true);
    try {
      await closeMonthlyEntryPeriod(
        monthlyCycle.monthKey,
        `Chốt kỳ nhập liệu ${monthlyCycle.label} (${monthlyCycle.expenseCount} khoản chi, ${monthlyCycle.investmentCount} khoản đầu tư) và chuyển sang kỳ mới.`,
      );
      setConfirmCloseMonthOpen(false);
    } catch (err) {
      notify(
        'error',
        err instanceof Error ? err.message : 'Không thể chốt kỳ nhập liệu hiện tại.',
      );
    } finally {
      setIsClosingMonth(false);
    }
  };

  const handleShiftDraftToOpenMonth = () => {
    if (!activeDraft) return;
    const openMonth = getDefaultActiveEntryMonthKey(workspace.closedThroughDate, referenceDateISO);
    const openDate = referenceDateISO.startsWith(openMonth)
      ? referenceDateISO
      : `${openMonth}-01`;
    setActiveEntryMonthKey(openMonth);
    setSaveError(null);
    if (activeDraft.mode === 'expense') {
      setActiveDraft({ ...activeDraft, incurredDate: openDate, dueDate: openDate });
    } else {
      setActiveDraft({ ...activeDraft, startDate: openDate });
    }
  };

  const targetTabName =
    entryMode === 'expense'
      ? workspace.sheetTabNames?.expenses || 'Chi phí'
      : workspace.sheetTabNames?.investments || 'Đầu tư tài chính';

  return (
    <div
      className="fixed inset-0 z-50 print:hidden bg-[#1A2060]/45 flex justify-end"
      role="dialog"
      aria-modal="true"
      aria-label="Khung chat nhập liệu nhanh KNA Finance Hub"
      onClick={closeQuickEntry}
    >
      <div
        ref={drawerRef}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[600px] h-full bg-[#F7F9FC] border-l border-[#DCE2F2] flex flex-col shadow-xl focus:outline-none"
      >
        {/* Đầu ngăn trượt */}
        <div className="bg-white border-b border-[#DCE2F2] px-5 py-3.5 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <MessageSquareText className="w-4 h-4 text-[#1577AA] shrink-0" />
            <h2 className="text-base font-semibold text-[#232B78] truncate">
              Nhập liệu nhanh
            </h2>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setShowSyntaxGuide((v) => !v)}
              aria-label="Xem hướng dẫn cú pháp nhanh"
              title="Hướng dẫn cú pháp & mẫu hay dùng"
              className={`min-w-[36px] min-h-[36px] px-2.5 rounded-[7px] text-xs font-medium inline-flex items-center gap-1 border transition-colors cursor-pointer whitespace-nowrap ${
                showSyntaxGuide
                  ? 'bg-[#EDF7FD] border-[#1577AA]/40 text-[#1577AA]'
                  : 'bg-white border-[#DCE2F2] text-[#4B5563] hover:text-[#232B78]'
              }`}
            >
              <HelpCircle className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden sm:inline">Cú pháp</span>
            </button>
            <button
              type="button"
              onClick={closeQuickEntry}
              aria-label="Đóng khung chat nhập liệu nhanh"
              className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-[7px] text-[#6B7280] hover:bg-[#F3F4F6] hover:text-[#111827] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Bộ chọn luồng nhập liệu nhanh — chỉ hiển thị các nghiệp vụ tài khoản được cấp quyền */}
        <div className="bg-white border-b border-[#E6EBF7] px-5 py-2.5 flex items-center justify-between gap-3 shrink-0">
          <div
            className={`grid ${canWriteExpense && canWriteInvestment ? 'grid-cols-2' : 'grid-cols-1'} gap-1 p-1 rounded-lg bg-[#F0F4FA] flex-1`}
            role="tablist"
            aria-label="Chọn nghiệp vụ nhập liệu nhanh"
          >
            {canWriteExpense && (
              <button
                type="button"
                role="tab"
                aria-selected={entryMode === 'expense'}
                onClick={() => handleSwitchMode('expense')}
                className={`px-3 py-1.5 rounded-md text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                  entryMode === 'expense'
                    ? 'bg-[#232B78] text-white shadow-xs'
                    : 'text-[#4B5563] hover:text-[#232B78]'
                }`}
              >
                <Wallet className="w-3.5 h-3.5 shrink-0" />
                <span>Chi phí thường xuyên</span>
              </button>
            )}
            {canWriteInvestment && (
              <button
                type="button"
                role="tab"
                aria-selected={entryMode === 'investment'}
                onClick={() => handleSwitchMode('investment')}
                className={`px-3 py-1.5 rounded-md text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                  entryMode === 'investment'
                    ? 'bg-[#1577AA] text-white shadow-xs'
                    : 'text-[#4B5563] hover:text-[#232B78]'
                }`}
              >
                <TrendingUp className="w-3.5 h-3.5 shrink-0" />
                <span>Đầu tư tiền nhàn rỗi</span>
              </button>
            )}
          </div>

          {(messages.length > 0 || activeDraft) && (
            <button
              type="button"
              onClick={() => {
                setMessages([]);
                handleResetSession();
                setShowSyntaxGuide(true);
              }}
              title="Làm mới phiên chat"
              className="h-8 px-2.5 rounded-[7px] border border-[#DCE2F2] bg-white text-xs text-[#4B5563] hover:text-[#232B78] inline-flex items-center gap-1 shrink-0 cursor-pointer whitespace-nowrap"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Phiên mới</span>
            </button>
          )}
        </div>

        {/* Thanh Chu kỳ nhập liệu hàng tháng + Chốt kỳ & Gợi nhắc định kỳ */}
        <div className="bg-[#F8FAFD] border-b border-[#DCE2F2] px-5 py-2.5 space-y-2 shrink-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setActiveEntryMonthKey(shiftMonthKey(monthlyCycle.monthKey, -1))}
                aria-label="Xem kỳ tháng trước"
                className="w-7 h-7 rounded-md border border-[#DCE2F2] bg-white hover:bg-[#EDF7FD] text-[#232B78] flex items-center justify-center cursor-pointer"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <div className="px-2.5 py-1 rounded-md bg-white border border-[#DCE2F2] flex items-center gap-1.5">
                <Calendar className="w-3.5 h-3.5 text-[#1577AA]" />
                <span className="text-xs font-semibold text-[#232B78] tabular-nums">
                  Kỳ nhập: {monthlyCycle.label}
                </span>
                <span
                  className={`text-[10px] font-semibold px-1.5 py-0.5 rounded ${
                    monthlyCycle.isClosed
                      ? 'bg-[#FEF2F2] text-[#991B1B]'
                      : 'bg-[#ECFDF5] text-[#15803D]'
                  }`}
                >
                  {monthlyCycle.isClosed ? 'Đã chốt sổ' : 'Đang mở'}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setActiveEntryMonthKey(shiftMonthKey(monthlyCycle.monthKey, 1))}
                aria-label="Chuyển kỳ tháng sau"
                className="w-7 h-7 rounded-md border border-[#DCE2F2] bg-white hover:bg-[#EDF7FD] text-[#232B78] flex items-center justify-center cursor-pointer"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="flex items-center gap-2 text-[11px]">
              <span className="text-[#4B5563] font-mono tabular-nums">
                {monthlyCycle.expenseCount} chi · {monthlyCycle.investmentCount} đầu tư
              </span>
              <button
                type="button"
                onClick={() => {
                  closeQuickEntry();
                  setActiveTab('reports');
                }}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-[#DCE2F2] bg-white hover:bg-[#EDF7FD] text-[#1577AA] font-medium cursor-pointer whitespace-nowrap"
              >
                <FileBarChart2 className="w-3 h-3" />
                Báo cáo kỳ
              </button>
              {!monthlyCycle.isClosed && currentUser.role === 'admin' && (
                <button
                  type="button"
                  onClick={() => setConfirmCloseMonthOpen((v) => !v)}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-[#232B78] hover:bg-[#2D3791] text-white font-medium cursor-pointer whitespace-nowrap"
                >
                  <Lock className="w-3 h-3" />
                  Chốt kỳ
                </button>
              )}
            </div>
          </div>

          {monthlyCycle.isClosed && (
            <div className="rounded-md bg-[#FEF2F2] border border-[#FECACA] px-3 py-1.5 text-[11px] text-[#991B1B] flex flex-wrap items-center justify-between gap-2">
              <span>
                Kỳ {monthlyCycle.shortLabel} đã khóa sổ (đến {formatDateVN(monthlyCycle.closedThroughDate)}). Hãy chuyển sang kỳ đang mở để nhập liệu mới.
              </span>
              <button
                type="button"
                onClick={() =>
                  setActiveEntryMonthKey(
                    getDefaultActiveEntryMonthKey(workspace.closedThroughDate, referenceDateISO),
                  )
                }
                className="font-semibold underline text-[#232B78] cursor-pointer whitespace-nowrap"
              >
                Sang kỳ đang mở →
              </button>
            </div>
          )}

          {confirmCloseMonthOpen && !monthlyCycle.isClosed && currentUser.role === 'admin' && (
            <div className="rounded-lg bg-white border border-[#232B78]/25 p-3 space-y-2 text-xs">
              <div className="font-semibold text-[#232B78]">
                Xác nhận chốt {monthlyCycle.label} &amp; mở {getMonthDateRange(monthlyCycle.nextOpenMonthKey).label}?
              </div>
              <p className="text-[11px] text-[#4B5563] leading-relaxed">
                Hệ thống sẽ khóa chứng từ đến hết ngày{' '}
                <strong className="font-mono">{formatDateVN(monthlyCycle.endDate)}</strong> (có ghi nhật ký kiểm toán)
                {monthlyCycle.recurringPendingCount > 0
                  ? `. Lưu ý: còn ${monthlyCycle.recurringPendingCount}/${monthlyCycle.recurringTotalCount} khoản định kỳ chưa ghi nhận trong tháng này.`
                  : ' và tự động chuyển khung nhập nhanh sang tháng kế tiếp.'}
              </p>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmCloseMonthOpen(false)}
                  className="px-2.5 py-1 rounded-md border border-[#DCE2F2] text-[11px] text-[#4B5563] hover:bg-[#F7F9FC] cursor-pointer"
                >
                  Để sau
                </button>
                <button
                  type="button"
                  disabled={isClosingMonth}
                  onClick={handleCloseCurrentMonth}
                  className="px-3 py-1 rounded-md bg-[#232B78] hover:bg-[#2D3791] text-white text-[11px] font-semibold disabled:opacity-60 cursor-pointer"
                >
                  {isClosingMonth ? 'Đang chốt kỳ...' : `Chốt ${monthlyCycle.shortLabel} & Mở kỳ mới`}
                </button>
              </div>
            </div>
          )}

          {/* Danh sách gợi nhắc khoản chi định kỳ chuyển từ kỳ trước (chỉ hiện ở chế độ Chi phí) */}
          {entryMode === 'expense' && monthlyCycle.recurringTotalCount > 0 && (
            <div className="rounded-lg bg-white border border-[#DCE2F2] px-3 py-2 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setShowRecurringPanel((v) => !v)}
                  className="text-[11px] font-semibold text-[#232B78] flex items-center gap-1.5 cursor-pointer"
                >
                  <span>
                    Gợi nhắc định kỳ {monthlyCycle.shortLabel}:{' '}
                    <span className="font-mono tabular-nums text-[#1577AA]">
                      {monthlyCycle.recurringCompletedCount}/{monthlyCycle.recurringTotalCount} đã nhập
                    </span>
                  </span>
                  {monthlyCycle.recurringPendingCount > 0 && (
                    <span className="text-[#9A4A10] font-medium">
                      · Còn {monthlyCycle.recurringPendingCount} khoản
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setShowRecurringPanel((v) => !v)}
                  className="text-[11px] text-[#6B7280] hover:text-[#232B78] cursor-pointer"
                >
                  {showRecurringPanel ? 'Thu gọn' : 'Mở danh sách'}
                </button>
              </div>

              {showRecurringPanel && monthlyCycle.recurringPendingCount > 0 && (
                <div className="space-y-1 max-h-28 overflow-y-auto pr-0.5">
                  {monthlyCycle.recurringChecklist
                    .filter((item) => !item.enteredInCurrentMonth)
                    .slice(0, 6)
                    .map((item) => (
                      <div
                        key={item.signature}
                        className="flex items-center justify-between gap-2 text-[11px] py-1 border-t border-[#F1F5F9]"
                      >
                        <div className="min-w-0">
                          <span className="font-medium text-[#111827] truncate block">
                            {item.vendor}
                          </span>
                          <span className="text-[10px] text-[#6B7280]">
                            {item.entityShortName} · Kỳ trước ({item.lastMonthKey}):{' '}
                            <span className="font-mono tabular-nums">
                              {formatVND(item.referenceAmount, true)}
                            </span>
                          </span>
                        </div>
                        <button
                          type="button"
                          disabled={monthlyCycle.isClosed || isParsing}
                          onClick={() => handleSendMessage(item.suggestedChatCommand)}
                          className="px-2 py-1 rounded-md bg-[#EDF7FD] hover:bg-[#DCEFF9] text-[#1577AA] font-semibold shrink-0 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                        >
                          Nhập ngay
                        </button>
                      </div>
                    ))}
                </div>
              )}

              {showRecurringPanel && monthlyCycle.recurringPendingCount === 0 && (
                <div className="text-[11px] text-[#15803D] flex items-center gap-1.5 pt-0.5">
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  <span>Đã nhập đủ toàn bộ {monthlyCycle.recurringTotalCount} khoản chi định kỳ cho {monthlyCycle.label}.</span>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Khối hướng dẫn cú pháp rút gọn & mẫu bấm 1 chạm */}
        {showSyntaxGuide && (
          <div className="bg-white border-b border-[#DCE2F2] px-5 py-3.5 space-y-2.5 shrink-0">
            {entryMode === 'expense' ? (
              <>
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-xs font-semibold text-[#232B78]">
                    Cú pháp rút gọn dễ nhớ — Chi phí thường xuyên
                  </span>
                  <span className="text-[11px] text-[#6B7280]">Gõ tự nhiên vẫn hiểu</span>
                </div>
                <div className="bg-[#F7F9FC] border border-[#E6EBF7] rounded-lg px-3 py-2 text-xs font-mono text-[#232B78]">
                  chi [số tiền] [nội dung / NCC] [pháp nhân] [chu kỳ]
                </div>
                <div className="text-[11px] text-[#4B5563] leading-relaxed">
                  VD: <span className="font-mono text-[#1577AA]">chi 4.5tr tiền điện EVN {defaultEntityShort} tháng</span>{' '}
                  hoặc gõ tự nhiên: <span className="italic">“vừa chuyển 2tr8 tiền mạng VNPT tháng này”</span>.
                </div>
                <div className="pt-0.5 space-y-1">
                  <div className="text-[11px] font-medium text-[#6B7280]">
                    Mẫu chi phí thường dùng:
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {expenseTemplates.slice(0, 5).map((tpl) => (
                      <button
                        key={tpl.id}
                        type="button"
                        onClick={() => handleSendMessage(tpl.commandText)}
                        className="px-2.5 py-1 rounded-md border border-[#DCE2F2] bg-[#F7F9FC] hover:bg-[#EDF7FD] hover:border-[#1577AA]/50 text-[11px] font-medium text-[#232B78] transition-colors cursor-pointer whitespace-nowrap"
                      >
                        {tpl.label}
                      </button>
                    ))}
                  </div>
                </div>
              </>
            ) : (
              <>
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-xs font-semibold text-[#232B78]">
                    Cú pháp rút gọn dễ nhớ — Đầu tư tiền nhàn rỗi
                  </span>
                  <span className="text-[11px] text-[#6B7280]">Tự đối chiếu hạn mức A2</span>
                </div>
                <div className="bg-[#F7F9FC] border border-[#E6EBF7] rounded-lg px-3 py-2 text-xs font-mono text-[#1577AA]">
                  dt [số tiền] [kênh] [ngân hàng/quỹ] [kỳ hạn] [lãi%] [pháp nhân]
                </div>
                <div className="text-[11px] text-[#4B5563] leading-relaxed">
                  VD: <span className="font-mono text-[#1577AA]">dt 500tr gửi VCB 3t 5.2% {defaultEntityShort}</span>{' '}
                  hoặc <span className="italic">“gửi tiết kiệm 800 triệu TCB 6 tháng lãi 5.6% rút gốc”</span>.
                </div>
                <div className="pt-0.5 space-y-1">
                  <div className="text-[11px] font-medium text-[#6B7280]">Bấm thử mẫu đầu tư nhanh:</div>
                  <div className="flex flex-wrap gap-1.5">
                    {investmentTemplates.map((tpl) => (
                      <button
                        key={tpl.id}
                        type="button"
                        onClick={() => handleSendMessage(tpl.commandText)}
                        className="px-2.5 py-1 rounded-md border border-[#DCE2F2] bg-[#F7F9FC] hover:bg-[#EDF7FD] hover:border-[#1577AA]/50 text-[11px] font-medium text-[#232B78] transition-colors cursor-pointer whitespace-nowrap"
                      >
                        {tpl.label}
                      </button>
                    ))}
                  </div>
                </div>
              </>
            )}
          </div>
        )}

        {/* Vùng hội thoại & phiếu tóm tắt có cấu trúc */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-3.5">
          {messages.length === 0 && !activeDraft && (
            <div className="bg-white border border-[#DCE2F2] rounded-xl p-4 space-y-2 text-xs text-[#4B5563]">
              <p className="font-semibold text-[#232B78]">
                {entryMode === 'expense'
                  ? 'Sẵn sàng ghi nhanh chi phí thường xuyên'
                  : 'Sẵn sàng ghi nhanh khoản đầu tư tiền nhàn rỗi'}
              </p>
              <p className="leading-relaxed">
                {entryMode === 'expense'
                  ? 'Chị A chỉ cần nhắn 1 câu về khoản vừa chi (hoặc bấm 1 mẫu phía trên). Nếu thiếu Pháp nhân hay Nhà cung cấp, hệ thống sẽ hỏi bổ sung ngay bằng nút chọn 1 chạm.'
                  : 'Nhắn nhanh khoản gửi tiết kiệm, trái phiếu hoặc chứng chỉ quỹ vừa giải ngân. Hệ thống tự tính ngày đáo hạn, đối chiếu hạn mức tiền nhàn rỗi (A2) và hỏi bổ sung trường còn thiếu.'}
              </p>
              <div className="text-[11px] text-[#6B7280] pt-1 border-t border-[#E6EBF7]">
                Đơn vị viết tắt được hỗ trợ: <span className="font-mono text-[#232B78]">350k</span> = 350.000đ ·{' '}
                <span className="font-mono text-[#232B78]">4.5tr / 4tr5</span> = 4.500.000đ ·{' '}
                <span className="font-mono text-[#232B78]">1.2ty</span> = 1.200.000.000đ
              </div>
            </div>
          )}

          {messages.map((msg) => (
            <div
              key={msg.id}
              className={`flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'}`}
            >
              <div
                className={`max-w-[92%] rounded-xl px-3.5 py-2.5 text-xs leading-relaxed ${
                  msg.role === 'user'
                    ? 'bg-[#232B78] text-white'
                    : 'bg-white border border-[#DCE2F2] text-[#1F2937]'
                }`}
              >
                <p>{msg.text}</p>

                {/* Gợi ý 1 chạm cho các trường còn thiếu (chỉ hiển thị ở tin nhắn mới nhất khi vẫn còn activeDraft) */}
                {msg.role === 'assistant' &&
                  activeDraft &&
                  msg.missingFields &&
                  msg.missingFields.length > 0 &&
                  messages[messages.length - 1]?.id === msg.id && (
                    <div className="mt-2.5 pt-2.5 border-t border-[#E6EBF7] space-y-2">
                      {msg.missingFields.slice(0, 2).map((mf) => (
                        <div key={mf.field} className="space-y-1.5">
                          <div className="text-[11px] font-medium text-[#9A4A10]">
                            Thiếu: {mf.label}
                          </div>
                          {mf.suggestions.length > 0 && (
                            <div className="flex flex-wrap gap-1.5">
                              {mf.suggestions.map((sug) => (
                                <button
                                  key={sug.label}
                                  type="button"
                                  onClick={() => handleQuickSuggestionTap(sug.label, sug.patch)}
                                  className="px-2.5 py-1 rounded-md border border-[#1577AA]/40 bg-[#EDF7FD] hover:bg-[#1577AA] hover:text-white text-[11px] font-medium text-[#1577AA] transition-colors cursor-pointer whitespace-nowrap"
                                >
                                  {sug.label}
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}

                {/* Biên nhận sau khi đã xác nhận & lưu thành công */}
                {msg.savedReceipt && (
                  <div className="mt-2.5 pt-2.5 border-t border-[#E6EBF7] space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 text-[#15803D] font-semibold">
                          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                          <span className="font-mono">{msg.savedReceipt.code}</span>
                          <span className="text-[#9CA3AF]">·</span>
                          <span className="truncate text-[#232B78]">{msg.savedReceipt.entityName}</span>
                        </div>
                        <div className="text-[11px] text-[#4B5563] mt-0.5 truncate">
                          {msg.savedReceipt.label}
                        </div>
                      </div>
                      <div className="font-mono tabular-nums font-semibold text-[#232B78] shrink-0">
                        {formatVND(msg.savedReceipt.amount)}
                      </div>
                    </div>

                    {msg.savedReceipt.cashflowNote && (
                      <div className="text-[11px] text-[#1577AA]">
                        {msg.savedReceipt.cashflowNote}
                      </div>
                    )}

                    <div
                      className={`text-[11px] px-2.5 py-1.5 rounded-md border ${
                        msg.savedReceipt.sheetResult.pushed
                          ? 'bg-[#F0FDF4] border-[#BBF7D0] text-[#166534]'
                          : 'bg-[#F7F9FC] border-[#DCE2F2] text-[#4B5563]'
                      }`}
                    >
                      {msg.savedReceipt.sheetResult.message}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pt-0.5">
                      {!msg.savedReceipt.sheetResult.pushed && (
                        <button
                          type="button"
                          disabled={pushingReceiptId === msg.id}
                          onClick={() => handlePushReceiptToSheet(msg.id)}
                          className="px-2.5 py-1 rounded-md border border-[#1577AA]/40 bg-white hover:bg-[#EDF7FD] text-[11px] font-medium text-[#1577AA] inline-flex items-center gap-1 cursor-pointer disabled:opacity-60 whitespace-nowrap"
                        >
                          <Sheet className="w-3 h-3 shrink-0" />
                          {pushingReceiptId === msg.id ? 'Đang đẩy...' : 'Đẩy sang Google Sheets'}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleCopyTsv(msg.id, msg.savedReceipt!.sheetResult.tsvLine)}
                        className="px-2.5 py-1 rounded-md border border-[#DCE2F2] bg-white hover:bg-[#F7F9FC] text-[11px] font-medium text-[#374151] inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                      >
                        {copiedReceiptId === msg.id ? (
                          <>
                            <Check className="w-3 h-3 text-[#15803D]" />
                            Đã sao chép
                          </>
                        ) : (
                          <>
                            <ClipboardCopy className="w-3 h-3" />
                            Sao chép dòng TSV
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          handleOpenInLedger(msg.savedReceipt!.mode, msg.savedReceipt!.code)
                        }
                        className="px-2.5 py-1 rounded-md text-[11px] font-medium text-[#232B78] hover:underline inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                      >
                        Xem trong sổ
                        <ArrowUpRight className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                )}
              </div>

              <div className="mt-1 px-1 text-[10px] text-[#6B7280] flex items-center gap-1.5">
                <span className="font-mono tabular-nums">{msg.timestamp}</span>
                {msg.parsedBy && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{msg.parsedBy === 'gemini_hybrid' ? 'Trích xuất tự động' : 'Đọc theo cú pháp'}</span>
                  </>
                )}
              </div>
            </div>
          ))}

          {isParsing && (
            <div className="bg-white border border-[#DCE2F2] rounded-xl px-3.5 py-2.5 text-xs text-[#6B7280] max-w-[80%]">
              Đang đọc tin nhắn và bóc tách các trường thông tin...
            </div>
          )}

          {/* PHIẾU TÓM TẮT & XÁC NHẬN CÓ CẤU TRÚC */}
          {activeDraft && (
            <div className="bg-white border border-[#232B78]/25 rounded-xl p-4 space-y-3.5 shadow-xs">
              <div className="flex items-start justify-between gap-2 pb-2.5 border-b border-[#E6EBF7]">
                <div>
                  <div className="text-xs font-semibold text-[#232B78]">
                    {activeDraft.mode === 'expense'
                      ? 'Phiếu tóm tắt Chi phí thường xuyên'
                      : 'Phiếu tóm tắt Đầu tư tiền nhàn rỗi'}
                  </div>
                  <div className="text-[11px] text-[#6B7280] mt-0.5">
                    {isDraftComplete
                      ? 'Đủ thông tin bắt buộc · Kiểm tra nhanh hoặc sửa trực tiếp rồi bấm Xác nhận'
                      : `Còn thiếu ${draftMissingFields.length} trường bắt buộc: ${draftMissingFields
                          .map((m) => m.label)
                          .join(', ')}`}
                  </div>
                </div>
                <span
                  className={`text-[11px] font-semibold whitespace-nowrap ${
                    isDraftComplete ? 'text-[#15803D]' : 'text-[#9A4A10]'
                  }`}
                >
                  {isDraftComplete ? 'Sẵn sàng lưu' : `Thiếu ${draftMissingFields.length} mục`}
                </span>
              </div>

              {/* Form rút gọn đồng bộ 2 chiều với phiếu nháp */}
              {activeDraft.mode === 'expense' ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                  <label className="space-y-1">
                    <span className="text-[11px] font-medium text-[#4B5563]">
                      Số tiền (VND) <span className="text-[#DC2626]">*</span>
                    </span>
                    <input
                      type="number"
                      min={0}
                      step={10000}
                      value={activeDraft.amount ?? ''}
                      onChange={(e) =>
                        updateExpenseField(
                          'amount',
                          e.target.value ? Math.max(0, Number(e.target.value)) : null,
                        )
                      }
                      placeholder="VD: 4500000"
                      className={`w-full px-2.5 py-1.5 rounded-md border font-mono tabular-nums text-xs focus:outline-none focus:border-[#1577AA] ${
                        !activeDraft.amount ? 'border-[#DF8B42] bg-[#FEF6EE]/50' : 'border-[#DCE2F2] bg-white'
                      }`}
                    />
                    {activeDraft.amount ? (
                      <div className="text-[10px] font-mono tabular-nums text-[#1577AA]">
                        {formatVND(activeDraft.amount)}
                      </div>
                    ) : null}
                  </label>

                  <label className="space-y-1">
                    <span className="text-[11px] font-medium text-[#4B5563]">
                      Pháp nhân <span className="text-[#DC2626]">*</span>
                    </span>
                    <select
                      value={activeDraft.entityId}
                      onChange={(e) => updateExpenseField('entityId', e.target.value)}
                      className={`w-full px-2.5 py-1.5 rounded-md border text-xs focus:outline-none focus:border-[#1577AA] ${
                        !activeDraft.entityId ? 'border-[#DF8B42] bg-[#FEF6EE]/50' : 'border-[#DCE2F2] bg-white'
                      }`}
                    >
                      <option value="">— Chọn pháp nhân —</option>
                      {workspace.entities.map((ent) => (
                        <option key={ent.id} value={ent.id}>
                          {ent.shortName}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="space-y-1">
                    <span className="text-[11px] font-medium text-[#4B5563]">
                      Nhà cung cấp / Đối tác <span className="text-[#DC2626]">*</span>
                    </span>
                    <input
                      type="text"
                      value={activeDraft.vendor}
                      onChange={(e) => updateExpenseField('vendor', e.target.value)}
                      placeholder="VD: EVN, VNPT..."
                      className={`w-full px-2.5 py-1.5 rounded-md border text-xs focus:outline-none focus:border-[#1577AA] ${
                        !activeDraft.vendor && !activeDraft.description
                          ? 'border-[#DF8B42] bg-[#FEF6EE]/50'
                          : 'border-[#DCE2F2] bg-white'
                      }`}
                    />
                  </label>

                  <label className="space-y-1">
                    <span className="text-[11px] font-medium text-[#4B5563]">Nhóm chi phí</span>
                    <input
                      type="text"
                      value={activeDraft.category}
                      onChange={(e) => updateExpenseField('category', e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-md border border-[#DCE2F2] bg-white text-xs focus:outline-none focus:border-[#1577AA]"
                    />
                  </label>

                  <label className="space-y-1 sm:col-span-2">
                    <span className="text-[11px] font-medium text-[#4B5563]">
                      Nội dung diễn giải <span className="text-[#DC2626]">*</span>
                    </span>
                    <input
                      type="text"
                      value={activeDraft.description}
                      onChange={(e) => updateExpenseField('description', e.target.value)}
                      placeholder="VD: Tiền điện văn phòng tháng 12"
                      className="w-full px-2.5 py-1.5 rounded-md border border-[#DCE2F2] bg-white text-xs focus:outline-none focus:border-[#1577AA]"
                    />
                  </label>

                  <label className="space-y-1">
                    <span className="text-[11px] font-medium text-[#4B5563]">Ngày chi / phát sinh</span>
                    <input
                      type="date"
                      value={activeDraft.incurredDate}
                      onChange={(e) => {
                        updateExpenseField('incurredDate', e.target.value);
                        updateExpenseField('dueDate', e.target.value);
                      }}
                      className="w-full px-2.5 py-1.5 rounded-md border border-[#DCE2F2] bg-white font-mono text-xs focus:outline-none focus:border-[#1577AA]"
                    />
                  </label>

                  <label className="space-y-1">
                    <span className="text-[11px] font-medium text-[#4B5563]">Chu kỳ thường xuyên</span>
                    <select
                      value={activeDraft.recurrenceType === 'one_off' ? '__one_off__' : activeDraft.recurrenceCycle}
                      onChange={(e) => {
                        if (e.target.value === '__one_off__') {
                          updateExpenseField('recurrenceType', 'one_off');
                          updateExpenseField('recurrenceCycle', '');
                        } else {
                          updateExpenseField('recurrenceType', 'recurring');
                          updateExpenseField('recurrenceCycle', e.target.value);
                        }
                      }}
                      className="w-full px-2.5 py-1.5 rounded-md border border-[#DCE2F2] bg-white text-xs focus:outline-none focus:border-[#1577AA]"
                    >
                      <option value="Hàng tháng">Định kỳ · Hàng tháng</option>
                      <option value="Hàng quý">Định kỳ · Hàng quý</option>
                      <option value="Hàng tuần">Định kỳ · Hàng tuần</option>
                      <option value="Hàng năm">Định kỳ · Hàng năm</option>
                      <option value="__one_off__">Phát sinh một lần</option>
                    </select>
                  </label>

                  <div className="sm:col-span-2 flex flex-wrap items-center justify-between gap-2 pt-1">
                    <div className="inline-flex items-center gap-1 p-0.5 rounded-md bg-[#F0F4FA]">
                      <button
                        type="button"
                        onClick={() => updateExpenseField('paidNow', true)}
                        className={`px-2.5 py-1 rounded text-[11px] font-medium cursor-pointer ${
                          activeDraft.paidNow
                            ? 'bg-white text-[#232B78] shadow-xs'
                            : 'text-[#6B7280]'
                        }`}
                      >
                        Đã chi hôm nay
                      </button>
                      <button
                        type="button"
                        onClick={() => updateExpenseField('paidNow', false)}
                        className={`px-2.5 py-1 rounded text-[11px] font-medium cursor-pointer ${
                          !activeDraft.paidNow
                            ? 'bg-white text-[#9A4A10] shadow-xs'
                            : 'text-[#6B7280]'
                        }`}
                      >
                        Lên lịch chưa chi
                      </button>
                    </div>

                    <span className="text-[11px] font-mono text-[#6B7280]">
                      Mã: {activeDraft.code}
                    </span>
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  {/* Đối chiếu hạn mức tiền nhàn rỗi A2 */}
                  {idleCashCheck && (
                    <div
                      className={`rounded-lg border px-3 py-2 text-[11px] space-y-1 ${
                        idleCashCheck.exceeds
                          ? 'bg-[#FEF2F2] border-[#FECACA] text-[#991B1B]'
                          : idleCashCheck.isVerified
                            ? 'bg-[#EDF7FD] border-[#BAE6FD] text-[#1E3A5F]'
                            : 'bg-[#FEF6EE] border-[#FCD9B6] text-[#7C3F12]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 font-semibold">
                        <span className="inline-flex items-center gap-1.5">
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                          Hạn mức tiền nhàn rỗi ({idleCashCheck.scopeLabel})
                        </span>
                        <span className="font-mono tabular-nums">
                          {idleCashCheck.limit !== null
                            ? formatVND(idleCashCheck.limit)
                            : 'Chưa xác minh'}
                        </span>
                      </div>
                      <p className="leading-relaxed">
                        {idleCashCheck.exceeds
                          ? `Số tiền đầu tư vượt hạn mức tiền nhàn rỗi dự báo (${formatVND(
                              idleCashCheck.limit ?? 0,
                            )}). Cần CFO xem xét lại trước khi giải ngân.`
                          : idleCashCheck.isVerified
                            ? 'Hạn mức tiền nhàn rỗi chỉ mang tính hỗ trợ quyết định, không phải phê duyệt đầu tư.'
                            : idleCashCheck.message}
                      </p>
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                    <label className="space-y-1">
                      <span className="text-[11px] font-medium text-[#4B5563]">
                        Vốn gốc (VND) <span className="text-[#DC2626]">*</span>
                      </span>
                      <input
                        type="number"
                        min={0}
                        step={1000000}
                        value={activeDraft.principalAmount ?? ''}
                        onChange={(e) =>
                          updateInvestmentField(
                            'principalAmount',
                            e.target.value ? Math.max(0, Number(e.target.value)) : null,
                          )
                        }
                        placeholder="VD: 500000000"
                        className={`w-full px-2.5 py-1.5 rounded-md border font-mono tabular-nums text-xs focus:outline-none focus:border-[#1577AA] ${
                          !activeDraft.principalAmount
                            ? 'border-[#DF8B42] bg-[#FEF6EE]/50'
                            : 'border-[#DCE2F2] bg-white'
                        }`}
                      />
                      {activeDraft.principalAmount ? (
                        <div className="text-[10px] font-mono tabular-nums text-[#1577AA]">
                          {formatVND(activeDraft.principalAmount)}
                        </div>
                      ) : null}
                    </label>

                    <label className="space-y-1">
                      <span className="text-[11px] font-medium text-[#4B5563]">
                        Pháp nhân đầu tư <span className="text-[#DC2626]">*</span>
                      </span>
                      <select
                        value={activeDraft.entityId}
                        onChange={(e) => updateInvestmentField('entityId', e.target.value)}
                        className={`w-full px-2.5 py-1.5 rounded-md border text-xs focus:outline-none focus:border-[#1577AA] ${
                          !activeDraft.entityId
                            ? 'border-[#DF8B42] bg-[#FEF6EE]/50'
                            : 'border-[#DCE2F2] bg-white'
                        }`}
                      >
                        <option value="">— Chọn pháp nhân —</option>
                        {workspace.entities.map((ent) => (
                          <option key={ent.id} value={ent.id}>
                            {ent.shortName}
                          </option>
                        ))}
                      </select>
                    </label>

                    <label className="space-y-1">
                      <span className="text-[11px] font-medium text-[#4B5563]">
                        Loại tài sản <span className="text-[#DC2626]">*</span>
                      </span>
                      <select
                        value={activeDraft.assetClass}
                        onChange={(e) =>
                          updateInvestmentField(
                            'assetClass',
                            e.target.value as InvestmentAssetClass | '',
                          )
                        }
                        className={`w-full px-2.5 py-1.5 rounded-md border text-xs focus:outline-none focus:border-[#1577AA] ${
                          !activeDraft.assetClass
                            ? 'border-[#DF8B42] bg-[#FEF6EE]/50'
                            : 'border-[#DCE2F2] bg-white'
                        }`}
                      >
                        <option value="">— Chọn kênh đầu tư —</option>
                        <option value="term_deposit">Tiền gửi kỳ hạn</option>
                        <option value="bond">Trái phiếu</option>
                        <option value="equity_fund">Quỹ mở &amp; Cổ phiếu</option>
                        <option value="capital_project">Góp vốn dự án</option>
                      </select>
                    </label>

                    <label className="space-y-1">
                      <span className="text-[11px] font-medium text-[#4B5563]">
                        Ngân hàng / Tổ chức <span className="text-[#DC2626]">*</span>
                      </span>
                      <input
                        type="text"
                        value={activeDraft.institution}
                        onChange={(e) => updateInvestmentField('institution', e.target.value)}
                        placeholder="VD: Vietcombank (VCB)"
                        className={`w-full px-2.5 py-1.5 rounded-md border text-xs focus:outline-none focus:border-[#1577AA] ${
                          !activeDraft.institution
                            ? 'border-[#DF8B42] bg-[#FEF6EE]/50'
                            : 'border-[#DCE2F2] bg-white'
                        }`}
                      />
                    </label>

                    <label className="space-y-1">
                      <span className="text-[11px] font-medium text-[#4B5563]">Ngày giải ngân</span>
                      <input
                        type="date"
                        value={activeDraft.startDate}
                        onChange={(e) => updateInvestmentField('startDate', e.target.value)}
                        className="w-full px-2.5 py-1.5 rounded-md border border-[#DCE2F2] bg-white font-mono text-xs focus:outline-none focus:border-[#1577AA]"
                      />
                    </label>

                    <label className="space-y-1">
                      <span className="text-[11px] font-medium text-[#4B5563]">
                        Ngày đáo hạn {activeDraft.assetClass === 'term_deposit' && <span className="text-[#DC2626]">*</span>}
                      </span>
                      <input
                        type="date"
                        value={activeDraft.maturityDate}
                        onChange={(e) => updateInvestmentField('maturityDate', e.target.value)}
                        className={`w-full px-2.5 py-1.5 rounded-md border font-mono text-xs focus:outline-none focus:border-[#1577AA] ${
                          activeDraft.assetClass === 'term_deposit' && !activeDraft.maturityDate
                            ? 'border-[#DF8B42] bg-[#FEF6EE]/50'
                            : 'border-[#DCE2F2] bg-white'
                        }`}
                      />
                    </label>

                    <label className="space-y-1">
                      <span className="text-[11px] font-medium text-[#4B5563]">
                        Lợi suất kỳ vọng (%/năm)
                      </span>
                      <input
                        type="number"
                        step="0.1"
                        min={0}
                        max={100}
                        value={activeDraft.expectedYieldPct ?? ''}
                        onChange={(e) =>
                          updateInvestmentField(
                            'expectedYieldPct',
                            e.target.value !== '' ? Number(e.target.value) : null,
                          )
                        }
                        placeholder="VD: 5.2"
                        className="w-full px-2.5 py-1.5 rounded-md border border-[#DCE2F2] bg-white font-mono tabular-nums text-xs focus:outline-none focus:border-[#1577AA]"
                      />
                    </label>

                    <label className="space-y-1">
                      <span className="text-[11px] font-medium text-[#4B5563]">Xử lý khi đáo hạn</span>
                      <select
                        value={activeDraft.maturityAction}
                        onChange={(e) =>
                          updateInvestmentField(
                            'maturityAction',
                            e.target.value as InvestmentMaturityAction,
                          )
                        }
                        className="w-full px-2.5 py-1.5 rounded-md border border-[#DCE2F2] bg-white text-xs focus:outline-none focus:border-[#1577AA]"
                      >
                        <option value="rollover">Tái tục gốc (mặc định)</option>
                        <option value="withdraw">Rút gốc về tiền mặt (vào dự báo 13T)</option>
                        <option value="none">Không đáo hạn (Quỹ mở / CP)</option>
                      </select>
                    </label>

                    <label className="space-y-1 sm:col-span-2">
                      <span className="text-[11px] font-medium text-[#4B5563]">Tên khoản đầu tư</span>
                      <input
                        type="text"
                        value={activeDraft.name}
                        onChange={(e) => updateInvestmentField('name', e.target.value)}
                        placeholder={
                          activeDraft.assetClass && activeDraft.institution
                            ? `${buildAssetClassLabel(activeDraft.assetClass)} · ${activeDraft.institution}`
                            : 'Tự sinh theo loại tài sản & tổ chức'
                        }
                        className="w-full px-2.5 py-1.5 rounded-md border border-[#DCE2F2] bg-white text-xs focus:outline-none focus:border-[#1577AA]"
                      />
                    </label>
                  </div>
                </div>
              )}

              {/* Tùy chọn đẩy sang Google Sheets có xác nhận tường minh */}
              <div className="pt-2.5 border-t border-[#E6EBF7] space-y-2.5">
                <label className="flex items-start gap-2.5 text-xs text-[#374151] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={pushToSheetOnSave}
                    onChange={(e) => setPushToSheetOnSave(e.target.checked)}
                    className="mt-0.5 rounded border-[#CBD5E1] text-[#1577AA] focus:ring-[#1577AA]"
                  />
                  <span className="leading-snug">
                    <span className="font-medium text-[#232B78]">
                      Đồng thời nối thêm 1 dòng sang Google Sheets (tab “{targetTabName}”)
                    </span>
                    <span className="block text-[11px] text-[#6B7280] mt-0.5">
                      Ánh xạ theo đúng tiêu đề cột hiện có và gắn mã <span className="font-mono">KNA_ROW_ID</span> chống trùng. Không thay đổi cấu trúc hay tên cột của Google Sheets.
                    </span>
                  </span>
                </label>

                {draftPeriodLockCheck.blocked && (
                  <div className="rounded-md bg-[#FEF2F2] border border-[#FECACA] px-3 py-2 text-[11px] text-[#991B1B] space-y-1.5">
                    <div className="font-semibold flex items-center gap-1.5">
                      <Lock className="w-3.5 h-3.5 shrink-0" />
                      <span>Kỳ nhập liệu đã chốt sổ — không thể lưu vào tháng cũ</span>
                    </div>
                    <p>{draftPeriodLockCheck.reason}</p>
                    <button
                      type="button"
                      onClick={handleShiftDraftToOpenMonth}
                      className="px-2.5 py-1 rounded-md bg-white border border-[#DC2626]/35 text-[#232B78] font-semibold hover:bg-[#F7F9FC] cursor-pointer"
                    >
                      Chuyển ngày chứng từ sang kỳ đang mở →
                    </button>
                  </div>
                )}

                {saveError && (
                  <div className="rounded-md bg-[#FEF2F2] border border-[#FECACA] px-3 py-2 text-[11px] text-[#991B1B]">
                    {saveError}
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => handleResetSession()}
                    className="px-3 py-2 rounded-[7px] border border-[#DCE2F2] bg-white hover:bg-[#F7F9FC] text-xs font-medium text-[#4B5563] cursor-pointer"
                  >
                    Hủy phiếu nháp
                  </button>
                  <button
                    type="button"
                    disabled={!isDraftComplete || isSaving}
                    onClick={handleConfirmSave}
                    className="px-4 py-2 rounded-[7px] bg-[#232B78] hover:bg-[#2D3791] disabled:bg-[#9CA3AF] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:cursor-not-allowed whitespace-nowrap"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    {isSaving
                      ? 'Đang ghi sổ...'
                      : pushToSheetOnSave
                        ? 'Xác nhận Lưu & Đẩy sang Sheet'
                        : 'Xác nhận & Lưu vào hệ thống'}
                  </button>
                </div>
              </div>
            </div>
          )}

          <div ref={chatEndRef} />
        </div>

        {/* Thanh nhập tin nhắn chat cố định đáy */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleSendMessage();
          }}
          className="bg-white border-t border-[#DCE2F2] px-4 py-3 shrink-0"
        >
          <div className="flex items-center gap-2">
            <input
              ref={inputRef}
              type="text"
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              disabled={isParsing}
              placeholder={
                activeDraft && !isDraftComplete
                  ? `Nhập bổ sung ${draftMissingFields[0]?.label.toLowerCase() || 'thông tin còn thiếu'}...`
                  : entryMode === 'expense'
                    ? `VD: chi 4.5tr điện EVN ${defaultEntityShort} tháng`
                    : `VD: dt 500tr gửi VCB 3t 5.2% ${defaultEntityShort}`
              }
              aria-label="Nhập tin nhắn chi phí hoặc đầu tư nhanh"
              className="flex-1 min-w-0 h-10 px-3.5 rounded-[7px] border border-[#DCE2F2] bg-[#F7F9FC] text-xs text-[#111827] placeholder:text-[#9CA3AF] focus:bg-white focus:outline-none focus:border-[#1577AA]"
            />
            <button
              type="submit"
              disabled={!inputText.trim() || isParsing}
              aria-label="Gửi tin nhắn phân tích"
              className="h-10 px-3.5 rounded-[7px] bg-[#1577AA] hover:bg-[#0F5E88] disabled:bg-[#CBD5E1] text-white text-xs font-medium inline-flex items-center gap-1.5 shrink-0 cursor-pointer disabled:cursor-not-allowed whitespace-nowrap"
            >
              <Send className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Phân tích</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
