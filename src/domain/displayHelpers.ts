import { buildGoogleSheetTabUrl } from './engine.ts';
import type {
  MonthlyReconciliationRow,
  OverdueForecastItemDetail,
  ReportAggregateSnapshot,
  RequiredSheetTabKey,
  SheetTabGidMap,
  UserRole,
} from './types.ts';

/**
 * Phân loại hiển thị cho từng khoản phải thu quá hạn (P1.2).
 * Không sửa bất kỳ phép tính nào của domain engine; chỉ dựa trên `effectiveOutcome`,
 * `includedIn13Week`, `projectedCashAmount` và `projectedLossOrDiscountAmount` để phân tách rõ:
 * - Dự kiến thu trong 13 tuần
 * - Chưa đưa vào dự báo theo giả định (kịch bản hiện tại) — chỉ cho mục `unassessed`
 * - Giảm nợ / mất theo đánh giá đã lưu (dự kiến, không phải hạch toán tổn thất) — chỉ cho mục đã lưu đánh giá giảm nợ hoặc mất
 * - Ngoài kỳ 13 tuần / thiếu ngày dự kiến — không bao giờ gán là mất tiền
 */
export type OverdueExclusionCategory =
  | 'none'
  | 'assumption'
  | 'assessed_loss_or_discount'
  | 'outside_13w_or_missing_date'
  | 'pending_reconciliation';

export interface ClassifiedOverdueDisplayItem {
  detail: OverdueForecastItemDetail;
  remainingAmount: number;
  forecastIn13W: number;
  excludedByAssumptionAmount: number;
  assessedLossOrDiscountAmount: number;
  outside13WOrMissingDateAmount: number;
  pendingReconciliationAmount: number;
  exclusionCategory: OverdueExclusionCategory;
  exclusionLabel: string;
  exclusionSubNote: string;
}

export interface ClassifiedOverdueDisplaySummary {
  items: ClassifiedOverdueDisplayItem[];
  originalTotal: number;
  forecastIn13WTotal: number;
  excludedByAssumptionTotal: number;
  assessedLossOrDiscountTotal: number;
  outside13WOrMissingDateTotal: number;
  pendingReconciliationTotal: number;
  pendingReconciliationCount: number;
  unassessedCount: number;
  assessedCount: number;
}

export function classifyOverdueForecastItems(
  overdueDetails: OverdueForecastItemDetail[],
): ClassifiedOverdueDisplaySummary {
  let originalTotal = 0;
  let forecastIn13WTotal = 0;
  let excludedByAssumptionTotal = 0;
  let assessedLossOrDiscountTotal = 0;
  let outside13WOrMissingDateTotal = 0;
  let pendingReconciliationTotal = 0;
  let pendingReconciliationCount = 0;
  let unassessedCount = 0;
  let assessedCount = 0;

  const items: ClassifiedOverdueDisplayItem[] = overdueDetails.map((detail) => {
    const remaining = Math.max(0, detail.remainingAmount);
    const projectedCash = Math.max(0, Math.min(remaining, detail.projectedCashAmount));
    const in13W = detail.includedIn13Week ? projectedCash : 0;
    const timingExcluded = detail.includedIn13Week ? 0 : projectedCash;
    const engineReduced = Math.max(0, Math.min(remaining - projectedCash, detail.projectedLossOrDiscountAmount));

    let excludedByAssumptionAmount = 0;
    let assessedLossOrDiscountAmount = 0;
    let outside13WOrMissingDateAmount = timingExcluded;
    let pendingReconciliationAmount = 0;
    let exclusionCategory: OverdueExclusionCategory = 'none';
    let exclusionLabel = 'Đã đưa đủ vào kỳ 13 tuần';
    let exclusionSubNote = '';

    if (detail.effectiveOutcome === 'pending_reconciliation' || detail.isPendingReconciliation) {
      pendingReconciliationCount += 1;
      pendingReconciliationAmount = remaining;
      outside13WOrMissingDateAmount = 0;
      exclusionCategory = 'pending_reconciliation';
      exclusionLabel = 'Chờ đối soát (sai mã đợt / chưa phân bổ)';
      exclusionSubNote =
        'Hợp đồng có khoản thu sai mã đợt chưa được Admin phân bổ — tách ngoài dòng tiền tự động để tránh suy diễn và chống cộng trùng';
    } else if (detail.effectiveOutcome === 'unassessed') {
      unassessedCount += 1;
      // Phần giảm theo tỷ lệ giả định của kịch bản hiện tại (chưa phải đánh giá giảm nợ/mất tiền)
      excludedByAssumptionAmount = engineReduced;

      if (excludedByAssumptionAmount > 0) {
        exclusionCategory = 'assumption';
        exclusionLabel = 'Chưa đưa vào dự báo theo giả định';
        exclusionSubNote = 'Phụ thuộc kịch bản hiện tại, chưa có đánh giá giảm nợ / mất tiền';
      } else if (outside13WOrMissingDateAmount > 0) {
        exclusionCategory = 'outside_13w_or_missing_date';
        exclusionLabel = 'Ngoài kỳ 13 tuần hoặc thiếu ngày dự kiến';
        exclusionSubNote = 'Không phải khoản mất tiền — nằm ngoài khung 13 tuần hiện tại';
      }
    } else {
      assessedCount += 1;
      if (
        detail.effectiveOutcome === 'written_off' ||
        detail.effectiveOutcome === 'discounted_settlement'
      ) {
        // Chỉ phần giảm nợ / xóa sổ theo đánh giá ĐÃ LƯU mới vào nhóm này
        assessedLossOrDiscountAmount = engineReduced;

        if (assessedLossOrDiscountAmount > 0) {
          exclusionCategory = 'assessed_loss_or_discount';
          exclusionLabel = 'Giảm nợ / mất theo đánh giá đã lưu';
          exclusionSubNote =
            outside13WOrMissingDateAmount > 0
              ? 'Đánh giá dự kiến (không phải hạch toán tổn thất); phần dự kiến thu còn lại nằm ngoài 13 tuần hoặc thiếu ngày'
              : 'Đánh giá dự kiến phục vụ dự báo, không phải kết luận hạch toán tổn thất';
        } else if (outside13WOrMissingDateAmount > 0) {
          exclusionCategory = 'outside_13w_or_missing_date';
          exclusionLabel = detail.projectedDate
            ? 'Ngày dự kiến thu nằm ngoài kỳ 13 tuần'
            : 'Chưa có ngày dự kiến thu trong kỳ 13 tuần';
          exclusionSubNote = 'Chưa nằm trong khung 13 tuần, không phải khoản mất tiền';
        }
      } else {
        // Đã đánh giá thu đủ (full_collection):
        // nếu chưa vào 13 tuần thì do ngày dự kiến nằm ngoài 13 tuần hoặc thiếu ngày, tuyệt đối không gán là mất tiền.
        outside13WOrMissingDateAmount = Math.max(0, remaining - in13W);
        if (outside13WOrMissingDateAmount > 0) {
          exclusionCategory = 'outside_13w_or_missing_date';
          exclusionLabel = detail.projectedDate
            ? 'Ngày dự kiến thu nằm ngoài kỳ 13 tuần'
            : 'Chưa có ngày dự kiến thu trong kỳ 13 tuần';
          exclusionSubNote = 'Khoản thu dự kiến ngoài khung 13 tuần, không phải khoản mất tiền';
        }
      }
    }

    originalTotal += remaining;
    forecastIn13WTotal += in13W;
    excludedByAssumptionTotal += excludedByAssumptionAmount;
    assessedLossOrDiscountTotal += assessedLossOrDiscountAmount;
    outside13WOrMissingDateTotal += outside13WOrMissingDateAmount;
    pendingReconciliationTotal += pendingReconciliationAmount;

    return {
      detail,
      remainingAmount: remaining,
      forecastIn13W: in13W,
      excludedByAssumptionAmount,
      assessedLossOrDiscountAmount,
      outside13WOrMissingDateAmount,
      pendingReconciliationAmount,
      exclusionCategory,
      exclusionLabel,
      exclusionSubNote,
    };
  });

  return {
    items,
    originalTotal,
    forecastIn13WTotal,
    excludedByAssumptionTotal,
    assessedLossOrDiscountTotal,
    outside13WOrMissingDateTotal,
    pendingReconciliationTotal,
    pendingReconciliationCount,
    unassessedCount,
    assessedCount,
  };
}

/**
 * Chuẩn hóa nhãn liên kết Google Sheets / Google Drive theo đúng đích đến thật (P2.3).
 * Không đoán hoặc hardcode gid; không ghi "Mở tab ..." khi đích là thư mục Drive.
 */
export type SourceLinkDestinationKind =
  | 'exact_tab'
  | 'spreadsheet'
  | 'drive_folder'
  | 'unconfigured';

export interface ResolvedSourceLinkMeta {
  kind: SourceLinkDestinationKind;
  url: string | null;
  label: string;
  helperNote: string;
  isExactTab: boolean;
  tabName: string;
}

export function resolveExternalSourceLinkMeta(params: {
  sheetUrl?: string;
  tabKey: RequiredSheetTabKey;
  tabName?: string;
  tabGids?: SheetTabGidMap;
  fallbackDriveUrl?: string;
  userRole?: UserRole;
}): ResolvedSourceLinkMeta {
  const cleanTabName = params.tabName?.trim() || params.tabKey;
  const built = buildGoogleSheetTabUrl({
    sheetUrl: params.sheetUrl,
    tabKey: params.tabKey,
    tabGids: params.tabGids,
    fallbackUrl: params.fallbackDriveUrl,
  });

  if (built.url && built.isExactTab) {
    return {
      kind: 'exact_tab',
      url: built.url,
      label: `Mở tab ${cleanTabName}`,
      helperNote: `Mở trực tiếp tab "${cleanTabName}" trong bảng tính nguồn`,
      isExactTab: true,
      tabName: cleanTabName,
    };
  }

  if (built.url && built.spreadsheetId) {
    return {
      kind: 'spreadsheet',
      url: built.url,
      label: 'Mở bảng tính nguồn',
      helperNote: `Chọn tab "${cleanTabName}" sau khi mở bảng tính`,
      isExactTab: false,
      tabName: cleanTabName,
    };
  }

  if (built.url) {
    return {
      kind: 'drive_folder',
      url: built.url,
      label: 'Mở thư mục nguồn',
      helperNote: `Chưa liên kết trực tiếp file bảng tính — mở thư mục Drive để tìm tab "${cleanTabName}"`,
      isExactTab: false,
      tabName: cleanTabName,
    };
  }

  return {
    kind: 'unconfigured',
    url: null,
    label: 'Chưa cấu hình nguồn',
    helperNote:
      params.userRole === 'admin'
        ? 'Vào Quản trị → Kết nối nguồn để dán liên kết bảng tính Google Sheets.'
        : 'Liên hệ Quản trị viên để cấu hình liên kết bảng tính nguồn.',
    isExactTab: false,
    tabName: cleanTabName,
  };
}

/**
 * Tách 3 trạng thái độc lập về độ tin cậy báo cáo (P1.4):
 * 1) Nguồn dữ liệu đã tải đủ hay chưa
 * 2) Cảnh báo nghiệp vụ còn bao nhiêu mục
 * 3) Đối chiếu sao kê đến đâu (phân biệt rõ "Chưa có dữ liệu" với "Đã đối chiếu")
 */
export type ReliabilityTone = 'ok' | 'warning' | 'danger' | 'neutral';

export interface ReliabilityAxisState {
  label: string;
  value: string;
  detail: string;
  tone: ReliabilityTone;
}

export interface ThreeReliabilityStates {
  source: ReliabilityAxisState;
  alerts: ReliabilityAxisState;
  reconciliation: ReliabilityAxisState;
  hasAnyAttention: boolean;
}

export function computeThreeReliabilityStates(params: {
  reportAggregate: Pick<
    ReportAggregateSnapshot,
    | 'allRequiredTabsValid'
    | 'tabReports'
    | 'totalErrorRows'
    | 'missingTabKeys'
    | 'invalidStructureTabKeys'
    | 'unpublishedSync'
    | 'syncVersion'
  >;
  isDatasetComplete: boolean;
  isLoadingLedgers: boolean;
  focusTabKey?: RequiredSheetTabKey;
  actionAlertsTotal: number;
  actionAlertsHigh: number;
  reconciliationRows: MonthlyReconciliationRow[];
  reconciliationYear: number;
}): ThreeReliabilityStates {
  const {
    reportAggregate,
    isDatasetComplete,
    isLoadingLedgers,
    focusTabKey,
    actionAlertsTotal,
    actionAlertsHigh,
    reconciliationRows,
    reconciliationYear,
  } = params;

  const focusedTab = focusTabKey
    ? reportAggregate.tabReports.find((r) => r.tabKey === focusTabKey)
    : undefined;
  const validTabCount = reportAggregate.tabReports.filter((r) => r.complete).length;
  const errorRows = focusedTab ? focusedTab.errorRows : reportAggregate.totalErrorRows;
  const hasStructuralFailure = focusedTab
    ? !focusedTab.complete
    : !reportAggregate.allRequiredTabsValid;
  const hasIncompleteLoad = !isDatasetComplete && !isLoadingLedgers;
  const hasUnpublished = Boolean(reportAggregate.unpublishedSync);

  // 1) Nguồn dữ liệu
  let source: ReliabilityAxisState;
  if (hasStructuralFailure || hasIncompleteLoad || hasUnpublished) {
    source = {
      label: 'Nguồn dữ liệu',
      value: hasUnpublished
        ? `Giữ bản hợp lệ v${reportAggregate.syncVersion}`
        : hasIncompleteLoad
          ? 'Chưa tải đủ bản ghi'
          : `Chưa đủ bảng (${validTabCount}/5 bảng)`,
      detail: hasUnpublished
        ? 'Bản đồng bộ mới nhất gặp lỗi nên chưa được công bố.'
        : hasIncompleteLoad
          ? 'Một số bảng dữ liệu chưa tải xong toàn bộ bản ghi.'
          : 'Thiếu bảng bắt buộc hoặc sai cấu trúc cột nguồn.',
      tone: 'danger',
    };
  } else if (errorRows > 0) {
    source = {
      label: 'Nguồn dữ liệu',
      value: `Đã tải đủ ${validTabCount}/5 bảng · ${errorRows} dòng lỗi cách ly`,
      detail: 'Các dòng sai định dạng đã được cách ly riêng để tránh sai lệch tổng số.',
      tone: 'warning',
    };
  } else {
    source = {
      label: 'Nguồn dữ liệu',
      value: focusedTab
        ? `Đã tải đủ bảng "${focusedTab.matchedTabName || focusedTab.expectedLabel}"`
        : `Đã tải đủ ${validTabCount}/5 bảng`,
      detail: 'Tất cả bảng bắt buộc đã nạp hợp lệ.',
      tone: 'ok',
    };
  }

  // 2) Cảnh báo nghiệp vụ
  let alerts: ReliabilityAxisState;
  if (actionAlertsTotal === 0) {
    alerts = {
      label: 'Cảnh báo nghiệp vụ',
      value: 'Không có mục cần xử lý',
      detail: 'Không phát hiện quá hạn, thiếu ngày kế hoạch hoặc chênh lệch phân bổ trong phạm vi.',
      tone: 'ok',
    };
  } else if (actionAlertsHigh > 0) {
    alerts = {
      label: 'Cảnh báo nghiệp vụ',
      value: `Còn ${actionAlertsTotal} mục (${actionAlertsHigh} ưu tiên cao)`,
      detail: 'Cần rà soát công nợ quá hạn, chứng từ chưa khớp hoặc giao dịch cần xử lý.',
      tone: 'danger',
    };
  } else {
    alerts = {
      label: 'Cảnh báo nghiệp vụ',
      value: `Còn ${actionAlertsTotal} mục cần rà soát`,
      detail: 'Các mục mức theo dõi cần bổ sung thông tin hoặc rà soát đối chiếu.',
      tone: 'warning',
    };
  }

  // 3) Đối chiếu sao kê (phân biệt rõ "Chưa có dữ liệu" với "Đã đối chiếu")
  const activeMonths = reconciliationRows.filter((r) => r.reconciliationStatus !== 'no_data');
  const reconciledCount = activeMonths.filter((r) => r.reconciliationStatus === 'reconciled').length;
  const discrepancyCount = activeMonths.filter((r) => r.reconciliationStatus === 'discrepancy').length;
  const unreconciledCount = activeMonths.filter((r) => r.reconciliationStatus === 'unreconciled').length;

  let reconciliation: ReliabilityAxisState;
  if (activeMonths.length === 0) {
    reconciliation = {
      label: 'Đối chiếu sao kê',
      value: `Chưa có dữ liệu năm ${reconciliationYear}`,
      detail: 'Chưa có phát sinh hoặc số dư sao kê trong phạm vi đang lọc.',
      tone: 'neutral',
    };
  } else if (discrepancyCount > 0) {
    reconciliation = {
      label: 'Đối chiếu sao kê',
      value: `${discrepancyCount} tháng có chênh lệch · ${reconciledCount}/${activeMonths.length} đã khớp`,
      detail:
        unreconciledCount > 0
          ? `Còn thêm ${unreconciledCount} tháng có phát sinh chưa nhập đối chiếu sao kê.`
          : 'Cần kiểm tra lại tháng đang có chênh lệch giữa sổ và sao kê ngân hàng.',
      tone: 'danger',
    };
  } else if (unreconciledCount > 0) {
    reconciliation = {
      label: 'Đối chiếu sao kê',
      value: `${reconciledCount}/${activeMonths.length} tháng đã khớp · ${unreconciledCount} chưa đối chiếu`,
      detail: 'Một số tháng có phát sinh chưa được nhập số dư sao kê ngân hàng để chốt đối chiếu.',
      tone: 'warning',
    };
  } else {
    reconciliation = {
      label: 'Đối chiếu sao kê',
      value: `Đã đối chiếu ${reconciledCount}/${activeMonths.length} tháng có phát sinh`,
      detail: `Tất cả tháng có phát sinh trong năm ${reconciliationYear} đều khớp sao kê.`,
      tone: 'ok',
    };
  }

  const hasAnyAttention =
    source.tone === 'danger' ||
    source.tone === 'warning' ||
    alerts.tone === 'danger' ||
    alerts.tone === 'warning' ||
    reconciliation.tone === 'danger' ||
    reconciliation.tone === 'warning';

  return {
    source,
    alerts,
    reconciliation,
    hasAnyAttention,
  };
}

/**
 * Nhóm cảnh báo theo loại nghiệp vụ (P1.3) mà KHÔNG cộng gộp tiền giữa các cảnh báo có thể trùng khoản.
 * Đồng thời phát hiện gợi ý liên kết (ví dụ 2 cảnh báo cùng số tiền 35 triệu giữa chưa ghép & chưa phân bổ)
 * ở mức "gợi ý tham khảo", không tự kết luận đã khớp.
 */
export interface AlertItemLike {
  id: string;
  severity: 'high' | 'medium';
  code: string;
  entityId: string;
  title: string;
  detail: string;
  amount: number;
}

export interface AlertCategoryGroupSummary {
  key: string;
  label: string;
  count: number;
  highCount: number;
}

export function summarizeAlertCategories(items: AlertItemLike[]): AlertCategoryGroupSummary[] {
  const buckets = new Map<string, AlertCategoryGroupSummary>();

  const resolveGroup = (item: AlertItemLike): { key: string; label: string } => {
    if (item.id.startsWith('hd-od-')) return { key: 'receivable_overdue', label: 'Phải thu quá hạn' };
    if (item.id.startsWith('hd-nodate-')) return { key: 'missing_date', label: 'Thiếu ngày dự kiến thu' };
    if (item.id.startsWith('exp-od-')) return { key: 'payable_overdue', label: 'Chi phí quá hạn' };
    if (item.id.startsWith('alloc-over-')) return { key: 'over_allocated', label: 'Phân bổ vượt giao dịch' };
    if (item.id.startsWith('alloc-unmatched-')) return { key: 'unmatched_receipt', label: 'Thu chưa ghép giao dịch' };
    if (item.id.startsWith('tx-unalloc-')) return { key: 'unallocated_tx', label: 'Giao dịch chưa phân bổ' };
    if (item.id.startsWith('sync-rev-')) return { key: 'sync_review', label: 'Thay đổi sau đối chiếu' };
    return { key: 'other', label: 'Mục cần rà soát khác' };
  };

  for (const item of items) {
    const group = resolveGroup(item);
    const existing = buckets.get(group.key);
    if (existing) {
      existing.count += 1;
      if (item.severity === 'high') existing.highCount += 1;
    } else {
      buckets.set(group.key, {
        key: group.key,
        label: group.label,
        count: 1,
        highCount: item.severity === 'high' ? 1 : 0,
      });
    }
  }

  return Array.from(buckets.values());
}

export interface RelatedAlertSuggestion {
  relatedAlertId: string;
  relatedCode: string;
  relatedTitle: string;
  note: string;
}

export function findRelatedAlertSuggestion(
  item: AlertItemLike,
  allItems: AlertItemLike[],
): RelatedAlertSuggestion | null {
  const isUnmatchedAlloc = item.id.startsWith('alloc-unmatched-');
  const isUnallocatedTx = item.id.startsWith('tx-unalloc-');
  if (!isUnmatchedAlloc && !isUnallocatedTx) return null;

  const counterpart = allItems.find((other) => {
    if (other.id === item.id) return false;
    const oppositePair =
      (isUnmatchedAlloc && other.id.startsWith('tx-unalloc-')) ||
      (isUnallocatedTx && other.id.startsWith('alloc-unmatched-'));
    if (!oppositePair) return false;
    const sameEntity = other.entityId === item.entityId;
    const sameAmount = Math.abs(other.amount - item.amount) < 1;
    const mentionsCode =
      item.detail.includes(other.code) || other.detail.includes(item.code);
    return sameEntity && (mentionsCode || sameAmount);
  });

  if (!counterpart) return null;

  return {
    relatedAlertId: counterpart.id,
    relatedCode: counterpart.code,
    relatedTitle: counterpart.title,
    note: `Gợi ý liên quan tới ${counterpart.code} (cùng số tiền/pháp nhân — chưa xác nhận khớp)`,
  };
}
