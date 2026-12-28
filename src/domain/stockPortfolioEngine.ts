// ============================================================================
// KNA FINANCE HUB V3.0 — SECTION 11: STOCK PORTFOLIO & DEPOSIT ENGINE
// Pure, deterministic domain module for KNA_Dau_tu (4 tabs:
// Giao dịch cổ phiếu, Tiền gửi, Giá đóng cửa, Danh mục tài khoản).
//
// NON-NEGOTIABLE INVARIANTS:
// 1. Stock NAV is NEVER counted as available cash (Tiền khả dụng).
// 2. Demand deposits (Tiền gửi không kỳ hạn) read directly from Accounting bank
//    balances — NEVER double-counted with bank cash.
// 3. NEVER fabricate fake market prices or fake VN-Index history. Missing closing
//    prices are explicitly flagged.
// 4. Weighted-average cost basis (Giá vốn bình quân gia quyền) with strict
//    oversell protection.
// 5. Legacy asset classes (bond, capital_project) are preserved in historical
//    archive but excluded from primary entry forms and main stock/deposit charts.
// ============================================================================

import { isActiveRecord } from './engine.ts';
import type {
  AccountCutoffBalance,
  InvestmentRecord,
  SheetWriteTrackingFields,
} from './types.ts';

export const KNA_DAU_TU_TAB_NAMES = {
  stockTransactions: 'Giao dịch cổ phiếu',
  termDeposits: 'Tiền gửi',
  closingPrices: 'Giá đóng cửa',
  investmentAccounts: 'Danh mục tài khoản',
} as const;

export type StockTransactionType =
  | 'BUY'
  | 'SELL'
  | 'DIVIDEND_CASH'
  | 'DIVIDEND_STOCK'
  | 'FEE_TAX'
  | 'CASH_DEPOSIT'
  | 'CASH_WITHDRAW';

export const STOCK_TX_TYPE_LABELS: Record<StockTransactionType, string> = {
  BUY: 'Mua cổ phiếu',
  SELL: 'Bán cổ phiếu',
  DIVIDEND_CASH: 'Cổ tức tiền mặt',
  DIVIDEND_STOCK: 'Cổ tức cổ phiếu / Thưởng',
  FEE_TAX: 'Phí & Thuế lưu ký',
  CASH_DEPOSIT: 'Nộp tiền vào TK chứng khoán',
  CASH_WITHDRAW: 'Rút tiền về TK ngân hàng',
};

export type StockPriceSource = 'google_sheets' | 'market_api';

export interface InvestmentAccountRecord extends SheetWriteTrackingFields {
  id: string;
  accountCode: string;
  entityId: string;
  brokerOrBank: string;
  accountType: 'stock_broker' | 'term_deposit_bank';
  openingCashBalance: number;
  status: 'active' | 'closed';
  note?: string;
  updatedAt: string;
}

export interface StockTransactionRecord extends SheetWriteTrackingFields {
  id: string;
  knaRowId: string;
  entityId: string;
  accountId: string;
  date: string; // YYYY-MM-DD
  type: StockTransactionType;
  ticker: string; // Empty string for CASH_DEPOSIT / CASH_WITHDRAW / account-level FEE_TAX
  sector?: string;
  quantity: number; // Shares (>0 for BUY/SELL/DIVIDEND_STOCK, 0 for cash-only events)
  price: number; // VND per share (0 for cash-only / stock dividend)
  grossAmount: number; // VND
  feeAmount: number; // VND (>=0)
  taxAmount: number; // VND (>=0)
  note?: string;
  createdByUid?: string;
  updatedAt: string;
}

export interface StockClosingPriceRecord extends SheetWriteTrackingFields {
  ticker: string;
  companyName: string;
  sector: string;
  closePrice: number | null; // null if not yet provided by source — NEVER fabricated
  priceDate: string; // YYYY-MM-DD or '' if missing
  source: StockPriceSource;
  sourceLabel: string;
}

export interface PortfolioHistorySnapshot {
  date: string; // YYYY-MM-DD
  label: string;
  portfolioMarketValue: number;
  portfolioCostBasis: number;
  /** Optional real VN-Index close on the same date (null when unavailable — NEVER fabricated) */
  vnIndexClose: number | null;
}

/**
 * Extensible price provider contract:
 * Priority 1 = Google Sheets (`Giá đóng cửa` tab).
 * Designed cleanly so licensed market APIs (SSI / VNDirect / FiinQuant) can plug in later
 * without touching portfolio cost-basis or P&L calculations.
 */
export interface MarketPriceProviderAdapter {
  readonly providerId: StockPriceSource;
  readonly providerName: string;
  fetchClosingPrices(tickers: readonly string[]): Promise<StockClosingPriceRecord[]>;
}

export function createGoogleSheetsPriceProvider(
  sheetClosingPrices: readonly StockClosingPriceRecord[],
): MarketPriceProviderAdapter {
  return {
    providerId: 'google_sheets',
    providerName: 'Google Sheets (KNA_Dau_tu · Giá đóng cửa)',
    async fetchClosingPrices(tickers) {
      const want = new Set(tickers.map((t) => t.trim().toUpperCase()).filter(Boolean));
      if (want.size === 0) return [...sheetClosingPrices];
      return sheetClosingPrices.filter((p) => want.has(p.ticker.trim().toUpperCase()));
    },
  };
}

export interface StockHoldingPosition {
  ticker: string;
  companyName: string;
  sector: string;
  entityIds: string[];
  quantity: number;
  avgCostPerShare: number;
  costBasis: number;
  closePrice: number | null;
  priceDate: string;
  priceSource: StockPriceSource | null;
  missingPrice: boolean;
  /** null when closing price is missing — NEVER fabricated */
  marketValue: number | null;
  /** null when closing price is missing */
  unrealizedPnL: number | null;
  unrealizedPnLPct: number | null;
  realizedPnL: number;
  dividendsReceived: number;
  totalContributionPnL: number;
  weightPct: number;
}

export interface StockSectorAllocationRow {
  sector: string;
  marketValue: number;
  costBasis: number;
  sharePct: number;
  tickers: string[];
}

export interface TermDepositMaturityBucket {
  monthKey: string; // YYYY-MM
  label: string;
  count: number;
  principalAmount: number;
  estimatedInterest: number;
  rolloverCount: number;
  withdrawCount: number;
}

export interface DemandDepositReferenceRow {
  accountId: string;
  accountCode: string;
  accountName: string;
  bankName: string;
  entityId: string;
  balanceVnd: number;
  reconciled: boolean;
}

export interface StockPortfolioAnalytics {
  // Core 5 KPIs (Section 11)
  totalMarketValue: number; // Sum of positions with valid closing price
  valuedPositionCount: number;
  missingPriceTickers: string[];
  latestPriceDate: string;
  totalCostBasis: number;
  totalUnrealizedPnL: number;
  totalUnrealizedPnLPct: number | null;
  totalRealizedPnL: number;
  totalDividendsReceived: number;
  totalFeesAndTaxes: number;
  brokerCashBalanceTotal: number;
  // Detailed breakdowns
  holdings: StockHoldingPosition[];
  closedTickers: Array<{
    ticker: string;
    sector: string;
    realizedPnL: number;
    dividendsReceived: number;
  }>;
  pnlContribution: Array<{
    ticker: string;
    realizedPnL: number;
    unrealizedPnL: number;
    dividends: number;
    totalPnL: number;
  }>;
  treemapNodes: Array<{
    name: string;
    sector: string;
    size: number;
    weightPct: number;
    unrealizedPnLPct: number | null;
    missingPrice: boolean;
  }>;
  sectorAllocation: StockSectorAllocationRow[];
  // Valuation vs Cost Basis & VN-Index comparison (only when real data exists)
  historySeries: Array<{
    date: string;
    label: string;
    marketValue: number;
    costBasis: number;
    portfolioReturnPct: number | null;
    vnIndexReturnPct: number | null;
  }>;
  hasSufficientVnIndexData: boolean;
  vnIndexUnavailableReason: string | null;
  // Deposits (Term Deposits + Non-Double-Counted Demand Deposits)
  termDeposits: InvestmentRecord[];
  termDepositTotalPrincipal: number;
  termDepositTotalNav: number;
  termDepositMaturitySchedule: TermDepositMaturityBucket[];
  demandDeposits: DemandDepositReferenceRow[];
  demandDepositTotalBalance: number;
  // Historical legacy assets (kept intact, excluded from primary entry & main charts)
  legacyOtherAssets: InvestmentRecord[];
  legacyOtherAssetsTotalNav: number;
  // Account balances
  accountSummaries: Array<
    InvestmentAccountRecord & {
      computedCashBalance: number;
      txCount: number;
    }
  >;
  // Validation warnings (e.g. oversell attempt)
  validationWarnings: string[];
}

export function validateStockTransactionDraft(params: {
  draft: Omit<StockTransactionRecord, 'id' | 'knaRowId' | 'updatedAt'>;
  existingTransactions: readonly StockTransactionRecord[];
}): { ok: true } | { ok: false; message: string } {
  const { draft, existingTransactions } = params;
  if (!draft.date || !/^\d{4}-\d{2}-\d{2}$/.test(draft.date)) {
    return { ok: false, message: 'Ngày giao dịch không hợp lệ (định dạng YYYY-MM-DD).' };
  }
  if (!draft.accountId) {
    return { ok: false, message: 'Vui lòng chọn tài khoản đầu tư tương ứng.' };
  }
  if (draft.feeAmount < 0 || draft.taxAmount < 0) {
    return { ok: false, message: 'Phí giao dịch và thuế không được âm.' };
  }

  const ticker = draft.ticker.trim().toUpperCase();
  if (
    draft.type === 'BUY' ||
    draft.type === 'SELL' ||
    draft.type === 'DIVIDEND_CASH' ||
    draft.type === 'DIVIDEND_STOCK'
  ) {
    if (!ticker || !/^[A-Z0-9]{2,10}$/.test(ticker)) {
      return { ok: false, message: 'Mã cổ phiếu không hợp lệ (VD: FPT, VCB, MWG, HPG).' };
    }
  }

  if (draft.type === 'BUY' || draft.type === 'SELL') {
    if (!Number.isFinite(draft.quantity) || draft.quantity <= 0) {
      return { ok: false, message: 'Số lượng cổ phiếu phải lớn hơn 0.' };
    }
    if (!Number.isFinite(draft.price) || draft.price <= 0) {
      return { ok: false, message: 'Giá khớp lệnh phải lớn hơn 0.' };
    }
  }

  if (draft.type === 'DIVIDEND_STOCK' && (!Number.isFinite(draft.quantity) || draft.quantity <= 0)) {
    return { ok: false, message: 'Số lượng cổ phiếu cổ tức/thưởng phải lớn hơn 0.' };
  }

  if (
    (draft.type === 'DIVIDEND_CASH' ||
      draft.type === 'CASH_DEPOSIT' ||
      draft.type === 'CASH_WITHDRAW') &&
    (!Number.isFinite(draft.grossAmount) || draft.grossAmount <= 0)
  ) {
    return { ok: false, message: 'Số tiền giao dịch phải lớn hơn 0.' };
  }

  if (draft.type === 'FEE_TAX' && draft.feeAmount + draft.taxAmount + draft.grossAmount <= 0) {
    return { ok: false, message: 'Giá trị phí/thuế phải lớn hơn 0.' };
  }

  // Strict oversell protection: cannot sell more shares of ticker than currently held in entity/portfolio
  if (draft.type === 'SELL') {
    const sorted = [...existingTransactions]
      .filter((t) => t.ticker.trim().toUpperCase() === ticker && t.entityId === draft.entityId)
      .sort((a, b) => a.date.localeCompare(b.date));
    let heldQty = 0;
    for (const tx of sorted) {
      if (tx.type === 'BUY' || tx.type === 'DIVIDEND_STOCK') heldQty += tx.quantity;
      else if (tx.type === 'SELL') heldQty -= tx.quantity;
    }
    if (draft.quantity > heldQty) {
      return {
        ok: false,
        message: `Không thể bán ${draft.quantity.toLocaleString('vi-VN')} cổ phiếu ${ticker} vì số lượng đang nắm giữ chỉ còn ${Math.max(0, heldQty).toLocaleString('vi-VN')} cổ phiếu.`,
      };
    }
  }

  return { ok: true };
}

/**
 * Pure portfolio calculation engine (Weighted-Average Cost Basis):
 * - Computes holdings, avg cost, unrealized P&L (strictly from real closing prices),
 *   realized P&L (net of fees & taxes), cash dividends, treemap, sector mix,
 *   term deposit maturity schedule, demand deposit reference (zero double-counting),
 *   and isolates legacy assets (bond, capital_project) outside main stock/deposit charts.
 */
export function computeStockPortfolioAnalytics(params: {
  transactions: readonly StockTransactionRecord[];
  closingPrices: readonly StockClosingPriceRecord[];
  accounts: readonly InvestmentAccountRecord[];
  investments: readonly InvestmentRecord[];
  accountingBankBalances: readonly AccountCutoffBalance[];
  historySnapshots?: readonly PortfolioHistorySnapshot[];
  entityFilter?: string;
}): StockPortfolioAnalytics {
  const {
    transactions,
    closingPrices,
    accounts,
    investments,
    accountingBankBalances,
    historySnapshots = [],
    entityFilter = 'ALL',
  } = params;

  const scopedTxs = transactions
    .filter((t) => entityFilter === 'ALL' || t.entityId === entityFilter)
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));

  const scopedAccounts = accounts.filter(
    (a) => entityFilter === 'ALL' || a.entityId === entityFilter,
  );

  const priceMap = new Map<string, StockClosingPriceRecord>();
  for (const p of closingPrices) {
    const key = p.ticker.trim().toUpperCase();
    if (key) priceMap.set(key, p);
  }

  interface TickerLedger {
    ticker: string;
    sector: string;
    entityIds: Set<string>;
    quantity: number;
    costBasis: number;
    realizedPnL: number;
    dividendsReceived: number;
  }

  const tickerMap = new Map<string, TickerLedger>();
  const accountCashDelta = new Map<string, number>();
  const accountTxCount = new Map<string, number>();
  const validationWarnings: string[] = [];
  let totalFeesAndTaxes = 0;

  for (const tx of scopedTxs) {
    const fee = Math.max(0, tx.feeAmount || 0);
    const tax = Math.max(0, tx.taxAmount || 0);
    totalFeesAndTaxes += fee + tax;
    accountTxCount.set(tx.accountId, (accountTxCount.get(tx.accountId) ?? 0) + 1);

    const ticker = tx.ticker.trim().toUpperCase();
    const ensureLedger = (): TickerLedger => {
      const existing = tickerMap.get(ticker);
      if (existing) {
        existing.entityIds.add(tx.entityId);
        if (!existing.sector && tx.sector) existing.sector = tx.sector;
        return existing;
      }
      const priceRec = priceMap.get(ticker);
      const created: TickerLedger = {
        ticker,
        sector: tx.sector || priceRec?.sector || 'Chưa phân ngành',
        entityIds: new Set([tx.entityId]),
        quantity: 0,
        costBasis: 0,
        realizedPnL: 0,
        dividendsReceived: 0,
      };
      tickerMap.set(ticker, created);
      return created;
    };

    switch (tx.type) {
      case 'BUY': {
        const ledger = ensureLedger();
        const gross = tx.grossAmount > 0 ? tx.grossAmount : tx.quantity * tx.price;
        const totalBuyOutlay = gross + fee + tax;
        ledger.quantity += tx.quantity;
        ledger.costBasis += totalBuyOutlay;
        accountCashDelta.set(
          tx.accountId,
          (accountCashDelta.get(tx.accountId) ?? 0) - totalBuyOutlay,
        );
        break;
      }
      case 'SELL': {
        const ledger = ensureLedger();
        const gross = tx.grossAmount > 0 ? tx.grossAmount : tx.quantity * tx.price;
        const netProceeds = gross - fee - tax;
        const sellQty = Math.min(tx.quantity, ledger.quantity);
        if (tx.quantity > ledger.quantity) {
          validationWarnings.push(
            `Giao dịch bán ${tx.ticker} ngày ${tx.date} vượt quá số lượng đang nắm giữ (${tx.quantity} > ${ledger.quantity}).`,
          );
        }
        const avgCost = ledger.quantity > 0 ? ledger.costBasis / ledger.quantity : 0;
        const costOfSold = avgCost * sellQty;
        ledger.realizedPnL += netProceeds - costOfSold;
        ledger.quantity = Math.max(0, ledger.quantity - sellQty);
        ledger.costBasis = ledger.quantity === 0 ? 0 : Math.max(0, ledger.costBasis - costOfSold);
        accountCashDelta.set(
          tx.accountId,
          (accountCashDelta.get(tx.accountId) ?? 0) + netProceeds,
        );
        break;
      }
      case 'DIVIDEND_CASH': {
        const ledger = ensureLedger();
        const netDiv = Math.max(0, tx.grossAmount - fee - tax);
        ledger.dividendsReceived += netDiv;
        accountCashDelta.set(
          tx.accountId,
          (accountCashDelta.get(tx.accountId) ?? 0) + netDiv,
        );
        break;
      }
      case 'DIVIDEND_STOCK': {
        const ledger = ensureLedger();
        ledger.quantity += tx.quantity;
        // Stock dividend increases share count, keeps total cost basis unchanged -> dilutes avg cost per share
        break;
      }
      case 'FEE_TAX': {
        const totalCharge = fee + tax > 0 ? fee + tax : tx.grossAmount;
        if (ticker) {
          const ledger = ensureLedger();
          ledger.realizedPnL -= totalCharge;
        }
        accountCashDelta.set(
          tx.accountId,
          (accountCashDelta.get(tx.accountId) ?? 0) - totalCharge,
        );
        break;
      }
      case 'CASH_DEPOSIT': {
        accountCashDelta.set(
          tx.accountId,
          (accountCashDelta.get(tx.accountId) ?? 0) + tx.grossAmount - fee,
        );
        break;
      }
      case 'CASH_WITHDRAW': {
        accountCashDelta.set(
          tx.accountId,
          (accountCashDelta.get(tx.accountId) ?? 0) - tx.grossAmount - fee,
        );
        break;
      }
    }
  }

  const holdings: StockHoldingPosition[] = [];
  const closedTickers: StockPortfolioAnalytics['closedTickers'] = [];
  const missingPriceTickers: string[] = [];
  let totalMarketValue = 0;
  let totalCostBasis = 0;
  let totalUnrealizedPnL = 0;
  let totalRealizedPnL = 0;
  let totalDividendsReceived = 0;
  let valuedPositionCount = 0;
  let latestPriceDate = '';

  for (const ledger of tickerMap.values()) {
    totalRealizedPnL += ledger.realizedPnL;
    totalDividendsReceived += ledger.dividendsReceived;

    if (ledger.quantity <= 0) {
      closedTickers.push({
        ticker: ledger.ticker,
        sector: ledger.sector,
        realizedPnL: Math.round(ledger.realizedPnL),
        dividendsReceived: Math.round(ledger.dividendsReceived),
      });
      continue;
    }

    const priceRec = priceMap.get(ledger.ticker);
    const hasPrice =
      priceRec !== undefined &&
      priceRec.closePrice !== null &&
      Number.isFinite(priceRec.closePrice) &&
      priceRec.closePrice > 0;

    const closePrice = hasPrice ? priceRec!.closePrice! : null;
    const priceDate = hasPrice ? priceRec!.priceDate : '';
    if (priceDate && priceDate > latestPriceDate) {
      latestPriceDate = priceDate;
    }

    const marketValue = closePrice !== null ? Math.round(ledger.quantity * closePrice) : null;
    const costBasisRounded = Math.round(ledger.costBasis);
    const unrealizedPnL = marketValue !== null ? marketValue - costBasisRounded : null;
    const unrealizedPnLPct =
      unrealizedPnL !== null && costBasisRounded > 0
        ? Math.round((unrealizedPnL / costBasisRounded) * 1000) / 10
        : null;

    totalCostBasis += costBasisRounded;
    if (marketValue !== null) {
      totalMarketValue += marketValue;
      totalUnrealizedPnL += unrealizedPnL ?? 0;
      valuedPositionCount += 1;
    } else {
      missingPriceTickers.push(ledger.ticker);
    }

    holdings.push({
      ticker: ledger.ticker,
      companyName: priceRec?.companyName || ledger.ticker,
      sector: priceRec?.sector || ledger.sector || 'Chưa phân ngành',
      entityIds: Array.from(ledger.entityIds),
      quantity: ledger.quantity,
      avgCostPerShare: Math.round(ledger.costBasis / ledger.quantity),
      costBasis: costBasisRounded,
      closePrice,
      priceDate,
      priceSource: hasPrice ? priceRec!.source : null,
      missingPrice: !hasPrice,
      marketValue,
      unrealizedPnL,
      unrealizedPnLPct,
      realizedPnL: Math.round(ledger.realizedPnL),
      dividendsReceived: Math.round(ledger.dividendsReceived),
      totalContributionPnL: Math.round(
        (unrealizedPnL ?? 0) + ledger.realizedPnL + ledger.dividendsReceived,
      ),
      weightPct: 0,
    });
  }

  // Weight denominator uses market value for priced positions (and cost basis only for weight ordering fallback if unpriced)
  const weightDenom = holdings.reduce(
    (s, h) => s + (h.marketValue ?? h.costBasis),
    0,
  );
  for (const h of holdings) {
    const basisVal = h.marketValue ?? h.costBasis;
    h.weightPct = weightDenom > 0 ? Math.round((basisVal / weightDenom) * 1000) / 10 : 0;
  }
  holdings.sort((a, b) => (b.marketValue ?? b.costBasis) - (a.marketValue ?? a.costBasis));

  const valuedCostBasis = holdings
    .filter((h) => !h.missingPrice)
    .reduce((s, h) => s + h.costBasis, 0);
  const totalUnrealizedPnLPct =
    valuedCostBasis > 0
      ? Math.round((totalUnrealizedPnL / valuedCostBasis) * 1000) / 10
      : null;

  const pnlContribution = [
    ...holdings.map((h) => ({
      ticker: h.ticker,
      realizedPnL: h.realizedPnL,
      unrealizedPnL: h.unrealizedPnL ?? 0,
      dividends: h.dividendsReceived,
      totalPnL: h.totalContributionPnL,
    })),
    ...closedTickers.map((c) => ({
      ticker: `${c.ticker} (Đã chốt)`,
      realizedPnL: c.realizedPnL,
      unrealizedPnL: 0,
      dividends: c.dividendsReceived,
      totalPnL: c.realizedPnL + c.dividendsReceived,
    })),
  ].sort((a, b) => Math.abs(b.totalPnL) - Math.abs(a.totalPnL));

  const treemapNodes = holdings.map((h) => ({
    name: h.ticker,
    sector: h.sector,
    size: Math.max(1, h.marketValue ?? h.costBasis),
    weightPct: h.weightPct,
    unrealizedPnLPct: h.unrealizedPnLPct,
    missingPrice: h.missingPrice,
  }));

  const sectorMap = new Map<
    string,
    { marketValue: number; costBasis: number; tickers: string[] }
  >();
  for (const h of holdings) {
    const entry = sectorMap.get(h.sector) ?? {
      marketValue: 0,
      costBasis: 0,
      tickers: [],
    };
    entry.marketValue += h.marketValue ?? h.costBasis;
    entry.costBasis += h.costBasis;
    entry.tickers.push(h.ticker);
    sectorMap.set(h.sector, entry);
  }
  const sectorAllocation: StockSectorAllocationRow[] = Array.from(sectorMap.entries())
    .map(([sector, d]) => ({
      sector,
      marketValue: Math.round(d.marketValue),
      costBasis: Math.round(d.costBasis),
      sharePct: weightDenom > 0 ? Math.round((d.marketValue / weightDenom) * 1000) / 10 : 0,
      tickers: d.tickers,
    }))
    .sort((a, b) => b.marketValue - a.marketValue);

  // History series & VN-Index comparison — strictly from real snapshots (ZERO synthetic history!)
  const sortedSnaps = [...historySnapshots].sort((a, b) => a.date.localeCompare(b.date));
  const validVnSnaps = sortedSnaps.filter(
    (s) => s.vnIndexClose !== null && Number.isFinite(s.vnIndexClose) && s.vnIndexClose > 0,
  );
  const hasSufficientVnIndexData = validVnSnaps.length >= 2 && sortedSnaps.length >= 2;
  const baseVn = hasSufficientVnIndexData ? validVnSnaps[0].vnIndexClose! : null;

  const historySeries = sortedSnaps.map((s) => {
    const portfolioReturnPct =
      s.portfolioCostBasis > 0
        ? Math.round(((s.portfolioMarketValue - s.portfolioCostBasis) / s.portfolioCostBasis) * 1000) / 10
        : null;
    const vnIndexReturnPct =
      baseVn !== null && s.vnIndexClose !== null && s.vnIndexClose > 0
        ? Math.round(((s.vnIndexClose - baseVn) / baseVn) * 1000) / 10
        : null;
    return {
      date: s.date,
      label: s.label,
      marketValue: s.portfolioMarketValue,
      costBasis: s.portfolioCostBasis,
      portfolioReturnPct,
      vnIndexReturnPct,
    };
  });

  // Term deposits vs legacy assets (bond, capital_project)
  const activeScopedInvestments = investments.filter(
    (inv) =>
      inv.status === 'active' &&
      isActiveRecord(inv) &&
      (entityFilter === 'ALL' || inv.entityId === entityFilter),
  );
  const termDeposits = activeScopedInvestments.filter((i) => i.assetClass === 'term_deposit');
  const legacyOtherAssets = activeScopedInvestments.filter(
    (i) => i.assetClass === 'bond' || i.assetClass === 'capital_project',
  );

  const termDepositTotalPrincipal = termDeposits.reduce((s, d) => s + d.principalAmount, 0);
  const termDepositTotalNav = termDeposits.reduce((s, d) => s + d.currentValue, 0);
  const legacyOtherAssetsTotalNav = legacyOtherAssets.reduce((s, d) => s + d.currentValue, 0);

  const maturityMap = new Map<string, TermDepositMaturityBucket>();
  for (const td of termDeposits) {
    const mk = td.maturityDate && /^\d{4}-\d{2}/.test(td.maturityDate)
      ? td.maturityDate.slice(0, 7)
      : 'Khong-ky-han';
    const label =
      mk === 'Khong-ky-han'
        ? 'Chưa rõ ngày đáo hạn'
        : `T${mk.slice(5, 7)}/${mk.slice(0, 4)}`;
    const existing = maturityMap.get(mk) ?? {
      monthKey: mk,
      label,
      count: 0,
      principalAmount: 0,
      estimatedInterest: 0,
      rolloverCount: 0,
      withdrawCount: 0,
    };
    existing.count += 1;
    existing.principalAmount += td.principalAmount;
    existing.estimatedInterest += Math.max(0, td.currentValue - td.principalAmount);
    if (td.maturityAction === 'withdraw') existing.withdrawCount += 1;
    else existing.rolloverCount += 1;
    maturityMap.set(mk, existing);
  }
  const termDepositMaturitySchedule = Array.from(maturityMap.values()).sort((a, b) =>
    a.monthKey.localeCompare(b.monthKey),
  );

  // Demand deposits: directly from Accounting bank balances (ZERO double counting!)
  const demandDeposits: DemandDepositReferenceRow[] = accountingBankBalances
    .filter((b) => entityFilter === 'ALL' || b.entityId === entityFilter)
    .map((b) => ({
      accountId: b.accountId,
      accountCode: b.accountCode,
      accountName: `${b.bankName} · ${b.accountCode}`,
      bankName: b.bankName,
      entityId: b.entityId,
      balanceVnd: b.closingBalanceAtCutoff,
      reconciled: Boolean(b.openingBalanceDate),
    }));
  const demandDepositTotalBalance = demandDeposits.reduce((s, d) => s + d.balanceVnd, 0);

  const accountSummaries = scopedAccounts.map((acc) => ({
    ...acc,
    computedCashBalance: Math.round(
      acc.openingCashBalance + (accountCashDelta.get(acc.id) ?? 0),
    ),
    txCount: accountTxCount.get(acc.id) ?? 0,
  }));
  const brokerCashBalanceTotal = accountSummaries
    .filter((a) => a.accountType === 'stock_broker')
    .reduce((s, a) => s + a.computedCashBalance, 0);

  return {
    totalMarketValue: Math.round(totalMarketValue),
    valuedPositionCount,
    missingPriceTickers,
    latestPriceDate,
    totalCostBasis: Math.round(totalCostBasis),
    totalUnrealizedPnL: Math.round(totalUnrealizedPnL),
    totalUnrealizedPnLPct,
    totalRealizedPnL: Math.round(totalRealizedPnL),
    totalDividendsReceived: Math.round(totalDividendsReceived),
    totalFeesAndTaxes: Math.round(totalFeesAndTaxes),
    brokerCashBalanceTotal: Math.round(brokerCashBalanceTotal),
    holdings,
    closedTickers,
    pnlContribution,
    treemapNodes,
    sectorAllocation,
    historySeries,
    hasSufficientVnIndexData,
    vnIndexUnavailableReason: hasSufficientVnIndexData
      ? null
      : 'Chưa đủ tối thiểu 2 mốc dữ liệu VN-Index thực tế từ Google Sheets (tab Giá đóng cửa) để so sánh hiệu suất.',
    termDeposits,
    termDepositTotalPrincipal,
    termDepositTotalNav,
    termDepositMaturitySchedule,
    demandDeposits,
    demandDepositTotalBalance,
    legacyOtherAssets,
    legacyOtherAssetsTotalNav,
    accountSummaries,
    validationWarnings,
  };
}

// ============================================================================
// DEMO DATA FOR KNA_Dau_tu (ONLY USED IN DEMO MODE — NEVER MIXED WITH LIVE)
// ============================================================================

export const DEMO_INVESTMENT_ACCOUNTS: InvestmentAccountRecord[] = [
  {
    id: 'inv-acc-ssi-holdings',
    accountCode: 'SSI-003C881920',
    entityId: 'KNA-HOLDINGS',
    brokerOrBank: 'Chứng khoán SSI',
    accountType: 'stock_broker',
    openingCashBalance: 900_000_000,
    status: 'active',
    note: 'Tài khoản đầu tư cổ phiếu tự doanh K Capital (Holdings)',
    updatedAt: '2026-12-10T09:00:00+07:00',
  },
  {
    id: 'inv-acc-tcbs-trading',
    accountCode: 'TCBS-105C442108',
    entityId: 'KNA-TRADING',
    brokerOrBank: 'Chứng khoán TCBS',
    accountType: 'stock_broker',
    openingCashBalance: 450_000_000,
    status: 'active',
    note: 'Tài khoản cổ phiếu thanh khoản KNA Trading',
    updatedAt: '2026-12-10T09:00:00+07:00',
  },
  {
    id: 'inv-acc-tcb-td',
    accountCode: 'TCB-TD-202607',
    entityId: 'KNA-HOLDINGS',
    brokerOrBank: 'Techcombank',
    accountType: 'term_deposit_bank',
    openingCashBalance: 0,
    status: 'active',
    note: 'Tài khoản chứng chỉ tiền gửi có kỳ hạn 6 tháng',
    updatedAt: '2026-12-10T09:00:00+07:00',
  },
];

export const DEMO_STOCK_TRANSACTIONS: StockTransactionRecord[] = [
  {
    id: 'stx-demo-01',
    knaRowId: 'KNA-STK-001',
    entityId: 'KNA-HOLDINGS',
    accountId: 'inv-acc-ssi-holdings',
    date: '2026-07-10',
    type: 'BUY',
    ticker: 'FPT',
    sector: 'Công nghệ thông tin',
    quantity: 2500,
    price: 124_000,
    grossAmount: 310_000_000,
    feeAmount: 465_000,
    taxAmount: 0,
    note: 'Mua đợt 1 FPT nắm giữ trung hạn',
    updatedAt: '2026-07-10T14:30:00+07:00',
  },
  {
    id: 'stx-demo-02',
    knaRowId: 'KNA-STK-002',
    entityId: 'KNA-HOLDINGS',
    accountId: 'inv-acc-ssi-holdings',
    date: '2026-08-05',
    type: 'BUY',
    ticker: 'VCB',
    sector: 'Ngân hàng',
    quantity: 3000,
    price: 89_500,
    grossAmount: 268_500_000,
    feeAmount: 402_750,
    taxAmount: 0,
    note: 'Giải ngân cổ phiếu đầu ngành ngân hàng',
    updatedAt: '2026-08-05T10:15:00+07:00',
  },
  {
    id: 'stx-demo-03',
    knaRowId: 'KNA-STK-003',
    entityId: 'KNA-HOLDINGS',
    accountId: 'inv-acc-ssi-holdings',
    date: '2026-09-12',
    type: 'BUY',
    ticker: 'MWG',
    sector: 'Bán lẻ',
    quantity: 4000,
    price: 62_000,
    grossAmount: 248_000_000,
    feeAmount: 372_000,
    taxAmount: 0,
    note: 'Giải ngân nhóm bán lẻ phục hồi',
    updatedAt: '2026-09-12T11:00:00+07:00',
  },
  {
    id: 'stx-demo-04',
    knaRowId: 'KNA-STK-004',
    entityId: 'KNA-TRADING',
    accountId: 'inv-acc-tcbs-trading',
    date: '2026-09-20',
    type: 'BUY',
    ticker: 'HPG',
    sector: 'Vật liệu cơ bản',
    quantity: 10000,
    price: 26_500,
    grossAmount: 265_000_000,
    feeAmount: 397_500,
    taxAmount: 0,
    note: 'Mua tích lũy HPG',
    updatedAt: '2026-09-20T14:00:00+07:00',
  },
  {
    id: 'stx-demo-05',
    knaRowId: 'KNA-STK-005',
    entityId: 'KNA-TRADING',
    accountId: 'inv-acc-tcbs-trading',
    date: '2026-10-14',
    type: 'BUY',
    ticker: 'REE',
    sector: 'Tiện ích & Năng lượng',
    quantity: 2000,
    price: 66_000,
    grossAmount: 132_000_000,
    feeAmount: 198_000,
    taxAmount: 0,
    note: 'Đầu tư cổ phiếu cổ tức ổn định REE',
    updatedAt: '2026-10-14T10:20:00+07:00',
  },
  {
    id: 'stx-demo-06',
    knaRowId: 'KNA-STK-006',
    entityId: 'KNA-HOLDINGS',
    accountId: 'inv-acc-ssi-holdings',
    date: '2026-11-05',
    type: 'SELL',
    ticker: 'MWG',
    sector: 'Bán lẻ',
    quantity: 1500,
    price: 68_500,
    grossAmount: 102_750_000,
    feeAmount: 154_125,
    taxAmount: 102_750,
    note: 'Chốt lời một phần MWG tăng +10.5%',
    updatedAt: '2026-11-05T14:20:00+07:00',
  },
  {
    id: 'stx-demo-07',
    knaRowId: 'KNA-STK-007',
    entityId: 'KNA-HOLDINGS',
    accountId: 'inv-acc-ssi-holdings',
    date: '2026-11-22',
    type: 'DIVIDEND_CASH',
    ticker: 'FPT',
    sector: 'Công nghệ thông tin',
    quantity: 0,
    price: 0,
    grossAmount: 5_000_000,
    feeAmount: 0,
    taxAmount: 250_000,
    note: 'Tạm ứng cổ tức tiền mặt đợt 1/2026 (2.000đ/CP)',
    updatedAt: '2026-11-22T09:00:00+07:00',
  },
  {
    id: 'stx-demo-08',
    knaRowId: 'KNA-STK-008',
    entityId: 'KNA-TRADING',
    accountId: 'inv-acc-tcbs-trading',
    date: '2026-12-02',
    type: 'DIVIDEND_CASH',
    ticker: 'REE',
    sector: 'Tiện ích & Năng lượng',
    quantity: 0,
    price: 0,
    grossAmount: 2_000_000,
    feeAmount: 0,
    taxAmount: 100_000,
    note: 'Cổ tức tiền mặt REE năm 2026 (1.000đ/CP)',
    updatedAt: '2026-12-02T09:30:00+07:00',
  },
];

export const DEMO_STOCK_CLOSING_PRICES: StockClosingPriceRecord[] = [
  {
    ticker: 'FPT',
    companyName: 'CTCP FPT',
    sector: 'Công nghệ thông tin',
    closePrice: 141_500,
    priceDate: '2026-12-11',
    source: 'google_sheets',
    sourceLabel: 'Google Sheets · Giá đóng cửa',
  },
  {
    ticker: 'VCB',
    companyName: 'Ngân hàng TMCP Ngoại thương VN',
    sector: 'Ngân hàng',
    closePrice: 93_200,
    priceDate: '2026-12-11',
    source: 'google_sheets',
    sourceLabel: 'Google Sheets · Giá đóng cửa',
  },
  {
    ticker: 'MWG',
    companyName: 'CTCP Đầu tư Thế Giới Di Động',
    sector: 'Bán lẻ',
    closePrice: 66_800,
    priceDate: '2026-12-11',
    source: 'google_sheets',
    sourceLabel: 'Google Sheets · Giá đóng cửa',
  },
  {
    ticker: 'HPG',
    companyName: 'CTCP Tập đoàn Hòa Phát',
    sector: 'Vật liệu cơ bản',
    closePrice: 25_800,
    priceDate: '2026-12-11',
    source: 'google_sheets',
    sourceLabel: 'Google Sheets · Giá đóng cửa',
  },
  {
    ticker: 'REE',
    companyName: 'CTCP Cơ Điện Lạnh',
    sector: 'Tiện ích & Năng lượng',
    closePrice: 71_000,
    priceDate: '2026-12-11',
    source: 'google_sheets',
    sourceLabel: 'Google Sheets · Giá đóng cửa',
  },
];

export const DEMO_PORTFOLIO_HISTORY_SNAPSHOTS: PortfolioHistorySnapshot[] = [
  {
    date: '2026-07-31',
    label: 'T07/2026',
    portfolioMarketValue: 318_000_000,
    portfolioCostBasis: 310_465_000,
    vnIndexClose: 1248.5,
  },
  {
    date: '2026-08-31',
    label: 'T08/2026',
    portfolioMarketValue: 594_000_000,
    portfolioCostBasis: 579_367_750,
    vnIndexClose: 1272.1,
  },
  {
    date: '2026-09-30',
    label: 'T09/2026',
    portfolioMarketValue: 1_126_000_000,
    portfolioCostBasis: 1_093_137_250,
    vnIndexClose: 1288.4,
  },
  {
    date: '2026-10-31',
    label: 'T10/2026',
    portfolioMarketValue: 1_268_000_000,
    portfolioCostBasis: 1_225_335_250,
    vnIndexClose: 1276.8,
  },
  {
    date: '2026-11-30',
    label: 'T11/2026',
    portfolioMarketValue: 1_189_500_000,
    portfolioCostBasis: 1_132_195_750,
    vnIndexClose: 1294.2,
  },
  {
    date: '2026-12-11',
    label: 'T12/2026',
    portfolioMarketValue: 1_200_350_000,
    portfolioCostBasis: 1_132_195_750,
    vnIndexClose: 1308.6,
  },
];
