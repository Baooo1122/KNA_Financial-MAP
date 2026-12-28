import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  ChevronDown,
  ChevronUp,
  Edit3,
  ExternalLink,
  Landmark,
  Plus,
  ShieldCheck,
  TrendingUp,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  Treemap,
  XAxis,
  YAxis,
} from 'recharts';
import { DataCompletenessBanner } from '../components/DataCompletenessBanner.tsx';
import { InfoTooltip } from '../components/InfoTooltip.tsx';
import { SheetSyncStatusBadge } from '../components/SheetSyncStatusBadge.tsx';
import {
  Button,
  KNA_CHART_COLORS,
  KNA_CHART_GRID_PROPS,
  KNA_CHART_SERIES_PALETTE,
  KNA_CHART_TOOLTIP_CONTENT_STYLE,
  KNA_CHART_XAXIS_TICK,
  KNA_CHART_YAXIS_TICK,
  ModalDialog,
  PageHeader,
  SegmentedTabs,
} from '../design-system/index.ts';
import { useFinance } from '../context/FinanceContext.tsx';
import { KNA_DEFAULT_DRIVE_FOLDER } from '../domain/demoData.ts';
import { resolveExternalSourceLinkMeta } from '../domain/displayHelpers.ts';
import {
  computeCashBalanceBridge,
  formatDateVN,
  formatVND,
  parseFinancialNumber,
} from '../domain/engine.ts';
import {
  computeStockPortfolioAnalytics,
  KNA_DAU_TU_TAB_NAMES,
  STOCK_TX_TYPE_LABELS,
  type StockClosingPriceRecord,
  type StockTransactionType,
} from '../domain/stockPortfolioEngine.ts';

type InvestmentSubTab =
  | 'overview'
  | 'stock_transactions'
  | 'deposits'
  | 'closing_prices'
  | 'accounts';

interface TreemapTileProps {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  index?: number;
  name?: string;
  weightPct?: number;
  unrealizedPnLPct?: number | null;
}

function StockTreemapTile(props: TreemapTileProps) {
  const {
    x = 0,
    y = 0,
    width = 0,
    height = 0,
    index = 0,
    name = '',
    weightPct = 0,
    unrealizedPnLPct = null,
  } = props;
  if (width <= 6 || height <= 6) return null;
  const fill = KNA_CHART_SERIES_PALETTE[index % KNA_CHART_SERIES_PALETTE.length];
  const showDetails = width >= 72 && height >= 46;
  return (
    <g>
      <rect
        x={x + 1}
        y={y + 1}
        width={Math.max(0, width - 2)}
        height={Math.max(0, height - 2)}
        rx={6}
        fill={fill}
        stroke="#FFFFFF"
        strokeWidth={2}
      />
      {width >= 42 && height >= 26 && (
        <text
          x={x + 10}
          y={y + 20}
          fill="#FFFFFF"
          fontSize={13}
          fontWeight={700}
          fontFamily="JetBrains Mono, monospace"
        >
          {name}
        </text>
      )}
      {showDetails && (
        <>
          <text
            x={x + 10}
            y={y + 37}
            fill="#E0F2FE"
            fontSize={11}
            fontFamily="JetBrains Mono, monospace"
          >
            {weightPct.toFixed(1)}%
            {unrealizedPnLPct !== null
              ? ` · ${unrealizedPnLPct >= 0 ? '+' : ''}${unrealizedPnLPct}%`
              : ''}
          </text>
        </>
      )}
    </g>
  );
}

export default function InvestmentsView() {
  const {
    workspace,
    investments,
    bankAccounts,
    transactions,
    entityFilter,
    currentUser,
    referenceDateISO,
    cutoffDateISO,
    setActiveTab,
    dataIsolation,
    createInvestmentWithSheetSync,
    retryInvestmentSheetWrite,
    stockTransactions,
    stockClosingPrices,
    investmentAccounts,
    portfolioHistorySnapshots,
    addStockTransaction,
    retryStockTransactionSheetWrite,
    upsertStockClosingPrice,
    retryClosingPriceSheetWrite,
    addInvestmentAccount,
    retryInvestmentAccountSheetWrite,
  } = useFinance();

  const [subTab, setSubTab] = useState<InvestmentSubTab>('overview');
  const [retryingKey, setRetryingKey] = useState<string | null>(null);
  const [showLegacyHistory, setShowLegacyHistory] = useState(false);

  // Modal 1: Nhập giao dịch cổ phiếu (Mua / Bán / Cổ tức / Phí-Thuế / Nộp-Rút tiền)
  const [showStockTxModal, setShowStockTxModal] = useState(false);
  const [txDate, setTxDate] = useState(referenceDateISO);
  const [txEntityId, setTxEntityId] = useState(
    entityFilter !== 'ALL' ? entityFilter : workspace.entities[0]?.id ?? 'KNA-HOLDINGS',
  );
  const [txAccountId, setTxAccountId] = useState(
    investmentAccounts.find((a) => a.accountType === 'stock_broker')?.id ?? '',
  );
  const [txType, setTxType] = useState<StockTransactionType>('BUY');
  const [txTicker, setTxTicker] = useState('');
  const [txSector, setTxSector] = useState('');
  const [txQtyStr, setTxQtyStr] = useState('');
  const [txPriceStr, setTxPriceStr] = useState('');
  const [txGrossStr, setTxGrossStr] = useState('');
  const [txFeeStr, setTxFeeStr] = useState('0');
  const [txTaxStr, setTxTaxStr] = useState('0');
  const [txNote, setTxNote] = useState('');
  const [txError, setTxError] = useState<string | null>(null);
  const [txSaving, setTxSaving] = useState(false);

  // Modal 2: Thêm Tiền gửi có kỳ hạn (chỉ cho Tiền gửi có kỳ hạn — tách khỏi tài sản cũ)
  const [showTermDepositModal, setShowTermDepositModal] = useState(false);
  const [tdDate, setTdDate] = useState(referenceDateISO);
  const [tdEntityId, setTdEntityId] = useState(
    entityFilter !== 'ALL' ? entityFilter : workspace.entities[0]?.id ?? 'KNA-HOLDINGS',
  );
  const [tdName, setTdName] = useState('');
  const [tdBank, setTdBank] = useState('');
  const [tdPrincipalStr, setTdPrincipalStr] = useState('');
  const [tdYieldStr, setTdYieldStr] = useState('5.8');
  const [tdMaturityDate, setTdMaturityDate] = useState('');
  const [tdNote, setTdNote] = useState('');
  const [tdError, setTdError] = useState<string | null>(null);
  const [tdSaving, setTdSaving] = useState(false);

  // Modal 3: Cập nhật Giá đóng cửa (ưu tiên Google Sheets, có ngày cập nhật)
  const [editingPrice, setEditingPrice] = useState<StockClosingPriceRecord | null>(null);
  const [priceValStr, setPriceValStr] = useState('');
  const [priceDateStr, setPriceDateStr] = useState(referenceDateISO);
  const [priceCompany, setPriceCompany] = useState('');
  const [priceSector, setPriceSector] = useState('');
  const [priceTicker, setPriceTicker] = useState('');
  const [showPriceModal, setShowPriceModal] = useState(false);
  const [priceError, setPriceError] = useState<string | null>(null);

  // Modal 4: Thêm tài khoản đầu tư (KNA_Dau_tu · Danh mục tài khoản)
  const [showAccountModal, setShowAccountModal] = useState(false);
  const [accCode, setAccCode] = useState('');
  const [accBroker, setAccBroker] = useState('');
  const [accEntityId, setAccEntityId] = useState(
    entityFilter !== 'ALL' ? entityFilter : workspace.entities[0]?.id ?? 'KNA-HOLDINGS',
  );
  const [accType, setAccType] = useState<'stock_broker' | 'term_deposit_bank'>('stock_broker');
  const [accOpeningStr, setAccOpeningStr] = useState('0');
  const [accError, setAccError] = useState<string | null>(null);

  // Số dư tiền ngân hàng kế toán (dùng để tham chiếu Tiền gửi không kỳ hạn — KHÔNG cộng trùng!)
  const cashBridge = useMemo(
    () =>
      computeCashBalanceBridge({
        referenceDateISO: cutoffDateISO,
        openingBalanceDate: workspace.openingBalanceDate,
        openingBalanceAmount: workspace.openingBalanceAmount,
        entityFilter,
        bankAccounts,
        transactions,
      }),
    [
      cutoffDateISO,
      workspace.openingBalanceDate,
      workspace.openingBalanceAmount,
      entityFilter,
      bankAccounts,
      transactions,
    ],
  );

  const portfolio = useMemo(
    () =>
      computeStockPortfolioAnalytics({
        transactions: stockTransactions,
        closingPrices: stockClosingPrices,
        accounts: investmentAccounts,
        investments,
        accountingBankBalances: cashBridge.accountBalances,
        historySnapshots: portfolioHistorySnapshots,
        entityFilter,
      }),
    [
      stockTransactions,
      stockClosingPrices,
      investmentAccounts,
      investments,
      cashBridge.accountBalances,
      portfolioHistorySnapshots,
      entityFilter,
    ],
  );

  const investmentSourceLink = useMemo(
    () =>
      resolveExternalSourceLinkMeta({
        sheetUrl: workspace.liveSheetUrl || workspace.masterSheetUrl,
        tabKey: 'investments',
        tabName: KNA_DAU_TU_TAB_NAMES.stockTransactions,
        tabGids: workspace.sheetTabGids,
        fallbackDriveUrl:
          workspace.driveLinks.investment?.url ||
          workspace.driveLinks.finance.url ||
          KNA_DEFAULT_DRIVE_FOLDER,
        userRole: currentUser.role,
      }),
    [workspace, currentUser.role],
  );

  const scopedStockTxList = useMemo(
    () =>
      stockTransactions
        .filter((t) => entityFilter === 'ALL' || t.entityId === entityFilter)
        .sort((a, b) => b.date.localeCompare(a.date)),
    [stockTransactions, entityFilter],
  );

  const entityShortName = (id: string) =>
    workspace.entities.find((e) => e.id === id)?.shortName || id;

  const openStockTxDialog = (presetType: StockTransactionType = 'BUY') => {
    setTxType(presetType);
    setTxDate(referenceDateISO);
    setTxEntityId(entityFilter !== 'ALL' ? entityFilter : workspace.entities[0]?.id ?? 'KNA-HOLDINGS');
    setTxAccountId(
      investmentAccounts.find((a) => a.accountType === 'stock_broker')?.id ||
        investmentAccounts[0]?.id ||
        '',
    );
    setTxTicker('');
    setTxSector('');
    setTxQtyStr('');
    setTxPriceStr('');
    setTxGrossStr('');
    setTxFeeStr('0');
    setTxTaxStr('0');
    setTxNote('');
    setTxError(null);
    setShowStockTxModal(true);
  };

  const handleSaveStockTx = async (e: React.FormEvent) => {
    e.preventDefault();
    setTxError(null);
    const qty = parseFinancialNumber(txQtyStr || '0') ?? 0;
    const price = parseFinancialNumber(txPriceStr || '0') ?? 0;
    const parsedGross = parseFinancialNumber(txGrossStr || '0') ?? 0;
    const fee = parseFinancialNumber(txFeeStr || '0') ?? 0;
    const tax = parseFinancialNumber(txTaxStr || '0') ?? 0;
    const computedGross =
      txType === 'BUY' || txType === 'SELL' ? qty * price : parsedGross;

    setTxSaving(true);
    try {
      const res = await addStockTransaction({
        entityId: txEntityId,
        accountId: txAccountId,
        date: txDate,
        type: txType,
        ticker: txTicker.trim().toUpperCase(),
        sector: txSector.trim() || undefined,
        quantity: qty,
        price,
        grossAmount: computedGross,
        feeAmount: fee,
        taxAmount: tax,
        note: txNote.trim() || undefined,
      });
      if (!res.ok) {
        setTxError(res.message);
      } else {
        setShowStockTxModal(false);
      }
    } finally {
      setTxSaving(false);
    }
  };

  const handleSaveTermDeposit = async (e: React.FormEvent) => {
    e.preventDefault();
    setTdError(null);
    const principal = parseFinancialNumber(tdPrincipalStr);
    const yieldPct = parseFinancialNumber(tdYieldStr || '0');
    if (!tdName.trim() || !tdBank.trim()) {
      setTdError('Vui lòng nhập tên hợp đồng tiền gửi và ngân hàng.');
      return;
    }
    if (principal === null || principal <= 0) {
      setTdError('Số tiền gốc phải lớn hơn 0.');
      return;
    }
    if (yieldPct === null || yieldPct < 0 || yieldPct > 30) {
      setTdError('Lãi suất năm không hợp lệ.');
      return;
    }
    setTdSaving(true);
    try {
      const res = await createInvestmentWithSheetSync({
        date: tdDate,
        entityId: tdEntityId,
        assetClass: 'term_deposit',
        name: tdName.trim(),
        institution: tdBank.trim(),
        principalAmount: principal,
        expectedYieldPct: yieldPct,
        maturityDate: tdMaturityDate || undefined,
        note: tdNote.trim() || undefined,
      });
      if (!res.ok) {
        setTdError(res.message);
      } else {
        setShowTermDepositModal(false);
        setTdName('');
        setTdBank('');
        setTdPrincipalStr('');
      }
    } finally {
      setTdSaving(false);
    }
  };

  const openPriceDialog = (existing?: StockClosingPriceRecord) => {
    if (existing) {
      setEditingPrice(existing);
      setPriceTicker(existing.ticker);
      setPriceCompany(existing.companyName);
      setPriceSector(existing.sector);
      setPriceValStr(existing.closePrice !== null ? String(existing.closePrice) : '');
      setPriceDateStr(existing.priceDate || referenceDateISO);
    } else {
      setEditingPrice(null);
      setPriceTicker('');
      setPriceCompany('');
      setPriceSector('');
      setPriceValStr('');
      setPriceDateStr(referenceDateISO);
    }
    setPriceError(null);
    setShowPriceModal(true);
  };

  const handleSaveClosingPrice = async (e: React.FormEvent) => {
    e.preventDefault();
    setPriceError(null);
    const parsedPrice = priceValStr.trim() ? parseFinancialNumber(priceValStr) : null;
    if (priceValStr.trim() && (parsedPrice === null || parsedPrice <= 0)) {
      setPriceError('Giá đóng cửa phải lớn hơn 0 (hoặc để trống nếu chưa có giá).');
      return;
    }
    const res = await upsertStockClosingPrice({
      ticker: priceTicker.trim().toUpperCase(),
      companyName: priceCompany.trim() || priceTicker.trim().toUpperCase(),
      sector: priceSector.trim() || 'Chưa phân ngành',
      closePrice: parsedPrice,
      priceDate: priceDateStr || referenceDateISO,
      source: 'google_sheets',
      sourceLabel: 'Google Sheets · Giá đóng cửa',
    });
    if (!res.ok) {
      setPriceError(res.message);
    } else {
      setShowPriceModal(false);
    }
  };

  const handleSaveAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    setAccError(null);
    const opening = parseFinancialNumber(accOpeningStr || '0') ?? 0;
    const res = await addInvestmentAccount({
      accountCode: accCode,
      brokerOrBank: accBroker,
      entityId: accEntityId,
      accountType: accType,
      openingCashBalance: opening,
      status: 'active',
    });
    if (!res.ok) {
      setAccError(res.message);
    } else {
      setShowAccountModal(false);
      setAccCode('');
      setAccBroker('');
      setAccOpeningStr('0');
    }
  };

  const needsTicker =
    txType === 'BUY' ||
    txType === 'SELL' ||
    txType === 'DIVIDEND_CASH' ||
    txType === 'DIVIDEND_STOCK';
  const needsQtyPrice = txType === 'BUY' || txType === 'SELL';
  const needsGrossInput =
    txType === 'DIVIDEND_CASH' ||
    txType === 'CASH_DEPOSIT' ||
    txType === 'CASH_WITHDRAW' ||
    txType === 'FEE_TAX';

  return (
    <div className="space-y-5 pb-10">
      <PageHeader
        title="Đầu tư tài chính"
        meta={
          <span className="text-sm text-[#475569]">
            Trọng tâm Cổ phiếu, Tiền gửi có kỳ hạn &amp; Không kỳ hạn · Nguồn KNA_Dau_tu (4 tab)
          </span>
        }
        actions={
          <>
            {investmentSourceLink.url ? (
              <a
                href={investmentSourceLink.url}
                target="_blank"
                rel="noopener noreferrer"
                className="h-9 inline-flex items-center gap-1.5 px-3.5 text-sm font-medium rounded-lg border border-[#DCE2F2] bg-white text-[#232B78] hover:bg-[#F7F9FC] whitespace-nowrap shrink-0"
              >
                Mở KNA_Dau_tu
                <ExternalLink className="w-3.5 h-3.5 text-[#1577AA]" />
              </a>
            ) : (
              <Button variant="secondary" size="md" onClick={() => setActiveTab('admin')}>
                Cấu hình nguồn Sheets
              </Button>
            )}
            {dataIsolation.canWriteInvestments && (
              <Button
                variant="primary"
                size="md"
                leftIcon={<Plus className="w-4 h-4" />}
                onClick={() => openStockTxDialog('BUY')}
              >
                Nhập giao dịch cổ phiếu
              </Button>
            )}
          </>
        }
      />

      <DataCompletenessBanner focusTabKey="investments" focusCollection="investments" compact />

      {/* Nguyên tắc tách bạch NAV cổ phiếu & Tiền gửi không kỳ hạn */}
      <section className="rounded-xl border border-[#232B78]/20 bg-[#F7F9FC] px-4 py-3 text-sm flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-start gap-2.5 text-[#232B78]">
          <ShieldCheck className="w-4 h-4 text-[#1577AA] shrink-0 mt-1" />
          <p className="leading-relaxed">
            <strong>Tách bạch thanh khoản:</strong> NAV cổ phiếu (
            <span className="font-mono tabular-nums font-semibold">
              {formatVND(portfolio.totalMarketValue, true)}
            </span>
            ) <strong>không tính vào Tiền khả dụng</strong>. Tiền gửi không kỳ hạn đọc trực tiếp từ sổ ngân hàng kế toán (
            <span className="font-mono tabular-nums font-semibold">
              {formatVND(portfolio.demandDepositTotalBalance, true)}
            </span>
            ) và <strong>không cộng trùng</strong>.
          </p>
        </div>
        {portfolio.latestPriceDate && (
          <span className="text-xs text-[#475569] font-mono whitespace-nowrap">
            Giá đóng cửa cập nhật: {formatDateVN(portfolio.latestPriceDate)}
          </span>
        )}
      </section>

      {/* Cảnh báo mã thiếu giá đóng cửa — tuyệt đối không bịa giá */}
      {portfolio.missingPriceTickers.length > 0 && (
        <section className="rounded-xl border border-[#F59E0B]/50 bg-[#FFFBEB] px-4 py-3 text-sm text-[#92400E] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-[#D97706] shrink-0 mt-0.5" />
            <span>
              Chưa có giá đóng cửa thực tế cho{' '}
              <strong className="font-mono">{portfolio.missingPriceTickers.join(', ')}</strong>. Hệ thống không tự tạo giá giả — vui lòng cập nhật tại tab{' '}
              <strong>Giá đóng cửa</strong>.
            </span>
          </div>
          <Button variant="secondary" size="sm" onClick={() => setSubTab('closing_prices')}>
            Cập nhật giá đóng cửa
          </Button>
        </section>
      )}

      {/* 5 KPI CỐT LÕI DANH MỤC CỔ PHIẾU (SECTION 11) */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3.5">
        <div className="bg-white rounded-xl border border-[#DCE2F2] p-4 space-y-1">
          <div className="flex items-center gap-1 text-xs font-medium text-[#475569]">
            <span>Giá trị thị trường (NAV)</span>
            <InfoTooltip
              label="Giải thích NAV cổ phiếu"
              title="Giá trị thị trường danh mục cổ phiếu"
              content="Tính theo giá đóng cửa thực tế từ Google Sheets (tab Giá đóng cửa). Không cộng vào Tiền khả dụng."
            />
          </div>
          <p className="text-xl font-bold font-mono tabular-nums text-[#232B78]">
            {formatVND(portfolio.totalMarketValue, true)}
          </p>
          <p className="text-xs text-[#64748B]">
            {portfolio.valuedPositionCount}/{portfolio.holdings.length} mã đã có giá đóng cửa
          </p>
        </div>

        <div className="bg-white rounded-xl border border-[#DCE2F2] p-4 space-y-1">
          <span className="text-xs font-medium text-[#475569]">Tổng giá vốn nắm giữ</span>
          <p className="text-xl font-bold font-mono tabular-nums text-[#232B78]">
            {formatVND(portfolio.totalCostBasis, true)}
          </p>
          <p className="text-xs text-[#64748B]">Bình quân gia quyền (gồm phí mua)</p>
        </div>

        <div className="bg-white rounded-xl border border-[#DCE2F2] p-4 space-y-1">
          <span className="text-xs font-medium text-[#475569]">Lãi / Lỗ chưa chốt</span>
          <p
            className={`text-xl font-bold font-mono tabular-nums ${
              portfolio.totalUnrealizedPnL >= 0 ? 'text-[#15803D]' : 'text-[#DC2626]'
            }`}
          >
            {portfolio.totalUnrealizedPnL >= 0 ? '+' : ''}
            {formatVND(portfolio.totalUnrealizedPnL, true)}
          </p>
          <p className="text-xs font-mono tabular-nums text-[#475569]">
            {portfolio.totalUnrealizedPnLPct !== null
              ? `${portfolio.totalUnrealizedPnLPct >= 0 ? '+' : ''}${portfolio.totalUnrealizedPnLPct}% so với giá vốn`
              : 'Chưa đủ giá đóng cửa'}
          </p>
        </div>

        <div className="bg-white rounded-xl border border-[#DCE2F2] p-4 space-y-1">
          <span className="text-xs font-medium text-[#475569]">Lãi / Lỗ đã chốt</span>
          <p
            className={`text-xl font-bold font-mono tabular-nums ${
              portfolio.totalRealizedPnL >= 0 ? 'text-[#1577AA]' : 'text-[#DC2626]'
            }`}
          >
            {portfolio.totalRealizedPnL >= 0 ? '+' : ''}
            {formatVND(portfolio.totalRealizedPnL, true)}
          </p>
          <p className="text-xs text-[#64748B]">Sau phí giao dịch &amp; thuế bán</p>
        </div>

        <div className="bg-white rounded-xl border border-[#DCE2F2] p-4 space-y-1">
          <span className="text-xs font-medium text-[#475569]">Cổ tức thực nhận</span>
          <p className="text-xl font-bold font-mono tabular-nums text-[#15803D]">
            {formatVND(portfolio.totalDividendsReceived, true)}
          </p>
          <p className="text-xs text-[#64748B]">Tiền mặt đã trừ thuế cổ tức 5%</p>
        </div>
      </section>

      {/* THANH TAB CON THEO CẤU TRÚC 4 TAB KNA_Dau_tu */}
      <div className="overflow-x-auto pb-1">
        <SegmentedTabs
          ariaLabel="Chuyển mục trong Đầu tư tài chính"
          value={subTab}
          onChange={setSubTab}
          items={[
            { id: 'overview', label: 'Tổng quan & Biểu đồ' },
            {
              id: 'stock_transactions',
              label: `${KNA_DAU_TU_TAB_NAMES.stockTransactions} (${scopedStockTxList.length})`,
            },
            {
              id: 'deposits',
              label: `${KNA_DAU_TU_TAB_NAMES.termDeposits} (${portfolio.termDeposits.length})`,
            },
            {
              id: 'closing_prices',
              label: `${KNA_DAU_TU_TAB_NAMES.closingPrices} (${stockClosingPrices.length})`,
            },
            {
              id: 'accounts',
              label: `${KNA_DAU_TU_TAB_NAMES.investmentAccounts} (${portfolio.accountSummaries.length})`,
            },
          ]}
        />
      </div>

      {/* ==================================================================== */}
      {/* TAB 1: TỔNG QUAN & 6 BIỂU ĐỒ CHUYÊN SÂU CỔ PHIẾU + TIỀN GỬI          */}
      {/* ==================================================================== */}
      {subTab === 'overview' && (
        <div className="space-y-5">
          {/* Hàng biểu đồ 1: Biến động NAV vs Giá vốn + Hiệu suất so VN-Index */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <article className="bg-white rounded-xl border border-[#DCE2F2] p-5 space-y-3">
              <div>
                <h2 className="text-base font-semibold text-[#232B78]">
                  Biến động giá trị danh mục và giá vốn
                </h2>
                <p className="text-xs text-[#475569] mt-0.5">
                  Theo dõi giá trị thị trường cổ phiếu so với tổng giá vốn giải ngân theo các mốc thực tế.
                </p>
              </div>
              {portfolio.historySeries.length < 2 ? (
                <div className="h-[240px] flex items-center justify-center text-sm text-[#64748B] text-center px-4 bg-[#F7F9FC] rounded-lg">
                  Chưa đủ tối thiểu 2 mốc lịch sử giá đóng cửa thực tế. Hệ thống không tự sinh dữ liệu lịch sử giả.
                </div>
              ) : (
                <div className="h-[240px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={portfolio.historySeries} margin={{ top: 8, right: 12, left: 4, bottom: 4 }}>
                      <CartesianGrid {...KNA_CHART_GRID_PROPS} />
                      <XAxis dataKey="label" tick={KNA_CHART_XAXIS_TICK} axisLine={{ stroke: '#DCE2F2' }} tickLine={false} />
                      <YAxis
                        tick={KNA_CHART_YAXIS_TICK}
                        axisLine={false}
                        tickLine={false}
                        tickFormatter={(v: number) => formatVND(v, true)}
                        width={76}
                      />
                      <Tooltip
                        formatter={(val: unknown, name: unknown) => [formatVND(Number(val) || 0), String(name)]}
                        contentStyle={KNA_CHART_TOOLTIP_CONTENT_STYLE}
                      />
                      <Legend wrapperStyle={{ fontSize: 12 }} />
                      <Line
                        type="monotone"
                        dataKey="marketValue"
                        name="Giá trị thị trường"
                        stroke={KNA_CHART_COLORS.inflowDeep}
                        strokeWidth={2.5}
                        dot={{ r: 3.5 }}
                      />
                      <Line
                        type="monotone"
                        dataKey="costBasis"
                        name="Tổng giá vốn"
                        stroke={KNA_CHART_COLORS.balance}
                        strokeWidth={2}
                        strokeDasharray="5 4"
                        dot={{ r: 3 }}
                      />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              )}
            </article>

            <article className="bg-white rounded-xl border border-[#DCE2F2] p-5 space-y-3">
              <div>
                <h2 className="text-base font-semibold text-[#232B78]">
                  Hiệu suất danh mục so với VN-Index
                </h2>
                <p className="text-xs text-[#475569] mt-0.5">
                  Chỉ hiển thị khi có đủ dữ liệu VN-Index thực tế từ tab Giá đóng cửa.
                </p>
              </div>
              {!portfolio.hasSufficientVnIndexData ? (
                <div className="h-[240px] flex items-center justify-center text-sm text-[#64748B] text-center px-6 bg-[#F7F9FC] rounded-lg">
                  {portfolio.vnIndexUnavailableReason}
                </div>
              ) : (
                <div className="h-[240px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={portfolio.historySeries} margin={{ top: 8, right: 12, left: 4, bottom: 4 }}>
                      <CartesianGrid {...KNA_CHART_GRID_PROPS} />
                      <XAxis dataKey="label" tick={KNA_CHART_XAXIS_TICK} axisLine={{ stroke: '#DCE2F2' }} tickLine={false} />
                      <YAxis
                        tick={KNA_CHART_YAXIS_TICK}
                        axisLine={false}
                        tickLine={false}
                        tickFormatter={(v: number) => `${v}%`}
                        width={52}
                      />
                      <Tooltip
                        formatter={(val: unknown, name: unknown) => [`${Number(val).toFixed(1)}%`, String(name)]}
                        contentStyle={KNA_CHART_TOOLTIP_CONTENT_STYLE}
                      />
                      <Legend wrapperStyle={{ fontSize: 12 }} />
                      <ReferenceLine y={0} stroke="#CBD5E1" />
                      <Line
                        type="monotone"
                        dataKey="portfolioReturnPct"
                        name="Danh mục KNA (%)"
                        stroke={KNA_CHART_COLORS.inflowDeep}
                        strokeWidth={2.5}
                        dot={{ r: 3.5 }}
                      />
                      <Line
                        type="monotone"
                        dataKey="vnIndexReturnPct"
                        name="VN-Index (%)"
                        stroke={KNA_CHART_COLORS.accent}
                        strokeWidth={2}
                        dot={{ r: 3 }}
                      />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              )}
            </article>
          </div>

          {/* Hàng biểu đồ 2: Đóng góp lãi/lỗ từng mã + Treemap tỷ trọng cổ phiếu */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <article className="bg-white rounded-xl border border-[#DCE2F2] p-5 space-y-3">
              <div>
                <h2 className="text-base font-semibold text-[#232B78]">
                  Đóng góp lãi / lỗ từng mã cổ phiếu
                </h2>
                <p className="text-xs text-[#475569] mt-0.5">
                  Tổng hợp lãi/lỗ chưa chốt, đã chốt và cổ tức tiền mặt của từng mã.
                </p>
              </div>
              {portfolio.pnlContribution.length === 0 ? (
                <div className="h-[240px] flex items-center justify-center text-sm text-[#64748B] bg-[#F7F9FC] rounded-lg">
                  Chưa có giao dịch cổ phiếu nào trong phạm vi đang lọc.
                </div>
              ) : (
                <div className="h-[240px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={portfolio.pnlContribution.slice(0, 8)}
                      layout="vertical"
                      margin={{ top: 4, right: 16, left: 8, bottom: 4 }}
                    >
                      <CartesianGrid {...KNA_CHART_GRID_PROPS} />
                      <XAxis
                        type="number"
                        tick={KNA_CHART_XAXIS_TICK}
                        tickFormatter={(v: number) => formatVND(v, true)}
                        axisLine={{ stroke: '#DCE2F2' }}
                        tickLine={false}
                      />
                      <YAxis
                        type="category"
                        dataKey="ticker"
                        width={68}
                        tick={KNA_CHART_YAXIS_TICK}
                        axisLine={false}
                        tickLine={false}
                      />
                      <Tooltip
                        formatter={(val: unknown) => [formatVND(Number(val) || 0), 'Tổng lãi / lỗ']}
                        contentStyle={KNA_CHART_TOOLTIP_CONTENT_STYLE}
                      />
                      <ReferenceLine x={0} stroke="#94A3B8" />
                      <Bar dataKey="totalPnL" name="Tổng đóng góp P&L" radius={[4, 4, 4, 4]} barSize={18}>
                        {portfolio.pnlContribution.slice(0, 8).map((row) => (
                          <Cell key={row.ticker} fill={row.totalPnL >= 0 ? '#15803D' : '#DC2626'} />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </article>

            <article className="bg-white rounded-xl border border-[#DCE2F2] p-5 space-y-3">
              <div>
                <h2 className="text-base font-semibold text-[#232B78]">
                  Treemap tỷ trọng cổ phiếu
                </h2>
                <p className="text-xs text-[#475569] mt-0.5">
                  Diện tích ô tương ứng tỷ trọng giá trị thị trường của từng mã trong danh mục cổ phiếu.
                </p>
              </div>
              {portfolio.treemapNodes.length === 0 ? (
                <div className="h-[240px] flex items-center justify-center text-sm text-[#64748B] bg-[#F7F9FC] rounded-lg">
                  Chưa có cổ phiếu đang nắm giữ.
                </div>
              ) : (
                <div className="h-[240px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <Treemap
                      data={portfolio.treemapNodes}
                      dataKey="size"
                      aspectRatio={4 / 3}
                      stroke="#FFFFFF"
                      content={<StockTreemapTile />}
                    >
                      <Tooltip
                        formatter={(val: unknown, _name: unknown, item) => [
                          `${formatVND(Number(val) || 0)} (${item?.payload?.weightPct ?? 0}%)`,
                          String(item?.payload?.name || ''),
                        ]}
                        contentStyle={KNA_CHART_TOOLTIP_CONTENT_STYLE}
                      />
                    </Treemap>
                  </ResponsiveContainer>
                </div>
              )}
            </article>
          </div>

          {/* Hàng biểu đồ 3: Cơ cấu ngành + Lịch đáo hạn tiền gửi có kỳ hạn */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <article className="bg-white rounded-xl border border-[#DCE2F2] p-5 space-y-3">
              <div>
                <h2 className="text-base font-semibold text-[#232B78]">Cơ cấu ngành cổ phiếu</h2>
                <p className="text-xs text-[#475569] mt-0.5">
                  Phân bổ vốn theo nhóm ngành để kiểm soát mức độ tập trung danh mục.
                </p>
              </div>
              {portfolio.sectorAllocation.length === 0 ? (
                <div className="h-[220px] flex items-center justify-center text-sm text-[#64748B] bg-[#F7F9FC] rounded-lg">
                  Chưa có dữ liệu phân ngành.
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-center">
                  <div className="h-[210px] w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie
                          data={portfolio.sectorAllocation}
                          dataKey="marketValue"
                          nameKey="sector"
                          innerRadius={48}
                          outerRadius={78}
                          paddingAngle={2}
                        >
                          {portfolio.sectorAllocation.map((row, idx) => (
                            <Cell
                              key={row.sector}
                              fill={KNA_CHART_SERIES_PALETTE[idx % KNA_CHART_SERIES_PALETTE.length]}
                            />
                          ))}
                        </Pie>
                        <Tooltip
                          formatter={(val: unknown) => formatVND(Number(val) || 0)}
                          contentStyle={KNA_CHART_TOOLTIP_CONTENT_STYLE}
                        />
                      </PieChart>
                    </ResponsiveContainer>
                  </div>
                  <div className="space-y-2.5 text-sm">
                    {portfolio.sectorAllocation.map((row, idx) => (
                      <div key={row.sector} className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-2 text-[#111827] truncate">
                          <span
                            className="w-2.5 h-2.5 rounded-sm shrink-0"
                            style={{
                              backgroundColor:
                                KNA_CHART_SERIES_PALETTE[idx % KNA_CHART_SERIES_PALETTE.length],
                            }}
                          />
                          <span className="truncate">{row.sector}</span>
                        </span>
                        <span className="font-mono tabular-nums font-semibold text-[#232B78] shrink-0">
                          {row.sharePct}%
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </article>

            <article className="bg-white rounded-xl border border-[#DCE2F2] p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-semibold text-[#232B78]">
                    Lịch đáo hạn tiền gửi có kỳ hạn
                  </h2>
                  <p className="text-xs text-[#475569] mt-0.5">
                    Tổng gốc tiền gửi có kỳ hạn:{' '}
                    <strong className="font-mono text-[#232B78]">
                      {formatVND(portfolio.termDepositTotalPrincipal, true)}
                    </strong>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setSubTab('deposits')}
                  className="text-xs font-medium text-[#1577AA] hover:text-[#232B78] whitespace-nowrap cursor-pointer"
                >
                  Chi tiết tiền gửi
                </button>
              </div>
              {portfolio.termDepositMaturitySchedule.length === 0 ? (
                <div className="h-[210px] flex items-center justify-center text-sm text-[#64748B] bg-[#F7F9FC] rounded-lg">
                  Chưa có khoản tiền gửi có kỳ hạn nào đang hiệu lực.
                </div>
              ) : (
                <div className="h-[210px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={portfolio.termDepositMaturitySchedule}
                      margin={{ top: 8, right: 12, left: 4, bottom: 4 }}
                    >
                      <CartesianGrid {...KNA_CHART_GRID_PROPS} />
                      <XAxis dataKey="label" tick={KNA_CHART_XAXIS_TICK} axisLine={{ stroke: '#DCE2F2' }} tickLine={false} />
                      <YAxis
                        tick={KNA_CHART_YAXIS_TICK}
                        axisLine={false}
                        tickLine={false}
                        tickFormatter={(v: number) => formatVND(v, true)}
                        width={76}
                      />
                      <Tooltip
                        formatter={(val: unknown) => [formatVND(Number(val) || 0), 'Gốc đáo hạn']}
                        contentStyle={KNA_CHART_TOOLTIP_CONTENT_STYLE}
                      />
                      <Bar
                        dataKey="principalAmount"
                        name="Gốc đáo hạn"
                        fill={KNA_CHART_COLORS.balance}
                        radius={[4, 4, 0, 0]}
                        maxBarSize={48}
                      />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </article>
          </div>

          {/* Bảng danh mục cổ phiếu đang nắm giữ */}
          <section className="bg-white rounded-xl border border-[#DCE2F2] overflow-hidden">
            <div className="px-5 py-4 border-b border-[#E6EBF7] flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-[#232B78] flex items-center gap-2">
                <TrendingUp className="w-4 h-4 text-[#1577AA]" />
                Danh mục cổ phiếu đang nắm giữ ({portfolio.holdings.length} mã)
              </h2>
              <span className="text-xs text-[#475569]">
                Tiền mặt tại TK chứng khoán:{' '}
                <strong className="font-mono text-[#232B78]">
                  {formatVND(portfolio.brokerCashBalanceTotal, true)}
                </strong>
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm border-collapse">
                <thead>
                  <tr className="border-b border-[#DCE2F2] bg-[#F7F9FC] text-[#232B78] text-xs">
                    <th className="text-left py-2.5 px-3 font-semibold">Mã CP</th>
                    <th className="text-left py-2.5 px-3 font-semibold">Ngành</th>
                    <th className="text-right py-2.5 px-3 font-semibold">KL nắm giữ</th>
                    <th className="text-right py-2.5 px-3 font-semibold">Giá vốn BQ</th>
                    <th className="text-right py-2.5 px-3 font-semibold">Giá đóng cửa</th>
                    <th className="text-right py-2.5 px-3 font-semibold">Giá trị thị trường</th>
                    <th className="text-right py-2.5 px-3 font-semibold">Lãi / Lỗ chưa chốt</th>
                    <th className="text-right py-2.5 px-3 font-semibold">Tỷ trọng</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EEF1F9]">
                  {portfolio.holdings.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-6 text-center text-[#64748B]">
                        Chưa có cổ phiếu đang nắm giữ trong phạm vi pháp nhân này.
                      </td>
                    </tr>
                  ) : (
                    portfolio.holdings.map((h) => (
                      <tr key={h.ticker} className="hover:bg-[#F7F9FC]">
                        <td className="py-2.5 px-3">
                          <div className="font-mono font-bold text-[#232B78]">{h.ticker}</div>
                          <div className="text-xs text-[#64748B] truncate max-w-[180px]">
                            {h.companyName}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-[#475569]">{h.sector}</td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                          {h.quantity.toLocaleString('vi-VN')}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#475569]">
                          {h.avgCostPerShare.toLocaleString('vi-VN')}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                          {h.closePrice !== null ? (
                            <div>
                              <div className="font-medium text-[#111827]">
                                {h.closePrice.toLocaleString('vi-VN')}
                              </div>
                              <div className="text-xs text-[#64748B]">{formatDateVN(h.priceDate)}</div>
                            </div>
                          ) : (
                            <span className="text-xs text-[#9A4A10] font-sans">Thiếu giá</span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-[#232B78]">
                          {h.marketValue !== null ? formatVND(h.marketValue, true) : 'Thiếu giá'}
                        </td>
                        <td
                          className={`py-2.5 px-3 text-right font-mono tabular-nums font-semibold ${
                            h.unrealizedPnL === null
                              ? 'text-[#64748B]'
                              : h.unrealizedPnL >= 0
                                ? 'text-[#15803D]'
                                : 'text-[#DC2626]'
                          }`}
                        >
                          {h.unrealizedPnL !== null ? (
                            <>
                              {h.unrealizedPnL >= 0 ? '+' : ''}
                              {formatVND(h.unrealizedPnL, true)}
                              {h.unrealizedPnLPct !== null && (
                                <span className="block text-xs font-normal">
                                  ({h.unrealizedPnLPct >= 0 ? '+' : ''}
                                  {h.unrealizedPnLPct}%)
                                </span>
                              )}
                            </>
                          ) : (
                            '—'
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#232B78]">
                          {h.weightPct.toFixed(1)}%
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {/* ==================================================================== */}
      {/* TAB 2: GIAO DỊCH CỔ PHIẾU (KNA_Dau_tu · Tab 1)                        */}
      {/* ==================================================================== */}
      {subTab === 'stock_transactions' && (
        <section className="bg-white rounded-xl border border-[#DCE2F2] overflow-hidden">
          <div className="px-5 py-4 border-b border-[#E6EBF7] flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-[#232B78]">
                Sổ {KNA_DAU_TU_TAB_NAMES.stockTransactions}
              </h2>
              <p className="text-xs text-[#475569] mt-0.5">
                Hỗ trợ đầy đủ: Mua, Bán, Cổ tức tiền mặt/cổ phiếu, Phí/Thuế và Nộp/Rút tiền tài khoản chứng khoán.
              </p>
            </div>
            {dataIsolation.canWriteInvestments && (
              <div className="flex flex-wrap items-center gap-2">
                <Button variant="secondary" size="sm" onClick={() => openStockTxDialog('DIVIDEND_CASH')}>
                  Ghi cổ tức
                </Button>
                <Button variant="primary" size="sm" leftIcon={<Plus className="w-3.5 h-3.5" />} onClick={() => openStockTxDialog('BUY')}>
                  Thêm giao dịch
                </Button>
              </div>
            )}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm border-collapse">
              <thead>
                <tr className="border-b border-[#DCE2F2] bg-[#F7F9FC] text-[#232B78] text-xs">
                  <th className="text-left py-2.5 px-3 font-semibold">Ngày</th>
                  <th className="text-left py-2.5 px-3 font-semibold">Loại nghiệp vụ</th>
                  <th className="text-left py-2.5 px-3 font-semibold">Mã CP</th>
                  <th className="text-left py-2.5 px-3 font-semibold">Pháp nhân</th>
                  <th className="text-right py-2.5 px-3 font-semibold">Số lượng</th>
                  <th className="text-right py-2.5 px-3 font-semibold">Đơn giá</th>
                  <th className="text-right py-2.5 px-3 font-semibold">Giá trị gộp</th>
                  <th className="text-right py-2.5 px-3 font-semibold">Phí &amp; Thuế</th>
                  <th className="text-left py-2.5 px-3 font-semibold">Ghi chú</th>
                  <th className="text-left py-2.5 px-3 font-semibold">Đồng bộ sổ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EEF1F9]">
                {scopedStockTxList.length === 0 ? (
                  <tr>
                    <td colSpan={10} className="py-6 text-center text-[#64748B]">
                      Chưa có giao dịch cổ phiếu nào.
                    </td>
                  </tr>
                ) : (
                  scopedStockTxList.map((tx) => (
                    <tr key={tx.id} className="hover:bg-[#F7F9FC]">
                      <td className="py-2.5 px-3 font-mono text-xs text-[#475569]">
                        {formatDateVN(tx.date)}
                      </td>
                      <td className="py-2.5 px-3 font-medium text-[#232B78]">
                        {STOCK_TX_TYPE_LABELS[tx.type]}
                      </td>
                      <td className="py-2.5 px-3 font-mono font-semibold text-[#111827]">
                        {tx.ticker || '—'}
                      </td>
                      <td className="py-2.5 px-3 text-[#475569]">{entityShortName(tx.entityId)}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                        {tx.quantity > 0 ? tx.quantity.toLocaleString('vi-VN') : '—'}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#475569]">
                        {tx.price > 0 ? tx.price.toLocaleString('vi-VN') : '—'}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-[#232B78]">
                        {formatVND(tx.grossAmount)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#9A4A10]">
                        {formatVND(tx.feeAmount + tx.taxAmount)}
                      </td>
                      <td className="py-2.5 px-3 text-xs text-[#475569] max-w-[200px] truncate">
                        {tx.note || '—'}
                      </td>
                      <td className="py-2.5 px-3">
                        <SheetSyncStatusBadge
                          status={tx.sheetWriteStatus}
                          updatedRange={tx.sheetUpdatedRange}
                          errorMessage={tx.sheetWriteError}
                          sandboxMode={tx.sheetSandboxMode}
                          readbackVerified={tx.sheetReadbackVerified}
                          retryLocked={tx.sheetRetryLocked}
                          attempts={tx.sheetWriteAttempts}
                          retrying={retryingKey === `stk-${tx.id}`}
                          onRetry={
                            !tx.sheetRetryLocked &&
                            (tx.sheetWriteStatus === 'write_error' ||
                              tx.sheetWriteStatus === 'pending_sync' ||
                              tx.sheetWriteStatus === 'saved_local')
                              ? async () => {
                                  setRetryingKey(`stk-${tx.id}`);
                                  try {
                                    await retryStockTransactionSheetWrite(tx.id);
                                  } finally {
                                    setRetryingKey(null);
                                  }
                                }
                              : undefined
                          }
                        />
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* ==================================================================== */}
      {/* TAB 3: TIỀN GỬI CÓ KỲ HẠN & KHÔNG KỲ HẠN (KNA_Dau_tu · Tab 2)        */}
      {/* ==================================================================== */}
      {subTab === 'deposits' && (
        <div className="space-y-5">
          {/* Tiền gửi có kỳ hạn */}
          <section className="bg-white rounded-xl border border-[#DCE2F2] overflow-hidden">
            <div className="px-5 py-4 border-b border-[#E6EBF7] flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-[#232B78] flex items-center gap-2">
                  <Landmark className="w-4 h-4 text-[#1577AA]" />
                  Tiền gửi có kỳ hạn ({portfolio.termDeposits.length} hợp đồng)
                </h2>
                <p className="text-xs text-[#475569] mt-0.5">
                  Tổng gốc: <strong className="font-mono text-[#232B78]">{formatVND(portfolio.termDepositTotalPrincipal)}</strong> · Giá trị hiện tại:{' '}
                  <strong className="font-mono text-[#1577AA]">{formatVND(portfolio.termDepositTotalNav)}</strong>
                </p>
              </div>
              {dataIsolation.canWriteInvestments && (
                <Button
                  variant="primary"
                  size="sm"
                  leftIcon={<Plus className="w-3.5 h-3.5" />}
                  onClick={() => {
                    setTdError(null);
                    setShowTermDepositModal(true);
                  }}
                >
                  Thêm tiền gửi có kỳ hạn
                </Button>
              )}
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm border-collapse">
                <thead>
                  <tr className="border-b border-[#DCE2F2] bg-[#F7F9FC] text-[#232B78] text-xs">
                    <th className="text-left py-2.5 px-3 font-semibold">Hợp đồng tiền gửi</th>
                    <th className="text-left py-2.5 px-3 font-semibold">Ngân hàng</th>
                    <th className="text-left py-2.5 px-3 font-semibold">Pháp nhân</th>
                    <th className="text-right py-2.5 px-3 font-semibold">Tiền gốc</th>
                    <th className="text-right py-2.5 px-3 font-semibold">Lãi suất</th>
                    <th className="text-left py-2.5 px-3 font-semibold">Ngày đáo hạn</th>
                    <th className="text-left py-2.5 px-3 font-semibold">Phương án</th>
                    <th className="text-left py-2.5 px-3 font-semibold">Đồng bộ sổ</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EEF1F9]">
                  {portfolio.termDeposits.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-6 text-center text-[#64748B]">
                        Chưa có khoản tiền gửi có kỳ hạn nào.
                      </td>
                    </tr>
                  ) : (
                    portfolio.termDeposits.map((td) => (
                      <tr key={td.id} className="hover:bg-[#F7F9FC]">
                        <td className="py-2.5 px-3 font-medium text-[#111827]">{td.name}</td>
                        <td className="py-2.5 px-3 text-[#475569]">{td.institution}</td>
                        <td className="py-2.5 px-3 text-[#475569]">{entityShortName(td.entityId)}</td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-[#232B78]">
                          {formatVND(td.principalAmount)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#1577AA]">
                          {td.expectedYieldPct}%/năm
                        </td>
                        <td className="py-2.5 px-3 font-mono text-xs text-[#475569]">
                          {td.maturityDate ? formatDateVN(td.maturityDate) : '—'}
                        </td>
                        <td className="py-2.5 px-3 text-xs text-[#475569]">
                          {td.maturityAction === 'withdraw' ? 'Rút về tiền mặt' : 'Tái tục gốc'}
                        </td>
                        <td className="py-2.5 px-3">
                          <SheetSyncStatusBadge
                            status={td.sheetWriteStatus}
                            updatedRange={td.sheetUpdatedRange}
                            errorMessage={td.sheetWriteError}
                            sandboxMode={td.sheetSandboxMode}
                            readbackVerified={td.sheetReadbackVerified}
                            retryLocked={td.sheetRetryLocked}
                            attempts={td.sheetWriteAttempts}
                            retrying={retryingKey === `td-${td.id}`}
                            onRetry={
                              !td.sheetRetryLocked &&
                              (td.sheetWriteStatus === 'write_error' ||
                                td.sheetWriteStatus === 'pending_sync' ||
                                td.sheetWriteStatus === 'saved_local')
                                ? async () => {
                                    setRetryingKey(`td-${td.id}`);
                                    try {
                                      await retryInvestmentSheetWrite(td.id);
                                    } finally {
                                      setRetryingKey(null);
                                    }
                                  }
                                : undefined
                            }
                          />
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>

          {/* Tiền gửi không kỳ hạn (gọi lại từ Sheets kế toán — KHÔNG cộng trùng) */}
          <section className="bg-white rounded-xl border border-[#DCE2F2] overflow-hidden">
            <div className="px-5 py-4 border-b border-[#E6EBF7] flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-semibold text-[#232B78] flex items-center gap-2">
                  <Building2 className="w-4 h-4 text-[#1577AA]" />
                  Tiền gửi không kỳ hạn (tham chiếu từ Sổ kế toán)
                </h2>
                <p className="text-xs text-[#475569] mt-0.5">
                  Đồng bộ trực tiếp từ số dư tài khoản thanh toán kế toán · <strong>Đã tính trong Tiền ngân hàng, không cộng trùng</strong>.
                </p>
              </div>
              <span className="font-mono tabular-nums text-base font-bold text-[#232B78]">
                {formatVND(portfolio.demandDepositTotalBalance, true)}
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm border-collapse">
                <thead>
                  <tr className="border-b border-[#DCE2F2] bg-[#F7F9FC] text-[#232B78] text-xs">
                    <th className="text-left py-2.5 px-3 font-semibold">Mã TK</th>
                    <th className="text-left py-2.5 px-3 font-semibold">Ngân hàng &amp; Tên tài khoản</th>
                    <th className="text-left py-2.5 px-3 font-semibold">Pháp nhân</th>
                    <th className="text-right py-2.5 px-3 font-semibold">Số dư hiện có</th>
                    <th className="text-left py-2.5 px-3 font-semibold">Trạng thái sao kê</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EEF1F9]">
                  {portfolio.demandDeposits.map((d) => (
                    <tr key={d.accountId} className="hover:bg-[#F7F9FC]">
                      <td className="py-2.5 px-3 font-mono font-semibold text-[#232B78]">
                        {d.accountCode}
                      </td>
                      <td className="py-2.5 px-3 text-[#111827]">
                        {d.bankName} · {d.accountName}
                      </td>
                      <td className="py-2.5 px-3 text-[#475569]">{entityShortName(d.entityId)}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-[#232B78]">
                        {formatVND(d.balanceVnd)}
                      </td>
                      <td className="py-2.5 px-3 text-xs">
                        <span className={d.reconciled ? 'text-[#15803D] font-medium' : 'text-[#9A4A10]'}>
                          {d.reconciled ? 'Đã đối chiếu sao kê' : 'Chưa đối chiếu sao kê'}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {/* ==================================================================== */}
      {/* TAB 4: GIÁ ĐÓNG CỬA (KNA_Dau_tu · Tab 3)                              */}
      {/* ==================================================================== */}
      {subTab === 'closing_prices' && (
        <section className="bg-white rounded-xl border border-[#DCE2F2] overflow-hidden">
          <div className="px-5 py-4 border-b border-[#E6EBF7] flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-[#232B78]">
                Bảng {KNA_DAU_TU_TAB_NAMES.closingPrices} (Ưu tiên Google Sheets)
              </h2>
              <p className="text-xs text-[#475569] mt-0.5">
                Hiển thị giá đóng cửa và ngày cập nhật gần nhất từ sổ Đầu tư. Không tự ước tính khi thiếu dữ liệu giá.
              </p>
            </div>
            {dataIsolation.canWriteInvestments && (
              <Button variant="primary" size="sm" leftIcon={<Plus className="w-3.5 h-3.5" />} onClick={() => openPriceDialog()}>
                Cập nhật giá mã CP
              </Button>
            )}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm border-collapse">
              <thead>
                <tr className="border-b border-[#DCE2F2] bg-[#F7F9FC] text-[#232B78] text-xs">
                  <th className="text-left py-2.5 px-3 font-semibold">Mã CP</th>
                  <th className="text-left py-2.5 px-3 font-semibold">Doanh nghiệp</th>
                  <th className="text-left py-2.5 px-3 font-semibold">Ngành</th>
                  <th className="text-right py-2.5 px-3 font-semibold">Giá đóng cửa (VNĐ)</th>
                  <th className="text-left py-2.5 px-3 font-semibold">Ngày cập nhật</th>
                  <th className="text-left py-2.5 px-3 font-semibold">Nguồn giá</th>
                  <th className="text-left py-2.5 px-3 font-semibold">Đồng bộ sổ</th>
                  {dataIsolation.canWriteInvestments && (
                    <th className="text-right py-2.5 px-3 font-semibold">Thao tác</th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EEF1F9]">
                {stockClosingPrices.map((p) => (
                  <tr key={p.ticker} className="hover:bg-[#F7F9FC]">
                    <td className="py-2.5 px-3 font-mono font-bold text-[#232B78]">{p.ticker}</td>
                    <td className="py-2.5 px-3 text-[#111827]">{p.companyName}</td>
                    <td className="py-2.5 px-3 text-[#475569]">{p.sector}</td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-[#232B78]">
                      {p.closePrice !== null ? p.closePrice.toLocaleString('vi-VN') : 'Chưa có giá'}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-xs text-[#475569]">
                      {p.priceDate ? formatDateVN(p.priceDate) : '—'}
                    </td>
                    <td className="py-2.5 px-3 text-xs text-[#475569]">{p.sourceLabel}</td>
                    <td className="py-2.5 px-3">
                      <SheetSyncStatusBadge
                        status={p.sheetWriteStatus}
                        updatedRange={p.sheetUpdatedRange}
                        errorMessage={p.sheetWriteError}
                        sandboxMode={p.sheetSandboxMode}
                        readbackVerified={p.sheetReadbackVerified}
                        retryLocked={p.sheetRetryLocked}
                        attempts={p.sheetWriteAttempts}
                        retrying={retryingKey === `price-${p.ticker}`}
                        onRetry={
                          !p.sheetRetryLocked &&
                          (p.sheetWriteStatus === 'write_error' ||
                            p.sheetWriteStatus === 'pending_sync' ||
                            p.sheetWriteStatus === 'saved_local')
                            ? async () => {
                                setRetryingKey(`price-${p.ticker}`);
                                try {
                                  await retryClosingPriceSheetWrite(p.ticker);
                                } finally {
                                  setRetryingKey(null);
                                }
                              }
                            : undefined
                        }
                      />
                    </td>
                    {dataIsolation.canWriteInvestments && (
                      <td className="py-2.5 px-3 text-right">
                        <button
                          type="button"
                          onClick={() => openPriceDialog(p)}
                          className="inline-flex items-center gap-1 text-xs font-medium text-[#1577AA] hover:text-[#232B78] cursor-pointer"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                          Cập nhật
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* ==================================================================== */}
      {/* TAB 5: DANH MỤC TÀI KHOẢN (KNA_Dau_tu · Tab 4)                        */}
      {/* ==================================================================== */}
      {subTab === 'accounts' && (
        <section className="bg-white rounded-xl border border-[#DCE2F2] overflow-hidden">
          <div className="px-5 py-4 border-b border-[#E6EBF7] flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-[#232B78]">
                {KNA_DAU_TU_TAB_NAMES.investmentAccounts} ({portfolio.accountSummaries.length})
              </h2>
              <p className="text-xs text-[#475569] mt-0.5">
                Danh sách tài khoản chứng khoán và tài khoản tiền gửi đầu tư thuộc KNA_Dau_tu.
              </p>
            </div>
            {dataIsolation.canWriteInvestments && (
              <Button variant="primary" size="sm" leftIcon={<Plus className="w-3.5 h-3.5" />} onClick={() => setShowAccountModal(true)}>
                Thêm tài khoản
              </Button>
            )}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm border-collapse">
              <thead>
                <tr className="border-b border-[#DCE2F2] bg-[#F7F9FC] text-[#232B78] text-xs">
                  <th className="text-left py-2.5 px-3 font-semibold">Mã tài khoản</th>
                  <th className="text-left py-2.5 px-3 font-semibold">CTCK / Ngân hàng</th>
                  <th className="text-left py-2.5 px-3 font-semibold">Loại</th>
                  <th className="text-left py-2.5 px-3 font-semibold">Pháp nhân</th>
                  <th className="text-right py-2.5 px-3 font-semibold">Số GD</th>
                  <th className="text-right py-2.5 px-3 font-semibold">Số dư tiền mặt TK</th>
                  <th className="text-left py-2.5 px-3 font-semibold">Đồng bộ sổ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EEF1F9]">
                {portfolio.accountSummaries.map((acc) => {
                  const fullAcc = investmentAccounts.find((a) => a.id === acc.id);
                  return (
                    <tr key={acc.id} className="hover:bg-[#F7F9FC]">
                      <td className="py-2.5 px-3 font-mono font-semibold text-[#232B78]">
                        {acc.accountCode}
                      </td>
                      <td className="py-2.5 px-3 text-[#111827]">{acc.brokerOrBank}</td>
                      <td className="py-2.5 px-3 text-xs text-[#475569]">
                        {acc.accountType === 'stock_broker' ? 'Chứng khoán' : 'Tiền gửi có kỳ hạn'}
                      </td>
                      <td className="py-2.5 px-3 text-[#475569]">{entityShortName(acc.entityId)}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">{acc.txCount}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-[#232B78]">
                        {formatVND(acc.computedCashBalance)}
                      </td>
                      <td className="py-2.5 px-3">
                        <SheetSyncStatusBadge
                          status={fullAcc?.sheetWriteStatus}
                          updatedRange={fullAcc?.sheetUpdatedRange}
                          errorMessage={fullAcc?.sheetWriteError}
                          sandboxMode={fullAcc?.sheetSandboxMode}
                          readbackVerified={fullAcc?.sheetReadbackVerified}
                          retryLocked={fullAcc?.sheetRetryLocked}
                          attempts={fullAcc?.sheetWriteAttempts}
                          retrying={retryingKey === `acc-${acc.id}`}
                          onRetry={
                            fullAcc &&
                            !fullAcc.sheetRetryLocked &&
                            (fullAcc.sheetWriteStatus === 'write_error' ||
                              fullAcc.sheetWriteStatus === 'pending_sync' ||
                              fullAcc.sheetWriteStatus === 'saved_local')
                              ? async () => {
                                  setRetryingKey(`acc-${acc.id}`);
                                  try {
                                    await retryInvestmentAccountSheetWrite(acc.id);
                                  } finally {
                                    setRetryingKey(null);
                                  }
                                }
                              : undefined
                          }
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* LỊCH SỬ TÀI SẢN KHÁC (TRÁI PHIẾU · GÓP VỐN) — GIỮ LỊCH SỬ, ĐƯA RA KHỎI MÀN NHẬP & BIỂU ĐỒ CHÍNH */}
      {portfolio.legacyOtherAssets.length > 0 && (
        <section className="bg-white rounded-xl border border-[#DCE2F2] overflow-hidden">
          <button
            type="button"
            onClick={() => setShowLegacyHistory((v) => !v)}
            className="w-full px-5 py-3.5 flex items-center justify-between gap-3 text-left hover:bg-[#F7F9FC] cursor-pointer"
          >
            <div>
              <h3 className="text-sm font-semibold text-[#475569]">
                Lịch sử tài sản khác — Trái phiếu &amp; Góp vốn ({portfolio.legacyOtherAssets.length} khoản ·{' '}
                {formatVND(portfolio.legacyOtherAssetsTotalNav, true)})
              </h3>
              <p className="text-xs text-[#64748B]">
                Chỉ lưu trữ tra cứu lịch sử; đã tách khỏi màn nhập liệu và biểu đồ đầu tư chính.
              </p>
            </div>
            <span className="inline-flex items-center gap-1 text-xs font-medium text-[#1577AA]">
              {showLegacyHistory ? 'Thu gọn' : 'Xem lịch sử'}
              {showLegacyHistory ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            </span>
          </button>
          {showLegacyHistory && (
            <div className="px-5 pb-4 pt-2 border-t border-[#E6EBF7] overflow-x-auto">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="border-b border-[#DCE2F2] text-[#475569]">
                    <th className="text-left py-2">Mã</th>
                    <th className="text-left py-2">Tên khoản đầu tư cũ</th>
                    <th className="text-left py-2">Loại</th>
                    <th className="text-right py-2">Vốn gốc</th>
                    <th className="text-right py-2">Giá trị ghi nhận</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EEF1F9]">
                  {portfolio.legacyOtherAssets.map((item) => (
                    <tr key={item.id}>
                      <td className="py-2 font-mono text-[#232B78]">{item.code}</td>
                      <td className="py-2 text-[#111827]">{item.name}</td>
                      <td className="py-2 text-[#64748B]">
                        {item.assetClass === 'bond' ? 'Trái phiếu (lịch sử)' : 'Góp vốn dự án (lịch sử)'}
                      </td>
                      <td className="py-2 text-right font-mono tabular-nums">{formatVND(item.principalAmount)}</td>
                      <td className="py-2 text-right font-mono tabular-nums font-semibold text-[#232B78]">
                        {formatVND(item.currentValue)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* MODAL 1: NHẬP GIAO DỊCH CỔ PHIẾU */}
      <ModalDialog
        open={showStockTxModal}
        onClose={() => setShowStockTxModal(false)}
        title="Ghi nhận giao dịch cổ phiếu (KNA_Dau_tu)"
      >
        <form onSubmit={handleSaveStockTx} className="space-y-4">
          {txError && (
            <div className="p-3 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-sm text-[#B91C1C]">
              {txError}
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block text-sm space-y-1">
              <span className="font-medium text-[#232B78]">Loại giao dịch</span>
              <select
                value={txType}
                onChange={(e) => setTxType(e.target.value as StockTransactionType)}
                className="w-full h-10 px-3 rounded-lg border border-[#DCE2F2] text-sm"
              >
                {(Object.keys(STOCK_TX_TYPE_LABELS) as StockTransactionType[]).map((k) => (
                  <option key={k} value={k}>
                    {STOCK_TX_TYPE_LABELS[k]}
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-sm space-y-1">
              <span className="font-medium text-[#232B78]">Ngày giao dịch</span>
              <input
                type="date"
                value={txDate}
                onChange={(e) => setTxDate(e.target.value)}
                required
                className="w-full h-10 px-3 rounded-lg border border-[#DCE2F2] text-sm font-mono"
              />
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block text-sm space-y-1">
              <span className="font-medium text-[#232B78]">Pháp nhân</span>
              <select
                value={txEntityId}
                onChange={(e) => setTxEntityId(e.target.value)}
                className="w-full h-10 px-3 rounded-lg border border-[#DCE2F2] text-sm"
              >
                {workspace.entities.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.shortName}
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-sm space-y-1">
              <span className="font-medium text-[#232B78]">Tài khoản chứng khoán</span>
              <select
                value={txAccountId}
                onChange={(e) => setTxAccountId(e.target.value)}
                required
                className="w-full h-10 px-3 rounded-lg border border-[#DCE2F2] text-sm"
              >
                {investmentAccounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.accountCode} · {a.brokerOrBank}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {needsTicker && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="block text-sm space-y-1">
                <span className="font-medium text-[#232B78]">Mã cổ phiếu *</span>
                <input
                  type="text"
                  value={txTicker}
                  onChange={(e) => setTxTicker(e.target.value.toUpperCase())}
                  placeholder="VD: FPT, VCB, MWG"
                  required
                  className="w-full h-10 px-3 rounded-lg border border-[#DCE2F2] text-sm font-mono uppercase"
                />
              </label>
              <label className="block text-sm space-y-1">
                <span className="font-medium text-[#232B78]">Ngành (tùy chọn)</span>
                <input
                  type="text"
                  value={txSector}
                  onChange={(e) => setTxSector(e.target.value)}
                  placeholder="VD: Ngân hàng, Công nghệ"
                  className="w-full h-10 px-3 rounded-lg border border-[#DCE2F2] text-sm"
                />
              </label>
            </div>
          )}

          {(needsQtyPrice || txType === 'DIVIDEND_STOCK') && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="block text-sm space-y-1">
                <span className="font-medium text-[#232B78]">Số lượng cổ phiếu *</span>
                <input
                  type="text"
                  value={txQtyStr}
                  onChange={(e) => setTxQtyStr(e.target.value)}
                  placeholder="VD: 1000"
                  required
                  className="w-full h-10 px-3 rounded-lg border border-[#DCE2F2] text-sm font-mono"
                />
              </label>
              {needsQtyPrice && (
                <label className="block text-sm space-y-1">
                  <span className="font-medium text-[#232B78]">Giá khớp lệnh (VNĐ/CP) *</span>
                  <input
                    type="text"
                    value={txPriceStr}
                    onChange={(e) => setTxPriceStr(e.target.value)}
                    placeholder="VD: 135000"
                    required
                    className="w-full h-10 px-3 rounded-lg border border-[#DCE2F2] text-sm font-mono"
                  />
                </label>
              )}
            </div>
          )}

          {needsGrossInput && (
            <label className="block text-sm space-y-1">
              <span className="font-medium text-[#232B78]">Số tiền (VNĐ) *</span>
              <input
                type="text"
                value={txGrossStr}
                onChange={(e) => setTxGrossStr(e.target.value)}
                placeholder="VD: 10000000"
                required
                className="w-full h-10 px-3 rounded-lg border border-[#DCE2F2] text-sm font-mono"
              />
            </label>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block text-sm space-y-1">
              <span className="font-medium text-[#232B78]">Phí giao dịch (VNĐ)</span>
              <input
                type="text"
                value={txFeeStr}
                onChange={(e) => setTxFeeStr(e.target.value)}
                className="w-full h-10 px-3 rounded-lg border border-[#DCE2F2] text-sm font-mono"
              />
            </label>
            <label className="block text-sm space-y-1">
              <span className="font-medium text-[#232B78]">Thuế (VNĐ)</span>
              <input
                type="text"
                value={txTaxStr}
                onChange={(e) => setTxTaxStr(e.target.value)}
                className="w-full h-10 px-3 rounded-lg border border-[#DCE2F2] text-sm font-mono"
              />
            </label>
          </div>

          <label className="block text-sm space-y-1">
            <span className="font-medium text-[#232B78]">Ghi chú</span>
            <input
              type="text"
              value={txNote}
              onChange={(e) => setTxNote(e.target.value)}
              placeholder="Ghi chú ngắn về lệnh hoặc nguồn chứng từ"
              className="w-full h-10 px-3 rounded-lg border border-[#DCE2F2] text-sm"
            />
          </label>

          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" size="md" type="button" onClick={() => setShowStockTxModal(false)}>
              Hủy
            </Button>
            <Button variant="primary" size="md" type="submit" disabled={txSaving}>
              {txSaving ? 'Đang lưu...' : 'Lưu giao dịch'}
            </Button>
          </div>
        </form>
      </ModalDialog>

      {/* MODAL 2: THÊM TIỀN GỬI CÓ KỲ HẠN */}
      <ModalDialog
        open={showTermDepositModal}
        onClose={() => setShowTermDepositModal(false)}
        title="Thêm hợp đồng Tiền gửi có kỳ hạn"
      >
        <form onSubmit={handleSaveTermDeposit} className="space-y-4">
          {tdError && (
            <div className="p-3 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-sm text-[#B91C1C]">
              {tdError}
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block text-sm space-y-1">
              <span className="font-medium text-[#232B78]">Pháp nhân</span>
              <select
                value={tdEntityId}
                onChange={(e) => setTdEntityId(e.target.value)}
                className="w-full h-10 px-3 rounded-lg border border-[#DCE2F2] text-sm"
              >
                {workspace.entities.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.shortName}
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-sm space-y-1">
              <span className="font-medium text-[#232B78]">Ngân hàng *</span>
              <input
                type="text"
                value={tdBank}
                onChange={(e) => setTdBank(e.target.value)}
                placeholder="VD: Vietcombank, Techcombank"
                required
                className="w-full h-10 px-3 rounded-lg border border-[#DCE2F2] text-sm"
              />
            </label>
          </div>
          <label className="block text-sm space-y-1">
            <span className="font-medium text-[#232B78]">Tên hợp đồng tiền gửi *</span>
            <input
              type="text"
              value={tdName}
              onChange={(e) => setTdName(e.target.value)}
              placeholder="VD: Tiền gửi kỳ hạn 6 tháng — Techcombank"
              required
              className="w-full h-10 px-3 rounded-lg border border-[#DCE2F2] text-sm"
            />
          </label>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block text-sm space-y-1">
              <span className="font-medium text-[#232B78]">Số tiền gốc (VNĐ) *</span>
              <input
                type="text"
                value={tdPrincipalStr}
                onChange={(e) => setTdPrincipalStr(e.target.value)}
                placeholder="VD: 500000000"
                required
                className="w-full h-10 px-3 rounded-lg border border-[#DCE2F2] text-sm font-mono"
              />
            </label>
            <label className="block text-sm space-y-1">
              <span className="font-medium text-[#232B78]">Lãi suất (%/năm)</span>
              <input
                type="text"
                value={tdYieldStr}
                onChange={(e) => setTdYieldStr(e.target.value)}
                className="w-full h-10 px-3 rounded-lg border border-[#DCE2F2] text-sm font-mono"
              />
            </label>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block text-sm space-y-1">
              <span className="font-medium text-[#232B78]">Ngày gửi</span>
              <input
                type="date"
                value={tdDate}
                onChange={(e) => setTdDate(e.target.value)}
                className="w-full h-10 px-3 rounded-lg border border-[#DCE2F2] text-sm font-mono"
              />
            </label>
            <label className="block text-sm space-y-1">
              <span className="font-medium text-[#232B78]">Ngày đáo hạn</span>
              <input
                type="date"
                value={tdMaturityDate}
                onChange={(e) => setTdMaturityDate(e.target.value)}
                className="w-full h-10 px-3 rounded-lg border border-[#DCE2F2] text-sm font-mono"
              />
            </label>
          </div>
          <label className="block text-sm space-y-1">
            <span className="font-medium text-[#232B78]">Ghi chú</span>
            <input
              type="text"
              value={tdNote}
              onChange={(e) => setTdNote(e.target.value)}
              className="w-full h-10 px-3 rounded-lg border border-[#DCE2F2] text-sm"
            />
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" size="md" type="button" onClick={() => setShowTermDepositModal(false)}>
              Hủy
            </Button>
            <Button variant="primary" size="md" type="submit" disabled={tdSaving}>
              {tdSaving ? 'Đang lưu...' : 'Lưu tiền gửi'}
            </Button>
          </div>
        </form>
      </ModalDialog>

      {/* MODAL 3: CẬP NHẬT GIÁ ĐÓNG CỬA */}
      <ModalDialog
        open={showPriceModal}
        onClose={() => setShowPriceModal(false)}
        title={editingPrice ? `Cập nhật giá đóng cửa · ${editingPrice.ticker}` : 'Thêm giá đóng cửa mới'}
      >
        <form onSubmit={handleSaveClosingPrice} className="space-y-4">
          {priceError && (
            <div className="p-3 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-sm text-[#B91C1C]">
              {priceError}
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block text-sm space-y-1">
              <span className="font-medium text-[#232B78]">Mã cổ phiếu *</span>
              <input
                type="text"
                value={priceTicker}
                onChange={(e) => setPriceTicker(e.target.value.toUpperCase())}
                disabled={Boolean(editingPrice)}
                required
                className="w-full h-10 px-3 rounded-lg border border-[#DCE2F2] text-sm font-mono uppercase disabled:bg-[#F7F9FC]"
              />
            </label>
            <label className="block text-sm space-y-1">
              <span className="font-medium text-[#232B78]">Ngày cập nhật giá *</span>
              <input
                type="date"
                value={priceDateStr}
                onChange={(e) => setPriceDateStr(e.target.value)}
                required
                className="w-full h-10 px-3 rounded-lg border border-[#DCE2F2] text-sm font-mono"
              />
            </label>
          </div>
          <label className="block text-sm space-y-1">
            <span className="font-medium text-[#232B78]">Giá đóng cửa thực tế (VNĐ/CP)</span>
            <input
              type="text"
              value={priceValStr}
              onChange={(e) => setPriceValStr(e.target.value)}
              placeholder="VD: 141500"
              className="w-full h-10 px-3 rounded-lg border border-[#DCE2F2] text-sm font-mono"
            />
          </label>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block text-sm space-y-1">
              <span className="font-medium text-[#232B78]">Tên doanh nghiệp</span>
              <input
                type="text"
                value={priceCompany}
                onChange={(e) => setPriceCompany(e.target.value)}
                className="w-full h-10 px-3 rounded-lg border border-[#DCE2F2] text-sm"
              />
            </label>
            <label className="block text-sm space-y-1">
              <span className="font-medium text-[#232B78]">Ngành</span>
              <input
                type="text"
                value={priceSector}
                onChange={(e) => setPriceSector(e.target.value)}
                className="w-full h-10 px-3 rounded-lg border border-[#DCE2F2] text-sm"
              />
            </label>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" size="md" type="button" onClick={() => setShowPriceModal(false)}>
              Hủy
            </Button>
            <Button variant="primary" size="md" type="submit">
              Lưu giá đóng cửa
            </Button>
          </div>
        </form>
      </ModalDialog>

      {/* MODAL 4: THÊM TÀI KHOẢN ĐẦU TƯ */}
      <ModalDialog
        open={showAccountModal}
        onClose={() => setShowAccountModal(false)}
        title="Thêm tài khoản đầu tư (Danh mục tài khoản)"
      >
        <form onSubmit={handleSaveAccount} className="space-y-4">
          {accError && (
            <div className="p-3 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-sm text-[#B91C1C]">
              {accError}
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block text-sm space-y-1">
              <span className="font-medium text-[#232B78]">Mã tài khoản *</span>
              <input
                type="text"
                value={accCode}
                onChange={(e) => setAccCode(e.target.value)}
                placeholder="VD: SSI-003C999001"
                required
                className="w-full h-10 px-3 rounded-lg border border-[#DCE2F2] text-sm font-mono"
              />
            </label>
            <label className="block text-sm space-y-1">
              <span className="font-medium text-[#232B78]">CTCK / Ngân hàng *</span>
              <input
                type="text"
                value={accBroker}
                onChange={(e) => setAccBroker(e.target.value)}
                placeholder="VD: Chứng khoán SSI"
                required
                className="w-full h-10 px-3 rounded-lg border border-[#DCE2F2] text-sm"
              />
            </label>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block text-sm space-y-1">
              <span className="font-medium text-[#232B78]">Loại tài khoản</span>
              <select
                value={accType}
                onChange={(e) => setAccType(e.target.value as 'stock_broker' | 'term_deposit_bank')}
                className="w-full h-10 px-3 rounded-lg border border-[#DCE2F2] text-sm"
              >
                <option value="stock_broker">Tài khoản chứng khoán</option>
                <option value="term_deposit_bank">Tài khoản tiền gửi có kỳ hạn</option>
              </select>
            </label>
            <label className="block text-sm space-y-1">
              <span className="font-medium text-[#232B78]">Pháp nhân</span>
              <select
                value={accEntityId}
                onChange={(e) => setAccEntityId(e.target.value)}
                className="w-full h-10 px-3 rounded-lg border border-[#DCE2F2] text-sm"
              >
                {workspace.entities.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.shortName}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label className="block text-sm space-y-1">
            <span className="font-medium text-[#232B78]">Số dư tiền mặt đầu kỳ (VNĐ)</span>
            <input
              type="text"
              value={accOpeningStr}
              onChange={(e) => setAccOpeningStr(e.target.value)}
              className="w-full h-10 px-3 rounded-lg border border-[#DCE2F2] text-sm font-mono"
            />
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" size="md" type="button" onClick={() => setShowAccountModal(false)}>
              Hủy
            </Button>
            <Button variant="primary" size="md" type="submit">
              Thêm tài khoản
            </Button>
          </div>
        </form>
      </ModalDialog>
    </div>
  );
}
