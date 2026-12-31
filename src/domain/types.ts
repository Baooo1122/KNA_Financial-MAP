export type UserRole =
  | 'admin'
  | 'finance'
  | 'accounting'
  | 'department'
  | 'shared_fund'
  | 'legal';

export type LedgerCategory = 'contract' | 'expense';

export type SheetSourceKey = 'accounting' | 'shared_fund' | 'department' | 'finance' | 'investment';

export type SheetWriteStatus =
  | 'saving' // Đang lưu
  | 'saved_local' // Đã lưu tạm (Firestore / Demo, chưa ghi Google Sheets)
  | 'pending_sync' // Chờ đồng bộ Google Sheets
  | 'synced' // Đã đồng bộ Google Sheets (đã kiểm chứng đọc lại)
  | 'write_error' // Đồng bộ thất bại (cho phép thử lại an toàn)
  | 'needs_reconciliation'; // Cần đối chiếu (khóa gửi lại mù quáng)

export interface SheetWriteTrackingFields {
  sheetWriteStatus?: SheetWriteStatus;
  sheetWriteIdempotencyKey?: string;
  sheetUpdatedRange?: string;
  sheetFixedRowId?: string; // ID cố định Google Sheets (VD: Q-000001..Q-000750), tách biệt hoàn toàn với ID nghiệp vụ web
  sheetTargetFile?: 'KNA_Quy_chi_chung' | 'KNA_Dau_tu';
  sheetTargetTab?: string;
  sheetWriteError?: string;
  sheetWriteAttempts?: number;
  sheetSyncedAt?: string;
  sheetReadbackVerified?: boolean;
  sheetSandboxMode?: boolean;
  sheetControlStatus?: string; // Cột R trên Nhật ký quỹ (phân biệt Đã ghi sổ vs Đã đủ điều kiện chứng từ)
  sheetCheckStatus?: string; // Cột J trên Nhật ký quỹ ("Hợp lệ" / lỗi)
  sheetRetryLocked?: boolean; // Khóa thử lại mù quáng khi ở trạng thái Cần đối chiếu
}

export type ContractType = 'recurring' | 'project';

export type SyncRecordStatus = 'active' | 'source_removed';

export interface SourceProvenanceFields {
  knaRowId?: string;
  sourceSpreadsheetId?: string;
  sourceTabName?: string;
  syncVersion?: number;
  syncStatus?: SyncRecordStatus;
  sourceRemovedAt?: string;
  sourceRemovedBatchId?: string;
}

export interface AppEnrichmentAndReviewFields {
  /** Thời điểm gần nhất người dùng thực hiện bổ sung/xác nhận trên web (được tự động bảo toàn khi đồng bộ Sheet) */
  appEnrichedAt?: string;
  /** Email người thực hiện bổ sung/xác nhận trên web */
  appEnrichedByEmail?: string;
  /** Ghi chú vận hành bổ sung trên web (không ghi đè sổ gốc Google Sheet) */
  appEnrichmentNote?: string;
  /** Cờ báo lần đồng bộ sau phát hiện sổ gốc Google Sheet thay đổi trên dòng đã có xác nhận/bổ sung từ Web */
  syncReviewRequired?: boolean;
  /** Tóm tắt cụ thể các trường sổ gốc đã biến động (trước -> sau) để người dùng rà soát */
  syncReviewSummary?: string;
  /** Mã lô đồng bộ đã phát hiện biến động */
  syncReviewBatchId?: string;
  /** Thời điểm phát hiện biến động khi đồng bộ */
  syncReviewDetectedAt?: string;
  /** Thời điểm người dùng bấm Xác nhận đã rà soát */
  syncReviewedAt?: string;
  /** Email người đã xác nhận rà soát */
  syncReviewedByEmail?: string;
}

export interface SyncPreservedChangeEvent {
  recordType: 'transaction' | 'investment';
  recordId: string;
  recordCode: string;
  entityId: string;
  changeKind: 'sheet_updated_enriched_record' | 'sheet_removed_enriched_record';
  summary: string;
  beforeSnapshot: string;
  afterSnapshot: string;
  preservedFields: string[];
  syncBatchId: string;
  detectedAt: string;
}

export type ExpensePlanType = 'planned' | 'unplanned';

export type ExpenseRecurrenceType = 'recurring' | 'one_off';

export type ExpenseCostBehavior = 'fixed' | 'variable';

export type CashflowDirection = 'inflow' | 'outflow';

export type CashflowGroup = 'operating' | 'other_finance' | 'internal_transfer';

export type InvestmentAssetClass =
  | 'term_deposit'
  | 'bond'
  | 'equity_fund'
  | 'capital_project';

export type DashboardWidgetId =
  | 'financial_overview'
  | 'kpi_strip'
  | 'cashflow_13w'
  | 'revenue_mix'
  | 'expense_discipline'
  | 'action_required'
  | 'monthly_reconciliation'
  | 'receipt_timeliness'
  | 'entity_treasury'
  | 'investment_snapshot'
  | 'liquidity_shared_fund'
  | 'budget_ap_obligations'
  | 'ar_aging_top5'
  | 'three_way_recon_fva'
  | 'three_scenario_idle_cash';

export type ExecutiveDashboardLens = 'consolidated' | 'cfo' | 'ceo';

export type FinancialOverviewDataStatus =
  | 'no_data'
  | 'zero'
  | 'unverified'
  | 'unsynced'
  | 'verified'
  | 'error';

export type CashSourceDimension =
  | 'service_group'
  | 'service_detail'
  | 'contract_type'
  | 'customer'
  | 'entity';

export interface MonthlyFinancialStatementRecord {
  id: string;
  monthKey: string; // YYYY-MM
  entityId: string;
  entityRaw?: string;
  netRevenue: number | null; // C: Doanh thu thuần
  costOfGoodsSold: number | null; // D: Giá vốn
  netProfit: number | null; // E: Lợi nhuận sau thuế
  ebit: number | null; // F: EBIT
  interestExpense: number | null; // G: Lãi vay
  currentAssets: number | null; // H: Tài sản ngắn hạn
  nonCurrentAssets: number | null; // I: Tài sản dài hạn
  currentLiabilities: number | null; // J: Nợ ngắn hạn
  nonCurrentLiabilities: number | null; // K: Nợ dài hạn
  equity: number | null; // L: Vốn chủ sở hữu
  operatingCashFlow: number | null; // M: Lưu chuyển tiền thuần HĐKD
  capex: number | null; // N: Chi mua tài sản cố định
  autoCheckStatus: string; // O: Kiểm tra tự động ("Khớp", ...)
  sourceDocument?: string; // P: Nguồn/chứng từ
  rowNumber?: number;
}

export type DashboardPresetId = 'executive' | 'receivables_cost' | 'capital_treasury' | 'custom';

export interface DashboardWidgetConfig {
  id: DashboardWidgetId;
  span: 6 | 12;
  visible: boolean;
}

export interface UserDashboardLayout {
  uid: string;
  activePreset: DashboardPresetId;
  widgets: DashboardWidgetConfig[];
  updatedAt: string;
}

export interface LegalEntity {
  id: string;
  code: string;
  name: string;
  shortName: string;
  taxCode: string;
}

export interface DriveSourceConfig {
  label: string;
  url: string;
  gid?: string;
  lastSyncedAt?: string;
}

export interface SheetTabMapping {
  contracts: string;
  receipts: string;
  expenses: string;
  transactions: string;
  investments: string;
  commonFundJournal?: string;
}

export interface SheetTabGidMap {
  contracts?: string;
  receipts?: string;
  expenses?: string;
  transactions?: string;
  investments?: string;
}

export type RecurringDateConvention = 'last_friday_of_month' | 'end_of_month_clamp';

export interface PeriodUnlockWindow {
  unlockedFromDate: string; // YYYY-MM-DD
  unlockedThroughDate: string; // YYYY-MM-DD
  reason: string;
  unlockedByUid: string;
  unlockedByEmail: string;
  unlockedAt: string; // ISO
  expiresAt: string; // ISO
  expiresAtMs: number; // Epoch ms for server-clock enforcement in Firestore Rules
}

export interface WorkspaceConfig {
  id: string;
  name: string;
  openingBalanceDate: string; // YYYY-MM-DD (balance at start of day)
  openingBalanceAmount: number;
  closedThroughDate: string; // YYYY-MM-DD or '' if open
  recurringDateConvention?: RecurringDateConvention;
  periodUnlockWindow?: PeriodUnlockWindow | null;
  lastSheetsSyncAt: string;
  masterTabTitle: string;
  masterSheetUrl: string;
  liveSheetUrl?: string;
  dataSourceMode?: 'MULTI_SOURCE' | 'LEGACY_SINGLE_FILE';
  autoSyncEnabled?: boolean;
  autoSyncIntervalSec?: number;
  sheetSyncVersion?: number;
  sheetTabNames?: SheetTabMapping;
  sheetTabGids?: SheetTabGidMap;
  entities: LegalEntity[];
  driveLinks: Record<'accounting' | 'shared_fund' | 'department' | 'finance', DriveSourceConfig> & {
    investment?: DriveSourceConfig;
  };
  updatedAt: string;
}

export interface AllowedEmailRecord {
  id: string; // Firestore-safe deterministic ID derived from normalized email
  email: string; // Lowercase trimmed Google email
  displayName: string;
  role: 'admin' | 'member';
  active: boolean;
  addedBy: string;
  updatedAt: string;
}

export interface UserProfile {
  uid: string;
  email: string;
  displayName: string;
  role: UserRole;
  /** Empty array = unrestricted across all legal entities (for admin / consolidated roles). */
  entityScopes: string[];
  /** Empty array = unrestricted across all departments. */
  departmentScopes: string[];
  canExportMaster: boolean;
  active: boolean;
  allowedEmailDocId?: string;
  updatedAt?: string;
}

export interface ContractInstallment {
  code: string; // e.g., D01, D02 or DOT-1, DOT-2
  label: string;
  dueDate: string; // YYYY-MM-DD or '' (missing date sorts last)
  expectedAmount: number;
  pendingDueDate?: string; // Proposed expected date awaiting Finance confirmation
  pendingNote?: string;
}

export interface ContractRecord extends SourceProvenanceFields {
  id: string;
  code: string;
  entityId: string;
  department: string;
  counterparty: string;
  /** Mã khách hàng tách riêng (AC trên Danh mục hợp đồng) để tránh gộp sai theo tên gần giống */
  customerCode?: string;
  /** Nhóm dịch vụ chính thức (AD): Pháp lý / Thuế / Kế toán / Tài chính / AI – Công nghệ / Khác */
  serviceGroup?: string;
  /** Dịch vụ chi tiết (AU) */
  serviceDetail?: string;
  /** Trạng thái gia hạn (AV) */
  renewalStatus?: string;
  /** Người phụ trách thu (AE), tách biệt với người phụ trách HĐ (F) và phòng ban */
  collectionOwner?: string;
  /** Ngày hiệu lực (G) YYYY-MM-DD */
  effectiveDate?: string;
  /** Ngày kết thúc (H) YYYY-MM-DD */
  endDate?: string;
  /** Tiền mỗi kỳ (N) của hợp đồng định kỳ */
  periodicAmount?: number;
  /** Chu kỳ thu (O): Hằng tháng / Hằng quý / Nửa năm / Hằng năm */
  billingCycle?: string;
  /** Số kỳ cam kết (Q) */
  commitmentPeriods?: number;
  /** Kiểm soát CFO (AN) */
  cfoControlStatus?: string;
  /** Trạng thái hợp đồng (AA) */
  contractStatus?: string;
  /** Khóa hợp đồng (W) */
  contractLockKey?: string;
  title: string;
  contractType?: ContractType;
  owner?: string;
  termLabel?: string;
  folderUrl?: string;
  advancePercent?: number;
  paymentTermsRule?: string;
  totalValue: number;
  installments: ContractInstallment[];
  version: number;
  updatedAt: string;
}

export interface ExpenseRecord extends SourceProvenanceFields, SheetWriteTrackingFields {
  id: string;
  code: string;
  entityId: string;
  sourceRole: Exclude<UserRole, 'admin'>;
  department: string;
  vendor: string;
  category: string;
  description: string;
  incurredDate?: string; // Ngày phát sinh (F)
  planType?: ExpensePlanType; // Theo kế hoạch / Ngoài kế hoạch (G)
  recurrenceType?: ExpenseRecurrenceType; // Định kỳ / Một lần (H)
  recurrenceCycle?: string; // Chu kỳ lặp (I)
  recurringGroupCode?: string; // Mã nhóm định kỳ (J)
  costBehavior?: ExpenseCostBehavior; // Cố định / Biến đổi (K)
  calculationBasis?: string; // Cơ sở tính / yếu tố phát sinh (L)
  unplannedReason?: string; // Lý do ngoài kế hoạch (M)
  dueDate: string; // Ngày dự kiến chi (P)
  plannedAmount: number; // Số dự kiến (N)
  incurredAmount?: number; // Số phát sinh theo hóa đơn (O)
  confirmedUnpaid?: boolean; // Xác nhận chưa chi (U)
  actualPaidAmount: number; // Đã chi lũy kế (V)
  latestPaymentDate?: string; // Ngày chi gần nhất (W)
  /** V3.1.1 — Các trường nghiệp vụ khớp chuẩn 21 cột Nhật ký quỹ (KNA_Quy_chi_chung) */
  commonFundTxType?: string; // D: Cấp quỹ | Bổ sung quỹ | Chi | Hoàn quỹ | Bù ứng hộ | Hoàn chi
  commonFundPaymentSource?: string; // L: Tiền quỹ | Ứng hộ cá nhân
  commonFundCounterStatementKey?: string; // M: Khóa sao kê đối ứng
  commonFundVoucherLink?: string; // N: Chứng từ / link
  commonFundBeneficiaryUnit?: string; // O: Đơn vị hưởng chi / dự án
  commonFundOriginalTxId?: string; // P: ID giao dịch gốc (Q-xxxxxx)
  commonFundVoucherStatus?: string; // Q: Chờ kiểm tra | Đã xác nhận | Từ chối
  commonFundOperationKind?:
    | 'actual_fund_expense'
    | 'personal_advance_expense'
    | 'advance_reimbursement'
    | 'expense_refund'
    | 'planned_unpaid';
  status: 'draft' | 'pending' | 'approved' | 'paid' | 'rejected';
  version: number;
  updatedAt: string;
}

export interface BankAccountRecord {
  id: string;
  accountCode: string; // Can be duplicated across different entityIds
  entityId: string;
  bankName: string;
  accountNumber: string;
  openingBalance: number;
  openingBalanceDate: string; // YYYY-MM-DD
}

export interface BankStatementCheckpoint {
  id: string; // Deterministic `${accountId}__${monthKey}`
  accountId: string;
  accountCode: string;
  entityId: string;
  monthKey: string; // YYYY-MM
  statementDate: string; // YYYY-MM-DD (ngày chốt sao kê)
  bankClosingBalance: number; // Số dư cuối kỳ theo nguồn sao kê ngân hàng
  sourceLabel: string; // VD: "Sao kê Vietcombank T11/2026"
  sourceRef?: string; // Mã chứng từ / số tham chiếu sao kê
  recordedByUid: string;
  recordedByEmail?: string;
  updatedAt: string;
}

export interface TransactionRecord extends SourceProvenanceFields, AppEnrichmentAndReviewFields {
  id: string;
  statementCode?: string;
  accountId: string;
  accountCode: string;
  entityId: string;
  date: string; // YYYY-MM-DD
  direction: 'inflow' | 'outflow';
  amount: number;
  description: string;
  flowGroup?: CashflowGroup;
  otherFlowCategory?: string;
  contractId?: string;
  installmentCode?: string;
  expectedDueDate?: string;
  expenseId?: string;
  transferGroupCode?: string; // Shared pairing code for internal transfers
  adjustmentOfId?: string; // Reference to original locked transaction
  adjustmentReason?: string; // Mandatory reason for locked-period adjustment or unlocked edit
  investmentId?: string; // Link to InvestmentRecord to prevent double-counting
  investmentCashflowId?: string; // Link to specific InvestmentCashflowEvent
  confirmedByAccounting: boolean;
  updatedAt: string;
}

export interface ReceiptAllocationRecord extends SourceProvenanceFields {
  id: string;
  entityId: string;
  /** Liên kết tới giao dịch gốc (Firestore doc ID hoặc KNA_ROW_ID trên tab Giao dịch thu chi) */
  linkedTransactionId?: string;
  /** Mã sao kê ngân hàng để ghép với giao dịch gốc khi chưa có ID giao dịch */
  statementCode?: string;
  /** ID hợp đồng đã phân giải trong cùng pháp nhân */
  contractId?: string;
  /** Mã hợp đồng nhập trên tab Tiền thực nhận */
  contractCode: string;
  /** Mã đợt thu (VD: D01, DOT-1) */
  installmentCode?: string;
  /** Số tiền phân bổ từ giao dịch vào hợp đồng/đợt thu */
  allocatedAmount: number;
  /** Ngày thực nhận ghi chú trên tab Tiền thực nhận */
  receiptDate?: string;
  /** Ngày dự báo tham chiếu (nếu có) */
  expectedDueDate?: string;
  description?: string;
  updatedAt: string;
}

export type AllocationResolutionStatus =
  | 'matched'
  | 'capped_over_allocation'
  | 'blocked_over_allocation'
  | 'unmatched_missing_link'
  | 'unmatched_tx_not_found'
  | 'unmatched_tx_not_inflow'
  | 'unmatched_entity_mismatch'
  | 'unmatched_ambiguous_statement'
  | 'invalid_contract'
  | 'invalid_installment';

export interface AllocationCandidateSuggestion {
  transactionId: string;
  knaRowId?: string;
  statementCode?: string;
  date: string;
  amount: number;
  remainingUnallocated: number;
  description: string;
  score: number;
  matchReason: string;
}

export interface ResolvedReceiptAllocation {
  allocation: ReceiptAllocationRecord;
  status: AllocationResolutionStatus;
  isApplied: boolean;
  appliedAmount: number;
  blockedExcessAmount: number;
  matchedTransaction?: TransactionRecord;
  matchedBy?: 'transaction_id' | 'kna_row_id' | 'statement_code';
  matchedContract?: ContractRecord;
  reasonMessage?: string;
  suggestions: AllocationCandidateSuggestion[];
  effectiveDate: string;
  expectedDueDate: string;
  delayDays: number | null;
}

export interface TransactionAllocationSummary {
  transaction: TransactionRecord;
  totalDeclaredAllocated: number;
  totalAppliedAllocated: number;
  blockedExcessAmount: number;
  unallocatedAmount: number;
  isOverAllocated: boolean;
  allocationCount: number;
  allocations: ResolvedReceiptAllocation[];
}

export interface ReceiptAllocationAnalysis {
  resolvedAllocations: ResolvedReceiptAllocation[];
  appliedAllocations: ResolvedReceiptAllocation[];
  unmatchedAllocations: ResolvedReceiptAllocation[];
  overAllocatedAllocations: ResolvedReceiptAllocation[];
  transactionSummaries: TransactionAllocationSummary[];
  overAllocatedTransactions: TransactionAllocationSummary[];
  unallocatedOperatingTransactions: TransactionAllocationSummary[];
  totalOperatingInflowCash: number;
  totalAppliedAllocatedCash: number;
  totalUnallocatedOperatingCash: number;
  totalBlockedExcessAmount: number;
  totalUnmatchedDeclaredAmount: number;
}

export type InvestmentMaturityAction = 'rollover' | 'withdraw' | 'none';

export interface InvestmentRecord
  extends SourceProvenanceFields,
    AppEnrichmentAndReviewFields,
    SheetWriteTrackingFields {
  id: string;
  code: string;
  entityId: string;
  assetClass: InvestmentAssetClass;
  name: string;
  institution: string;
  principalAmount: number;
  currentValue: number;
  expectedYieldPct: number;
  realizedIncome: number;
  startDate: string; // YYYY-MM-DD
  maturityDate: string; // YYYY-MM-DD or '' (open-ended, default for stocks & funds)
  maturityAction?: InvestmentMaturityAction; // Default 'rollover' if fixed-term, 'none' if open-ended
  estimatedTaxFeePct?: number; // % thuế/phí dự kiến khi nhận lãi/rút vốn
  status: 'active' | 'matured' | 'pending';
  note?: string;
  updatedAt: string;
}

export type InvestmentCashflowEventType =
  | 'dividend_or_interest'
  | 'planned_redemption'
  | 'principal_maturity'
  | 'tax_or_fee';

export type InvestmentCashflowHandling = 'withdraw_to_cash' | 'rollover' | 'reinvest';

export interface InvestmentCashflowEvent {
  id: string;
  investmentId: string;
  investmentCode: string;
  entityId: string;
  eventType: InvestmentCashflowEventType;
  title: string;
  scheduledDate: string; // YYYY-MM-DD
  grossAmount: number;
  taxAndFeeAmount: number;
  handling: InvestmentCashflowHandling;
  status: 'planned' | 'settled' | 'cancelled';
  settledTransactionId?: string;
  settledAmount?: number;
  note?: string;
  createdByUid: string;
  updatedAt: string;
}

export type OverdueOutcomeType =
  | 'full_collection'
  | 'discounted_settlement'
  | 'written_off';

export interface OverdueReceivableAssessment {
  id: string; // Deterministic `${contractId}__${canonicalInstallmentCode}`
  contractId: string;
  contractCode: string;
  entityId: string;
  installmentCode: string;
  outcome: OverdueOutcomeType;
  discountPct: number; // 0 for full_collection, 1..99 for discounted_settlement, 100 for written_off
  expectedDate: string; // YYYY-MM-DD or '' (if empty, placed in unscheduled list)
  note?: string;
  assessedByUid: string;
  assessedByName: string;
  assessedByEmail?: string;
  updatedAt: string;
}

export type AuditLogAction =
  | 'lock_period'
  | 'unlock_period'
  | 'relock_period'
  | 'create_adjustment_transaction'
  | 'update_locked_transaction'
  | 'sync_preserved_app_enrichment'
  | 'acknowledge_sync_review'
  | 'update_investment_app_policy'
  | 'retire_legacy_manual_investment'
  | 'reconcile_receipt_allocation'
  | 'revert_receipt_reconciliation'
  | 'approve_receivable_reduction';

export interface AuditLogRecord {
  id: string;
  action: AuditLogAction;
  targetType: 'workspace' | 'transaction' | 'investment' | 'receipt_allocation' | 'contract';
  targetId: string;
  entityId?: string;
  reason: string;
  summary: string;
  beforeSnapshot?: string;
  afterSnapshot?: string;
  actorUid: string;
  actorEmail: string;
  actorName: string;
  createdAt: string;
}

export type FeedbackCategory = 'sheet_error' | 'metric_request' | 'ux_suggestion';

export type FeedbackStatus = 'open' | 'in_progress' | 'resolved';

export interface FeedbackItem {
  id: string;
  category: FeedbackCategory;
  title: string;
  referenceCode?: string;
  entityId?: string;
  details: string;
  status: FeedbackStatus;
  submittedByUid: string;
  submittedByName: string;
  submittedByEmail: string;
  adminNote?: string;
  createdAt: string;
  updatedAt: string;
}

export type SubmissionLineType =
  | 'contract_new'
  | 'contract_due_date'
  | 'expense_new'
  | 'receipt_actual';

export interface SubmissionLine {
  lineId: string;
  lineType: SubmissionLineType;
  entityId: string;
  department: string;
  code: string;
  knaRowId?: string;
  counterpartyOrVendor: string;
  description: string;
  amount: number;
  dueDate: string; // YYYY-MM-DD or ''
  installmentCode?: string;
  targetContractId?: string;
  category?: string;
}

export interface SubmissionRecord {
  id: string;
  title: string;
  sourceMethod: 'manual' | 'ai' | 'sheets';
  submittedByUid: string;
  submittedByName: string;
  submitterRole: UserRole;
  department: string;
  entityId: string;
  status: 'draft' | 'pending' | 'approved' | 'rejected';
  lines: SubmissionLine[];
  version: number;
  reviewNote?: string;
  reviewedByUid?: string;
  createdAt: string;
  updatedAt: string;
}

export type RequiredSheetTabKey =
  | 'contracts'
  | 'receipts'
  | 'expenses'
  | 'transactions'
  | 'investments';

export type PaginatedLedgerCollection =
  | 'contracts'
  | 'receipt_allocations'
  | 'expenses'
  | 'transactions'
  | 'investments';

export interface TabDataQualityReport {
  tabKey: RequiredSheetTabKey;
  expectedLabel: string;
  matchedTabName: string;
  tabGid?: string;
  exists: boolean;
  headerFound: boolean;
  structureValid: boolean;
  missingColumns: string[];
  scannedRows: number;
  scannedColumns: number;
  sourceRows: number;
  validRows: number;
  errorRows: number;
  truncated: boolean;
  writeBackOk: boolean;
  complete: boolean;
  issues: string[];
}

export interface CollectionCompletenessEntry {
  collection: PaginatedLedgerCollection;
  label: string;
  serverCount: number | null;
  loadedCount: number;
  pagesFetched: number;
  isLoading: boolean;
  isComplete: boolean;
  error?: string;
}

export interface EntityKpiAggregate {
  entityId: string;
  currentCash: number;
  totalReceivableRemaining: number;
  overdueReceivableCount: number;
  overdueReceivableAmount: number;
  totalPayableRemaining: number;
  overduePayableCount: number;
  overduePayableAmount: number;
  netPosition: number;
  unallocatedOperatingCash: number;
  unmatchedAllocationCount: number;
  overAllocatedTxCount: number;
  investmentPrincipal: number;
  investmentCurrentValue: number;
  investmentGain: number;
  activeContractCount: number;
  activeExpenseCount: number;
  activeTransactionCount: number;
  activeAllocationCount: number;
  activeInvestmentCount: number;
}

export type CellValueKind = 'empty' | 'zero' | 'valid' | 'invalid';

export interface StrictNumberCellResult {
  kind: CellValueKind;
  value: number | null;
  raw: string;
}

export interface StrictDateCellResult {
  kind: 'empty' | 'valid' | 'invalid';
  value: string | null;
  raw: string;
}

export interface SheetRowValidationIssue {
  id: string;
  tabKey: RequiredSheetTabKey;
  tabName: string;
  rowNumber: number; // 1-based row number in Google Sheet
  knaRowId?: string;
  recordCode?: string;
  field: string;
  rawValue: string;
  severity: 'error' | 'warning';
  message: string;
}

export interface UnpublishedSnapshotNotice {
  attemptedAt: string;
  attemptedSyncVersion: number;
  sourceSpreadsheetTitle?: string;
  reason: string;
  missingTabKeys: RequiredSheetTabKey[];
  invalidStructureTabKeys: RequiredSheetTabKey[];
  totalSourceRows: number;
  totalValidRows: number;
  totalErrorRows: number;
  tabReports: TabDataQualityReport[];
  validationIssues: SheetRowValidationIssue[];
}

export interface ReportAggregateSnapshot {
  id: string;
  syncVersion: number;
  referenceDateISO: string;
  computedAt: string;
  computedBy: 'backend_api' | 'client_fallback' | 'demo';
  sourceSpreadsheetTitle?: string;
  allRequiredTabsValid: boolean;
  missingTabKeys: RequiredSheetTabKey[];
  invalidStructureTabKeys: RequiredSheetTabKey[];
  totalSourceRows: number;
  totalValidRows: number;
  totalErrorRows: number;
  tabReports: TabDataQualityReport[];
  validationIssues?: SheetRowValidationIssue[];
  unpublishedSync?: UnpublishedSnapshotNotice;
  consolidated: EntityKpiAggregate;
  byEntity: Record<string, EntityKpiAggregate>;
  updatedAt: string;
}

export type SyncTriggerSource = 'manual' | 'client_poll' | 'server_scheduler';

export type SyncFailureStage =
  | 'lease'
  | 'auth'
  | 'fetch_sheet'
  | 'validate_structure'
  | 'version_conflict'
  | 'write_firestore'
  | 'publish_snapshot'
  | 'unknown';

export type SyncCompletenessStatus = 'complete' | 'incomplete' | 'error' | 'never_synced';

export type SyncExecutionMode = 'server_autonomous' | 'server_assisted_user_token';

export type DataFreshnessStatus = 'fresh' | 'stale' | 'unconnected' | 'demo';

export interface DataFreshnessInfo {
  status: DataFreshnessStatus;
  minutesSinceSuccess: number | null;
  staleThresholdMinutes: number;
  label: string;
}

export interface LowestBalancePoint {
  amount: number;
  weekIndex: number;
  weekLabel: string;
  startDate: string;
  endDate: string;
}

export interface SyncBatchRecord {
  id: string;
  source: SheetSourceKey | 'master_export' | 'live_sheet' | 'demo_sample';
  status: 'preview' | 'in_progress' | 'completed' | 'partial_error' | 'failed';
  totalRows: number;
  processedRows: number;
  errorCount: number;
  sourceRows?: number;
  validRows?: number;
  allRequiredTabsValid?: boolean;
  trigger?: SyncTriggerSource;
  basePublishedVersion?: number;
  targetVersion?: number;
  failedStage?: SyncFailureStage;
  errorDetails?: string;
  startedAt?: string;
  finishedAt?: string;
  actorEmail?: string;
  executionMode?: SyncExecutionMode;
  summary?: string;
  createdByUid: string;
  createdAt: string;
}

export interface SyncStateRecord {
  id: string;
  status: 'idle' | 'running' | 'completed' | 'partial_error' | 'failed';
  publishedSyncVersion: number;
  leaseId?: string;
  leaseOwnerUid?: string;
  leaseOwnerEmail?: string;
  leaseAcquiredAt?: string;
  leaseExpiresAt?: string;
  inProgressBatchId?: string;
  inProgressTargetVersion?: number;
  lastAttemptAt?: string;
  lastAttemptBatchId?: string;
  lastAttemptStatus?: 'completed' | 'partial_error' | 'failed' | 'conflict_skipped';
  lastAttemptTrigger?: SyncTriggerSource;
  lastAttemptByEmail?: string;
  lastAttemptSummary?: string;
  lastAttemptFailedStage?: SyncFailureStage;
  lastSuccessAt?: string;
  lastSuccessBatchId?: string;
  lastSuccessVersion?: number;
  completenessStatus: SyncCompletenessStatus;
  consecutiveFailures: number;
  nextRetryAfterAt?: string;
  pausedDueToAuthError: boolean;
  updatedAt: string;
}

export interface ServerMissingIntegration {
  key: string;
  label: string;
  detail: string;
  envHint: string;
}

export interface ServerSyncCapabilities {
  serverOrchestratorReady: boolean;
  serverServiceAccountConfigured: boolean;
  serverSchedulerConfigured: boolean;
  firestoreServerWriterConfigured: boolean;
  activeExecutionMode: SyncExecutionMode;
  missingIntegrations: ServerMissingIntegration[];
  pollingDescription: string;
  checkedAt: string;
}

export interface BusinessKeyRecord {
  id: string; // Safe deterministic Firestore doc ID
  ledgerType: LedgerCategory;
  entityId: string;
  normalizedCode: string;
  recordId: string;
  updatedAt: string;
}

export type UnifiedPaymentStatus =
  | 'upcoming' // Chưa đến hạn
  | 'unpaid' // Chưa thu
  | 'partial' // Thu một phần
  | 'paid' // Đã thu đủ
  | 'overpaid' // Thu thừa
  | 'overdue_unpaid' // Quá hạn chưa thu
  | 'overdue_partial' // Quá hạn còn thiếu
  | 'pending_reconciliation' // Chờ đối soát
  | 'pending_allocation' // Chờ phân bổ
  | 'reduction_settled'; // Đã xử lý giảm trừ

export type UnifiedPaymentStatusTone = 'success' | 'info' | 'warning' | 'danger' | 'neutral';

/**
 * Lớp đối soát & phân bổ lại nội bộ do Admin xác nhận trên Finance Hub.
 * Tuyệt đối KHÔNG ghi đè dữ liệu gốc trên Google Sheets; giữ nguyên mã đợt gốc (VD: DOT-99) để kiểm toán.
 */
export interface ReconciliationAllocationSplit {
  installmentCode: string;
  amount: number;
}

export type PendingReconciliationBasis =
  | 'expected_due_date_match'
  | 'overdue_open_installment'
  | 'contract_wide_ambiguous';

export interface InstallmentReconciliationContext {
  code: 'PENDING_RECONCILIATION_INVALID_INSTALLMENT';
  unallocatedAmount: number;
  invalidInstallmentCodes: string[];
  statementCodes: string[];
  basis: PendingReconciliationBasis;
}

export interface ReconciliationConflictWarning {
  overrideId: string;
  sourceRecordId: string;
  statementCode?: string;
  contractId: string;
  contractCode: string;
  conflictType: 'sheet_source_already_fixed' | 'source_amount_reduced';
  sheetInstallmentCode: string;
  overrideTargetCodes: string[];
  sheetAmount: number;
  overrideAmount: number;
  message: string;
}

export interface ReconciliationAllocationOverride {
  id: string; // Deterministic `recon__${sourceRecordId}`
  sourceKind: 'receipt_allocation' | 'transaction';
  sourceRecordId: string;
  statementCode?: string;
  entityId: string;
  contractId: string;
  contractCode: string;
  originalInstallmentCode: string;
  targetInstallmentCode: string;
  reconciledAmount: number;
  allocations?: ReconciliationAllocationSplit[]; // Hỗ trợ phân bổ 1 giao dịch cho nhiều đợt
  sourceReceiptAmount?: number; // Số tiền gốc của giao dịch tại thời điểm đối soát (phát hiện xung đột sync)
  sourceSyncVersion?: number;
  reason: string;
  reconciledByUid: string;
  reconciledByEmail: string;
  reconciledByName: string;
  reconciledAt: string;
  status: 'active' | 'reverted';
  revertedAt?: string;
  revertedByUid?: string;
  revertedByEmail?: string;
  revertReason?: string;
}

/**
 * Quyết định giảm trừ công nợ chính thức đã được phê duyệt (tách biệt hoàn toàn khỏi kịch bản thu hồi 95% của dự báo).
 */
export interface ApprovedReceivableReduction {
  id: string;
  entityId: string;
  contractId: string;
  contractCode: string;
  installmentCode: string;
  approvedReductionAmount: number;
  reason: string;
  decisionRef?: string;
  approvedByUid: string;
  approvedByEmail: string;
  approvedAt: string;
  status: 'active' | 'reverted';
}

export interface ComputedInstallmentState {
  code: string;
  label: string;
  dueDate: string;
  expectedAmount: number;
  pendingDueDate?: string;
  directReceived: number;
  overpaymentOffset: number; // Cấn trừ thu dư từ đợt hợp lệ khác trong cùng HĐ
  approvedReductionAmount: number; // Chỉ > 0 khi có quyết định giảm trừ chính thức đã phê duyệt
  totalApplied: number;
  remaining: number;
  isOverdue: boolean;
  isPaid: boolean; // True DUY NHẤT khi remaining === 0 và tiền hợp lệ + giảm trừ duyệt >= expectedAmount
  validReceiptDate: string; // Ngày thực nhận mới nhất từ chứng từ hợp lệ của chính đợt này ('' nếu chưa có)
  hasPendingReconciliation: boolean; // True khi HĐ có khoản thu sai mã đợt chưa phân bổ cản trở chốt trạng thái đợt
  reconciliationNote?: string; // Chuỗi trung tính không chứa số tiền (dùng formatReconciliationNoticeForAudience cho nội dung theo quyền)
  reconciliationContext?: InstallmentReconciliationContext;
  unifiedStatus: UnifiedPaymentStatus;
  unifiedStatusLabel: string;
  unifiedStatusTone: UnifiedPaymentStatusTone;
  status: 'paid' | 'partial' | 'overdue' | 'unscheduled' | 'upcoming';
}

export interface UnmatchedInstallmentWarning {
  transactionId: string;
  allocationId?: string;
  sourceKind?: 'receipt_allocation' | 'transaction';
  statementCode?: string;
  date: string;
  expectedDueDate?: string;
  amount: number;
  originalReceiptAmount?: number;
  installmentCode: string;
  description: string;
}

export interface ComputedContractSummary {
  contract: ContractRecord;
  installmentStates: ComputedInstallmentState[];
  totalDirectReceived: number;
  allocatedToValidInstallments: number; // Tổng đã phân bổ vào các đợt hợp lệ trong lịch
  invalidInstallmentAmount: number; // Khoản thu khớp HĐ nhưng sai mã đợt (VD: DOT-99) — chờ đối soát/phân bổ
  unallocatedContractAmount: number; // Tổng tiền khớp HĐ chưa phân bổ đợt hợp lệ
  approvedReductionTotal: number; // Tổng giảm trừ công nợ đã phê duyệt chính thức
  totalAppliedToSchedule: number;
  totalInstallmentUnpaid: number; // Tổng remaining của từng đợt theo lịch
  totalRemaining: number; // Công nợ ròng toàn HĐ = max(0, giá trị HĐ - tổng đã thu hợp lệ HĐ - giảm trừ duyệt)
  contractOverpayment: number; // Thu dư vượt toàn bộ giá trị hợp đồng
  hasUnscheduledBalance: boolean;
  hasPendingReconciliation: boolean;
  pendingReconciliationBasis?: PendingReconciliationBasis;
  isOverdue: boolean;
  nextOpenDueDate: string;
  unifiedStatus: UnifiedPaymentStatus;
  unifiedStatusLabel: string;
  unifiedStatusTone: UnifiedPaymentStatusTone;
  status: 'completed' | 'overdue' | 'missing_date' | 'in_progress';
  unmatchedWarnings: UnmatchedInstallmentWarning[];
  reconciliationConflicts: ReconciliationConflictWarning[];
}

export interface ComputedExpenseMetrics {
  effectiveObligation: number; // Ưu tiên Số phát sinh (O) nếu có, ngược lại dùng Số dự kiến (N)
  variance: number; // Chênh lệch (X) = O - N
  remainingExpected: number; // Còn dự kiến chi (Y) = max(0, effectiveObligation - actualPaidAmount)
  isOverdue: boolean;
  needsAttention: boolean;
}

export interface ReceiptTimelinessRow {
  transactionId: string;
  allocationId?: string;
  linkedTxKnaRowId?: string;
  date: string;
  expectedDueDate: string;
  delayDays: number | null; // Số dương = thu sau ngày dự báo
  bucket: 'early_or_ontime' | 'late_1_7' | 'late_over_7' | 'no_due_date';
  amount: number;
  declaredAmount?: number;
  blockedExcessAmount?: number;
  status?: AllocationResolutionStatus;
  contractId: string;
  contractCode: string;
  counterparty: string;
  installmentCode: string;
  entityId: string;
  statementCode?: string;
}

export type ReconciliationStatus = 'no_data' | 'unreconciled' | 'discrepancy' | 'reconciled';

export type InternalTransferStatus =
  | 'matched'
  | 'cross_period'
  | 'missing_leg'
  | 'amount_mismatch'
  | 'missing_code'
  | 'unverified_leg';

export interface AccountMonthlyReconciliation {
  accountId: string;
  accountCode: string;
  entityId: string;
  bankName: string;
  monthKey: string;
  openingBalance: number;
  openingBasisNote: string;
  totalInflow: number;
  totalOutflow: number;
  ledgerClosingBalance: number;
  bankClosingBalance: number | null;
  bankVariance: number | null; // ledgerClosingBalance - bankClosingBalance
  checkpoint?: BankStatementCheckpoint;
  transactionCount: number;
  unconfirmedCount: number;
  missingStatementCodeCount: number;
  unconfirmedGrossVolume: number; // Tổng |số tiền| giao dịch chưa xác nhận (không bù trừ dương/âm)
  status: ReconciliationStatus;
  statusLabel: string;
  statusReason: string;
}

export interface MonthlyReconciliationRow {
  monthIndex: number; // 1..12
  monthKey: string; // YYYY-MM
  label: string; // T1..T12
  operatingIn: number;
  operatingOut: number;
  otherIn: number;
  otherOut: number;
  internalIn: number;
  internalOut: number;
  netFlow: number;
  /** Chênh có dấu giữ tương thích ngược; KHÔNG dùng bằng 0 làm bằng chứng đã đối chiếu */
  unreconciledDelta: number;
  transactionCount: number;
  // 1) Kiểm tra nhất quán nội bộ (tách riêng khỏi đối chiếu sao kê)
  unconfirmedCount: number;
  unconfirmedGrossVolume: number;
  missingStatementCodeCount: number;
  matchedInternalEliminatedVolume: number;
  crossPeriodInternalNet: number;
  unmatchedInternalNet: number;
  unverifiedInternalInflowExcluded: number;
  transferExceptionCount: number;
  internalConsistencyStatus: 'no_data' | 'ok' | 'issues';
  internalConsistencyReason: string;
  // 2) Đối chiếu sao kê ngân hàng theo tài khoản (Đầu + Thu - Chi = Cuối NH)
  accountsInScopeCount: number;
  accountsActiveInMonthCount: number;
  accountsWithCheckpointCount: number;
  accountsReconciledCount: number;
  totalAbsoluteBankVariance: number;
  bankReconciliationStatus: ReconciliationStatus;
  bankReconciliationReason: string;
  // Trạng thái tổng hợp cuối cùng của tháng (chỉ 'reconciled' khi đủ cả 1 & 2)
  reconciliationStatus: ReconciliationStatus;
  reconciliationStatusLabel: string;
  accountReconciliations: AccountMonthlyReconciliation[];
}

export type ForecastScenarioPreset = 'base' | 'conservative' | 'optimistic';

export interface AccountCutoffBalance {
  accountId: string;
  accountCode: string;
  entityId: string;
  bankName: string;
  openingBalanceDate: string;
  openingBalance: number;
  netActivityToCutoff: number;
  excludedUnverifiedInternalInflow: number;
  closingBalanceAtCutoff: number;
  transactionCount: number;
}

export interface UnscheduledForecastItem {
  id: string;
  kind:
    | 'receivable_missing_date'
    | 'overdue_missing_expected_date'
    | 'contract_unallocated_gap'
    | 'pending_reconciliation'
    | 'expense_missing_date';
  entityId: string;
  code: string;
  subCode?: string;
  party: string;
  amount: number;
  reason: string;
}

export interface PendingReconciliationForecastItem {
  id: string;
  contractId: string;
  contractCode: string;
  entityId: string;
  counterparty: string;
  installmentCode: string;
  originalDueDate: string;
  installmentRemainingAmount: number; // Số phải thu gốc của đợt chưa phân bổ (VD: 180tr)
  unallocatedContractCash: number; // Tiền thực đã vào HĐ nhưng sai mã đợt (VD: 45tr DOT-99)
  netRemainingAfterUnallocatedCash: number; // Phần ròng còn lại không cộng trùng tiền đã vào NH (VD: 135tr)
  warningCodes: string[]; // VD: ['DOT-99']
  reason: string;
}

export interface ForecastInstallmentLineItem {
  id: string;
  contractId: string;
  contractCode: string;
  entityId: string;
  counterparty: string;
  installmentCode: string;
  originalDueDate: string;
  forecastDate: string;
  weekIndex: number | null; // 1..13 if in 13-week window, null if long-term/unscheduled/pending
  placement: 'in_13w_operating' | 'in_13w_overdue' | 'long_term' | 'unscheduled' | 'pending_reconciliation' | 'written_off';
  contractualRemainingAmount: number; // Công nợ hợp đồng còn lại
  projectedCashAmount: number; // Số tiền đưa vào dòng tiền theo kịch bản (VD: 95% của 135tr = 128,25tr)
  assumedRecoveryPct: number;
  unifiedStatus: UnifiedPaymentStatus;
  source: 'project_schedule' | 'overdue_assessment' | 'contract_installment';
}

export interface ProjectForecastScheduleInput {
  contractId: string;
  installmentCode: string;
  effectiveForecastDate: string; // YYYY-MM-DD or ''
  originalPaymentDueDate?: string;
}

export interface LongTermReceivableItem {
  id: string;
  contractId: string;
  contractCode: string;
  entityId: string;
  counterparty: string;
  installmentCode: string;
  expectedDate: string; // YYYY-MM-DD (> endOfWeek13)
  originalDueDate: string;
  remainingAmount: number;
  source: 'project_schedule' | 'contract_installment';
}

export interface OverdueForecastItemDetail {
  assessmentKey: string;
  contractId: string;
  contractCode: string;
  entityId: string;
  counterparty: string;
  owner?: string;
  installmentCode: string;
  originalDueDate: string;
  remainingAmount: number;
  contractualRemainingAmount?: number;
  assessment?: OverdueReceivableAssessment;
  effectiveOutcome: OverdueOutcomeType | 'unassessed' | 'pending_reconciliation';
  assumedRecoveryPct: number; // 0..100
  projectedCashAmount: number;
  projectedLossOrDiscountAmount: number;
  projectedDate: string; // '' if excluded or unscheduled
  assumptionLabel: string;
  includedIn13Week: boolean;
  isPendingReconciliation?: boolean;
  unallocatedContractCash?: number;
}

export interface InvestmentForecastItemDetail {
  id: string;
  investmentId: string;
  investmentCode: string;
  investmentName: string;
  assetClass: InvestmentAssetClass;
  entityId: string;
  eventType: InvestmentCashflowEventType;
  title: string;
  scheduledDate: string;
  grossAmount: number;
  taxAndFeeAmount: number;
  netPlannedAmount: number;
  alreadySettledAmount: number;
  forecastNetCashAmount: number;
  handling: InvestmentCashflowHandling;
  includedIn13Week: boolean;
  exclusionReason?: string;
}

export interface WeeklyForecastBucket {
  weekIndex: number; // 1..13
  label: string; // Tuần 1..Tuần 13
  startDate: string;
  endDate: string;
  openingBalance: number;
  actualInflow: number;
  actualOutflow: number;
  forecastInflow: number;
  forecastOperatingInflow: number;
  forecastOverdueInflow: number;
  forecastInvestmentInflow: number;
  forecastOutflow: number;
  forecastInvestmentOutflow: number;
  netFlow: number;
  closingBalance: number;
}

export interface InternalTransferGroupStatus {
  groupCode: string;
  outflows: TransactionRecord[];
  inflows: TransactionRecord[];
  totalOutflow: number;
  totalInflow: number;
  /** True chỉ khi đủ 2 vế, khớp tiền, đủ chứng từ và cùng kỳ tháng */
  isMatched: boolean;
  status: InternalTransferStatus;
  statusLabel: string;
  monthsSpan: string[]; // Danh sách YYYY-MM của các vế
  isSameMonth: boolean;
  hasAllVouchers: boolean;
  unverifiedLegCount: number;
  unverifiedInflowAmount: number;
  inTransitOutflowAmount: number;
  difference: number;
}

export interface CashBalanceBridge {
  entityFilter: string;
  referenceDateISO: string;
  effectiveOpeningDate: string;
  accountOpeningDateSummary: string;
  accountBalances: AccountCutoffBalance[];
  unassignedAccountTxCount: number;
  cashbookOpeningTotal: number;
  workspaceOpeningAdjustment: number;
  forecastBaseOpening: number;
  priorMonthsNetBeforeOpeningDate: number;
  operatingNetInWindow: number;
  otherFinanceNetInWindow: number;
  eliminatedMatchedInternalVolume: number;
  internalExceptionNetInWindow: number;
  excludedUnverifiedInternalInflow: number;
  inTransitInternalOutflow: number;
  sameOrFutureDayNet: number;
  reconciledForecastOpeningCash: number;
  ledgerCashIncludingUnverified: number;
}

export interface SheetValidationIssue {
  rowNumber: number;
  field: string;
  message: string;
}

export interface SuspectedDuplicateEntry {
  id: string;
  codeOrDesc: string;
  date: string;
  amount: number;
  knaRowId?: string;
  sourceTabName?: string;
  syncStatus?: SyncRecordStatus;
}

export interface SuspectedDuplicateGroup {
  id: string;
  recordType: 'transaction' | 'contract' | 'expense';
  entityId: string;
  severity: 'high' | 'medium';
  reason: string;
  summaryLabel: string;
  entries: SuspectedDuplicateEntry[];
}
