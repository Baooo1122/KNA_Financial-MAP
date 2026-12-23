import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  CheckCircle2,
  ChevronRight,
  Download,
  FileWarning,
  Info,
  Layers,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  TrendingUp,
  X,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  LabelList,
  Line,
  LineChart,
  Pie,
  PieChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { InfoTooltip } from './InfoTooltip.tsx';
import { useAccessibleDialog } from '../hooks/useAccessibleDialog.ts';
import type {
  CashSourceBucket,
  ExecutiveFinancialOverviewResult,
  ExecutiveInsightItem,
  ExecutiveKpiCardData,
  ExecutiveTimeRange,
  NineTabSourceStatus,
} from '../domain/financialOverview.ts';
import type {
  CashSourceDimension,
  ExecutiveDashboardLens,
  ForecastScenarioPreset,
  LegalEntity,
  UserProfile,
} from '../domain/types.ts';
import type { ArchiveDrilldown, MainTabId } from '../context/FinanceContext.tsx';

type DisplayUnit = 'million' | 'billion' | 'vnd';

const DONUT_PALETTE = [
  '#232B78', // KNA Indigo
  '#1D95D2', // KNA Cyan
  '#E08642', // KNA Orange
  '#10B981', // Emerald
  '#6366F1', // Soft Indigo
  '#0EA5E9', // Sky
  '#94A3B8', // Muted Slate (for Unallocated / Other)
];

const DIMENSION_OPTIONS: Array<{ id: CashSourceDimension; label: string }> = [
  { id: 'service_group', label: 'Nhóm dịch vụ' },
  { id: 'service_detail', label: 'Dịch vụ chi tiết' },
  { id: 'contract_type', label: 'Loại HĐ' },
  { id: 'customer', label: 'Khách hàng' },
  { id: 'entity', label: 'Pháp nhân' },
];

const RANGE_OPTIONS: Array<{ id: ExecutiveTimeRange; label: string }> = [
  { id: '3m', label: '3T' },
  { id: '6m', label: '6T' },
  { id: '12m', label: '12T' },
  { id: 'ytd', label: 'YTD' },
];

const SCENARIO_OPTIONS: Array<{ id: ForecastScenarioPreset; label: string }> = [
  { id: 'base', label: 'Cơ sở' },
  { id: 'conservative', label: 'Thận trọng' },
  { id: 'optimistic', label: 'Tích cực' },
];

function formatAmountByUnit(value: number | null, unit: DisplayUnit, signed = false): string {
  if (value === null || !Number.isFinite(value)) return 'Chưa đủ dữ liệu';
  const sign = value < 0 ? '-' : signed && value > 0 ? '+' : '';
  const abs = Math.abs(value);
  if (unit === 'billion') {
    return `${sign}${(abs / 1_000_000_000).toFixed(2)} tỷ`;
  }
  if (unit === 'million') {
    return `${sign}${(abs / 1_000_000).toLocaleString('vi-VN', {
      maximumFractionDigits: abs >= 100_000_000 ? 0 : 1,
    })} tr`;
  }
  return `${sign}${Math.round(abs).toLocaleString('vi-VN')} đ`;
}

function formatAxisTick(value: number, unit: DisplayUnit): string {
  if (!Number.isFinite(value)) return '0';
  if (unit === 'billion') return `${(value / 1_000_000_000).toFixed(1)}tỷ`;
  if (unit === 'million') return `${Math.round(value / 1_000_000)}tr`;
  if (Math.abs(value) >= 1_000_000_000) return `${(value / 1_000_000_000).toFixed(1)}tỷ`;
  if (Math.abs(value) >= 1_000_000) return `${Math.round(value / 1_000_000)}tr`;
  return `${Math.round(value)}`;
}

function MiniSparkline({ points, color }: { points: number[]; color: string }) {
  if (points.length < 3) return null;
  const min = Math.min(...points);
  const max = Math.max(...points);
  const span = max - min || 1;
  const w = 68;
  const h = 22;
  const coords = points.map((v, i) => {
    const x = (i / (points.length - 1)) * (w - 4) + 2;
    const y = h - 3 - ((v - min) / span) * (h - 6);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  return (
    <svg
      width={w}
      height={h}
      viewBox={`0 0 ${w} ${h}`}
      className="shrink-0 overflow-visible"
      aria-hidden="true"
    >
      <polyline
        fill="none"
        stroke={color}
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
        points={coords.join(' ')}
      />
    </svg>
  );
}

export interface FinancialOverviewProps {
  overview: ExecutiveFinancialOverviewResult;
  lens: ExecutiveDashboardLens;
  user: UserProfile;
  entities: LegalEntity[];
  entityFilter: string;
  onChangeEntityFilter: (entityId: string) => void;
  selectedMonthKey: string;
  availableMonthOptions: string[];
  onChangeMonthKey: (monthKey: string) => void;
  selectedRange: ExecutiveTimeRange;
  onChangeRange: (range: ExecutiveTimeRange) => void;
  selectedDimension: CashSourceDimension;
  onChangeDimension: (dim: CashSourceDimension) => void;
  selectedScenario: ForecastScenarioPreset;
  onChangeScenario: (scenario: ForecastScenarioPreset) => void;
  isSyncing: boolean;
  lastSyncedAt?: string;
  nineTabSources: NineTabSourceStatus[];
  nineTabError?: string | null;
  onSyncNow: () => void;
  onNavigateTab: (tab: MainTabId) => void;
  onOpenArchive: (drilldown: ArchiveDrilldown) => void;
}

export const FinancialOverview: React.FC<FinancialOverviewProps> = ({
  overview,
  lens,
  user,
  entities,
  entityFilter,
  onChangeEntityFilter,
  selectedMonthKey,
  availableMonthOptions,
  onChangeMonthKey,
  selectedRange,
  onChangeRange,
  selectedDimension,
  onChangeDimension,
  selectedScenario,
  onChangeScenario,
  isSyncing,
  lastSyncedAt,
  nineTabSources,
  nineTabError,
  onSyncNow,
  onNavigateTab,
  onOpenArchive,
}) => {
  const [unit, setUnit] = useState<DisplayUnit>('million');
  const [centerTab, setCenterTab] = useState<'liquidity_13w' | 'bctc'>('liquidity_13w');
  const [selectedKpi, setSelectedKpi] = useState<ExecutiveKpiCardData | null>(null);
  const [selectedSourceBucket, setSelectedSourceBucket] = useState<CashSourceBucket | null>(null);
  const [showDataQualityDrawer, setShowDataQualityDrawer] = useState(false);
  const [showBridgeDrivers, setShowBridgeDrivers] = useState(false);
  const [aiNarrative, setAiNarrative] = useState<{
    source: 'gemini' | 'deterministic';
    executiveSummary: string;
    keyTakeaways: string[];
    priorityActions: string[];
  } | null>(null);
  const [isGeneratingAi, setIsGeneratingAi] = useState(false);

  const kpiDialogRef = useAccessibleDialog<HTMLDivElement>(Boolean(selectedKpi), () =>
    setSelectedKpi(null),
  );
  const dqDialogRef = useAccessibleDialog<HTMLDivElement>(showDataQualityDrawer, () =>
    setShowDataQualityDrawer(false),
  );

  const canExport = user.canExportMaster || user.role === 'admin' || user.role === 'finance';
  const isEntitySelectorRestricted = user.entityScopes.length > 0;
  const selectableEntities = useMemo(
    () =>
      isEntitySelectorRestricted
        ? entities.filter((e) => user.entityScopes.includes(e.id))
        : entities,
    [entities, isEntitySelectorRestricted, user.entityScopes],
  );

  const waterfallChartData = useMemo(
    () =>
      overview.cashFlowBridge.steps.map((s) => ({
        ...s,
        displayLabel: formatAmountByUnit(s.amount, unit, s.id !== 'opening' && s.id !== 'closing'),
      })),
    [overview.cashFlowBridge.steps, unit],
  );

  const bctcBalanceBars = useMemo(() => {
    const totals = overview.bctc.summaryTotals;
    if (!totals || totals.totalAssets <= 0) return [];
    const totalA = totals.totalAssets;
    const totalLE = totals.totalLiabilities + totals.equity || 1;
    return [
      {
        name: 'Tài sản',
        seg1Label: 'TS Ngắn hạn',
        seg1Value: totals.currentAssets,
        seg1Pct: (totals.currentAssets / totalA) * 100,
        seg1Color: '#1D95D2',
        seg2Label: 'TS Dài hạn',
        seg2Value: totals.nonCurrentAssets,
        seg2Pct: (totals.nonCurrentAssets / totalA) * 100,
        seg2Color: '#232B78',
        seg3Label: '',
        seg3Value: 0,
        seg3Pct: 0,
        seg3Color: 'transparent',
        total: totalA,
      },
      {
        name: 'Nguồn vốn',
        seg1Label: 'Nợ ngắn hạn',
        seg1Value: totals.currentLiabilities,
        seg1Pct: (totals.currentLiabilities / totalLE) * 100,
        seg1Color: '#EF4444',
        seg2Label: 'Nợ dài hạn',
        seg2Value: totals.nonCurrentLiabilities,
        seg2Pct: (totals.nonCurrentLiabilities / totalLE) * 100,
        seg2Color: '#E08642',
        seg3Label: 'Vốn CSH',
        seg3Value: totals.equity,
        seg3Pct: (totals.equity / totalLE) * 100,
        seg3Color: '#10B981',
        total: totalLE,
      },
    ];
  }, [overview.bctc.summaryTotals]);

  const handleInsightAction = (item: ExecutiveInsightItem) => {
    if (item.targetTab === 'archive' && item.targetSubTab) {
      onOpenArchive({
        subTab: item.targetSubTab,
        onlyNeedsAttention: item.category === 'risk',
        returnContext: {
          fromTab: 'dashboard',
          fromLabel: 'Tổng quan điều hành',
          note: item.title,
        },
      });
    } else {
      onNavigateTab(item.targetTab);
    }
  };

  const handleRequestAiSummary = async () => {
    if (isGeneratingAi) return;
    setIsGeneratingAi(true);
    try {
      const a1 = overview.kpis.find((k) => k.id === 'available_cash_a1')?.value ?? null;
      const inflow = overview.kpis.find((k) => k.id === 'period_inflow')?.value ?? null;
      const outflow = overview.kpis.find((k) => k.id === 'period_outflow')?.value ?? null;
      const net = overview.kpis.find((k) => k.id === 'net_cashflow')?.value ?? null;
      const overdue = overview.kpis.find((k) => k.id === 'overdue_ar')?.value ?? 0;

      // CHỈ gửi số liệu tổng hợp đã tính sẵn — TUYỆT ĐỐI không gửi dữ liệu hợp đồng chi tiết hay PII!
      const res = await fetch('/api/reports/executive-narrative', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          periodLabel: `Tháng ${overview.selectedMonthKey}`,
          comparisonLabel: 'Kỳ liền trước',
          scopeLabel: overview.scope.entityLabel,
          periodCloseLabel: overview.cashFlowBridge.isPartialMonth ? 'Đang chạy giữa kỳ' : 'Kỳ hoàn thành',
          verificationLabel: overview.cashFlowBridge.reconciliationLabel,
          actualInflow: inflow,
          actualOutflow: outflow,
          netCashflow: net,
          inflowDeltaPct: overview.kpis.find((k) => k.id === 'period_inflow')?.deltaPct ?? null,
          outflowDeltaPct: overview.kpis.find((k) => k.id === 'period_outflow')?.deltaPct ?? null,
          bookCashBalance: overview.cashFlowBridge.actualClosingTotalCash,
          verifiedAvailableCash: a1,
          potentialInvestableCash: null,
          idleCashEligible: false,
          investmentCurrentValue: 0,
          investmentWeightedYieldPct: null,
          totalExpenseIncurred: outflow ?? 0,
          totalExpenseActualPaid: outflow ?? 0,
          unplannedExpenseAmount: 0,
          unplannedExpenseCount: 0,
          arTotalRemaining: overdue,
          arOverdueAmount: overdue,
          apTotalRemaining: 0,
          topCategories: overview.cashSourceAnalysis.buckets.slice(0, 5).map((b) => ({
            category: b.label,
            incurredAmount: b.netAmount,
            sharePct: Math.round(b.sharePct * 10) / 10,
            varianceAmount: 0,
          })),
          riskAlerts: overview.insights.map((i) => `${i.title}: ${i.financialImpact}`),
          deterministicSummary: overview.insights
            .slice(0, 3)
            .map((i) => `${i.title}. ${i.whatHappened}`)
            .join(' '),
          deterministicRecommendations: overview.insights.map((i) => i.recommendedAction),
        }),
      });
      if (res.ok) {
        const json = (await res.json()) as {
          ok?: boolean;
          narrative?: {
            source: 'gemini' | 'deterministic';
            executiveSummary: string;
            keyTakeaways: string[];
            priorityActions: string[];
          };
        };
        if (json.ok && json.narrative) {
          setAiNarrative(json.narrative);
        }
      }
    } catch {
      // Fall back gracefully — deterministic insights remain visible
    } finally {
      setIsGeneratingAi(false);
    }
  };

  const handlePrintOnePager = () => {
    window.print();
  };

  const connectedSourcesCount = nineTabSources.filter((s) => s.ok).length;

  return (
    <section
      aria-label="Bảng điều hành Tài chính Tổng quan KNA Group"
      className="space-y-4 sm:space-y-5"
    >
      {/* ROW 1: Global Executive Filter Bar */}
      <div className="bg-white rounded-xl border border-[#DCE2F2] px-4 py-3.5 shadow-[0_1px_2px_rgba(35,43,120,0.04)]">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Left: Context & Selectors */}
          <div className="flex flex-wrap items-center gap-2 sm:gap-2.5">
            <div className="flex items-center gap-2 pr-2 border-r border-[#E2E8F0]">
              <span className="w-2 h-6 rounded-sm bg-[#232B78] shrink-0" aria-hidden="true" />
              <div>
                <h2 className="text-sm font-semibold text-[#232B78] leading-tight">
                  Executive Financial Overview
                </h2>
                <p className="text-[11px] text-[#64748B] leading-tight mt-0.5">
                  {lens === 'ceo'
                    ? 'Góc nhìn CEO · Tóm tắt điều hành 60 giây'
                    : lens === 'cfo'
                      ? 'Góc nhìn CFO · Thanh khoản, đối chiếu & rủi ro'
                      : 'Hợp nhất điều hành · Chuẩn kiểm soát 3 nguồn KNA'}
                </p>
              </div>
            </div>

            {/* Entity Filter (RBAC respected) */}
            <label className="inline-flex items-center gap-1.5 text-xs text-[#475569]">
              <span className="sr-only">Chọn pháp nhân</span>
              <select
                value={entityFilter}
                onChange={(e) => onChangeEntityFilter(e.target.value)}
                disabled={isEntitySelectorRestricted && selectableEntities.length <= 1}
                className="min-h-[34px] px-2.5 py-1 rounded-lg border border-[#DCE2F2] bg-[#F8FAFC] text-xs font-medium text-[#232B78] focus:outline-none focus:border-[#1D95D2] cursor-pointer disabled:opacity-60"
              >
                {!isEntitySelectorRestricted && <option value="ALL">Tất cả pháp nhân</option>}
                {selectableEntities.map((ent) => (
                  <option key={ent.id} value={ent.id}>
                    {ent.shortName}
                  </option>
                ))}
              </select>
            </label>

            {/* Period Selector */}
            <label className="inline-flex items-center gap-1.5 text-xs text-[#475569]">
              <span className="sr-only">Chọn kỳ báo cáo</span>
              <select
                value={selectedMonthKey}
                onChange={(e) => onChangeMonthKey(e.target.value)}
                className="min-h-[34px] px-2.5 py-1 rounded-lg border border-[#DCE2F2] bg-[#F8FAFC] text-xs font-mono font-medium text-[#232B78] focus:outline-none focus:border-[#1D95D2] cursor-pointer"
              >
                {availableMonthOptions.map((mk) => (
                  <option key={mk} value={mk}>
                    Kỳ {mk}
                  </option>
                ))}
              </select>
            </label>

            {/* Scenario Selector */}
            <div
              role="group"
              aria-label="Kịch bản dự báo 13 tuần"
              className="inline-flex items-center rounded-lg border border-[#DCE2F2] bg-[#F8FAFC] p-0.5 text-xs"
            >
              {SCENARIO_OPTIONS.map((sc) => (
                <button
                  key={sc.id}
                  type="button"
                  onClick={() => onChangeScenario(sc.id)}
                  aria-pressed={selectedScenario === sc.id}
                  className={`px-2 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
                    selectedScenario === sc.id
                      ? 'bg-[#232B78] text-white'
                      : 'text-[#475569] hover:text-[#232B78]'
                  }`}
                >
                  {sc.label}
                </button>
              ))}
            </div>

            {/* Unit Switcher */}
            <div
              role="group"
              aria-label="Đơn vị hiển thị tiền tệ"
              className="inline-flex items-center rounded-lg border border-[#DCE2F2] bg-[#F8FAFC] p-0.5 text-xs"
            >
              {(
                [
                  { id: 'million', label: 'Triệu đ' },
                  { id: 'billion', label: 'Tỷ đ' },
                  { id: 'vnd', label: 'VND' },
                ] as Array<{ id: DisplayUnit; label: string }>
              ).map((u) => (
                <button
                  key={u.id}
                  type="button"
                  onClick={() => setUnit(u.id)}
                  aria-pressed={unit === u.id}
                  className={`px-2 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
                    unit === u.id
                      ? 'bg-[#1D95D2] text-white'
                      : 'text-[#475569] hover:text-[#232B78]'
                  }`}
                >
                  {u.label}
                </button>
              ))}
            </div>
          </div>

          {/* Right: Data Status, Data Quality Drawer Trigger, Sync & Export */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="text-[11px] text-[#475569] flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0]">
              {overview.mode === 'demo' ? (
                <span className="font-medium text-[#B45309]">Chế độ Demo minh họa</span>
              ) : overview.dataSourceMode === 'nine_tab_live' ? (
                <span className="font-medium text-[#15803D]">
                  Live 3 nguồn ({connectedSourcesCount}/3 file)
                </span>
              ) : (
                <span className="font-medium text-[#1D95D2]">Sổ cái Live</span>
              )}
              {lastSyncedAt && (
                <>
                  <span className="text-[#CBD5E1]" aria-hidden="true">
                    ·
                  </span>
                  <span className="font-mono tabular-nums">
                    {new Date(lastSyncedAt).toLocaleTimeString('vi-VN', {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </span>
                </>
              )}
            </div>

            {overview.dataQuality.totalCount > 0 && (
              <button
                type="button"
                onClick={() => setShowDataQualityDrawer(true)}
                className="min-h-[34px] inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-[#F59E0B]/50 bg-[#FFFBEB] text-[#92400E] hover:bg-[#FEF3C7] text-xs font-semibold transition-colors cursor-pointer"
              >
                <FileWarning className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>
                  Chất lượng dữ liệu ({overview.dataQuality.totalCount})
                </span>
              </button>
            )}

            <button
              type="button"
              onClick={onSyncNow}
              disabled={isSyncing}
              className="min-h-[34px] inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-[#232B78] hover:bg-[#1B2261] text-white text-xs font-semibold transition-colors disabled:opacity-60 cursor-pointer"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>{isSyncing ? 'Đang đồng bộ...' : 'Đồng bộ 3 nguồn'}</span>
            </button>

            {canExport && (
              <button
                type="button"
                onClick={handlePrintOnePager}
                className="min-h-[34px] inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-[#DCE2F2] bg-white hover:bg-[#F8FAFC] text-[#232B78] text-xs font-semibold transition-colors cursor-pointer print:hidden"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">In 1 trang</span>
              </button>
            )}
          </div>
        </div>

        {/* Non-blocking warning if live 3-source reader returned partial error */}
        {nineTabError && overview.mode === 'live' && (
          <div className="mt-2.5 px-3 py-2 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-xs text-[#991B1B] flex items-center justify-between gap-2">
            <span className="flex items-center gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              {nineTabError}
            </span>
            <button
              type="button"
              onClick={() => onNavigateTab('admin')}
              className="font-semibold underline whitespace-nowrap cursor-pointer"
            >
              Kiểm tra link 3 nguồn
            </button>
          </div>
        )}
      </div>

      {/* ROW 2: 6 Executive KPI Cards in One Single Row on Desktop */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3.5">
        {overview.kpis.map((kpi) => {
          const sparkColor =
            kpi.tone === 'positive'
              ? '#10B981'
              : kpi.tone === 'negative'
                ? '#EF4444'
                : kpi.tone === 'warning'
                  ? '#E08642'
                  : '#1D95D2';
          const deltaToneClass =
            kpi.tone === 'positive'
              ? 'text-[#059669]'
              : kpi.tone === 'negative'
                ? 'text-[#DC2626]'
                : kpi.tone === 'warning'
                  ? 'text-[#B45309]'
                  : 'text-[#64748B]';

          return (
            <button
              key={kpi.id}
              type="button"
              onClick={() => setSelectedKpi(kpi)}
              className={`group text-left rounded-xl p-4 border transition-all cursor-pointer flex flex-col justify-between min-h-[138px] ${
                kpi.spotlight
                  ? 'bg-[#FFFBF5] border-[#E08642] ring-1 ring-[#E08642]/30'
                  : 'bg-white border-[#DCE2F2] hover:border-[#1D95D2] shadow-[0_1px_2px_rgba(35,43,120,0.03)]'
              }`}
            >
              <div className="flex items-start justify-between gap-1.5">
                <div className="flex items-center gap-1 min-w-0">
                  <span className="text-[11px] font-semibold uppercase tracking-wide text-[#475569] truncate">
                    {kpi.label}
                  </span>
                  <InfoTooltip
                    label={`Công thức ${kpi.label}`}
                    title={kpi.label}
                    content={kpi.formulaTooltip}
                  />
                </div>
                <ArrowUpRight
                  className="w-3.5 h-3.5 text-[#94A3B8] group-hover:text-[#1D95D2] shrink-0 transition-colors"
                  aria-hidden="true"
                />
              </div>

              <div className="my-2 flex items-end justify-between gap-2">
                <p
                  className={`text-xl sm:text-[22px] font-bold font-mono tabular-nums tracking-tight leading-none ${
                    kpi.value === null
                      ? 'text-[#64748B] text-base'
                      : kpi.tone === 'negative' && kpi.id !== 'period_outflow'
                        ? 'text-[#DC2626]'
                        : 'text-[#232B78]'
                  }`}
                >
                  {formatAmountByUnit(kpi.value, unit)}
                </p>
                <MiniSparkline points={kpi.sparkline} color={sparkColor} />
              </div>

              <div className="space-y-1">
                <div className="flex items-center justify-between gap-1 text-[11px]">
                  <span className={`font-mono font-semibold inline-flex items-center gap-0.5 ${deltaToneClass}`}>
                    {kpi.deltaPct !== null ? (
                      <>
                        {kpi.deltaPct >= 0 ? (
                          <ArrowUpRight className="w-3 h-3" aria-hidden="true" />
                        ) : (
                          <ArrowDownRight className="w-3 h-3" aria-hidden="true" />
                        )}
                        {kpi.deltaPct >= 0 ? '+' : ''}
                        {kpi.deltaPct.toFixed(1)}%
                      </>
                    ) : (
                      <span>{kpi.statusLabel}</span>
                    )}
                  </span>
                  {kpi.deltaPct !== null && (
                    <span className="text-[#64748B] truncate text-[10px]">vs kỳ trước</span>
                  )}
                </div>
                <p className="text-[11px] text-[#64748B] truncate" title={kpi.subLabel}>
                  {kpi.subLabel}
                </p>
              </div>
            </button>
          );
        })}
      </div>

      {/* ROW 3: 50/50 Primary Visual Row — Cash Flow Bridge Waterfall + Inflow vs Outflow Combo */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 sm:gap-5">
        {/* LEFT (50%): Cash Flow Bridge Waterfall */}
        <article className="xl:col-span-6 bg-white rounded-xl border border-[#DCE2F2] p-4 sm:p-5 flex flex-col justify-between shadow-[0_1px_2px_rgba(35,43,120,0.03)]">
          <div>
            <div className="flex flex-wrap items-start justify-between gap-2 pb-3 border-b border-[#EEF2F9]">
              <div>
                <div className="flex items-center gap-1.5">
                  <h3 className="text-sm font-semibold text-[#232B78]">
                    Cash Flow Bridge · Cầu dòng tiền ({overview.cashFlowBridge.periodLabel})
                  </h3>
                  <InfoTooltip
                    label="Giải thích Cầu dòng tiền"
                    title="Cầu dòng tiền hợp nhất Ngân hàng + Quỹ chi chung"
                    content="Bắt đầu từ Tiền đầu kỳ (Ngân hàng + Quỹ), cộng/trừ dòng tiền Hoạt động, Đầu tư, Tài trợ đã xác minh (đã loại trừ chuyển khoản nội bộ Ngân hàng ↔ Quỹ) và đối chiếu trực tiếp với Số dư thực tế cuối kỳ."
                  />
                </div>
                <p className="text-xs text-[#64748B] mt-0.5">
                  Đầu kỳ → Hoạt động → Đầu tư → Tài trợ → Cuối kỳ (chống cộng trùng quỹ)
                </p>
              </div>

              <div className="flex items-center gap-2 text-[11px]">
                <span className="inline-flex items-center gap-1 text-[#475569]">
                  <span className="w-2.5 h-2.5 rounded-xs bg-[#232B78]" /> Số dư
                </span>
                <span className="inline-flex items-center gap-1 text-[#475569]">
                  <span className="w-2.5 h-2.5 rounded-xs bg-[#10B981]" /> Dòng dương
                </span>
                <span className="inline-flex items-center gap-1 text-[#475569]">
                  <span className="w-2.5 h-2.5 rounded-xs bg-[#EF4444]" /> Dòng âm
                </span>
              </div>
            </div>

            <div className="h-[260px] mt-3">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={waterfallChartData}
                  margin={{ top: 24, right: 12, left: 4, bottom: 4 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                  <XAxis
                    dataKey="label"
                    tick={{ fill: '#475569', fontSize: 11, fontWeight: 500 }}
                    axisLine={{ stroke: '#CBD5E1' }}
                    tickLine={false}
                  />
                  <YAxis
                    tickFormatter={(v) => formatAxisTick(Number(v), unit)}
                    tick={{ fill: '#64748B', fontSize: 11 }}
                    axisLine={false}
                    tickLine={false}
                    width={54}
                  />
                  <Tooltip
                    formatter={(_val: unknown, _name: unknown, item: { payload?: (typeof waterfallChartData)[number] }) => {
                      const step = item?.payload;
                      if (!step) return ['', ''];
                      return [
                        formatAmountByUnit(
                          step.amount,
                          unit,
                          step.id !== 'opening' && step.id !== 'closing',
                        ),
                        step.label,
                      ];
                    }}
                    labelFormatter={(_label, payload) =>
                      payload?.[0]?.payload?.detail || String(_label)
                    }
                    contentStyle={{
                      borderRadius: '10px',
                      border: '1px solid #DCE2F2',
                      fontSize: '12px',
                    }}
                  />
                  <Bar dataKey="base" stackId="wf" fill="transparent" isAnimationActive={false} />
                  <Bar dataKey="delta" stackId="wf" radius={[4, 4, 4, 4]} maxBarSize={54}>
                    {waterfallChartData.map((entry) => (
                      <Cell
                        key={entry.id}
                        fill={
                          entry.tone === 'balance'
                            ? '#232B78'
                            : entry.tone === 'positive'
                              ? '#10B981'
                              : '#EF4444'
                        }
                      />
                    ))}
                    <LabelList
                      dataKey="displayLabel"
                      position="top"
                      style={{ fill: '#232B78', fontSize: 11, fontWeight: 600 }}
                    />
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Reconciliation Footer Strip */}
          <div className="mt-3 pt-3 border-t border-[#EEF2F9] space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[#475569]">
                <span>
                  Trạng thái:{' '}
                  <strong
                    className={
                      overview.cashFlowBridge.reconciliationStatus === 'verified'
                        ? 'text-[#059669]'
                        : overview.cashFlowBridge.reconciliationStatus === 'error'
                          ? 'text-[#DC2626]'
                          : 'text-[#B45309]'
                    }
                  >
                    {overview.cashFlowBridge.reconciliationLabel}
                  </strong>
                </span>
                {overview.cashFlowBridge.eliminatedBankToFundTransfer > 0 && (
                  <span>
                    Đã khử nạp quỹ:{' '}
                    <strong className="font-mono tabular-nums text-[#232B78]">
                      {formatAmountByUnit(overview.cashFlowBridge.eliminatedBankToFundTransfer, unit)}
                    </strong>
                  </span>
                )}
                {overview.cashFlowBridge.unreimbursedPersonalAdvance > 0 && (
                  <span>
                    Ứng hộ tách riêng:{' '}
                    <strong className="font-mono tabular-nums text-[#B45309]">
                      {formatAmountByUnit(overview.cashFlowBridge.unreimbursedPersonalAdvance, unit)}
                    </strong>
                  </span>
                )}
              </div>

              {overview.cashFlowBridge.discrepancyDrivers.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowBridgeDrivers((v) => !v)}
                  className="text-xs font-semibold text-[#1D95D2] hover:underline cursor-pointer"
                >
                  {showBridgeDrivers ? 'Ẩn chi tiết chênh lệch' : 'Xem nguyên nhân đối chiếu'}
                </button>
              )}
            </div>

            {showBridgeDrivers && overview.cashFlowBridge.discrepancyDrivers.length > 0 && (
              <ul className="rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] px-3 py-2 text-xs text-[#475569] space-y-1">
                {overview.cashFlowBridge.discrepancyDrivers.map((d, idx) => (
                  <li key={idx} className="flex items-start gap-1.5">
                    <Info className="w-3.5 h-3.5 text-[#E08642] shrink-0 mt-0.5" aria-hidden="true" />
                    <span>{d}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </article>

        {/* RIGHT (50%): Cash Inflow vs Cash Outflow Combo Chart */}
        <article className="xl:col-span-6 bg-white rounded-xl border border-[#DCE2F2] p-4 sm:p-5 flex flex-col justify-between shadow-[0_1px_2px_rgba(35,43,120,0.03)]">
          <div>
            <div className="flex flex-wrap items-start justify-between gap-2 pb-3 border-b border-[#EEF2F9]">
              <div>
                <h3 className="text-sm font-semibold text-[#232B78]">
                  Thực thu vs Thực chi & Dòng tiền ròng theo tháng
                </h3>
                <p className="text-xs text-[#64748B] mt-0.5">
                  Biến động dòng tiền thực tế bên ngoài (đánh dấu tháng dòng tiền ròng âm)
                </p>
              </div>
              <div
                role="group"
                aria-label="Khoảng thời gian lịch sử"
                className="inline-flex items-center rounded-lg border border-[#DCE2F2] bg-[#F8FAFC] p-0.5"
              >
                {RANGE_OPTIONS.map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => onChangeRange(r.id)}
                    aria-pressed={selectedRange === r.id}
                    className={`px-2 py-0.5 rounded-md text-[11px] font-semibold transition-colors cursor-pointer ${
                      selectedRange === r.id
                        ? 'bg-[#232B78] text-white'
                        : 'text-[#475569] hover:text-[#232B78]'
                    }`}
                  >
                    {r.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="h-[260px] mt-3">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart
                  data={overview.historicalPerformance}
                  margin={{ top: 14, right: 12, left: 4, bottom: 4 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                  <XAxis
                    dataKey="label"
                    tick={{ fill: '#475569', fontSize: 11, fontWeight: 500 }}
                    axisLine={{ stroke: '#CBD5E1' }}
                    tickLine={false}
                  />
                  <YAxis
                    tickFormatter={(v) => formatAxisTick(Number(v), unit)}
                    tick={{ fill: '#64748B', fontSize: 11 }}
                    axisLine={false}
                    tickLine={false}
                    width={54}
                  />
                  <ReferenceLine y={0} stroke="#94A3B8" strokeDasharray="2 2" />
                  <Tooltip
                    formatter={(value: unknown, name: unknown) => [
                      formatAmountByUnit(Number(value), unit),
                      name === 'inflow'
                        ? 'Thực thu'
                        : name === 'outflow'
                          ? 'Thực chi'
                          : 'Dòng tiền ròng',
                    ]}
                    contentStyle={{
                      borderRadius: '10px',
                      border: '1px solid #DCE2F2',
                      fontSize: '12px',
                    }}
                  />
                  <Bar dataKey="netCashflow" name="netCashflow" maxBarSize={28} radius={[3, 3, 0, 0]}>
                    {overview.historicalPerformance.map((p) => (
                      <Cell
                        key={p.monthKey}
                        fill={p.isNegativeNet ? '#FCA5A5' : '#C7D2FE'}
                      />
                    ))}
                  </Bar>
                  <Line
                    type="monotone"
                    dataKey="inflow"
                    name="inflow"
                    stroke="#1D95D2"
                    strokeWidth={2.5}
                    dot={{ r: 3.5, fill: '#1D95D2' }}
                    activeDot={{ r: 5 }}
                  />
                  <Line
                    type="monotone"
                    dataKey="outflow"
                    name="outflow"
                    stroke="#E08642"
                    strokeWidth={2.5}
                    dot={{ r: 3.5, fill: '#E08642' }}
                    activeDot={{ r: 5 }}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="mt-3 pt-3 border-t border-[#EEF2F9] flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#475569]">
            <div className="flex items-center gap-3">
              <span className="inline-flex items-center gap-1">
                <span className="w-3 h-0.5 bg-[#1D95D2]" /> Thực thu
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-3 h-0.5 bg-[#E08642]" /> Thực chi
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded-xs bg-[#C7D2FE]" /> Ròng dương
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded-xs bg-[#FCA5A5]" /> Ròng âm
              </span>
            </div>
            {overview.historicalPerformance.some((p) => p.isPartialMonth) && (
              <span className="text-[#64748B]">
                Tháng gần nhất đang chạy giữa kỳ (chưa chốt trọn tháng)
              </span>
            )}
          </div>
        </article>
      </div>

      {/* ROW 4: 3-Column Analytical Row — Health Ratios | 13W Forecast & BCTC | Cash Source Donut */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-5">
        {/* COL 1: Financial Health Ratios + Renewal Risk */}
        <article className="lg:col-span-4 bg-white rounded-xl border border-[#DCE2F2] p-4 sm:p-5 flex flex-col justify-between shadow-[0_1px_2px_rgba(35,43,120,0.03)]">
          <div>
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-[#EEF2F9]">
              <div>
                <h3 className="text-sm font-semibold text-[#232B78]">
                  Chỉ số Sức khỏe Tài chính
                </h3>
                <p className="text-[11px] text-[#64748B] mt-0.5">
                  MRR hiện hành:{' '}
                  <strong className="font-mono tabular-nums text-[#232B78]">
                    {formatAmountByUnit(overview.healthMetrics.mrr, unit)}/tháng
                  </strong>
                </p>
              </div>
              <TrendingUp className="w-4 h-4 text-[#1D95D2] shrink-0" aria-hidden="true" />
            </div>

            <div className="grid grid-cols-2 gap-2.5 mt-3">
              {overview.healthMetrics.ratioCards.map((r) => {
                const valColor =
                  r.tone === 'positive'
                    ? 'text-[#059669]'
                    : r.tone === 'negative'
                      ? 'text-[#DC2626]'
                      : r.tone === 'warning'
                        ? 'text-[#B45309]'
                        : 'text-[#232B78]';
                return (
                  <div
                    key={r.id}
                    className="rounded-lg border border-[#E6EBF7] bg-[#F8FAFC] p-2.5 flex flex-col justify-between"
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-[11px] font-medium text-[#475569] truncate">
                        {r.label}
                      </span>
                      <InfoTooltip
                        label={`Công thức ${r.label}`}
                        title={r.label}
                        content={r.formulaTooltip}
                      />
                    </div>
                    <p
                      className={`mt-1 text-base font-bold font-mono tabular-nums ${
                        r.value === null ? 'text-xs text-[#64748B]' : valColor
                      }`}
                    >
                      {r.formattedValue}
                    </p>
                    <p
                      className="mt-0.5 text-[10px] text-[#64748B] leading-tight line-clamp-2"
                      title={r.subDetail || r.basisNote}
                    >
                      {r.subDetail || r.basisNote}
                    </p>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Renewal Risk 30 / 60 / 90 non-overlapping strip */}
          <div className="mt-4 pt-3 border-t border-[#EEF2F9]">
            <div className="flex items-center justify-between text-xs mb-2">
              <span className="font-semibold text-[#232B78]">
                Rủi ro gia hạn HĐ định kỳ (không chồng lấn)
              </span>
              <InfoTooltip
                label="Rủi ro gia hạn"
                title="Phân nhóm Renewal Risk 30/60/90 ngày"
                content="Tách rạch ròi 0–30, 31–60 và 61–90 ngày theo Ngày kết thúc hợp đồng. Hợp đồng chưa xác nhận gia hạn KHÔNG được tự cộng vào dự báo dòng tiền cam kết."
              />
            </div>
            <div className="grid grid-cols-3 gap-2">
              {overview.healthMetrics.renewalRisk.map((rb) => (
                <div
                  key={rb.bucket}
                  className={`rounded-lg border px-2.5 py-2 text-center ${
                    rb.bucket === '0_30' && rb.contractCount > 0
                      ? 'border-[#F59E0B]/60 bg-[#FFFBEB]'
                      : 'border-[#E6EBF7] bg-white'
                  }`}
                >
                  <p className="text-[10px] font-medium text-[#64748B]">{rb.label}</p>
                  <p className="text-sm font-bold font-mono tabular-nums text-[#232B78] mt-0.5">
                    {rb.contractCount} HĐ
                  </p>
                  <p className="text-[10px] font-mono tabular-nums text-[#475569]">
                    {formatAmountByUnit(rb.atRiskMrr, unit)}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </article>

        {/* COL 2: 13-Week Liquidity Forecast & BCTC Tháng Snapshot */}
        <article className="lg:col-span-4 bg-white rounded-xl border border-[#DCE2F2] p-4 sm:p-5 flex flex-col justify-between shadow-[0_1px_2px_rgba(35,43,120,0.03)]">
          <div>
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-[#EEF2F9]">
              <div
                role="tablist"
                aria-label="Chọn góc xem Dự báo 13 tuần hoặc BCTC tháng"
                className="inline-flex items-center rounded-lg bg-[#F1F5F9] p-0.5"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={centerTab === 'liquidity_13w'}
                  onClick={() => setCenterTab('liquidity_13w')}
                  className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                    centerTab === 'liquidity_13w'
                      ? 'bg-white text-[#232B78] shadow-xs'
                      : 'text-[#64748B] hover:text-[#232B78]'
                  }`}
                >
                  Thanh khoản 13T
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={centerTab === 'bctc'}
                  onClick={() => setCenterTab('bctc')}
                  className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                    centerTab === 'bctc'
                      ? 'bg-white text-[#232B78] shadow-xs'
                      : 'text-[#64748B] hover:text-[#232B78]'
                  }`}
                >
                  BCTC Tháng {overview.bctc.latestValidMonthKey ? `(${overview.bctc.latestValidMonthKey})` : ''}
                </button>
              </div>

              <button
                type="button"
                onClick={() => onNavigateTab('forecast')}
                className="text-[11px] font-semibold text-[#1D95D2] hover:underline inline-flex items-center gap-0.5 cursor-pointer"
              >
                Chi tiết
                <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>

            {centerTab === 'liquidity_13w' ? (
              <div className="mt-3 space-y-3">
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div className="rounded-lg bg-[#F8FAFC] border border-[#E6EBF7] px-3 py-2">
                    <p className="text-[11px] text-[#64748B]">Đáy dự báo ({overview.forecastTrajectory.lowestWeekLabel || '—'})</p>
                    <p
                      className={`font-mono tabular-nums font-bold text-sm mt-0.5 ${
                        overview.forecastTrajectory.deficitGap > 0
                          ? 'text-[#DC2626]'
                          : 'text-[#232B78]'
                      }`}
                    >
                      {formatAmountByUnit(overview.forecastTrajectory.lowestBalance, unit)}
                    </p>
                  </div>
                  <div className="rounded-lg bg-[#F8FAFC] border border-[#E6EBF7] px-3 py-2">
                    <p className="text-[11px] text-[#64748B]">Đệm an toàn CFO</p>
                    <p className="font-mono tabular-nums font-bold text-sm text-[#232B78] mt-0.5">
                      {formatAmountByUnit(overview.forecastTrajectory.safetyBuffer, unit)}
                    </p>
                  </div>
                </div>

                <div className="h-[220px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart
                      data={overview.forecastTrajectory.weeks}
                      margin={{ top: 8, right: 8, left: 0, bottom: 2 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                      <XAxis
                        dataKey="label"
                        tick={{ fill: '#64748B', fontSize: 10 }}
                        axisLine={{ stroke: '#CBD5E1' }}
                        tickLine={false}
                      />
                      <YAxis
                        tickFormatter={(v) => formatAxisTick(Number(v), unit)}
                        tick={{ fill: '#64748B', fontSize: 10 }}
                        axisLine={false}
                        tickLine={false}
                        width={48}
                      />
                      <Tooltip
                        formatter={(v: unknown, name: unknown) => [
                          formatAmountByUnit(Number(v), unit),
                          name === 'baseClosing'
                            ? 'Kịch bản Cơ sở'
                            : name === 'conservativeClosing'
                              ? 'Thận trọng'
                              : 'Tích cực',
                        ]}
                        contentStyle={{
                          borderRadius: '10px',
                          border: '1px solid #DCE2F2',
                          fontSize: '12px',
                        }}
                      />
                      {overview.forecastTrajectory.safetyBuffer > 0 && (
                        <ReferenceLine
                          y={overview.forecastTrajectory.safetyBuffer}
                          stroke="#EF4444"
                          strokeDasharray="4 4"
                        />
                      )}
                      <Line
                        type="monotone"
                        dataKey="optimisticClosing"
                        stroke="#10B981"
                        strokeWidth={1.6}
                        strokeDasharray="3 3"
                        dot={false}
                      />
                      <Line
                        type="monotone"
                        dataKey="baseClosing"
                        stroke="#232B78"
                        strokeWidth={2.5}
                        dot={{ r: 2.5 }}
                      />
                      <Line
                        type="monotone"
                        dataKey="conservativeClosing"
                        stroke="#E08642"
                        strokeWidth={2}
                        dot={false}
                      />
                    </LineChart>
                  </ResponsiveContainer>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#64748B]">
                  <span className="inline-flex items-center gap-1">
                    <span className="w-3 h-0.5 bg-[#232B78]" /> Cơ sở
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="w-3 h-0.5 bg-[#E08642]" /> Thận trọng
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="w-3 h-0.5 bg-[#10B981]" /> Tích cực
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="w-3 h-0.5 border-t border-dashed border-[#EF4444]" /> Đệm an toàn
                  </span>
                </div>
              </div>
            ) : overview.bctc.summaryTotals ? (
              <div className="mt-3 space-y-3">
                {/* Power BI-style Balance Sheet Horizontal Breakdown */}
                <div className="space-y-2.5">
                  {bctcBalanceBars.map((row) => (
                    <div key={row.name} className="space-y-1">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="font-semibold text-[#232B78]">{row.name}</span>
                        <span className="font-mono tabular-nums font-bold text-[#232B78]">
                          {formatAmountByUnit(row.total, unit)}
                        </span>
                      </div>
                      <div className="h-5 w-full rounded-md overflow-hidden flex bg-[#F1F5F9]">
                        {row.seg1Pct > 0 && (
                          <div
                            style={{ width: `${row.seg1Pct}%`, backgroundColor: row.seg1Color }}
                            className="h-full"
                            title={`${row.seg1Label}: ${formatAmountByUnit(row.seg1Value, unit)}`}
                          />
                        )}
                        {row.seg2Pct > 0 && (
                          <div
                            style={{ width: `${row.seg2Pct}%`, backgroundColor: row.seg2Color }}
                            className="h-full"
                            title={`${row.seg2Label}: ${formatAmountByUnit(row.seg2Value, unit)}`}
                          />
                        )}
                        {row.seg3Pct > 0 && (
                          <div
                            style={{ width: `${row.seg3Pct}%`, backgroundColor: row.seg3Color }}
                            className="h-full"
                            title={`${row.seg3Label}: ${formatAmountByUnit(row.seg3Value, unit)}`}
                          />
                        )}
                      </div>
                      <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[10px] text-[#64748B]">
                        <span>
                          {row.seg1Label}: <strong className="font-mono text-[#334155]">{formatAmountByUnit(row.seg1Value, unit)}</strong>
                        </span>
                        <span>
                          {row.seg2Label}: <strong className="font-mono text-[#334155]">{formatAmountByUnit(row.seg2Value, unit)}</strong>
                        </span>
                        {row.seg3Label && (
                          <span>
                            {row.seg3Label}: <strong className="font-mono text-[#334155]">{formatAmountByUnit(row.seg3Value, unit)}</strong>
                          </span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>

                {/* Key BCTC Ratios */}
                <div className="grid grid-cols-3 gap-2 pt-1">
                  <div className="rounded-lg bg-[#F8FAFC] border border-[#E6EBF7] p-2">
                    <p className="text-[10px] text-[#64748B]">Biên LN gộp</p>
                    <p className="text-xs font-bold font-mono tabular-nums text-[#232B78] mt-0.5">
                      {overview.bctc.summaryTotals.grossMarginPct !== null
                        ? `${overview.bctc.summaryTotals.grossMarginPct.toFixed(1)}%`
                        : '—'}
                    </p>
                  </div>
                  <div className="rounded-lg bg-[#F8FAFC] border border-[#E6EBF7] p-2">
                    <p className="text-[10px] text-[#64748B]">Biên LN ròng</p>
                    <p className="text-xs font-bold font-mono tabular-nums text-[#232B78] mt-0.5">
                      {overview.bctc.summaryTotals.netMarginPct !== null
                        ? `${overview.bctc.summaryTotals.netMarginPct.toFixed(1)}%`
                        : '—'}
                    </p>
                  </div>
                  <div className="rounded-lg bg-[#F8FAFC] border border-[#E6EBF7] p-2">
                    <p className="text-[10px] text-[#64748B]">Free Cash Flow</p>
                    <p className="text-xs font-bold font-mono tabular-nums text-[#059669] mt-0.5">
                      {formatAmountByUnit(overview.bctc.summaryTotals.freeCashFlow, unit)}
                    </p>
                  </div>
                  <div className="rounded-lg bg-[#F8FAFC] border border-[#E6EBF7] p-2">
                    <p className="text-[10px] text-[#64748B]">Current Ratio</p>
                    <p className="text-xs font-bold font-mono tabular-nums text-[#232B78] mt-0.5">
                      {overview.bctc.summaryTotals.currentRatio !== null
                        ? `${overview.bctc.summaryTotals.currentRatio.toFixed(2)}x`
                        : '—'}
                    </p>
                  </div>
                  <div className="rounded-lg bg-[#F8FAFC] border border-[#E6EBF7] p-2">
                    <p className="text-[10px] text-[#64748B]">Interest Cover</p>
                    <p className="text-xs font-bold font-mono tabular-nums text-[#232B78] mt-0.5">
                      {overview.bctc.summaryTotals.interestCoverage !== null
                        ? `${overview.bctc.summaryTotals.interestCoverage.toFixed(1)}x`
                        : '—'}
                    </p>
                  </div>
                  <div className="rounded-lg bg-[#F8FAFC] border border-[#E6EBF7] p-2">
                    <p className="text-[10px] text-[#64748B]">ROA / ROE</p>
                    <p className="text-xs font-bold font-mono tabular-nums text-[#232B78] mt-0.5">
                      {overview.bctc.summaryTotals.roaPct !== null &&
                      overview.bctc.summaryTotals.roePct !== null
                        ? `${overview.bctc.summaryTotals.roaPct.toFixed(1)}% / ${overview.bctc.summaryTotals.roePct.toFixed(1)}%`
                        : 'Chưa đủ'}
                    </p>
                  </div>
                </div>

                <p className="text-[10px] text-[#64748B] leading-snug bg-[#F8FAFC] rounded-lg px-2.5 py-1.5 border border-[#E6EBF7]">
                  {overview.bctc.consolidationDisclaimer}
                </p>
              </div>
            ) : (
              <div className="mt-6 py-8 px-4 text-center rounded-lg border border-dashed border-[#CBD5E1] bg-[#F8FAFC]">
                <Layers className="w-6 h-6 text-[#94A3B8] mx-auto mb-2" aria-hidden="true" />
                <p className="text-xs font-semibold text-[#232B78]">
                  Chưa có dòng BCTC tháng đạt kiểm định "Khớp"
                </p>
                <p className="text-[11px] text-[#64748B] mt-1">
                  {overview.bctc.quarantined.length > 0
                    ? `Đã cách ly ${overview.bctc.quarantined.length} dòng BCTC chưa cân bằng hoặc chưa đạt trạng thái "Khớp".`
                    : 'Nhập dữ liệu vào tab "BCTC tháng" trong KNA_Ke_toan (hàng 1 tiêu đề, cột O = "Khớp") để mở chỉ số BCTC.'}
                </p>
              </div>
            )}
          </div>
        </article>

        {/* COL 3: Cash Source Analysis (Donut or Bar fallback + Detail Table) */}
        <article className="lg:col-span-4 bg-white rounded-xl border border-[#DCE2F2] p-4 sm:p-5 flex flex-col justify-between shadow-[0_1px_2px_rgba(35,43,120,0.03)]">
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#EEF2F9]">
              <div>
                <h3 className="text-sm font-semibold text-[#232B78]">
                  Phân tích Nguồn thu thực tế
                </h3>
                <p className="text-[11px] text-[#64748B] mt-0.5">
                  Tổng thu ròng:{' '}
                  <strong className="font-mono tabular-nums text-[#232B78]">
                    {formatAmountByUnit(overview.cashSourceAnalysis.totalNetInflow, unit)}
                  </strong>
                  {overview.cashSourceAnalysis.totalRefunds > 0 && (
                    <span className="text-[#DC2626] ml-1">
                      (Hoàn: {formatAmountByUnit(overview.cashSourceAnalysis.totalRefunds, unit)})
                    </span>
                  )}
                </p>
              </div>

              <select
                aria-label="Chọn chiều phân tích nguồn thu"
                value={selectedDimension}
                onChange={(e) => onChangeDimension(e.target.value as CashSourceDimension)}
                className="min-h-[30px] px-2 py-1 rounded-lg border border-[#DCE2F2] bg-[#F8FAFC] text-[11px] font-medium text-[#232B78] cursor-pointer"
              >
                {DIMENSION_OPTIONS.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.label}
                  </option>
                ))}
              </select>
            </div>

            {overview.cashSourceAnalysis.buckets.length === 0 ? (
              <div className="py-10 text-center text-xs text-[#64748B]">
                Chưa có dòng tiền thu thực tế trong kỳ {selectedMonthKey}.
              </div>
            ) : (
              <>
                <div className="h-[168px] mt-2 relative">
                  <ResponsiveContainer width="100%" height="100%">
                    {overview.cashSourceAnalysis.chartMode === 'donut' ? (
                      <PieChart>
                        <Pie
                          data={overview.cashSourceAnalysis.buckets}
                          dataKey="netAmount"
                          nameKey="label"
                          cx="50%"
                          cy="50%"
                          innerRadius={48}
                          outerRadius={72}
                          paddingAngle={2}
                          onClick={(_entry, index) => {
                            const bucket = overview.cashSourceAnalysis.buckets[index];
                            if (bucket) setSelectedSourceBucket(bucket);
                          }}
                          className="cursor-pointer"
                        >
                          {overview.cashSourceAnalysis.buckets.map((b, idx) => (
                            <Cell
                              key={b.key}
                              fill={
                                b.isUnallocatedBucket
                                  ? '#94A3B8'
                                  : DONUT_PALETTE[idx % (DONUT_PALETTE.length - 1)]
                              }
                            />
                          ))}
                        </Pie>
                        <Tooltip
                          formatter={(v: unknown) => [formatAmountByUnit(Number(v), unit), 'Thu ròng']}
                          contentStyle={{
                            borderRadius: '10px',
                            border: '1px solid #DCE2F2',
                            fontSize: '12px',
                          }}
                        />
                      </PieChart>
                    ) : (
                      <BarChart
                        data={overview.cashSourceAnalysis.buckets.slice(0, 6)}
                        margin={{ top: 10, right: 8, left: 0, bottom: 0 }}
                      >
                        <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                        <XAxis dataKey="label" tick={{ fontSize: 10, fill: '#475569' }} />
                        <YAxis
                          tickFormatter={(v) => formatAxisTick(Number(v), unit)}
                          tick={{ fontSize: 10, fill: '#64748B' }}
                          width={46}
                        />
                        <ReferenceLine y={0} stroke="#94A3B8" />
                        <Tooltip
                          formatter={(v: unknown) => [formatAmountByUnit(Number(v), unit), 'Thu ròng']}
                        />
                        <Bar dataKey="netAmount" radius={[3, 3, 0, 0]}>
                          {overview.cashSourceAnalysis.buckets.slice(0, 6).map((b) => (
                            <Cell key={b.key} fill={b.netAmount >= 0 ? '#1D95D2' : '#EF4444'} />
                          ))}
                        </Bar>
                      </BarChart>
                    )}
                  </ResponsiveContainer>
                  {overview.cashSourceAnalysis.chartMode === 'donut' && (
                    <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                      <span className="text-[10px] text-[#64748B]">Tổng thu</span>
                      <span className="text-xs font-bold font-mono tabular-nums text-[#232B78]">
                        {formatAmountByUnit(overview.cashSourceAnalysis.totalNetInflow, unit)}
                      </span>
                    </div>
                  )}
                </div>

                {/* Compact Legend & Clickable Table */}
                <div className="mt-2 max-h-[160px] overflow-y-auto divide-y divide-[#F1F5F9]">
                  {overview.cashSourceAnalysis.buckets.slice(0, 6).map((b, idx) => (
                    <button
                      key={b.key}
                      type="button"
                      onClick={() => setSelectedSourceBucket(b)}
                      className={`w-full py-1.5 px-1.5 flex items-center justify-between gap-2 text-left text-xs hover:bg-[#F8FAFC] rounded-md transition-colors cursor-pointer ${
                        selectedSourceBucket?.key === b.key ? 'bg-[#EDF7FD]' : ''
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className="w-2.5 h-2.5 rounded-xs shrink-0"
                          style={{
                            backgroundColor: b.isUnallocatedBucket
                              ? '#94A3B8'
                              : DONUT_PALETTE[idx % (DONUT_PALETTE.length - 1)],
                          }}
                        />
                        <span className="truncate font-medium text-[#334155]" title={b.label}>
                          {b.label}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 shrink-0 font-mono tabular-nums">
                        <span className="font-semibold text-[#232B78]">
                          {formatAmountByUnit(b.netAmount, unit)}
                        </span>
                        <span className="text-[11px] text-[#64748B] w-11 text-right">
                          {b.sharePct.toFixed(1)}%
                        </span>
                      </div>
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>

          {selectedSourceBucket && (
            <div className="mt-2 pt-2 border-t border-[#EEF2F9] text-[11px] bg-[#F8FAFC] rounded-lg p-2.5 space-y-1.5">
              <div className="flex items-center justify-between">
                <strong className="text-[#232B78] truncate">
                  Chi tiết: {selectedSourceBucket.label} ({selectedSourceBucket.linkedStatements.length})
                </strong>
                <button
                  type="button"
                  onClick={() => setSelectedSourceBucket(null)}
                  className="text-[#64748B] hover:text-[#232B78] cursor-pointer"
                  aria-label="Đóng chi tiết nguồn thu"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="max-h-24 overflow-y-auto space-y-1">
                {selectedSourceBucket.linkedStatements.slice(0, 5).map((st, idx) => (
                  <div
                    key={`${st.statementKey}-${idx}`}
                    className="flex items-center justify-between gap-2 text-[#475569]"
                  >
                    <span className="truncate">
                      {st.contractCode} · {st.statementKey}
                    </span>
                    <span className="font-mono tabular-nums font-medium text-[#232B78] shrink-0">
                      {formatAmountByUnit(st.amount, unit)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </article>
      </div>

      {/* ROW 5: Key Insights & Recommended Actions */}
      <article className="bg-white rounded-xl border border-[#DCE2F2] p-4 sm:p-5 shadow-[0_1px_2px_rgba(35,43,120,0.03)]">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#EEF2F9]">
          <div className="flex items-center gap-2">
            <div className="w-7 h-7 rounded-lg bg-[#232B78] text-white flex items-center justify-center shrink-0">
              <Sparkles className="w-4 h-4" aria-hidden="true" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-[#232B78]">
                Key Insights & Hành động Ưu tiên
              </h3>
              <p className="text-xs text-[#64748B]">
                Xếp hạng theo tác động tài chính & hạn xử lý — bấm nút hành động để mở thẳng chứng từ nguồn
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleRequestAiSummary}
            disabled={isGeneratingAi}
            className="min-h-[32px] inline-flex items-center gap-1.5 px-3 py-1 rounded-lg border border-[#DCE2F2] bg-[#F8FAFC] hover:bg-[#EDF7FD] text-[#232B78] text-xs font-semibold transition-colors disabled:opacity-60 cursor-pointer print:hidden"
          >
            <Sparkles className="w-3.5 h-3.5 text-[#1D95D2]" aria-hidden="true" />
            <span>{isGeneratingAi ? 'Đang diễn giải...' : 'Tóm lược điều hành AI'}</span>
          </button>
        </div>

        {aiNarrative && (
          <div className="mt-3 p-3.5 rounded-lg bg-[#F0F7FF] border border-[#BFDBFE] text-xs text-[#1E3A8A] space-y-1.5">
            <div className="flex items-center justify-between">
              <strong className="font-semibold">
                Tóm lược điều hành ({aiNarrative.source === 'gemini' ? 'Gemini AI trên số liệu tổng hợp' : 'Tổng hợp tự động'})
              </strong>
              <button
                type="button"
                onClick={() => setAiNarrative(null)}
                className="text-[#475569] hover:text-[#1E3A8A] cursor-pointer"
                aria-label="Đóng tóm lược AI"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            <p className="leading-relaxed">{aiNarrative.executiveSummary}</p>
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3 mt-3.5">
          {overview.insights.map((ins) => {
            const catTone =
              ins.category === 'risk'
                ? {
                    bg: 'bg-[#FEF2F2]',
                    border: 'border-[#FECACA]',
                    text: 'text-[#B91C1C]',
                    icon: ShieldAlert,
                  }
                : ins.category === 'watch'
                  ? {
                      bg: 'bg-[#FFFBEB]',
                      border: 'border-[#FDE68A]',
                      text: 'text-[#B45309]',
                      icon: AlertTriangle,
                    }
                  : {
                      bg: 'bg-[#ECFDF5]',
                      border: 'border-[#A7F3D0]',
                      text: 'text-[#047857]',
                      icon: CheckCircle2,
                    };
            const Icon = catTone.icon;

            return (
              <div
                key={ins.id}
                className="rounded-xl border border-[#E2E8F0] bg-[#FAFBFD] p-3.5 flex flex-col justify-between gap-2.5"
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[10px] font-semibold ${catTone.bg} ${catTone.border} ${catTone.text}`}
                    >
                      <Icon className="w-3 h-3 shrink-0" aria-hidden="true" />
                      {ins.categoryLabel}
                    </span>
                    {ins.owner && (
                      <span className="text-[11px] text-[#64748B] truncate">
                        Phụ trách: {ins.owner}
                      </span>
                    )}
                  </div>
                  <h4 className="text-xs font-semibold text-[#232B78] leading-snug">
                    {ins.title}
                  </h4>
                  <dl className="space-y-1 text-[11px] text-[#475569] leading-snug">
                    <div>
                      <dt className="inline font-semibold text-[#334155]">Tác động: </dt>
                      <dd className="inline">{ins.financialImpact}</dd>
                    </div>
                    <div>
                      <dt className="inline font-semibold text-[#334155]">Nguyên nhân: </dt>
                      <dd className="inline">{ins.verifiedCause}</dd>
                    </div>
                    <div>
                      <dt className="inline font-semibold text-[#334155]">Đề xuất: </dt>
                      <dd className="inline">{ins.recommendedAction}</dd>
                    </div>
                  </dl>
                </div>

                <div className="pt-2 border-t border-[#E6EBF7] flex justify-end">
                  <button
                    type="button"
                    onClick={() => handleInsightAction(ins)}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-[#1D95D2] hover:text-[#232B78] cursor-pointer"
                  >
                    <span>{ins.actionLabel}</span>
                    <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </article>

      {/* KPI Drilldown Drawer */}
      {selectedKpi && (
        <div
          className="fixed inset-0 z-50 bg-[#232B78]/45 flex justify-end"
          role="dialog"
          aria-modal="true"
          aria-label={`Chi tiết ${selectedKpi.label}`}
          onClick={() => setSelectedKpi(null)}
        >
          <div
            ref={kpiDialogRef}
            tabIndex={-1}
            className="w-full max-w-lg bg-white h-full flex flex-col border-l border-[#DCE2F2] focus:outline-none"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-[#DCE2F2] flex items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-semibold text-[#232B78]">{selectedKpi.label}</h3>
                <p className="text-xs text-[#64748B] mt-0.5">{selectedKpi.comparisonNote}</p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedKpi(null)}
                aria-label="Đóng ngăn kéo chi tiết KPI"
                className="w-9 h-9 rounded-lg flex items-center justify-center hover:bg-[#F1F5F9] text-[#475569] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 overflow-y-auto flex-1 space-y-4">
              <div className="rounded-xl bg-[#F8FAFC] border border-[#DCE2F2] p-4">
                <p className="text-xs text-[#64748B]">Giá trị hiện tại ({overview.scope.entityLabel})</p>
                <p className="text-2xl font-bold font-mono tabular-nums text-[#232B78] mt-1">
                  {formatAmountByUnit(selectedKpi.value, unit)}
                </p>
                <p className="text-xs text-[#475569] mt-2 leading-relaxed">
                  {selectedKpi.formulaTooltip}
                </p>
              </div>

              <div className="space-y-2">
                <h4 className="text-xs font-semibold uppercase tracking-wide text-[#475569]">
                  Cấu thành dữ liệu nguồn ({selectedKpi.drilldownRows.length})
                </h4>
                {selectedKpi.drilldownRows.length === 0 ? (
                  <p className="text-xs text-[#64748B]">Không có dòng chi tiết cấu thành trong kỳ này.</p>
                ) : (
                  <div className="divide-y divide-[#EEF2F9] border border-[#E2E8F0] rounded-lg overflow-hidden">
                    {selectedKpi.drilldownRows.map((row, idx) => (
                      <div
                        key={`${row.code}-${idx}`}
                        className="px-3.5 py-2.5 bg-white flex items-center justify-between gap-3 text-xs"
                      >
                        <div className="min-w-0">
                          <p className="font-semibold text-[#232B78] truncate">{row.code}</p>
                          <p className="text-[#64748B] truncate">{row.label}</p>
                          {row.note && <p className="text-[11px] text-[#94A3B8]">{row.note}</p>}
                        </div>
                        <span className="font-mono tabular-nums font-semibold text-[#232B78] shrink-0">
                          {formatAmountByUnit(row.amount, unit)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Data Quality Diagnostics Drawer */}
      {showDataQualityDrawer && (
        <div
          className="fixed inset-0 z-50 bg-[#232B78]/45 flex justify-end"
          role="dialog"
          aria-modal="true"
          aria-label="Chẩn đoán chất lượng dữ liệu"
          onClick={() => setShowDataQualityDrawer(false)}
        >
          <div
            ref={dqDialogRef}
            tabIndex={-1}
            className="w-full max-w-xl bg-white h-full flex flex-col border-l border-[#DCE2F2] focus:outline-none"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-[#DCE2F2] flex items-center justify-between">
              <div>
                <h3 className="text-base font-semibold text-[#232B78]">
                  Chẩn đoán Chất lượng Dữ liệu ({overview.dataQuality.totalCount})
                </h3>
                <p className="text-xs text-[#64748B] mt-0.5">
                  {overview.dataQuality.highCount} mức cao · {overview.dataQuality.mediumCount} cần rà soát
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowDataQualityDrawer(false)}
                aria-label="Đóng bảng chẩn đoán chất lượng dữ liệu"
                className="w-9 h-9 rounded-lg flex items-center justify-center hover:bg-[#F1F5F9] text-[#475569] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 overflow-y-auto flex-1 space-y-3">
              {overview.dataQuality.schemaDiagnostics.map((d, idx) => (
                <div
                  key={`schema-${idx}`}
                  className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] p-3 text-xs text-[#991B1B]"
                >
                  <p className="font-semibold">
                    [{d.file} · {d.tab}] Cột: {d.columnName}
                  </p>
                  <p className="mt-0.5">{d.message}</p>
                </div>
              ))}
              {overview.dataQuality.issues.map((iss) => (
                <div
                  key={iss.id}
                  className={`rounded-lg border p-3 text-xs ${
                    iss.severity === 'high'
                      ? 'border-[#FECACA] bg-[#FEF2F2] text-[#991B1B]'
                      : 'border-[#FDE68A] bg-[#FFFBEB] text-[#92400E]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold">
                      {iss.source}
                      {iss.rowNumber ? ` · Dòng ${iss.rowNumber}` : ''}
                      {iss.recordCode ? ` · ${iss.recordCode}` : ''}
                    </span>
                    {iss.amount !== undefined && (
                      <span className="font-mono tabular-nums font-bold">
                        {formatAmountByUnit(iss.amount, unit)}
                      </span>
                    )}
                  </div>
                  <p className="mt-1">{iss.message}</p>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
