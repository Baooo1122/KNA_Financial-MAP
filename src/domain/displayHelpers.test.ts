import { describe, expect, it } from 'vitest';
import {
  classifyOverdueForecastItems,
  computeThreeReliabilityStates,
  findRelatedAlertSuggestion,
  resolveExternalSourceLinkMeta,
  summarizeAlertCategories,
  type AlertItemLike,
} from './displayHelpers.ts';
import type {
  MonthlyReconciliationRow,
  OverdueForecastItemDetail,
  ReportAggregateSnapshot,
  RequiredSheetTabKey,
  TabDataQualityReport,
} from './types.ts';

function makeOverdueDetail(
  overrides: Partial<OverdueForecastItemDetail> = {},
): OverdueForecastItemDetail {
  return {
    assessmentKey: 'HD-2026-001|D01',
    contractId: 'c-1',
    contractCode: 'HD-2026-001',
    entityId: 'KNA-HOLDINGS',
    counterparty: 'Công ty Mẫu A',
    installmentCode: 'D01',
    originalDueDate: '2026-11-15',
    remainingAmount: 60_000_000,
    effectiveOutcome: 'unassessed',
    assumedRecoveryPct: 50,
    projectedCashAmount: 30_000_000,
    projectedLossOrDiscountAmount: 30_000_000,
    projectedDate: '2026-12-25',
    assumptionLabel: 'Áp dụng kịch bản cơ sở (50%)',
    includedIn13Week: true,
    ...overrides,
  };
}

function makeTabReport(
  tabKey: RequiredSheetTabKey,
  expectedLabel: string,
  matchedTabName: string,
): TabDataQualityReport {
  return {
    tabKey,
    expectedLabel,
    matchedTabName,
    exists: true,
    headerFound: true,
    structureValid: true,
    missingColumns: [],
    scannedRows: 10,
    scannedColumns: 12,
    sourceRows: 10,
    validRows: 10,
    errorRows: 0,
    truncated: false,
    writeBackOk: true,
    complete: true,
    issues: [],
  };
}

function makeReportAggregate(
  overrides: Partial<
    Pick<
      ReportAggregateSnapshot,
      | 'allRequiredTabsValid'
      | 'tabReports'
      | 'totalErrorRows'
      | 'missingTabKeys'
      | 'invalidStructureTabKeys'
      | 'unpublishedSync'
      | 'syncVersion'
    >
  > = {},
) {
  return {
    allRequiredTabsValid: true,
    tabReports: [
      makeTabReport('contracts', 'Hợp đồng', 'Hop_Dong'),
      makeTabReport('receipts', 'Phân bổ thu', 'Phan_Bo_Thu'),
      makeTabReport('transactions', 'Giao dịch', 'Giao_Dich'),
      makeTabReport('expenses', 'Chi phí', 'Chi_Phi'),
      makeTabReport('investments', 'Đầu tư', 'Dau_Tu'),
    ],
    totalErrorRows: 0,
    missingTabKeys: [],
    invalidStructureTabKeys: [],
    unpublishedSync: undefined,
    syncVersion: 3,
    ...overrides,
  };
}

function makeReconciliationRow(
  monthKey: string,
  status: MonthlyReconciliationRow['reconciliationStatus'],
): MonthlyReconciliationRow {
  const monthIndex = Number(monthKey.slice(5, 7)) || 1;
  return {
    monthIndex,
    monthKey,
    label: `T${monthIndex}`,
    operatingIn: 0,
    operatingOut: 0,
    otherIn: 0,
    otherOut: 0,
    internalIn: 0,
    internalOut: 0,
    netFlow: 0,
    unreconciledDelta: 0,
    transactionCount: status === 'no_data' ? 0 : 3,
    unconfirmedCount: 0,
    unconfirmedGrossVolume: 0,
    missingStatementCodeCount: 0,
    matchedInternalEliminatedVolume: 0,
    crossPeriodInternalNet: 0,
    unmatchedInternalNet: 0,
    unverifiedInternalInflowExcluded: 0,
    transferExceptionCount: 0,
    internalConsistencyStatus: status === 'no_data' ? 'no_data' : 'ok',
    internalConsistencyReason: '',
    accountsInScopeCount: 1,
    accountsActiveInMonthCount: status === 'no_data' ? 0 : 1,
    accountsWithCheckpointCount: status === 'reconciled' || status === 'discrepancy' ? 1 : 0,
    accountsReconciledCount: status === 'reconciled' ? 1 : 0,
    totalAbsoluteBankVariance: status === 'discrepancy' ? 1_000_000 : 0,
    bankReconciliationStatus: status,
    bankReconciliationReason: '',
    reconciliationStatus: status,
    reconciliationStatusLabel: status,
    accountReconciliations: [],
  };
}

describe('displayHelpers — P1.2 Overdue Forecast Classification', () => {
  it('routes unassessed scenario haircut (60M @ 50%) to excludedByAssumptionTotal and keeps assessedLossOrDiscountTotal at 0', () => {
    const summary = classifyOverdueForecastItems([
      makeOverdueDetail({
        remainingAmount: 60_000_000,
        effectiveOutcome: 'unassessed',
        projectedCashAmount: 30_000_000,
        projectedLossOrDiscountAmount: 30_000_000,
        includedIn13Week: true,
      }),
    ]);

    expect(summary.originalTotal).toBe(60_000_000);
    expect(summary.forecastIn13WTotal).toBe(30_000_000);
    expect(summary.excludedByAssumptionTotal).toBe(30_000_000);
    expect(summary.assessedLossOrDiscountTotal).toBe(0);
    expect(summary.outside13WOrMissingDateTotal).toBe(0);
    expect(summary.unassessedCount).toBe(1);
    expect(summary.assessedCount).toBe(0);
    expect(summary.items[0].exclusionCategory).toBe('assumption');
  });

  it('routes saved discounted_settlement and written_off amounts strictly to assessedLossOrDiscountTotal', () => {
    const summary = classifyOverdueForecastItems([
      makeOverdueDetail({
        assessmentKey: 'HD-1|D02',
        remainingAmount: 100_000_000,
        effectiveOutcome: 'discounted_settlement',
        assumedRecoveryPct: 80,
        projectedCashAmount: 80_000_000,
        projectedLossOrDiscountAmount: 20_000_000,
        includedIn13Week: true,
      }),
      makeOverdueDetail({
        assessmentKey: 'HD-2|D01',
        remainingAmount: 45_000_000,
        effectiveOutcome: 'written_off',
        assumedRecoveryPct: 0,
        projectedCashAmount: 0,
        projectedLossOrDiscountAmount: 45_000_000,
        includedIn13Week: false,
        projectedDate: '',
      }),
    ]);

    expect(summary.originalTotal).toBe(145_000_000);
    expect(summary.forecastIn13WTotal).toBe(80_000_000);
    expect(summary.excludedByAssumptionTotal).toBe(0);
    expect(summary.assessedLossOrDiscountTotal).toBe(65_000_000);
    expect(summary.outside13WOrMissingDateTotal).toBe(0);
    expect(summary.assessedCount).toBe(2);
    expect(summary.unassessedCount).toBe(0);
  });

  it('never classifies full_collection items outside 13W or missing expectedDate as loss', () => {
    const summary = classifyOverdueForecastItems([
      makeOverdueDetail({
        assessmentKey: 'HD-3|D01',
        remainingAmount: 120_000_000,
        effectiveOutcome: 'full_collection',
        assumedRecoveryPct: 100,
        projectedCashAmount: 120_000_000,
        projectedLossOrDiscountAmount: 0,
        projectedDate: '2027-06-01',
        includedIn13Week: false,
      }),
      makeOverdueDetail({
        assessmentKey: 'HD-4|D01',
        remainingAmount: 50_000_000,
        effectiveOutcome: 'full_collection',
        assumedRecoveryPct: 100,
        projectedCashAmount: 50_000_000,
        projectedLossOrDiscountAmount: 0,
        projectedDate: '',
        includedIn13Week: false,
      }),
    ]);

    expect(summary.originalTotal).toBe(170_000_000);
    expect(summary.forecastIn13WTotal).toBe(0);
    expect(summary.excludedByAssumptionTotal).toBe(0);
    expect(summary.assessedLossOrDiscountTotal).toBe(0);
    expect(summary.outside13WOrMissingDateTotal).toBe(170_000_000);
    expect(summary.items[0].exclusionCategory).toBe('outside_13w_or_missing_date');
    expect(summary.items[1].exclusionCategory).toBe('outside_13w_or_missing_date');
  });

  it('preserves strict non-overlapping partition identity across mixed outcomes', () => {
    const summary = classifyOverdueForecastItems([
      makeOverdueDetail({
        assessmentKey: 'A',
        remainingAmount: 60_000_000,
        effectiveOutcome: 'unassessed',
        assumedRecoveryPct: 50,
        projectedCashAmount: 30_000_000,
        projectedLossOrDiscountAmount: 30_000_000,
        includedIn13Week: true,
      }),
      makeOverdueDetail({
        assessmentKey: 'B',
        remainingAmount: 100_000_000,
        effectiveOutcome: 'discounted_settlement',
        assumedRecoveryPct: 75,
        projectedCashAmount: 75_000_000,
        projectedLossOrDiscountAmount: 25_000_000,
        includedIn13Week: false,
        projectedDate: '2027-05-01',
      }),
      makeOverdueDetail({
        assessmentKey: 'C',
        remainingAmount: 40_000_000,
        effectiveOutcome: 'full_collection',
        assumedRecoveryPct: 100,
        projectedCashAmount: 40_000_000,
        projectedLossOrDiscountAmount: 0,
        includedIn13Week: true,
      }),
    ]);

    const partitionedSum =
      summary.forecastIn13WTotal +
      summary.excludedByAssumptionTotal +
      summary.assessedLossOrDiscountTotal +
      summary.outside13WOrMissingDateTotal;

    expect(partitionedSum).toBe(summary.originalTotal);
    expect(summary.forecastIn13WTotal).toBe(70_000_000);
    expect(summary.excludedByAssumptionTotal).toBe(30_000_000);
    expect(summary.assessedLossOrDiscountTotal).toBe(25_000_000);
    expect(summary.outside13WOrMissingDateTotal).toBe(75_000_000);
  });
});

describe('displayHelpers — P2.3 Honest Google Sheets / Drive Link Labels', () => {
  it('returns exact_tab label only when spreadsheet URL and tab gid are both present', () => {
    const meta = resolveExternalSourceLinkMeta({
      sheetUrl: 'https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/edit',
      tabKey: 'contracts',
      tabName: 'Hop_Dong',
      tabGids: { contracts: '123456' },
    });

    expect(meta.kind).toBe('exact_tab');
    expect(meta.isExactTab).toBe(true);
    expect(meta.label).toBe('Mở tab Hop_Dong');
    expect(meta.url).toContain('#gid=123456');
  });

  it('returns spreadsheet label when sheet URL exists without gid', () => {
    const meta = resolveExternalSourceLinkMeta({
      sheetUrl: 'https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/edit',
      tabKey: 'contracts',
      tabName: 'Hop_Dong',
      tabGids: {},
    });

    expect(meta.kind).toBe('spreadsheet');
    expect(meta.isExactTab).toBe(false);
    expect(meta.label).toBe('Mở bảng tính nguồn');
    expect(meta.label).not.toContain('Mở tab');
  });

  it('returns drive_folder label and NEVER "Mở tab" when falling back to Drive folder', () => {
    const meta = resolveExternalSourceLinkMeta({
      sheetUrl: '',
      tabKey: 'transactions',
      tabName: 'Giao_Dich',
      fallbackDriveUrl: 'https://drive.google.com/drive/folders/abc123',
    });

    expect(meta.kind).toBe('drive_folder');
    expect(meta.isExactTab).toBe(false);
    expect(meta.label).toBe('Mở thư mục nguồn');
    expect(meta.label).not.toContain('Mở tab');
  });

  it('returns role-aware helperNote when unconfigured with no fallback', () => {
    const adminMeta = resolveExternalSourceLinkMeta({
      sheetUrl: '',
      tabKey: 'expenses',
      userRole: 'admin',
    });
    const memberMeta = resolveExternalSourceLinkMeta({
      sheetUrl: '',
      tabKey: 'expenses',
      userRole: 'finance',
    });

    expect(adminMeta.kind).toBe('unconfigured');
    expect(adminMeta.url).toBeNull();
    expect(adminMeta.helperNote).toContain('Quản trị');
    expect(memberMeta.helperNote).toContain('Quản trị viên');
  });
});

describe('displayHelpers — P1.4 Three Independent Reliability States', () => {
  it('keeps alerts and reconciliation attention visible even when 5/5 source tabs are valid', () => {
    const result = computeThreeReliabilityStates({
      reportAggregate: makeReportAggregate(),
      isDatasetComplete: true,
      isLoadingLedgers: false,
      actionAlertsTotal: 4,
      actionAlertsHigh: 2,
      reconciliationRows: [
        makeReconciliationRow('2026-10', 'unreconciled'),
        makeReconciliationRow('2026-11', 'reconciled'),
        makeReconciliationRow('2026-12', 'discrepancy'),
      ],
      reconciliationYear: 2026,
    });

    expect(result.source.tone).toBe('ok');
    expect(result.alerts.tone).toBe('danger');
    expect(result.reconciliation.tone).toBe('danger');
    expect(result.hasAnyAttention).toBe(true);
  });

  it('distinguishes no_data months as neutral rather than reconciled', () => {
    const result = computeThreeReliabilityStates({
      reportAggregate: makeReportAggregate(),
      isDatasetComplete: true,
      isLoadingLedgers: false,
      actionAlertsTotal: 0,
      actionAlertsHigh: 0,
      reconciliationRows: [
        makeReconciliationRow('2026-01', 'no_data'),
        makeReconciliationRow('2026-02', 'no_data'),
      ],
      reconciliationYear: 2026,
    });

    expect(result.source.tone).toBe('ok');
    expect(result.alerts.tone).toBe('ok');
    expect(result.reconciliation.tone).toBe('neutral');
    expect(result.reconciliation.value).toContain('Chưa có dữ liệu');
    expect(result.hasAnyAttention).toBe(false);
  });
});

describe('displayHelpers — P1.3 Alert Grouping & Related Pair Hint', () => {
  const sampleAlerts: AlertItemLike[] = [
    {
      id: 'hd-od-1',
      severity: 'high',
      code: 'HD-2026-001',
      entityId: 'KNA-HOLDINGS',
      title: 'HĐ quá hạn 1',
      detail: 'Quá hạn 20 ngày',
      amount: 60_000_000,
    },
    {
      id: 'alloc-unmatched-1',
      severity: 'high',
      code: 'HD-2026-002',
      entityId: 'KNA-EDU',
      title: 'Khoản thu chưa ghép giao dịch',
      detail: 'Khoản thu 35 triệu chưa có giao dịch đối ứng',
      amount: 35_000_000,
    },
    {
      id: 'tx-unalloc-1',
      severity: 'medium',
      code: 'GD-2026-019',
      entityId: 'KNA-EDU',
      title: 'Giao dịch thu chưa phân bổ',
      detail: 'Giao dịch 35 triệu chưa gán đợt hợp đồng',
      amount: 35_000_000,
    },
  ];

  it('groups alerts by category count without summing amounts across alerts', () => {
    const groups = summarizeAlertCategories(sampleAlerts);
    expect(groups).toHaveLength(3);
    expect(groups.find((g) => g.key === 'receivable_overdue')).toEqual({
      key: 'receivable_overdue',
      label: 'Phải thu quá hạn',
      count: 1,
      highCount: 1,
    });
    expect(groups.find((g) => g.key === 'unmatched_receipt')?.count).toBe(1);
    expect(groups.find((g) => g.key === 'unallocated_tx')?.count).toBe(1);
  });

  it('detects potential related 35M unmatched/unallocated pair as a non-authoritative hint', () => {
    const suggestion = findRelatedAlertSuggestion(sampleAlerts[1], sampleAlerts);
    expect(suggestion).not.toBeNull();
    expect(suggestion?.relatedCode).toBe('GD-2026-019');
    expect(suggestion?.note).toContain('chưa xác nhận khớp');

    expect(findRelatedAlertSuggestion(sampleAlerts[0], sampleAlerts)).toBeNull();
  });
});
