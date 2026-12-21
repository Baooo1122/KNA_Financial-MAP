import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  Edit3,
  ExternalLink,
  MessageSquareText,
  Plus,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { DataCompletenessBanner } from '../components/DataCompletenessBanner.tsx';
import { InfoTooltip } from '../components/InfoTooltip.tsx';
import { KnaEntityGlyph } from '../components/KnaBrandAssets.tsx';
import { ReportScopeBar } from '../components/ReportScopeBar.tsx';
import { TablePagination } from '../components/TablePagination.tsx';
import { useFinance } from '../context/FinanceContext.tsx';
import { useAccessibleDialog } from '../hooks/useAccessibleDialog.ts';
import { resolveExternalSourceLinkMeta } from '../domain/displayHelpers.ts';
import { KNA_DEFAULT_DRIVE_FOLDER } from '../domain/demoData.ts';
import {
  formatDateVN,
  formatVND,
  isActiveRecord,
  isSheetManagedRecord,
  parseAndValidateCalendarDate,
  parseFinancialNumber,
  resolveTransactionFlowGroup,
} from '../domain/engine.ts';
import { paginateRows } from '../domain/reportAggregation.ts';
import type {
  InvestmentAssetClass,
  InvestmentCashflowEvent,
  InvestmentCashflowEventType,
  InvestmentCashflowHandling,
  InvestmentMaturityAction,
  InvestmentRecord,
} from '../domain/types.ts';

const ASSET_LABELS: Record<InvestmentAssetClass, string> = {
  term_deposit: 'Tiền gửi kỳ hạn',
  bond: 'Trái phiếu',
  equity_fund: 'Quỹ mở & Cổ phiếu',
  capital_project: 'Góp vốn dự án',
};

const ASSET_COLORS: Record<InvestmentAssetClass, string> = {
  term_deposit: '#232B78',
  bond: '#1D95D1',
  equity_fund: '#DF8B42',
  capital_project: '#5B7DD8',
};

const MATURITY_ACTION_LABELS: Record<InvestmentMaturityAction, string> = {
  none: 'Không có ngày đáo hạn (Cổ phiếu / CCQ)',
  rollover: 'Tái tục gốc (mặc định — không rút tiền mặt)',
  withdraw: 'Rút gốc về quỹ tiền mặt',
};

const CF_EVENT_LABELS: Record<InvestmentCashflowEventType, string> = {
  dividend_or_interest: 'Cổ tức / Lãi định kỳ',
  planned_redemption: 'Rút vốn / Bán CCQ',
  principal_maturity: 'Đáo hạn gốc',
  tax_or_fee: 'Thuế / Phí quản lý',
};

const CF_HANDLING_LABELS: Record<InvestmentCashflowHandling, string> = {
  withdraw_to_cash: 'Nhận / Chi tiền mặt (vào dự báo 13 tuần)',
  rollover: 'Tái tục gốc (KHÔNG vào tiền mặt)',
  reinvest: 'Tái đầu tư cổ tức (KHÔNG vào tiền mặt)',
};

export default function InvestmentsView() {
  const {
    workspace,
    investments,
    investmentCashflows,
    transactions,
    entityFilter,
    currentUser,
    referenceDateISO,
    isSyncingSheet,
    syncLiveGoogleSheetNow,
    updateInvestmentAppPolicy,
    retireLegacyManualInvestment,
    acknowledgeSyncReview,
    upsertInvestmentCashflow,
    removeInvestmentCashflow,
    setActiveTab,
    openQuickEntry,
  } = useFinance();

  const [classFilter, setClassFilter] = useState<'ALL' | InvestmentAssetClass>('ALL');
  const [onlyNeedsReview, setOnlyNeedsReview] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [acknowledgingId, setAcknowledgingId] = useState<string | null>(null);

  // Modal chỉ sửa PHẦN BỔ SUNG VẬN HÀNH TRÊN WEB (không tạo nguồn cạnh tranh với Google Sheet)
  const [editingPolicyInv, setEditingPolicyInv] = useState<InvestmentRecord | null>(null);
  const [policyMaturityAction, setPolicyMaturityAction] = useState<InvestmentMaturityAction>('none');
  const [policyTaxFeePct, setPolicyTaxFeePct] = useState('0');
  const [policyNote, setPolicyNote] = useState('');
  const [policyError, setPolicyError] = useState<string | null>(null);
  const [savingPolicy, setSavingPolicy] = useState(false);

  // Modal gỡ bản ghi đầu tư nội bộ cũ (chỉ dành cho bản ghi chưa thuộc Google Sheet, bắt buộc lý do + audit log)
  const [retiringInv, setRetiringInv] = useState<InvestmentRecord | null>(null);
  const [retireReason, setRetireReason] = useState('');
  const [retireError, setRetireError] = useState<string | null>(null);
  const [retiring, setRetiring] = useState(false);

  // Modal lịch dòng tiền đầu tư dự kiến (cổ tức / rút vốn / đáo hạn / thuế phí)
  const [showCfModal, setShowCfModal] = useState(false);
  const [editingCfId, setEditingCfId] = useState<string | null>(null);
  const [cfInvestmentId, setCfInvestmentId] = useState('');
  const [cfEventType, setCfEventType] = useState<InvestmentCashflowEventType>('dividend_or_interest');
  const [cfScheduledDate, setCfScheduledDate] = useState(referenceDateISO);
  const [cfGrossText, setCfGrossText] = useState('');
  const [cfTaxFeeText, setCfTaxFeeText] = useState('0');
  const [cfHandling, setCfHandling] = useState<InvestmentCashflowHandling>('withdraw_to_cash');
  const [cfSettledTxId, setCfSettledTxId] = useState('');
  const [cfNote, setCfNote] = useState('');
  const [cfError, setCfError] = useState<string | null>(null);
  const [savingCf, setSavingCf] = useState(false);

  const policyModalRef = useAccessibleDialog<HTMLDivElement>(Boolean(editingPolicyInv), () =>
    setEditingPolicyInv(null),
  );
  const retireModalRef = useAccessibleDialog<HTMLDivElement>(Boolean(retiringInv), () =>
    setRetiringInv(null),
  );
  const cfModalRef = useAccessibleDialog<HTMLDivElement>(showCfModal, () => setShowCfModal(false));

  const isAdmin = currentUser.role === 'admin';
  const investmentTabName = workspace.sheetTabNames?.investments || 'Đầu tư tài chính';

  const investmentSourceLink = useMemo(
    () =>
      resolveExternalSourceLinkMeta({
        sheetUrl: workspace.liveSheetUrl || workspace.masterSheetUrl,
        tabKey: 'investments',
        tabName: investmentTabName,
        tabGids: workspace.sheetTabGids,
        fallbackDriveUrl: workspace.driveLinks.finance.url || KNA_DEFAULT_DRIVE_FOLDER,
        userRole: currentUser.role,
      }),
    [
      workspace.liveSheetUrl,
      workspace.masterSheetUrl,
      investmentTabName,
      workspace.sheetTabGids,
      workspace.driveLinks.finance.url,
      currentUser.role,
    ],
  );

  useEffect(() => {
    setPage(1);
  }, [entityFilter, classFilter, onlyNeedsReview]);

  const pendingReviewInvestments = useMemo(() => {
    return investments.filter((inv) => {
      if (entityFilter !== 'ALL' && inv.entityId !== entityFilter) return false;
      return Boolean(inv.syncReviewRequired);
    });
  }, [investments, entityFilter]);

  const legacyManualCount = useMemo(() => {
    return investments.filter((inv) => {
      if (!isActiveRecord(inv)) return false;
      if (entityFilter !== 'ALL' && inv.entityId !== entityFilter) return false;
      return !isSheetManagedRecord(inv, 'inv-sh-');
    }).length;
  }, [investments, entityFilter]);

  const scopedInvestments = useMemo(() => {
    return investments.filter((inv) => {
      if (!onlyNeedsReview && !isActiveRecord(inv)) return false;
      if (onlyNeedsReview && !inv.syncReviewRequired) return false;
      if (entityFilter !== 'ALL' && inv.entityId !== entityFilter) return false;
      if (classFilter !== 'ALL' && inv.assetClass !== classFilter) return false;
      return true;
    });
  }, [investments, entityFilter, classFilter, onlyNeedsReview]);

  const paginatedInvestments = useMemo(
    () => paginateRows(scopedInvestments, page, pageSize),
    [scopedInvestments, page, pageSize],
  );

  const otherFinanceTx = useMemo(() => {
    return transactions
      .filter((t) => isActiveRecord(t) && resolveTransactionFlowGroup(t) === 'other_finance')
      .filter((t) => entityFilter === 'ALL' || t.entityId === entityFilter)
      .sort((a, b) => b.date.localeCompare(a.date));
  }, [transactions, entityFilter]);

  const scopedCashflows = useMemo(() => {
    return investmentCashflows
      .filter((ev) => entityFilter === 'ALL' || ev.entityId === entityFilter)
      .sort((a, b) => a.scheduledDate.localeCompare(b.scheduledDate));
  }, [investmentCashflows, entityFilter]);

  const stats = useMemo(() => {
    const totalPrincipal = scopedInvestments.reduce((s, i) => s + i.principalAmount, 0);
    const totalNav = scopedInvestments.reduce((s, i) => s + i.currentValue, 0);
    const totalRealized = scopedInvestments.reduce((s, i) => s + i.realizedIncome, 0);
    const unrealizedGain = totalNav - totalPrincipal;
    const weightedYield =
      totalNav > 0
        ? scopedInvestments.reduce((s, i) => s + i.currentValue * i.expectedYieldPct, 0) / totalNav
        : 0;
    return {
      totalPrincipal,
      totalNav,
      totalRealized,
      unrealizedGain,
      weightedYield: Math.round(weightedYield * 10) / 10,
    };
  }, [scopedInvestments]);

  const allocationData = useMemo(() => {
    const sums = new Map<InvestmentAssetClass, number>();
    for (const inv of scopedInvestments) {
      sums.set(inv.assetClass, (sums.get(inv.assetClass) ?? 0) + inv.currentValue);
    }
    return Array.from(sums.entries()).map(([cls, value]) => ({
      cls,
      name: ASSET_LABELS[cls],
      value,
      color: ASSET_COLORS[cls],
      pct: stats.totalNav > 0 ? Math.round((value / stats.totalNav) * 100) : 0,
    }));
  }, [scopedInvestments, stats.totalNav]);

  const positionComparisonData = useMemo(
    () =>
      scopedInvestments.map((inv) => ({
        code: inv.code,
        vonGoc: Math.round(inv.principalAmount / 1_000_000),
        giaTriNav: Math.round(inv.currentValue / 1_000_000),
      })),
    [scopedInvestments],
  );

  const openPolicyModal = (inv: InvestmentRecord) => {
    setEditingPolicyInv(inv);
    setPolicyMaturityAction(inv.maturityAction ?? (inv.maturityDate ? 'rollover' : 'none'));
    setPolicyTaxFeePct(String(inv.estimatedTaxFeePct ?? 0));
    setPolicyNote(inv.appEnrichmentNote || '');
    setPolicyError(null);
  };

  const handleSavePolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingPolicyInv) return;
    setPolicyError(null);
    const parsedTax = parseFinancialNumber(policyTaxFeePct || '0');
    if (parsedTax === null || parsedTax < 0 || parsedTax > 50) {
      setPolicyError('Thuế / phí ước tính phải nằm trong khoảng 0% đến 50%.');
      return;
    }
    setSavingPolicy(true);
    try {
      await updateInvestmentAppPolicy({
        investmentId: editingPolicyInv.id,
        maturityAction: policyMaturityAction,
        estimatedTaxFeePct: parsedTax,
        appEnrichmentNote: policyNote,
      });
      setEditingPolicyInv(null);
    } catch (err) {
      setPolicyError(err instanceof Error ? err.message : 'Không thể lưu thiết lập dòng tiền.');
    } finally {
      setSavingPolicy(false);
    }
  };

  const handleRetireLegacy = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!retiringInv) return;
    setRetireError(null);
    setRetiring(true);
    try {
      await retireLegacyManualInvestment(retiringInv.id, retireReason);
      setRetiringInv(null);
      setRetireReason('');
    } catch (err) {
      setRetireError(err instanceof Error ? err.message : 'Không thể gỡ bản ghi nội bộ cũ.');
    } finally {
      setRetiring(false);
    }
  };

  const handleAcknowledgeReview = async (invId: string) => {
    setAcknowledgingId(invId);
    try {
      await acknowledgeSyncReview({ recordType: 'investment', recordId: invId });
    } finally {
      setAcknowledgingId(null);
    }
  };

  const openCreateCfModal = () => {
    const firstInv = scopedInvestments[0] ?? investments[0];
    setEditingCfId(null);
    setCfInvestmentId(firstInv?.id || '');
    setCfEventType('dividend_or_interest');
    setCfScheduledDate(referenceDateISO);
    setCfGrossText('');
    setCfTaxFeeText('0');
    setCfHandling('withdraw_to_cash');
    setCfSettledTxId('');
    setCfNote('');
    setCfError(null);
    setShowCfModal(true);
  };

  const openEditCfModal = (ev: InvestmentCashflowEvent) => {
    setEditingCfId(ev.id);
    setCfInvestmentId(ev.investmentId);
    setCfEventType(ev.eventType);
    setCfScheduledDate(ev.scheduledDate);
    setCfGrossText(String(ev.grossAmount));
    setCfTaxFeeText(String(ev.taxAndFeeAmount));
    setCfHandling(ev.handling);
    setCfSettledTxId(ev.settledTransactionId || '');
    setCfNote(ev.note || '');
    setCfError(null);
    setShowCfModal(true);
  };

  const handleSaveCf = async (e: React.FormEvent) => {
    e.preventDefault();
    setCfError(null);
    const gross = parseFinancialNumber(cfGrossText);
    const taxFee = parseFinancialNumber(cfTaxFeeText || '0');
    const parsedDate = parseAndValidateCalendarDate(cfScheduledDate);
    if (!cfInvestmentId) {
      setCfError('Vui lòng chọn vị thế đầu tư tương ứng.');
      return;
    }
    if (!parsedDate) {
      setCfError('Ngày dự kiến không hợp lệ (YYYY-MM-DD hoặc DD/MM/YYYY).');
      return;
    }
    if (gross === null || gross <= 0) {
      setCfError('Giá trị gộp phải lớn hơn 0.');
      return;
    }
    if (taxFee === null || taxFee < 0) {
      setCfError('Thuế/phí phải là số không âm.');
      return;
    }
    setSavingCf(true);
    try {
      await upsertInvestmentCashflow({
        ...(editingCfId ? { id: editingCfId } : {}),
        investmentId: cfInvestmentId,
        eventType: cfEventType,
        scheduledDate: parsedDate,
        grossAmount: gross,
        taxAndFeeAmount: taxFee,
        handling: cfHandling,
        settledTransactionId: cfSettledTxId.trim() || undefined,
        note: cfNote.trim() || undefined,
      });
      setShowCfModal(false);
    } catch (err) {
      setCfError(err instanceof Error ? err.message : 'Không thể lưu lịch dòng tiền đầu tư.');
    } finally {
      setSavingCf(false);
    }
  };

  const entityShortName = (id: string) =>
    workspace.entities.find((e) => e.id === id)?.shortName || id;

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <h1 className="font-editorial text-2xl sm:text-3xl font-semibold text-[#232B78] text-balance leading-tight">
            Đầu tư tài chính K Capital
          </h1>
          <p className="mt-1 text-sm text-[#475569]">
            Sổ gốc vị thế đầu tư quản lý trên Google Sheets; trên Web thiết lập hướng xử lý dòng tiền, thuế/phí và lịch cổ tức/rút vốn cho Dự báo 13 tuần.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {investmentSourceLink.url ? (
            <a
              href={investmentSourceLink.url}
              target="_blank"
              rel="noopener noreferrer"
              title={investmentSourceLink.helperNote}
              className="min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-[7px] bg-[#1577AA] hover:bg-[#11628E] text-white transition-colors whitespace-nowrap shrink-0"
            >
              {investmentSourceLink.label}
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          ) : (
            <button
              type="button"
              onClick={() => setActiveTab('admin')}
              className="min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-[7px] bg-[#232B78] hover:bg-[#2D3791] text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {investmentSourceLink.label}
            </button>
          )}
          <button
            type="button"
            onClick={() => openQuickEntry('investment')}
            className="min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-[7px] bg-[#1577AA] hover:bg-[#0F5E88] text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <MessageSquareText className="w-3.5 h-3.5 shrink-0" />
            Nhập nhanh đầu tư (Chat)
          </button>
          <button
            type="button"
            disabled={isSyncingSheet}
            onClick={() => syncLiveGoogleSheetNow(false)}
            className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-[7px] border border-[#DCE2F2] bg-white text-[#232B78] hover:bg-[#F7F9FC] transition-colors whitespace-nowrap shrink-0 disabled:opacity-60 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-[#1577AA] ${isSyncingSheet ? 'animate-spin' : ''}`} />
            {isSyncingSheet ? 'Đang đồng bộ...' : 'Đồng bộ ngay'}
          </button>
        </div>
      </div>

      {/* Thanh phạm vi báo cáo nhất quán trên Desktop & Mobile */}
      <ReportScopeBar
        extraScopeLabel={
          classFilter !== 'ALL' || onlyNeedsReview
            ? [
                classFilter !== 'ALL' ? `Nhóm: ${ASSET_LABELS[classFilter]}` : null,
                onlyNeedsReview ? 'Chỉ xem cần rà soát' : null,
              ]
                .filter(Boolean)
                .join(' · ')
            : undefined
        }
        hasLocalFilters={classFilter !== 'ALL' || onlyNeedsReview}
        onResetLocalFilters={() => {
          setClassFilter('ALL');
          setOnlyNeedsReview(false);
        }}
      />

      {/* Thanh kiểm tra độ tin cậy dữ liệu Tab Đầu tư tài chính */}
      <DataCompletenessBanner
        focusTabKey="investments"
        focusCollection="investments"
        compact
      />

      {/* Quy ước thống nhất một nguồn dữ liệu: Sheet giữ sổ gốc · Web giữ thiết lập dòng tiền */}
      <section className="rounded-xl border border-[#DCE2F2] bg-white px-4 sm:px-5 py-3.5 text-xs sm:text-sm flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1 max-w-3xl">
          <p className="font-semibold text-[#232B78]">
            Sổ gốc Google Sheets &amp; Thiết lập dòng tiền trên Web
          </p>
          <p className="text-xs text-[#475569] leading-relaxed">
            Thêm mới hoặc sửa <strong>Vốn gốc, Giá trị NAV, Lợi suất, Lãi thực nhận, Ngày</strong> tại tab{' '}
            <strong className="text-[#232B78]">{investmentTabName}</strong> ({investmentSourceLink.helperNote}).
            Trên Web cấu hình <strong>Thiết lập dòng tiền đáo hạn, Thuế/phí % và Lịch cổ tức/rút vốn</strong> — hệ thống tự giữ lại khi đồng bộ.
          </p>
        </div>
        {legacyManualCount > 0 && (
          <p className="text-xs text-[#7C3F12] font-medium shrink-0">
            Có {legacyManualCount} bản ghi nội bộ cũ chưa nằm trên Sheet
          </p>
        )}
      </section>

      {/* Cảnh báo các vị thế đầu tư bị Google Sheet thay đổi sau khi đã bổ sung chính sách Web */}
      {pendingReviewInvestments.length > 0 && (
        <section className="rounded-xl border border-[#D97706]/40 bg-[#FFFBEB] px-5 py-3.5 text-xs flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 text-[#92400E]">
            <AlertTriangle className="w-4 h-4 text-[#D97706] shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold">
                Cần rà soát {pendingReviewInvestments.length} vị thế đầu tư có thay đổi từ Google Sheet
              </p>
              <p className="mt-0.5">
                Hệ thống đã tự động giữ nguyên chính sách đáo hạn, thuế/phí và ghi chú Web của bạn (không ghi đè âm thầm) và lưu lịch sử kiểm toán.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setOnlyNeedsReview((v) => !v)}
            className="px-3 py-1.5 rounded-[7px] border border-[#D97706]/50 bg-white hover:bg-[#FEF3C7] text-[#92400E] font-semibold whitespace-nowrap cursor-pointer"
          >
            {onlyNeedsReview
              ? 'Hiện toàn bộ danh mục'
              : `Chỉ xem ${pendingReviewInvestments.length} dòng cần rà soát`}
          </button>
        </section>
      )}

      {/* Nguyên tắc tách bạch NAV Đầu tư và Số dư tiền theo sổ */}
      <section className="rounded-xl border border-[#232B78]/20 bg-[#F7F9FC] px-5 py-3.5 text-xs flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <ShieldCheck className="w-4 h-4 text-[#232B78] shrink-0 mt-0.5" />
          <p className="text-[#232B78] leading-relaxed">
            <strong>Phân biệt NAV và Số dư tiền theo sổ:</strong> Cổ phiếu &amp; chứng chỉ quỹ không có ngày đáo hạn nên chỉ ghi nhận tại <strong>NAV ({formatVND(stats.totalNav, true)})</strong>, không tự cộng vào số dư tiền theo sổ. Chỉ các sự kiện dòng tiền được lập lịch rõ ràng bên dưới (cổ tức, lãi, rút vốn sau thuế/phí) và chưa ghi nhận thực tế mới được đưa vào <strong>Dự báo 13 tuần</strong>.
          </p>
        </div>
        <button
          type="button"
          onClick={openCreateCfModal}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[7px] bg-[#232B78] hover:bg-[#2D3791] text-white font-medium whitespace-nowrap cursor-pointer"
        >
          <CalendarClock className="w-3.5 h-3.5" />
          Lập lịch dòng tiền ĐT
        </button>
      </section>

      {/* 4 KPI Danh mục */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white rounded-xl border border-[#DCE2F2] p-5">
          <div className="flex items-center gap-1.5">
            <p className="text-xs font-medium text-[#475569]">Tổng vốn gốc giải ngân</p>
            <InfoTooltip
              label="Giải thích Tổng vốn gốc giải ngân"
              title="Tổng vốn gốc đầu tư"
              content="Tổng số tiền vốn gốc đã giải ngân vào các vị thế đầu tư đang nắm giữ trong phạm vi pháp nhân đang chọn."
            />
          </div>
          <p className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-[#232B78]">
            {formatVND(stats.totalPrincipal, true)}
          </p>
          <p className="mt-1 text-xs text-[#475569]">{scopedInvestments.length} vị thế đang nắm giữ</p>
        </div>
        <div className="bg-white rounded-xl border border-[#DCE2F2] p-5">
          <div className="flex items-center gap-1.5">
            <p className="text-xs font-medium text-[#475569]">Giá trị ròng (NAV) hiện tại</p>
            <InfoTooltip
              label="Giải thích Giá trị ròng NAV"
              title="Giá trị tài sản ròng (NAV)"
              content="Giá trị thị trường hiện tại của danh mục đầu tư (cập nhật từ tab Đầu tư Google Sheet). Tách riêng hoàn toàn khỏi Số dư tiền theo sổ."
            />
          </div>
          <p className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-[#232B78]">
            {formatVND(stats.totalNav, true)}
          </p>
          <p className="mt-1 text-xs font-mono tabular-nums text-[#1577AA]">
            {stats.unrealizedGain >= 0 ? '+' : ''}
            {formatVND(stats.unrealizedGain, true)} chênh lệch giá trị
          </p>
        </div>
        <div className="bg-white rounded-xl border border-[#DCE2F2] p-5">
          <div className="flex items-center gap-1.5">
            <p className="text-xs font-medium text-[#475569]">Thu nhập &amp; Lãi thực nhận</p>
            <InfoTooltip
              label="Giải thích Thu nhập và Lãi thực nhận"
              title="Lãi / Cổ tức đã thực nhận"
              content="Tổng lãi suất, cổ tức hoặc lợi nhuận đã thực thu về tài khoản của KNA Group cho các vị thế thuộc phạm vi đang lọc."
            />
          </div>
          <p className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-[#1577AA]">
            {formatVND(stats.totalRealized, true)}
          </p>
          <p className="mt-1 text-xs text-[#475569]">Đã ghi nhận về tài khoản quỹ</p>
        </div>
        <div className="bg-white rounded-xl border border-[#DCE2F2] p-5">
          <div className="flex items-center gap-1.5">
            <p className="text-xs font-medium text-[#475569]">Lợi suất kỳ vọng gia quyền</p>
            <InfoTooltip
              label="Giải thích Lợi suất kỳ vọng gia quyền"
              title="Lợi suất bình quân theo tỷ trọng NAV"
              align="right"
              content="Lợi suất kỳ vọng bình quân cả danh mục, tính theo tỷ trọng NAV của từng khoản đầu tư để phản ánh sát hiệu quả sử dụng vốn."
            />
          </div>
          <p className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-[#232B78]">
            {stats.weightedYield}%<span className="text-sm font-normal text-[#475569]"> /năm</span>
          </p>
          <p className="mt-1 text-xs text-[#475569]">Tính theo tỷ trọng NAV danh mục</p>
        </div>
      </div>

      {/* Bộ lọc lớp tài sản */}
      <div
        role="tablist"
        aria-label="Lọc danh mục theo lớp tài sản đầu tư"
        className="flex items-center gap-1 p-1 bg-[#EEF1F9] rounded-lg w-fit overflow-x-auto max-w-full"
      >
        {(
          [
            { id: 'ALL', label: 'Tất cả tài sản' },
            { id: 'term_deposit', label: 'Tiền gửi kỳ hạn' },
            { id: 'bond', label: 'Trái phiếu' },
            { id: 'equity_fund', label: 'Quỹ mở & Cổ phiếu' },
            { id: 'capital_project', label: 'Góp vốn dự án' },
          ] as Array<{ id: 'ALL' | InvestmentAssetClass; label: string }>
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={classFilter === tab.id}
            onClick={() => setClassFilter(tab.id)}
            className={`min-h-[36px] px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap shrink-0 cursor-pointer ${
              classFilter === tab.id ? 'bg-white text-[#232B78] shadow-sm' : 'text-[#475569] hover:text-[#232B78]'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* 2 Biểu đồ trực quan */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <section className="lg:col-span-5 bg-white rounded-xl border border-[#DCE2F2] p-5">
          <h2 className="text-sm font-semibold text-[#232B78]">Cơ cấu phân bổ tài sản</h2>
          <p className="text-xs text-[#6B7280] mt-0.5">Tỷ trọng theo giá trị NAV hiện tại</p>
          <div className="h-[220px] w-full mt-3">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={allocationData}
                  dataKey="value"
                  nameKey="name"
                  innerRadius={56}
                  outerRadius={88}
                  paddingAngle={2}
                >
                  {allocationData.map((entry) => (
                    <Cell key={entry.cls} fill={entry.color} />
                  ))}
                </Pie>
                <Tooltip
                  formatter={(v: unknown) => [formatVND(Number(v)), 'Giá trị NAV']}
                  contentStyle={{ borderRadius: 8, borderColor: '#DCE2F2', fontSize: 12 }}
                />
              </PieChart>
            </ResponsiveContainer>
          </div>
          <div className="mt-2 space-y-2 border-t border-[#E6EBF7] pt-3">
            {allocationData.map((a) => (
              <div key={a.cls} className="flex items-center justify-between text-xs">
                <span className="flex items-center gap-2 text-[#374151]">
                  <span className="w-2.5 h-2.5 rounded-sm" style={{ backgroundColor: a.color }} />
                  {a.name}
                </span>
                <span className="font-mono tabular-nums font-medium text-[#232B78]">
                  {formatVND(a.value, true)} ({a.pct}%)
                </span>
              </div>
            ))}
          </div>
        </section>

        <section className="lg:col-span-7 bg-white rounded-xl border border-[#DCE2F2] p-5">
          <h2 className="text-sm font-semibold text-[#232B78]">So sánh Vốn gốc vs Giá trị NAV</h2>
          <p className="text-xs text-[#6B7280] mt-0.5">Hiệu quả tăng trưởng từng mã đầu tư (triệu VND)</p>
          <div className="h-[275px] w-full mt-3">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={positionComparisonData} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E6EBF7" vertical={false} />
                <XAxis dataKey="code" tick={{ fontSize: 11, fill: '#4B5563' }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fontSize: 11, fill: '#4B5563' }} axisLine={false} tickLine={false} tickFormatter={(v) => `${v}tr`} />
                <Tooltip
                  formatter={(v: unknown, name?: string | number) => [
                    `${new Intl.NumberFormat('vi-VN').format(Number(v))} tr ₫`,
                    name === 'vonGoc' ? 'Vốn gốc' : 'Giá trị NAV',
                  ]}
                  contentStyle={{ borderRadius: 8, borderColor: '#DCE2F2', fontSize: 12 }}
                />
                <Legend wrapperStyle={{ fontSize: 12 }} formatter={(v) => (v === 'vonGoc' ? 'Vốn gốc' : 'Giá trị NAV')} />
                <Bar dataKey="vonGoc" fill="#C8D3F5" radius={[4, 4, 0, 0]} maxBarSize={32} />
                <Bar dataKey="giaTriNav" fill="#1D95D1" radius={[4, 4, 0, 0]} maxBarSize={32} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>
      </div>

      {/* Bảng chi tiết Danh mục đầu tư */}
      <section className="bg-white rounded-xl border border-[#DCE2F2] overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E6EBF7]">
          <h2 className="text-sm font-semibold text-[#232B78]">Chi tiết danh mục & Lịch đáo hạn</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-[#F7F9FC] border-b border-[#DCE2F2] text-xs text-[#4B5563]">
                <th className="px-4 py-3 text-left font-medium">Mã & Tên khoản đầu tư</th>
                <th className="px-4 py-3 text-left font-medium">Loại & Đối tác</th>
                <th className="px-4 py-3 text-right font-medium">Vốn gốc</th>
                <th className="px-4 py-3 text-right font-medium">Giá trị NAV</th>
                <th className="px-4 py-3 text-right font-medium">Lợi suất / Lãi</th>
                <th className="px-4 py-3 text-left font-medium">Giải ngân → Thiết lập dòng tiền</th>
                <th className="px-4 py-3 text-right font-medium">Nguồn sổ &amp; Thiết lập</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E6EBF7]">
              {paginatedInvestments.items.map((inv) => {
                const gain = inv.currentValue - inv.principalAmount;
                const isSheetManaged = isSheetManagedRecord(inv, 'inv-sh-');
                const isRemoved = !isActiveRecord(inv);
                return (
                  <tr
                    key={inv.id}
                    className={`hover:bg-[#EDF7FD]/40 transition-colors ${
                      inv.syncReviewRequired ? 'bg-[#FFFBEB]/55' : isRemoved ? 'bg-[#F9FAFB] opacity-80' : ''
                    }`}
                  >
                    <td className="px-4 py-3 align-top">
                      <div className="flex items-start gap-2.5">
                        <KnaEntityGlyph
                          entityId={inv.entityId}
                          entityName={entityShortName(inv.entityId)}
                          className="h-6 w-12 mt-0.5"
                        />
                        <div className="min-w-0">
                          <p className="font-mono text-xs font-semibold text-[#1577AA]">
                            {inv.code} · {entityShortName(inv.entityId)}
                          </p>
                          <p className="font-medium text-[#232B78] mt-0.5">{inv.name}</p>
                        </div>
                      </div>
                      <p className="text-[11px] text-[#6B7280] mt-0.5">
                        {isSheetManaged ? (
                          <span>
                            Nguồn: Google Sheet
                            {inv.knaRowId ? ` · ${inv.knaRowId}` : ''}
                            {inv.appEnrichedAt ? ' · Có bổ sung Web' : ''}
                          </span>
                        ) : (
                          <span className="text-[#B45309] font-medium">
                            Bản ghi nội bộ cũ · Nên chuyển lên tab {investmentTabName}
                          </span>
                        )}
                      </p>
                      {inv.note && <p className="text-xs text-[#6B7280] mt-0.5">{inv.note}</p>}
                      {inv.appEnrichmentNote && (
                        <p className="text-[11px] text-[#232B78] mt-0.5">
                          Ghi chú Web: {inv.appEnrichmentNote}
                        </p>
                      )}
                      {inv.syncReviewRequired && (
                        <div className="mt-2 p-2.5 rounded-lg bg-[#FFFBEB] border border-[#D97706]/40 text-[11px] text-[#92400E] space-y-1.5">
                          <p className="font-semibold flex items-center gap-1">
                            <AlertTriangle className="w-3.5 h-3.5 text-[#D97706] shrink-0" />
                            Cần rà soát sau đồng bộ · Đã giữ bổ sung Web
                          </p>
                          {inv.syncReviewSummary && <p>{inv.syncReviewSummary}</p>}
                          <button
                            type="button"
                            disabled={acknowledgingId === inv.id}
                            onClick={() => handleAcknowledgeReview(inv.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#232B78] hover:bg-[#2D3791] text-white font-medium disabled:opacity-50 cursor-pointer"
                          >
                            <CheckCircle2 className="w-3 h-3" />
                            {acknowledgingId === inv.id ? 'Đang xác nhận...' : 'Xác nhận đã rà soát'}
                          </button>
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 align-top text-xs">
                      <p className="font-medium text-[#111827]">{ASSET_LABELS[inv.assetClass]}</p>
                      <p className="text-[#6B7280] mt-0.5">{inv.institution}</p>
                    </td>
                    <td className="px-4 py-3 align-top text-right font-mono tabular-nums text-[#4B5563]">
                      {formatVND(inv.principalAmount)}
                    </td>
                    <td className="px-4 py-3 align-top text-right font-mono tabular-nums font-semibold text-[#232B78]">
                      <p>{formatVND(inv.currentValue)}</p>
                      <p className={`text-xs ${gain >= 0 ? 'text-[#1577AA]' : 'text-[#DC2626]'}`}>
                        {gain >= 0 ? '+' : ''}
                        {formatVND(gain, true)}
                      </p>
                    </td>
                    <td className="px-4 py-3 align-top text-right font-mono tabular-nums text-xs">
                      <p className="font-semibold text-[#232B78]">{inv.expectedYieldPct}%/năm</p>
                      <p className="text-[#1577AA] mt-0.5">Thực nhận: {formatVND(inv.realizedIncome, true)}</p>
                    </td>
                    <td className="px-4 py-3 align-top text-xs font-mono tabular-nums text-[#4B5563]">
                      <p>{formatDateVN(inv.startDate)}</p>
                      <p className="text-[#232B78] mt-0.5">
                        → {inv.maturityDate ? formatDateVN(inv.maturityDate) : 'Không có đáo hạn (Mở)'}
                      </p>
                      <p className="mt-0.5 font-sans text-[11px] text-[#232B78]">
                        {inv.maturityDate
                          ? inv.maturityAction === 'withdraw'
                            ? 'Rút tiền về quỹ'
                            : 'Mặc định tái tục gốc'
                          : 'Vị thế mở (NAV)'}
                        {' · '}Thuế/phí: {inv.estimatedTaxFeePct ?? 0}%
                      </p>
                      {inv.status !== 'active' && (
                        <p className="mt-0.5 font-sans font-medium text-[#D97706]">
                          {inv.status === 'matured' ? 'Đã đáo hạn' : 'Chờ giải ngân'}
                        </p>
                      )}
                      {isRemoved && (
                        <p className="mt-0.5 font-sans font-medium text-[#DC2626]">
                          Đã gỡ khỏi nguồn Sheet
                        </p>
                      )}
                    </td>
                    <td className="px-4 py-3 align-top text-right whitespace-nowrap text-xs">
                      <div className="flex flex-col items-end gap-1.5">
                        {investmentSourceLink.url && (
                          <a
                            href={investmentSourceLink.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            title={investmentSourceLink.helperNote}
                            className="inline-flex items-center gap-1 font-medium text-[#1577AA] hover:underline"
                          >
                            {investmentSourceLink.kind === 'exact_tab'
                              ? 'Mở tab nguồn'
                              : investmentSourceLink.kind === 'spreadsheet'
                                ? 'Mở bảng tính'
                                : 'Mở thư mục'}
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        )}
                        <button
                          type="button"
                          onClick={() => openPolicyModal(inv)}
                          className="inline-flex items-center gap-1 font-medium text-[#232B78] hover:text-[#1577AA] cursor-pointer"
                        >
                          <SlidersHorizontal className="w-3 h-3" />
                          Thiết lập dòng tiền
                        </button>
                        {!isSheetManaged && isAdmin && (
                          <button
                            type="button"
                            onClick={() => {
                              setRetiringInv(inv);
                              setRetireReason('');
                              setRetireError(null);
                            }}
                            className="text-[11px] font-medium text-[#B91C1C] hover:underline cursor-pointer"
                          >
                            Gỡ bản cũ (Audit)
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <TablePagination
          page={paginatedInvestments.page}
          pageSize={paginatedInvestments.pageSize}
          totalItems={paginatedInvestments.totalItems}
          totalPages={paginatedInvestments.totalPages}
          startIndex={paginatedInvestments.startIndex}
          endIndex={paginatedInvestments.endIndex}
          onPageChange={setPage}
          onPageSizeChange={(size) => {
            setPageSize(size);
            setPage(1);
          }}
        />
      </section>

      {/* Lịch dòng tiền đầu tư dự kiến (kết nối vào Dự báo 13 tuần) */}
      <section className="bg-white rounded-xl border border-[#DCE2F2] overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E6EBF7] flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-[#232B78]">
              Lịch dòng tiền đầu tư dự kiến (Cổ tức / Lãi / Rút vốn / Thuế phí / Tái tục)
            </h2>
            <p className="text-xs text-[#6B7280] mt-0.5">
              Kết nối trực tiếp vào Dự báo 13 tuần. Chọn "Tái tục" hoặc "Tái đầu tư" sẽ giữ tiền trong danh mục (0đ vào tiền mặt); gắn mã giao dịch thực đã nhận để chống cộng trùng.
            </p>
          </div>
          <button
            type="button"
            onClick={openCreateCfModal}
            className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[7px] bg-[#1577AA] hover:bg-[#11628E] text-white text-xs font-medium cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Thêm lịch dòng tiền
          </button>
        </div>

        {scopedCashflows.length === 0 ? (
          <p className="px-5 py-5 text-xs text-[#6B7280]">
            Chưa có lịch cổ tức, rút vốn hoặc đáo hạn nào. Cổ phiếu &amp; chứng chỉ quỹ hiện chỉ thể hiện ở NAV.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-[#F7F9FC] border-b border-[#DCE2F2] text-[#4B5563]">
                  <th className="px-4 py-2.5 text-left font-medium">Ngày & Khoản ĐT</th>
                  <th className="px-3 py-2.5 text-left font-medium">Loại sự kiện</th>
                  <th className="px-3 py-2.5 text-right font-medium">Giá trị gộp</th>
                  <th className="px-3 py-2.5 text-right font-medium">Thuế / Phí</th>
                  <th className="px-3 py-2.5 text-right font-medium">Ròng</th>
                  <th className="px-3 py-2.5 text-left font-medium">Hướng xử lý & Chống cộng trùng</th>
                  <th className="px-4 py-2.5 text-right font-medium">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E6EBF7]">
                {scopedCashflows.map((ev) => {
                  const isOut = ev.eventType === 'tax_or_fee';
                  const netAmt = isOut
                    ? -(ev.taxAndFeeAmount > 0 ? ev.taxAndFeeAmount : ev.grossAmount)
                    : Math.max(0, ev.grossAmount - ev.taxAndFeeAmount);
                  return (
                    <tr key={ev.id} className="hover:bg-[#F7F9FC]">
                      <td className="px-4 py-2.5 font-mono">
                        <p className="font-semibold text-[#232B78]">{formatDateVN(ev.scheduledDate)}</p>
                        <p className="text-[11px] text-[#1577AA]">{ev.investmentCode}</p>
                      </td>
                      <td className="px-3 py-2.5">
                        <p className="font-medium text-[#111827]">{CF_EVENT_LABELS[ev.eventType]}</p>
                        {ev.note && <p className="text-[11px] text-[#6B7280]">{ev.note}</p>}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums text-[#374151]">
                        {formatVND(ev.grossAmount, true)}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums text-[#6B7280]">
                        {ev.taxAndFeeAmount > 0 ? formatVND(ev.taxAndFeeAmount, true) : '0 ₫'}
                      </td>
                      <td
                        className={`px-3 py-2.5 text-right font-mono tabular-nums font-semibold ${
                          ev.handling !== 'withdraw_to_cash' || ev.settledTransactionId
                            ? 'text-[#9CA3AF]'
                            : netAmt >= 0
                              ? 'text-[#1577AA]'
                              : 'text-[#DC2626]'
                        }`}
                      >
                        {ev.handling !== 'withdraw_to_cash' || ev.settledTransactionId
                          ? '0 ₫ (loại trừ)'
                          : `${netAmt >= 0 ? '+' : ''}${formatVND(netAmt, true)}`}
                      </td>
                      <td className="px-3 py-2.5">
                        <p className="font-medium text-[#232B78]">{CF_HANDLING_LABELS[ev.handling]}</p>
                        {ev.settledTransactionId && (
                          <p className="text-[11px] font-mono text-[#1577AA]">
                            Đã đối chiếu GD thực: {ev.settledTransactionId}
                          </p>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => openEditCfModal(ev)}
                          className="text-[#1577AA] hover:text-[#1577AA] font-medium mr-3 inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Edit3 className="w-3 h-3" />
                          Sửa
                        </button>
                        <button
                          type="button"
                          onClick={() => removeInvestmentCashflow(ev.id)}
                          aria-label="Xóa lịch dòng tiền đầu tư"
                          className="text-[#6B7280] hover:text-[#DC2626] align-middle cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5 inline" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Dòng tiền khác liên quan đến đầu tư từ Google Sheet */}
      {otherFinanceTx.length > 0 && (
        <section className="bg-white rounded-xl border border-[#DCE2F2] p-5">
          <h2 className="text-sm font-semibold text-[#232B78]">
            Nhật ký Dòng tiền khác (Giải ngân & Thu lãi thực tế từ sổ giao dịch)
          </h2>
          <div className="mt-3 divide-y divide-[#E6EBF7]">
            {otherFinanceTx.map((tx) => (
              <div key={tx.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div>
                  <span className="font-mono text-[#232B78] font-semibold">{formatDateVN(tx.date)}</span>
                  <span className="mx-2 text-[#9CA3AF]">·</span>
                  <span className="font-mono text-[#6B7280]">{tx.id}</span>
                  <span className="mx-2 text-[#9CA3AF]">·</span>
                  <span className="text-[#111827]">{tx.description}</span>
                </div>
                <span
                  className={`font-mono tabular-nums font-semibold ${
                    tx.direction === 'inflow' ? 'text-[#1577AA]' : 'text-[#DC2626]'
                  }`}
                >
                  {tx.direction === 'inflow' ? '+' : '-'}
                  {formatVND(tx.amount)}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Modal chỉ chỉnh sửa CHÍNH SÁCH VẬN HÀNH TRÊN WEB (không tạo nguồn cạnh tranh sổ gốc Sheet) */}
      {editingPolicyInv && (
        <div
          className="fixed inset-0 z-50 bg-[#232B78]/55 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label={`Chính sách vận hành Web cho ${editingPolicyInv.code}`}
          onClick={() => setEditingPolicyInv(null)}
        >
          <div
            ref={policyModalRef}
            tabIndex={-1}
            className="w-full max-w-lg max-h-[92vh] overflow-y-auto bg-white rounded-xl border border-[#DCE2F2] focus:outline-none"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-6 py-4 border-b border-[#DCE2F2] flex items-center justify-between gap-2">
              <div>
                <h2 className="font-editorial text-lg font-semibold text-[#232B78]">
                  Thiết lập dòng tiền · {editingPolicyInv.code}
                </h2>
                <p className="text-xs text-[#475569] mt-0.5">
                  Chỉ cập nhật thiết lập dòng tiền trên Web; tự động bảo toàn trong mọi lần đồng bộ Google Sheets.
                </p>
              </div>
              <button
                type="button"
                aria-label="Đóng hộp thoại thiết lập dòng tiền"
                onClick={() => setEditingPolicyInv(null)}
                className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-lg text-[#475569] hover:bg-[#F7F9FC] cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSavePolicy} className="p-6 space-y-4 text-xs">
              {policyError && (
                <div className="p-3 rounded-lg bg-[#FEF2F2] text-[#B91C1C] border border-[#DC2626]/30">
                  {policyError}
                </div>
              )}

              {/* Tóm tắt số liệu Sổ gốc (Chỉ đọc — sửa trên Google Sheet) */}
              <div className="p-3.5 rounded-lg bg-[#F7F9FC] border border-[#DCE2F2] space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-[#232B78]">
                    Sổ gốc từ Google Sheets (chỉ đọc trên Web)
                  </span>
                  {investmentSourceLink.url && (
                    <a
                      href={investmentSourceLink.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      title={investmentSourceLink.helperNote}
                      className="inline-flex items-center gap-1 text-[#1577AA] hover:underline font-medium"
                    >
                      {investmentSourceLink.label}
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                </div>
                <p className="text-[#111827] font-medium">{editingPolicyInv.name}</p>
                <p className="font-mono text-[#475569]">
                  Vốn gốc: {formatVND(editingPolicyInv.principalAmount, true)} · NAV:{' '}
                  {formatVND(editingPolicyInv.currentValue, true)} · Đáo hạn:{' '}
                  {editingPolicyInv.maturityDate ? formatDateVN(editingPolicyInv.maturityDate) : 'Mở (CP/CCQ)'}
                </p>
              </div>

              <div>
                <label htmlFor="policy-maturity-action" className="block font-medium text-[#1F2937] mb-1">
                  Hướng xử lý khi đáo hạn
                </label>
                <select
                  id="policy-maturity-action"
                  value={policyMaturityAction}
                  disabled={!editingPolicyInv.maturityDate}
                  onChange={(e) => setPolicyMaturityAction(e.target.value as InvestmentMaturityAction)}
                  className="w-full min-h-[38px] px-3 py-2 border border-[#DCE2F2] rounded-[7px] bg-white disabled:bg-[#F3F4F6] disabled:text-[#475569] focus:outline-none focus:border-[#1577AA]"
                >
                  {(Object.entries(MATURITY_ACTION_LABELS) as Array<[InvestmentMaturityAction, string]>).map(
                    ([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ),
                  )}
                </select>
                {!editingPolicyInv.maturityDate && (
                  <p className="mt-1 text-xs text-[#475569]">
                    Vị thế không có ngày đáo hạn (cổ phiếu / chứng chỉ quỹ) chỉ theo dõi ở NAV; muốn đưa dòng tiền rút vốn vào Dự báo 13 tuần hãy lập lịch ở bảng Lịch dòng tiền đầu tư.
                  </p>
                )}
              </div>

              <div>
                <label htmlFor="policy-tax-fee" className="block font-medium text-[#1F2937] mb-1">
                  Thuế / phí ước tính khi rút vốn hoặc nhận cổ tức (0% – 50%)
                </label>
                <input
                  id="policy-tax-fee"
                  type="text"
                  value={policyTaxFeePct}
                  onChange={(e) => setPolicyTaxFeePct(e.target.value)}
                  placeholder="5"
                  className="w-full min-h-[38px] px-3 py-2 border border-[#DCE2F2] rounded-[7px] font-mono focus:outline-none focus:border-[#1577AA]"
                />
              </div>

              <div>
                <label htmlFor="policy-note" className="block font-medium text-[#1F2937] mb-1">
                  Ghi chú theo dõi dòng tiền (tùy chọn)
                </label>
                <textarea
                  id="policy-note"
                  rows={2}
                  maxLength={400}
                  value={policyNote}
                  onChange={(e) => setPolicyNote(e.target.value)}
                  placeholder="VD: Giữ dài hạn đến hết Q2/2027, chỉ rút cổ tức tiền mặt..."
                  className="w-full px-3 py-2 border border-[#DCE2F2] rounded-[7px] focus:outline-none focus:border-[#1577AA]"
                />
              </div>

              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEditingPolicyInv(null)}
                  className="min-h-[40px] px-4 py-2 rounded-[7px] border border-[#DCE2F2] text-[#334155] hover:bg-[#F7F9FC] cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={savingPolicy}
                  className="min-h-[40px] px-4 py-2 rounded-[7px] bg-[#232B78] hover:bg-[#2D3791] text-white font-medium disabled:opacity-60 cursor-pointer"
                >
                  {savingPolicy ? 'Đang lưu...' : 'Lưu thiết lập dòng tiền'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal gỡ bản ghi nội bộ cũ (Admin, bắt buộc nhập lý do + audit log) */}
      {retiringInv && (
        <div
          className="fixed inset-0 z-50 bg-[#232B78]/55 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label={`Gỡ bản ghi nội bộ cũ ${retiringInv.code}`}
          onClick={() => setRetiringInv(null)}
        >
          <div
            ref={retireModalRef}
            tabIndex={-1}
            className="w-full max-w-md max-h-[92vh] overflow-y-auto bg-white rounded-xl border border-[#DCE2F2] focus:outline-none"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-6 py-4 border-b border-[#DCE2F2] flex items-center justify-between gap-2">
              <h2 className="font-editorial text-lg font-semibold text-[#232B78]">
                Gỡ bản ghi nội bộ cũ · {retiringInv.code}
              </h2>
              <button
                type="button"
                aria-label="Đóng hộp thoại gỡ bản ghi cũ"
                onClick={() => setRetiringInv(null)}
                className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg text-[#4B5563] hover:bg-[#F7F9FC] cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleRetireLegacy} className="p-6 space-y-4 text-xs">
              {retireError && (
                <div className="p-3 rounded-lg bg-[#FEF2F2] text-[#DC2626] border border-[#DC2626]/30">
                  {retireError}
                </div>
              )}
              <p className="text-[#4B5563] leading-relaxed">
                Bản ghi <strong>{retiringInv.code} — {retiringInv.name}</strong> được tạo thủ công trước đây và không thuộc nguồn Google Sheet. Hãy đảm bảo bạn đã nhập vị thế này vào tab <strong>{investmentTabName}</strong> trên Google Sheet trước khi gỡ để tránh mất dữ liệu.
              </p>
              <div>
                <label className="block font-medium text-[#374151] mb-1">
                  Lý do gỡ bản ghi cũ (bắt buộc ≥ 10 ký tự, lưu audit log) *
                </label>
                <textarea
                  rows={2}
                  required
                  value={retireReason}
                  onChange={(e) => setRetireReason(e.target.value)}
                  placeholder="VD: Đã nhập đầy đủ vị thế KCAP-01 lên tab Đầu tư tài chính trên Google Sheet và đồng bộ thành công."
                  className="w-full px-3 py-2 border border-[#DCE2F2] rounded-[7px] focus:outline-none focus:border-[#DC2626]"
                />
              </div>
              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setRetiringInv(null)}
                  className="px-4 py-2 rounded-[7px] border border-[#DCE2F2] text-[#4B5563] hover:bg-[#F7F9FC] cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={retiring}
                  className="px-4 py-2 rounded-[7px] bg-[#DC2626] hover:bg-[#B91C1C] text-white font-medium disabled:opacity-60 cursor-pointer"
                >
                  {retiring ? 'Đang gỡ...' : 'Xác nhận gỡ bản cũ'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal lập lịch dòng tiền đầu tư dự kiến */}
      {showCfModal && (
        <div
          className="fixed inset-0 z-50 bg-[#232B78]/55 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label={editingCfId ? 'Cập nhật lịch dòng tiền đầu tư' : 'Thêm lịch dòng tiền đầu tư dự kiến'}
          onClick={() => setShowCfModal(false)}
        >
          <div
            ref={cfModalRef}
            tabIndex={-1}
            className="w-full max-w-lg max-h-[92vh] overflow-y-auto bg-white rounded-xl border border-[#DCE2F2] focus:outline-none"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-6 py-4 border-b border-[#DCE2F2] flex items-center justify-between gap-2">
              <h2 className="font-editorial text-lg font-semibold text-[#232B78]">
                {editingCfId ? 'Cập nhật lịch dòng tiền đầu tư' : 'Thêm lịch dòng tiền đầu tư dự kiến'}
              </h2>
              <button
                type="button"
                aria-label="Đóng hộp thoại lịch dòng tiền đầu tư"
                onClick={() => setShowCfModal(false)}
                className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg text-[#4B5563] hover:bg-[#F7F9FC] cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveCf} className="p-6 space-y-4 text-xs">
              {cfError && (
                <div className="p-3 rounded-lg bg-[#FEF2F2] text-[#DC2626] border border-[#DC2626]/30">
                  {cfError}
                </div>
              )}
              <div>
                <label className="block font-medium text-[#374151] mb-1">Khoản đầu tư *</label>
                <select
                  value={cfInvestmentId}
                  onChange={(e) => setCfInvestmentId(e.target.value)}
                  className="w-full px-3 py-2 border border-[#DCE2F2] rounded-[7px] bg-white focus:outline-none focus:border-[#1D95D1]"
                  required
                >
                  {investments
                    .filter((i) => isActiveRecord(i))
                    .map((i) => (
                      <option key={i.id} value={i.id}>
                        {i.code} — {i.name}
                      </option>
                    ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-[#374151] mb-1">Loại sự kiện *</label>
                  <select
                    value={cfEventType}
                    onChange={(e) => setCfEventType(e.target.value as InvestmentCashflowEventType)}
                    className="w-full px-3 py-2 border border-[#DCE2F2] rounded-[7px] bg-white focus:outline-none focus:border-[#1D95D1]"
                  >
                    {(Object.entries(CF_EVENT_LABELS) as Array<[InvestmentCashflowEventType, string]>).map(
                      ([k, v]) => (
                        <option key={k} value={k}>
                          {v}
                        </option>
                      ),
                    )}
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-[#374151] mb-1">Ngày dự kiến *</label>
                  <input
                    type="date"
                    value={cfScheduledDate}
                    onChange={(e) => setCfScheduledDate(e.target.value)}
                    className="w-full px-3 py-2 border border-[#DCE2F2] rounded-[7px] font-mono focus:outline-none focus:border-[#1D95D1]"
                    required
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-[#374151] mb-1">Giá trị gộp (VND) *</label>
                  <input
                    type="text"
                    value={cfGrossText}
                    onChange={(e) => setCfGrossText(e.target.value)}
                    placeholder="28,000,000"
                    className="w-full px-3 py-2 border border-[#DCE2F2] rounded-[7px] font-mono focus:outline-none focus:border-[#1D95D1]"
                    required
                  />
                </div>
                <div>
                  <label className="block font-medium text-[#374151] mb-1">Thuế / Phí dự kiến (VND)</label>
                  <input
                    type="text"
                    value={cfTaxFeeText}
                    onChange={(e) => setCfTaxFeeText(e.target.value)}
                    placeholder="1,400,000"
                    className="w-full px-3 py-2 border border-[#DCE2F2] rounded-[7px] font-mono focus:outline-none focus:border-[#1D95D1]"
                  />
                </div>
              </div>
              <div>
                <label className="block font-medium text-[#374151] mb-1">Hướng xử lý dòng tiền *</label>
                <select
                  value={cfHandling}
                  onChange={(e) => setCfHandling(e.target.value as InvestmentCashflowHandling)}
                  className="w-full px-3 py-2 border border-[#DCE2F2] rounded-[7px] bg-white focus:outline-none focus:border-[#1D95D1]"
                >
                  {(Object.entries(CF_HANDLING_LABELS) as Array<[InvestmentCashflowHandling, string]>).map(
                    ([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ),
                  )}
                </select>
              </div>
              <div>
                <label className="block font-medium text-[#374151] mb-1">
                  Liên kết giao dịch thực đã ghi nhận (tùy chọn — chống cộng trùng)
                </label>
                <select
                  value={cfSettledTxId}
                  onChange={(e) => setCfSettledTxId(e.target.value)}
                  className="w-full px-3 py-2 border border-[#DCE2F2] rounded-[7px] bg-white focus:outline-none focus:border-[#1D95D1]"
                >
                  <option value="">Chưa nhận thực tế (đưa vào dự báo nếu chọn Nhận tiền mặt)</option>
                  {otherFinanceTx.map((tx) => (
                    <option key={tx.id} value={tx.id}>
                      {formatDateVN(tx.date)} · {tx.id} · {formatVND(tx.amount, true)} ({tx.description.slice(0, 42)})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-medium text-[#374151] mb-1">Ghi chú</label>
                <input
                  type="text"
                  value={cfNote}
                  maxLength={400}
                  onChange={(e) => setCfNote(e.target.value)}
                  placeholder="VD: Cổ tức tiền mặt quý 1/2027 sau thuế 5%"
                  className="w-full px-3 py-2 border border-[#DCE2F2] rounded-[7px] focus:outline-none focus:border-[#1D95D1]"
                />
              </div>
              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowCfModal(false)}
                  className="px-4 py-2 rounded-[7px] border border-[#DCE2F2] text-[#4B5563] hover:bg-[#F7F9FC] cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={savingCf}
                  className="px-4 py-2 rounded-[7px] bg-[#232B78] hover:bg-[#2D3791] text-white font-medium disabled:opacity-60 cursor-pointer"
                >
                  {savingCf ? 'Đang lưu...' : 'Lưu lịch dòng tiền'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
