import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  FilePlus2,
  Lock,
  LockOpen,
  MessageSquareText,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import { DataCompletenessBanner } from '../components/DataCompletenessBanner.tsx';
import { ReportScopeBar } from '../components/ReportScopeBar.tsx';
import { ReturnContextBar } from '../components/ReturnContextBar.tsx';
import { TablePagination } from '../components/TablePagination.tsx';
import { useFinance, type ArchiveSubTab } from '../context/FinanceContext.tsx';
import { useAccessibleDialog } from '../hooks/useAccessibleDialog.ts';
import { resolveExternalSourceLinkMeta } from '../domain/displayHelpers.ts';
import { KNA_DEFAULT_DRIVE_FOLDER } from '../domain/demoData.ts';
import {
  analyzeReceiptAllocations,
  computeCashBalanceBridge,
  computeContractSummary,
  computeExpenseMetrics,
  computeInternalTransferGroups,
  computeMonthlyReconciliation,
  formatDateVN,
  formatVND,
  hasTransactionVoucherEvidence,
  isActiveRecord,
  isDateWithinActiveUnlockWindow,
  isExcludedUnverifiedInternalInflow,
  parseFinancialNumber,
  resolveTransactionFlowGroup,
  safeExternalUrl,
} from '../domain/engine.ts';
import { paginateRows } from '../domain/reportAggregation.ts';
import type {
  AccountMonthlyReconciliation,
  AllocationResolutionStatus,
  CashflowDirection,
  ComputedContractSummary,
  ExpenseRecord,
  InternalTransferStatus,
  PaginatedLedgerCollection,
  ReconciliationStatus,
  RequiredSheetTabKey,
  SyncRecordStatus,
  TransactionRecord,
} from '../domain/types.ts';

function getAllocationStatusMeta(status: AllocationResolutionStatus): {
  label: string;
  toneClass: string;
} {
  switch (status) {
    case 'matched':
      return { label: 'Đã khớp giao dịch', toneClass: 'text-[#1577AA]' };
    case 'capped_over_allocation':
      return { label: 'Vượt mức — Đã chặn phần vượt', toneClass: 'text-[#DC2626]' };
    case 'blocked_over_allocation':
      return { label: 'Chặn toàn bộ (GD đã đủ 100%)', toneClass: 'text-[#DC2626]' };
    case 'unmatched_missing_link':
      return { label: 'Thiếu ID giao dịch / Mã sao kê', toneClass: 'text-[#DC2626]' };
    case 'unmatched_tx_not_found':
      return { label: 'Không thấy giao dịch gốc', toneClass: 'text-[#DC2626]' };
    case 'unmatched_tx_not_inflow':
      return { label: 'Giao dịch gốc là khoản CHI', toneClass: 'text-[#DC2626]' };
    case 'unmatched_entity_mismatch':
      return { label: 'Lệch pháp nhân (chặn cấn chéo)', toneClass: 'text-[#DC2626]' };
    case 'unmatched_ambiguous_statement':
      return { label: 'Trùng mã sao kê (cần ID GD)', toneClass: 'text-[#D97706]' };
    case 'invalid_contract':
      return { label: 'Sai hợp đồng / khác pháp nhân', toneClass: 'text-[#DC2626]' };
    case 'invalid_installment':
      return { label: 'Sai mã đợt trên lịch HĐ', toneClass: 'text-[#D97706]' };
    default:
      return { label: status, toneClass: 'text-[#4B5563]' };
  }
}

function getReconciliationStatusTone(status: ReconciliationStatus): string {
  switch (status) {
    case 'reconciled':
      return 'text-[#1577AA]';
    case 'discrepancy':
      return 'text-[#DC2626]';
    case 'unreconciled':
      return 'text-[#D97706]';
    case 'no_data':
    default:
      return 'text-[#6B7280]';
  }
}

function getTransferStatusTone(status: InternalTransferStatus): string {
  switch (status) {
    case 'matched':
      return 'text-[#1577AA]';
    case 'cross_period':
    case 'missing_code':
      return 'text-[#D97706]';
    case 'missing_leg':
    case 'amount_mismatch':
    case 'unverified_leg':
    default:
      return 'text-[#DC2626]';
  }
}

function getLastDayOfMonthISO(monthKey: string): string {
  const [yStr, mStr] = monthKey.split('-');
  const y = Number(yStr) || 2026;
  const m = Number(mStr) || 1;
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
}

export default function ArchiveView() {
  const {
    workspace,
    contracts,
    expenses,
    bankAccounts,
    bankStatementCheckpoints,
    transactions,
    receiptAllocations,
    allocationAnalysis,
    syncBatches,
    suspectedDuplicates,
    reportAggregate,
    currentUser,
    entityFilter,
    referenceDateISO,
    selectedYear,
    setSelectedYear,
    archiveDrilldown,
    clearArchiveDrilldown,
    syncLiveGoogleSheetNow,
    upsertBankStatementCheckpoint,
    removeBankStatementCheckpoint,
    updateTransactionConfirmation,
    acknowledgeSyncReview,
    createAdjustmentTransaction,
    closePeriodUnlockWindow,
    setActiveTab,
    openQuickEntry,
    isSyncingSheet,
  } = useFinance();

  const [subTab, setSubTab] = useState<ArchiveSubTab>('contracts');
  const [searchTerm, setSearchTerm] = useState('');
  const [onlyNeedsAttention, setOnlyNeedsAttention] = useState(false);
  const [onlySyncReview, setOnlySyncReview] = useState(false);
  const [showRemovedRecords, setShowRemovedRecords] = useState(false);
  const [selectedMonthKey, setSelectedMonthKey] = useState<string>(referenceDateISO.slice(0, 7));
  const [editingCheckpointAccountId, setEditingCheckpointAccountId] = useState<string | null>(null);
  const [cpBalanceInput, setCpBalanceInput] = useState('');
  const [cpDateInput, setCpDateInput] = useState('');
  const [cpSourceLabelInput, setCpSourceLabelInput] = useState('');
  const [cpSourceRefInput, setCpSourceRefInput] = useState('');
  const [cpError, setCpError] = useState<string | null>(null);
  const [cpSaving, setCpSaving] = useState(false);
  const [togglingTxId, setTogglingTxId] = useState<string | null>(null);
  const [acknowledgingTxId, setAcknowledgingTxId] = useState<string | null>(null);
  const [selectedContractId, setSelectedContractId] = useState<string | null>(null);
  const [selectedExpense, setSelectedExpense] = useState<ExpenseRecord | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [showTabValidationIssues, setShowTabValidationIssues] = useState(false);

  // Modal lập bút toán điều chỉnh (ở kỳ mở) cho giao dịch kỳ đã khóa sổ
  const [adjustingTx, setAdjustingTx] = useState<TransactionRecord | null>(null);
  const [adjDate, setAdjDate] = useState(referenceDateISO);
  const [adjDirection, setAdjDirection] = useState<CashflowDirection>('inflow');
  const [adjAmountText, setAdjAmountText] = useState('');
  const [adjDescription, setAdjDescription] = useState('');
  const [adjStatementCode, setAdjStatementCode] = useState('');
  const [adjReason, setAdjReason] = useState('');
  const [adjError, setAdjError] = useState<string | null>(null);
  const [savingAdj, setSavingAdj] = useState(false);

  // Modal sửa xác nhận giao dịch trong cửa sổ mở khóa tạm thời (bắt buộc nhập lý do + audit log)
  const [lockedEditTx, setLockedEditTx] = useState<TransactionRecord | null>(null);
  const [lockedEditReason, setLockedEditReason] = useState('');
  const [lockedEditError, setLockedEditError] = useState<string | null>(null);
  const [savingLockedEdit, setSavingLockedEdit] = useState(false);

  const contractDrawerRef = useAccessibleDialog<HTMLDivElement>(Boolean(selectedContractId), () =>
    setSelectedContractId(null),
  );
  const expenseDrawerRef = useAccessibleDialog<HTMLDivElement>(Boolean(selectedExpense), () =>
    setSelectedExpense(null),
  );
  const adjustingModalRef = useAccessibleDialog<HTMLDivElement>(Boolean(adjustingTx), () =>
    setAdjustingTx(null),
  );
  const lockedEditModalRef = useAccessibleDialog<HTMLDivElement>(Boolean(lockedEditTx), () =>
    setLockedEditTx(null),
  );

  useEffect(() => {
    setPage(1);
  }, [subTab, entityFilter, searchTerm, onlyNeedsAttention, onlySyncReview, showRemovedRecords, selectedYear]);

  // Nhận bộ lọc drill-down khi người dùng bấm từ Dashboard quản trị
  useEffect(() => {
    if (!archiveDrilldown) return;
    setSubTab(archiveDrilldown.subTab);
    if (archiveDrilldown.search !== undefined) setSearchTerm(archiveDrilldown.search);
    if (archiveDrilldown.onlyNeedsAttention !== undefined) {
      setOnlyNeedsAttention(archiveDrilldown.onlyNeedsAttention);
    }
    clearArchiveDrilldown();
  }, [archiveDrilldown, clearArchiveDrilldown]);

  const entityShortName = (id: string) =>
    workspace.entities.find((e) => e.id === id)?.shortName || id;

  const queryNorm = searchTerm.trim().toLowerCase();

  const removedCounts = useMemo(() => {
    const countRemoved = <T extends { entityId: string; syncStatus?: SyncRecordStatus }>(items: T[]) =>
      items.filter(
        (x) => (entityFilter === 'ALL' || x.entityId === entityFilter) && !isActiveRecord(x),
      ).length;
    const c = countRemoved(contracts);
    const e = countRemoved(expenses);
    const t = countRemoved(transactions);
    const r = countRemoved(receiptAllocations);
    return { contracts: c, expenses: e, transactions: t, receipts: r, total: c + e + t + r };
  }, [contracts, expenses, transactions, receiptAllocations, entityFilter]);

  const scopedAllocationAnalysis = useMemo(
    () =>
      analyzeReceiptAllocations({
        transactions,
        allocations: receiptAllocations,
        contracts,
        entityFilter,
      }),
    [transactions, receiptAllocations, contracts, entityFilter],
  );

  // 1. Danh mục hợp đồng
  const contractRows = useMemo(() => {
    return contracts
      .filter((c) => showRemovedRecords || isActiveRecord(c))
      .filter((c) => entityFilter === 'ALL' || c.entityId === entityFilter)
      .map((c) =>
        computeContractSummary(c, transactions, referenceDateISO, receiptAllocations, allocationAnalysis),
      )
      .filter((s) => {
        if (onlyNeedsAttention) {
          const needs = s.isOverdue || s.hasUnscheduledBalance || s.unmatchedWarnings.length > 0;
          if (!needs) return false;
        }
        if (!queryNorm) return true;
        const hay = `${s.contract.code} ${s.contract.knaRowId || ''} ${s.contract.counterparty} ${s.contract.title} ${s.contract.owner || ''} ${s.contract.entityId}`.toLowerCase();
        return hay.includes(queryNorm);
      });
  }, [
    contracts,
    showRemovedRecords,
    entityFilter,
    transactions,
    receiptAllocations,
    allocationAnalysis,
    referenceDateISO,
    onlyNeedsAttention,
    queryNorm,
  ]);

  const selectedContractSummary: ComputedContractSummary | null = useMemo(() => {
    if (!selectedContractId) return null;
    const found = contracts.find((c) => c.id === selectedContractId);
    return found
      ? computeContractSummary(found, transactions, referenceDateISO, receiptAllocations, allocationAnalysis)
      : null;
  }, [selectedContractId, contracts, transactions, receiptAllocations, allocationAnalysis, referenceDateISO]);

  // 2. Tiền thực nhận (Phân bổ N–N gắn giao dịch gốc)
  const filteredResolvedAllocations = useMemo(() => {
    return scopedAllocationAnalysis.resolvedAllocations
      .filter((r) => {
        if (onlyNeedsAttention) {
          const needs = r.status !== 'matched' || (r.delayDays !== null && r.delayDays > 0);
          if (!needs) return false;
        }
        if (!queryNorm) return true;
        const hay = `${r.allocation.id} ${r.allocation.contractCode} ${r.matchedContract?.counterparty || ''} ${r.allocation.installmentCode || ''} ${r.allocation.statementCode || ''} ${r.allocation.linkedTransactionId || ''} ${r.allocation.knaRowId || ''} ${r.matchedTransaction?.id || ''} ${r.matchedTransaction?.statementCode || ''} ${r.matchedTransaction?.knaRowId || ''} ${r.allocation.entityId}`.toLowerCase();
        return hay.includes(queryNorm);
      })
      .sort((a, b) => (b.effectiveDate || '').localeCompare(a.effectiveDate || ''));
  }, [scopedAllocationAnalysis.resolvedAllocations, onlyNeedsAttention, queryNorm]);

  const removedReceiptAllocations = useMemo(() => {
    if (!showRemovedRecords) return [];
    return receiptAllocations
      .filter((a) => !isActiveRecord(a))
      .filter((a) => entityFilter === 'ALL' || a.entityId === entityFilter)
      .filter((a) => {
        if (!queryNorm) return true;
        const hay = `${a.contractCode} ${a.installmentCode || ''} ${a.statementCode || ''} ${a.linkedTransactionId || ''} ${a.knaRowId || ''} ${a.entityId}`.toLowerCase();
        return hay.includes(queryNorm);
      });
  }, [receiptAllocations, showRemovedRecords, entityFilter, queryNorm]);

  const receiptAlertCount =
    scopedAllocationAnalysis.unmatchedAllocations.length +
    scopedAllocationAnalysis.overAllocatedTransactions.length;

  // 3. Chi phí
  const expenseRows = useMemo(() => {
    return expenses
      .filter((e) => showRemovedRecords || isActiveRecord(e))
      .filter((e) => entityFilter === 'ALL' || e.entityId === entityFilter)
      .map((e) => ({ expense: e, metrics: computeExpenseMetrics(e, referenceDateISO) }))
      .filter(({ expense, metrics }) => {
        if (onlyNeedsAttention && !metrics.needsAttention) return false;
        if (!queryNorm) return true;
        const hay = `${expense.code} ${expense.knaRowId || ''} ${expense.vendor} ${expense.description} ${expense.recurringGroupCode || ''} ${expense.category} ${expense.unplannedReason || ''}`.toLowerCase();
        return hay.includes(queryNorm);
      });
  }, [expenses, showRemovedRecords, entityFilter, referenceDateISO, onlyNeedsAttention, queryNorm]);

  // 4. Đối chiếu theo tháng, Đối chiếu tài khoản & Chuyển nội bộ
  const monthlyRows = useMemo(
    () =>
      computeMonthlyReconciliation({
        year: selectedYear,
        transactions,
        entityFilter,
        bankAccounts,
        bankStatementCheckpoints,
      }),
    [selectedYear, transactions, entityFilter, bankAccounts, bankStatementCheckpoints],
  );

  // Bảo đảm tháng đang chọn thuộc năm đang xem (ưu tiên tháng gần nhất có dữ liệu/mốc sao kê)
  const effectiveSelectedMonthKey = useMemo(() => {
    if (monthlyRows.some((m) => m.monthKey === selectedMonthKey)) {
      return selectedMonthKey;
    }
    const latestActive = [...monthlyRows]
      .reverse()
      .find((m) => m.transactionCount > 0 || m.accountsWithCheckpointCount > 0);
    return latestActive?.monthKey ?? `${selectedYear}-12`;
  }, [monthlyRows, selectedMonthKey, selectedYear]);

  const selectedMonthRow = useMemo(
    () => monthlyRows.find((m) => m.monthKey === effectiveSelectedMonthKey) ?? monthlyRows[11],
    [monthlyRows, effectiveSelectedMonthKey],
  );

  const transferGroups = useMemo(
    () => computeInternalTransferGroups(transactions),
    [transactions],
  );

  const cashBalanceBridge = useMemo(
    () =>
      computeCashBalanceBridge({
        openingBalanceAmount: workspace.openingBalanceAmount,
        openingBalanceDate: workspace.openingBalanceDate,
        referenceDateISO,
        entityFilter,
        bankAccounts,
        transactions,
      }),
    [
      workspace.openingBalanceAmount,
      workspace.openingBalanceDate,
      referenceDateISO,
      entityFilter,
      bankAccounts,
      transactions,
    ],
  );

  const openCheckpointEditor = (acc: AccountMonthlyReconciliation) => {
    setEditingCheckpointAccountId(acc.accountId);
    setCpBalanceInput(
      acc.bankClosingBalance !== null
        ? String(acc.bankClosingBalance)
        : String(acc.ledgerClosingBalance),
    );
    setCpDateInput(acc.checkpoint?.statementDate || getLastDayOfMonthISO(acc.monthKey));
    setCpSourceLabelInput(
      acc.checkpoint?.sourceLabel ||
        `Sao kê ${acc.bankName} ${acc.monthKey.slice(5)}/${acc.monthKey.slice(0, 4)}`,
    );
    setCpSourceRefInput(acc.checkpoint?.sourceRef || '');
    setCpError(null);
  };

  const handleSaveCheckpoint = async (e: React.FormEvent, acc: AccountMonthlyReconciliation) => {
    e.preventDefault();
    setCpError(null);
    const parsedBalance = parseFinancialNumber(cpBalanceInput);
    if (parsedBalance === null) {
      setCpError('Số dư cuối kỳ từ sao kê ngân hàng không hợp lệ.');
      return;
    }
    setCpSaving(true);
    try {
      await upsertBankStatementCheckpoint({
        accountId: acc.accountId,
        monthKey: acc.monthKey,
        statementDate: cpDateInput.trim(),
        bankClosingBalance: parsedBalance,
        sourceLabel: cpSourceLabelInput.trim(),
        sourceRef: cpSourceRefInput.trim() || undefined,
      });
      setEditingCheckpointAccountId(null);
    } catch (err) {
      setCpError(err instanceof Error ? err.message : 'Không thể lưu mốc sao kê ngân hàng.');
    } finally {
      setCpSaving(false);
    }
  };

  const handleToggleTxConfirm = async (txId: string, nextConfirmed: boolean) => {
    setTogglingTxId(txId);
    try {
      await updateTransactionConfirmation({
        transactionId: txId,
        confirmedByAccounting: nextConfirmed,
      });
    } catch {
      // Toast/error handled inside context or surfaced cleanly
    } finally {
      setTogglingTxId(null);
    }
  };

  const handleAcknowledgeTxReview = async (txId: string) => {
    setAcknowledgingTxId(txId);
    try {
      await acknowledgeSyncReview({ recordType: 'transaction', recordId: txId });
    } catch {
      // Error surfaced via toast
    } finally {
      setAcknowledgingTxId(null);
    }
  };

  const openAdjustmentModal = (tx: TransactionRecord) => {
    setAdjustingTx(tx);
    setAdjDate(
      workspace.closedThroughDate && referenceDateISO <= workspace.closedThroughDate
        ? `${workspace.closedThroughDate.slice(0, 8)}01`
        : referenceDateISO,
    );
    setAdjDirection(tx.direction === 'inflow' ? 'outflow' : 'inflow');
    setAdjAmountText(String(tx.amount));
    setAdjDescription(`Điều chỉnh chênh lệch cho giao dịch ngày ${formatDateVN(tx.date)}`);
    setAdjStatementCode('');
    setAdjReason('');
    setAdjError(null);
  };

  const handleSaveAdjustment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adjustingTx) return;
    setAdjError(null);
    const parsedAmount = parseFinancialNumber(adjAmountText);
    if (parsedAmount === null || parsedAmount <= 0) {
      setAdjError('Số tiền bút toán điều chỉnh phải lớn hơn 0.');
      return;
    }
    setSavingAdj(true);
    try {
      await createAdjustmentTransaction({
        originalTransactionId: adjustingTx.id,
        date: adjDate.trim(),
        direction: adjDirection,
        amount: parsedAmount,
        description: adjDescription,
        statementCode: adjStatementCode.trim() || undefined,
        reason: adjReason,
      });
      setAdjustingTx(null);
    } catch (err) {
      setAdjError(err instanceof Error ? err.message : 'Không thể tạo bút toán điều chỉnh.');
    } finally {
      setSavingAdj(false);
    }
  };

  const handleSaveLockedEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!lockedEditTx) return;
    setLockedEditError(null);
    setSavingLockedEdit(true);
    try {
      await updateTransactionConfirmation({
        transactionId: lockedEditTx.id,
        confirmedByAccounting: !lockedEditTx.confirmedByAccounting,
        reason: lockedEditReason,
      });
      setLockedEditTx(null);
      setLockedEditReason('');
    } catch (err) {
      setLockedEditError(err instanceof Error ? err.message : 'Không thể sửa giao dịch kỳ khóa.');
    } finally {
      setSavingLockedEdit(false);
    }
  };

  const activeUnlockWindow =
    workspace.periodUnlockWindow && Date.now() <= workspace.periodUnlockWindow.expiresAtMs
      ? workspace.periodUnlockWindow
      : null;

  const pendingSyncReviewTxs = useMemo(() => {
    return transactions.filter(
      (t) => (entityFilter === 'ALL' || t.entityId === entityFilter) && Boolean(t.syncReviewRequired),
    );
  }, [transactions, entityFilter]);

  const filteredTransactions = useMemo(() => {
    return transactions
      .filter((t) => (onlySyncReview ? Boolean(t.syncReviewRequired) : showRemovedRecords || isActiveRecord(t)))
      .filter((t) => entityFilter === 'ALL' || t.entityId === entityFilter)
      .filter((t) => (onlySyncReview ? true : t.date.startsWith(`${selectedYear}-`)))
      .filter((t) => {
        if (onlyNeedsAttention && hasTransactionVoucherEvidence(t) && !t.syncReviewRequired) return false;
        if (!queryNorm) return true;
        const hay = `${t.statementCode || ''} ${t.knaRowId || ''} ${t.description} ${t.accountCode} ${t.transferGroupCode || ''} ${t.entityId}`.toLowerCase();
        return hay.includes(queryNorm);
      })
      .sort((a, b) => b.date.localeCompare(a.date));
  }, [transactions, onlySyncReview, showRemovedRecords, entityFilter, selectedYear, onlyNeedsAttention, queryNorm]);

  const paginatedContracts = useMemo(
    () => paginateRows(contractRows, page, pageSize),
    [contractRows, page, pageSize],
  );
  const paginatedReceipts = useMemo(
    () => paginateRows(filteredResolvedAllocations, page, pageSize),
    [filteredResolvedAllocations, page, pageSize],
  );
  const paginatedExpenses = useMemo(
    () => paginateRows(expenseRows, page, pageSize),
    [expenseRows, page, pageSize],
  );
  const paginatedTransactions = useMemo(
    () => paginateRows(filteredTransactions, page, pageSize),
    [filteredTransactions, page, pageSize],
  );

  const activeFocusMeta: {
    tabKey: RequiredSheetTabKey;
    collection: PaginatedLedgerCollection;
    tabLabel: string;
  } =
    subTab === 'contracts'
      ? {
          tabKey: 'contracts',
          collection: 'contracts',
          tabLabel: workspace.sheetTabNames?.contracts || 'Danh mục hợp đồng',
        }
      : subTab === 'receipts'
        ? {
            tabKey: 'receipts',
            collection: 'receipt_allocations',
            tabLabel: workspace.sheetTabNames?.receipts || 'Tiền thực nhận',
          }
        : subTab === 'expenses'
          ? {
              tabKey: 'expenses',
              collection: 'expenses',
              tabLabel: workspace.sheetTabNames?.expenses || 'Chi phí',
            }
          : {
              tabKey: 'transactions',
              collection: 'transactions',
              tabLabel: workspace.sheetTabNames?.transactions || 'Giao dịch thu chi',
            };

  const activeTabValidationIssues = useMemo(() => {
    const sourceIssues =
      reportAggregate.unpublishedSync?.validationIssues ??
      reportAggregate.validationIssues ??
      [];
    return sourceIssues.filter((item) => item.tabKey === activeFocusMeta.tabKey);
  }, [reportAggregate, activeFocusMeta.tabKey]);

  const activeSourceLink = useMemo(
    () =>
      resolveExternalSourceLinkMeta({
        sheetUrl: workspace.liveSheetUrl || workspace.masterSheetUrl,
        tabKey: activeFocusMeta.tabKey,
        tabName: activeFocusMeta.tabLabel,
        tabGids: workspace.sheetTabGids,
        fallbackDriveUrl: workspace.driveLinks.finance.url || KNA_DEFAULT_DRIVE_FOLDER,
        userRole: currentUser.role,
      }),
    [
      workspace.liveSheetUrl,
      workspace.masterSheetUrl,
      activeFocusMeta.tabKey,
      activeFocusMeta.tabLabel,
      workspace.sheetTabGids,
      workspace.driveLinks.finance.url,
      currentUser.role,
    ],
  );

  const selectedContractFolderUrl = safeExternalUrl(selectedContractSummary?.contract.folderUrl);

  return (
    <div className="space-y-5 sm:space-y-6">
      {/* Tiêu đề & Liên kết nguồn Google Sheet gốc */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <h1 className="font-editorial text-2xl sm:text-3xl font-semibold text-[#232B78] text-balance leading-tight">
            Sổ sách &amp; Đối chiếu
          </h1>
          <p className="mt-1 text-sm text-[#475569]">
            Sổ gốc tài chính nhập và sửa trực tiếp trên Google Sheets; phần xác nhận đối chiếu và mốc sao kê trên Web được tự động bảo toàn khi đồng bộ.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {activeSourceLink.url ? (
            <a
              href={activeSourceLink.url}
              target="_blank"
              rel="noopener noreferrer"
              title={activeSourceLink.helperNote}
              className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-[7px] border border-[#DCE2F2] bg-white text-[#232B78] hover:bg-[#F7F9FC] transition-colors whitespace-nowrap shrink-0"
            >
              {activeSourceLink.label}
              <ExternalLink className="w-3.5 h-3.5 text-[#1577AA]" />
            </a>
          ) : (
            <span
              title={activeSourceLink.helperNote}
              className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-[7px] border border-[#DCE2F2] bg-[#F7F9FC] text-[#475569]"
            >
              {activeSourceLink.label}
            </span>
          )}
          {subTab === 'expenses' && (
            <button
              type="button"
              onClick={() => openQuickEntry('expense')}
              className="min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-[7px] bg-[#232B78] hover:bg-[#2D3791] text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <MessageSquareText className="w-3.5 h-3.5 shrink-0" />
              Nhập nhanh chi phí (Chat)
            </button>
          )}
          <button
            type="button"
            disabled={isSyncingSheet}
            onClick={() => syncLiveGoogleSheetNow(false)}
            className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-[7px] bg-[#1577AA] hover:bg-[#11628E] text-white transition-colors whitespace-nowrap shrink-0 disabled:opacity-60 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isSyncingSheet ? 'animate-spin' : ''}`} />
            {isSyncingSheet ? 'Đang đồng bộ...' : 'Đồng bộ ngay'}
          </button>
        </div>
      </div>

      {/* Ghi chú nguồn khi liên kết chưa trỏ trực tiếp tới tab */}
      {!activeSourceLink.isExactTab && (
        <p className="text-xs text-[#475569] -mt-3">
          {activeSourceLink.helperNote}
        </p>
      )}

      {/* Thanh phạm vi báo cáo & Quay lại ngữ cảnh trước (P2.2) */}
      <ReportScopeBar
        extraScopeLabel={
          onlyNeedsAttention || searchTerm.trim()
            ? [
                onlyNeedsAttention ? 'Đang lọc: Cần xử lý' : null,
                searchTerm.trim() ? `Tìm: "${searchTerm.trim()}"` : null,
              ]
                .filter(Boolean)
                .join(' · ')
            : undefined
        }
        hasLocalFilters={Boolean(onlyNeedsAttention || searchTerm.trim() || onlySyncReview)}
        onResetLocalFilters={() => {
          setOnlyNeedsAttention(false);
          setOnlySyncReview(false);
          setSearchTerm('');
        }}
      />

      <ReturnContextBar
        onClearTargetFilter={() => {
          setOnlyNeedsAttention(false);
          setOnlySyncReview(false);
          setSearchTerm('');
        }}
      />

      {/* Thanh thống kê dòng nguồn, dòng hợp lệ, dòng lỗi, bản ghi đã tải & thời điểm cập nhật */}
      <DataCompletenessBanner
        focusTabKey={activeFocusMeta.tabKey}
        focusCollection={activeFocusMeta.collection}
        compact
      />

      {/* Danh sách dòng lỗi bị cách ly riêng của tab đang xem (tách bạch khỏi dữ liệu hợp lệ) */}
      {activeTabValidationIssues.length > 0 && (
        <div className="rounded-xl border border-amber-300 bg-amber-50/70 p-3.5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-semibold text-amber-950">
              Sổ này có {activeTabValidationIssues.filter((i) => i.severity === 'error').length} dòng lỗi bị cách ly
              {activeTabValidationIssues.some((i) => i.severity === 'warning')
                ? ` và ${activeTabValidationIssues.filter((i) => i.severity === 'warning').length} cảnh báo cần xử lý`
                : ''}
              {' '}trên Google Sheet (không cộng vào số liệu hợp lệ).
            </p>
            <button
              type="button"
              onClick={() => setShowTabValidationIssues((v) => !v)}
              className="px-2.5 py-1 rounded-md border border-amber-400 bg-white hover:bg-amber-100/60 font-semibold text-amber-900 cursor-pointer"
            >
              {showTabValidationIssues ? 'Thu gọn danh sách lỗi' : 'Xem chi tiết dòng lỗi'}
            </button>
          </div>
          {showTabValidationIssues && (
            <div className="mt-3 overflow-x-auto bg-white rounded-lg border border-amber-200 max-h-64 overflow-y-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-amber-50/90 border-b border-amber-200 text-amber-950">
                    <th className="px-3 py-2 text-right font-medium">Dòng</th>
                    <th className="px-3 py-2 text-left font-medium">ID / Mã</th>
                    <th className="px-3 py-2 text-left font-medium">Trường</th>
                    <th className="px-3 py-2 text-left font-medium">Giá trị gốc</th>
                    <th className="px-3 py-2 text-left font-medium">Chi tiết lỗi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-amber-100">
                  {activeTabValidationIssues.map((iss, idx) => (
                    <tr key={`${iss.tabKey}-${iss.rowNumber}-${iss.field}-${idx}`}>
                      <td className="px-3 py-1.5 text-right font-mono font-semibold text-[#232B78]">
                        {iss.rowNumber > 0 ? `#${iss.rowNumber}` : '—'}
                      </td>
                      <td className="px-3 py-1.5 font-mono text-[11px] text-[#374151] whitespace-nowrap">
                        {iss.knaRowId || iss.recordCode || 'Chưa có ID'}
                      </td>
                      <td className="px-3 py-1.5 font-semibold text-[#232B78] whitespace-nowrap">
                        {iss.field}
                      </td>
                      <td className="px-3 py-1.5 font-mono text-[11px] text-[#6B7280] max-w-[120px] truncate">
                        {iss.rawValue ? `"${iss.rawValue}"` : '(ô trống)'}
                      </td>
                      <td className="px-3 py-1.5 text-[#111827]">{iss.message}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Thanh chuyển 4 sổ + Bộ lọc tìm kiếm */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="Chuyển đổi 4 sổ lưu trữ tài chính"
          className="flex items-center gap-1 p-1 bg-[#EEF1F9] rounded-lg overflow-x-auto"
        >
          {(
            [
              { id: 'contracts', label: `Danh mục hợp đồng (${contractRows.length})` },
              {
                id: 'receipts',
                label: `Tiền thực nhận (${filteredResolvedAllocations.length}${receiptAlertCount > 0 ? ` · ${receiptAlertCount} cảnh báo` : ''})`,
              },
              { id: 'expenses', label: `Chi phí (${expenseRows.length})` },
              { id: 'reconciliation', label: 'Giao dịch & Đối chiếu tháng' },
            ] as Array<{ id: ArchiveSubTab; label: string }>
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={subTab === t.id}
              onClick={() => setSubTab(t.id)}
              className={`min-h-[36px] px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                subTab === t.id
                  ? 'bg-white text-[#232B78] shadow-sm'
                  : 'text-[#475569] hover:text-[#232B78]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative flex-1 sm:flex-initial">
            <label htmlFor="archive-search-input" className="sr-only">
              Tìm theo mã, khách hàng hoặc mã nhóm
            </label>
            <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              id="archive-search-input"
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Tìm mã, khách hàng, mã nhóm..."
              className="w-full sm:w-64 min-h-[38px] pl-8 pr-8 py-1.5 text-xs bg-white border border-[#DCE2F2] rounded-[7px] text-[#111827] placeholder:text-[#64748B] focus:outline-none focus:border-[#1577AA]"
            />
            {searchTerm && (
              <button
                type="button"
                onClick={() => setSearchTerm('')}
                aria-label="Xóa tìm kiếm"
                className="min-w-[32px] min-h-[32px] flex items-center justify-center absolute right-1 top-1/2 -translate-y-1/2 text-[#475569] hover:text-[#232B78] cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <button
            type="button"
            aria-pressed={onlyNeedsAttention}
            onClick={() => setOnlyNeedsAttention((v) => !v)}
            className={`min-h-[38px] px-3 py-1.5 text-xs font-medium rounded-[7px] border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              onlyNeedsAttention
                ? 'bg-[#FEF2F2] border-[#DC2626]/40 text-[#B91C1C]'
                : 'bg-white border-[#DCE2F2] text-[#334155] hover:text-[#232B78]'
            }`}
          >
            {onlyNeedsAttention ? 'Đang lọc: Cần xử lý' : 'Chỉ xem Cần xử lý'}
          </button>

          <button
            type="button"
            aria-pressed={showRemovedRecords}
            onClick={() => setShowRemovedRecords((v) => !v)}
            className={`min-h-[38px] px-3 py-1.5 text-xs font-medium rounded-[7px] border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              showRemovedRecords
                ? 'bg-[#F3F4F6] border-[#6B7280] text-[#111827]'
                : 'bg-white border-[#DCE2F2] text-[#334155] hover:text-[#232B78]'
            }`}
          >
            {showRemovedRecords
              ? `Đang hiện lịch sử vô hiệu (${removedCounts.total})`
              : `Lịch sử vô hiệu (${removedCounts.total})`}
          </button>
        </div>
      </div>

      {suspectedDuplicates.length > 0 && (
        <div className="rounded-xl bg-[#FFFBEB] border border-[#D97706]/35 px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs text-[#92400E]">
          <span>
            Phát hiện <strong>{suspectedDuplicates.length} nhóm bản ghi nghi trùng</strong> trên dữ liệu sổ sách (hệ thống giữ nguyên để đối soát thủ công, không tự gộp hay xóa).
          </span>
          {currentUser.role === 'admin' && (
            <button
              type="button"
              onClick={() => setActiveTab('admin')}
              className="font-semibold text-[#232B78] hover:text-[#1577AA] underline cursor-pointer"
            >
              Xem báo cáo nghi trùng trong Quản trị
            </button>
          )}
        </div>
      )}

      {/* TAB 1: DANH MỤC HỢP ĐỒNG — Thẻ tóm tắt trên Mobile (md:hidden) + Bảng trên Desktop (hidden md:block), dùng chung paginatedContracts */}
      {subTab === 'contracts' && (
        <div className="bg-white rounded-xl border border-[#DCE2F2] overflow-hidden">
          {/* Chế độ thẻ tóm tắt trên màn hình nhỏ (P3.4) */}
          <div className="md:hidden divide-y divide-[#E6EBF7]">
            {contractRows.length === 0 ? (
              <p className="px-4 py-10 text-center text-sm text-[#475569]">
                Không tìm thấy hợp đồng khớp điều kiện lọc. Thử bỏ từ khóa hoặc đồng bộ lại Google Sheet.
              </p>
            ) : (
              paginatedContracts.items.map((row) => {
                const { contract } = row;
                const statusText =
                  row.status === 'completed'
                    ? 'Hoàn tất'
                    : row.status === 'overdue'
                      ? 'Quá hạn thu'
                      : row.status === 'missing_date'
                        ? 'Thiếu ngày dự báo'
                        : 'Đang theo dõi';
                const statusBadge =
                  row.status === 'completed'
                    ? 'bg-[#EDF7FD] text-[#1577AA] border-[#1577AA]/25'
                    : row.status === 'overdue'
                      ? 'bg-[#FEF2F2] text-[#B91C1C] border-[#DC2626]/30'
                      : row.status === 'missing_date'
                        ? 'bg-[#FEF6EE] text-[#7C3F12] border-[#DF8B42]'
                        : 'bg-[#F7F9FC] text-[#232B78] border-[#DCE2F2]';
                const isRemoved = !isActiveRecord(contract);

                return (
                  <div
                    key={contract.id}
                    className={`p-4 space-y-2.5 ${isRemoved ? 'bg-[#F9FAFB] opacity-80' : ''}`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-sm font-semibold text-[#232B78]">
                            {contract.code}
                          </span>
                          <span className={`px-2 py-0.5 rounded border text-[11px] font-semibold ${statusBadge}`}>
                            {statusText}
                          </span>
                        </div>
                        <p className="text-sm font-medium text-[#111827] mt-1">{contract.counterparty}</p>
                        <p className="text-xs text-[#475569] mt-0.5">
                          {entityShortName(contract.entityId)} ·{' '}
                          {contract.contractType === 'recurring' ? 'Tư vấn thường xuyên' : 'Theo dự án'} ·{' '}
                          {contract.installments.length} đợt
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setSelectedContractId(contract.id)}
                        className="min-h-[40px] px-3 py-1.5 rounded-[7px] border border-[#232B78]/25 bg-[#F7F9FC] hover:bg-[#232B78] hover:text-white text-xs font-semibold text-[#232B78] shrink-0 cursor-pointer"
                      >
                        Xem chi tiết
                      </button>
                    </div>

                    <div className="grid grid-cols-2 gap-2 text-xs font-mono tabular-nums">
                      <div className="p-2 rounded bg-[#F7F9FC]">
                        <span className="font-sans text-[11px] text-[#475569] block">Còn phải thu</span>
                        <span className="font-semibold text-[#111827]">{formatVND(row.totalRemaining)}</span>
                      </div>
                      <div className="p-2 rounded bg-[#F7F9FC]">
                        <span className="font-sans text-[11px] text-[#475569] block">Kỳ thu tiếp theo</span>
                        <span className="font-semibold text-[#232B78]">
                          {row.nextOpenDueDate ? formatDateVN(row.nextOpenDueDate) : 'Chưa có kỳ thu tiếp theo'}
                        </span>
                      </div>
                    </div>

                    {row.unmatchedWarnings.length > 0 && (
                      <p className="text-xs text-[#B91C1C]">
                        Sai mã đợt ({row.unmatchedWarnings.length} dòng)
                      </p>
                    )}
                    {isRemoved && (
                      <p className="text-xs font-medium text-[#7C3F12]">Đã gỡ khỏi nguồn Sheet</p>
                    )}
                  </div>
                );
              })
            )}
          </div>

          {/* Chế độ bảng chi tiết trên màn hình rộng (hidden md:block) */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-[#F7F9FC] border-b border-[#DCE2F2] text-xs text-[#334155]">
                  <th className="px-4 py-3 text-left font-medium sticky left-0 bg-[#F7F9FC] z-10">
                    Mã HĐ &amp; Pháp nhân
                  </th>
                  <th className="px-4 py-3 text-left font-medium">Khách hàng &amp; Loại</th>
                  <th className="px-4 py-3 text-left font-medium">Phụ trách &amp; Thời hạn</th>
                  <th className="px-4 py-3 text-right font-medium">Tổng theo lịch</th>
                  <th className="px-4 py-3 text-right font-medium">Đã thu</th>
                  <th className="px-4 py-3 text-right font-medium">Còn phải thu</th>
                  <th className="px-4 py-3 text-left font-medium">Trạng thái &amp; Kỳ thu tiếp theo</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E6EBF7]">
                {contractRows.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-10 text-center text-sm text-[#475569]">
                      Không tìm thấy hợp đồng khớp điều kiện lọc. Thử bỏ từ khóa hoặc đồng bộ lại Google Sheet.
                    </td>
                  </tr>
                ) : (
                  paginatedContracts.items.map((row) => {
                    const { contract } = row;
                    const statusText =
                      row.status === 'completed'
                        ? 'Hoàn tất'
                        : row.status === 'overdue'
                          ? 'Quá hạn thu'
                          : row.status === 'missing_date'
                            ? 'Thiếu ngày dự báo'
                            : 'Đang theo dõi';
                    const statusColor =
                      row.status === 'completed'
                        ? 'text-[#1577AA]'
                        : row.status === 'overdue'
                          ? 'text-[#B91C1C]'
                          : row.status === 'missing_date'
                            ? 'text-[#7C3F12]'
                            : 'text-[#232B78]';

                    const isRemoved = !isActiveRecord(contract);
                    return (
                      <tr
                        key={contract.id}
                        onClick={() => setSelectedContractId(contract.id)}
                        className={`hover:bg-[#EDF7FD]/45 cursor-pointer transition-colors ${isRemoved ? 'bg-[#F9FAFB] opacity-75' : ''}`}
                      >
                        <td className="px-4 py-3 align-top sticky left-0 bg-white/95">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedContractId(contract.id);
                            }}
                            aria-label={`Xem chi tiết hợp đồng ${contract.code} — ${contract.counterparty}`}
                            className="font-mono font-semibold text-[#232B78] hover:text-[#1577AA] hover:underline text-left cursor-pointer"
                          >
                            {contract.code}
                          </button>
                          <p className="text-xs text-[#475569] mt-0.5">{entityShortName(contract.entityId)}</p>
                          {isRemoved && (
                            <p className="text-[11px] font-medium text-[#7C3F12] mt-0.5">
                              Đã gỡ khỏi nguồn Sheet
                            </p>
                          )}
                        </td>
                        <td className="px-4 py-3 align-top max-w-xs">
                          <p className="font-medium text-[#111827] truncate">{contract.counterparty}</p>
                          <p className="text-xs text-[#475569] mt-0.5">
                            {contract.contractType === 'recurring' ? 'Tư vấn thường xuyên' : 'Theo dự án'}
                            {' · '}
                            {contract.installments.length} đợt
                          </p>
                        </td>
                        <td className="px-4 py-3 align-top text-xs text-[#475569]">
                          <p className="text-[#111827]">{contract.owner || 'Chưa gắn phụ trách'}</p>
                          <p className="mt-0.5">{contract.termLabel || contract.paymentTermsRule || '—'}</p>
                        </td>
                        <td className="px-4 py-3 align-top text-right font-mono tabular-nums text-[#232B78]">
                          {formatVND(contract.totalValue)}
                        </td>
                        <td className="px-4 py-3 align-top text-right font-mono tabular-nums text-[#1577AA]">
                          <p>{formatVND(row.totalDirectReceived)}</p>
                          {row.contractOverpayment > 0 && (
                            <p className="text-xs text-[#232B78]">Dư: +{formatVND(row.contractOverpayment, true)}</p>
                          )}
                        </td>
                        <td className="px-4 py-3 align-top text-right font-mono tabular-nums font-semibold text-[#111827]">
                          {formatVND(row.totalRemaining)}
                        </td>
                        <td className="px-4 py-3 align-top text-xs">
                          <p className={`font-semibold ${statusColor}`}>{statusText}</p>
                          <p className="text-[#475569] mt-0.5 font-mono tabular-nums">
                            {row.nextOpenDueDate ? `Hạn kế: ${formatDateVN(row.nextOpenDueDate)}` : 'Chưa có kỳ thu tiếp theo'}
                          </p>
                          {row.unmatchedWarnings.length > 0 && (
                            <p className="text-[#B91C1C] mt-0.5">
                              Sai mã đợt ({row.unmatchedWarnings.length} dòng)
                            </p>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
          <TablePagination
            page={paginatedContracts.page}
            pageSize={paginatedContracts.pageSize}
            totalItems={paginatedContracts.totalItems}
            totalPages={paginatedContracts.totalPages}
            startIndex={paginatedContracts.startIndex}
            endIndex={paginatedContracts.endIndex}
            onPageChange={setPage}
            onPageSizeChange={(size) => {
              setPageSize(size);
              setPage(1);
            }}
          />
        </div>
      )}

      {/* TAB 2: TIỀN THỰC NHẬN (PHÂN BỔ GIAO DỊCH N–N, CHỈ MỘT SỔ TIỀN THỰC) */}
      {subTab === 'receipts' && (
        <div className="space-y-6">
          {/* 4 chỉ số đối chiếu Tiền thực thu vs Phân bổ hợp đồng */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <div className="bg-white rounded-xl border border-[#DCE2F2] p-4">
              <p className="text-xs font-medium text-[#4B5563]">Tiền thực thu hoạt động</p>
              <p className="mt-1 text-xl font-semibold font-mono tabular-nums text-[#232B78]">
                {formatVND(scopedAllocationAnalysis.totalOperatingInflowCash, true)}
              </p>
              <p className="mt-1 text-[11px] text-[#6B7280]">
                Nguồn duy nhất từ sổ Giao dịch thu chi
              </p>
            </div>
            <div className="bg-white rounded-xl border border-[#DCE2F2] p-4">
              <p className="text-xs font-medium text-[#4B5563]">Đã phân bổ vào hợp đồng</p>
              <p className="mt-1 text-xl font-semibold font-mono tabular-nums text-[#1577AA]">
                {formatVND(scopedAllocationAnalysis.totalAppliedAllocatedCash, true)}
              </p>
              <p className="mt-1 text-[11px] text-[#6B7280]">
                {scopedAllocationAnalysis.appliedAllocations.length} dòng phân bổ hợp lệ
              </p>
            </div>
            <div className="bg-white rounded-xl border border-[#DCE2F2] p-4">
              <p className="text-xs font-medium text-[#4B5563]">Tiền thực chưa phân bổ</p>
              <p className="mt-1 text-xl font-semibold font-mono tabular-nums text-[#D97706]">
                {formatVND(scopedAllocationAnalysis.totalUnallocatedOperatingCash, true)}
              </p>
              <p className="mt-1 text-[11px] text-[#6B7280]">
                {scopedAllocationAnalysis.unallocatedOperatingTransactions.length} giao dịch còn số dư chưa gắn HĐ
              </p>
            </div>
            <div className="bg-white rounded-xl border border-[#DCE2F2] p-4">
              <p className="text-xs font-medium text-[#4B5563]">Chưa ghép / Phần vượt bị chặn</p>
              <p
                className={`mt-1 text-xl font-semibold font-mono tabular-nums ${
                  scopedAllocationAnalysis.totalUnmatchedDeclaredAmount +
                    scopedAllocationAnalysis.totalBlockedExcessAmount >
                  0
                    ? 'text-[#DC2626]'
                    : 'text-[#1577AA]'
                }`}
              >
                {formatVND(
                  scopedAllocationAnalysis.totalUnmatchedDeclaredAmount +
                    scopedAllocationAnalysis.totalBlockedExcessAmount,
                  true,
                )}
              </p>
              <p className="mt-1 text-[11px] text-[#6B7280]">
                {scopedAllocationAnalysis.unmatchedAllocations.length} dòng chưa ghép ·{' '}
                {scopedAllocationAnalysis.overAllocatedTransactions.length} GD vượt mức
              </p>
            </div>
          </div>

          {/* Danh sách cảnh báo vượt mức & khoản chưa ghép kèm gợi ý */}
          {(scopedAllocationAnalysis.overAllocatedTransactions.length > 0 ||
            scopedAllocationAnalysis.unmatchedAllocations.length > 0) && (
            <section className="bg-white rounded-xl border border-[#DC2626]/35 overflow-hidden">
              <div className="px-5 py-3.5 bg-[#FEF2F2] border-b border-[#DC2626]/25 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-[#991B1B]">
                    Danh sách cần ghép & Cảnh báo phân bổ vượt mức
                  </h2>
                  <p className="text-xs text-[#991B1B]/80 mt-0.5">
                    Khoản chưa ghép không cộng vào tiền thực/công nợ; phần vượt số tiền giao dịch gốc bị chặn tự động. Hãy cập nhật cột ID giao dịch hoặc Mã sao kê trên Google Sheet.
                  </p>
                </div>
              </div>

              <div className="divide-y divide-[#E6EBF7]">
                {scopedAllocationAnalysis.overAllocatedTransactions.map((summary) => (
                  <div key={`over-${summary.transaction.id}`} className="p-4 text-xs bg-[#FFFBFB]">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <p className="font-semibold text-[#DC2626]">
                          Phân bổ vượt mức giao dịch gốc:{' '}
                          <span className="font-mono text-[#232B78]">
                            {summary.transaction.statementCode || summary.transaction.knaRowId || summary.transaction.id}
                          </span>
                        </p>
                        <p className="text-[#4B5563] mt-0.5">
                          {entityShortName(summary.transaction.entityId)} · Ngày {formatDateVN(summary.transaction.date)} · {summary.transaction.description}
                        </p>
                      </div>
                      <div className="text-right font-mono tabular-nums">
                        <p className="text-[#232B78]">
                          Tiền gốc: <strong>{formatVND(summary.transaction.amount)}</strong>
                        </p>
                        <p className="text-[#DC2626] font-semibold">
                          Khai báo: {formatVND(summary.totalDeclaredAllocated)} · Chặn vượt: {formatVND(summary.blockedExcessAmount)}
                        </p>
                      </div>
                    </div>
                  </div>
                ))}

                {scopedAllocationAnalysis.unmatchedAllocations.map((item) => {
                  const meta = getAllocationStatusMeta(item.status);
                  return (
                    <div key={`unmatched-${item.allocation.id}`} className="p-4 text-xs space-y-2.5">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="space-y-0.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono font-semibold text-[#232B78]">
                              {item.allocation.contractCode || '(Chưa nhập mã HĐ)'}
                              {item.allocation.installmentCode ? ` · ${item.allocation.installmentCode}` : ''}
                            </span>
                            <span className="text-[#9CA3AF]">·</span>
                            <span className={`font-semibold ${meta.toneClass}`}>{meta.label}</span>
                          </div>
                          <p className="text-[#4B5563]">
                            {entityShortName(item.allocation.entityId)}
                            {item.allocation.receiptDate ? ` · Ngày ${formatDateVN(item.allocation.receiptDate)}` : ''}
                            {item.allocation.statementCode ? ` · Mã SK: ${item.allocation.statementCode}` : ''}
                            {item.allocation.linkedTransactionId ? ` · ID GD: ${item.allocation.linkedTransactionId}` : ''}
                            {item.allocation.knaRowId ? ` · ${item.allocation.knaRowId}` : ''}
                          </p>
                          {item.reasonMessage && (
                            <p className="text-[#991B1B]">{item.reasonMessage}</p>
                          )}
                        </div>
                        <div className="text-right font-mono tabular-nums shrink-0">
                          <p className="font-semibold text-[#232B78]">{formatVND(item.allocation.allocatedAmount)}</p>
                          <p className="text-[11px] text-[#6B7280]">Chưa tính vào công nợ</p>
                        </div>
                      </div>

                      {item.suggestions.length > 0 && (
                        <div className="rounded-lg bg-[#F7F9FC] border border-[#DCE2F2] p-3 space-y-1.5">
                          <p className="font-semibold text-[#232B78]">
                            Gợi ý giao dịch thu phù hợp trên sổ Giao dịch thu chi:
                          </p>
                          {item.suggestions.map((sug) => (
                            <div
                              key={sug.transactionId}
                              className="flex flex-wrap items-center justify-between gap-2 py-1 border-t border-[#E6EBF7] first:border-t-0"
                            >
                              <div className="min-w-0">
                                <span className="font-mono font-semibold text-[#1577AA]">
                                  {sug.statementCode || sug.knaRowId || sug.transactionId}
                                </span>
                                {sug.knaRowId && sug.statementCode && (
                                  <span className="ml-1.5 font-mono text-[#6B7280]">({sug.knaRowId})</span>
                                )}
                                <span className="mx-1.5 text-[#9CA3AF]">·</span>
                                <span className="font-mono text-[#4B5563]">{formatDateVN(sug.date)}</span>
                                <span className="mx-1.5 text-[#9CA3AF]">·</span>
                                <span className="text-[#111827]">{sug.description}</span>
                                <span className="block text-[11px] text-[#1577AA]">{sug.matchReason}</span>
                              </div>
                              <div className="text-right font-mono tabular-nums shrink-0">
                                <p className="font-semibold text-[#232B78]">
                                  Còn trống: {formatVND(sug.remainingUnallocated, true)}
                                </p>
                                <p className="text-[11px] text-[#6B7280]">
                                  Tổng GD: {formatVND(sug.amount, true)}
                                </p>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* Bảng toàn bộ dòng phân bổ Tiền thực nhận */}
          <div className="bg-white rounded-xl border border-[#DCE2F2] overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[#E6EBF7] flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-[#232B78]">
                  Bảng phân bổ Tiền thực nhận vào Hợp đồng & Đợt thu ({filteredResolvedAllocations.length})
                </h2>
                <p className="text-xs text-[#6B7280] mt-0.5">
                  Liên kết N–N tới Giao dịch thu chi: 1 giao dịch có thể phân bổ nhiều đợt, 1 đợt có thể nhận nhiều giao dịch mà không nhân đôi tiền thực.
                </p>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="bg-[#F7F9FC] border-b border-[#DCE2F2] text-xs text-[#4B5563]">
                    <th className="px-4 py-3 text-left font-medium">Ngày & Giao dịch gốc</th>
                    <th className="px-4 py-3 text-left font-medium">Pháp nhân & Hợp đồng</th>
                    <th className="px-4 py-3 text-left font-medium">Mã đợt & Lệch ngày</th>
                    <th className="px-4 py-3 text-right font-medium">Ghi nhận / Khai báo</th>
                    <th className="px-4 py-3 text-left font-medium">Trạng thái đối chiếu</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E6EBF7]">
                  {filteredResolvedAllocations.length === 0 && removedReceiptAllocations.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-4 py-10 text-center text-sm text-[#6B7280]">
                        Chưa có dòng Tiền thực nhận khớp bộ lọc.
                      </td>
                    </tr>
                  ) : (
                    <>
                      {paginatedReceipts.items.map((r) => {
                        const meta = getAllocationStatusMeta(r.status);
                        return (
                          <tr key={r.allocation.id} className="hover:bg-[#EDF7FD]/45 transition-colors">
                            <td className="px-4 py-3 align-top font-mono tabular-nums text-xs text-[#232B78]">
                              <p className="font-semibold">{formatDateVN(r.effectiveDate)}</p>
                              <p className="text-[#4B5563] mt-0.5">
                                {r.matchedTransaction?.statementCode ||
                                  r.allocation.statementCode ||
                                  r.allocation.linkedTransactionId ||
                                  'Chưa gắn mã'}
                              </p>
                              {r.matchedTransaction?.knaRowId && (
                                <p className="text-[11px] text-[#6B7280]">
                                  GD: {r.matchedTransaction.knaRowId}
                                </p>
                              )}
                            </td>
                            <td className="px-4 py-3 align-top">
                              <p className="font-mono font-semibold text-[#232B78]">
                                {r.allocation.contractCode || '—'}
                              </p>
                              <p className="text-xs text-[#111827] mt-0.5">
                                {r.matchedContract?.counterparty || 'Chưa khớp hợp đồng'}
                              </p>
                              <p className="text-[11px] text-[#6B7280]">
                                {entityShortName(r.allocation.entityId)}
                                {r.allocation.knaRowId ? ` · ${r.allocation.knaRowId}` : ''}
                              </p>
                            </td>
                            <td className="px-4 py-3 align-top text-xs">
                              <p className="font-mono font-semibold text-[#232B78]">
                                {r.allocation.installmentCode || 'Chưa gắn đợt'}
                              </p>
                              <p className="font-mono tabular-nums text-[#6B7280] mt-0.5">
                                Dự báo: {formatDateVN(r.expectedDueDate)}
                              </p>
                              <p className="font-mono tabular-nums font-semibold mt-0.5">
                                {r.delayDays === null ? (
                                  <span className="text-[#6B7280]">—</span>
                                ) : r.delayDays > 0 ? (
                                  <span className={r.delayDays > 7 ? 'text-[#DC2626]' : 'text-[#D97706]'}>
                                    +{r.delayDays} ngày (trễ)
                                  </span>
                                ) : (
                                  <span className="text-[#1577AA]">
                                    {r.delayDays === 0 ? 'Đúng hạn' : `${r.delayDays} ngày (sớm)`}
                                  </span>
                                )}
                              </p>
                            </td>
                            <td className="px-4 py-3 align-top text-right font-mono tabular-nums">
                              <p
                                className={`font-semibold ${
                                  r.appliedAmount > 0 ? 'text-[#1577AA]' : 'text-[#6B7280]'
                                }`}
                              >
                                {formatVND(r.appliedAmount)}
                              </p>
                              {r.appliedAmount !== r.allocation.allocatedAmount && (
                                <p className="text-xs text-[#4B5563] mt-0.5">
                                  Khai báo: {formatVND(r.allocation.allocatedAmount)}
                                </p>
                              )}
                              {r.blockedExcessAmount > 0 && (
                                <p className="text-[11px] font-semibold text-[#DC2626] mt-0.5">
                                  Chặn vượt: {formatVND(r.blockedExcessAmount)}
                                </p>
                              )}
                            </td>
                            <td className="px-4 py-3 align-top text-xs max-w-xs">
                              <p className={`font-semibold ${meta.toneClass}`}>{meta.label}</p>
                              {r.reasonMessage && (
                                <p className="text-[#4B5563] mt-0.5 leading-snug">{r.reasonMessage}</p>
                              )}
                              {!r.reasonMessage && r.matchedBy && (
                                <p className="text-[#6B7280] mt-0.5">
                                  Ghép theo:{' '}
                                  {r.matchedBy === 'statement_code'
                                    ? 'Mã sao kê'
                                    : r.matchedBy === 'kna_row_id'
                                      ? 'KNA_ROW_ID giao dịch'
                                      : 'ID giao dịch'}
                                </p>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                      {removedReceiptAllocations.map((alloc) => (
                        <tr key={alloc.id} className="bg-[#F9FAFB] opacity-75 text-xs">
                          <td className="px-4 py-3 font-mono tabular-nums text-[#6B7280]">
                            <p>{formatDateVN(alloc.receiptDate)}</p>
                            <p>{alloc.statementCode || alloc.linkedTransactionId || '—'}</p>
                          </td>
                          <td className="px-4 py-3">
                            <p className="font-mono font-semibold text-[#4B5563]">{alloc.contractCode || '—'}</p>
                            <p className="text-[11px] text-[#6B7280]">
                              {entityShortName(alloc.entityId)}
                              {alloc.knaRowId ? ` · ${alloc.knaRowId}` : ''}
                            </p>
                          </td>
                          <td className="px-4 py-3 font-mono text-[#6B7280]">
                            {alloc.installmentCode || '—'}
                          </td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums text-[#6B7280]">
                            {formatVND(alloc.allocatedAmount)}
                          </td>
                          <td className="px-4 py-3 font-medium text-[#92400E]">
                            Đã gỡ khỏi nguồn Sheet (vô hiệu)
                          </td>
                        </tr>
                      ))}
                    </>
                  )}
                </tbody>
              </table>
            </div>
            <TablePagination
              page={paginatedReceipts.page}
              pageSize={paginatedReceipts.pageSize}
              totalItems={paginatedReceipts.totalItems}
              totalPages={paginatedReceipts.totalPages}
              startIndex={paginatedReceipts.startIndex}
              endIndex={paginatedReceipts.endIndex}
              onPageChange={setPage}
              onPageSizeChange={(size) => {
                setPageSize(size);
                setPage(1);
              }}
            />
          </div>

          {/* Danh sách Tiền thực thu hoạt động chưa phân bổ vào hợp đồng */}
          <section className="bg-white rounded-xl border border-[#DCE2F2] overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[#E6EBF7] flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-[#232B78]">
                  Tiền thực thu hoạt động chưa phân bổ vào hợp đồng ({scopedAllocationAnalysis.unallocatedOperatingTransactions.length})
                </h2>
                <p className="text-xs text-[#6B7280] mt-0.5">
                  Các giao dịch thực thu trên sổ Giao dịch thu chi chưa có dòng phân bổ tương ứng (hoặc mới phân bổ một phần) trên tab Tiền thực nhận.
                </p>
              </div>
              <span className="font-mono tabular-nums text-xs font-semibold text-[#D97706]">
                Tổng chưa phân bổ: {formatVND(scopedAllocationAnalysis.totalUnallocatedOperatingCash)}
              </span>
            </div>
            {scopedAllocationAnalysis.unallocatedOperatingTransactions.length === 0 ? (
              <p className="px-5 py-6 text-xs text-[#1577AA]">
                Toàn bộ giao dịch thực thu hoạt động đã được phân bổ đầy đủ vào hợp đồng.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="bg-[#F7F9FC] border-b border-[#DCE2F2] text-[#4B5563]">
                      <th className="px-4 py-2.5 text-left font-medium">Ngày & Mã sao kê / ID</th>
                      <th className="px-4 py-2.5 text-left font-medium">Pháp nhân · TK</th>
                      <th className="px-4 py-2.5 text-left font-medium">Diễn giải sao kê</th>
                      <th className="px-4 py-2.5 text-right font-medium">Số tiền gốc</th>
                      <th className="px-4 py-2.5 text-right font-medium">Đã phân bổ</th>
                      <th className="px-4 py-2.5 text-right font-medium">Chưa phân bổ</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E6EBF7]">
                    {scopedAllocationAnalysis.unallocatedOperatingTransactions.map((s) => {
                      const matchesSearch =
                        Boolean(queryNorm) &&
                        `${s.transaction.id} ${s.transaction.statementCode || ''} ${s.transaction.knaRowId || ''} ${s.transaction.description}`
                          .toLowerCase()
                          .includes(queryNorm);
                      return (
                      <tr
                        key={s.transaction.id}
                        className={matchesSearch ? 'bg-[#FEF6EE] ring-1 ring-inset ring-[#DF8B42]/50' : 'hover:bg-[#F7F9FC]'}
                      >
                        <td className="px-4 py-2.5 font-mono tabular-nums text-[#232B78]">
                          <p>{formatDateVN(s.transaction.date)}</p>
                          <p className="text-[#1577AA] font-semibold">
                            {s.transaction.statementCode || '—'}
                          </p>
                          {s.transaction.knaRowId && (
                            <p className="text-[11px] text-[#6B7280]">{s.transaction.knaRowId}</p>
                          )}
                        </td>
                        <td className="px-4 py-2.5">
                          <p className="font-medium text-[#111827]">{entityShortName(s.transaction.entityId)}</p>
                          <p className="font-mono text-[#6B7280]">{s.transaction.accountCode}</p>
                        </td>
                        <td className="px-4 py-2.5 text-[#111827] max-w-md">{s.transaction.description}</td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums text-[#232B78]">
                          {formatVND(s.transaction.amount)}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums text-[#1577AA]">
                          {formatVND(s.totalAppliedAllocated)}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums font-semibold text-[#D97706]">
                          {formatVND(s.unallocatedAmount)}
                        </td>
                      </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}

      {/* TAB 3: CHI PHÍ (CHUẨN CỘT B..Y) */}
      {subTab === 'expenses' && (
        <div className="bg-white rounded-xl border border-[#DCE2F2] overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-[#F7F9FC] border-b border-[#DCE2F2] text-xs text-[#4B5563]">
                  <th className="px-4 py-3 text-left font-medium">Mã khoản chi &amp; Nhóm</th>
                  <th className="px-4 py-3 text-left font-medium">Nội dung &amp; Nhà cung cấp</th>
                  <th className="px-4 py-3 text-left font-medium">Kế hoạch · Hành vi chi phí</th>
                  <th className="px-4 py-3 text-right font-medium">Dự kiến / Thực tế phát sinh</th>
                  <th className="px-4 py-3 text-right font-medium">Đã thanh toán</th>
                  <th className="px-4 py-3 text-right font-medium">Còn phải thanh toán</th>
                  <th className="px-4 py-3 text-left font-medium">Hạn thanh toán</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E6EBF7]">
                {expenseRows.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-10 text-center text-sm text-[#6B7280]">
                      Không có khoản chi khớp điều kiện tìm kiếm.
                    </td>
                  </tr>
                ) : (
                  paginatedExpenses.items.map(({ expense, metrics }) => {
                    const isRemoved = !isActiveRecord(expense);
                    return (
                    <tr
                      key={expense.id}
                      onClick={() => setSelectedExpense(expense)}
                      className={`hover:bg-[#EDF7FD]/45 cursor-pointer transition-colors ${isRemoved ? 'bg-[#F9FAFB] opacity-75' : ''}`}
                    >
                      <td className="px-4 py-3 align-top">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedExpense(expense);
                          }}
                          aria-label={`Xem chi tiết khoản chi ${expense.code} — ${expense.vendor}`}
                          className="font-mono font-semibold text-[#232B78] hover:text-[#1577AA] hover:underline text-left cursor-pointer"
                        >
                          {expense.code}
                        </button>
                        <p className="text-xs text-[#475569] mt-0.5">
                          {entityShortName(expense.entityId)}
                          {expense.recurringGroupCode ? ` · ${expense.recurringGroupCode}` : ''}
                        </p>
                        {isRemoved && (
                          <p className="text-[11px] font-medium text-[#7C3F12] mt-0.5">
                            Đã gỡ khỏi nguồn Sheet
                          </p>
                        )}
                      </td>
                      <td className="px-4 py-3 align-top max-w-xs">
                        <p className="font-medium text-[#111827] truncate">{expense.vendor}</p>
                        <p className="text-xs text-[#4B5563] truncate mt-0.5">{expense.description}</p>
                      </td>
                      <td className="px-4 py-3 align-top text-xs">
                        <p className={expense.planType === 'unplanned' ? 'font-semibold text-[#DC2626]' : 'text-[#1577AA] font-medium'}>
                          {expense.planType === 'unplanned' ? 'Ngoài kế hoạch' : 'Trong kế hoạch'}
                        </p>
                        <p className="text-[#6B7280] mt-0.5">
                          {expense.recurrenceType === 'recurring'
                            ? `Định kỳ (${expense.recurrenceCycle || 'Hằng tháng'})`
                            : 'Một lần'}
                          {' · '}
                          {expense.costBehavior === 'fixed' ? 'Cố định' : 'Biến đổi'}
                        </p>
                      </td>
                      <td className="px-4 py-3 align-top text-right font-mono tabular-nums">
                        <p className="text-[#232B78]">{formatVND(metrics.effectiveObligation)}</p>
                        {metrics.variance !== 0 && (
                          <p className={`text-xs ${metrics.variance > 0 ? 'text-[#DC2626]' : 'text-[#1577AA]'}`}>
                            X: {metrics.variance > 0 ? '+' : ''}
                            {formatVND(metrics.variance, true)}
                          </p>
                        )}
                      </td>
                      <td className="px-4 py-3 align-top text-right font-mono tabular-nums text-[#1577AA]">
                        {formatVND(expense.actualPaidAmount)}
                      </td>
                      <td className="px-4 py-3 align-top text-right font-mono tabular-nums font-semibold text-[#111827]">
                        {formatVND(metrics.remainingExpected)}
                      </td>
                      <td className="px-4 py-3 align-top text-xs font-mono tabular-nums">
                        <p className={metrics.isOverdue ? 'text-[#DC2626] font-semibold' : 'text-[#4B5563]'}>
                          {formatDateVN(expense.dueDate)}
                        </p>
                        {metrics.isOverdue && <p className="text-[#DC2626] font-sans">Quá hạn chi</p>}
                      </td>
                    </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
          <TablePagination
            page={paginatedExpenses.page}
            pageSize={paginatedExpenses.pageSize}
            totalItems={paginatedExpenses.totalItems}
            totalPages={paginatedExpenses.totalPages}
            startIndex={paginatedExpenses.startIndex}
            endIndex={paginatedExpenses.endIndex}
            onPageChange={setPage}
            onPageSizeChange={(size) => {
              setPageSize(size);
              setPage(1);
            }}
          />
        </div>
      )}

      {/* TAB 4: GIAO DỊCH & ĐỐI CHIẾU THEO THÁNG */}
      {subTab === 'reconciliation' && (
        <div className="space-y-6">
          {/* 1. Bảng tổng hợp đối chiếu 12 tháng — Tách nhất quán nội bộ & Đối chiếu sao kê NH */}
          <div className="bg-white rounded-xl border border-[#DCE2F2] overflow-hidden">
            <div className="px-5 py-4 border-b border-[#E6EBF7] flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-[#232B78]">
                  Bảng đối chiếu Thu – Chi & Sao kê ngân hàng theo tháng ({selectedYear})
                </h2>
                <p className="text-xs text-[#6B7280] mt-0.5">
                  Tách riêng Kiểm tra nhất quán nội bộ khỏi Đối chiếu sao kê NH (Đầu + Thu − Chi = Cuối NH). Nhấp vào một tháng để xem chi tiết từng tài khoản và nhập số dư sao kê.
                </p>
              </div>
              <div className="flex items-center gap-1 p-1 bg-[#EEF1F9] rounded-lg">
                {[2025, 2026, 2027].map((y) => (
                  <button
                    key={y}
                    type="button"
                    onClick={() => {
                      setSelectedYear(y);
                      setEditingCheckpointAccountId(null);
                    }}
                    className={`px-3 py-1 text-xs font-mono font-medium rounded-md cursor-pointer ${
                      selectedYear === y ? 'bg-white text-[#232B78] shadow-sm' : 'text-[#4B5563]'
                    }`}
                  >
                    {y}
                  </button>
                ))}
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-[#F7F9FC] border-b border-[#DCE2F2] text-[#4B5563]">
                    <th className="px-4 py-2.5 text-left font-medium">Tháng</th>
                    <th className="px-3 py-2.5 text-right font-medium">Thu hoạt động</th>
                    <th className="px-3 py-2.5 text-right font-medium">Chi hoạt động</th>
                    <th className="px-3 py-2.5 text-right font-medium">Dòng tiền khác</th>
                    <th className="px-3 py-2.5 text-right font-medium">Chuyển nội bộ</th>
                    <th className="px-3 py-2.5 text-right font-medium">Biến động thuần</th>
                    <th className="px-3 py-2.5 text-left font-medium">Nhất quán nội bộ</th>
                    <th className="px-4 py-2.5 text-left font-medium">Đối chiếu sao kê NH</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E6EBF7] font-mono tabular-nums">
                  {monthlyRows.map((m) => {
                    const isSelected = m.monthKey === effectiveSelectedMonthKey;
                    const internalExceptionTotal =
                      m.crossPeriodInternalNet + m.unmatchedInternalNet;
                    return (
                      <tr
                        key={m.monthKey}
                        onClick={() => {
                          setSelectedMonthKey(m.monthKey);
                          setEditingCheckpointAccountId(null);
                        }}
                        className={`cursor-pointer transition-colors ${
                          isSelected ? 'bg-[#EDF7FD]' : 'hover:bg-[#F7F9FC]'
                        }`}
                      >
                        <td className="px-4 py-2.5 font-sans">
                          <span className="font-semibold text-[#232B78]">
                            Tháng {m.monthIndex}/{selectedYear}
                          </span>
                          {m.transactionCount > 0 && (
                            <span className="block text-[11px] font-mono text-[#6B7280]">
                              {m.transactionCount} GD
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-right text-[#1577AA]">
                          {m.operatingIn > 0 ? formatVND(m.operatingIn, true) : '—'}
                        </td>
                        <td className="px-3 py-2.5 text-right text-[#DC2626]">
                          {m.operatingOut > 0 ? formatVND(m.operatingOut, true) : '—'}
                        </td>
                        <td className="px-3 py-2.5 text-right text-[#232B78]">
                          {m.otherIn > 0 || m.otherOut > 0
                            ? `+${formatVND(m.otherIn, true)} / -${formatVND(m.otherOut, true)}`
                            : '—'}
                        </td>
                        <td className="px-3 py-2.5 text-right text-[#4B5563]">
                          {m.matchedInternalEliminatedVolume === 0 &&
                          internalExceptionTotal === 0 &&
                          m.unverifiedInternalInflowExcluded === 0 ? (
                            '—'
                          ) : (
                            <div className="space-y-0.5">
                              {m.matchedInternalEliminatedVolume > 0 && (
                                <p className="text-[#1577AA]">
                                  Loại trừ: {formatVND(m.matchedInternalEliminatedVolume, true)}
                                </p>
                              )}
                              {internalExceptionTotal !== 0 && (
                                <p className="text-[#D97706] font-semibold">
                                  Ngoại lệ: {internalExceptionTotal > 0 ? '+' : ''}
                                  {formatVND(internalExceptionTotal, true)}
                                </p>
                              )}
                              {m.unverifiedInternalInflowExcluded > 0 && (
                                <p className="text-[#DC2626]">
                                  Loại thu chưa CT: {formatVND(m.unverifiedInternalInflowExcluded, true)}
                                </p>
                              )}
                            </div>
                          )}
                        </td>
                        <td
                          className={`px-3 py-2.5 text-right font-semibold ${
                            m.netFlow === 0
                              ? 'text-[#6B7280]'
                              : m.netFlow > 0
                                ? 'text-[#232B78]'
                                : 'text-[#DC2626]'
                          }`}
                        >
                          {m.netFlow === 0 ? '—' : formatVND(m.netFlow, true)}
                        </td>
                        <td className="px-3 py-2.5 font-sans">
                          {m.internalConsistencyStatus === 'no_data' ? (
                            <span className="text-[#6B7280]">Chưa có dữ liệu</span>
                          ) : m.internalConsistencyStatus === 'ok' ? (
                            <span className="font-semibold text-[#1577AA]">Nhất quán</span>
                          ) : (
                            <div>
                              <span className="font-semibold text-[#D97706]">Cần rà soát</span>
                              <span className="block text-[11px] text-[#4B5563]">
                                {[
                                  m.unconfirmedCount > 0
                                    ? `${m.unconfirmedCount} chưa XN (${formatVND(m.unconfirmedGrossVolume, true)})`
                                    : null,
                                  m.missingStatementCodeCount > 0
                                    ? `${m.missingStatementCodeCount} thiếu mã SK`
                                    : null,
                                  m.transferExceptionCount > 0
                                    ? `${m.transferExceptionCount} ngoại lệ CNB`
                                    : null,
                                ]
                                  .filter(Boolean)
                                  .join(' · ')}
                              </span>
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-2.5 font-sans">
                          <span
                            className={`font-semibold ${getReconciliationStatusTone(
                              m.reconciliationStatus,
                            )}`}
                          >
                            {m.reconciliationStatusLabel}
                          </span>
                          {m.reconciliationStatus !== 'no_data' && (
                            <span className="block text-[11px] font-mono text-[#6B7280]">
                              {m.accountsReconciledCount}/{Math.max(m.accountsActiveInMonthCount, m.accountsWithCheckpointCount)} TK khớp
                              {m.totalAbsoluteBankVariance > 0
                                ? ` · Lệch ${formatVND(m.totalAbsoluteBankVariance, true)}`
                                : ''}
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* 2. Đối chiếu chi tiết theo từng tài khoản ngân hàng (Đầu + Thu − Chi = Cuối sao kê NH) */}
          {selectedMonthRow && (
            <section className="bg-white rounded-xl border border-[#DCE2F2] overflow-hidden">
              <div className="px-5 py-4 border-b border-[#E6EBF7] flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-[#232B78]">
                    Đối chiếu theo từng tài khoản — Tháng {selectedMonthRow.monthIndex}/{selectedYear}
                  </h3>
                  <p className="text-xs text-[#4B5563] mt-0.5">
                    Công thức chuẩn: <strong>Số dư đầu + Tổng Thu − Tổng Chi = Số dư cuối theo sao kê ngân hàng</strong>. Không dùng tổng chênh lệch bằng 0 làm bằng chứng khớp.
                  </p>
                </div>
                <div className="text-xs text-right space-y-0.5">
                  <p className={`font-semibold ${getReconciliationStatusTone(selectedMonthRow.reconciliationStatus)}`}>
                    Kết luận tháng: {selectedMonthRow.reconciliationStatusLabel}
                  </p>
                  <p className="text-[#6B7280] max-w-md">{selectedMonthRow.bankReconciliationReason}</p>
                  <p className="text-[#6B7280] max-w-md">{selectedMonthRow.internalConsistencyReason}</p>
                </div>
              </div>

              {selectedMonthRow.accountReconciliations.length === 0 ? (
                <p className="px-5 py-6 text-xs text-[#6B7280]">
                  Chưa có tài khoản ngân hàng nào trong phạm vi lọc hiện tại.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="bg-[#F7F9FC] border-b border-[#DCE2F2] text-[#4B5563]">
                        <th className="px-4 py-2.5 text-left font-medium">Tài khoản · Pháp nhân</th>
                        <th className="px-3 py-2.5 text-right font-medium">Số dư đầu kỳ</th>
                        <th className="px-3 py-2.5 text-right font-medium">Thu trong kỳ</th>
                        <th className="px-3 py-2.5 text-right font-medium">Chi trong kỳ</th>
                        <th className="px-3 py-2.5 text-right font-medium">Cuối sổ sách</th>
                        <th className="px-3 py-2.5 text-right font-medium">Cuối sao kê NH</th>
                        <th className="px-3 py-2.5 text-right font-medium">Chênh lệch</th>
                        <th className="px-4 py-2.5 text-left font-medium">Trạng thái & Sao kê</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E6EBF7] font-mono tabular-nums">
                      {selectedMonthRow.accountReconciliations.map((acc) => {
                        const isEditing = editingCheckpointAccountId === acc.accountId;
                        return (
                          <React.Fragment key={acc.accountId}>
                            <tr className="hover:bg-[#F7F9FC]">
                              <td className="px-4 py-2.5 font-sans">
                                <p className="font-semibold text-[#232B78] font-mono">
                                  {acc.accountCode}
                                </p>
                                <p className="text-[11px] text-[#6B7280]">
                                  {entityShortName(acc.entityId)} · {acc.bankName}
                                </p>
                              </td>
                              <td className="px-3 py-2.5 text-right text-[#4B5563]">
                                <p>{formatVND(acc.openingBalance, true)}</p>
                                <p className="text-[10px] font-sans text-[#6B7280]">{acc.openingBasisNote}</p>
                              </td>
                              <td className="px-3 py-2.5 text-right text-[#1577AA]">
                                {acc.totalInflow > 0 ? `+${formatVND(acc.totalInflow, true)}` : '—'}
                              </td>
                              <td className="px-3 py-2.5 text-right text-[#DC2626]">
                                {acc.totalOutflow > 0 ? `-${formatVND(acc.totalOutflow, true)}` : '—'}
                              </td>
                              <td className="px-3 py-2.5 text-right font-semibold text-[#232B78]">
                                {formatVND(acc.ledgerClosingBalance, true)}
                              </td>
                              <td className="px-3 py-2.5 text-right">
                                {acc.bankClosingBalance !== null ? (
                                  <div>
                                    <p className="font-semibold text-[#232B78]">
                                      {formatVND(acc.bankClosingBalance, true)}
                                    </p>
                                    {acc.checkpoint && (
                                      <p className="text-[10px] font-sans text-[#6B7280]">
                                        {acc.checkpoint.sourceLabel} ({formatDateVN(acc.checkpoint.statementDate)})
                                      </p>
                                    )}
                                  </div>
                                ) : (
                                  <span className="font-sans text-[#D97706]">Chưa nhập sao kê</span>
                                )}
                              </td>
                              <td
                                className={`px-3 py-2.5 text-right font-semibold ${
                                  acc.bankVariance === null
                                    ? 'text-[#6B7280]'
                                    : acc.bankVariance === 0
                                      ? 'text-[#1577AA]'
                                      : 'text-[#DC2626]'
                                }`}
                              >
                                {acc.bankVariance === null
                                  ? '—'
                                  : acc.bankVariance === 0
                                    ? '0 ₫'
                                    : `${acc.bankVariance > 0 ? '+' : ''}${formatVND(acc.bankVariance, true)}`}
                              </td>
                              <td className="px-4 py-2.5 font-sans">
                                <p className={`font-semibold ${getReconciliationStatusTone(acc.status)}`}>
                                  {acc.statusLabel}
                                </p>
                                <p className="text-[11px] text-[#4B5563] max-w-xs">{acc.statusReason}</p>
                                <div className="mt-1.5 flex items-center gap-3">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      isEditing
                                        ? setEditingCheckpointAccountId(null)
                                        : openCheckpointEditor(acc)
                                    }
                                    className="text-[11px] font-medium text-[#1577AA] hover:text-[#1577AA] cursor-pointer"
                                  >
                                    {isEditing
                                      ? 'Đóng biểu mẫu'
                                      : acc.checkpoint
                                        ? 'Cập nhật sao kê NH'
                                        : 'Nhập số dư sao kê NH'}
                                  </button>
                                  {acc.checkpoint && currentUser.role === 'admin' && (
                                    <button
                                      type="button"
                                      onClick={() => removeBankStatementCheckpoint(acc.checkpoint!.id)}
                                      className="text-[11px] font-medium text-[#DC2626] hover:underline cursor-pointer"
                                    >
                                      Xóa mốc
                                    </button>
                                  )}
                                </div>
                              </td>
                            </tr>
                            {isEditing && (
                              <tr className="bg-[#F7F9FC]">
                                <td colSpan={8} className="px-5 py-4 font-sans">
                                  <form
                                    onSubmit={(e) => handleSaveCheckpoint(e, acc)}
                                    className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end"
                                  >
                                    <div>
                                      <label className="block text-[11px] font-medium text-[#374151] mb-1">
                                        Số dư cuối kỳ trên sao kê NH (VND)
                                      </label>
                                      <input
                                        type="text"
                                        required
                                        value={cpBalanceInput}
                                        onChange={(e) => setCpBalanceInput(e.target.value)}
                                        className="w-full px-2.5 py-1.5 bg-white border border-[#DCE2F2] rounded-[7px] font-mono text-xs focus:outline-none focus:border-[#1D95D1]"
                                      />
                                    </div>
                                    <div>
                                      <label className="block text-[11px] font-medium text-[#374151] mb-1">
                                        Ngày chốt sao kê (YYYY-MM-DD)
                                      </label>
                                      <input
                                        type="text"
                                        required
                                        value={cpDateInput}
                                        onChange={(e) => setCpDateInput(e.target.value)}
                                        className="w-full px-2.5 py-1.5 bg-white border border-[#DCE2F2] rounded-[7px] font-mono text-xs focus:outline-none focus:border-[#1D95D1]"
                                      />
                                    </div>
                                    <div>
                                      <label className="block text-[11px] font-medium text-[#374151] mb-1">
                                        Nguồn sao kê ngân hàng
                                      </label>
                                      <input
                                        type="text"
                                        required
                                        value={cpSourceLabelInput}
                                        onChange={(e) => setCpSourceLabelInput(e.target.value)}
                                        placeholder="VD: Sao kê Vietcombank T12/2026"
                                        className="w-full px-2.5 py-1.5 bg-white border border-[#DCE2F2] rounded-[7px] text-xs focus:outline-none focus:border-[#1D95D1]"
                                      />
                                    </div>
                                    <div>
                                      <label className="block text-[11px] font-medium text-[#374151] mb-1">
                                        Mã tham chiếu sao kê (tùy chọn)
                                      </label>
                                      <input
                                        type="text"
                                        value={cpSourceRefInput}
                                        onChange={(e) => setCpSourceRefInput(e.target.value)}
                                        placeholder="VD: SK-VCB-202612"
                                        className="w-full px-2.5 py-1.5 bg-white border border-[#DCE2F2] rounded-[7px] font-mono text-xs focus:outline-none focus:border-[#1D95D1]"
                                      />
                                    </div>
                                    <div className="flex items-center gap-2">
                                      <button
                                        type="submit"
                                        disabled={cpSaving}
                                        className="px-3.5 py-1.5 rounded-[7px] bg-[#232B78] hover:bg-[#2D3791] text-white text-xs font-medium disabled:opacity-60 cursor-pointer"
                                      >
                                        {cpSaving ? 'Đang lưu...' : 'Lưu mốc sao kê'}
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setEditingCheckpointAccountId(null)}
                                        className="px-3 py-1.5 rounded-[7px] border border-[#DCE2F2] bg-white text-xs text-[#4B5563] cursor-pointer"
                                      >
                                        Hủy
                                      </button>
                                    </div>
                                    {cpError && (
                                      <p className="sm:col-span-2 lg:col-span-5 text-xs text-[#DC2626] font-medium">
                                        {cpError}
                                      </p>
                                    )}
                                  </form>
                                </td>
                              </tr>
                            )}
                          </React.Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          )}

          {/* 3. Kiểm tra ghép cặp Chuyển nội bộ — Dùng cùng quy tắc thống nhất trên mọi báo cáo */}
          <section className="bg-white rounded-xl border border-[#DCE2F2] p-5">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-[#232B78]">
                  Kiểm tra ghép cặp Chuyển nội bộ ({transferGroups.length} nhóm)
                </h3>
                <p className="text-xs text-[#6B7280] mt-0.5">
                  Chỉ các cặp đủ 2 vế, khớp tiền, đủ chứng từ (xác nhận kế toán + có mã sao kê) và cùng kỳ mới được loại trừ khỏi dòng tiền hợp nhất. Vế thu chưa có chứng từ KHÔNG được cộng vào số dư tiền theo sổ.
                </p>
              </div>
            </div>
            {transferGroups.length === 0 ? (
              <p className="mt-3 text-xs text-[#6B7280]">Chưa có giao dịch chuyển nội bộ nào trong sổ.</p>
            ) : (
              <div className="mt-3 divide-y divide-[#E6EBF7]">
                {transferGroups.map((g) => (
                  <div
                    key={g.groupCode}
                    className="py-3 flex flex-wrap items-start justify-between gap-3 text-xs"
                  >
                    <div className="space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono font-semibold text-[#232B78]">{g.groupCode}</span>
                        <span className="text-[#9CA3AF]">·</span>
                        <span className="font-mono text-[#4B5563]">
                          Kỳ: {g.monthsSpan.join(' → ') || '—'}
                        </span>
                        <span className="text-[#9CA3AF]">·</span>
                        <span className="text-[#4B5563]">
                          {g.outflows.length} vế Chi ({formatVND(g.totalOutflow, true)}) ↔{' '}
                          {g.inflows.length} vế Thu ({formatVND(g.totalInflow, true)})
                        </span>
                      </div>
                      <p className="text-[11px] text-[#6B7280]">
                        {g.hasAllVouchers
                          ? 'Đầy đủ xác nhận kế toán và mã sao kê trên tất cả các vế.'
                          : `${g.unverifiedLegCount} vế thiếu xác nhận kế toán hoặc thiếu mã sao kê.`}
                        {g.unverifiedInflowAmount > 0
                          ? ` Đã loại trừ ${formatVND(g.unverifiedInflowAmount, true)} vế thu chưa có chứng từ khỏi số dư tiền theo sổ.`
                          : ''}
                        {g.inTransitOutflowAmount > 0
                          ? ` Tiền đang chuyển (chưa về vế thu): ${formatVND(g.inTransitOutflowAmount, true)}.`
                          : ''}
                      </p>
                    </div>
                    <div className="text-right shrink-0">
                      <p className={`font-semibold ${getTransferStatusTone(g.status)}`}>
                        {g.statusLabel}
                      </p>
                      {g.difference !== 0 && (
                        <p className="font-mono tabular-nums text-[11px] text-[#DC2626] mt-0.5">
                          Chênh vế: {g.difference > 0 ? '+' : ''}
                          {formatVND(g.difference, true)}
                        </p>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* 4. Cầu nối số dư: Báo cáo tháng ↔ Dự báo 13 tuần */}
          <section className="bg-white rounded-xl border border-[#DCE2F2] overflow-hidden">
            <div className="px-5 py-4 border-b border-[#E6EBF7] flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-[#232B78]">
                  Cầu nối số dư: Sổ quỹ & Báo cáo tháng ↔ Dự báo 13 tuần
                </h3>
                <p className="text-xs text-[#6B7280] mt-0.5">
                  Giải thích chi tiết số dư đầu Tuần 1 của Dự báo 13 tuần tại ngày {formatDateVN(cashBalanceBridge.referenceDateISO)} (mốc đầu kỳ {formatDateVN(cashBalanceBridge.effectiveOpeningDate)}).
                </p>
              </div>
              <span className="font-mono tabular-nums text-xs font-semibold text-[#232B78]">
                Đầu Tuần 1: {formatVND(cashBalanceBridge.reconciledForecastOpeningCash)}
              </span>
            </div>
            <div className="divide-y divide-[#E6EBF7] text-xs">
              <div className="px-5 py-2.5 flex items-center justify-between gap-4">
                <span className="text-[#374151]">1. Tổng số dư đầu kỳ các tài khoản sổ quỹ</span>
                <span className="font-mono tabular-nums font-medium text-[#232B78]">
                  {formatVND(cashBalanceBridge.cashbookOpeningTotal)}
                </span>
              </div>
              {cashBalanceBridge.workspaceOpeningAdjustment !== 0 && (
                <div className="px-5 py-2.5 flex items-center justify-between gap-4 bg-[#FFFBEB]/60">
                  <span className="text-[#92400E]">
                    2. Chênh lệch cấu hình số dư đầu Workspace so với tổng sổ quỹ
                  </span>
                  <span className="font-mono tabular-nums font-semibold text-[#D97706]">
                    {cashBalanceBridge.workspaceOpeningAdjustment > 0 ? '+' : ''}
                    {formatVND(cashBalanceBridge.workspaceOpeningAdjustment)}
                  </span>
                </div>
              )}
              <div className="px-5 py-2.5 flex items-center justify-between gap-4">
                <span className="text-[#374151]">
                  {cashBalanceBridge.workspaceOpeningAdjustment !== 0 ? '3.' : '2.'} Biến động thuần Hoạt động kinh doanh ({formatDateVN(cashBalanceBridge.effectiveOpeningDate)} → trước {formatDateVN(cashBalanceBridge.referenceDateISO)})
                </span>
                <span
                  className={`font-mono tabular-nums font-medium ${
                    cashBalanceBridge.operatingNetInWindow >= 0 ? 'text-[#1577AA]' : 'text-[#DC2626]'
                  }`}
                >
                  {cashBalanceBridge.operatingNetInWindow >= 0 ? '+' : ''}
                  {formatVND(cashBalanceBridge.operatingNetInWindow)}
                </span>
              </div>
              <div className="px-5 py-2.5 flex items-center justify-between gap-4">
                <span className="text-[#374151]">
                  {cashBalanceBridge.workspaceOpeningAdjustment !== 0 ? '4.' : '3.'} Biến động thuần Dòng tiền khác / Đầu tư tài chính
                </span>
                <span
                  className={`font-mono tabular-nums font-medium ${
                    cashBalanceBridge.otherFinanceNetInWindow >= 0 ? 'text-[#1577AA]' : 'text-[#DC2626]'
                  }`}
                >
                  {cashBalanceBridge.otherFinanceNetInWindow >= 0 ? '+' : ''}
                  {formatVND(cashBalanceBridge.otherFinanceNetInWindow)}
                </span>
              </div>
              <div className="px-5 py-2.5 flex items-center justify-between gap-4">
                <span className="text-[#374151]">
                  {cashBalanceBridge.workspaceOpeningAdjustment !== 0 ? '5.' : '4.'} Chuyển nội bộ đã khớp đủ chứng từ trong cửa sổ (Đã loại trừ hợp nhất: {formatVND(cashBalanceBridge.eliminatedMatchedInternalVolume, true)})
                </span>
                <span className="font-mono tabular-nums text-[#1577AA]">0 ₫</span>
              </div>
              <div className="px-5 py-2.5 flex items-center justify-between gap-4">
                <span className="text-[#374151]">
                  {cashBalanceBridge.workspaceOpeningAdjustment !== 0 ? '6.' : '5.'} Ngoại lệ chuyển nội bộ (thiếu vế / khác kỳ / tiền đang đi đường)
                </span>
                <span
                  className={`font-mono tabular-nums font-medium ${
                    cashBalanceBridge.internalExceptionNetInWindow === 0
                      ? 'text-[#6B7280]'
                      : 'text-[#D97706]'
                  }`}
                >
                  {cashBalanceBridge.internalExceptionNetInWindow > 0 ? '+' : ''}
                  {formatVND(cashBalanceBridge.internalExceptionNetInWindow)}
                </span>
              </div>
              {cashBalanceBridge.excludedUnverifiedInternalInflow > 0 && (
                <div className="px-5 py-2.5 flex items-center justify-between gap-4 bg-[#FEF2F2]/70">
                  <span className="text-[#991B1B] font-medium">
                    Vế thu chuyển nội bộ CHƯA có chứng từ (không cộng vào số dư tiền theo sổ)
                  </span>
                  <span className="font-mono tabular-nums font-semibold text-[#DC2626]">
                    Đã loại {formatVND(cashBalanceBridge.excludedUnverifiedInternalInflow)}
                  </span>
                </div>
              )}
              <div className="px-5 py-3 flex items-center justify-between gap-4 bg-[#F7F9FC] font-semibold">
                <span className="text-[#232B78]">
                  = Số dư tiền theo sổ đầu Tuần 1 (Chưa trừ tiền hạn chế sử dụng)
                </span>
                <span className="font-mono tabular-nums text-sm text-[#232B78]">
                  {formatVND(cashBalanceBridge.reconciledForecastOpeningCash)}
                </span>
              </div>
              {cashBalanceBridge.sameOrFutureDayNet !== 0 && (
                <div className="px-5 py-2 flex items-center justify-between gap-4 text-[11px] text-[#6B7280]">
                  <span>
                    Ghi chú: Các giao dịch thực phát sinh từ ngày {formatDateVN(cashBalanceBridge.referenceDateISO)} trở đi được hạch toán vào cột Thực thu/Thực chi của Tuần 1+
                  </span>
                  <span className="font-mono tabular-nums">
                    {cashBalanceBridge.sameOrFutureDayNet > 0 ? '+' : ''}
                    {formatVND(cashBalanceBridge.sameOrFutureDayNet)}
                  </span>
                </div>
              )}
            </div>
          </section>

          {/* 5. Nhật ký giao dịch thu chi */}
          <div className="bg-white rounded-xl border border-[#DCE2F2] overflow-hidden">
            {activeUnlockWindow && (
              <div className="px-5 py-3 bg-[#FEF2F2] border-b border-[#DC2626]/25 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-start gap-2 text-[#991B1B]">
                  <LockOpen className="w-4 h-4 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-semibold">
                      Cửa sổ mở khóa tạm thời đang bật ({formatDateVN(activeUnlockWindow.unlockedFromDate)} →{' '}
                      {formatDateVN(activeUnlockWindow.unlockedThroughDate)}) — Hết hạn lúc{' '}
                      {new Date(activeUnlockWindow.expiresAt).toLocaleTimeString('vi-VN')}
                    </p>
                    <p className="text-[11px] text-[#7F1D1D]">
                      Lý do: {activeUnlockWindow.reason} (Bởi {activeUnlockWindow.unlockedByEmail})
                    </p>
                  </div>
                </div>
                {currentUser.role === 'admin' && (
                  <button
                    type="button"
                    onClick={() => closePeriodUnlockWindow()}
                    className="px-3 py-1 rounded-[6px] bg-[#DC2626] hover:bg-[#B91C1C] text-white font-medium cursor-pointer shrink-0"
                  >
                    Khóa lại ngay
                  </button>
                )}
              </div>
            )}
            {pendingSyncReviewTxs.length > 0 && (
              <div className="px-5 py-3 bg-[#FFFBEB] border-b border-[#D97706]/30 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-start gap-2 text-[#92400E]">
                  <AlertTriangle className="w-4 h-4 text-[#D97706] shrink-0 mt-0.5" />
                  <div>
                    <p className="font-semibold">
                      Có {pendingSyncReviewTxs.length} giao dịch đã xác nhận trên Web bị Google Sheet thay đổi sổ gốc
                    </p>
                    <p className="text-[11px] text-[#92400E]/90">
                      Hệ thống đã tự động giữ nguyên xác nhận đối chiếu / mã sao kê bổ sung từ Web và ghi nhật ký kiểm toán. Hãy kiểm tra và xác nhận rà soát từng dòng bên dưới.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setOnlySyncReview((v) => !v)}
                  className="px-3 py-1 rounded-[6px] border border-[#D97706]/50 bg-white hover:bg-[#FEF3C7] text-[#92400E] font-semibold cursor-pointer shrink-0"
                >
                  {onlySyncReview
                    ? 'Hiện tất cả giao dịch'
                    : `Chỉ xem ${pendingSyncReviewTxs.length} dòng cần rà soát`}
                </button>
              </div>
            )}
            <div className="px-5 py-3.5 border-b border-[#E6EBF7] flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-[#232B78]">
                  Nhật ký giao dịch thu chi ({filteredTransactions.length} dòng)
                </h3>
                <p className="text-xs text-[#6B7280] mt-0.5">
                  Sửa số tiền/ngày/diễn giải thực hiện trên tab Google Sheet; xác nhận đối chiếu trên Web được tự giữ khi đồng bộ. Kỳ đã khóa sổ ({workspace.closedThroughDate ? `≤ ${formatDateVN(workspace.closedThroughDate)}` : 'chưa thiết lập'}) bị chặn sửa âm thầm.
                </p>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-[#F7F9FC] border-b border-[#DCE2F2] text-[#4B5563]">
                    <th className="px-4 py-2.5 text-left font-medium">Ngày & Sao kê</th>
                    <th className="px-4 py-2.5 text-left font-medium">Pháp nhân · TK</th>
                    <th className="px-4 py-2.5 text-left font-medium">Nhóm dòng tiền</th>
                    <th className="px-4 py-2.5 text-left font-medium">Diễn giải</th>
                    <th className="px-4 py-2.5 text-left font-medium">Chứng từ & Kiểm soát khóa sổ</th>
                    <th className="px-4 py-2.5 text-right font-medium">Số tiền</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E6EBF7]">
                  {paginatedTransactions.items.map((tx) => {
                    const group = resolveTransactionFlowGroup(tx);
                    const groupLabel =
                      group === 'internal_transfer'
                        ? `Chuyển nội bộ (${tx.transferGroupCode || 'Thiếu mã'})`
                        : group === 'other_finance'
                          ? tx.otherFlowCategory || 'Dòng tiền khác'
                          : 'Hoạt động';
                    const isRemoved = !isActiveRecord(tx);
                    const hasVoucher = hasTransactionVoucherEvidence(tx);
                    const excludedInternal = isExcludedUnverifiedInternalInflow(tx);
                    const isLocked = Boolean(
                      workspace.closedThroughDate && tx.date <= workspace.closedThroughDate,
                    );
                    const canSilentToggle = !isRemoved && !isLocked;
                    const canAdminUnlockedEdit =
                      !isRemoved &&
                      isLocked &&
                      currentUser.role === 'admin' &&
                      isDateWithinActiveUnlockWindow(tx.date, workspace, currentUser.uid);
                    return (
                      <tr
                        key={tx.id}
                        className={`hover:bg-[#F7F9FC] ${
                          tx.syncReviewRequired
                            ? 'bg-[#FFFBEB]/55'
                            : isRemoved
                              ? 'bg-[#F9FAFB] opacity-75'
                              : ''
                        }`}
                      >
                        <td className="px-4 py-2.5 font-mono tabular-nums text-[#232B78]">
                          <div className="flex items-center gap-1">
                            <span>{formatDateVN(tx.date)}</span>
                            {isLocked && (
                              <span title={`Thuộc kỳ đã khóa sổ <= ${workspace.closedThroughDate}`}>
                                <Lock className="w-3 h-3 text-[#6B7280]" />
                              </span>
                            )}
                          </div>
                          <p className={tx.statementCode?.trim() ? 'text-[#6B7280]' : 'text-[#D97706]'}>
                            {tx.statementCode?.trim() || 'Thiếu mã sao kê'}
                          </p>
                        </td>
                        <td className="px-4 py-2.5">
                          <p className="font-medium text-[#111827]">{entityShortName(tx.entityId)}</p>
                          <p className="font-mono text-[#6B7280]">{tx.accountCode}</p>
                        </td>
                        <td className="px-4 py-2.5 text-[#4B5563]">
                          <p>{groupLabel}</p>
                          {excludedInternal && (
                            <p className="text-[11px] font-medium text-[#DC2626]">
                              Không cộng vào số dư tiền theo sổ
                            </p>
                          )}
                          {isRemoved && (
                            <p className="text-[11px] font-medium text-[#92400E]">Đã gỡ khỏi nguồn Sheet</p>
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-[#111827] max-w-md">
                          <p>{tx.description}</p>
                          {tx.adjustmentOfId && (
                            <p className="text-[11px] font-medium text-[#232B78] bg-[#EEF1F9] inline-block px-1.5 py-0.5 rounded mt-1">
                              Bút toán điều chỉnh cho {tx.adjustmentOfId}
                              {tx.adjustmentReason ? ` · ${tx.adjustmentReason}` : ''}
                            </p>
                          )}
                          {tx.knaRowId && (
                            <p className="text-[11px] font-mono text-[#6B7280] mt-0.5">
                              {tx.knaRowId}
                              {tx.sourceTabName ? ` · ${tx.sourceTabName}` : ''}
                              {tx.syncVersion ? ` · v${tx.syncVersion}` : ''}
                            </p>
                          )}
                          {tx.syncReviewRequired && (
                            <div className="mt-2 p-2 rounded-lg bg-[#FFFBEB] border border-[#D97706]/40 text-[11px] text-[#92400E] space-y-1">
                              <p className="font-semibold flex items-center gap-1">
                                <AlertTriangle className="w-3.5 h-3.5 text-[#D97706] shrink-0" />
                                Cần rà soát sau đồng bộ · Đã giữ xác nhận Web
                              </p>
                              {tx.syncReviewSummary && <p>{tx.syncReviewSummary}</p>}
                              <button
                                type="button"
                                disabled={acknowledgingTxId === tx.id}
                                onClick={() => handleAcknowledgeTxReview(tx.id)}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#232B78] hover:bg-[#2D3791] text-white font-medium disabled:opacity-50 cursor-pointer"
                              >
                                <CheckCircle2 className="w-3 h-3" />
                                {acknowledgingTxId === tx.id ? 'Đang xác nhận...' : 'Xác nhận đã rà soát'}
                              </button>
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-2.5">
                          <p
                            className={`font-semibold ${
                              hasVoucher
                                ? 'text-[#1577AA]'
                                : tx.confirmedByAccounting
                                  ? 'text-[#D97706]'
                                  : 'text-[#DC2626]'
                            }`}
                          >
                            {hasVoucher
                              ? 'Đủ chứng từ đối chiếu'
                              : tx.confirmedByAccounting
                                ? 'Đã XN · Thiếu mã sao kê'
                                : 'Chưa xác nhận đối chiếu'}
                          </p>
                          {tx.appEnrichedAt && (
                            <p className="text-[10px] text-[#4B5563]">
                              Bảo toàn phần Web{tx.appEnrichedByEmail ? ` · ${tx.appEnrichedByEmail}` : ''}
                            </p>
                          )}
                          {!tx.syncReviewRequired && tx.syncReviewedAt && (
                            <p className="text-[10px] text-[#1577AA]">
                              Đã rà soát{tx.syncReviewedByEmail ? ` · ${tx.syncReviewedByEmail}` : ''}
                            </p>
                          )}
                          {canSilentToggle && (
                            <button
                              type="button"
                              disabled={togglingTxId === tx.id}
                              onClick={() => handleToggleTxConfirm(tx.id, !tx.confirmedByAccounting)}
                              className="mt-0.5 text-[11px] text-[#1577AA] hover:text-[#1577AA] font-medium disabled:opacity-50 cursor-pointer"
                            >
                              {togglingTxId === tx.id
                                ? 'Đang cập nhật...'
                                : tx.confirmedByAccounting
                                  ? 'Gỡ xác nhận'
                                  : 'Xác nhận đối chiếu'}
                            </button>
                          )}
                          {isLocked && !isRemoved && (
                            <div className="mt-1 flex flex-wrap items-center gap-2">
                              <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-[#4B5563] bg-[#F1F5F9] px-1.5 py-0.5 rounded">
                                <Lock className="w-2.5 h-2.5" />
                                Kỳ đã khóa
                              </span>
                              <button
                                type="button"
                                onClick={() => openAdjustmentModal(tx)}
                                className="inline-flex items-center gap-1 text-[11px] font-medium text-[#232B78] hover:text-[#1577AA] cursor-pointer"
                              >
                                <FilePlus2 className="w-3 h-3" />
                                Bút toán điều chỉnh
                              </button>
                              {canAdminUnlockedEdit && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setLockedEditTx(tx);
                                    setLockedEditReason('');
                                    setLockedEditError(null);
                                  }}
                                  className="inline-flex items-center gap-1 text-[11px] font-medium text-[#DC2626] hover:underline cursor-pointer"
                                >
                                  <LockOpen className="w-3 h-3" />
                                  Sửa trong cửa sổ mở khóa
                                </button>
                              )}
                            </div>
                          )}
                        </td>
                        <td
                          className={`px-4 py-2.5 text-right font-mono tabular-nums font-semibold ${
                            tx.direction === 'inflow' ? 'text-[#1577AA]' : 'text-[#DC2626]'
                          }`}
                        >
                          {tx.direction === 'inflow' ? '+' : '-'}
                          {formatVND(tx.amount)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <TablePagination
              page={paginatedTransactions.page}
              pageSize={paginatedTransactions.pageSize}
              totalItems={paginatedTransactions.totalItems}
              totalPages={paginatedTransactions.totalPages}
              startIndex={paginatedTransactions.startIndex}
              endIndex={paginatedTransactions.endIndex}
              onPageChange={setPage}
              onPageSizeChange={(size) => {
                setPageSize(size);
                setPage(1);
              }}
            />
          </div>
        </div>
      )}

      {/* Lịch sử đồng bộ gần nhất */}
      {syncBatches.length > 0 && (
        <section className="bg-white rounded-xl border border-[#DCE2F2] p-5">
          <h3 className="text-sm font-semibold text-[#232B78]">Lịch sử đồng bộ dữ liệu gần nhất</h3>
          <div className="mt-3 divide-y divide-[#E6EBF7]">
            {syncBatches.slice(0, 4).map((b) => (
              <div key={b.id} className="py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="min-w-0 flex flex-wrap items-center gap-2">
                  {b.source === 'demo_sample' && (
                    <span className="text-[10px] font-semibold uppercase tracking-wide text-[#92400E] bg-[#FEF3C7] px-1.5 py-0.5 rounded">
                      Dữ liệu mẫu
                    </span>
                  )}
                  <p className="text-[#111827]">{b.summary || `Đồng bộ ${b.processedRows}/${b.totalRows} dòng`}</p>
                </div>
                <span className="font-mono tabular-nums text-[#6B7280] shrink-0">
                  {new Date(b.createdAt).toLocaleString('vi-VN')}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Ngăn xem chi tiết Hợp đồng */}
      {selectedContractSummary && (
        <div
          className="fixed inset-0 z-50 bg-[#232B78]/55 flex justify-end"
          role="dialog"
          aria-modal="true"
          aria-label={`Chi tiết hợp đồng ${selectedContractSummary.contract.code}`}
          onClick={() => setSelectedContractId(null)}
        >
          <div
            ref={contractDrawerRef}
            tabIndex={-1}
            className="w-full max-w-xl bg-white h-full flex flex-col border-l border-[#DCE2F2] focus:outline-none"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-6 py-4 border-b border-[#DCE2F2] flex items-start justify-between gap-3">
              <div>
                <p className="font-mono text-xs font-semibold text-[#1577AA]">
                  {selectedContractSummary.contract.code} · {entityShortName(selectedContractSummary.contract.entityId)}
                </p>
                <h2 className="font-editorial text-xl font-semibold text-[#232B78] mt-0.5">
                  {selectedContractSummary.contract.counterparty}
                </h2>
                <p className="text-xs text-[#4B5563] mt-1">{selectedContractSummary.contract.title}</p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedContractId(null)}
                aria-label="Đóng chi tiết hợp đồng"
                className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg text-[#4B5563] hover:bg-[#F7F9FC] cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-6 space-y-5">
              <div className="grid grid-cols-3 gap-3 text-xs">
                <div className="p-3 rounded-lg bg-[#F7F9FC] border border-[#DCE2F2]">
                  <p className="text-[#6B7280]">Tổng theo lịch</p>
                  <p className="mt-1 font-mono tabular-nums text-sm font-semibold text-[#232B78]">
                    {formatVND(selectedContractSummary.contract.totalValue, true)}
                  </p>
                </div>
                <div className="p-3 rounded-lg bg-[#F7F9FC] border border-[#DCE2F2]">
                  <p className="text-[#6B7280]">Đã thực thu</p>
                  <p className="mt-1 font-mono tabular-nums text-sm font-semibold text-[#1577AA]">
                    {formatVND(selectedContractSummary.totalDirectReceived, true)}
                  </p>
                </div>
                <div className="p-3 rounded-lg bg-[#F7F9FC] border border-[#DCE2F2]">
                  <p className="text-[#6B7280]">Còn phải thu</p>
                  <p className="mt-1 font-mono tabular-nums text-sm font-semibold text-[#111827]">
                    {formatVND(selectedContractSummary.totalRemaining, true)}
                  </p>
                </div>
              </div>

              {selectedContractSummary.contractOverpayment > 0 && (
                <div className="p-3 rounded-lg bg-[#EDF7FD] border border-[#1D95D1]/30 text-xs text-[#232B78]">
                  Thu vượt toàn bộ hợp đồng:{' '}
                  <strong className="font-mono tabular-nums">
                    {formatVND(selectedContractSummary.contractOverpayment)}
                  </strong>{' '}
                  (theo dõi riêng, không tạo dự báo thu thêm).
                </div>
              )}

              {selectedContractSummary.unmatchedWarnings.length > 0 && (
                <div className="p-3 rounded-lg bg-[#FEF2F2] border border-[#DC2626]/30 text-xs text-[#991B1B] space-y-1">
                  <p className="font-semibold">Cảnh báo mã đợt ngoài lịch trên Tiền thực nhận:</p>
                  {selectedContractSummary.unmatchedWarnings.map((w) => (
                    <p key={w.transactionId}>
                      • {formatDateVN(w.date)} — Mã <strong>{w.installmentCode}</strong> ({formatVND(w.amount)})
                    </p>
                  ))}
                </div>
              )}

              <div>
                <h3 className="text-xs font-semibold text-[#232B78] mb-2">
                  Lịch từng kỳ / đợt thanh toán
                </h3>
                <div className="divide-y divide-[#E6EBF7] border border-[#DCE2F2] rounded-lg">
                  {selectedContractSummary.installmentStates.map((inst) => (
                    <div key={inst.code} className="p-3 text-xs flex items-start justify-between gap-3">
                      <div>
                        <p className="font-medium text-[#111827]">
                          <span className="font-mono font-semibold text-[#232B78] mr-1.5">{inst.code}</span>
                          {inst.label}
                        </p>
                        <p className="text-[#6B7280] mt-0.5 font-mono tabular-nums">
                          Dự báo: {formatDateVN(inst.dueDate)}
                          {inst.overpaymentOffset > 0
                            ? ` · Cấn trừ thu dư: ${formatVND(inst.overpaymentOffset, true)}`
                            : ''}
                        </p>
                      </div>
                      <div className="text-right font-mono tabular-nums shrink-0">
                        <p className="text-[#232B78] font-semibold">{formatVND(inst.expectedAmount, true)}</p>
                        <p className={inst.remaining === 0 ? 'text-[#1577AA]' : inst.isOverdue ? 'text-[#DC2626]' : 'text-[#4B5563]'}>
                          {inst.remaining === 0 ? 'Đã thu đủ' : `Còn ${formatVND(inst.remaining, true)}`}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="p-3.5 rounded-lg bg-[#F7F9FC] border border-[#DCE2F2] text-xs space-y-1.5">
                <p className="font-semibold text-[#232B78]">Định danh & Nguồn đồng bộ</p>
                <p className="font-mono text-[#4B5563]">
                  KNA_ROW_ID: {selectedContractSummary.contract.knaRowId || 'Dữ liệu cũ (chưa gắn mã dòng)'}
                </p>
                {selectedContractSummary.contract.sourceTabName && (
                  <p className="text-[#4B5563]">
                    Tab nguồn: <strong>{selectedContractSummary.contract.sourceTabName}</strong>
                    {selectedContractSummary.contract.syncVersion
                      ? ` · Phiên bản đồng bộ v${selectedContractSummary.contract.syncVersion}`
                      : ''}
                  </p>
                )}
                {!isActiveRecord(selectedContractSummary.contract) && (
                  <p className="text-[#92400E] font-medium">
                    Trạng thái: Đã vô hiệu từ nguồn Sheet (không tính vào KPI & dự báo)
                    {selectedContractSummary.contract.sourceRemovedAt
                      ? ` · Lúc ${new Date(selectedContractSummary.contract.sourceRemovedAt).toLocaleString('vi-VN')}`
                      : ''}
                  </p>
                )}
                {selectedContractFolderUrl && (
                  <a
                    href={selectedContractFolderUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-[#1577AA] hover:text-[#1577AA] font-medium pt-1"
                  >
                    Mở thư mục hồ sơ Drive
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Ngăn xem chi tiết Khoản chi */}
      {selectedExpense && (
        <div
          className="fixed inset-0 z-50 bg-[#232B78]/55 flex justify-end"
          role="dialog"
          aria-modal="true"
          aria-label={`Chi tiết khoản chi ${selectedExpense.code}`}
          onClick={() => setSelectedExpense(null)}
        >
          <div
            ref={expenseDrawerRef}
            tabIndex={-1}
            className="w-full max-w-lg bg-white h-full flex flex-col border-l border-[#DCE2F2] focus:outline-none"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-6 py-4 border-b border-[#DCE2F2] flex items-start justify-between gap-3">
              <div>
                <p className="font-mono text-xs font-semibold text-[#1577AA]">
                  {selectedExpense.code} · {entityShortName(selectedExpense.entityId)}
                </p>
                <h2 className="font-editorial text-xl font-semibold text-[#232B78] mt-0.5">
                  {selectedExpense.vendor}
                </h2>
                <p className="text-xs text-[#4B5563] mt-1">{selectedExpense.description}</p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedExpense(null)}
                aria-label="Đóng chi tiết khoản chi"
                className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg text-[#4B5563] hover:bg-[#F7F9FC] cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-6 space-y-4 text-xs">
              <dl className="divide-y divide-[#E6EBF7] border border-[#DCE2F2] rounded-lg">
                <div className="p-3 flex justify-between gap-4">
                  <dt className="text-[#6B7280]">Phân loại kế hoạch</dt>
                  <dd className="font-semibold text-[#232B78]">
                    {selectedExpense.planType === 'unplanned' ? 'Ngoài kế hoạch' : 'Trong kế hoạch'}
                  </dd>
                </div>
                <div className="p-3 flex justify-between gap-4">
                  <dt className="text-[#6B7280]">Kiểu phát sinh &amp; Nhóm định kỳ</dt>
                  <dd className="font-medium text-[#111827] text-right">
                    {selectedExpense.recurrenceType === 'recurring' ? 'Định kỳ' : 'Một lần'}
                    {selectedExpense.recurringGroupCode ? ` · ${selectedExpense.recurringGroupCode}` : ''}
                  </dd>
                </div>
                <div className="p-3 flex justify-between gap-4">
                  <dt className="text-[#6B7280]">Hành vi chi phí</dt>
                  <dd className="font-medium text-[#111827]">
                    {selectedExpense.costBehavior === 'fixed' ? 'Cố định' : 'Biến đổi'}
                  </dd>
                </div>
                <div className="p-3 flex justify-between gap-4">
                  <dt className="text-[#6B7280]">Cơ sở tính / yếu tố phát sinh</dt>
                  <dd className="text-[#111827] text-right max-w-xs">
                    {selectedExpense.calculationBasis || '—'}
                  </dd>
                </div>
                {selectedExpense.unplannedReason && (
                  <div className="p-3 flex justify-between gap-4 bg-[#FEF2F2]/60">
                    <dt className="text-[#991B1B] font-medium">Lý do ngoài kế hoạch</dt>
                    <dd className="text-[#991B1B] text-right max-w-xs">
                      {selectedExpense.unplannedReason}
                    </dd>
                  </div>
                )}
                <div className="p-3 flex justify-between gap-4">
                  <dt className="text-[#6B7280]">Các mốc ngày chi phí</dt>
                  <dd className="font-mono tabular-nums text-[#232B78] text-right">
                    Phát sinh: {formatDateVN(selectedExpense.incurredDate)} · Dự kiến: {formatDateVN(selectedExpense.dueDate)} · Chi gần nhất: {formatDateVN(selectedExpense.latestPaymentDate)}
                  </dd>
                </div>
                <div className="p-3 flex justify-between gap-4">
                  <dt className="text-[#6B7280]">Xác nhận chưa thanh toán</dt>
                  <dd className="font-medium text-[#111827]">
                    {selectedExpense.confirmedUnpaid ? 'Đã xác nhận chưa thanh toán' : 'Không đánh dấu'}
                  </dd>
                </div>
                <div className="p-3 flex justify-between gap-4 bg-[#F7F9FC]">
                  <dt className="text-[#6B7280]">Mã nguồn (KNA_ROW_ID)</dt>
                  <dd className="font-mono text-[#232B78] text-right">
                    {selectedExpense.knaRowId || 'Dữ liệu cũ'}
                    {selectedExpense.sourceTabName ? ` · ${selectedExpense.sourceTabName}` : ''}
                    {selectedExpense.syncVersion ? ` · v${selectedExpense.syncVersion}` : ''}
                  </dd>
                </div>
                {!isActiveRecord(selectedExpense) && (
                  <div className="p-3 flex justify-between gap-4 bg-[#FFFBEB]">
                    <dt className="text-[#92400E] font-medium">Trạng thái nguồn</dt>
                    <dd className="text-[#92400E] font-medium text-right">
                      Đã vô hiệu từ nguồn Sheet (loại khỏi KPI & dự báo)
                    </dd>
                  </div>
                )}
              </dl>
            </div>
          </div>
        </div>
      )}

      {/* Modal lập Bút toán điều chỉnh ở kỳ mở cho giao dịch kỳ đã khóa sổ */}
      {adjustingTx && (
        <div
          className="fixed inset-0 z-50 bg-[#232B78]/55 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Lập bút toán điều chỉnh ở kỳ đang mở"
          onClick={() => setAdjustingTx(null)}
        >
          <div
            ref={adjustingModalRef}
            tabIndex={-1}
            className="w-full max-w-lg max-h-[92vh] overflow-y-auto bg-white rounded-xl border border-[#DCE2F2] focus:outline-none"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-6 py-4 bg-[#232B78] text-white flex items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold">Lập Bút toán điều chỉnh (Kỳ đang mở)</h2>
                <p className="text-xs text-[#C8D3F5] mt-0.5">
                  Giữ nguyên giao dịch gốc kỳ khóa ({adjustingTx.id} · {formatDateVN(adjustingTx.date)}) và ghi nhận bút toán mới kèm audit log.
                </p>
              </div>
              <button
                type="button"
                aria-label="Đóng hộp thoại lập bút toán điều chỉnh"
                onClick={() => setAdjustingTx(null)}
                className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg text-[#C8D3F5] hover:bg-white/10 hover:text-white cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveAdjustment} className="p-6 space-y-4 text-xs">
              {adjError && (
                <div className="p-3 rounded-lg bg-[#FEF2F2] text-[#DC2626] border border-[#DC2626]/25">
                  {adjError}
                </div>
              )}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-[#374151] mb-1">
                    Ngày ghi nhận (phải &gt; {workspace.closedThroughDate || 'kỳ khóa'}) *
                  </label>
                  <input
                    type="date"
                    value={adjDate}
                    onChange={(e) => setAdjDate(e.target.value)}
                    className="w-full px-3 py-2 border border-[#DCE2F2] rounded-[7px] font-mono focus:outline-none focus:border-[#1D95D1]"
                    required
                  />
                </div>
                <div>
                  <label className="block font-medium text-[#374151] mb-1">Chiều bút toán *</label>
                  <select
                    value={adjDirection}
                    onChange={(e) => setAdjDirection(e.target.value as CashflowDirection)}
                    className="w-full px-3 py-2 border border-[#DCE2F2] rounded-[7px] bg-white focus:outline-none focus:border-[#1D95D1]"
                  >
                    <option value="inflow">Thu điều chỉnh (+)</option>
                    <option value="outflow">Chi điều chỉnh (-)</option>
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-[#374151] mb-1">Số tiền điều chỉnh (VND) *</label>
                  <input
                    type="text"
                    value={adjAmountText}
                    onChange={(e) => setAdjAmountText(e.target.value)}
                    className="w-full px-3 py-2 border border-[#DCE2F2] rounded-[7px] font-mono focus:outline-none focus:border-[#1D95D1]"
                    required
                  />
                </div>
                <div>
                  <label className="block font-medium text-[#374151] mb-1">Mã chứng từ / Sao kê</label>
                  <input
                    type="text"
                    value={adjStatementCode}
                    onChange={(e) => setAdjStatementCode(e.target.value)}
                    placeholder="VD: BTDC-202612-01"
                    className="w-full px-3 py-2 border border-[#DCE2F2] rounded-[7px] font-mono focus:outline-none focus:border-[#1D95D1]"
                  />
                </div>
              </div>
              <div>
                <label className="block font-medium text-[#374151] mb-1">Diễn giải bút toán *</label>
                <input
                  type="text"
                  value={adjDescription}
                  onChange={(e) => setAdjDescription(e.target.value)}
                  className="w-full px-3 py-2 border border-[#DCE2F2] rounded-[7px] focus:outline-none focus:border-[#1D95D1]"
                  required
                />
              </div>
              <div>
                <label className="block font-medium text-[#374151] mb-1">
                  Lý do điều chỉnh bắt buộc (tối thiểu 10 ký tự — lưu Audit Log) *
                </label>
                <textarea
                  rows={2}
                  value={adjReason}
                  onChange={(e) => setAdjReason(e.target.value)}
                  placeholder="VD: Điều chỉnh sai sót số tiền phí chuyển khoản ngân hàng tháng 11 sau khi nhận sao kê bổ sung..."
                  className="w-full px-3 py-2 border border-[#DCE2F2] rounded-[7px] focus:outline-none focus:border-[#1D95D1]"
                  required
                />
              </div>
              <div className="flex justify-end gap-2 pt-2 border-t border-[#E6EBF7]">
                <button
                  type="button"
                  onClick={() => setAdjustingTx(null)}
                  className="px-4 py-2 rounded-[7px] border border-[#DCE2F2] text-[#4B5563] hover:bg-[#F7F9FC] cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={savingAdj}
                  className="px-4 py-2 rounded-[7px] bg-[#232B78] hover:bg-[#2D3791] text-white font-medium disabled:opacity-60 cursor-pointer"
                >
                  {savingAdj ? 'Đang tạo...' : 'Ghi bút toán điều chỉnh'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal sửa giao dịch trong cửa sổ mở khóa tạm thời (Admin + bắt buộc lý do) */}
      {lockedEditTx && (
        <div
          className="fixed inset-0 z-50 bg-[#232B78]/55 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Sửa giao dịch kỳ đã khóa có Audit Log"
          onClick={() => setLockedEditTx(null)}
        >
          <div
            ref={lockedEditModalRef}
            tabIndex={-1}
            className="w-full max-w-md max-h-[92vh] overflow-y-auto bg-white rounded-xl border border-[#DCE2F2] focus:outline-none"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 bg-[#991B1B] text-white flex items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold">Sửa giao dịch kỳ đã khóa (Có Audit Log)</h2>
                <p className="text-xs text-[#FECACA] mt-0.5">
                  {lockedEditTx.id} · Ngày {formatDateVN(lockedEditTx.date)}
                </p>
              </div>
              <button
                type="button"
                aria-label="Đóng hộp thoại sửa giao dịch kỳ khóa"
                onClick={() => setLockedEditTx(null)}
                className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg text-[#FECACA] hover:bg-white/10 hover:text-white cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveLockedEdit} className="p-5 space-y-4 text-xs">
              {lockedEditError && (
                <div className="p-3 rounded-lg bg-[#FEF2F2] text-[#DC2626] border border-[#DC2626]/25">
                  {lockedEditError}
                </div>
              )}
              <p className="text-[#374151]">
                Thao tác: Chuyển trạng thái đối chiếu sang{' '}
                <strong>
                  {lockedEditTx.confirmedByAccounting
                    ? 'Chưa xác nhận đối chiếu'
                    : 'Đã xác nhận đối chiếu'}
                </strong>
                .
              </p>
              <div>
                <label className="block font-medium text-[#374151] mb-1">
                  Lý do sửa trực tiếp kỳ đã khóa (tối thiểu 10 ký tự) *
                </label>
                <textarea
                  rows={2}
                  value={lockedEditReason}
                  onChange={(e) => setLockedEditReason(e.target.value)}
                  placeholder="VD: Kế toán bổ sung xác nhận sao kê giấy đợt kiểm toán T11/2026..."
                  className="w-full px-3 py-2 border border-[#DCE2F2] rounded-[7px] focus:outline-none focus:border-[#DC2626]"
                  required
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setLockedEditTx(null)}
                  className="px-3.5 py-2 rounded-[7px] border border-[#DCE2F2] text-[#4B5563] cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={savingLockedEdit}
                  className="px-4 py-2 rounded-[7px] bg-[#DC2626] hover:bg-[#B91C1C] text-white font-medium disabled:opacity-60 cursor-pointer"
                >
                  {savingLockedEdit ? 'Đang lưu...' : 'Xác nhận & Ghi Audit Log'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
