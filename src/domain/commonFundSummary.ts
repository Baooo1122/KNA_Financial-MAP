import type { ExpenseRecord } from './types.ts';
import type {
  NineTabFundClosingRow,
  NineTabFundJournalRow,
} from './financialOverview.ts';

export interface CommonFundBalanceSummary {
  /** Số dư quỹ đầu kỳ (chỉ hiển thị khi có dữ liệu nguồn từ Chốt quỹ tháng, null nếu thiếu nguồn) */
  openingBalance: number | null;
  /** Tiền được cấp / bổ sung quỹ trong kỳ (chỉ hiển thị khi có dữ liệu nguồn từ Nhật ký quỹ / Chốt quỹ, null nếu thiếu nguồn) */
  replenishmentTotal: number | null;
  /** Tổng thực chi quỹ chung trong phạm vi */
  actualSpent: number;
  /** Số dư quỹ hiện tại (chỉ tính khi đủ dữ liệu nguồn đầu kỳ + bổ sung hoặc có số chốt quỹ thực tế; KHÔNG suy diễn) */
  currentBalance: number | null;
  /** Khoản chờ chi / chờ quyết toán */
  pendingSettlement: number;
  /** Số khoản chi đang hiển thị */
  expenseCount: number;
  /** Số dòng cần chú ý đồng bộ Google Sheets */
  syncAttentionCount: number;
  /** Có đầy đủ dữ liệu nguồn để đối chiếu số dư quỹ hay không */
  hasCompleteBalanceSource: boolean;
  /** Thông báo minh bạch về nguồn số dư */
  sourceStatusLabel: string;
}

function normalizeToken(raw: string): string {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .trim();
}

function isReplenishmentFundRow(row: NineTabFundJournalRow): boolean {
  const txType = normalizeToken(row.txType);
  if (
    txType.includes('cap quy') ||
    txType.includes('bo sung') ||
    txType.includes('nap quy') ||
    txType.includes('thu quy') ||
    txType.includes('nhan quy') ||
    txType.includes('hoan quy')
  ) {
    return true;
  }
  if (typeof row.fundCashDelta === 'number' && Number.isFinite(row.fundCashDelta) && row.fundCashDelta > 0) {
    return true;
  }
  return false;
}

/**
 * Tổng hợp 5 chỉ số Quỹ chung (Số dư đầu kỳ, Tiền được cấp, Thực chi, Số dư hiện tại, Khoản chờ quyết toán).
 * QUY TẮC NGHIÊM NGẶT (V3.1 Mục 7):
 * - KHÔNG BAO GIỜ tự suy diễn hay bịa Số dư quỹ đầu kỳ, Tiền được cấp hoặc Số dư hiện tại khi thiếu dữ liệu nguồn.
 * - Khi thiếu nguồn chốt quỹ / sổ bổ sung quỹ, trả về `null` để giao diện hiển thị rõ "Thiếu dữ liệu nguồn".
 */
export function computeCommonFundBalanceSummary(params: {
  expenses: ExpenseRecord[];
  fundClosings?: NineTabFundClosingRow[];
  fundJournal?: NineTabFundJournalRow[];
  entityFilter: string;
}): CommonFundBalanceSummary {
  const { expenses, fundClosings = [], fundJournal = [], entityFilter } = params;

  const scopedExpenses = expenses.filter(
    (e) =>
      e.sourceRole === 'shared_fund' &&
      (entityFilter === 'ALL' || e.entityId === entityFilter),
  );

  let actualSpent = 0;
  let pendingSettlement = 0;
  let syncAttentionCount = 0;

  for (const item of scopedExpenses) {
    actualSpent += Math.max(0, Number(item.actualPaidAmount) || 0);
    const remaining = Math.max(
      0,
      (Number(item.plannedAmount) || 0) - (Number(item.actualPaidAmount) || 0),
    );
    pendingSettlement += remaining;
    if (item.sheetWriteStatus === 'pending_sync' || item.sheetWriteStatus === 'write_error') {
      syncAttentionCount += 1;
    }
  }

  const scopedClosings = fundClosings.filter(
    (c) => entityFilter === 'ALL' || !c.entityId || c.entityId === entityFilter,
  );
  const scopedJournal = fundJournal.filter(
    (j) =>
      j.isEligible !== false &&
      (entityFilter === 'ALL' || !j.entityId || j.entityId === entityFilter),
  );

  // Tìm tháng chốt gần nhất có dữ liệu số dư đầu kỳ hợp lệ
  let openingBalance: number | null = null;
  let closingBookCash: number | null = null;
  if (scopedClosings.length > 0) {
    const sorted = [...scopedClosings].sort((a, b) =>
      (b.monthKey || '').localeCompare(a.monthKey || ''),
    );
    const latestMonth = sorted[0]?.monthKey;
    const latestRows = sorted.filter((r) => r.monthKey === latestMonth);
    const validOpenings = latestRows
      .map((r) => r.openingBookCash)
      .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
    if (validOpenings.length > 0) {
      openingBalance = Math.round(validOpenings.reduce((s, v) => s + v, 0));
    }
    const validClosings = latestRows
      .map((r) => r.closingBookCash)
      .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
    if (validClosings.length > 0) {
      closingBookCash = Math.round(validClosings.reduce((s, v) => s + v, 0));
    }
  }

  // Tiền được cấp / bổ sung quỹ: chỉ tính khi có dòng nhật ký quỹ nguồn từ KNA_Quy_chi_chung
  let replenishmentTotal: number | null = null;
  if (scopedJournal.length > 0) {
    const replenishmentSum = scopedJournal
      .filter(isReplenishmentFundRow)
      .reduce((sum, row) => {
        const val =
          typeof row.fundCashDelta === 'number' && row.fundCashDelta > 0
            ? row.fundCashDelta
            : Math.max(0, Number(row.amount) || 0);
        return sum + val;
      }, 0);
    replenishmentTotal = Math.round(replenishmentSum);
  }

  // Số dư hiện tại: CHỈ tính khi có đủ nguồn (đầu kỳ + bổ sung, hoặc có số chốt quỹ thực tế kèm thực chi)
  let currentBalance: number | null = null;
  if (openingBalance !== null && replenishmentTotal !== null) {
    currentBalance = Math.round(openingBalance + replenishmentTotal - actualSpent);
  } else if (closingBookCash !== null) {
    currentBalance = Math.round(closingBookCash);
  }

  const hasCompleteBalanceSource =
    openingBalance !== null && replenishmentTotal !== null && currentBalance !== null;

  const sourceStatusLabel = hasCompleteBalanceSource
    ? 'Đủ dữ liệu nguồn từ sổ Quỹ chung'
    : 'Thiếu dữ liệu nguồn số dư đầu kỳ / cấp quỹ từ tab Chốt quỹ tháng — không tự suy diễn';

  return {
    openingBalance,
    replenishmentTotal,
    actualSpent: Math.round(actualSpent),
    currentBalance,
    pendingSettlement: Math.round(pendingSettlement),
    expenseCount: scopedExpenses.length,
    syncAttentionCount,
    hasCompleteBalanceSource,
    sourceStatusLabel,
  };
}
