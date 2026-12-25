import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  canUserSelfUpdateProfileKeys,
  isBootstrapAdminEmail,
  PROTECTED_RBAC_PROFILE_KEYS,
  resolveEffectiveSessionAccess,
  validateAdminAllowlistMutation,
} from './accessControl.ts';
import {
  BOOTSTRAP_ADMIN_EMAIL,
  buildInitialDemoBusinessKeys,
  DASHBOARD_PRESETS,
  DEMO_BANK_ACCOUNTS,
  DEMO_BANK_STATEMENT_CHECKPOINTS,
  DEMO_CONTRACTS,
  DEMO_EXPENSES,
  DEMO_RECEIPT_ALLOCATIONS,
  DEMO_REFERENCE_DATE,
  DEMO_SUBMISSIONS,
  DEMO_SYNC_BATCHES,
  DEMO_TRANSACTIONS,
  DEMO_USERS,
  DEMO_WORKSPACE,
} from './demoData.ts';
import {
  addMonthsISO,
  addPaymentTermToDate,
  analyzeReceiptAllocations,
  buildBankStatementCheckpointId,
  buildBusinessKeyDocId,
  buildEmailDocId,
  buildGoogleSheetTabUrl,
  buildOverdueAssessmentKey,
  canonicalBusinessKeySegment,
  compute13WeekForecast,
  computeCashBalanceBridge,
  computeContractSummary,
  computeEntityCurrentCash,
  computeExpenseMetrics,
  computeInternalTransferGroups,
  computeMonthlyReconciliation,
  computeReceiptTimeliness,
  DATA_EDIT_GOVERNANCE_RULES,
  detectSuspectedDuplicates,
  evaluateDataFreshness,
  filterSubmissionsForUser,
  findLowest13WeekBalance,
  getLastDayOfMonth,
  getLastFridayOfMonthISO,
  hasTransactionVoucherEvidence,
  isDateLocked,
  isDateWithinActiveUnlockWindow,
  isExcludedUnverifiedInternalInflow,
  isSheetManagedRecord,
  isValidCalendarDate,
  LIVE_STALE_THRESHOLD_MINUTES,
  parseFinancialNumber,
  parseStrictDateCell,
  parseStrictFinancialCell,
  safeExternalUrl,
  validateSheetMatrix,
} from './engine.ts';
import {
  buildDocIdFromKnaRowId,
  buildSheetChunkRanges,
  columnIndexToA1,
  evaluateRequiredTabsCompleteness,
  MAX_CONTRACT_PERIODS,
  mergeSheetRowChunks,
  parseContractsSheetRows,
  parseExpensesSheetRows,
  parseInvestmentsSheetRows,
  parseTransactionDirection,
  parseTransactionsAndReceiptsRows,
  resolveBankAccountStrict,
  resolveEntityStrict,
  type SheetTabSnapshots,
} from '../lib/googleSheetsSync.ts';
import {
  attachUnpublishedSyncNotice,
  computeReportAggregateSnapshot,
  paginateRows,
} from './reportAggregation.ts';
import {
  classifySyncError,
  computeNextSyncBackoff,
  deriveFourSyncIndicators,
  evaluateLeaseAcquisition,
  evaluatePublishCommit,
  fetchWithRetryBackoff,
  SYNC_MAX_BACKOFF_MS,
  SyncHttpError,
} from './syncReliability.ts';
import {
  acquireServerSingleFlight,
  getServerSyncCapabilities,
  releaseServerSingleFlight,
  verifySchedulerSecret,
} from '../server/syncOrchestrator.ts';
import { computeSheetSyncPlan, stripUndefined } from '../lib/firestoreStore.ts';
import {
  approveSubmissionTransactional,
  LedgerServiceError,
  type LedgerStoreState,
  updateSubmissionLineTransactional,
  upsertLedgerRecordTransactional,
} from './ledgerService.ts';
import type {
  BankAccountRecord,
  ContractRecord,
  ExpenseRecord,
  InvestmentCashflowEvent,
  InvestmentRecord,
  OverdueReceivableAssessment,
  ReceiptAllocationRecord,
  SubmissionRecord,
  TransactionRecord,
} from './types.ts';

const TEST_SUBMISSIONS: SubmissionRecord[] = [
  {
    id: 'sub-2026-001',
    title: 'Đề xuất bổ sung HĐ-2026-015',
    sourceMethod: 'manual',
    submittedByUid: 'demo-dept-sales',
    submittedByName: 'Phòng Kinh doanh',
    submitterRole: 'department',
    department: 'Kinh doanh',
    entityId: 'KNA-HOLDINGS',
    status: 'pending',
    lines: [
      {
        lineId: 'line-1',
        lineType: 'contract_new',
        entityId: 'KNA-HOLDINGS',
        department: 'Kinh doanh',
        code: 'HD-2026-015',
        counterpartyOrVendor: 'Khách hàng Mới',
        description: 'Gói tư vấn Q1',
        amount: 250_000_000,
        dueDate: '2026-12-28',
      },
    ],
    version: 1,
    createdAt: '2026-12-10T08:00:00+07:00',
    updatedAt: '2026-12-10T08:00:00+07:00',
  },
  {
    id: 'sub-2026-002',
    title: 'Hồ sơ trộn hai pháp nhân',
    sourceMethod: 'sheets',
    submittedByUid: 'demo-admin',
    submittedByName: 'Admin',
    submitterRole: 'admin',
    department: 'Vận hành',
    entityId: 'KNA-TRADING',
    status: 'pending',
    lines: [
      {
        lineId: 'line-a',
        lineType: 'expense_new',
        entityId: 'KNA-HOLDINGS',
        department: 'Kinh doanh',
        code: 'CP-MIX-01',
        counterpartyOrVendor: 'NCC A',
        description: 'Khoản A',
        amount: 10_000_000,
        dueDate: '2026-12-20',
      },
      {
        lineId: 'line-b',
        lineType: 'expense_new',
        entityId: 'KNA-TRADING',
        department: 'Vận hành',
        code: 'CP-MIX-02',
        counterpartyOrVendor: 'NCC B',
        description: 'Khoản B',
        amount: 20_000_000,
        dueDate: '2026-12-22',
      },
    ],
    version: 1,
    createdAt: '2026-12-10T09:00:00+07:00',
    updatedAt: '2026-12-10T09:00:00+07:00',
  },
];

function makeStore(): LedgerStoreState {
  return {
    contracts: structuredClone(DEMO_CONTRACTS),
    expenses: structuredClone(DEMO_EXPENSES),
    transactions: structuredClone(DEMO_TRANSACTIONS),
    submissions: structuredClone(DEMO_SUBMISSIONS.length > 0 ? DEMO_SUBMISSIONS : TEST_SUBMISSIONS),
    businessKeys: buildInitialDemoBusinessKeys(),
    users: structuredClone(DEMO_USERS),
    txEpoch: 1,
  };
}

describe('Thu dư hợp đồng & lịch đợt thu (chuẩn kiểm chứng 11/12/2026)', () => {
  it('Thu 60 triệu cho đợt 50 triệu trên HĐ 100 triệu: 10 triệu cấn trừ đợt tiếp theo, công nợ và dự báo cùng còn 40 triệu', () => {
    const contract: ContractRecord = {
      id: 'c-test-1',
      code: 'HD-TEST-01',
      entityId: 'KNA-HOLDINGS',
      department: 'Kinh doanh',
      counterparty: 'Đối tác A',
      title: 'Kiểm thử thu dư một phần',
      totalValue: 100_000_000,
      installments: [
        { code: 'DOT-1', label: 'Đợt 1', dueDate: '2026-12-05', expectedAmount: 50_000_000 },
        { code: 'DOT-2', label: 'Đợt 2', dueDate: '2026-12-20', expectedAmount: 50_000_000 },
      ],
      version: 1,
      updatedAt: '2026-12-01',
    };
    const receipts: TransactionRecord[] = [
      {
        id: 'tx-1',
        accountId: 'acc-1',
        accountCode: 'VCB-01',
        entityId: 'KNA-HOLDINGS',
        date: '2026-12-05',
        direction: 'inflow',
        amount: 60_000_000,
        description: 'Thu 60tr cho đợt 1',
        contractId: 'c-test-1',
        installmentCode: 'DOT-1',
        confirmedByAccounting: true,
        updatedAt: '2026-12-05',
      },
    ];

    const summary = computeContractSummary(contract, receipts, DEMO_REFERENCE_DATE);
    // Chứng từ gốc vẫn 60tr, đợt 1 đã đủ, đợt 2 được cấn trừ 10tr và còn thiếu 40tr
    expect(receipts[0].amount).toBe(60_000_000);
    expect(summary.installmentStates[0].directReceived).toBe(60_000_000);
    expect(summary.installmentStates[0].remaining).toBe(0);
    expect(summary.installmentStates[1].overpaymentOffset).toBe(10_000_000);
    expect(summary.installmentStates[1].remaining).toBe(40_000_000);
    expect(summary.totalRemaining).toBe(40_000_000);
    expect(summary.contractOverpayment).toBe(0);

    // Dự báo 13 tuần phải còn đúng 40 triệu
    const forecast = compute13WeekForecast({
      openingBalanceAmount: 0,
      openingBalanceDate: '2026-12-01',
      startDateISO: DEMO_REFERENCE_DATE,
      entityFilter: 'KNA-HOLDINGS',
      contracts: [contract],
      expenses: [],
      transactions: receipts,
      bankAccounts: DEMO_BANK_ACCOUNTS,
      referenceDateISO: DEMO_REFERENCE_DATE,
    });
    expect(forecast.totalForecastInflow).toBe(40_000_000);
  });

  it('Thu 120 triệu cho HĐ 100 triệu: công nợ = 0, dư 20 triệu theo dõi riêng, không dự báo thu thêm và không cấn sang HĐ khác', () => {
    const hd2 = DEMO_CONTRACTS.find((c) => c.id === 'hd-kna-002')!;
    const summary = computeContractSummary(hd2, DEMO_TRANSACTIONS, DEMO_REFERENCE_DATE);
    expect(summary.totalRemaining).toBe(0);
    expect(summary.contractOverpayment).toBe(20_000_000);
    expect(summary.status).toBe('completed');

    const forecast = compute13WeekForecast({
      openingBalanceAmount: 0,
      openingBalanceDate: '2026-12-01',
      startDateISO: DEMO_REFERENCE_DATE,
      entityFilter: 'KNA-TRADING',
      contracts: [hd2],
      expenses: [],
      transactions: DEMO_TRANSACTIONS,
      bankAccounts: DEMO_BANK_ACCOUNTS,
      referenceDateISO: DEMO_REFERENCE_DATE,
    });
    expect(forecast.totalForecastInflow).toBe(0);
    expect(forecast.totalContractOverpayment).toBe(20_000_000);
  });

  it('Hợp đồng còn nợ nhưng thiếu ngày dự kiến không bị đánh dấu hoàn tất; đợt chưa có ngày xếp sau khi cấn trừ', () => {
    const hd3 = DEMO_CONTRACTS.find((c) => c.id === 'hd-kna-003')!;
    const summary = computeContractSummary(hd3, DEMO_TRANSACTIONS, DEMO_REFERENCE_DATE);
    expect(summary.totalRemaining).toBe(200_000_000);
    expect(summary.hasUnscheduledBalance).toBe(true);
    expect(summary.status).toBe('missing_date');
    expect(summary.status).not.toBe('completed');
  });

  it('Chứng từ có mã đợt ngoài lịch tạo cảnh báo đối soát', () => {
    const hd4 = DEMO_CONTRACTS.find((c) => c.id === 'hd-kna-004')!;
    const summary = computeContractSummary(hd4, DEMO_TRANSACTIONS, DEMO_REFERENCE_DATE);
    expect(summary.unmatchedWarnings.length).toBe(1);
    expect(summary.unmatchedWarnings[0].installmentCode).toBe('DOT-99');
  });
});

describe('Kiểm tra ngày lịch, định dạng số, chuyển nội bộ & khóa kỳ', () => {
  it('Chặn ngày vô lý 31/02 và nhận ngày lịch hợp lệ + số tiền có dấu phân cách', () => {
    expect(isValidCalendarDate('31/02/2026')).toBe(false);
    expect(isValidCalendarDate('2026-02-31')).toBe(false);
    expect(isValidCalendarDate('28/02/2026')).toBe(true);
    expect(parseFinancialNumber('3.850.000.000')).toBe(3_850_000_000);
    expect(parseFinancialNumber('1,250,500')).toBe(1_250_500);
    expect(parseFinancialNumber('abc123')).toBeNull();
  });

  it('Khóa sửa giao dịch thuộc ngày <= closedThroughDate và ghép chuyển nội bộ theo mã ghép', () => {
    expect(isDateLocked('2026-11-30', DEMO_WORKSPACE.closedThroughDate)).toBe(true);
    expect(isDateLocked('2026-11-28', DEMO_WORKSPACE.closedThroughDate)).toBe(true);
    expect(isDateLocked('2026-12-01', DEMO_WORKSPACE.closedThroughDate)).toBe(false);

    const groups = computeInternalTransferGroups(DEMO_TRANSACTIONS);
    const matched = groups.find((g) => g.groupCode === 'CNB-2026-01');
    const unmatched = groups.find((g) => g.groupCode === 'CNB-2026-02');
    expect(matched?.isMatched).toBe(true);
    expect(unmatched?.isMatched).toBe(false);
  });

  it('Báo lỗi dòng và trường khi dữ liệu Sheets thiếu cột Pháp nhân hoặc sai ngày', () => {
    const res = validateSheetMatrix(
      ['Pháp nhân', 'Mã khoản chi', 'Số tiền', 'Ngày'],
      [
        ['KNA-HOLDINGS', 'CP-99', '50.000.000', '31/02/2026'],
        ['UNKNOWN-ENT', 'CP-100', '10.000.000', '2026-12-20'],
      ],
      new Set(['KNA-HOLDINGS', 'KNA-TRADING']),
    );
    expect(res.parsedRows.length).toBe(0);
    expect(res.issues.some((i) => i.rowNumber === 2 && i.field === 'Ngày')).toBe(true);
    expect(res.issues.some((i) => i.rowNumber === 3 && i.field === 'Pháp nhân')).toBe(true);
  });
});

describe('Chống trùng mã nghiệp vụ (business_keys) & ghi đồng thời', () => {
  const admin = DEMO_USERS[0];

  it('Từ chối tạo trùng mã khác hoa/thường/khoảng trắng; cho phép trùng mã ở hai pháp nhân khác nhau', () => {
    const store = makeStore();
    expect(() =>
      upsertLedgerRecordTransactional({
        state: store,
        actor: admin,
        category: 'contract',
        recordId: 'hd-dup-1',
        payload: {
          code: '  hd-2026-001 ',
          entityId: 'KNA-HOLDINGS',
          counterparty: 'Test',
          totalValue: 10_000_000,
          installments: [{ code: 'DOT-1', label: 'Đ1', dueDate: '2026-12-20', expectedAmount: 10_000_000 }],
        },
      }),
    ).toThrowError(LedgerServiceError);

    // Cùng mã HD-2026-001 nhưng khác pháp nhân KNA-SERVICES => hợp lệ
    const crossEntity = upsertLedgerRecordTransactional({
      state: store,
      actor: admin,
      category: 'contract',
      recordId: 'hd-cross-entity',
      payload: {
        code: 'HD-2026-001',
        entityId: 'KNA-SERVICES',
        counterparty: 'Đối tác Services',
        totalValue: 50_000_000,
        installments: [{ code: 'DOT-1', label: 'Đ1', dueDate: '2026-12-20', expectedAmount: 50_000_000 }],
      },
    });
    expect(crossEntity.record.code).toBe('HD-2026-001');
  });

  it('Đổi mã giải phóng khóa cũ, từ chối đổi sang mã đang tồn tại và kiểm tra dữ liệu cũ chưa có business_keys', () => {
    let store = makeStore();
    // Xóa khóa business_keys của HD-2026-001 để mô phỏng dữ liệu cũ
    store = {
      ...store,
      businessKeys: store.businessKeys.filter((k) => k.recordId !== 'hd-kna-001'),
    };
    expect(() =>
      upsertLedgerRecordTransactional({
        state: store,
        actor: admin,
        category: 'contract',
        recordId: 'hd-new-legacy-check',
        payload: {
          code: 'HD-2026-001',
          entityId: 'KNA-HOLDINGS',
          counterparty: 'Trùng sổ cũ',
          totalValue: 10_000_000,
          installments: [{ code: 'DOT-1', label: 'Đ1', dueDate: '2026-12-20', expectedAmount: 10_000_000 }],
        },
      }),
    ).toThrowError(LedgerServiceError);

    // Đổi mã HD-2026-003 -> HD-2026-003-RENAMED giải phóng khóa HD-2026-003
    const hd3 = store.contracts.find((c) => c.id === 'hd-kna-003')!;
    const renamed = upsertLedgerRecordTransactional({
      state: store,
      actor: admin,
      category: 'contract',
      recordId: hd3.id,
      expectedVersion: hd3.version,
      payload: { ...hd3, code: 'HD-2026-003-RENAMED' },
    });
    expect(
      renamed.state.businessKeys.some(
        (k) => k.entityId === 'KNA-HOLDINGS' && k.normalizedCode === 'HD-2026-003',
      ),
    ).toBe(false);
  });

  it('Hai writer cạnh tranh cùng khóa hoặc tạo trực tiếp rồi duyệt hồ sơ trùng mã: chỉ một bản ghi thành công', () => {
    const store = makeStore();
    // Writer 1 tạo trực tiếp HD-2026-015
    const afterDirect = upsertLedgerRecordTransactional({
      state: store,
      actor: admin,
      category: 'contract',
      recordId: 'hd-direct-race',
      payload: {
        code: 'HD-2026-015',
        entityId: 'KNA-HOLDINGS',
        counterparty: 'Writer 1',
        totalValue: 100_000_000,
        installments: [{ code: 'DOT-1', label: 'Đ1', dueDate: '2026-12-28', expectedAmount: 100_000_000 }],
      },
    });
    // Writer 2 duyệt hồ sơ sub-2026-001 cũng chứa mã HD-2026-015 => bị chặn trùng mã
    expect(() =>
      approveSubmissionTransactional({
        state: afterDirect.state,
        actor: admin,
        submissionId: 'sub-2026-001',
      }),
    ).toThrowError(LedgerServiceError);
  });
});

describe('Phân quyền phạm vi duyệt & khóa phiên bản khi sửa dòng nháp', () => {
  const scopedFinance = {
    uid: 'demo-finance-scoped',
    email: 'finance.holdings@kna.vn',
    displayName: 'Tài chính KNA Holdings',
    role: 'finance' as const,
    entityScopes: ['KNA-HOLDINGS'],
    departmentScopes: ['Kinh doanh'],
    canExportMaster: false,
    active: true,
  };
  const salesDept = {
    uid: 'demo-dept-sales',
    email: 'sales@kna.vn',
    displayName: 'Phòng Kinh doanh',
    role: 'department' as const,
    entityScopes: ['KNA-HOLDINGS'],
    departmentScopes: ['Kinh doanh'],
    canExportMaster: false,
    active: true,
  };
  const admin = DEMO_USERS[0];

  it('Ẩn hồ sơ trộn phạm vi và hồ sơ thiếu dòng đối với người duyệt bị giới hạn phạm vi', () => {
    const emptySub: SubmissionRecord = {
      ...TEST_SUBMISSIONS[0],
      id: 'sub-empty-lines',
      lines: [],
    };
    const visible = filterSubmissionsForUser([...TEST_SUBMISSIONS, emptySub], scopedFinance);
    expect(visible.map((s) => s.id)).toEqual(['sub-2026-001']);

    // Phòng ban chỉ thấy hồ sơ của chính mình
    const deptVisible = filterSubmissionsForUser(TEST_SUBMISSIONS, salesDept);
    expect(deptVisible.every((s) => s.submittedByUid === salesDept.uid)).toBe(true);
  });

  it('Từ chối phiên bản cũ (stale version), sửa ra ngoài phạm vi, hồ sơ đã duyệt, chỉ số dòng sai và payload quá lớn', () => {
    const store = makeStore();

    // Lưu hợp lệ trong phạm vi (v1 -> v2)
    const firstEdit = updateSubmissionLineTransactional({
      state: store,
      actor: scopedFinance,
      submissionId: 'sub-2026-001',
      lineIndex: 0,
      expectedVersion: 1,
      patch: { amount: 255_000_000 },
    });
    expect(firstEdit.submission.version).toBe(2);

    // Bản sửa cũ vẫn gửi expectedVersion: 1 => từ chối 409 STALE_VERSION
    expect(() =>
      updateSubmissionLineTransactional({
        state: firstEdit.state,
        actor: scopedFinance,
        submissionId: 'sub-2026-001',
        lineIndex: 0,
        expectedVersion: 1,
        patch: { amount: 260_000_000 },
      }),
    ).toThrowError(/Phiên bản hồ sơ đã cũ/);

    // Sửa đổi sang pháp nhân ngoài phạm vi (KNA-TRADING) => 403
    expect(() =>
      updateSubmissionLineTransactional({
        state: firstEdit.state,
        actor: scopedFinance,
        submissionId: 'sub-2026-001',
        lineIndex: 0,
        expectedVersion: 2,
        patch: { entityId: 'KNA-TRADING' },
      }),
    ).toThrowError(LedgerServiceError);

    // Chỉ số dòng sai => 400
    expect(() =>
      updateSubmissionLineTransactional({
        state: firstEdit.state,
        actor: scopedFinance,
        submissionId: 'sub-2026-001',
        lineIndex: 99,
        expectedVersion: 2,
        patch: { amount: 100_000 },
      }),
    ).toThrowError(LedgerServiceError);

    // Payload quá lớn (>64KB) => 413
    expect(() =>
      updateSubmissionLineTransactional({
        state: firstEdit.state,
        actor: scopedFinance,
        submissionId: 'sub-2026-001',
        lineIndex: 0,
        expectedVersion: 2,
        patch: { description: 'X'.repeat(70_000) },
      }),
    ).toThrowError(LedgerServiceError);

    // Duyệt xong rồi sửa lại => 409 SUBMISSION_FINALIZED
    const approved = approveSubmissionTransactional({
      state: firstEdit.state,
      actor: admin,
      submissionId: 'sub-2026-001',
    });
    expect(() =>
      updateSubmissionLineTransactional({
        state: approved.state,
        actor: admin,
        submissionId: 'sub-2026-001',
        lineIndex: 0,
        expectedVersion: approved.submission.version,
        patch: { amount: 1_000_000 },
      }),
    ).toThrowError(LedgerServiceError);
  });
});

describe('Quy tắc KNA Sheet (7LV, công thức chi phí X/Y, lệch ngày thu, đối chiếu tháng & Allowlist)', () => {
  it('Tính hạn thanh toán theo quy tắc 7LV (7 ngày làm việc bỏ T7/CN) và ngày lịch', () => {
    // 2026-12-04 là thứ Sáu -> +7 ngày làm việc = 2026-12-15 (thứ Ba)
    expect(addPaymentTermToDate('2026-12-04', '7LV')).toBe('2026-12-15');
    // 10 ngày lịch từ 2026-12-01 -> 2026-12-11
    expect(addPaymentTermToDate('2026-12-01', '10')).toBe('2026-12-11');
  });

  it('Tính chênh lệch chi phí X = O - N và còn dự kiến chi Y = max(0, (O||N) - V)', () => {
    const exp = DEMO_EXPENSES[0];
    const metrics = computeExpenseMetrics(
      {
        ...exp,
        plannedAmount: 100_000_000,
        incurredAmount: 115_000_000,
        actualPaidAmount: 40_000_000,
        dueDate: '2026-12-05',
        status: 'approved',
      },
      DEMO_REFERENCE_DATE,
    );
    expect(metrics.effectiveObligation).toBe(115_000_000);
    expect(metrics.variance).toBe(15_000_000);
    expect(metrics.remainingExpected).toBe(75_000_000);
    expect(metrics.isOverdue).toBe(true);
  });

  it('Đo lệch ngày thu tiền thực nhận và tổng hợp đối chiếu 12 tháng theo nhóm dòng tiền', () => {
    const timeliness = computeReceiptTimeliness(DEMO_CONTRACTS, DEMO_TRANSACTIONS);
    expect(timeliness.length).toBeGreaterThan(0);
    expect(timeliness.every((r) => r.contractCode.length > 0)).toBe(true);

    const monthly = computeMonthlyReconciliation({
      year: 2026,
      transactions: DEMO_TRANSACTIONS,
      entityFilter: 'ALL',
    });
    expect(monthly.length).toBe(12);
    const dec = monthly[11];
    expect(dec.monthKey).toBe('2026-12');
    expect(dec.operatingIn).toBeGreaterThan(0);
  });

  it('Chuẩn hóa email allowlist thành Firestore Document ID hợp lệ và bất biến hoa/thường', () => {
    const id1 = buildEmailDocId('  AnhAnK.Nguyen05@Gmail.com ');
    const id2 = buildEmailDocId('anhank.nguyen05@gmail.com');
    expect(id1).toBe(id2);
    expect(/^[a-zA-Z0-9_-]{1,128}$/.test(id1)).toBe(true);
  });

  it('Phân tích đúng dòng Google Sheet Danh mục hợp đồng (7LV) và Chi phí KNA', () => {
    const contractRes = parseContractsSheetRows(
      [
        [
          'Pháp nhân',
          'Mã hợp đồng',
          'Khách hàng',
          'Loại hợp đồng',
          'Tổng giá trị',
          '% Thu trước',
          'Ngày thu trước',
          'Số đợt sau',
          'Mốc nghiệm thu',
          'Điều khoản thanh toán',
        ],
        [
          'KNA-HOLDINGS',
          'HD-SHEET-01',
          'Công ty ABC',
          'Theo dự án',
          '200.000.000',
          '30%',
          '01/12/2026',
          '1',
          '04/12/2026',
          '7LV',
        ],
      ],
      DEMO_WORKSPACE.entities,
    );
    expect(contractRes.contracts.length).toBe(1);
    expect(contractRes.contracts[0].installments.length).toBe(2);
    expect(contractRes.contracts[0].installments[0].expectedAmount).toBe(60_000_000);
    expect(contractRes.contracts[0].installments[1].dueDate).toBe('2026-12-15');

    const expenseRes = parseExpensesSheetRows(
      [
        [
          'Pháp nhân',
          'Mã khoản chi',
          'Nhà cung cấp',
          'Kế hoạch',
          'Định kỳ',
          'Cố định/Biến đổi',
          'Số dự kiến',
          'Số phát sinh',
          'Đã chi lũy kế',
          'Ngày dự kiến chi',
        ],
        [
          'KNA-SERVICES',
          'CP-SHEET-01',
          'AWS Cloud',
          'Ngoài kế hoạch',
          'Một lần',
          'Biến đổi',
          '30.000.000',
          '35.000.000',
          '10.000.000',
          '20/12/2026',
        ],
      ],
      DEMO_WORKSPACE.entities,
    );
    expect(expenseRes.expenses.length).toBe(1);
    expect(expenseRes.expenses[0].planType).toBe('unplanned');
    expect(expenseRes.expenses[0].costBehavior).toBe('variable');
    expect(expenseRes.expenses[0].incurredAmount).toBe(35_000_000);
  });
});

function makeSnapshots(override?: Partial<SheetTabSnapshots>): SheetTabSnapshots {
  const full = (tabName: string) => ({
    matched: true,
    tabName,
    headerFound: true,
    truncated: false,
    writeBackOk: true,
    complete: true,
  });
  return {
    contracts: full('Danh mục hợp đồng'),
    receipts: full('Tiền thực nhận'),
    expenses: full('Chi phí'),
    transactions: full('Giao dịch thu chi'),
    investments: full('Đầu tư tài chính'),
    ...override,
  };
}

describe('Định danh bất biến KNA_ROW_ID, chống trùng & đồng bộ an toàn (Mục 2)', () => {
  it('KNA_ROW_ID bất biến khi sắp xếp, chèn dòng, sửa ngày, sửa số tiền hoặc sửa diễn giải', () => {
    const header = ['KNA_ROW_ID', 'Ngày giao dịch', 'Pháp nhân', 'Tài khoản', 'Thu/Chi', 'Số tiền', 'Diễn giải'];
    const rowA = ['KNA-GD-AAA111', '05/12/2026', 'KNA-HOLDINGS', 'VCB-01', 'Thu', '120.000.000', 'Thu dịch vụ ban đầu'];
    const rowB = ['KNA-GD-BBB222', '06/12/2026', 'KNA-HOLDINGS', 'VCB-01', 'Chi', '30.000.000', 'Chi văn phòng'];

    const first = parseTransactionsAndReceiptsRows({
      receiptRows: [],
      transactionRows: [header, rowA, rowB],
      contracts: [],
      entities: DEMO_WORKSPACE.entities,
      sourceSpreadsheetId: 'sheet-kna-001',
      transactionsTabName: 'Giao dịch thu chi',
      syncVersion: 1,
    });
    expect(first.transactions.length).toBe(2);
    expect(first.pendingRowIdWrites.length).toBe(0);

    // Chèn 1 dòng mới lên đầu, đảo thứ tự, đồng thời sửa ngày + số tiền + diễn giải của KNA-GD-AAA111
    const insertedRow = ['KNA-GD-NEW000', '01/12/2026', 'KNA-HOLDINGS', 'VCB-01', 'Thu', '10.000.000', 'Dòng chèn mới'];
    const editedRowA = ['KNA-GD-AAA111', '18/12/2026', 'KNA-HOLDINGS', 'VCB-01', 'Thu', '155.000.000', 'Thu dịch vụ sau chỉnh sửa'];

    const second = parseTransactionsAndReceiptsRows({
      receiptRows: [],
      transactionRows: [header, insertedRow, rowB, editedRowA],
      contracts: [],
      entities: DEMO_WORKSPACE.entities,
      sourceSpreadsheetId: 'sheet-kna-001',
      transactionsTabName: 'Giao dịch thu chi',
      syncVersion: 2,
    });

    const txA1 = first.transactions.find((t) => t.knaRowId === 'KNA-GD-AAA111')!;
    const txA2 = second.transactions.find((t) => t.knaRowId === 'KNA-GD-AAA111')!;
    expect(txA2.id).toBe(txA1.id);
    expect(txA2.id).toBe(buildDocIdFromKnaRowId('tx-sh', 'KNA-GD-AAA111'));
    expect(txA2.date).toBe('2026-12-18');
    expect(txA2.amount).toBe(155_000_000);
    expect(txA2.sourceSpreadsheetId).toBe('sheet-kna-001');
    expect(txA2.sourceTabName).toBe('Giao dịch thu chi');
    expect(txA2.syncVersion).toBe(2);
    expect(txA2.syncStatus).toBe('active');
  });

  it('Khởi tạo và xếp hàng ghi ngược KNA_ROW_ID đúng một lần khi Sheet nguồn chưa có cột ID', () => {
    expect(columnIndexToA1(0)).toBe('A');
    expect(columnIndexToA1(25)).toBe('Z');
    expect(columnIndexToA1(26)).toBe('AA');

    let seq = 0;
    const deterministicGen = (kind: 'HD' | 'TTN' | 'CP' | 'GD' | 'DT') =>
      `KNA-${kind}-INIT00${++seq}`;

    const rawRows = [
      ['Ngày giao dịch', 'Pháp nhân', 'Tài khoản', 'Thu/Chi', 'Số tiền', 'Diễn giải'],
      ['10/12/2026', 'KNA-HOLDINGS', 'VCB-01', 'Thu', '50.000.000', 'Chưa có KNA_ROW_ID'],
    ];

    const firstPass = parseTransactionsAndReceiptsRows({
      receiptRows: [],
      transactionRows: rawRows,
      contracts: [],
      entities: DEMO_WORKSPACE.entities,
      transactionsTabName: 'Giao dịch thu chi',
      idGenerator: deterministicGen,
    });
    expect(firstPass.transactions.length).toBe(1);
    expect(firstPass.transactions[0].knaRowId).toBe('KNA-GD-INIT001');
    // Xếp hàng ghi tiêu đề cột G1 = KNA_ROW_ID và ô G2 = KNA-GD-INIT001
    expect(firstPass.pendingRowIdWrites.length).toBe(2);
    expect(firstPass.pendingRowIdWrites[0].isHeader).toBe(true);
    expect(firstPass.pendingRowIdWrites[0].value).toBe('KNA_ROW_ID');
    expect(firstPass.pendingRowIdWrites[1].value).toBe('KNA-GD-INIT001');

    // Lần đọc sau khi đã ghi ngược lên Sheet: KHÔNG sinh thêm mã mới và không xếp hàng ghi
    const persistedRows = [
      ['Ngày giao dịch', 'Pháp nhân', 'Tài khoản', 'Thu/Chi', 'Số tiền', 'Diễn giải', 'KNA_ROW_ID'],
      ['10/12/2026', 'KNA-HOLDINGS', 'VCB-01', 'Thu', '50.000.000', 'Chưa có KNA_ROW_ID', 'KNA-GD-INIT001'],
    ];
    const secondPass = parseTransactionsAndReceiptsRows({
      receiptRows: [],
      transactionRows: persistedRows,
      contracts: [],
      entities: DEMO_WORKSPACE.entities,
      transactionsTabName: 'Giao dịch thu chi',
      idGenerator: deterministicGen,
    });
    expect(secondPass.pendingRowIdWrites.length).toBe(0);
    expect(secondPass.transactions[0].id).toBe(firstPass.transactions[0].id);
  });

  it('Đồng bộ lại cùng dữ liệu không sinh trùng; chỉ vô hiệu mềm khi đọc snapshot đầy đủ; bảo toàn kỳ khóa sổ & đầu tư nhập tay', () => {
    const baseTx: TransactionRecord = {
      id: buildDocIdFromKnaRowId('tx-sh', 'KNA-GD-101'),
      knaRowId: 'KNA-GD-101',
      sourceSpreadsheetId: 'sheet-1',
      sourceTabName: 'Giao dịch thu chi',
      syncVersion: 1,
      syncStatus: 'active',
      accountId: 'acc-1',
      accountCode: 'VCB-01',
      entityId: 'KNA-HOLDINGS',
      date: '2026-12-10',
      direction: 'inflow',
      amount: 80_000_000,
      description: 'Thu khách hàng A',
      confirmedByAccounting: true,
      updatedAt: '2026-12-10T08:00:00Z',
    };
    const lockedTx: TransactionRecord = {
      ...baseTx,
      id: buildDocIdFromKnaRowId('tx-sh', 'KNA-GD-LOCKED'),
      knaRowId: 'KNA-GD-LOCKED',
      date: '2026-11-25',
      description: 'Giao dịch kỳ đã khóa sổ',
    };
    const manualInv: InvestmentRecord = {
      id: 'inv-manual-01',
      code: 'KCAP-MANUAL-01',
      entityId: 'KNA-HOLDINGS',
      assetClass: 'term_deposit',
      name: 'Tiền gửi nhập tay',
      institution: 'VCB',
      principalAmount: 500_000_000,
      currentValue: 510_000_000,
      expectedYieldPct: 6.5,
      realizedIncome: 0,
      startDate: '2026-10-01',
      maturityDate: '2027-04-01',
      status: 'active',
      updatedAt: '2026-12-01T00:00:00Z',
    };

    // 1. Đồng bộ lại đúng dữ liệu cũ với syncVersion tăng lên 2 => 0 thêm, 0 sửa, 0 vô hiệu
    const idempotentPlan = computeSheetSyncPlan({
      sourceSpreadsheetId: 'sheet-1',
      syncBatchId: 'batch-2',
      syncVersion: 2,
      tabSnapshots: makeSnapshots(),
      closedThroughDate: '2026-11-30',
      incomingContracts: [],
      existingContracts: [],
      incomingExpenses: [],
      existingExpenses: [],
      incomingTransactions: [{ ...baseTx, syncVersion: 2 }, { ...lockedTx, syncVersion: 2 }],
      existingTransactions: [baseTx, lockedTx],
      incomingInvestments: [],
      existingInvestments: [manualInv],
    });
    expect(idempotentPlan.addedCount).toBe(0);
    expect(idempotentPlan.updatedCount).toBe(0);
    expect(idempotentPlan.removedCount).toBe(0);
    expect(idempotentPlan.skippedCount).toBe(2);

    // 2. Snapshot KHÔNG đầy đủ (thiếu tab / truncated) => KHÔNG vô hiệu bản ghi nào
    const incompletePlan = computeSheetSyncPlan({
      sourceSpreadsheetId: 'sheet-1',
      syncBatchId: 'batch-3',
      syncVersion: 3,
      tabSnapshots: makeSnapshots({
        transactions: {
          matched: true,
          tabName: 'Giao dịch thu chi',
          headerFound: true,
          truncated: true,
          writeBackOk: true,
          complete: false,
        },
      }),
      closedThroughDate: '2026-11-30',
      incomingContracts: [],
      existingContracts: [],
      incomingExpenses: [],
      existingExpenses: [],
      incomingTransactions: [],
      existingTransactions: [baseTx, lockedTx],
      incomingInvestments: [],
      existingInvestments: [manualInv],
    });
    expect(incompletePlan.transactionsToDeactivate.length).toBe(0);
    expect(incompletePlan.removedCount).toBe(0);

    // 3. Snapshot đầy đủ nhưng baseTx biến mất khỏi Sheet => chuyển sang source_removed; lockedTx & manualInv giữ nguyên
    const removePlan = computeSheetSyncPlan({
      sourceSpreadsheetId: 'sheet-1',
      syncBatchId: 'batch-4',
      syncVersion: 4,
      nowISO: '2026-12-11T10:00:00Z',
      tabSnapshots: makeSnapshots(),
      closedThroughDate: '2026-11-30',
      incomingContracts: [],
      existingContracts: [],
      incomingExpenses: [],
      existingExpenses: [],
      incomingTransactions: [],
      existingTransactions: [baseTx, lockedTx],
      incomingInvestments: [],
      existingInvestments: [manualInv],
    });
    expect(removePlan.transactionsToDeactivate.length).toBe(1);
    expect(removePlan.transactionsToDeactivate[0].id).toBe(baseTx.id);
    expect(removePlan.transactionsToDeactivate[0].syncStatus).toBe('source_removed');
    expect(removePlan.transactionsToDeactivate[0].sourceRemovedBatchId).toBe('batch-4');
    expect(removePlan.lockedSkippedCount).toBe(1);
    expect(removePlan.investmentsToDeactivate.length).toBe(0);

    // 4. Khi KNA-GD-101 xuất hiện lại trên Sheet => tự khôi phục về active
    const restorePlan = computeSheetSyncPlan({
      sourceSpreadsheetId: 'sheet-1',
      syncBatchId: 'batch-5',
      syncVersion: 5,
      tabSnapshots: makeSnapshots(),
      closedThroughDate: '2026-11-30',
      incomingContracts: [],
      existingContracts: [],
      incomingExpenses: [],
      existingExpenses: [],
      incomingTransactions: [{ ...baseTx, syncVersion: 5 }],
      existingTransactions: [removePlan.transactionsToDeactivate[0], lockedTx],
      incomingInvestments: [],
      existingInvestments: [manualInv],
    });
    expect(restorePlan.restoredCount).toBe(1);
    expect(restorePlan.transactionsToUpsert[0].changeType).toBe('restored');
    expect(restorePlan.transactionsToUpsert[0].record.syncStatus).toBe('active');
    expect(restorePlan.transactionsToUpsert[0].record.sourceRemovedAt).toBeUndefined();
  });

  it('Loại bản ghi source_removed khỏi tiền mặt hiện có, công nợ và dự báo 13 tuần; tính đúng chi phí chưa có ngày', () => {
    const activeTx: TransactionRecord = {
      id: 'tx-active',
      accountId: 'acc-1',
      accountCode: 'VCB-01',
      entityId: 'KNA-HOLDINGS',
      date: '2026-12-05',
      direction: 'inflow',
      amount: 100_000_000,
      description: 'Thu hợp lệ',
      syncStatus: 'active',
      confirmedByAccounting: true,
      updatedAt: '2026-12-05',
    };
    const removedTx: TransactionRecord = {
      ...activeTx,
      id: 'tx-removed',
      amount: 999_000_000,
      description: 'Dòng đã gỡ nguồn',
      syncStatus: 'source_removed',
    };

    const cashWithRemoved = computeEntityCurrentCash({
      entityId: 'KNA-HOLDINGS',
      referenceDateISO: '2026-12-11',
      fallbackOpeningDate: '2026-12-01',
      bankAccounts: [
        {
          id: 'acc-1',
          accountCode: 'VCB-01',
          entityId: 'KNA-HOLDINGS',
          bankName: 'VCB',
          accountNumber: '001',
          openingBalance: 500_000_000,
          openingBalanceDate: '2026-12-01',
        },
      ],
      transactions: [activeTx, removedTx],
    });
    expect(cashWithRemoved).toBe(600_000_000);

    const unscheduledExp: ExpenseRecord = {
      ...DEMO_EXPENSES[0],
      id: 'exp-no-date',
      code: 'CP-NO-DATE',
      entityId: 'KNA-HOLDINGS',
      dueDate: '',
      plannedAmount: 45_000_000,
      incurredAmount: undefined,
      actualPaidAmount: 5_000_000,
      status: 'approved',
      syncStatus: 'active',
    };
    const removedExp: ExpenseRecord = {
      ...unscheduledExp,
      id: 'exp-removed',
      code: 'CP-REMOVED',
      dueDate: '2026-12-18',
      plannedAmount: 300_000_000,
      actualPaidAmount: 0,
      syncStatus: 'source_removed',
    };

    const fc = compute13WeekForecast({
      openingBalanceAmount: 500_000_000,
      openingBalanceDate: '2026-12-01',
      startDateISO: '2026-12-11',
      entityFilter: 'KNA-HOLDINGS',
      contracts: [],
      expenses: [unscheduledExp, removedExp],
      transactions: [activeTx, removedTx],
      bankAccounts: [
        {
          id: 'acc-1',
          accountCode: 'VCB-01',
          entityId: 'KNA-HOLDINGS',
          bankName: 'VCB',
          accountNumber: '001',
          openingBalance: 500_000_000,
          openingBalanceDate: '2026-12-01',
        },
      ],
      referenceDateISO: '2026-12-11',
    });
    expect(fc.totalForecastOutflow).toBe(0);
    expect(fc.unscheduledExpenseTotal).toBe(40_000_000);
  });

  it('Phát hiện và báo cáo bản ghi nghi trùng mà KHÔNG tự gộp hay xóa dữ liệu gốc', () => {
    const txList: TransactionRecord[] = [
      {
        id: 'tx-legacy-20261210-r2',
        accountId: 'acc-1',
        accountCode: 'VCB-01',
        entityId: 'KNA-HOLDINGS',
        date: '2026-12-10',
        direction: 'inflow',
        amount: 50_000_000,
        description: 'Thu đợt 1 (bản ghi cũ)',
        confirmedByAccounting: true,
        updatedAt: '2026-12-10',
      },
      {
        id: 'tx-sh-KNA-GD-001-a1b2c3d4',
        knaRowId: 'KNA-GD-001',
        sourceTabName: 'Giao dịch thu chi',
        accountId: 'acc-1',
        accountCode: 'VCB-01',
        entityId: 'KNA-HOLDINGS',
        date: '2026-12-10',
        direction: 'inflow',
        amount: 50_000_000,
        description: 'Thu đợt 1 (đồng bộ có KNA_ROW_ID)',
        confirmedByAccounting: true,
        updatedAt: '2026-12-11',
      },
    ];
    const groups = detectSuspectedDuplicates({
      contracts: [],
      expenses: [],
      transactions: txList,
    });
    expect(groups.length).toBe(1);
    expect(groups[0].severity).toBe('high');
    expect(groups[0].entries.length).toBe(2);
    // Không tự gộp hoặc xóa bất kỳ giao dịch nào
    expect(txList.length).toBe(2);
  });

  it('Loại bỏ đệ quy field undefined trước khi ghi Firestore và chặn URL giao thức nguy hiểm', () => {
    const cleaned = stripUndefined({
      id: 'x',
      note: undefined,
      nested: { a: 1, b: undefined, arr: [{ c: 2, d: undefined }] },
    });
    expect('note' in cleaned).toBe(false);
    expect('b' in cleaned.nested).toBe(false);
    expect('d' in cleaned.nested.arr[0]).toBe(false);

    expect(safeExternalUrl('https://drive.google.com/drive/folders/123')).toBe(
      'https://drive.google.com/drive/folders/123',
    );
    expect(safeExternalUrl('javascript:alert(1)')).toBeNull();
    expect(safeExternalUrl('data:text/html,<script>alert(1)</script>')).toBeNull();
  });
});

describe('Sổ tiền thực duy nhất & Phân bổ Tiền thực nhận N–N (Mục 3)', () => {
  const bankAcc = {
    id: 'acc-vcb-h',
    accountCode: 'VCB-01',
    entityId: 'KNA-HOLDINGS',
    bankName: 'Vietcombank',
    accountNumber: '0011001234',
    openingBalance: 100_000_000,
    openingBalanceDate: '2026-12-01',
  };

  const contractA: ContractRecord = {
    id: 'hd-single-a',
    code: 'HD-S3-A',
    entityId: 'KNA-HOLDINGS',
    department: 'Kinh doanh',
    counterparty: 'Khách hàng A',
    title: 'Hợp đồng A',
    totalValue: 150_000_000,
    installments: [
      { code: 'DOT-1', label: 'Đợt 1', dueDate: '2026-12-05', expectedAmount: 70_000_000 },
      { code: 'DOT-2', label: 'Đợt 2', dueDate: '2026-12-20', expectedAmount: 80_000_000 },
    ],
    version: 1,
    updatedAt: '2026-12-01',
  };

  const contractB: ContractRecord = {
    id: 'hd-single-b',
    code: 'HD-S3-B',
    entityId: 'KNA-HOLDINGS',
    department: 'Kinh doanh',
    counterparty: 'Khách hàng B',
    title: 'Hợp đồng B',
    totalValue: 100_000_000,
    installments: [
      { code: 'DOT-1', label: 'Đợt 1', dueDate: '2026-12-18', expectedAmount: 100_000_000 },
    ],
    version: 1,
    updatedAt: '2026-12-01',
  };

  const contractTrading: ContractRecord = {
    id: 'hd-single-tr',
    code: 'HD-TR-01',
    entityId: 'KNA-TRADING',
    department: 'Thương mại',
    counterparty: 'Khách hàng Trading',
    title: 'Hợp đồng Trading',
    totalValue: 90_000_000,
    installments: [
      { code: 'DOT-1', label: 'Đợt 1', dueDate: '2026-12-22', expectedAmount: 90_000_000 },
    ],
    version: 1,
    updatedAt: '2026-12-01',
  };

  it('Cùng một khoản tiền xuất hiện ở cả Giao dịch thu chi và Tiền thực nhận: chỉ tạo 1 giao dịch tiền thực và cộng tiền mặt đúng 1 lần', () => {
    const parsed = parseTransactionsAndReceiptsRows({
      transactionRows: [
        ['KNA_ROW_ID', 'Ngày giao dịch', 'Mã sao kê', 'Pháp nhân', 'Tài khoản', 'Thu/Chi', 'Số tiền', 'Diễn giải'],
        ['KNA-GD-S301', '05/12/2026', 'SK-S3-001', 'KNA-HOLDINGS', 'VCB-01', 'Thu', '70.000.000', 'KH A chuyển khoản đợt 1'],
      ],
      receiptRows: [
        ['KNA_ROW_ID', 'Ngày nhận tiền', 'ID giao dịch', 'Mã sao kê', 'Pháp nhân', 'Mã hợp đồng', 'Mã đợt', 'Số tiền thực nhận', 'Ghi chú'],
        ['KNA-TTN-S301', '05/12/2026', 'KNA-GD-S301', 'SK-S3-001', 'KNA-HOLDINGS', 'HD-S3-A', 'DOT-1', '70.000.000', 'Phân bổ đợt 1 HĐ A'],
      ],
      contracts: [contractA],
      entities: DEMO_WORKSPACE.entities,
      sourceSpreadsheetId: 'sheet-s3',
      transactionsTabName: 'Giao dịch thu chi',
      receiptsTabName: 'Tiền thực nhận',
      syncVersion: 1,
    });

    // Chỉ có DUY NHẤT 1 bản ghi tiền thực từ Giao dịch thu chi; Tiền thực nhận đi vào receiptAllocations
    expect(parsed.transactions.length).toBe(1);
    expect(parsed.receiptAllocations.length).toBe(1);
    expect(parsed.receiptAllocations[0].id).toBe(buildDocIdFromKnaRowId('rcpt-sh', 'KNA-TTN-S301'));
    expect(parsed.receiptAllocations[0].linkedTransactionId).toBe('KNA-GD-S301');

    // Tiền mặt hiện có = 100tr đầu kỳ + 70tr thực thu = 170tr (KHÔNG nhân đôi thành 240tr)
    const cash = computeEntityCurrentCash({
      entityId: 'KNA-HOLDINGS',
      referenceDateISO: '2026-12-11',
      fallbackOpeningDate: '2026-12-01',
      bankAccounts: [bankAcc],
      transactions: parsed.transactions,
    });
    expect(cash).toBe(170_000_000);

    // Đối chiếu 12 tháng cộng đúng 1 lần
    const monthly = computeMonthlyReconciliation({
      year: 2026,
      transactions: parsed.transactions,
      entityFilter: 'KNA-HOLDINGS',
    });
    expect(monthly[11].operatingIn).toBe(70_000_000);

    // Công nợ HĐ A còn lại 80tr, dự báo 13 tuần dự thu đúng 80tr
    const analysis = analyzeReceiptAllocations({
      contracts: [contractA],
      transactions: parsed.transactions,
      allocations: parsed.receiptAllocations,
      entityFilter: 'KNA-HOLDINGS',
    });
    const summaryA = computeContractSummary(
      contractA,
      parsed.transactions,
      '2026-12-11',
      parsed.receiptAllocations,
      analysis,
    );
    expect(summaryA.totalDirectReceived).toBe(70_000_000);
    expect(summaryA.totalRemaining).toBe(80_000_000);

    const forecast = compute13WeekForecast({
      openingBalanceAmount: 100_000_000,
      openingBalanceDate: '2026-12-01',
      startDateISO: '2026-12-11',
      entityFilter: 'KNA-HOLDINGS',
      contracts: [contractA],
      expenses: [],
      transactions: parsed.transactions,
      receiptAllocations: parsed.receiptAllocations,
      allocationAnalysis: analysis,
      bankAccounts: [bankAcc],
      referenceDateISO: '2026-12-11',
    });
    expect(forecast.buckets[0].openingBalance).toBe(170_000_000);
    expect(forecast.totalForecastInflow).toBe(80_000_000);
  });

  it('Hỗ trợ phân bổ N–N: 1 giao dịch tách cho 2 hợp đồng/đợt VÀ 1 đợt nhận tiền từ 2 giao dịch qua ID giao dịch & Mã sao kê', () => {
    const txs: TransactionRecord[] = [
      {
        id: 'tx-split-1',
        knaRowId: 'KNA-GD-SPLIT1',
        statementCode: 'SK-SPLIT-01',
        accountId: bankAcc.id,
        accountCode: 'VCB-01',
        entityId: 'KNA-HOLDINGS',
        date: '2026-12-05',
        direction: 'inflow',
        amount: 100_000_000,
        description: 'KH chuyển gộp 100tr (40tr HĐ A + 60tr HĐ B)',
        flowGroup: 'operating',
        confirmedByAccounting: true,
        updatedAt: '2026-12-05',
      },
      {
        id: 'tx-part-2',
        knaRowId: 'KNA-GD-PART2',
        statementCode: 'SK-PART-02',
        accountId: bankAcc.id,
        accountCode: 'VCB-01',
        entityId: 'KNA-HOLDINGS',
        date: '2026-12-08',
        direction: 'inflow',
        amount: 30_000_000,
        description: 'KH A chuyển bổ sung 30tr cho đợt 1',
        flowGroup: 'operating',
        confirmedByAccounting: true,
        updatedAt: '2026-12-08',
      },
    ];

    const allocs: ReceiptAllocationRecord[] = [
      {
        id: 'rcpt-n1',
        knaRowId: 'KNA-TTN-N1',
        entityId: 'KNA-HOLDINGS',
        linkedTransactionId: 'KNA-GD-SPLIT1',
        contractCode: 'HD-S3-A',
        installmentCode: 'DOT-1',
        allocatedAmount: 40_000_000,
        receiptDate: '2026-12-05',
        updatedAt: '2026-12-05',
      },
      {
        id: 'rcpt-n2',
        knaRowId: 'KNA-TTN-N2',
        entityId: 'KNA-HOLDINGS',
        linkedTransactionId: 'KNA-GD-SPLIT1',
        contractCode: 'HD-S3-B',
        installmentCode: 'DOT-1',
        allocatedAmount: 60_000_000,
        receiptDate: '2026-12-05',
        updatedAt: '2026-12-05',
      },
      {
        id: 'rcpt-n3',
        knaRowId: 'KNA-TTN-N3',
        entityId: 'KNA-HOLDINGS',
        statementCode: 'SK-PART-02', // Liên kết qua mã sao kê duy nhất
        contractCode: 'HD-S3-A',
        installmentCode: 'DOT-1',
        allocatedAmount: 30_000_000,
        receiptDate: '2026-12-08',
        updatedAt: '2026-12-08',
      },
    ];

    const analysis = analyzeReceiptAllocations({
      contracts: [contractA, contractB],
      transactions: txs,
      allocations: allocs,
      entityFilter: 'KNA-HOLDINGS',
    });

    expect(analysis.unmatchedAllocations.length).toBe(0);
    expect(analysis.overAllocatedTransactions.length).toBe(0);
    expect(analysis.totalAppliedAllocatedCash).toBe(130_000_000);
    expect(analysis.totalUnallocatedOperatingCash).toBe(0);

    // Đợt 1 HĐ A nhận đủ 40tr + 30tr = 70tr từ 2 giao dịch khác nhau
    const sumA = computeContractSummary(contractA, txs, '2026-12-11', allocs, analysis);
    expect(sumA.installmentStates[0].directReceived).toBe(70_000_000);
    expect(sumA.installmentStates[0].remaining).toBe(0);
    expect(sumA.totalRemaining).toBe(80_000_000);

    // HĐ B nhận đúng 60tr từ giao dịch tách
    const sumB = computeContractSummary(contractB, txs, '2026-12-11', allocs, analysis);
    expect(sumB.totalDirectReceived).toBe(60_000_000);
    expect(sumB.totalRemaining).toBe(40_000_000);
  });

  it('Khoản Tiền thực nhận chưa ghép được (thiếu mã, sai mã, giao dịch chi, khác pháp nhân, mã sao kê trùng) KHÔNG tính tiền thực/công nợ và có gợi ý ghép', () => {
    const txs: TransactionRecord[] = [
      {
        id: 'tx-cand-1',
        knaRowId: 'KNA-GD-C1',
        statementCode: 'SK-VCB-CAND-01',
        accountId: bankAcc.id,
        accountCode: 'VCB-01',
        entityId: 'KNA-HOLDINGS',
        date: '2026-12-09',
        direction: 'inflow',
        amount: 35_000_000,
        description: 'KH A thanh toán HD-S3-A đợt 1',
        flowGroup: 'operating',
        confirmedByAccounting: true,
        updatedAt: '2026-12-09',
      },
      {
        id: 'tx-outflow-1',
        knaRowId: 'KNA-GD-OUT1',
        statementCode: 'SK-OUT-01',
        accountId: bankAcc.id,
        accountCode: 'VCB-01',
        entityId: 'KNA-HOLDINGS',
        date: '2026-12-09',
        direction: 'outflow',
        amount: 20_000_000,
        description: 'Chi trả nhà cung cấp',
        flowGroup: 'operating',
        confirmedByAccounting: true,
        updatedAt: '2026-12-09',
      },
      {
        id: 'tx-tr-in',
        knaRowId: 'KNA-GD-TR1',
        statementCode: 'SK-TR-ONLY',
        accountId: 'acc-tr',
        accountCode: 'ACB-01',
        entityId: 'KNA-TRADING',
        date: '2026-12-09',
        direction: 'inflow',
        amount: 50_000_000,
        description: 'Thu Trading',
        flowGroup: 'operating',
        confirmedByAccounting: true,
        updatedAt: '2026-12-09',
      },
      {
        id: 'tx-amb-1',
        statementCode: 'SK-DUP-CODE',
        accountId: bankAcc.id,
        accountCode: 'VCB-01',
        entityId: 'KNA-HOLDINGS',
        date: '2026-12-09',
        direction: 'inflow',
        amount: 15_000_000,
        description: 'Thu trùng mã sao kê 1',
        flowGroup: 'operating',
        confirmedByAccounting: true,
        updatedAt: '2026-12-09',
      },
      {
        id: 'tx-amb-2',
        statementCode: 'SK-DUP-CODE',
        accountId: bankAcc.id,
        accountCode: 'VCB-01',
        entityId: 'KNA-HOLDINGS',
        date: '2026-12-09',
        direction: 'inflow',
        amount: 15_000_000,
        description: 'Thu trùng mã sao kê 2',
        flowGroup: 'operating',
        confirmedByAccounting: true,
        updatedAt: '2026-12-09',
      },
    ];

    const allocs: ReceiptAllocationRecord[] = [
      {
        id: 'rcpt-u-missing',
        entityId: 'KNA-HOLDINGS',
        contractCode: 'HD-S3-A',
        installmentCode: 'DOT-1',
        allocatedAmount: 35_000_000,
        receiptDate: '2026-12-09',
        description: 'Thu HD-S3-A nhưng quên điền mã sao kê',
        updatedAt: '2026-12-09',
      },
      {
        id: 'rcpt-u-outflow',
        entityId: 'KNA-HOLDINGS',
        statementCode: 'SK-OUT-01',
        contractCode: 'HD-S3-A',
        installmentCode: 'DOT-1',
        allocatedAmount: 20_000_000,
        receiptDate: '2026-12-09',
        updatedAt: '2026-12-09',
      },
      {
        id: 'rcpt-u-cross-ent',
        entityId: 'KNA-HOLDINGS',
        statementCode: 'SK-TR-ONLY',
        contractCode: 'HD-S3-A',
        installmentCode: 'DOT-1',
        allocatedAmount: 50_000_000,
        receiptDate: '2026-12-09',
        updatedAt: '2026-12-09',
      },
      {
        id: 'rcpt-u-ambiguous',
        entityId: 'KNA-HOLDINGS',
        statementCode: 'SK-DUP-CODE',
        contractCode: 'HD-S3-A',
        installmentCode: 'DOT-1',
        allocatedAmount: 15_000_000,
        receiptDate: '2026-12-09',
        updatedAt: '2026-12-09',
      },
    ];

    const analysis = analyzeReceiptAllocations({
      contracts: [contractA, contractTrading],
      transactions: txs,
      allocations: allocs,
      entityFilter: 'ALL',
    });

    expect(analysis.unmatchedAllocations.length).toBe(4);
    expect(analysis.totalAppliedAllocatedCash).toBe(0);

    const byId = new Map(analysis.resolvedAllocations.map((r) => [r.allocation.id, r]));
    expect(byId.get('rcpt-u-missing')?.status).toBe('unmatched_missing_link');
    expect(byId.get('rcpt-u-missing')?.suggestions.length).toBeGreaterThan(0);
    expect(byId.get('rcpt-u-missing')?.suggestions[0].transactionId).toBe('tx-cand-1');
    expect(byId.get('rcpt-u-outflow')?.status).toBe('unmatched_tx_not_inflow');
    expect(byId.get('rcpt-u-cross-ent')?.status).toBe('unmatched_entity_mismatch');
    expect(byId.get('rcpt-u-ambiguous')?.status).toBe('unmatched_ambiguous_statement');

    // Công nợ HĐ A không bị trừ một đồng nào từ các khoản chưa ghép
    const sumA = computeContractSummary(contractA, txs, '2026-12-11', allocs, analysis);
    expect(sumA.totalDirectReceived).toBe(0);
    expect(sumA.totalRemaining).toBe(150_000_000);
  });

  it('Chặn phần vượt khi tổng Tiền thực nhận lớn hơn số tiền giao dịch gốc và đưa vào cảnh báo xử lý', () => {
    const txs: TransactionRecord[] = [
      {
        id: 'tx-cap-1',
        knaRowId: 'KNA-GD-CAP1',
        statementCode: 'SK-CAP-01',
        accountId: bankAcc.id,
        accountCode: 'VCB-01',
        entityId: 'KNA-HOLDINGS',
        date: '2026-12-06',
        direction: 'inflow',
        amount: 100_000_000,
        description: 'Thu 100tr',
        flowGroup: 'operating',
        confirmedByAccounting: true,
        updatedAt: '2026-12-06',
      },
    ];

    const allocs: ReceiptAllocationRecord[] = [
      {
        id: 'rcpt-cap-1',
        knaRowId: 'KNA-TTN-001',
        entityId: 'KNA-HOLDINGS',
        linkedTransactionId: 'KNA-GD-CAP1',
        contractCode: 'HD-S3-A',
        installmentCode: 'DOT-1',
        allocatedAmount: 70_000_000,
        receiptDate: '2026-12-06',
        updatedAt: '2026-12-06',
      },
      {
        id: 'rcpt-cap-2',
        knaRowId: 'KNA-TTN-002',
        entityId: 'KNA-HOLDINGS',
        linkedTransactionId: 'KNA-GD-CAP1',
        contractCode: 'HD-S3-B',
        installmentCode: 'DOT-1',
        allocatedAmount: 50_000_000, // Vượt 20tr so với ngân sách 100tr của giao dịch
        receiptDate: '2026-12-06',
        updatedAt: '2026-12-06',
      },
      {
        id: 'rcpt-cap-3',
        knaRowId: 'KNA-TTN-003',
        entityId: 'KNA-HOLDINGS',
        linkedTransactionId: 'KNA-GD-CAP1',
        contractCode: 'HD-S3-A',
        installmentCode: 'DOT-2',
        allocatedAmount: 10_000_000, // Ngân sách đã cạn -> chặn 100%
        receiptDate: '2026-12-06',
        updatedAt: '2026-12-06',
      },
    ];

    const analysis = analyzeReceiptAllocations({
      contracts: [contractA, contractB],
      transactions: txs,
      allocations: allocs,
      entityFilter: 'KNA-HOLDINGS',
    });

    expect(analysis.overAllocatedTransactions[0].totalDeclaredAllocated).toBe(130_000_000);
    expect(analysis.totalAppliedAllocatedCash).toBe(100_000_000);
    expect(analysis.totalBlockedExcessAmount).toBe(30_000_000);
    expect(analysis.overAllocatedTransactions.length).toBe(1);
    expect(analysis.overAllocatedAllocations.length).toBe(2);

    const byId = new Map(analysis.resolvedAllocations.map((r) => [r.allocation.id, r]));
    expect(byId.get('rcpt-cap-1')?.status).toBe('matched');
    expect(byId.get('rcpt-cap-1')?.appliedAmount).toBe(70_000_000);
    expect(byId.get('rcpt-cap-2')?.status).toBe('capped_over_allocation');
    expect(byId.get('rcpt-cap-2')?.appliedAmount).toBe(30_000_000);
    expect(byId.get('rcpt-cap-2')?.blockedExcessAmount).toBe(20_000_000);
    expect(byId.get('rcpt-cap-3')?.status).toBe('blocked_over_allocation');
    expect(byId.get('rcpt-cap-3')?.appliedAmount).toBe(0);
    expect(byId.get('rcpt-cap-3')?.blockedExcessAmount).toBe(10_000_000);

    // Công nợ HĐ B chỉ được ghi nhận đúng 30tr (phần hợp lệ), còn thiếu 70tr
    const sumB = computeContractSummary(contractB, txs, '2026-12-11', allocs, analysis);
    expect(sumB.totalDirectReceived).toBe(30_000_000);
    expect(sumB.totalRemaining).toBe(70_000_000);
  });

  it('Chặn cấn sang hợp đồng của pháp nhân khác, giữ thu dư hợp đồng và theo dõi tiền thực thu chưa phân bổ trên dữ liệu demo', () => {
    const crossTx: TransactionRecord = {
      id: 'tx-h-only',
      knaRowId: 'KNA-GD-H1',
      accountId: bankAcc.id,
      accountCode: 'VCB-01',
      entityId: 'KNA-HOLDINGS',
      date: '2026-12-07',
      direction: 'inflow',
      amount: 90_000_000,
      description: 'Thu Holdings nhưng ghi nhầm mã HĐ Trading',
      flowGroup: 'operating',
      confirmedByAccounting: true,
      updatedAt: '2026-12-07',
    };
    const crossAlloc: ReceiptAllocationRecord = {
      id: 'rcpt-cross-contract',
      entityId: 'KNA-HOLDINGS',
      linkedTransactionId: 'KNA-GD-H1',
      contractCode: 'HD-TR-01', // Thuộc KNA-TRADING
      installmentCode: 'DOT-1',
      allocatedAmount: 90_000_000,
      receiptDate: '2026-12-07',
      updatedAt: '2026-12-07',
    };

    const crossAnalysis = analyzeReceiptAllocations({
      contracts: [contractA, contractTrading],
      transactions: [crossTx],
      allocations: [crossAlloc],
      entityFilter: 'ALL',
    });
    expect(
      crossAnalysis.resolvedAllocations.filter((r) => r.status === 'invalid_contract').length,
    ).toBe(1);
    expect(crossAnalysis.totalAppliedAllocatedCash).toBe(0);
    expect(crossAnalysis.totalUnallocatedOperatingCash).toBe(90_000_000);

    // Kiểm tra trên dữ liệu demo: có 1 khoản chưa ghép kèm gợi ý + 1 giao dịch thu chưa phân bổ 35tr + thu dư HĐ-002 20tr
    const demoAnalysis = analyzeReceiptAllocations({
      contracts: DEMO_CONTRACTS,
      transactions: DEMO_TRANSACTIONS,
      allocations: DEMO_RECEIPT_ALLOCATIONS,
      entityFilter: 'ALL',
    });
    expect(demoAnalysis.unmatchedAllocations.length).toBe(1);
    expect(demoAnalysis.unmatchedAllocations[0].allocation.id).toBe('rcpt-demo-unmatched-01');
    expect(demoAnalysis.unmatchedAllocations[0].suggestions[0]?.transactionId).toBe('tx-unalloc-1210');
    expect(demoAnalysis.unallocatedOperatingTransactions.some((t) => t.transaction.id === 'tx-unalloc-1210')).toBe(true);

    const hd2 = DEMO_CONTRACTS.find((c) => c.id === 'hd-kna-002')!;
    const sumHd2 = computeContractSummary(
      hd2,
      DEMO_TRANSACTIONS,
      DEMO_REFERENCE_DATE,
      DEMO_RECEIPT_ALLOCATIONS,
      demoAnalysis,
    );
    expect(sumHd2.contractOverpayment).toBe(20_000_000);
    expect(sumHd2.totalRemaining).toBe(0);
  });

  it('Đồng bộ Sheet cập nhật/vô hiệu mềm receipt_allocations và tự vô hiệu mềm bản ghi legacy tx-rcpt-* để chấm dứt nhân đôi tiền thực', () => {
    const legacyReceiptTx: TransactionRecord = {
      id: 'tx-rcpt-20261205-r2',
      sourceSpreadsheetId: 'sheet-s3',
      sourceTabName: 'Tiền thực nhận',
      syncStatus: 'active',
      accountId: bankAcc.id,
      accountCode: 'VCB-01',
      entityId: 'KNA-HOLDINGS',
      date: '2026-12-05',
      direction: 'inflow',
      amount: 70_000_000,
      description: 'Bản ghi cũ sinh nhầm từ tab Tiền thực nhận',
      confirmedByAccounting: true,
      updatedAt: '2026-12-05',
    };

    const existingAlloc: ReceiptAllocationRecord = {
      id: buildDocIdFromKnaRowId('rcpt-sh', 'KNA-TTN-OLD'),
      knaRowId: 'KNA-TTN-OLD',
      sourceSpreadsheetId: 'sheet-s3',
      sourceTabName: 'Tiền thực nhận',
      syncVersion: 1,
      syncStatus: 'active',
      entityId: 'KNA-HOLDINGS',
      linkedTransactionId: 'KNA-GD-01',
      contractCode: 'HD-S3-A',
      installmentCode: 'DOT-1',
      allocatedAmount: 50_000_000,
      receiptDate: '2026-12-05',
      updatedAt: '2026-12-05',
    };

    const newAlloc: ReceiptAllocationRecord = {
      id: buildDocIdFromKnaRowId('rcpt-sh', 'KNA-TTN-NEW'),
      knaRowId: 'KNA-TTN-NEW',
      sourceSpreadsheetId: 'sheet-s3',
      sourceTabName: 'Tiền thực nhận',
      syncVersion: 2,
      syncStatus: 'active',
      entityId: 'KNA-HOLDINGS',
      linkedTransactionId: 'KNA-GD-01',
      contractCode: 'HD-S3-A',
      installmentCode: 'DOT-1',
      allocatedAmount: 70_000_000,
      receiptDate: '2026-12-05',
      updatedAt: '2026-12-05',
    };

    const plan = computeSheetSyncPlan({
      sourceSpreadsheetId: 'sheet-s3',
      syncBatchId: 'batch-s3-2',
      syncVersion: 2,
      nowISO: '2026-12-11T12:00:00Z',
      tabSnapshots: makeSnapshots(),
      closedThroughDate: '2026-11-30',
      incomingContracts: [],
      existingContracts: [],
      incomingExpenses: [],
      existingExpenses: [],
      incomingTransactions: [],
      existingTransactions: [legacyReceiptTx],
      incomingReceiptAllocations: [newAlloc],
      existingReceiptAllocations: [existingAlloc],
      incomingInvestments: [],
      existingInvestments: [],
    });

    // Legacy tx-rcpt-* bị vô hiệu mềm (không xóa cứng)
    expect(plan.transactionsToDeactivate.length).toBe(1);
    expect(plan.transactionsToDeactivate[0].id).toBe('tx-rcpt-20261205-r2');
    expect(plan.transactionsToDeactivate[0].syncStatus).toBe('source_removed');

    // Phân bổ mới được thêm, phân bổ mất khỏi nguồn bị vô hiệu mềm
    expect(plan.receiptAllocationsToUpsert.length).toBe(1);
    expect(plan.receiptAllocationsToUpsert[0].changeType).toBe('added');
    expect(plan.receiptAllocationsToDeactivate.length).toBe(1);
    expect(plan.receiptAllocationsToDeactivate[0].id).toBe(existingAlloc.id);
    expect(plan.receiptAllocationsToDeactivate[0].syncStatus).toBe('source_removed');
  });
});

describe('Kiểm thử hồi quy phân tích Google Sheet & độ chính xác công thức tài chính', () => {
  it('Phân loại đúng chiều Chi cho các cụm từ chứa chuỗi "in" (kinh doanh, internet, sinh hoạt) và cảnh báo khi mơ hồ', () => {
    expect(parseTransactionDirection('Chi kinh doanh')).toEqual({
      direction: 'outflow',
      ambiguous: false,
    });
    expect(parseTransactionDirection('Chi phí internet')).toEqual({
      direction: 'outflow',
      ambiguous: false,
    });
    expect(parseTransactionDirection('Chi sinh hoạt')).toEqual({
      direction: 'outflow',
      ambiguous: false,
    });
    expect(parseTransactionDirection('Thu tiền hợp đồng')).toEqual({
      direction: 'inflow',
      ambiguous: false,
    });
    expect(parseTransactionDirection('IN')).toEqual({
      direction: 'inflow',
      ambiguous: false,
    });
    expect(parseTransactionDirection('Tiền vào')).toEqual({
      direction: 'inflow',
      ambiguous: false,
    });
    expect(parseTransactionDirection('')).toEqual({
      direction: 'outflow',
      ambiguous: true,
    });

    const parsed = parseTransactionsAndReceiptsRows({
      receiptRows: [],
      transactionRows: [
        ['KNA_ROW_ID', 'Ngày giao dịch', 'Pháp nhân', 'Tài khoản', 'Thu/Chi', 'Số tiền', 'Diễn giải'],
        ['KNA-GD-DIR1', '08/12/2026', 'KNA-HOLDINGS', 'VCB-01', 'Chi kinh doanh', '15.000.000', 'Chi tiếp khách'],
        ['KNA-GD-DIR2', '08/12/2026', 'KNA-HOLDINGS', 'VCB-01', 'Chi phí internet', '2.000.000', 'Cước VNPT'],
        ['KNA-GD-DIR3', '08/12/2026', 'KNA-HOLDINGS', 'VCB-01', 'Thu khách hàng', '50.000.000', 'Thu dịch vụ'],
      ],
      contracts: [],
      entities: DEMO_WORKSPACE.entities,
    });
    expect(parsed.transactions.map((t) => t.direction)).toEqual(['outflow', 'outflow', 'inflow']);
  });

  it('Đọc đúng 1% thu trước (không nhầm thành 100%), làm tròn tổng đợt dự án khớp tuyệt đối tổng giá trị và chống đụng cột tiêu đề', () => {
    const res = parseContractsSheetRows(
      [
        [
          'Pháp nhân',
          'Mã hợp đồng',
          'Khách hàng',
          'Loại hợp đồng',
          'Thời hạn hợp đồng',
          'Tổng giá trị',
          '% Thu trước',
          'Ngày thu trước',
          'Số đợt sau',
          'Mốc nghiệm thu',
          'Điều khoản thanh toán',
        ],
        [
          'KNA-HOLDINGS',
          'HD-PCT-01',
          'Khách hàng 1%',
          'Theo dự án',
          '12 tháng',
          '100.000.000',
          '1%',
          '01/12/2026',
          '3',
          '04/12/2026|10/12/2026|20/12/2026',
          '7LV',
        ],
      ],
      DEMO_WORKSPACE.entities,
    );
    expect(res.contracts.length).toBe(1);
    const c = res.contracts[0];
    // 1% của 100tr = 1tr (không phải 100tr), 3 đợt sau chia 99tr -> 33tr * 3
    expect(c.installments[0].expectedAmount).toBe(1_000_000);
    const sumInst = c.installments.reduce((s, i) => s + i.expectedAmount, 0);
    expect(sumInst).toBe(100_000_000);
    // Không đụng cột "Thời hạn hợp đồng" ("12 tháng") khi tính hạn 7LV
    expect(c.installments[1].dueDate).toBe('2026-12-15');

    // Trường hợp chia lẻ (100tr / 3 đợt không thu trước): tổng đợt khớp đúng 100.000.000
    const oddRes = parseContractsSheetRows(
      [
        ['Pháp nhân', 'Mã hợp đồng', 'Khách hàng', 'Loại hợp đồng', 'Tổng giá trị', 'Số đợt sau'],
        ['KNA-HOLDINGS', 'HD-ROUND-01', 'Khách hàng Lẻ', 'Theo dự án', '100.000.000', '3'],
      ],
      DEMO_WORKSPACE.entities,
    );
    const oddSum = oddRes.contracts[0].installments.reduce((s, i) => s + i.expectedAmount, 0);
    expect(oddSum).toBe(100_000_000);

    // Tab Chi phí: cột "Ngày dự kiến chi" đứng trước "Dự kiến" không bị nhận nhầm làm số tiền dự kiến
    const expRes = parseExpensesSheetRows(
      [
        ['Pháp nhân', 'Mã khoản chi', 'Nhà cung cấp', 'Ngày dự kiến chi', 'Dự kiến', 'Đã chi lũy kế'],
        ['KNA-HOLDINGS', 'CP-COL-01', 'NCC Test', '25/12/2026', '42.000.000', '10.000.000'],
      ],
      DEMO_WORKSPACE.entities,
    );
    expect(expRes.expenses[0].dueDate).toBe('2026-12-25');
    expect(expRes.expenses[0].plannedAmount).toBe(42_000_000);
  });

  it('Tôn trọng openingBalanceDate riêng của từng tài khoản ngân hàng trong cùng một pháp nhân', () => {
    const accounts = [
      {
        id: 'acc-a',
        accountCode: 'VCB-A',
        entityId: 'KNA-HOLDINGS',
        bankName: 'VCB',
        accountNumber: '001',
        openingBalance: 100_000_000,
        openingBalanceDate: '2026-12-01',
      },
      {
        id: 'acc-b',
        accountCode: 'TCB-B',
        entityId: 'KNA-HOLDINGS',
        bankName: 'TCB',
        accountNumber: '002',
        openingBalance: 200_000_000,
        openingBalanceDate: '2026-12-06',
      },
    ];
    const txs: TransactionRecord[] = [
      {
        id: 'tx-a-1',
        accountId: 'acc-a',
        accountCode: 'VCB-A',
        entityId: 'KNA-HOLDINGS',
        date: '2026-12-03',
        direction: 'inflow',
        amount: 25_000_000,
        description: 'Thu TK A sau ngày đầu kỳ TK A',
        confirmedByAccounting: true,
        updatedAt: '2026-12-03',
      },
      {
        id: 'tx-b-old',
        accountId: 'acc-b',
        accountCode: 'TCB-B',
        entityId: 'KNA-HOLDINGS',
        date: '2026-12-04', // Trước ngày đầu kỳ 2026-12-06 của TK B -> đã nằm trong số dư đầu kỳ 200tr
        direction: 'inflow',
        amount: 99_000_000,
        description: 'Giao dịch cũ trước mốc TK B',
        confirmedByAccounting: true,
        updatedAt: '2026-12-04',
      },
      {
        id: 'tx-b-new',
        accountId: 'acc-b',
        accountCode: 'TCB-B',
        entityId: 'KNA-HOLDINGS',
        date: '2026-12-08',
        direction: 'outflow',
        amount: 10_000_000,
        description: 'Chi TK B sau ngày đầu kỳ TK B',
        confirmedByAccounting: true,
        updatedAt: '2026-12-08',
      },
    ];

    // 100 + 200 + 25 - 10 = 315tr (không cộng nhầm 99tr trước mốc của TK B)
    const cash = computeEntityCurrentCash({
      entityId: 'KNA-HOLDINGS',
      bankAccounts: accounts,
      transactions: txs,
      referenceDateISO: '2026-12-11',
      fallbackOpeningDate: '2026-12-01',
    });
    expect(cash).toBe(315_000_000);

    const fc = compute13WeekForecast({
      openingBalanceAmount: 300_000_000,
      openingBalanceDate: '2026-12-01',
      startDateISO: '2026-12-11',
      entityFilter: 'KNA-HOLDINGS',
      contracts: [],
      expenses: [],
      transactions: txs,
      bankAccounts: accounts,
      referenceDateISO: '2026-12-11',
    });
    expect(fc.buckets[0].openingBalance).toBe(315_000_000);
  });

  it('Đối chiếu theo tháng hợp nhất: triệt tiêu chuyển nội bộ đã khớp và giữ nguyên phần lệch chưa khớp vào netFlow + unreconciledDelta', () => {
    const txs: TransactionRecord[] = [
      {
        id: 'tx-op-1',
        accountId: 'acc-1',
        accountCode: 'VCB-01',
        entityId: 'KNA-HOLDINGS',
        date: '2026-12-05',
        direction: 'inflow',
        amount: 100_000_000,
        description: 'Thu hoạt động',
        flowGroup: 'operating',
        confirmedByAccounting: true,
        updatedAt: '2026-12-05',
      },
      // Cặp chuyển nội bộ khớp nhau & đủ chứng từ sao kê -> triệt tiêu = 0
      {
        id: 'tx-int-m1',
        statementCode: 'SK-CNB-OK-OUT',
        accountId: 'acc-1',
        accountCode: 'VCB-01',
        entityId: 'KNA-HOLDINGS',
        date: '2026-12-06',
        direction: 'outflow',
        amount: 40_000_000,
        description: 'Chuyển nội bộ khớp - chi',
        flowGroup: 'internal_transfer',
        transferGroupCode: 'CNB-OK',
        confirmedByAccounting: true,
        updatedAt: '2026-12-06',
      },
      {
        id: 'tx-int-m2',
        statementCode: 'SK-CNB-OK-IN',
        accountId: 'acc-2',
        accountCode: 'TCB-01',
        entityId: 'KNA-TRADING',
        date: '2026-12-06',
        direction: 'inflow',
        amount: 40_000_000,
        description: 'Chuyển nội bộ khớp - thu',
        flowGroup: 'internal_transfer',
        transferGroupCode: 'CNB-OK',
        confirmedByAccounting: true,
        updatedAt: '2026-12-06',
      },
      // Vế chuyển nội bộ chưa khớp (mới có chi 15tr) -> ảnh hưởng netFlow = 100 - 15 = 85tr và unreconciledDelta = -15tr
      {
        id: 'tx-int-u1',
        accountId: 'acc-1',
        accountCode: 'VCB-01',
        entityId: 'KNA-HOLDINGS',
        date: '2026-12-07',
        direction: 'outflow',
        amount: 15_000_000,
        description: 'Chuyển nội bộ thiếu vế đối ứng',
        flowGroup: 'internal_transfer',
        transferGroupCode: 'CNB-MISSING',
        confirmedByAccounting: true,
        updatedAt: '2026-12-07',
      },
    ];

    const dec = computeMonthlyReconciliation({
      year: 2026,
      transactions: txs,
      entityFilter: 'ALL',
    })[11];
    expect(dec.netFlow).toBe(85_000_000);
    expect(dec.unreconciledDelta).toBe(-15_000_000);
  });

  it('Hợp đồng có tổng giá trị lớn hơn tổng các đợt đã lập lịch được đánh dấu thiếu lịch và cộng phần chênh vào công nợ chưa có ngày của dự báo', () => {
    const partialScheduleContract: ContractRecord = {
      id: 'hd-gap-01',
      code: 'HD-GAP-01',
      entityId: 'KNA-HOLDINGS',
      department: 'Dự án',
      counterparty: 'Khách hàng Chưa chia đủ đợt',
      title: 'HĐ 100tr mới lập lịch 60tr',
      totalValue: 100_000_000,
      installments: [
        { code: 'D01', label: 'Đợt 1', dueDate: '2026-12-05', expectedAmount: 60_000_000 },
      ],
      version: 1,
      updatedAt: '2026-12-01',
    };
    const txs: TransactionRecord[] = [
      {
        id: 'tx-gap-1',
        accountId: 'acc-1',
        accountCode: 'VCB-01',
        entityId: 'KNA-HOLDINGS',
        date: '2026-12-05',
        direction: 'inflow',
        amount: 60_000_000,
        description: 'Thu đủ đợt 1',
        contractId: 'hd-gap-01',
        installmentCode: 'D01',
        confirmedByAccounting: true,
        updatedAt: '2026-12-05',
      },
    ];

    const sum = computeContractSummary(partialScheduleContract, txs, '2026-12-11');
    expect(sum.totalRemaining).toBe(40_000_000);
    expect(sum.hasUnscheduledBalance).toBe(true);
    expect(sum.status).toBe('missing_date');

    const fc = compute13WeekForecast({
      openingBalanceAmount: 0,
      openingBalanceDate: '2026-12-01',
      startDateISO: '2026-12-11',
      entityFilter: 'KNA-HOLDINGS',
      contracts: [partialScheduleContract],
      expenses: [],
      transactions: txs,
      bankAccounts: [],
      referenceDateISO: '2026-12-11',
    });
    expect(fc.unscheduledReceivableTotal).toBe(40_000_000);
  });
});

describe('Mục 4 — Bảo đảm báo cáo tải đủ dữ liệu, kiểm tra đủ 5 tab & phân trang không lệch KPI', () => {
  it('Tự chia chunk đọc Google Sheet vượt mốc A1:AC500 và >5000 dòng, đồng thời giữ đúng chỉ số dòng 1-based khi ghép chunk', () => {
    const chunks = buildSheetChunkRanges({
      tabName: 'Giao dịch thu chi',
      rowCount: 5200,
      columnCount: 40,
      chunkRows: 2000,
    });
    expect(chunks).toEqual([
      { startRow1Based: 1, endRow1Based: 2000, range: `'Giao dịch thu chi'!A1:AN2000` },
      { startRow1Based: 2001, endRow1Based: 4000, range: `'Giao dịch thu chi'!A2001:AN4000` },
      { startRow1Based: 4001, endRow1Based: 5200, range: `'Giao dịch thu chi'!A4001:AN5200` },
    ]);

    const merged = mergeSheetRowChunks([
      { startRow1Based: 1, values: [['KNA_ROW_ID', 'Số tiền'], ['GD-1', '100']] },
      { startRow1Based: 2001, values: [['GD-2001', '500']] },
    ]);
    expect(merged.length).toBe(2001);
    expect(merged[0][0]).toBe('KNA_ROW_ID');
    expect(merged[1][0]).toBe('GD-1');
    expect(merged[2000][0]).toBe('GD-2001');
  });

  it('Bắt buộc đủ cả 5 tab (gồm Đầu tư tài chính) và đúng cấu trúc cột mới xác nhận đồng bộ đầy đủ', () => {
    const baseTab = (
      tabKey: 'contracts' | 'receipts' | 'expenses' | 'transactions' | 'investments',
      label: string,
      overrides: Partial<import('./types.ts').TabDataQualityReport> = {},
    ): import('./types.ts').TabDataQualityReport => ({
      tabKey,
      expectedLabel: label,
      matchedTabName: label,
      exists: true,
      headerFound: true,
      structureValid: true,
      missingColumns: [],
      scannedRows: 100,
      scannedColumns: 36,
      sourceRows: 20,
      validRows: 20,
      errorRows: 0,
      truncated: false,
      writeBackOk: true,
      complete: true,
      issues: [],
      ...overrides,
    });

    const missingInvestments = evaluateRequiredTabsCompleteness([
      baseTab('contracts', 'Danh mục hợp đồng'),
      baseTab('receipts', 'Tiền thực nhận'),
      baseTab('expenses', 'Chi phí'),
      baseTab('transactions', 'Giao dịch thu chi'),
      baseTab('investments', 'Đầu tư tài chính', {
        exists: false,
        matchedTabName: '',
        headerFound: false,
        structureValid: false,
        complete: false,
        sourceRows: 0,
        validRows: 0,
      }),
    ]);
    expect(missingInvestments.allRequiredTabsValid).toBe(false);
    expect(missingInvestments.missingTabKeys).toEqual(['investments']);

    const invalidExpenses = evaluateRequiredTabsCompleteness([
      baseTab('contracts', 'Danh mục hợp đồng'),
      baseTab('receipts', 'Tiền thực nhận'),
      baseTab('expenses', 'Chi phí', {
        structureValid: false,
        missingColumns: ['Mã khoản chi'],
        complete: false,
      }),
      baseTab('transactions', 'Giao dịch thu chi'),
      baseTab('investments', 'Đầu tư tài chính'),
    ]);
    expect(invalidExpenses.allRequiredTabsValid).toBe(false);
    expect(invalidExpenses.invalidStructureTabKeys).toEqual(['expenses']);

    const allValid = evaluateRequiredTabsCompleteness([
      baseTab('contracts', 'Danh mục hợp đồng', { sourceRows: 10, validRows: 9, errorRows: 1 }),
      baseTab('receipts', 'Tiền thực nhận', { sourceRows: 15, validRows: 15, errorRows: 0 }),
      baseTab('expenses', 'Chi phí', { sourceRows: 12, validRows: 11, errorRows: 1 }),
      baseTab('transactions', 'Giao dịch thu chi', { sourceRows: 30, validRows: 30, errorRows: 0 }),
      baseTab('investments', 'Đầu tư tài chính', { sourceRows: 5, validRows: 5, errorRows: 0 }),
    ]);
    expect(allValid.allRequiredTabsValid).toBe(true);
    expect(allValid.totalSourceRows).toBe(72);
    expect(allValid.totalValidRows).toBe(70);
    expect(allValid.totalErrorRows).toBe(2);
  });

  it('Phát hiện sai cấu trúc cột và thống kê chính xác dòng nguồn, dòng hợp lệ, dòng lỗi trên parser Sheet', () => {
    const badContracts = parseContractsSheetRows(
      [
        ['Pháp nhân', 'Khách hàng', 'Tổng giá trị'],
        ['KNA-HOLDINGS', 'Công ty X', '100.000.000'],
      ],
      DEMO_WORKSPACE.entities,
      {
        sourceSpreadsheetId: 'sheet-m4',
        sourceTabName: 'Danh mục hợp đồng',
        syncVersion: 1,
      },
    );
    expect(badContracts.structureValid).toBe(false);
    expect(badContracts.missingColumns.length).toBeGreaterThan(0);

    const invParsed = parseInvestmentsSheetRows(
      [
        ['KNA_ROW_ID', 'Mã khoản', 'Pháp nhân', 'Tên khoản đầu tư', 'Loại tài sản', 'Vốn gốc', 'Giá trị hiện tại', 'Lợi suất'],
        ['KNA-DT-1', 'DT-01', 'KNA-HOLDINGS', 'Tiền gửi VCB 6T', 'Tiền gửi kỳ hạn', '500.000.000', '510.000.000', '6.2'],
        ['KNA-DT-2', '', 'KNA-HOLDINGS', '', 'Trái phiếu', '0', '0', '0'],
        ['', 'Tổng cộng', '', '', '', '500.000.000', '510.000.000', ''],
      ],
      DEMO_WORKSPACE.entities,
      {
        sourceSpreadsheetId: 'sheet-m4',
        sourceTabName: 'Đầu tư tài chính',
        syncVersion: 1,
      },
    );
    expect(invParsed.structureValid).toBe(true);
    expect(invParsed.sourceRows).toBe(2);
    expect(invParsed.validRows).toBe(1);
    expect(invParsed.errorRows).toBe(1);
  });

  it('Phân trang bảng trên giao diện (paginateRows) không làm thay đổi tổng KPI của computeReportAggregateSnapshot', () => {
    const manyContracts: ContractRecord[] = Array.from({ length: 60 }, (_, idx) => ({
      id: `hd-m4-${idx + 1}`,
      code: `HD-M4-${String(idx + 1).padStart(3, '0')}`,
      entityId: idx % 2 === 0 ? 'KNA-HOLDINGS' : 'KNA-TRADING',
      department: 'Tư vấn',
      counterparty: `Khách hàng ${idx + 1}`,
      title: `Hợp đồng kiểm thử ${idx + 1}`,
      totalValue: 10_000_000,
      installments: [
        {
          code: 'D01',
          label: 'Đợt 1',
          dueDate: '2026-12-20',
          expectedAmount: 10_000_000,
        },
      ],
      version: 1,
      syncStatus: 'active',
      updatedAt: '2026-12-10',
    }));

    const snapshot = computeReportAggregateSnapshot({
      workspace: DEMO_WORKSPACE,
      contracts: manyContracts,
      expenses: DEMO_EXPENSES,
      bankAccounts: DEMO_BANK_ACCOUNTS,
      transactions: DEMO_TRANSACTIONS,
      receiptAllocations: DEMO_RECEIPT_ALLOCATIONS,
      investments: [],
      referenceDateISO: DEMO_REFERENCE_DATE,
      syncVersion: 7,
      computedBy: 'backend_api',
    });

    expect(snapshot.consolidated.totalReceivableRemaining).toBe(600_000_000);
    expect(snapshot.consolidated.activeContractCount).toBe(60);

    const page1 = paginateRows(manyContracts, 1, 25);
    const page3 = paginateRows(manyContracts, 3, 25);
    expect(page1.items.length).toBe(25);
    expect(page1.totalPages).toBe(3);
    expect(page1.startIndex).toBe(1);
    expect(page1.endIndex).toBe(25);

    expect(page3.items.length).toBe(10);
    expect(page3.startIndex).toBe(51);
    expect(page3.endIndex).toBe(60);

    const directSum = manyContracts.reduce(
      (sum, c) =>
        sum +
        computeContractSummary(
          c,
          DEMO_TRANSACTIONS,
          DEMO_REFERENCE_DATE,
          DEMO_RECEIPT_ALLOCATIONS,
        ).totalRemaining,
      0,
    );
    expect(snapshot.consolidated.totalReceivableRemaining).toBe(directSum);
  });
});

describe('Mục 5 — Kiểm tra dữ liệu đầu vào nghiêm túc, cách ly lỗi & bảo vệ snapshot hợp lệ gần nhất', () => {
  it('Phân biệt rõ ràng số 0, ô trống và dữ liệu không hợp lệ ở parseStrictFinancialCell và parseStrictDateCell', () => {
    expect(parseStrictFinancialCell('')).toEqual({ kind: 'empty', value: null, raw: '' });
    expect(parseStrictFinancialCell('   ')).toEqual({ kind: 'empty', value: null, raw: '' });
    expect(parseStrictFinancialCell('0')).toEqual({ kind: 'zero', value: 0, raw: '0' });
    expect(parseStrictFinancialCell('0,00')).toEqual({ kind: 'zero', value: 0, raw: '0,00' });
    expect(parseStrictFinancialCell(0)).toEqual({ kind: 'zero', value: 0, raw: '0' });
    expect(parseStrictFinancialCell('15.000.000')).toEqual({
      kind: 'valid',
      value: 15_000_000,
      raw: '15.000.000',
    });
    expect(parseStrictFinancialCell('abc').kind).toBe('invalid');
    expect(parseStrictFinancialCell('NA').kind).toBe('invalid');
    expect(parseStrictFinancialCell('12abc34').kind).toBe('invalid');

    expect(parseStrictDateCell('')).toEqual({ kind: 'empty', value: null, raw: '' });
    expect(parseStrictDateCell('15/12/2026')).toEqual({
      kind: 'valid',
      value: '2026-12-15',
      raw: '15/12/2026',
    });
    expect(parseStrictDateCell('31/02/2026').kind).toBe('invalid');
    expect(parseStrictDateCell('không rõ ngày').kind).toBe('invalid');
  });

  it('Không gán pháp nhân trống sang pháp nhân đầu tiên và không tự tạo pháp nhân mới từ lỗi gõ tên', () => {
    const emptyEnt = resolveEntityStrict('', DEMO_WORKSPACE.entities);
    expect(emptyEnt.ok).toBe(false);
    if (!emptyEnt.ok) expect(emptyEnt.reason).toBe('empty');

    const typoEnt = resolveEntityStrict('KNA-HOLDINGZ', DEMO_WORKSPACE.entities);
    expect(typoEnt.ok).toBe(false);
    if (!typoEnt.ok) expect(typoEnt.reason).toBe('unknown');

    const validEnt = resolveEntityStrict('KNA Holdings', DEMO_WORKSPACE.entities);
    expect(validEnt.ok).toBe(true);
    if (validEnt.ok) expect(validEnt.entityId).toBe('KNA-HOLDINGS');

    const parsedContracts = parseContractsSheetRows(
      [
        ['KNA_ROW_ID', 'Pháp nhân', 'Mã hợp đồng', 'Khách hàng', 'Tổng giá trị'],
        ['KNA-HD-OK1', 'KNA-HOLDINGS', 'HD-OK-01', 'Khách Hợp Lệ', '100.000.000'],
        ['KNA-HD-EMP1', '', 'HD-EMPTY-ENT', 'Khách Trống PN', '50.000.000'],
        ['KNA-HD-TYP1', 'KNA-HOLDINGZ', 'HD-TYPO-ENT', 'Khách Gõ Nhầm PN', '80.000.000'],
      ],
      DEMO_WORKSPACE.entities,
    );

    // Chỉ dòng hợp lệ đi vào contracts; 2 dòng lỗi bị cách ly rõ theo tab, dòng nguồn, ID và trường
    expect(parsedContracts.contracts.length).toBe(1);
    expect(parsedContracts.contracts[0].code).toBe('HD-OK-01');
    expect(parsedContracts.errorRows).toBe(2);
    expect(parsedContracts.quarantinedDocIds.has(buildDocIdFromKnaRowId('hd-sh', 'KNA-HD-EMP1'))).toBe(true);
    expect(parsedContracts.quarantinedDocIds.has(buildDocIdFromKnaRowId('hd-sh', 'KNA-HD-TYP1'))).toBe(true);

    const empIssue = parsedContracts.validationIssues.find((i) => i.knaRowId === 'KNA-HD-EMP1');
    expect(empIssue?.tabKey).toBe('contracts');
    expect(empIssue?.rowNumber).toBe(3);
    expect(empIssue?.field).toBe('Pháp nhân');
    expect(empIssue?.severity).toBe('error');

    const typoIssue = parsedContracts.validationIssues.find((i) => i.knaRowId === 'KNA-HD-TYP1');
    expect(typoIssue?.rowNumber).toBe(4);
    expect(typoIssue?.rawValue).toBe('KNA-HOLDINGZ');
    expect(typoIssue?.field).toBe('Pháp nhân');
  });

  it('Kiểm tra danh mục tài khoản ngân hàng, mã khoản chi, mã hợp đồng và mã đợt — không tự gán chéo pháp nhân hay bỏ qua dữ liệu sai', () => {
    // 1. Tài khoản ngân hàng
    expect(resolveBankAccountStrict('', 'KNA-HOLDINGS', DEMO_BANK_ACCOUNTS).ok).toBe(false);
    expect(resolveBankAccountStrict('TK-KHONG-TON-TAI', 'KNA-HOLDINGS', DEMO_BANK_ACCOUNTS).ok).toBe(false);
    const holdingsAcc = DEMO_BANK_ACCOUNTS.find((a) => a.entityId === 'KNA-HOLDINGS')!;
    const tradingAcc = DEMO_BANK_ACCOUNTS.find((a) => a.entityId === 'KNA-TRADING')!;
    const servicesAcc = DEMO_BANK_ACCOUNTS.find((a) => a.entityId === 'KNA-SERVICES')!;
    expect(resolveBankAccountStrict(holdingsAcc.accountCode, 'KNA-HOLDINGS', DEMO_BANK_ACCOUNTS).ok).toBe(true);
    // Dùng tài khoản riêng của Services (TCB-02) hoặc STK riêng của Trading cho Holdings => phải chặn
    const crossAccByCode = resolveBankAccountStrict(servicesAcc.accountCode, 'KNA-HOLDINGS', DEMO_BANK_ACCOUNTS);
    expect(crossAccByCode.ok).toBe(false);
    const crossAccByNumber = resolveBankAccountStrict(tradingAcc.accountNumber!, 'KNA-HOLDINGS', DEMO_BANK_ACCOUNTS);
    expect(crossAccByNumber.ok).toBe(false);

    // 2. Parser Giao dịch thu chi & Tiền thực nhận
    const res = parseTransactionsAndReceiptsRows({
      contracts: DEMO_CONTRACTS,
      expenses: DEMO_EXPENSES,
      entities: DEMO_WORKSPACE.entities,
      bankAccounts: DEMO_BANK_ACCOUNTS,
      transactionRows: [
        ['KNA_ROW_ID', 'Ngày giao dịch', 'Pháp nhân', 'Mã tài khoản', 'Thu/Chi', 'Số tiền', 'Mã khoản chi', 'Mã sao kê'],
        // Hợp lệ
        ['KNA-GD-M5-OK', '10/12/2026', 'KNA-HOLDINGS', holdingsAcc.accountCode, 'Thu', '50.000.000', '', 'SK-M5-OK'],
        // Lỗi 1: Tài khoản không có trong danh mục
        ['KNA-GD-M5-BADACC', '10/12/2026', 'KNA-HOLDINGS', 'ACB-UNKNOWN', 'Chi', '10.000.000', '', 'SK-BADACC'],
        // Lỗi 2: Ngày sai lịch 31/02/2026
        ['KNA-GD-M5-BADDATE', '31/02/2026', 'KNA-HOLDINGS', holdingsAcc.accountCode, 'Chi', '10.000.000', '', 'SK-BADDATE'],
        // Lỗi 3: Thu/Chi trống (không tự đoán Chi)
        ['KNA-GD-M5-BADDIR', '10/12/2026', 'KNA-HOLDINGS', holdingsAcc.accountCode, '', '10.000.000', '', 'SK-BADDIR'],
        // Lỗi 4: Mã khoản chi không tồn tại trong sổ Chi phí của Holdings
        ['KNA-GD-M5-BADEXP', '10/12/2026', 'KNA-HOLDINGS', holdingsAcc.accountCode, 'Chi', '10.000.000', 'CP-KHONG-CO', 'SK-BADEXP'],
      ],
      receiptRows: [
        ['KNA_ROW_ID', 'Pháp nhân', 'ID giao dịch', 'Mã hợp đồng', 'Mã đợt', 'Ngày thực nhận', 'Số tiền phân bổ'],
        // Hợp lệ
        ['KNA-TTN-M5-OK', 'KNA-HOLDINGS', 'KNA-GD-M5-OK', DEMO_CONTRACTS[0].code, DEMO_CONTRACTS[0].installments[0].code, '10/12/2026', '50.000.000'],
        // Lỗi 1: Mã hợp đồng không tồn tại
        ['KNA-TTN-M5-BADHD', 'KNA-HOLDINGS', 'KNA-GD-M5-OK', 'HD-KHONG-CO', 'D01', '10/12/2026', '20.000.000'],
        // Lỗi 2: Mã đợt không tồn tại trên lịch hợp đồng
        ['KNA-TTN-M5-BADINST', 'KNA-HOLDINGS', 'KNA-GD-M5-OK', DEMO_CONTRACTS[0].code, 'DOT-999', '10/12/2026', '20.000.000'],
        // Lỗi 3: Số tiền bằng 0
        ['KNA-TTN-M5-ZERO', 'KNA-HOLDINGS', 'KNA-GD-M5-OK', DEMO_CONTRACTS[0].code, DEMO_CONTRACTS[0].installments[0].code, '10/12/2026', '0'],
      ],
    });

    expect(res.transactions.length).toBe(1);
    expect(res.transactions[0].knaRowId).toBe('KNA-GD-M5-OK');
    expect(res.transactionsErrorRows).toBe(4);
    expect(res.quarantinedTransactionDocIds.size).toBe(4);

    expect(res.receiptAllocations.length).toBe(1);
    expect(res.receiptAllocations[0].knaRowId).toBe('KNA-TTN-M5-OK');
    expect(res.receiptsErrorRows).toBe(3);
    expect(res.quarantinedAllocationDocIds.size).toBe(3);

    expect(res.validationIssues.some((i) => i.knaRowId === 'KNA-GD-M5-BADACC' && i.field === 'Mã tài khoản')).toBe(true);
    expect(res.validationIssues.some((i) => i.knaRowId === 'KNA-GD-M5-BADDATE' && i.field === 'Ngày giao dịch')).toBe(true);
    expect(res.validationIssues.some((i) => i.knaRowId === 'KNA-GD-M5-BADDIR' && i.field === 'Thu/Chi')).toBe(true);
    expect(res.validationIssues.some((i) => i.knaRowId === 'KNA-GD-M5-BADEXP' && i.field === 'Mã khoản chi')).toBe(true);
    expect(res.validationIssues.some((i) => i.knaRowId === 'KNA-TTN-M5-BADHD' && i.field === 'Mã hợp đồng')).toBe(true);
    expect(res.validationIssues.some((i) => i.knaRowId === 'KNA-TTN-M5-BADINST' && i.field === 'Mã đợt')).toBe(true);
    expect(res.validationIssues.some((i) => i.knaRowId === 'KNA-TTN-M5-ZERO' && i.field === 'Số tiền phân bổ')).toBe(true);
  });

  it('Giữ nguyên số 0 tường minh trên Chi phí (incurredAmount=0) & Đầu tư (NAV=0), đồng thời cách ly ngày/số sai định dạng', () => {
    const expRes = parseExpensesSheetRows(
      [
        ['KNA_ROW_ID', 'Pháp nhân', 'Mã khoản chi', 'Nhà cung cấp', 'Số dự kiến', 'Số phát sinh', 'Ngày dự kiến chi'],
        // Ô Số phát sinh = "0" (tường minh) => incurredAmount === 0
        ['KNA-CP-Z1', 'KNA-HOLDINGS', 'CP-ZERO-01', 'NCC A', '20.000.000', '0', '15/12/2026'],
        // Ô Số phát sinh = "" (trống) => incurredAmount === undefined
        ['KNA-CP-E1', 'KNA-HOLDINGS', 'CP-EMPTY-01', 'NCC B', '20.000.000', '', '15/12/2026'],
        // Ô Số phát sinh = "lỗi text" => cách ly
        ['KNA-CP-B1', 'KNA-HOLDINGS', 'CP-BAD-01', 'NCC C', '20.000.000', 'chưa rõ', '15/12/2026'],
        // Ngày sai lịch 31/02/2026 => cách ly (không âm thầm bỏ qua)
        ['KNA-CP-D1', 'KNA-HOLDINGS', 'CP-BADDATE-01', 'NCC D', '20.000.000', '', '31/02/2026'],
      ],
      DEMO_WORKSPACE.entities,
    );
    expect(expRes.expenses.length).toBe(2);
    expect(expRes.errorRows).toBe(2);
    const cpZero = expRes.expenses.find((e) => e.code === 'CP-ZERO-01')!;
    const cpEmpty = expRes.expenses.find((e) => e.code === 'CP-EMPTY-01')!;
    expect(cpZero.incurredAmount).toBe(0);
    expect(cpEmpty.incurredAmount).toBeUndefined();

    const invRes = parseInvestmentsSheetRows(
      [
        ['KNA_ROW_ID', 'Mã khoản', 'Pháp nhân', 'Tên khoản đầu tư', 'Vốn gốc', 'Giá trị hiện tại', 'Ngày đáo hạn'],
        // NAV nhập tường minh = 0 => giữ 0 (không tự thay bằng Vốn gốc!)
        ['KNA-DT-Z1', 'DT-ZERO-NAV', 'KNA-HOLDINGS', 'Khoản lỗ trắng', '100.000.000', '0', '31/12/2026'],
        // NAV để trống => dùng Vốn gốc 100tr
        ['KNA-DT-E1', 'DT-EMPTY-NAV', 'KNA-HOLDINGS', 'Tiền gửi mới', '100.000.000', '', '31/12/2026'],
        // Ngày đáo hạn sai lịch 31/04/2026 => cách ly
        ['KNA-DT-D1', 'DT-BAD-DATE', 'KNA-HOLDINGS', 'Trái phiếu sai ngày', '100.000.000', '105.000.000', '31/04/2026'],
      ],
      DEMO_WORKSPACE.entities,
    );
    expect(invRes.investments.length).toBe(2);
    expect(invRes.errorRows).toBe(1);
    expect(invRes.investments.find((i) => i.code === 'DT-ZERO-NAV')?.currentValue).toBe(0);
    expect(invRes.investments.find((i) => i.code === 'DT-EMPTY-NAV')?.currentValue).toBe(100_000_000);
    expect(invRes.validationIssues.some((i) => i.knaRowId === 'KNA-DT-D1' && i.field === 'Ngày đáo hạn')).toBe(true);
  });

  it('Kiểm tra tổng lịch thu vs giá trị hợp đồng, % thu trước, phân bổ đợt và KHÔNG cắt hợp đồng định kỳ về 12 kỳ (hỗ trợ đến 120 kỳ, vượt báo lỗi rõ)', () => {
    const res = parseContractsSheetRows(
      [
        [
          'KNA_ROW_ID',
          'Pháp nhân',
          'Mã hợp đồng',
          'Khách hàng',
          'Loại hợp đồng',
          'Ngày bắt đầu',
          'Số kỳ',
          'Giá trị mỗi kỳ',
          'Tổng giá trị',
          '% Thu trước',
          'Số đợt sau',
          'Phân bổ tiền',
        ],
        // 1. Hợp đồng định kỳ 24 kỳ (2 năm) -> PHẢI sinh đủ 24 kỳ, KHÔNG bị cắt về 12 kỳ!
        ['KNA-HD-R24', 'KNA-HOLDINGS', 'HD-REC-24', 'KH Định kỳ 24T', 'Định kỳ', '01/01/2026', '24', '10.000.000', '240.000.000', '', '', ''],
        // 2. Hợp đồng định kỳ 150 kỳ (> MAX_CONTRACT_PERIODS = 120) -> báo lỗi giới hạn rõ ràng, không cắt âm thầm
        ['KNA-HD-R150', 'KNA-HOLDINGS', 'HD-REC-150', 'KH Quá giới hạn', 'Định kỳ', '01/01/2026', '150', '5.000.000', '750.000.000', '', '', ''],
        // 3. Hợp đồng định kỳ lệch tổng giá trị khai báo (12 * 10tr = 120tr nhưng ghi tổng 150tr)
        ['KNA-HD-RMIS', 'KNA-HOLDINGS', 'HD-REC-MISMATCH', 'KH Lệch tổng', 'Định kỳ', '01/01/2026', '12', '10.000.000', '150.000.000', '', '', ''],
        // 4. Hợp đồng dự án: % thu trước = 120% -> lỗi
        ['KNA-HD-PADV', 'KNA-HOLDINGS', 'HD-PROJ-BADADV', 'KH Lỗi %', 'Theo dự án', '', '', '', '100.000.000', '120%', '2', ''],
        // 5. Hợp đồng dự án: 20% thu trước (20tr), còn lại 80tr nhưng Phân bổ tiền ghi 30tr|30tr = 60tr (lệch 20tr) -> lỗi
        ['KNA-HD-PSUM', 'KNA-HOLDINGS', 'HD-PROJ-BADSUM', 'KH Lệch phân bổ', 'Theo dự án', '', '', '', '100.000.000', '20%', '2', '30.000.000|30.000.000'],
        // 6. Hợp đồng dự án chuẩn: 30% thu trước (30tr) + phân bổ 2 đợt sau 40tr|30tr = 70tr -> tổng = 100tr (hợp lệ)
        ['KNA-HD-POK', 'KNA-HOLDINGS', 'HD-PROJ-OK', 'KH Dự án Chuẩn', 'Theo dự án', '', '', '', '100.000.000', '30%', '2', '40.000.000|30.000.000'],
      ],
      DEMO_WORKSPACE.entities,
    );

    expect(MAX_CONTRACT_PERIODS).toBe(120);
    expect(res.contracts.length).toBe(2);
    expect(res.errorRows).toBe(4);

    const rec24 = res.contracts.find((c) => c.code === 'HD-REC-24')!;
    expect(rec24.installments.length).toBe(24);
    expect(rec24.installments.reduce((s, i) => s + i.expectedAmount, 0)).toBe(240_000_000);

    const projOk = res.contracts.find((c) => c.code === 'HD-PROJ-OK')!;
    expect(projOk.installments.map((i) => i.expectedAmount)).toEqual([30_000_000, 40_000_000, 30_000_000]);

    expect(res.validationIssues.some((i) => i.knaRowId === 'KNA-HD-R150' && i.field === 'Số kỳ')).toBe(true);
    expect(res.validationIssues.some((i) => i.knaRowId === 'KNA-HD-RMIS' && i.field === 'Tổng phải thu')).toBe(true);
    expect(res.validationIssues.some((i) => i.knaRowId === 'KNA-HD-PADV' && i.field === '% thu trước')).toBe(true);
    expect(res.validationIssues.some((i) => i.knaRowId === 'KNA-HD-PSUM' && i.field === 'Phân bổ tiền')).toBe(true);
  });

  it('Dòng đang bị cách ly lỗi trên Sheet KHÔNG bị vô hiệu mất nguồn (source_removed) và snapshot chưa đủ điều kiện giữ nguyên bản hợp lệ gần nhất', () => {
    const existingContract: ContractRecord = {
      id: buildDocIdFromKnaRowId('hd-sh', 'KNA-HD-EXIST1'),
      knaRowId: 'KNA-HD-EXIST1',
      sourceSpreadsheetId: 'sheet-m5',
      sourceTabName: 'Danh mục hợp đồng',
      syncVersion: 3,
      syncStatus: 'active',
      code: 'HD-EXIST-01',
      entityId: 'KNA-HOLDINGS',
      department: 'Dự án',
      counterparty: 'KH Đang tồn tại',
      title: 'HĐ hợp lệ từ v3',
      totalValue: 120_000_000,
      installments: [{ code: 'D01', label: 'Đợt 1', dueDate: '2026-12-20', expectedAmount: 120_000_000 }],
      version: 1,
      updatedAt: '2026-12-10',
    };

    const fullSnapshots: SheetTabSnapshots = {
      contracts: { matched: true, tabName: 'Danh mục hợp đồng', headerFound: true, structureValid: true, truncated: false, writeBackOk: true, complete: true },
      receipts: { matched: true, tabName: 'Tiền thực nhận', headerFound: true, structureValid: true, truncated: false, writeBackOk: true, complete: true },
      expenses: { matched: true, tabName: 'Chi phí', headerFound: true, structureValid: true, truncated: false, writeBackOk: true, complete: true },
      transactions: { matched: true, tabName: 'Giao dịch thu chi', headerFound: true, structureValid: true, truncated: false, writeBackOk: true, complete: true },
      investments: { matched: true, tabName: 'Đầu tư tài chính', headerFound: true, structureValid: true, truncated: false, writeBackOk: true, complete: true },
    };

    // Khi KNA-HD-EXIST1 tạm bị lỗi gõ sai trên Sheet nên nằm trong quarantinedDocIds.contracts,
    // computeSheetSyncPlan KHÔNG được chuyển nó sang source_removed!
    const plan = computeSheetSyncPlan({
      sourceSpreadsheetId: 'sheet-m5',
      syncBatchId: 'batch-m5',
      syncVersion: 4,
      tabSnapshots: fullSnapshots,
      closedThroughDate: '2026-11-30',
      incomingContracts: [],
      existingContracts: [existingContract],
      incomingExpenses: [],
      existingExpenses: [],
      incomingTransactions: [],
      existingTransactions: [],
      incomingReceiptAllocations: [],
      existingReceiptAllocations: [],
      incomingInvestments: [],
      existingInvestments: [],
      quarantinedDocIds: {
        contracts: new Set([existingContract.id]),
      },
    });
    expect(plan.contractsToDeactivate.length).toBe(0);

    // Bảo vệ snapshot hợp lệ gần nhất khi bản đồng bộ mới thiếu tab (không ghi đè KPI v3)
    const lastValidV3 = computeReportAggregateSnapshot({
      workspace: DEMO_WORKSPACE,
      contracts: [existingContract],
      expenses: [],
      bankAccounts: DEMO_BANK_ACCOUNTS,
      transactions: [],
      receiptAllocations: [],
      investments: [],
      referenceDateISO: DEMO_REFERENCE_DATE,
      syncVersion: 3,
      computedBy: 'backend_api',
      nowISO: '2026-12-10T08:00:00Z',
    });

    const preserved = attachUnpublishedSyncNotice({
      lastValidAggregate: lastValidV3,
      notice: {
        attemptedAt: '2026-12-11T09:00:00Z',
        attemptedSyncVersion: 4,
        sourceSpreadsheetTitle: 'KNA Master Sheet',
        reason: 'Bản đồng bộ mới chưa đạt điều kiện đầy đủ (thiếu 1 tab bắt buộc).',
        missingTabKeys: ['investments'],
        invalidStructureTabKeys: [],
        totalSourceRows: 50,
        totalValidRows: 48,
        totalErrorRows: 2,
        tabReports: [],
        validationIssues: [],
      },
    });

    // Giữ nguyên toàn bộ KPI và syncVersion của bản hợp lệ v3, đồng thời đính kèm thông báo chưa công bố v4
    expect(preserved.syncVersion).toBe(3);
    expect(preserved.consolidated.totalReceivableRemaining).toBe(120_000_000);
    expect(preserved.allRequiredTabsValid).toBe(true);
    expect(preserved.unpublishedSync?.attemptedSyncVersion).toBe(4);
    expect(preserved.unpublishedSync?.missingTabKeys).toEqual(['investments']);
  });
});

describe('6. Sửa thu hồi quyền, vai trò thống nhất & ràng buộc chống trùng mã ở Rules', () => {
  it('ưu tiên nguồn phân quyền thống nhất allowed_emails khi đổi vai trò (nâng/hạ quyền) dù users/{uid} còn lưu role cũ', () => {
    const staleMemberProfile = {
      uid: 'uid-staff-1',
      email: 'staff@knagroup.vn',
      displayName: 'Nhân viên A',
      role: 'finance' as const,
      entityScopes: [],
      departmentScopes: [],
      canExportMaster: false,
      active: true,
      allowedEmailDocId: buildEmailDocId('staff@knagroup.vn'),
      updatedAt: '2026-04-01T00:00:00.000Z',
    };

    // 1. Nâng từ member -> admin trong allowed_emails: hiệu lực tức thời dù users/{uid} cũ vẫn là finance
    const promoted = resolveEffectiveSessionAccess({
      authUid: 'uid-staff-1',
      authEmail: 'STAFF@knagroup.vn',
      allowRecord: {
        id: buildEmailDocId('staff@knagroup.vn'),
        email: 'staff@knagroup.vn',
        displayName: 'Nhân viên A',
        role: 'admin',
        active: true,
        addedBy: BOOTSTRAP_ADMIN_EMAIL,
        updatedAt: '2026-04-02T00:00:00.000Z',
      },
      userProfile: staleMemberProfile,
      nowISO: '2026-04-02T01:00:00.000Z',
    });
    expect(promoted.allowed).toBe(true);
    if (promoted.allowed) {
      expect(promoted.effectiveRole).toBe('admin');
      expect(promoted.profileRole).toBe('admin');
      expect(promoted.canExportMaster).toBe(true);
      expect(promoted.syncedProfile.role).toBe('admin');
    }

    // 2. Hạ từ admin -> member trong allowed_emails: lập tức mất quyền admin dù users/{uid} cũ còn lưu role = admin
    const demoted = resolveEffectiveSessionAccess({
      authUid: 'uid-staff-1',
      authEmail: 'staff@knagroup.vn',
      allowRecord: {
        id: buildEmailDocId('staff@knagroup.vn'),
        email: 'staff@knagroup.vn',
        displayName: 'Nhân viên A',
        role: 'member',
        active: true,
        addedBy: BOOTSTRAP_ADMIN_EMAIL,
        updatedAt: '2026-04-03T00:00:00.000Z',
      },
      userProfile: { ...staleMemberProfile, role: 'admin', canExportMaster: true },
      nowISO: '2026-04-03T01:00:00.000Z',
    });
    expect(demoted.allowed).toBe(true);
    if (demoted.allowed) {
      expect(demoted.effectiveRole).toBe('member');
      expect(demoted.profileRole).toBe('finance');
      expect(demoted.canExportMaster).toBe(false);
      expect(demoted.syncedProfile.role).toBe('finance');
    }
  });

  it('thu hồi quyền lập tức khi bị khóa, xóa khỏi allowed_emails, vô hiệu hóa profile hoặc chưa xác minh email; nhưng luôn bảo vệ admin gốc', () => {
    const existingProfile = {
      uid: 'uid-user-2',
      email: 'member@knagroup.vn',
      displayName: 'Thành viên B',
      role: 'admin' as const,
      entityScopes: [],
      departmentScopes: [],
      canExportMaster: true,
      active: true,
      allowedEmailDocId: buildEmailDocId('member@knagroup.vn'),
      updatedAt: '2026-04-01T00:00:00.000Z',
    };

    // Khóa (active: false) trong allowed_emails
    const locked = resolveEffectiveSessionAccess({
      authUid: 'uid-user-2',
      authEmail: 'member@knagroup.vn',
      allowRecord: {
        id: buildEmailDocId('member@knagroup.vn'),
        email: 'member@knagroup.vn',
        displayName: 'Thành viên B',
        role: 'admin',
        active: false,
        addedBy: BOOTSTRAP_ADMIN_EMAIL,
        updatedAt: '2026-04-04T00:00:00.000Z',
      },
      userProfile: existingProfile,
    });
    expect(locked.allowed).toBe(false);
    if (!locked.allowed) expect(locked.revocationCode).toBe('allowlist_inactive');

    // Xóa hẳn khỏi allowed_emails
    const deleted = resolveEffectiveSessionAccess({
      authUid: 'uid-user-2',
      authEmail: 'member@knagroup.vn',
      allowRecord: null,
      userProfile: existingProfile,
    });
    expect(deleted.allowed).toBe(false);
    if (!deleted.allowed) expect(deleted.revocationCode).toBe('not_in_allowlist');

    // Hồ sơ users/{uid} bị đánh dấu active: false
    const deactivatedProfile = resolveEffectiveSessionAccess({
      authUid: 'uid-user-2',
      authEmail: 'member@knagroup.vn',
      allowRecord: {
        id: buildEmailDocId('member@knagroup.vn'),
        email: 'member@knagroup.vn',
        displayName: 'Thành viên B',
        role: 'member',
        active: true,
        addedBy: BOOTSTRAP_ADMIN_EMAIL,
        updatedAt: '2026-04-04T00:00:00.000Z',
      },
      userProfile: { ...existingProfile, active: false },
    });
    expect(deactivatedProfile.allowed).toBe(false);
    if (!deactivatedProfile.allowed) expect(deactivatedProfile.revocationCode).toBe('profile_deactivated');

    // Email chưa xác minh
    const unverified = resolveEffectiveSessionAccess({
      authUid: 'uid-user-2',
      authEmail: 'member@knagroup.vn',
      emailVerified: false,
      allowRecord: {
        id: buildEmailDocId('member@knagroup.vn'),
        email: 'member@knagroup.vn',
        displayName: 'Thành viên B',
        role: 'member',
        active: true,
        addedBy: BOOTSTRAP_ADMIN_EMAIL,
        updatedAt: '2026-04-04T00:00:00.000Z',
      },
      userProfile: existingProfile,
    });
    expect(unverified.allowed).toBe(false);
    if (!unverified.allowed) expect(unverified.revocationCode).toBe('unverified_email');

    // V2.2: Tài khoản Root Admin duy nhất là baophamgia.work@gmail.com; anhanknguyen05@gmail.com đã bị loại bỏ hoàn toàn đặc quyền mặc định
    expect(BOOTSTRAP_ADMIN_EMAIL).toBe('baophamgia.work@gmail.com');
    expect(isBootstrapAdminEmail('AnhanKNguyen05@gmail.com')).toBe(false);
    expect(isBootstrapAdminEmail('BaoPhamGia.Work@gmail.com')).toBe(true);
    const removedOldAccess = resolveEffectiveSessionAccess({
      authUid: 'uid-old-admin',
      authEmail: 'AnhanKNguyen05@gmail.com',
      allowRecord: null,
      userProfile: null,
    });
    expect(removedOldAccess.allowed).toBe(false);

    const prodAdminAccess = resolveEffectiveSessionAccess({
      authUid: 'uid-prod-admin',
      authEmail: 'baophamgia.work@gmail.com',
      allowRecord: null,
      userProfile: null,
    });
    expect(prodAdminAccess.allowed).toBe(true);
    if (prodAdminAccess.allowed) {
      expect(prodAdminAccess.isBootstrapAdmin).toBe(true);
      expect(prodAdminAccess.effectiveRole).toBe('admin');
      expect(prodAdminAccess.canExportMaster).toBe(true);
    }
  });

  it('chặn người dùng tự sửa role/active/phạm vi quyền, chặn Member quản lý tài khoản, và bảo vệ Root Admin duy nhất khỏi bị xóa/khóa/hạ quyền', () => {
    // Tự cập nhật hồ sơ cá nhân: chỉ được phép sửa displayName và updatedAt
    expect(canUserSelfUpdateProfileKeys(['displayName', 'updatedAt'])).toBe(true);
    expect(canUserSelfUpdateProfileKeys(['displayName'])).toBe(true);
    for (const protectedKey of PROTECTED_RBAC_PROFILE_KEYS) {
      expect(canUserSelfUpdateProfileKeys(['displayName', protectedKey])).toBe(false);
    }

    // Member không được quản lý tài khoản
    const memberTryAdd = validateAdminAllowlistMutation({
      actorRole: 'finance',
      targetEmail: 'new@knagroup.vn',
      action: 'upsert',
      nextRole: 'member',
      nextActive: true,
    });
    expect(memberTryAdd.ok).toBe(false);

    // Admin không được xóa, khóa hoặc hạ vai trò Root Admin duy nhất baophamgia.work@gmail.com
    expect(
      validateAdminAllowlistMutation({
        actorRole: 'admin',
        targetEmail: 'baophamgia.work@gmail.com',
        action: 'delete',
      }).ok
    ).toBe(false);
    expect(
      validateAdminAllowlistMutation({
        actorRole: 'admin',
        targetEmail: 'BAOPHAMGIA.WORK@GMAIL.COM',
        action: 'upsert',
        nextRole: 'admin',
        nextActive: false,
      }).ok
    ).toBe(false);
    expect(
      validateAdminAllowlistMutation({
        actorRole: 'admin',
        targetEmail: 'baophamgia.work@gmail.com',
        action: 'upsert',
        nextRole: 'member',
        nextActive: true,
      }).ok
    ).toBe(false);
    // Tài khoản cũ anhanknguyen05@gmail.com KHÔNG còn được bảo vệ như Root Admin (có thể xóa/thu hồi bình thường)
    expect(
      validateAdminAllowlistMutation({
        actorRole: 'admin',
        targetEmail: 'anhanknguyen05@gmail.com',
        action: 'delete',
      }).ok
    ).toBe(true);

    // Admin được phép quản lý tài khoản khác bình thường
    expect(
      validateAdminAllowlistMutation({
        actorRole: 'admin',
        targetEmail: 'ketoan@knagroup.vn',
        action: 'upsert',
        nextRole: 'member',
        nextActive: true,
      }).ok
    ).toBe(true);
  });

  it('chuẩn hóa businessKeyDocId tất định khớp 1-1 với Firestore Rules và kiểm tra các chốt bảo vệ bắt buộc trong firestore.rules', () => {
    expect(canonicalBusinessKeySegment('HD-2026 / 001')).toBe('HD-2026___001');
    expect(buildBusinessKeyDocId('contract', 'ent-kna-media', 'HD-2026/001')).toBe(
      'contract__ENT-KNA-MEDIA__HD-2026_001'
    );
    expect(buildBusinessKeyDocId('expense', 'ent-kna-studio', 'CHI 2026.05')).toBe(
      'expense__ENT-KNA-STUDIO__CHI_2026_05'
    );

    const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
    const rulesSource = fs.readFileSync(rulesPath, 'utf8');

    // 1. Root Admin duy nhất baophamgia.work@gmail.com; loại bỏ hoàn toàn anhanknguyen05@gmail.com khỏi firestore.rules
    expect(rulesSource).not.toContain('anhanknguyen05@gmail.com');
    expect(rulesSource).toContain("request.auth.token.email.lower() == 'baophamgia.work@gmail.com'");
    expect(rulesSource).toContain('function preservesRootBootstrapAdmin');

    // 2. Nguồn phân quyền hiệu lực duy nhất từ allowed_emails & kiểm tra workspace_members chưa bị thu hồi
    expect(rulesSource).toContain('function hasEffectiveAccess()');
    expect(rulesSource).toContain('function isEffectiveAdmin()');
    expect(rulesSource).toContain('function isEffectiveTeamMember()');
    expect(rulesSource).toContain('function isMemberNotRevoked()');

    // 3. Chặn người dùng tự sửa role / active / canExportMaster / scopes trên users/{userId}
    expect(rulesSource).toContain("affectedKeys().hasOnly(['displayName', 'updatedAt'])");

    // 4. Các collection phụ trợ (user_dashboards, feedback_items, sync_batches) cũng bắt buộc hasEffectiveAccess()
    const dashboardsSection = rulesSource.slice(
      rulesSource.indexOf('match /user_dashboards/{userId}'),
      rulesSource.indexOf('match /feedback_items/{feedbackId}')
    );
    expect(dashboardsSection).toContain('hasEffectiveAccess()');

    const feedbackSection = rulesSource.slice(
      rulesSource.indexOf('match /feedback_items/{feedbackId}'),
      rulesSource.indexOf('match /sync_batches/{batchId}')
    );
    expect(feedbackSection).toContain('hasEffectiveAccess()');

    const syncBatchesSection = rulesSource.slice(
      rulesSource.indexOf('match /sync_batches/{batchId}'),
      rulesSource.indexOf('match /sync_snapshots/{snapshotId}')
    );
    expect(syncBatchesSection).toContain('hasEffectiveAccess()');

    // 5. Chống trùng mã hợp đồng / khoản chi được thực thi bằng transaction (existsAfter + getAfter) và chống chiếm khóa recordId
    expect(rulesSource).toContain('function hasAtomicBusinessKey(ledgerType, recordId, data)');
    expect(rulesSource).toContain('existsAfter(keyPath)');
    expect(rulesSource).toContain('getAfter(keyPath).data.recordId == recordId');
    expect(rulesSource).toContain('resource.data.recordId == request.resource.data.recordId');
  });
});

describe('Mục 7 — Làm đồng bộ tin cậy: Đầu mối máy chủ, khóa chống chạy trùng, kiểm tra phiên bản, backoff & nhật ký lô lỗi', () => {
  it('phân loại lỗi quyền (401/403) dừng ngay và giãn chu kỳ retry tăng dần cho lỗi tạm thời (429/5xx/mạng)', () => {
    const authClass = classifySyncError(new SyncHttpError('Token hết hạn', 401, 'AUTH_EXPIRED', 'auth'));
    expect(authClass.kind).toBe('auth');
    expect(authClass.shouldPausePolling).toBe(true);
    expect(authClass.retryable).toBe(false);
    expect(authClass.failedStage).toBe('auth');

    const forbiddenClass = classifySyncError(new SyncHttpError('Không có quyền đọc Sheet', 403, 'FORBIDDEN', 'fetch_sheet'));
    expect(forbiddenClass.kind).toBe('auth');
    expect(forbiddenClass.shouldPausePolling).toBe(true);
    expect(forbiddenClass.retryable).toBe(false);

    const rateLimitClass = classifySyncError(new SyncHttpError('Google Sheets 429', 429, 'RATE_LIMIT', 'fetch_sheet'));
    expect(rateLimitClass.kind).toBe('transient');
    expect(rateLimitClass.shouldPausePolling).toBe(false);
    expect(rateLimitClass.retryable).toBe(true);

    const normal = computeNextSyncBackoff({
      baseIntervalSec: 30,
      consecutiveFailures: 0,
      pausedDueToAuthError: false,
      jitterRatio: 0,
    });
    expect(normal.shouldSchedule).toBe(true);
    expect(normal.delayMs).toBe(30_000);

    const retry1 = computeNextSyncBackoff({
      baseIntervalSec: 30,
      consecutiveFailures: 1,
      pausedDueToAuthError: false,
      jitterRatio: 0,
    });
    const retry2 = computeNextSyncBackoff({
      baseIntervalSec: 30,
      consecutiveFailures: 2,
      pausedDueToAuthError: false,
      jitterRatio: 0,
    });
    const retryCap = computeNextSyncBackoff({
      baseIntervalSec: 60,
      consecutiveFailures: 10,
      pausedDueToAuthError: false,
      jitterRatio: 1,
    });
    expect(retry1.delayMs).toBe(60_000);
    expect(retry2.delayMs).toBe(120_000);
    expect(retry2.delayMs).toBeGreaterThan(retry1.delayMs);
    expect(retryCap.delayMs).toBeLessThanOrEqual(SYNC_MAX_BACKOFF_MS);

    const paused = computeNextSyncBackoff({
      baseIntervalSec: 30,
      consecutiveFailures: 1,
      pausedDueToAuthError: true,
    });
    expect(paused.shouldSchedule).toBe(false);
    expect(paused.delayMs).toBe(0);
  });

  it('chống chạy trùng bằng lease còn hạn, cho phép chiếm lại lease đã hết hạn và chặn ghi đè từ snapshot phiên bản cũ', () => {
    const nowMs = Date.parse('2026-12-12T10:00:00.000Z');

    const activeState: import('./types.ts').SyncStateRecord = {
      id: 'live_sheet',
      status: 'running',
      publishedSyncVersion: 5,
      leaseId: 'lease-tab-A',
      leaseOwnerEmail: 'a@knagroup.vn',
      leaseAcquiredAt: '2026-12-12T09:59:30.000Z',
      leaseExpiresAt: '2026-12-12T10:01:30.000Z',
      inProgressBatchId: 'batch-5',
      completenessStatus: 'complete',
      consecutiveFailures: 0,
      pausedDueToAuthError: false,
      updatedAt: '2026-12-12T09:59:30.000Z',
    };

    // 1. Tab B không được chạy trùng khi Tab A còn lease
    const blockedConcurrent = evaluateLeaseAcquisition({
      current: activeState,
      requesterLeaseId: 'lease-tab-B',
      expectedPublishedVersion: 5,
      nowMs,
    });
    expect(blockedConcurrent.ok).toBe(false);
    if (!blockedConcurrent.ok) {
      expect(blockedConcurrent.reason).toBe('already_running');
    }

    // 2. Lease đã hết hạn -> cho phép Tab B tiếp quản nếu đúng phiên bản hiện hành
    const expiredState: import('./types.ts').SyncStateRecord = {
      ...activeState,
      leaseExpiresAt: '2026-12-12T09:59:50.000Z',
    };
    const acquiredAfterExpiry = evaluateLeaseAcquisition({
      current: expiredState,
      requesterLeaseId: 'lease-tab-B',
      expectedPublishedVersion: 5,
      nowMs,
    });
    expect(acquiredAfterExpiry.ok).toBe(true);
    if (acquiredAfterExpiry.ok) {
      expect(acquiredAfterExpiry.basePublishedVersion).toBe(5);
      expect(acquiredAfterExpiry.targetVersion).toBe(6);
    }

    // 3. Phiên trình duyệt đang xem snapshot cũ (v4) trong khi Firestore đã công bố v5 -> CHẶN ghi đè
    const idleV5: import('./types.ts').SyncStateRecord = {
      ...activeState,
      status: 'completed',
      leaseId: '',
      leaseExpiresAt: '',
    };
    const staleVersion = evaluateLeaseAcquisition({
      current: idleV5,
      requesterLeaseId: 'lease-stale-tab',
      expectedPublishedVersion: 4,
      nowMs,
    });
    expect(staleVersion.ok).toBe(false);
    if (!staleVersion.ok) {
      expect(staleVersion.reason).toBe('stale_version');
      expect(staleVersion.serverPublishedVersion).toBe(5);
    }
  });

  it('không công bố lô cập nhật dở (lỗi ghi giữa lô, thiếu tab, mất lease hoặc lùi phiên bản)', () => {
    const runningState: import('./types.ts').SyncStateRecord = {
      id: 'live_sheet',
      status: 'running',
      publishedSyncVersion: 5,
      leaseId: 'lease-valid',
      completenessStatus: 'complete',
      consecutiveFailures: 0,
      pausedDueToAuthError: false,
      updatedAt: '2026-12-12T10:00:00.000Z',
    };

    // Lỗi ghi giữa lô (writeErrorsCount > 0) -> KHÔNG công bố
    const midBatchFail = evaluatePublishCommit({
      current: runningState,
      leaseId: 'lease-valid',
      targetVersion: 6,
      writeErrorsCount: 2,
      allRequiredTabsValid: true,
    });
    expect(midBatchFail.ok).toBe(false);
    if (!midBatchFail.ok) expect(midBatchFail.reason).toBe('incomplete_batch');

    // Thiếu tab bắt buộc -> KHÔNG công bố
    const missingTabFail = evaluatePublishCommit({
      current: runningState,
      leaseId: 'lease-valid',
      targetVersion: 6,
      writeErrorsCount: 0,
      allRequiredTabsValid: false,
    });
    expect(missingTabFail.ok).toBe(false);
    if (!missingTabFail.ok) expect(missingTabFail.reason).toBe('incomplete_batch');

    // Mất khóa lease -> KHÔNG công bố
    const lostLease = evaluatePublishCommit({
      current: runningState,
      leaseId: 'lease-other',
      targetVersion: 6,
      writeErrorsCount: 0,
      allRequiredTabsValid: true,
    });
    expect(lostLease.ok).toBe(false);
    if (!lostLease.ok) expect(lostLease.reason).toBe('lease_lost');

    // Lùi phiên bản -> KHÔNG công bố
    const regression = evaluatePublishCommit({
      current: runningState,
      leaseId: 'lease-valid',
      targetVersion: 5,
      writeErrorsCount: 0,
      allRequiredTabsValid: true,
    });
    expect(regression.ok).toBe(false);
    if (!regression.ok) expect(regression.reason).toBe('version_regression');

    // Lô hoàn chỉnh 100% + giữ đúng lease -> cho phép công bố v6
    const okCommit = evaluatePublishCommit({
      current: runningState,
      leaseId: 'lease-valid',
      targetVersion: 6,
      writeErrorsCount: 0,
      allRequiredTabsValid: true,
    });
    expect(okCommit).toEqual({ ok: true, nextPublishedVersion: 6 });
  });

  it('fetchWithRetryBackoff tự thử lại với 429/503 và lập tức dừng không thử lại với 401/403', async () => {
    let transientCalls = 0;
    const sleeps: number[] = [];
    const okAfterRetries = await fetchWithRetryBackoff(
      'https://sheets.googleapis.com/v4/spreadsheets/test',
      { method: 'GET' },
      {
        maxAttempts: 3,
        baseDelayMs: 50,
        sleepImpl: async (ms) => {
          sleeps.push(ms);
        },
        fetchImpl: (async () => {
          transientCalls += 1;
          if (transientCalls < 3) {
            return new Response('rate limit', { status: 429 });
          }
          return new Response(JSON.stringify({ ok: true }), { status: 200 });
        }) as unknown as typeof fetch,
      },
    );
    expect(okAfterRetries.status).toBe(200);
    expect(transientCalls).toBe(3);
    expect(sleeps.length).toBe(2);

    let authCalls = 0;
    const authFail = await fetchWithRetryBackoff(
      'https://sheets.googleapis.com/v4/spreadsheets/test',
      { method: 'GET' },
      {
        maxAttempts: 3,
        baseDelayMs: 50,
        sleepImpl: async () => {},
        fetchImpl: (async () => {
          authCalls += 1;
          return new Response('unauthorized', { status: 401 });
        }) as unknown as typeof fetch,
      },
    );
    expect(authFail.status).toBe(401);
    expect(authCalls).toBe(1);
  });

  it('phân biệt rõ 4 chỉ số đồng bộ: lần thử gần nhất, lần thành công gần nhất, phiên bản hiển thị và trạng thái đầy đủ/thiếu/lỗi', () => {
    const failedAttemptKeepingV3 = deriveFourSyncIndicators({
      syncState: {
        id: 'live_sheet',
        status: 'failed',
        publishedSyncVersion: 3,
        lastAttemptAt: '2026-12-12T10:15:00.000Z',
        lastAttemptStatus: 'failed',
        lastSuccessAt: '2026-12-12T09:00:00.000Z',
        lastSuccessVersion: 3,
        completenessStatus: 'error',
        consecutiveFailures: 2,
        pausedDueToAuthError: true,
        updatedAt: '2026-12-12T10:15:00.000Z',
      },
      workspace: { ...DEMO_WORKSPACE, sheetSyncVersion: 3 },
      reportAggregate: null,
      isSyncingLocal: false,
      allFirestoreComplete: true,
    });

    expect(failedAttemptKeepingV3.lastAttemptAt).toBe('2026-12-12T10:15:00.000Z');
    expect(failedAttemptKeepingV3.lastSuccessAt).toBe('2026-12-12T09:00:00.000Z');
    expect(failedAttemptKeepingV3.publishedVersion).toBe(3);
    expect(failedAttemptKeepingV3.completenessStatus).toBe('error');
    expect(failedAttemptKeepingV3.pausedDueToAuthError).toBe(true);
    expect(failedAttemptKeepingV3.lastAttemptAt).not.toBe(failedAttemptKeepingV3.lastSuccessAt);
  });

  it('đầu mối máy chủ chống chạy trùng single-flight, báo trung thực phần tích hợp còn thiếu và Firestore Rules bảo vệ phiên bản đơn điệu', () => {
    const lock1 = acquireServerSingleFlight('sheet-single-flight-test', 'admin@knagroup.vn', 1000);
    expect(lock1.ok).toBe(true);
    const lock2 = acquireServerSingleFlight('sheet-single-flight-test', 'member@knagroup.vn', 2000);
    expect(lock2.ok).toBe(false);
    if (lock1.ok) {
      releaseServerSingleFlight('sheet-single-flight-test', lock1.runId);
    }
    const lock3 = acquireServerSingleFlight('sheet-single-flight-test', 'member@knagroup.vn', 3000);
    expect(lock3.ok).toBe(true);
    if (lock3.ok) {
      releaseServerSingleFlight('sheet-single-flight-test', lock3.runId);
    }

    // Khi chưa cấu hình SYNC_SCHEDULER_SECRET thì verifySchedulerSecret trả false (không bao giờ chấp nhận chuỗi rỗng)
    expect(verifySchedulerSecret('')).toBe(false);
    expect(verifySchedulerSecret(undefined)).toBe(false);

    const caps = getServerSyncCapabilities();
    expect(caps.serverOrchestratorReady).toBe(true);
    if (!caps.serverSchedulerConfigured || !caps.serverServiceAccountConfigured) {
      expect(caps.activeExecutionMode).toBe('server_assisted_user_token');
      expect(caps.missingIntegrations.length).toBeGreaterThan(0);
      expect(caps.pollingDescription).toContain('khi ứng dụng đang hoạt động');
    }

    // Kiểm tra chốt bảo vệ Mục 7 trong firestore.rules và đảm bảo không rò rỉ private key/secret ra frontend
    const rulesSource = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
    expect(rulesSource).toContain('match /sync_state/{stateId}');
    expect(rulesSource).toContain('request.resource.data.publishedSyncVersion >= resource.data.publishedSyncVersion');
    expect(rulesSource).toContain('request.resource.data.syncVersion >= resource.data.syncVersion');
    expect(rulesSource).toContain("'failedStage'");
    expect(rulesSource).toContain("'errorDetails'");

    const clientFirebaseSource = fs.readFileSync(path.resolve(process.cwd(), 'src/lib/firebase.ts'), 'utf8');
    expect(clientFirebaseSource).not.toContain('GOOGLE_SERVICE_ACCOUNT');
    expect(clientFirebaseSource).not.toContain('BEGIN PRIVATE KEY');
    expect(clientFirebaseSource).not.toContain('SYNC_SCHEDULER_SECRET');
  });
});

describe('Mục 8 — Sửa đối chiếu ngân hàng, chuyển nội bộ thống nhất & cầu nối số dư', () => {
  it('Parser Google Sheet KHÔNG tự đặt confirmedByAccounting=true khi mới nhập; chỉ true khi cột đối chiếu xác nhận tường minh', () => {
    const holdingsAcc = DEMO_BANK_ACCOUNTS.find((a) => a.entityId === 'KNA-HOLDINGS')!;
    const parsed = parseTransactionsAndReceiptsRows({
      contracts: DEMO_CONTRACTS,
      expenses: DEMO_EXPENSES,
      entities: DEMO_WORKSPACE.entities,
      bankAccounts: DEMO_BANK_ACCOUNTS,
      transactionRows: [
        [
          'KNA_ROW_ID',
          'Ngày giao dịch',
          'Pháp nhân',
          'Mã tài khoản',
          'Thu/Chi',
          'Số tiền',
          'Mã sao kê',
          'Đã đối chiếu',
        ],
        // 1. Cột đối chiếu trống -> PHẢI là false (không coi nhập từ Sheet = đã đối chiếu NH)
        ['KNA-M8-1', '10/12/2026', 'KNA-HOLDINGS', holdingsAcc.accountCode, 'Thu', '50.000.000', 'SK-M8-1', ''],
        // 2. Cột đối chiếu ghi "Chưa đối chiếu" -> false
        ['KNA-M8-2', '10/12/2026', 'KNA-HOLDINGS', holdingsAcc.accountCode, 'Chi', '20.000.000', 'SK-M8-2', 'Chưa đối chiếu'],
        // 3. Cột đối chiếu xác nhận tường minh "Đã đối chiếu" -> true
        ['KNA-M8-3', '10/12/2026', 'KNA-HOLDINGS', holdingsAcc.accountCode, 'Thu', '30.000.000', 'SK-M8-3', 'Đã đối chiếu'],
      ],
      receiptRows: [],
    });

    expect(parsed.transactions.length).toBe(3);
    const tx1 = parsed.transactions.find((t) => t.knaRowId === 'KNA-M8-1')!;
    const tx2 = parsed.transactions.find((t) => t.knaRowId === 'KNA-M8-2')!;
    const tx3 = parsed.transactions.find((t) => t.knaRowId === 'KNA-M8-3')!;

    expect(tx1.confirmedByAccounting).toBe(false);
    expect(tx2.confirmedByAccounting).toBe(false);
    expect(tx3.confirmedByAccounting).toBe(true);
    expect(hasTransactionVoucherEvidence(tx1)).toBe(false);
    expect(hasTransactionVoucherEvidence(tx3)).toBe(true);
  });

  it('Tách kiểm tra nhất quán nội bộ khỏi đối chiếu sao kê NH: không dùng tổng chênh có dấu = 0 làm bằng chứng khớp, kiểm tra theo từng tài khoản (Đầu + Thu − Chi = Cuối NH)', () => {
    const accounts: BankAccountRecord[] = [
      {
        id: 'acc-m8-a',
        accountCode: 'VCB-A',
        entityId: 'KNA-HOLDINGS',
        bankName: 'Vietcombank',
        accountNumber: '001',
        openingBalance: 100_000_000,
        openingBalanceDate: '2026-12-01',
      },
      {
        id: 'acc-m8-b',
        accountCode: 'TCB-B',
        entityId: 'KNA-TRADING',
        bankName: 'Techcombank',
        accountNumber: '002',
        openingBalance: 200_000_000,
        openingBalanceDate: '2026-12-01',
      },
    ];

    // Tháng 12 có 2 giao dịch chưa xác nhận bù trừ nhau (+50tr và -50tr => tổng chênh có dấu = 0!)
    const cancellingUnconfirmedTxs: TransactionRecord[] = [
      {
        id: 'tx-m8-u1',
        statementCode: 'SK-U1',
        accountId: 'acc-m8-a',
        accountCode: 'VCB-A',
        entityId: 'KNA-HOLDINGS',
        date: '2026-12-05',
        direction: 'inflow',
        amount: 50_000_000,
        description: 'Thu chưa XN',
        flowGroup: 'operating',
        confirmedByAccounting: false,
        updatedAt: '2026-12-05',
      },
      {
        id: 'tx-m8-u2',
        statementCode: 'SK-U2',
        accountId: 'acc-m8-a',
        accountCode: 'VCB-A',
        entityId: 'KNA-HOLDINGS',
        date: '2026-12-06',
        direction: 'outflow',
        amount: 50_000_000,
        description: 'Chi chưa XN',
        flowGroup: 'operating',
        confirmedByAccounting: false,
        updatedAt: '2026-12-06',
      },
    ];

    const rowsNoCheckpoint = computeMonthlyReconciliation({
      year: 2026,
      transactions: cancellingUnconfirmedTxs,
      entityFilter: 'ALL',
      bankAccounts: accounts,
      bankStatementCheckpoints: [],
    });

    // Tháng 1 không có giao dịch & không có sao kê -> 'no_data' ("Chưa có dữ liệu"), KHÔNG phải "Đã đối chiếu"
    expect(rowsNoCheckpoint[0].reconciliationStatus).toBe('no_data');
    expect(rowsNoCheckpoint[0].reconciliationStatusLabel).toBe('Chưa có dữ liệu');

    // Tháng 12 có tổng chênh có dấu = 0 nhưng unconfirmedGrossVolume = 100tr và chưa có mốc sao kê -> 'unreconciled'
    const decNoCp = rowsNoCheckpoint[11];
    expect(decNoCp.unreconciledDelta).toBe(0);
    expect(decNoCp.unconfirmedCount).toBe(2);
    expect(decNoCp.unconfirmedGrossVolume).toBe(100_000_000);
    expect(decNoCp.internalConsistencyStatus).toBe('issues');
    expect(decNoCp.reconciliationStatus).toBe('unreconciled');
    expect(decNoCp.reconciliationStatusLabel).toBe('Chưa đối chiếu');

    // Nếu 2 tài khoản lệch trái dấu (+10tr ở A và -10tr ở B => tổng có dấu = 0), vẫn PHẢI báo 'discrepancy' (20tr tuyệt đối)!
    const verifiedTxs: TransactionRecord[] = [
      { ...cancellingUnconfirmedTxs[0], confirmedByAccounting: true },
      { ...cancellingUnconfirmedTxs[1], confirmedByAccounting: true },
      {
        id: 'tx-m8-b1',
        statementCode: 'SK-B1',
        accountId: 'acc-m8-b',
        accountCode: 'TCB-B',
        entityId: 'KNA-TRADING',
        date: '2026-12-07',
        direction: 'inflow',
        amount: 20_000_000,
        description: 'Thu TK B',
        flowGroup: 'operating',
        confirmedByAccounting: true,
        updatedAt: '2026-12-07',
      },
    ];
    // Sổ sách cuối T12: VCB-A = 100tr + 50tr - 50tr = 100tr; TCB-B = 200tr + 20tr = 220tr
    const offsettingVarianceCheckpoints: import('./types.ts').BankStatementCheckpoint[] = [
      {
        id: buildBankStatementCheckpointId('acc-m8-a', '2026-12'),
        accountId: 'acc-m8-a',
        accountCode: 'VCB-A',
        entityId: 'KNA-HOLDINGS',
        monthKey: '2026-12',
        statementDate: '2026-12-31',
        bankClosingBalance: 90_000_000, // Lệch +10tr (100 - 90)
        sourceLabel: 'Sao kê VCB T12',
        recordedByUid: 'uid-admin',
        updatedAt: '2026-12-31',
      },
      {
        id: buildBankStatementCheckpointId('acc-m8-b', '2026-12'),
        accountId: 'acc-m8-b',
        accountCode: 'TCB-B',
        entityId: 'KNA-TRADING',
        monthKey: '2026-12',
        statementDate: '2026-12-31',
        bankClosingBalance: 230_000_000, // Lệch -10tr (220 - 230)
        sourceLabel: 'Sao kê TCB T12',
        recordedByUid: 'uid-admin',
        updatedAt: '2026-12-31',
      },
    ];

    const decOffsetVariance = computeMonthlyReconciliation({
      year: 2026,
      transactions: verifiedTxs,
      entityFilter: 'ALL',
      bankAccounts: accounts,
      bankStatementCheckpoints: offsettingVarianceCheckpoints,
    })[11];
    expect(decOffsetVariance.totalAbsoluteBankVariance).toBe(20_000_000);
    expect(decOffsetVariance.reconciliationStatus).toBe('discrepancy');
    expect(decOffsetVariance.reconciliationStatusLabel).toBe('Có chênh lệch');

    // Khi đủ chứng từ, 0 chưa XN, 0 ngoại lệ CNB và 100% tài khoản khớp sao kê (100tr & 220tr) -> 'reconciled' ("Đã đối chiếu")
    const exactCheckpoints: import('./types.ts').BankStatementCheckpoint[] = [
      { ...offsettingVarianceCheckpoints[0], bankClosingBalance: 100_000_000 },
      { ...offsettingVarianceCheckpoints[1], bankClosingBalance: 220_000_000 },
    ];
    const decReconciled = computeMonthlyReconciliation({
      year: 2026,
      transactions: verifiedTxs,
      entityFilter: 'ALL',
      bankAccounts: accounts,
      bankStatementCheckpoints: exactCheckpoints,
    })[11];
    expect(decReconciled.totalAbsoluteBankVariance).toBe(0);
    expect(decReconciled.accountsReconciledCount).toBe(2);
    expect(decReconciled.reconciliationStatus).toBe('reconciled');
    expect(decReconciled.reconciliationStatusLabel).toBe('Đã đối chiếu');

    // Kiểm tra dữ liệu DEMO chuẩn: Tháng 11/2026 có đủ mốc sao kê khớp -> 'reconciled', Tháng 1..9 -> 'no_data', Tháng 10 -> 'unreconciled'
    const demoMonthly = computeMonthlyReconciliation({
      year: 2026,
      transactions: DEMO_TRANSACTIONS,
      entityFilter: 'ALL',
      bankAccounts: DEMO_BANK_ACCOUNTS,
      bankStatementCheckpoints: DEMO_BANK_STATEMENT_CHECKPOINTS,
    });
    expect(demoMonthly[0].reconciliationStatus).toBe('no_data');
    expect(demoMonthly[9].reconciliationStatus).toBe('unreconciled');
    expect(demoMonthly[10].reconciliationStatus).toBe('reconciled');
  });

  it('Phân loại đầy đủ 6 trạng thái Chuyển nội bộ và KHÔNG coi vế thu chưa có chứng từ là tiền đang khả dụng trên mọi báo cáo', () => {
    const accounts: BankAccountRecord[] = [
      {
        id: 'acc-h',
        accountCode: 'VCB-H',
        entityId: 'KNA-HOLDINGS',
        bankName: 'VCB',
        accountNumber: '111',
        openingBalance: 500_000_000,
        openingBalanceDate: '2026-11-01',
      },
      {
        id: 'acc-t',
        accountCode: 'TCB-T',
        entityId: 'KNA-TRADING',
        bankName: 'TCB',
        accountNumber: '222',
        openingBalance: 300_000_000,
        openingBalanceDate: '2026-11-01',
      },
    ];

    const txs: TransactionRecord[] = [
      // 1. Cặp khớp cùng kỳ + đủ chứng từ (100tr) -> loại trừ khỏi dòng tiền hợp nhất
      {
        id: 'int-ok-out',
        statementCode: 'SK-INT-1',
        accountId: 'acc-h',
        accountCode: 'VCB-H',
        entityId: 'KNA-HOLDINGS',
        date: '2026-12-02',
        direction: 'outflow',
        amount: 100_000_000,
        description: 'Chuyển khớp - chi',
        flowGroup: 'internal_transfer',
        transferGroupCode: 'CNB-MATCHED',
        confirmedByAccounting: true,
        updatedAt: '2026-12-02',
      },
      {
        id: 'int-ok-in',
        statementCode: 'SK-INT-2',
        accountId: 'acc-t',
        accountCode: 'TCB-T',
        entityId: 'KNA-TRADING',
        date: '2026-12-02',
        direction: 'inflow',
        amount: 100_000_000,
        description: 'Chuyển khớp - thu',
        flowGroup: 'internal_transfer',
        transferGroupCode: 'CNB-MATCHED',
        confirmedByAccounting: true,
        updatedAt: '2026-12-02',
      },
      // 2. Cặp khác kỳ: Chi T11 (40tr) -> Thu T12 (40tr), đủ chứng từ -> trình bày riêng theo từng tháng
      {
        id: 'int-cp-out',
        statementCode: 'SK-CP-1',
        accountId: 'acc-h',
        accountCode: 'VCB-H',
        entityId: 'KNA-HOLDINGS',
        date: '2026-11-30',
        direction: 'outflow',
        amount: 40_000_000,
        description: 'Chuyển cuối T11',
        flowGroup: 'internal_transfer',
        transferGroupCode: 'CNB-CROSS',
        confirmedByAccounting: true,
        updatedAt: '2026-11-30',
      },
      {
        id: 'int-cp-in',
        statementCode: 'SK-CP-2',
        accountId: 'acc-t',
        accountCode: 'TCB-T',
        entityId: 'KNA-TRADING',
        date: '2026-12-01',
        direction: 'inflow',
        amount: 40_000_000,
        description: 'Nhận đầu T12',
        flowGroup: 'internal_transfer',
        transferGroupCode: 'CNB-CROSS',
        confirmedByAccounting: true,
        updatedAt: '2026-12-01',
      },
      // 3. Vế thu chuyển nội bộ CHƯA có chứng từ (75tr) -> KHÔNG được tính là tiền khả dụng & KHÔNG ghép khử vế chi!
      {
        id: 'int-unv-out',
        statementCode: 'SK-UNV-OUT',
        accountId: 'acc-h',
        accountCode: 'VCB-H',
        entityId: 'KNA-HOLDINGS',
        date: '2026-12-04',
        direction: 'outflow',
        amount: 75_000_000,
        description: 'Chi CNB đã ra tiền',
        flowGroup: 'internal_transfer',
        transferGroupCode: 'CNB-UNVERIFIED',
        confirmedByAccounting: true,
        updatedAt: '2026-12-04',
      },
      {
        id: 'int-unv-in',
        // Thiếu mã sao kê & confirmedByAccounting = false
        accountId: 'acc-t',
        accountCode: 'TCB-T',
        entityId: 'KNA-TRADING',
        date: '2026-12-04',
        direction: 'inflow',
        amount: 75_000_000,
        description: 'Thu CNB chưa có chứng từ',
        flowGroup: 'internal_transfer',
        transferGroupCode: 'CNB-UNVERIFIED',
        confirmedByAccounting: false,
        updatedAt: '2026-12-04',
      },
      // 4. Lệch tiền (chi 30tr, thu 25tr)
      {
        id: 'int-mis-out',
        statementCode: 'SK-MIS-1',
        accountId: 'acc-h',
        accountCode: 'VCB-H',
        entityId: 'KNA-HOLDINGS',
        date: '2026-12-05',
        direction: 'outflow',
        amount: 30_000_000,
        description: 'Chi lệch tiền',
        flowGroup: 'internal_transfer',
        transferGroupCode: 'CNB-MISMATCH',
        confirmedByAccounting: true,
        updatedAt: '2026-12-05',
      },
      {
        id: 'int-mis-in',
        statementCode: 'SK-MIS-2',
        accountId: 'acc-t',
        accountCode: 'TCB-T',
        entityId: 'KNA-TRADING',
        date: '2026-12-05',
        direction: 'inflow',
        amount: 25_000_000,
        description: 'Thu lệch tiền',
        flowGroup: 'internal_transfer',
        transferGroupCode: 'CNB-MISMATCH',
        confirmedByAccounting: true,
        updatedAt: '2026-12-05',
      },
      // 5. Thiếu vế (chỉ có chi 20tr)
      {
        id: 'int-miss-out',
        statementCode: 'SK-MISS-1',
        accountId: 'acc-h',
        accountCode: 'VCB-H',
        entityId: 'KNA-HOLDINGS',
        date: '2026-12-06',
        direction: 'outflow',
        amount: 20_000_000,
        description: 'Chi thiếu vế thu',
        flowGroup: 'internal_transfer',
        transferGroupCode: 'CNB-MISSING',
        confirmedByAccounting: true,
        updatedAt: '2026-12-06',
      },
      // 6. Thiếu mã ghép
      {
        id: 'int-nocode',
        statementCode: 'SK-NOCODE',
        accountId: 'acc-h',
        accountCode: 'VCB-H',
        entityId: 'KNA-HOLDINGS',
        date: '2026-12-07',
        direction: 'outflow',
        amount: 10_000_000,
        description: 'Chuyển nội bộ quên mã ghép',
        flowGroup: 'internal_transfer',
        confirmedByAccounting: true,
        updatedAt: '2026-12-07',
      },
    ];

    expect(isExcludedUnverifiedInternalInflow(txs[5])).toBe(true);
    expect(isExcludedUnverifiedInternalInflow(txs[1])).toBe(false);

    const groups = computeInternalTransferGroups(txs);
    expect(groups.find((g) => g.groupCode === 'CNB-MATCHED')?.status).toBe('matched');
    expect(groups.find((g) => g.groupCode === 'CNB-MATCHED')?.isMatched).toBe(true);
    expect(groups.find((g) => g.groupCode === 'CNB-CROSS')?.status).toBe('cross_period');
    expect(groups.find((g) => g.groupCode === 'CNB-CROSS')?.monthsSpan).toEqual(['2026-11', '2026-12']);
    expect(groups.find((g) => g.groupCode === 'CNB-UNVERIFIED')?.status).toBe('unverified_leg');
    expect(groups.find((g) => g.groupCode === 'CNB-UNVERIFIED')?.isMatched).toBe(false);
    expect(groups.find((g) => g.groupCode === 'CNB-UNVERIFIED')?.unverifiedInflowAmount).toBe(75_000_000);
    expect(groups.find((g) => g.groupCode === 'CNB-MISMATCH')?.status).toBe('amount_mismatch');
    expect(groups.find((g) => g.groupCode === 'CNB-MISSING')?.status).toBe('missing_leg');
    expect(groups.some((g) => g.status === 'missing_code')).toBe(true);

    // KNA-TRADING không được cộng 75tr vế thu nội bộ chưa chứng từ vào tiền mặt khả dụng!
    // Opening 300tr + 100tr (CNB-MATCHED) + 40tr (CNB-CROSS) + 25tr (CNB-MISMATCH) = 465tr (KHÔNG phải 540tr!)
    const tradingCash = computeEntityCurrentCash({
      entityId: 'KNA-TRADING',
      bankAccounts: accounts,
      transactions: txs,
      referenceDateISO: '2026-12-10',
      fallbackOpeningDate: '2026-11-01',
    });
    expect(tradingCash).toBe(465_000_000);

    // Báo cáo tháng 11 & 12: trình bày riêng khác kỳ (-40tr T11, +40tr T12) và loại 75tr chưa chứng từ
    const monthly = computeMonthlyReconciliation({
      year: 2026,
      transactions: txs,
      entityFilter: 'ALL',
      bankAccounts: accounts,
    });
    expect(monthly[10].crossPeriodInternalNet).toBe(-40_000_000);
    expect(monthly[11].crossPeriodInternalNet).toBe(40_000_000);
    expect(monthly[11].matchedInternalEliminatedVolume).toBe(100_000_000);
    expect(monthly[11].unverifiedInternalInflowExcluded).toBe(75_000_000);

    // Cầu nối số dư & Dự báo 13 tuần khớp chính xác đến từng 1 VND (cả hợp nhất ALL và đơn pháp nhân)
    const forecastAll = compute13WeekForecast({
      openingBalanceAmount: 800_000_000,
      openingBalanceDate: '2026-11-01',
      startDateISO: '2026-12-10',
      entityFilter: 'ALL',
      contracts: [],
      expenses: [],
      transactions: txs,
      bankAccounts: accounts,
      referenceDateISO: '2026-12-10',
    });
    const bridgeAll = computeCashBalanceBridge({
      openingBalanceAmount: 800_000_000,
      openingBalanceDate: '2026-11-01',
      referenceDateISO: '2026-12-10',
      entityFilter: 'ALL',
      bankAccounts: accounts,
      transactions: txs,
    });

    // Hợp nhất: 800tr + 0 (CNB-MATCHED) + 0 (CNB-CROSS cả 2 vế nằm trong cửa sổ) - 75tr (CNB-UNVERIFIED chỉ tính chi ra, loại thu chưa CT) - 5tr (CNB-MISMATCH) - 20tr (CNB-MISSING) - 10tr (no code) = 690tr
    expect(forecastAll.buckets[0].openingBalance).toBe(690_000_000);
    expect(bridgeAll.reconciledForecastOpeningCash).toBe(forecastAll.buckets[0].openingBalance);
    expect(forecastAll.excludedUnverifiedInternalInflow).toBe(75_000_000);
    expect(bridgeAll.excludedUnverifiedInternalInflow).toBe(75_000_000);
    expect(bridgeAll.ledgerCashIncludingUnverified).toBe(765_000_000);

    const forecastTrading = compute13WeekForecast({
      openingBalanceAmount: 800_000_000,
      openingBalanceDate: '2026-11-01',
      startDateISO: '2026-12-10',
      entityFilter: 'KNA-TRADING',
      contracts: [],
      expenses: [],
      transactions: txs,
      bankAccounts: accounts,
      referenceDateISO: '2026-12-10',
    });
    const bridgeTrading = computeCashBalanceBridge({
      openingBalanceAmount: 800_000_000,
      openingBalanceDate: '2026-11-01',
      referenceDateISO: '2026-12-10',
      entityFilter: 'KNA-TRADING',
      bankAccounts: accounts,
      transactions: txs,
    });
    expect(forecastTrading.buckets[0].openingBalance).toBe(465_000_000);
    expect(bridgeTrading.reconciledForecastOpeningCash).toBe(465_000_000);
  });

  it('Kiểm tra Firestore Rules bảo vệ collection bank_statement_checkpoints theo schema chuẩn và quyền hiệu lực', () => {
    const rulesSource = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
    expect(rulesSource).toContain('match /bank_statement_checkpoints/{checkpointId}');
    expect(rulesSource).toContain('isValidBankStatementCheckpoint(request.resource.data)');
    expect(rulesSource).toContain('request.resource.data.recordedByUid == request.auth.uid');
    expect(rulesSource).toContain('allow delete: if isValidCheckpointId(checkpointId) && isEffectiveAdmin();');
  });
});

describe('Mục 9 — Sửa Dự báo 13 tuần, Quá hạn 3 trường hợp, Đầu tư NAV vs Tiền, Ngày Thứ Sáu cuối tháng & Khóa sổ Audit Log', () => {
  it('Ngày chốt rõ ràng: khoản thu sau ngày chốt KHÔNG được trừ ngược công nợ hoặc cộng tiền thực tế tại ngày chốt trước đó', () => {
    const acc: BankAccountRecord = {
      id: 'acc-cutoff-1',
      accountCode: 'VCB-CUT',
      entityId: 'KNA-HOLDINGS',
      bankName: 'Vietcombank',
      accountNumber: '111222333',
      openingBalance: 100_000_000,
      openingBalanceDate: '2026-12-01',
    };
    const contract: ContractRecord = {
      id: 'hd-cutoff-1',
      code: 'HD-CUT-01',
      entityId: 'KNA-HOLDINGS',
      department: 'Kinh doanh',
      counterparty: 'Khách hàng Chốt Kỳ',
      title: 'HĐ kiểm thử ngày chốt',
      totalValue: 100_000_000,
      installments: [
        { code: 'DOT-1', label: 'Đợt 1', dueDate: '2026-12-05', expectedAmount: 40_000_000 },
        { code: 'DOT-2', label: 'Đợt 2', dueDate: '2026-12-20', expectedAmount: 60_000_000 },
      ],
      version: 1,
      updatedAt: '2026-12-01',
    };
    const txs: TransactionRecord[] = [
      {
        id: 'tx-before-cutoff',
        knaRowId: 'KNA-GD-CUT1',
        accountId: acc.id,
        accountCode: acc.accountCode,
        entityId: 'KNA-HOLDINGS',
        date: '2026-12-05',
        direction: 'inflow',
        amount: 40_000_000,
        description: 'Thu đợt 1 trước ngày chốt',
        flowGroup: 'operating',
        contractId: contract.id,
        installmentCode: 'DOT-1',
        confirmedByAccounting: true,
        updatedAt: '2026-12-05',
      },
      {
        id: 'tx-after-cutoff',
        knaRowId: 'KNA-GD-CUT2',
        accountId: acc.id,
        accountCode: acc.accountCode,
        entityId: 'KNA-HOLDINGS',
        date: '2026-12-18',
        direction: 'inflow',
        amount: 60_000_000,
        description: 'Thu đợt 2 SAU ngày chốt 11/12',
        flowGroup: 'operating',
        contractId: contract.id,
        installmentCode: 'DOT-2',
        confirmedByAccounting: true,
        updatedAt: '2026-12-18',
      },
    ];
    const allocs: ReceiptAllocationRecord[] = [
      {
        id: 'rcpt-cut-1',
        entityId: 'KNA-HOLDINGS',
        linkedTransactionId: 'KNA-GD-CUT1',
        contractCode: 'HD-CUT-01',
        installmentCode: 'DOT-1',
        allocatedAmount: 40_000_000,
        receiptDate: '2026-12-05',
        updatedAt: '2026-12-05',
      },
      {
        id: 'rcpt-cut-2',
        entityId: 'KNA-HOLDINGS',
        linkedTransactionId: 'KNA-GD-CUT2',
        contractCode: 'HD-CUT-01',
        installmentCode: 'DOT-2',
        allocatedAmount: 60_000_000,
        receiptDate: '2026-12-18',
        updatedAt: '2026-12-18',
      },
    ];

    // Tại ngày chốt 2026-12-11: khoản thu ngày 18/12 KHÔNG được giảm công nợ 60tr và KHÔNG tính làm thực thu
    const summaryAt11 = computeContractSummary(contract, txs, '2026-12-11', allocs);
    expect(summaryAt11.totalDirectReceived).toBe(40_000_000);
    expect(summaryAt11.totalRemaining).toBe(60_000_000);

    const forecastAt11 = compute13WeekForecast({
      openingBalanceAmount: 100_000_000,
      openingBalanceDate: '2026-12-01',
      startDateISO: '2026-12-11',
      cutoffDateISO: '2026-12-11',
      referenceDateISO: '2026-12-11',
      entityFilter: 'KNA-HOLDINGS',
      contracts: [contract],
      expenses: [],
      transactions: txs,
      receiptAllocations: allocs,
      bankAccounts: [acc],
    });
    expect(forecastAt11.cutoffDateISO).toBe('2026-12-11');
    expect(forecastAt11.buckets[0].openingBalance).toBe(140_000_000);
    expect(forecastAt11.totalForecastInflow).toBe(60_000_000);
    // Tuần 2 (18/12) không được ghi nhận thực thu vì > ngày chốt 11/12
    expect(forecastAt11.buckets.reduce((s, b) => s + b.actualInflow, 0)).toBe(0);

    // Khi dời ngày chốt sang 2026-12-20: khoản thu 18/12 đã nằm <= cutoff -> công nợ còn 0
    const summaryAt20 = computeContractSummary(contract, txs, '2026-12-20', allocs);
    expect(summaryAt20.totalDirectReceived).toBe(100_000_000);
    expect(summaryAt20.totalRemaining).toBe(0);
  });

  it('Mỗi tài khoản tính đúng theo ngày số dư đầu kỳ riêng trước khi hợp nhất (không dùng ngày TK đầu tiên cho toàn bộ)', () => {
    const accounts: BankAccountRecord[] = [
      {
        id: 'acc-early',
        accountCode: 'VCB-A',
        entityId: 'KNA-HOLDINGS',
        bankName: 'Vietcombank',
        accountNumber: '001',
        openingBalance: 200_000_000,
        openingBalanceDate: '2026-11-15',
      },
      {
        id: 'acc-late',
        accountCode: 'TCB-B',
        entityId: 'KNA-TRADING',
        bankName: 'Techcombank',
        accountNumber: '002',
        openingBalance: 500_000_000,
        openingBalanceDate: '2026-12-05',
      },
    ];
    const txs: TransactionRecord[] = [
      // TK A: giao dịch ngày 20/11 (>= 15/11) -> PHẢI được tính (+30tr => 230tr)
      {
        id: 'tx-a-1',
        accountId: 'acc-early',
        accountCode: 'VCB-A',
        entityId: 'KNA-HOLDINGS',
        date: '2026-11-20',
        direction: 'inflow',
        amount: 30_000_000,
        description: 'Thu TK A sau mốc 15/11',
        flowGroup: 'operating',
        confirmedByAccounting: true,
        updatedAt: '2026-11-20',
      },
      // TK B: giao dịch ngày 01/12 (< mốc 05/12 của TK B, nhưng > mốc 15/11 của TK A!) -> KHÔNG được cộng trùng vào TK B!
      {
        id: 'tx-b-prior',
        accountId: 'acc-late',
        accountCode: 'TCB-B',
        entityId: 'KNA-TRADING',
        date: '2026-12-01',
        direction: 'inflow',
        amount: 90_000_000,
        description: 'Thu TK B TRƯỚC mốc số dư đầu kỳ 05/12 của TK B',
        flowGroup: 'operating',
        confirmedByAccounting: true,
        updatedAt: '2026-12-01',
      },
      // TK B: giao dịch ngày 08/12 (>= mốc 05/12 của TK B) -> PHẢI được tính (-50tr => 450tr)
      {
        id: 'tx-b-after',
        accountId: 'acc-late',
        accountCode: 'TCB-B',
        entityId: 'KNA-TRADING',
        date: '2026-12-08',
        direction: 'outflow',
        amount: 50_000_000,
        description: 'Chi TK B sau mốc 05/12',
        flowGroup: 'operating',
        confirmedByAccounting: true,
        updatedAt: '2026-12-08',
      },
    ];

    // TK A = 230tr, TK B = 450tr => Hợp nhất = 680tr (nếu sai lấy 15/11 của TK A cho TK B sẽ ra 770tr!)
    const holdingsCash = computeEntityCurrentCash({
      entityId: 'KNA-HOLDINGS',
      bankAccounts: accounts,
      transactions: txs,
      referenceDateISO: '2026-12-11',
      fallbackOpeningDate: '2026-11-01',
    });
    const tradingCash = computeEntityCurrentCash({
      entityId: 'KNA-TRADING',
      bankAccounts: accounts,
      transactions: txs,
      referenceDateISO: '2026-12-11',
      fallbackOpeningDate: '2026-11-01',
    });
    expect(holdingsCash).toBe(230_000_000);
    expect(tradingCash).toBe(450_000_000);

    const bridge = computeCashBalanceBridge({
      openingBalanceAmount: 700_000_000,
      openingBalanceDate: '2026-11-01',
      referenceDateISO: '2026-12-11',
      entityFilter: 'ALL',
      bankAccounts: accounts,
      transactions: txs,
    });
    expect(bridge.reconciledForecastOpeningCash).toBe(680_000_000);
    expect(bridge.priorMonthsNetBeforeOpeningDate).toBe(90_000_000);
    expect(bridge.accountBalances.find((a) => a.accountId === 'acc-early')?.closingBalanceAtCutoff).toBe(230_000_000);
    expect(bridge.accountBalances.find((a) => a.accountId === 'acc-late')?.closingBalanceAtCutoff).toBe(450_000_000);

    const fc = compute13WeekForecast({
      openingBalanceAmount: 700_000_000,
      openingBalanceDate: '2026-11-01',
      startDateISO: '2026-12-11',
      cutoffDateISO: '2026-12-11',
      referenceDateISO: '2026-12-11',
      entityFilter: 'ALL',
      contracts: [],
      expenses: [],
      transactions: txs,
      bankAccounts: accounts,
    });
    expect(fc.buckets[0].openingBalance).toBe(680_000_000);
    expect(fc.accountBalances.length).toBe(2);
    expect(fc.accountOpeningDateSummary).toContain('Đa mốc theo TK');
  });

  it('Khoản quá hạn: không mặc định thu 100% Tuần 1; hỗ trợ đánh giá 3 trường hợp (Thu đủ / Giảm nợ X% / Mất tiền), kịch bản Cơ sở vs Thận trọng và danh sách chưa có ngày riêng', () => {
    const acc: BankAccountRecord = {
      id: 'acc-od',
      accountCode: 'VCB-OD',
      entityId: 'KNA-HOLDINGS',
      bankName: 'VCB',
      accountNumber: '001',
      openingBalance: 100_000_000,
      openingBalanceDate: '2026-12-01',
    };
    const contract: ContractRecord = {
      id: 'hd-od-01',
      code: 'HD-OD-01',
      entityId: 'KNA-HOLDINGS',
      department: 'Kinh doanh',
      counterparty: 'Khách hàng Quá Hạn',
      title: 'HĐ kiểm thử 4 đợt quá hạn + 1 đợt thiếu ngày',
      totalValue: 500_000_000,
      installments: [
        { code: 'DOT-FULL', label: 'Đợt thu đủ', dueDate: '2026-11-20', expectedAmount: 100_000_000 },
        { code: 'DOT-DISC', label: 'Đợt giảm 20%', dueDate: '2026-11-25', expectedAmount: 100_000_000 },
        { code: 'DOT-LOSS', label: 'Đợt mất tiền', dueDate: '2026-11-28', expectedAmount: 100_000_000 },
        { code: 'DOT-UNASSESSED', label: 'Đợt chưa đánh giá', dueDate: '2026-12-02', expectedAmount: 120_000_000 },
        { code: 'DOT-NODATE', label: 'Đợt chưa có ngày', dueDate: '', expectedAmount: 80_000_000 },
      ],
      version: 1,
      updatedAt: '2026-12-01',
    };
    const unscheduledExp: ExpenseRecord = {
      id: 'exp-od-nodate',
      code: 'CP-OD-NODATE',
      entityId: 'KNA-HOLDINGS',
      department: 'Vận hành',
      vendor: 'NCC Chưa chốt ngày',
      category: 'Dịch vụ',
      description: 'Khoản chi chưa rõ ngày',
      planType: 'planned',
      recurrenceType: 'one_off',
      costBehavior: 'variable',
      plannedAmount: 35_000_000,
      actualPaidAmount: 0,
      dueDate: '',
      status: 'approved',
      sourceRole: 'department',
      version: 1,
      updatedAt: '2026-12-01',
    };

    const assessments: OverdueReceivableAssessment[] = [
      {
        id: buildOverdueAssessmentKey('hd-od-01', 'DOT-FULL'),
        entityId: 'KNA-HOLDINGS',
        contractId: 'hd-od-01',
        contractCode: 'HD-OD-01',
        installmentCode: 'DOT-FULL',
        outcome: 'full_collection',
        discountPct: 0,
        expectedDate: '2026-12-20', // Tuần 2
        note: 'KH xác nhận chuyển đủ ngày 20/12',
        assessedByUid: 'u-sales',
        assessedByName: 'Sale Phụ Trách',
        updatedAt: '2026-12-10T08:00:00Z',
      },
      {
        id: buildOverdueAssessmentKey('hd-od-01', 'DOT-DISC'),
        entityId: 'KNA-HOLDINGS',
        contractId: 'hd-od-01',
        contractCode: 'HD-OD-01',
        installmentCode: 'DOT-DISC',
        outcome: 'discounted_settlement',
        discountPct: 20, // Thu 80tr, giảm nợ 20tr
        expectedDate: '2026-12-27', // Tuần 3
        note: 'Thương lượng chiết khấu 20% để thu nhanh',
        assessedByUid: 'u-sales',
        assessedByName: 'Sale Phụ Trách',
        updatedAt: '2026-12-10T08:05:00Z',
      },
      {
        id: buildOverdueAssessmentKey('hd-od-01', 'DOT-LOSS'),
        entityId: 'KNA-HOLDINGS',
        contractId: 'hd-od-01',
        contractCode: 'HD-OD-01',
        installmentCode: 'DOT-LOSS',
        outcome: 'written_off', // Thu 0, mất 100tr
        discountPct: 100,
        expectedDate: '',
        note: 'Khách hàng giải thể, trích lập nợ xấu 100%',
        assessedByUid: 'u-sales',
        assessedByName: 'Sale Phụ Trách',
        updatedAt: '2026-12-10T08:10:00Z',
      },
    ];

    // 1. Kịch bản Cơ sở (Base): chưa đánh giá tính 50% (60tr) rải Tuần 2..4 (KHÔNG dồn 100% vào Tuần 1)
    const baseFc = compute13WeekForecast({
      openingBalanceAmount: 100_000_000,
      openingBalanceDate: '2026-12-01',
      startDateISO: '2026-12-11',
      cutoffDateISO: '2026-12-11',
      referenceDateISO: '2026-12-11',
      entityFilter: 'KNA-HOLDINGS',
      contracts: [contract],
      expenses: [unscheduledExp],
      transactions: [],
      bankAccounts: [acc],
      overdueAssessments: assessments,
      scenario: { preset: 'base' },
    });
    // Tuần 1 tuyệt đối = 0 (không nhồi 100% quá hạn vào Tuần 1)
    expect(baseFc.buckets[0].forecastOverdueInflow).toBe(0);
    // Tổng thu quá hạn dự kiến = 100tr (full) + 80tr (discount 20%) + 0 (loss) + 60tr (50% của 120tr chưa ĐG) = 240tr
    expect(baseFc.totalForecastOverdueInflow).toBe(240_000_000);
    // Tổng giảm nợ/mất tiền/chưa dự thu = 20tr (discount) + 100tr (loss) + 60tr (50% phần chưa thu của unassessed) = 180tr
    expect(baseFc.overdueProjectedLossOrDiscountTotal).toBe(180_000_000);
    expect(baseFc.overdueAssessedCount).toBe(3);
    expect(baseFc.overdueUnassessedCount).toBe(1);
    expect(baseFc.unscheduledReceivableTotal).toBe(80_000_000);
    expect(baseFc.unscheduledExpenseTotal).toBe(35_000_000);
    expect(baseFc.unscheduledItems.length).toBe(2);

    // 2. Kịch bản Thận trọng (Conservative): chưa đánh giá = 0%, khoản đã đánh giá lùi thêm 1 tuần an toàn
    const conservativeFc = compute13WeekForecast({
      openingBalanceAmount: 100_000_000,
      openingBalanceDate: '2026-12-01',
      startDateISO: '2026-12-11',
      cutoffDateISO: '2026-12-11',
      referenceDateISO: '2026-12-11',
      entityFilter: 'KNA-HOLDINGS',
      contracts: [contract],
      expenses: [unscheduledExp],
      transactions: [],
      bankAccounts: [acc],
      overdueAssessments: assessments,
      scenario: { preset: 'conservative' },
    });
    expect(conservativeFc.unassessedOverdueAssumptionPct).toBe(0);
    // Chỉ còn 100tr (full) + 80tr (discount) = 180tr; DOT-FULL dời từ T2 -> T3, DOT-DISC dời từ T3 -> T4
    expect(conservativeFc.totalForecastOverdueInflow).toBe(180_000_000);
    expect(conservativeFc.buckets[1].forecastOverdueInflow).toBe(0);
    expect(conservativeFc.buckets[2].forecastOverdueInflow).toBe(100_000_000);
    expect(conservativeFc.buckets[3].forecastOverdueInflow).toBe(80_000_000);

    // 3. Nếu đánh giá Thu đủ nhưng CHƯA có ngày thu dự kiến -> tách vào danh sách chưa có ngày (không ép vào tuần 1)
    const missingDateAssessment: OverdueReceivableAssessment[] = [
      {
        ...assessments[0],
        expectedDate: '',
      },
    ];
    const noDateAssessedFc = compute13WeekForecast({
      openingBalanceAmount: 100_000_000,
      openingBalanceDate: '2026-12-01',
      startDateISO: '2026-12-11',
      cutoffDateISO: '2026-12-11',
      referenceDateISO: '2026-12-11',
      entityFilter: 'KNA-HOLDINGS',
      contracts: [{ ...contract, totalValue: 100_000_000, installments: [contract.installments[0]] }],
      expenses: [],
      transactions: [],
      bankAccounts: [acc],
      overdueAssessments: missingDateAssessment,
    });
    expect(noDateAssessedFc.totalForecastOverdueInflow).toBe(0);
    expect(noDateAssessedFc.unscheduledReceivableTotal).toBe(100_000_000);
    expect(noDateAssessedFc.unscheduledItems[0].reason).toContain('chưa nhập ngày');
  });

  it('Đầu tư: phân biệt NAV (cổ phiếu/chứng chỉ quỹ không có hạn đáo hạn) với tiền khả dụng, mặc định tái tục kỳ hạn & chống cộng trùng khi đã có giao dịch thực', () => {
    const acc: BankAccountRecord = {
      id: 'acc-inv',
      accountCode: 'VCB-INV',
      entityId: 'KNA-HOLDINGS',
      bankName: 'VCB',
      accountNumber: '001',
      openingBalance: 300_000_000,
      openingBalanceDate: '2026-12-01',
    };
    const investments: InvestmentRecord[] = [
      {
        id: 'inv-stock',
        code: 'ETF-VN30',
        entityId: 'KNA-HOLDINGS',
        assetClass: 'equity_fund',
        name: 'Quỹ ETF VN30 (không đáo hạn)',
        institution: 'SSI',
        principalAmount: 1_000_000_000,
        currentValue: 1_250_000_000,
        expectedYieldPct: 12,
        realizedIncome: 0,
        startDate: '2026-01-10',
        maturityDate: '',
        status: 'active',
        updatedAt: '2026-12-01',
      },
      {
        id: 'inv-fd-default',
        code: 'TD-ROLLOVER',
        entityId: 'KNA-HOLDINGS',
        assetClass: 'term_deposit',
        name: 'Tiền gửi kỳ hạn chưa ghi rõ rút -> mặc định tái tục',
        institution: 'VCB',
        principalAmount: 500_000_000,
        currentValue: 515_000_000,
        expectedYieldPct: 6,
        realizedIncome: 0,
        startDate: '2026-06-20',
        maturityDate: '2026-12-20', // Trong 13 tuần nhưng KHÔNG chọn withdraw!
        status: 'active',
        updatedAt: '2026-12-01',
      },
    ];

    const actualSettledTx: TransactionRecord = {
      id: 'tx-div-settled',
      accountId: acc.id,
      accountCode: acc.accountCode,
      entityId: 'KNA-HOLDINGS',
      date: '2026-12-10',
      direction: 'inflow',
      amount: 19_000_000,
      description: 'Cổ tức đợt 1 đã về tài khoản thực',
      flowGroup: 'other_finance',
      investmentId: 'inv-stock',
      investmentCashflowId: 'cf-already-settled',
      confirmedByAccounting: true,
      updatedAt: '2026-12-10',
    };

    const cashflows: InvestmentCashflowEvent[] = [
      // 1. Cổ tức dự kiến ngày 22/12: 50tr - 2.5tr thuế phí = 47.5tr ròng vào dòng tiền tuần 2
      {
        id: 'cf-div-future',
        investmentId: 'inv-stock',
        investmentCode: 'ETF-VN30',
        entityId: 'KNA-HOLDINGS',
        eventType: 'dividend_or_interest',
        title: 'Cổ tức ETF VN30 đợt 2',
        scheduledDate: '2026-12-22',
        grossAmount: 50_000_000,
        taxAndFeeAmount: 2_500_000,
        handling: 'withdraw_to_cash',
        status: 'planned',
        createdByUid: 'u-test',
        updatedAt: '2026-12-10',
      },
      // 2. Cổ tức tái đầu tư (reinvest): 0đ vào tiền mặt khả dụng
      {
        id: 'cf-div-reinvest',
        investmentId: 'inv-stock',
        investmentCode: 'ETF-VN30',
        entityId: 'KNA-HOLDINGS',
        eventType: 'dividend_or_interest',
        title: 'Cổ tức tái đầu tư',
        scheduledDate: '2026-12-28',
        grossAmount: 30_000_000,
        taxAndFeeAmount: 0,
        handling: 'reinvest',
        status: 'planned',
        createdByUid: 'u-test',
        updatedAt: '2026-12-10',
      },
      // 3. Sự kiện đã ghi giao dịch thực <= ngày chốt: PHẢI loại trừ để chống cộng trùng
      {
        id: 'cf-already-settled',
        investmentId: 'inv-stock',
        investmentCode: 'ETF-VN30',
        entityId: 'KNA-HOLDINGS',
        eventType: 'dividend_or_interest',
        title: 'Cổ tức đợt 1 đã nhận',
        scheduledDate: '2026-12-15',
        grossAmount: 20_000_000,
        taxAndFeeAmount: 1_000_000,
        handling: 'withdraw_to_cash',
        status: 'planned',
        settledTransactionId: 'tx-div-settled',
        createdByUid: 'u-test',
        updatedAt: '2026-12-10',
      },
    ];

    const fc = compute13WeekForecast({
      openingBalanceAmount: 300_000_000,
      openingBalanceDate: '2026-12-01',
      startDateISO: '2026-12-11',
      cutoffDateISO: '2026-12-11',
      referenceDateISO: '2026-12-11',
      entityFilter: 'KNA-HOLDINGS',
      contracts: [],
      expenses: [],
      transactions: [actualSettledTx],
      bankAccounts: [acc],
      investments,
      investmentCashflows: cashflows,
    });

    // Tiền khả dụng đầu kỳ = 300tr + 19tr thực thu = 319tr (KHÔNG gộp NAV 1.765 tỷ vào tiền khả dụng!)
    expect(fc.buckets[0].openingBalance).toBe(319_000_000);
    expect(fc.investmentNavTotal).toBe(1_765_000_000);
    // Chỉ duy nhất 47.5tr ròng từ cf-div-future đi vào dự báo (loại reinvest, loại rollover 515tr, loại settled 19tr)
    expect(fc.totalForecastInvestmentInflow).toBe(47_500_000);
    expect(fc.totalForecastInflow).toBe(47_500_000);
    expect(fc.investmentDetails.some((d) => d.id === 'cf-already-settled' && d.includedIn13Week === false)).toBe(true);
    expect(fc.investmentDetails.some((d) => d.id === 'cf-div-reinvest' && d.includedIn13Week === false)).toBe(true);
    expect(fc.investmentDetails.some((d) => d.investmentId === 'inv-fd-default' && d.includedIn13Week === false)).toBe(true);
  });

  it('Ngày định kỳ cộng tháng không tràn ngày: 31/01/2027 + 1 tháng tuân thủ Thứ Sáu cuối tháng (26/02/2027) hoặc kẹp cuối tháng (28/02/2027), không bao giờ tràn thành 03/03/2027', () => {
    expect(getLastDayOfMonth(2027, 2)).toBe(28);
    expect(getLastDayOfMonth(2028, 2)).toBe(29);
    expect(getLastFridayOfMonthISO(2027, 2)).toBe('2027-02-26');
    expect(getLastFridayOfMonthISO(2027, 3)).toBe('2027-03-26');

    // Quy ước mặc định KNA: Thứ Sáu cuối cùng của mỗi tháng
    expect(addMonthsISO('2027-01-31', 1, 'last_friday_of_month')).toBe('2027-02-26');
    expect(addMonthsISO('2027-01-31', 2, 'last_friday_of_month')).toBe('2027-03-26');
    expect(addMonthsISO('2027-01-31', 1, 'last_friday_of_month')).not.toBe('2027-03-03');

    // Quy ước tùy chọn: Kẹp cuối tháng thực tế
    expect(addMonthsISO('2027-01-31', 1, 'end_of_month_clamp')).toBe('2027-02-28');
    expect(addMonthsISO('2027-01-31', 2, 'end_of_month_clamp')).toBe('2027-03-31');
    expect(addMonthsISO('2028-01-31', 1, 'end_of_month_clamp')).toBe('2028-02-29');

    // Parser Danh mục hợp đồng định kỳ tuân thủ quy ước đã chọn
    const parsedLastFri = parseContractsSheetRows(
      [
        ['Pháp nhân', 'Mã hợp đồng', 'Khách hàng', 'Loại hợp đồng', 'Tiền mỗi kỳ', 'Chu kỳ', 'Hạn kỳ đầu', 'Số kỳ'],
        ['KNA-HOLDINGS', 'HD-REC-FRI', 'KH Định Kỳ', 'Định kỳ', '100.000.000', 'Tháng', '31/01/2027', '3'],
      ],
      DEMO_WORKSPACE.entities,
      { recurringDateConvention: 'last_friday_of_month' },
    );
    expect(parsedLastFri.contracts[0].installments.map((i) => i.dueDate)).toEqual([
      '2027-01-31',
      '2027-02-26',
      '2027-03-26',
    ]);

    const parsedClamp = parseContractsSheetRows(
      [
        ['Pháp nhân', 'Mã hợp đồng', 'Khách hàng', 'Loại hợp đồng', 'Tiền mỗi kỳ', 'Chu kỳ', 'Hạn kỳ đầu', 'Số kỳ'],
        ['KNA-HOLDINGS', 'HD-REC-CLAMP', 'KH Kẹp Tháng', 'Định kỳ', '100.000.000', 'Tháng', '31/01/2027', '3'],
      ],
      DEMO_WORKSPACE.entities,
      { recurringDateConvention: 'end_of_month_clamp' },
    );
    expect(parsedClamp.contracts[0].installments.map((i) => i.dueDate)).toEqual([
      '2027-01-31',
      '2027-02-28',
      '2027-03-31',
    ]);
  });

  it('Kỳ đã khóa: cửa sổ mở khóa tạm thời kiểm tra thời hạn, phạm vi ngày, người mở khóa và lý do >= 10 ký tự; Firestore Rules chặn sửa âm thầm và bảo vệ audit_logs bất biến', () => {
    const nowMs = Date.parse('2026-12-11T10:00:00Z');
    const validWorkspace = {
      periodUnlockWindow: {
        unlockedFromDate: '2026-11-01',
        unlockedThroughDate: '2026-11-30',
        reason: 'Điều chỉnh phân loại chứng từ sao kê VCB tháng 11 theo biên bản đối chiếu',
        unlockedByUid: 'admin-1',
        unlockedByEmail: 'admin@kna.vn',
        unlockedAt: '2026-12-11T09:50:00Z',
        expiresAt: '2026-12-11T10:10:00Z',
        expiresAtMs: nowMs + 10 * 60_000,
      },
    };

    expect(isDateWithinActiveUnlockWindow('2026-11-15', validWorkspace, 'admin-1', nowMs)).toBe(true);
    // Sai người mở khóa -> false
    expect(isDateWithinActiveUnlockWindow('2026-11-15', validWorkspace, 'other-user', nowMs)).toBe(false);
    // Hết hạn cửa sổ -> false
    expect(isDateWithinActiveUnlockWindow('2026-11-15', validWorkspace, 'admin-1', nowMs + 20 * 60_000)).toBe(false);
    // Ngoài phạm vi ngày mở khóa -> false
    expect(isDateWithinActiveUnlockWindow('2026-10-31', validWorkspace, 'admin-1', nowMs)).toBe(false);
    // Lý do quá ngắn (<10 ký tự) -> false
    expect(
      isDateWithinActiveUnlockWindow(
        '2026-11-15',
        { periodUnlockWindow: { ...validWorkspace.periodUnlockWindow, reason: 'sửa gấp' } },
        'admin-1',
        nowMs,
      ),
    ).toBe(false);

    // Kiểm tra Firestore Rules Mục 9: chặn sửa âm thầm kỳ khóa, audit_logs bất biến (append-only)
    const rulesSource = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
    expect(rulesSource).toContain('function isDateWithinActiveUnlockWindow(dateStr)');
    expect(rulesSource).toContain('request.time.toMillis() <= get(wsPath).data.periodUnlockWindow.expiresAtMs');
    expect(rulesSource).toContain('match /overdue_assessments/{assessmentId}');
    expect(rulesSource).toContain('match /investment_cashflows/{eventId}');
    expect(rulesSource).toContain('match /audit_logs/{logId}');
    expect(rulesSource).toContain('allow update, delete: if false;');
    // Giao dịch kỳ khóa KHÔNG cho phép Admin sửa âm thầm nếu không có cửa sổ mở khóa hợp lệ
    const txMatchIdx = rulesSource.indexOf('match /transactions/{transactionId}');
    const nextMatchIdx = rulesSource.indexOf('\n    match /', txMatchIdx + 10);
    const txBlock = rulesSource.slice(txMatchIdx, nextMatchIdx > txMatchIdx ? nextMatchIdx : txMatchIdx + 4500);
    expect(txBlock).toContain('isDateWithinActiveUnlockWindow(resource.data.date)');
    expect(txBlock).not.toContain('isDateUnlocked(resource.data.date) || isEffectiveAdmin()');
  });
});

describe('10. Thống nhất nơi sửa dữ liệu, liên kết đúng tab Sheet và chống ghi đè phần bổ sung Web', () => {
  const fullSnapshots: SheetTabSnapshots = {
    contracts: { tabName: 'Hợp đồng', matched: true, headerFound: true, truncated: false, writeBackOk: true, complete: true },
    receipts: { tabName: 'Tiền thực nhận', matched: true, headerFound: true, truncated: false, writeBackOk: true, complete: true },
    expenses: { tabName: 'Chi phí', matched: true, headerFound: true, truncated: false, writeBackOk: true, complete: true },
    transactions: { tabName: 'Giao dịch thu chi', matched: true, headerFound: true, truncated: false, writeBackOk: true, complete: true },
    investments: { tabName: 'Đầu tư tài chính', matched: true, headerFound: true, truncated: false, writeBackOk: true, complete: true },
  };

  it('buildGoogleSheetTabUrl mở chính xác #gid= của từng tab, tự hạ cấp an toàn khi thiếu gid và chặn giao thức nguy hiểm; isSheetManagedRecord phân biệt nguồn Sheet và bản ghi nội bộ', () => {
    const baseUrl = 'https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789/edit#gid=0';
    const exact = buildGoogleSheetTabUrl({
      sheetUrl: baseUrl,
      tabKey: 'investments',
      tabGids: { investments: '987654321', transactions: '112233' },
    });
    expect(exact.isExactTab).toBe(true);
    expect(exact.gid).toBe('987654321');
    expect(exact.url).toBe(
      'https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789/edit#gid=987654321',
    );

    const noGid = buildGoogleSheetTabUrl({
      sheetUrl: baseUrl,
      tabKey: 'contracts',
      tabGids: { investments: '987654321' },
    });
    expect(noGid.isExactTab).toBe(false);
    expect(noGid.url).toBe(
      'https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789/edit',
    );

    const safeFallback = buildGoogleSheetTabUrl({
      sheetUrl: '',
      tabKey: 'investments',
      fallbackUrl: 'https://docs.google.com/spreadsheets/d/fallback-only',
    });
    expect(safeFallback.isExactTab).toBe(false);
    expect(safeFallback.url).toBe('https://docs.google.com/spreadsheets/d/fallback-only');

    const unsafeFallback = buildGoogleSheetTabUrl({
      sheetUrl: '',
      tabKey: 'investments',
      fallbackUrl: 'javascript:alert(1)',
    });
    expect(unsafeFallback.url).toBeNull();

    // Kiểm tra isSheetManagedRecord và bảng quy tắc quản trị thống nhất
    expect(
      isSheetManagedRecord({ id: 'inv-sh-row-1', sourceSpreadsheetId: 'sheet-abc' }, 'inv-sh-'),
    ).toBe(true);
    expect(isSheetManagedRecord({ id: 'inv-sh-legacy-2' }, 'inv-sh-')).toBe(true);
    expect(isSheetManagedRecord({ id: 'inv-manual-001' }, 'inv-sh-')).toBe(false);
    expect(DATA_EDIT_GOVERNANCE_RULES.map((r) => r.id)).toEqual([
      'investments',
      'transactions',
      'contracts',
      'receipts',
      'expenses',
    ]);
  });

  it('Giao dịch đã đối chiếu trên Web khi Google Sheet đổi số tiền/ngày: giữ nguyên xác nhận & mã sao kê Web, cập nhật sổ gốc, gắn cờ syncReviewRequired và sinh sự kiện lịch sử', () => {
    const existingTx = {
      id: 'tx-sh-row-01',
      entityId: 'kna-holdings',
      date: '2026-12-05',
      direction: 'inflow' as const,
      amount: 150_000_000,
      accountId: 'acc-vcb-holdings',
      accountCode: 'VCB-001',
      description: 'Thu phí quản trị đợt 1',
      flowGroup: 'operating' as const,
      statementCode: 'FT261205-WEB-999',
      confirmedByAccounting: true,
      appEnrichedAt: '2026-12-06T09:00:00.000Z',
      appEnrichedByEmail: 'ketoan@kna.vn',
      appEnrichmentNote: 'Đã khớp sao kê VCB bản PDF',
      sourceSpreadsheetId: 'sheet-kna-main',
      sourceTabName: 'Giao dịch thu chi',
      knaRowId: 'ROW-TX-01',
      syncStatus: 'active' as const,
      updatedAt: '2026-12-06T09:00:00.000Z',
    };

    const incomingTx = {
      ...existingTx,
      date: '2026-12-07',
      amount: 165_000_000,
      statementCode: undefined,
      confirmedByAccounting: false,
      appEnrichedAt: undefined,
      appEnrichedByEmail: undefined,
      appEnrichmentNote: undefined,
      updatedAt: '2026-12-14T08:00:00.000Z',
    };

    const plan = computeSheetSyncPlan({
      sourceSpreadsheetId: 'sheet-kna-main',
      syncBatchId: 'batch-tx-conflict-01',
      syncVersion: 12,
      nowISO: '2026-12-14T08:00:00.000Z',
      tabSnapshots: fullSnapshots,
      closedThroughDate: '2026-11-30',
      incomingContracts: [],
      existingContracts: [],
      incomingExpenses: [],
      existingExpenses: [],
      incomingTransactions: [incomingTx],
      existingTransactions: [existingTx],
      incomingInvestments: [],
      existingInvestments: [],
    });

    expect(plan.transactionsToUpsert).toHaveLength(1);
    const merged = plan.transactionsToUpsert[0].record;
    expect(merged.date).toBe('2026-12-07');
    expect(merged.amount).toBe(165_000_000);
    expect(merged.confirmedByAccounting).toBe(true);
    expect(merged.statementCode).toBe('FT261205-WEB-999');
    expect(merged.appEnrichmentNote).toBe('Đã khớp sao kê VCB bản PDF');
    expect(merged.syncReviewRequired).toBe(true);
    expect(merged.syncReviewBatchId).toBe('batch-tx-conflict-01');
    expect(merged.syncReviewSummary).toContain('Ngày: 2026-12-05 → 2026-12-07');
    expect(merged.syncReviewSummary).toContain('Số tiền:');
    expect(plan.reviewFlaggedCount).toBe(1);
    expect(plan.preservedChangeEvents).toHaveLength(1);
    expect(plan.preservedChangeEvents[0].recordType).toBe('transaction');
    expect(plan.preservedChangeEvents[0].changeKind).toBe('sheet_updated_enriched_record');
    expect(plan.preservedChangeEvents[0].preservedFields).toContain('confirmedByAccounting=true');
    expect(plan.preservedChangeEvents[0].preservedFields).toContain('statementCode=FT261205-WEB-999');
  });

  it('Giao dịch đã đối chiếu trên Web nhưng Google Sheet KHÔNG thay đổi sổ gốc: bỏ qua (skipped), không gắn cờ rà soát giả và không sinh lịch sử thừa', () => {
    const existingTx = {
      id: 'tx-sh-row-02',
      entityId: 'kna-holdings',
      date: '2026-12-05',
      direction: 'inflow' as const,
      amount: 150_000_000,
      accountId: 'acc-vcb-holdings',
      accountCode: 'VCB-001',
      description: 'Thu phí quản trị đợt 2',
      flowGroup: 'operating' as const,
      statementCode: 'FT261205-WEB-222',
      confirmedByAccounting: true,
      appEnrichedAt: '2026-12-06T09:00:00.000Z',
      appEnrichedByEmail: 'ketoan@kna.vn',
      sourceSpreadsheetId: 'sheet-kna-main',
      sourceTabName: 'Giao dịch thu chi',
      knaRowId: 'ROW-TX-02',
      syncStatus: 'active' as const,
      updatedAt: '2026-12-06T09:00:00.000Z',
    };

    const incomingSameSheet = {
      ...existingTx,
      statementCode: undefined,
      confirmedByAccounting: false,
      appEnrichedAt: undefined,
      appEnrichedByEmail: undefined,
      updatedAt: '2026-12-14T08:05:00.000Z',
    };

    const plan = computeSheetSyncPlan({
      sourceSpreadsheetId: 'sheet-kna-main',
      syncBatchId: 'batch-tx-noop-02',
      syncVersion: 13,
      nowISO: '2026-12-14T08:05:00.000Z',
      tabSnapshots: fullSnapshots,
      closedThroughDate: '2026-11-30',
      incomingContracts: [],
      existingContracts: [],
      incomingExpenses: [],
      existingExpenses: [],
      incomingTransactions: [incomingSameSheet],
      existingTransactions: [existingTx],
      incomingInvestments: [],
      existingInvestments: [],
    });

    expect(plan.transactionsToUpsert).toHaveLength(0);
    expect(plan.skippedCount).toBe(1);
    expect(plan.reviewFlaggedCount).toBe(0);
    expect(plan.preservedChangeEvents).toHaveLength(0);
  });

  it('Vị thế Đầu tư đã cài chính sách Web (maturityAction, thuế/phí, ghi chú) khi Google Sheet đổi NAV/vốn gốc: giữ nguyên chính sách Web, cập nhật sổ gốc và gắn cờ rà soát', () => {
    const existingInv = {
      id: 'inv-sh-row-01',
      entityId: 'kna-holdings',
      code: 'DT-CCQ-01',
      assetClass: 'equity_fund' as const,
      name: 'Quỹ mở DCDS',
      institution: 'Dragon Capital',
      principalAmount: 1_000_000_000,
      currentValue: 1_120_000_000,
      expectedYieldPct: 12,
      realizedIncome: 40_000_000,
      startDate: '2025-06-01',
      maturityDate: '',
      status: 'active' as const,
      maturityAction: 'withdraw' as const,
      estimatedTaxFeePct: 5,
      appEnrichmentNote: 'Dự kiến tất toán 1 phần vào Q2 nếu đạt lợi suất mục tiêu',
      appEnrichedAt: '2026-12-10T10:00:00.000Z',
      appEnrichedByEmail: 'cfo@kna.vn',
      sourceSpreadsheetId: 'sheet-kna-main',
      sourceTabName: 'Đầu tư tài chính',
      knaRowId: 'ROW-INV-01',
      syncStatus: 'active' as const,
      updatedAt: '2026-12-10T10:00:00.000Z',
    };

    const incomingInv = {
      ...existingInv,
      principalAmount: 1_200_000_000,
      currentValue: 1_350_000_000,
      maturityAction: undefined,
      estimatedTaxFeePct: undefined,
      appEnrichmentNote: undefined,
      appEnrichedAt: undefined,
      appEnrichedByEmail: undefined,
      updatedAt: '2026-12-14T08:10:00.000Z',
    };

    const plan = computeSheetSyncPlan({
      sourceSpreadsheetId: 'sheet-kna-main',
      syncBatchId: 'batch-inv-conflict-01',
      syncVersion: 14,
      nowISO: '2026-12-14T08:10:00.000Z',
      tabSnapshots: fullSnapshots,
      closedThroughDate: '2026-11-30',
      incomingContracts: [],
      existingContracts: [],
      incomingExpenses: [],
      existingExpenses: [],
      incomingTransactions: [],
      existingTransactions: [],
      incomingInvestments: [incomingInv],
      existingInvestments: [existingInv],
    });

    expect(plan.investmentsToUpsert).toHaveLength(1);
    const merged = plan.investmentsToUpsert[0].record;
    expect(merged.principalAmount).toBe(1_200_000_000);
    expect(merged.currentValue).toBe(1_350_000_000);
    expect(merged.maturityAction).toBe('withdraw');
    expect(merged.estimatedTaxFeePct).toBe(5);
    expect(merged.appEnrichmentNote).toBe('Dự kiến tất toán 1 phần vào Q2 nếu đạt lợi suất mục tiêu');
    expect(merged.syncReviewRequired).toBe(true);
    expect(merged.syncReviewSummary).toContain('Vốn gốc:');
    expect(merged.syncReviewSummary).toContain('NAV:');
    expect(plan.reviewFlaggedCount).toBe(1);
    expect(plan.preservedChangeEvents[0].recordType).toBe('investment');
    expect(plan.preservedChangeEvents[0].changeKind).toBe('sheet_updated_enriched_record');
  });

  it('Khi dòng Giao dịch hoặc Đầu tư đã có bổ sung trên Web bị gỡ khỏi Google Sheet (source_removed): không xóa cứng, giữ dấu vết Web, gắn cờ rà soát và kiểm tra Firestore Rules hỗ trợ đầy đủ', () => {
    const existingTx = {
      id: 'tx-sh-removed-01',
      entityId: 'kna-holdings',
      date: '2026-12-08',
      direction: 'outflow' as const,
      amount: 55_000_000,
      accountId: 'acc-vcb-holdings',
      accountCode: 'VCB-001',
      description: 'Chi trả dịch vụ kiểm toán',
      flowGroup: 'operating' as const,
      confirmedByAccounting: true,
      appEnrichedAt: '2026-12-09T11:00:00.000Z',
      appEnrichedByEmail: 'ketoan@kna.vn',
      sourceSpreadsheetId: 'sheet-kna-main',
      sourceTabName: 'Giao dịch thu chi',
      knaRowId: 'ROW-TX-RM',
      syncStatus: 'active' as const,
      updatedAt: '2026-12-09T11:00:00.000Z',
    };

    const existingInv = {
      id: 'inv-sh-removed-01',
      entityId: 'kna-holdings',
      code: 'DT-CP-RM',
      assetClass: 'equity_fund' as const,
      name: 'Cổ phiếu HPG',
      institution: 'SSI',
      principalAmount: 500_000_000,
      currentValue: 540_000_000,
      expectedYieldPct: 8,
      realizedIncome: 0,
      startDate: '2026-01-15',
      maturityDate: '',
      status: 'active' as const,
      maturityAction: 'none' as const,
      estimatedTaxFeePct: 0.3,
      appEnrichedAt: '2026-12-09T11:00:00.000Z',
      appEnrichedByEmail: 'cfo@kna.vn',
      sourceSpreadsheetId: 'sheet-kna-main',
      sourceTabName: 'Đầu tư tài chính',
      knaRowId: 'ROW-INV-RM',
      syncStatus: 'active' as const,
      updatedAt: '2026-12-09T11:00:00.000Z',
    };

    const plan = computeSheetSyncPlan({
      sourceSpreadsheetId: 'sheet-kna-main',
      syncBatchId: 'batch-removed-01',
      syncVersion: 15,
      nowISO: '2026-12-14T08:15:00.000Z',
      tabSnapshots: fullSnapshots,
      closedThroughDate: '2026-11-30',
      incomingContracts: [],
      existingContracts: [],
      incomingExpenses: [],
      existingExpenses: [],
      incomingTransactions: [],
      existingTransactions: [existingTx],
      incomingInvestments: [],
      existingInvestments: [existingInv],
    });

    expect(plan.transactionsToDeactivate).toHaveLength(1);
    expect(plan.transactionsToDeactivate[0].syncStatus).toBe('source_removed');
    expect(plan.transactionsToDeactivate[0].confirmedByAccounting).toBe(true);
    expect(plan.transactionsToDeactivate[0].syncReviewRequired).toBe(true);

    expect(plan.investmentsToDeactivate).toHaveLength(1);
    expect(plan.investmentsToDeactivate[0].syncStatus).toBe('source_removed');
    expect(plan.investmentsToDeactivate[0].maturityAction).toBe('none');
    expect(plan.investmentsToDeactivate[0].syncReviewRequired).toBe(true);

    expect(plan.reviewFlaggedCount).toBe(2);
    expect(plan.preservedChangeEvents.map((e) => e.changeKind)).toEqual([
      'sheet_removed_enriched_record',
      'sheet_removed_enriched_record',
    ]);

    // Xác minh Firestore Rules đã bổ sung đầy đủ trường rà soát & action audit log cho Mục 10
    const rulesSource = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
    expect(rulesSource).toContain('sheetTabGids');
    expect(rulesSource).toContain('syncReviewRequired');
    expect(rulesSource).toContain('sync_preserved_app_enrichment');
    expect(rulesSource).toContain('acknowledge_sync_review');
    expect(rulesSource).toContain('update_investment_app_policy');
    expect(rulesSource).toContain('retire_legacy_manual_investment');
  });
});

describe('11. Tối ưu UI/UX: Độ tươi dữ liệu 30 phút, Đáy 13 tuần, Dữ liệu mẫu & Thứ tự ưu tiên Dashboard', () => {
  it('evaluateDataFreshness phân loại đúng demo, chưa kết nối live, dữ liệu mới (< 30 phút) và dữ liệu cũ (>= 30 phút)', () => {
    expect(LIVE_STALE_THRESHOLD_MINUTES).toBe(30);
    const nowMs = Date.parse('2026-12-14T10:00:00.000Z');

    // 1. Chế độ dữ liệu mẫu
    const demoStatus = evaluateDataFreshness({
      mode: 'demo',
      liveSheetUrl: '',
      publishedSyncVersion: 0,
      lastSuccessAt: null,
      nowMs,
    });
    expect(demoStatus.status).toBe('demo');
    expect(demoStatus.minutesSinceSuccess).toBeNull();

    // 2. Chế độ thực nhưng chưa gắn link Google Sheet & chưa từng đồng bộ
    const unconnected = evaluateDataFreshness({
      mode: 'live',
      liveSheetUrl: '',
      publishedSyncVersion: 0,
      lastSuccessAt: null,
      nowMs,
    });
    expect(unconnected.status).toBe('unconnected');
    expect(unconnected.minutesSinceSuccess).toBeNull();

    // 3. Chế độ thực đồng bộ cách đây 29 phút -> vẫn là dữ liệu mới
    const fresh29 = evaluateDataFreshness({
      mode: 'live',
      liveSheetUrl: 'https://docs.google.com/spreadsheets/d/kna-live/edit',
      publishedSyncVersion: 4,
      lastSuccessAt: new Date(nowMs - 29 * 60_000).toISOString(),
      nowMs,
    });
    expect(fresh29.status).toBe('fresh');
    expect(fresh29.minutesSinceSuccess).toBe(29);

    // 4. Chế độ thực đồng bộ đúng mốc 30 phút -> chuyển sang Dữ liệu cũ
    const stale30 = evaluateDataFreshness({
      mode: 'live',
      liveSheetUrl: 'https://docs.google.com/spreadsheets/d/kna-live/edit',
      publishedSyncVersion: 4,
      lastSuccessAt: new Date(nowMs - 30 * 60_000).toISOString(),
      nowMs,
    });
    expect(stale30.status).toBe('stale');
    expect(stale30.minutesSinceSuccess).toBe(30);

    // 5. Chế độ thực đã gắn Sheet nhưng chưa có mốc đồng bộ thành công -> Dữ liệu cũ
    const neverSynced = evaluateDataFreshness({
      mode: 'live',
      liveSheetUrl: 'https://docs.google.com/spreadsheets/d/kna-live/edit',
      publishedSyncVersion: 0,
      lastSuccessAt: null,
      nowMs,
    });
    expect(neverSynced.status).toBe('stale');
    expect(neverSynced.minutesSinceSuccess).toBeNull();
  });

  it('findLowest13WeekBalance xác định đúng điểm đáy số dư 13 tuần và chọn tuần sớm nhất khi bằng nhau', () => {
    expect(findLowest13WeekBalance([])).toBeNull();

    const makeBucket = (weekIndex: number, closingBalance: number) => ({
      weekIndex,
      label: `Tuần ${weekIndex}`,
      startDate: `2026-12-${String(weekIndex).padStart(2, '0')}`,
      endDate: `2026-12-${String(weekIndex + 6).padStart(2, '0')}`,
      openingBalance: closingBalance + 10_000_000,
      actualInflow: 0,
      actualOutflow: 0,
      forecastInflow: 0,
      forecastOperatingInflow: 0,
      forecastOverdueInflow: 0,
      forecastInvestmentInflow: 0,
      forecastOutflow: 0,
      forecastInvestmentOutflow: 0,
      netFlow: -10_000_000,
      closingBalance,
    });

    const lowest = findLowest13WeekBalance([
      makeBucket(1, 500_000_000),
      makeBucket(2, 220_000_000),
      makeBucket(3, -45_000_000),
      makeBucket(4, -45_000_000),
      makeBucket(5, 180_000_000),
    ]);

    expect(lowest).not.toBeNull();
    expect(lowest?.weekIndex).toBe(3);
    expect(lowest?.weekLabel).toBe('Tuần 3');
    expect(lowest?.amount).toBe(-45_000_000);
  });

  it('Dữ liệu mẫu không bao giờ dùng source = live_sheet và Dashboard Executive tuân thủ đúng thứ tự 5 ưu tiên', () => {
    // Không có bản ghi lịch sử mẫu nào giả mạo source = live_sheet
    expect(DEMO_SYNC_BATCHES.length).toBeGreaterThan(0);
    expect(DEMO_SYNC_BATCHES.every((b) => b.source === 'demo_sample')).toBe(true);
    expect(DEMO_SYNC_BATCHES.some((b) => b.source === 'live_sheet')).toBe(false);

    // Thứ tự ưu tiên mặc định (Executive Financial Intelligence Upgrade): Financial Overview (thay thế KPI Strip cũ để tránh trùng lặp) -> Cần xử lý -> Biểu đồ 13 tuần -> Đầu tư
    const executiveOrder = DASHBOARD_PRESETS.executive.widgets
      .filter((w) => w.visible)
      .map((w) => w.id);

    expect(executiveOrder.slice(0, 4)).toEqual([
      'financial_overview',
      'action_required',
      'cashflow_13w',
      'investment_snapshot',
    ]);
  });
});








