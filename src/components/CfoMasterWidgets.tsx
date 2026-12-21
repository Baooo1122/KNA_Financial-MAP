import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  Lock,
  RotateCcw,
  ShieldAlert,
  SlidersHorizontal,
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
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { CfoMasterAnalyticsResult } from '../domain/cfoExtensions.ts';
import {
  formatDateVN,
  formatVND,
  parseFinancialNumber,
} from '../domain/engine.ts';
import {
  ASSET_LIQUIDITY_TIER_META,
  IDLE_CASH_DECISION_DISCLAIMER,
  IDLE_CASH_INELIGIBLE_MESSAGE,
  type DynamicBufferWeeksOption,
  type IdleCashPolicyConfig,
  type InvestmentAssetLiquidityTier,
  type InvestmentHorizonWeeks,
} from '../domain/idleCashEngine.ts';
import {
  formatLiquidityCompact,
  formatLiquidityMetricValue,
  type LiquidityMetricStatus,
  type LiquidityWaterfallStep,
} from '../domain/liquidityMetrics.ts';
import type { ExecutiveDashboardLens } from '../domain/types.ts';

function formatCompactBn(value: number): string {
  const abs = Math.abs(value);
  if (abs >= 1_000_000_000) return `${(value / 1_000_000_000).toFixed(2)} tỷ`;
  if (abs >= 1_000_000) return `${Math.round(value / 1_000_000)} tr`;
  return formatVND(value, false);
}

function getMetricStatusTone(status: LiquidityMetricStatus): string {
  switch (status) {
    case 'verified':
      return 'text-[#15803D]';
    case 'partial':
      return 'text-[#1577AA]';
    case 'estimated':
    case 'unverified':
      return 'text-[#B45309]';
    case 'insufficient_data':
    default:
      return 'text-[#64748B]';
  }
}

function getMetricValueTone(
  value: number | null,
  classification:
    | 'balance'
    | 'restriction'
    | 'fund_control'
    | 'obligation'
    | 'available'
    | 'investable',
  status: LiquidityMetricStatus,
): string {
  if (value === null) {
    return status === 'unverified' ? 'text-[#B45309]' : 'text-[#64748B]';
  }
  switch (classification) {
    case 'restriction':
      return value > 0 ? 'text-[#B45309]' : 'text-[#1F2937]';
    case 'obligation':
      return value > 0 ? 'text-[#B91C1C]' : 'text-[#15803D]';
    case 'fund_control':
      return 'text-[#1577AA]';
    case 'investable':
      return status === 'verified' ? 'text-[#15803D]' : 'text-[#1577AA]';
    case 'available':
      return status === 'verified' ? 'text-[#15803D]' : 'text-[#232B78]';
    case 'balance':
    default:
      return 'text-[#232B78]';
  }
}

function getWaterfallBarFill(step: LiquidityWaterfallStep): string {
  if (step.id === 'book_cash') return '#232B78';
  if (step.id === 'fund_adjustment') return '#64748B';
  if (step.id === 'restricted_cash') return '#DF8B42';
  if (step.id === 'available_before_obligations') {
    return step.status === 'verified' ? '#1577AA' : '#4C64B8';
  }
  if (step.id === 'obligations_and_reserves') return '#DC2626';
  // Step 6: usable_liquidity
  if (step.value === null) return '#CBD5E1';
  return step.status === 'verified' ? '#15803D' : '#1577AA';
}

// ============================================================================
// 1. EXECUTIVE LENS BRIEF (CFO 6 QUESTIONS / CEO 5 QUESTIONS)
// ============================================================================

export function ExecutiveLensBrief({
  lens,
  analytics,
  onOpenForecast,
  onOpenAdminSources,
}: {
  lens: ExecutiveDashboardLens;
  analytics: CfoMasterAnalyticsResult;
  onOpenForecast: () => void;
  onOpenAdminSources: () => void;
}) {
  const {
    liquidity,
    sharedFund,
    accounting,
    contracts,
    reconciliation,
    forecastComparison,
    forecastVsActual,
    tabStatusSummary,
  } = analytics;
  const std = liquidity.standardized;

  if (lens === 'consolidated') {
    return (
      <div className="bg-white rounded-xl border border-[#DCE2F2] px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[#374151]">
          <span className="font-semibold text-[#232B78]">
            Hợp nhất 3 nguồn (Hợp đồng · Kế toán · Quỹ chung)
          </span>
          <span aria-hidden="true" className="text-[#CBD5E1]">·</span>
          <span>
            {std.primaryHeadlineLabel}:{' '}
            <strong className="text-[#232B78] tabular-nums">
              {formatLiquidityMetricValue(std.primaryHeadlineValue)}
            </strong>{' '}
            <span className={`font-medium ${getMetricStatusTone(std.primaryHeadlineStatus)}`}>
              ({std.primaryHeadlineStatusLabel})
            </span>
          </span>
          <span aria-hidden="true" className="text-[#CBD5E1]">·</span>
          <span>
            Cảnh báo kiểm soát:{' '}
            <strong
              className={`tabular-nums ${
                reconciliation.highSeverityCount > 0 ? 'text-[#B91C1C]' : 'text-[#15803D]'
              }`}
            >
              {reconciliation.highSeverityCount} mức cao · {reconciliation.mediumSeverityCount} cần rà
            </strong>
          </span>
          <span aria-hidden="true" className="text-[#CBD5E1]">·</span>
          <span className="text-[#475569] tabular-nums">
            {tabStatusSummary.detectedTabsCount}/{tabStatusSummary.totalExpectedTabs} sheet mở rộng
          </span>
        </div>
        {tabStatusSummary.mode === 'live_not_configured' && (
          <button
            type="button"
            onClick={onOpenAdminSources}
            className="text-xs font-medium text-[#1577AA] hover:underline inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
          >
            Gắn 3 link file nguồn nâng cấp
            <ArrowUpRight className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
    );
  }

  if (lens === 'cfo') {
    const overBudgetText =
      accounting.overBudgetCount > 0
        ? `${accounting.overBudgetCount} nhóm vượt dự toán (${formatVND(Math.abs(Math.min(0, accounting.budgetVariance)))})`
        : 'Chưa có hạng mục vượt ngân sách';
    const cfoCards = [
      {
        q: `1. ${std.primaryHeadlineLabel}?`,
        value: formatLiquidityMetricValue(std.primaryHeadlineValue),
        sub: `${std.primaryHeadlineStatusLabel} · Đã xác minh sao kê: ${formatLiquidityMetricValue(std.verifiedAvailableCash)}`,
        tone:
          std.primaryHeadlineStatus === 'verified'
            ? 'text-[#15803D]'
            : std.primaryHeadlineStatus === 'unverified'
              ? 'text-[#B45309]'
              : 'text-[#232B78]',
      },
      {
        q: '2. Tuần nào rủi ro thanh khoản?',
        value: `${forecastComparison.lowestConservative.weekLabel} (${formatCompactBn(forecastComparison.lowestConservative.amount)})`,
        sub: `Kịch bản Thận trọng · Cơ sở thấp nhất ${formatCompactBn(forecastComparison.lowestBase.amount)}`,
        tone: forecastComparison.lowestConservative.amount < 0 ? 'text-[#B91C1C]' : 'text-[#1577AA]',
      },
      {
        q: '3. Công nợ ưu tiên thu hồi?',
        value: formatVND(contracts.arAging.overdueAmount),
        sub: `${contracts.arAging.overdueRatePct}% tổng công nợ xác nhận (theo hạn gốc)`,
        tone: contracts.arAging.overdueAmount > 0 ? 'text-[#B91C1C]' : 'text-[#15803D]',
      },
      {
        q: '4. Chi phí đang vượt ngân sách?',
        value: overBudgetText,
        sub: `Sử dụng ${accounting.budgetUtilizationPct}% ngân sách kế toán · Quỹ chung ${sharedFund.utilizationPct}%`,
        tone: accounting.overBudgetCount > 0 ? 'text-[#B45309]' : 'text-[#15803D]',
      },
      {
        q: '5. Dự báo có sát thực tế không?',
        value:
          forecastVsActual.periods.length > 0
            ? `Thu khớp ${forecastVsActual.avgInflowAccuracyPct}%`
            : 'Chưa có lịch sử chốt',
        sub:
          forecastVsActual.periods.length > 0
            ? `Chi khớp ${forecastVsActual.avgOutflowAccuracyPct}% · Thu đúng/trước hạn ${forecastVsActual.avgOnTimeReceiptPct}%`
            : 'Cần đồng bộ tab Lịch sử dự báo trên File Hợp đồng',
        tone: 'text-[#232B78]',
      },
      {
        q: '6. Nghĩa vụ đã cam kết chưa trả?',
        value: formatVND(accounting.obligations.totalCommittedAndPotential),
        sub: `Đã phát sinh ${formatCompactBn(accounting.obligations.incurredAmount)} · Đã duyệt ${formatCompactBn(accounting.obligations.approvedNotIncurredAmount)}`,
        tone: 'text-[#1F2937]',
      },
    ];

    return (
      <section className="bg-white rounded-xl border border-[#DCE2F2] p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#E6EBF7]">
          <div>
            <h2 className="text-sm font-semibold text-[#232B78]">
              Tóm tắt điều hành dưới góc nhìn CFO (6 câu hỏi trọng tâm)
            </h2>
            <p className="text-xs text-[#475569] mt-0.5">
              Hợp nhất thanh khoản theo chuẩn xác minh sao kê, kiểm soát ngân sách, nghĩa vụ cam kết và đối chiếu 3 chiều.
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenForecast}
            className="text-xs font-medium text-[#1577AA] hover:underline inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
          >
            Mở Dự báo 13 tuần (3 kịch bản)
            <ArrowUpRight className="w-3.5 h-3.5" />
          </button>
        </div>
        <div className="mt-4 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-x-6 gap-y-4">
          {cfoCards.map((item) => (
            <div key={item.q} className="pt-1 border-t border-[#EEF2FA] first:border-t-0 md:border-t-0">
              <p className="text-[11px] font-medium text-[#475569]">{item.q}</p>
              <p className={`text-base font-bold mt-1 tabular-nums ${item.tone}`}>{item.value}</p>
              <p className="text-[11px] text-[#64748B] mt-0.5 leading-snug">{item.sub}</p>
            </div>
          ))}
        </div>
      </section>
    );
  }

  // CEO Lens (5 strategic questions)
  const topCostRow = [...accounting.budgetRows].sort(
    (a, b) => b.utilizationPct - a.utilizationPct,
  )[0];
  const idle = forecastComparison.idleCashWindow;
  const a2 = forecastComparison.idleCashAssessment;
  const ceoIdleValue = !a2.isEligible
    ? 'Chưa đủ điều kiện'
    : (a2.potentialInvestableCash ?? 0) > 0
      ? formatLiquidityCompact(a2.potentialInvestableCash)
      : '0 đ (Ưu tiên giữ đệm)';
  const ceoIdleSub = !a2.isEligible
    ? a2.blockedMessage ?? IDLE_CASH_INELIGIBLE_MESSAGE
    : (a2.potentialInvestableCash ?? 0) > 0
      ? `Kỳ hạn ${a2.effectiveHorizonWeeks}T (${a2.assetTierMeta.shortLabel}) · Nút thắt ${a2.bottleneckWeekLabel} · Tính riêng theo pháp nhân`
      : `Không có thặng dư vượt đệm tuần trong ${a2.effectiveHorizonWeeks}T (nút thắt ${a2.bottleneckWeekLabel})`;

  const ceoCards = [
    {
      q: '1. Giá trị hợp đồng & Đường ống tăng trưởng',
      value: formatVND(contracts.signedContractValue),
      sub: `Đã ký · Còn chờ thu ${formatCompactBn(contracts.remainingReceivable)} · Chờ ký riêng ${formatCompactBn(contracts.unsignedOrIneligibleValue)}`,
      tone: 'text-[#232B78]',
    },
    {
      q: '2. Khả năng chuyển hóa HĐ → Tiền mặt',
      value: `${contracts.cashConversionRatePct}%`,
      sub: `Thu ròng sau hoàn tiền ${formatCompactBn(contracts.netCollectedAfterRefunds)} · Thu đúng/trước hạn ${contracts.onTimeOrEarlyVsLockedPct}%`,
      tone: contracts.cashConversionRatePct >= 50 ? 'text-[#15803D]' : 'text-[#B45309]',
    },
    {
      q: '3. Mức độ phụ thuộc Top 5 khách hàng',
      value: `${contracts.top5SignedSharePct}% giá trị HĐ`,
      sub:
        contracts.top5Customers[0]
          ? `Lớn nhất: ${contracts.top5Customers[0].counterparty} (${contracts.top5Customers[0].shareOfSignedPct}%) · Top 5 chiếm ${contracts.top5ArSharePct}% công nợ`
          : 'Chưa có dữ liệu khách hàng',
      tone: contracts.top5SignedSharePct >= 75 ? 'text-[#B45309]' : 'text-[#232B78]',
    },
    {
      q: '4. Bộ phận / Hạng mục cần siết chi phí',
      value: topCostRow ? `${topCostRow.department}` : 'Chưa phát sinh vượt trần',
      sub: topCostRow
        ? `${topCostRow.category}: dùng ${topCostRow.utilizationPct}% ngân sách (${formatCompactBn(topCostRow.committedProjected)} / ${formatCompactBn(topCostRow.budgetAmount)})`
        : 'Các khoản chi nằm trong hạn mức ngân sách',
      tone: topCostRow && topCostRow.status === 'exceeded' ? 'text-[#B91C1C]' : 'text-[#1F2937]',
    },
    {
      q: '5. Thời điểm xem xét đầu tư tiền nhàn rỗi',
      value: ceoIdleValue,
      sub: ceoIdleSub,
      tone:
        idle.status === 'blocked_unverified'
          ? 'text-[#B45309]'
          : idle.hasIdleWindow
            ? 'text-[#15803D]'
            : 'text-[#475569]',
    },
  ];

  return (
    <section className="bg-white rounded-xl border border-[#DCE2F2] p-5">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#E6EBF7]">
        <div>
          <h2 className="text-sm font-semibold text-[#232B78]">
            Tóm tắt chiến lược dưới góc nhìn CEO (5 câu hỏi điều hành)
          </h2>
          <p className="text-xs text-[#475569] mt-0.5">
            Đánh giá tăng trưởng hợp đồng, chuyển hóa tiền mặt, độ tập trung khách hàng, kỷ luật chi và cửa sổ vốn nhàn rỗi đã xác minh.
          </p>
        </div>
        <button
          type="button"
          onClick={onOpenForecast}
          className="text-xs font-medium text-[#1577AA] hover:underline inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
        >
          Xem mô phỏng 13 tuần
          <ArrowUpRight className="w-3.5 h-3.5" />
        </button>
      </div>
      <div className="mt-4 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-5">
        {ceoCards.map((item) => (
          <div key={item.q}>
            <p className="text-[11px] font-medium text-[#475569]">{item.q}</p>
            <p className={`text-base font-bold mt-1 tabular-nums ${item.tone}`}>{item.value}</p>
            <p className="text-[11px] text-[#64748B] mt-0.5 leading-snug">{item.sub}</p>
          </div>
        ))}
      </div>
    </section>
  );
}

// ============================================================================
// 2. WIDGET 1: HỆ THỐNG 8 CHỈ SỐ THANH KHOẢN, WATERFALL & QUỸ CHI CHUNG
// ============================================================================

export function LiquiditySharedFundWidget({
  analytics,
  cfoSafetyBufferAmount,
  onChangeCfoSafetyBuffer,
  onOpenReconciliation,
}: {
  analytics: CfoMasterAnalyticsResult;
  cfoSafetyBufferAmount: number | null;
  onChangeCfoSafetyBuffer: (amount: number | null) => void;
  onOpenReconciliation?: () => void;
}) {
  const { liquidity, sharedFund } = analytics;
  const std = liquidity.standardized;
  const pillars = liquidity.verifiedCashflowPillars;

  const [bufferInput, setBufferInput] = useState<string>(
    cfoSafetyBufferAmount !== null ? cfoSafetyBufferAmount.toLocaleString('vi-VN') : '',
  );
  const [bufferError, setBufferError] = useState<string | null>(null);

  useEffect(() => {
    setBufferInput(
      cfoSafetyBufferAmount !== null ? cfoSafetyBufferAmount.toLocaleString('vi-VN') : '',
    );
    setBufferError(null);
  }, [cfoSafetyBufferAmount]);

  const handleApplyBuffer = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = bufferInput.trim();
    if (!trimmed) {
      setBufferError(null);
      onChangeCfoSafetyBuffer(null);
      return;
    }
    const parsed = parseFinancialNumber(trimmed);
    if (parsed === null || parsed < 0) {
      setBufferError('Vui lòng nhập số tiền VND hợp lệ (>= 0).');
      return;
    }
    setBufferError(null);
    onChangeCfoSafetyBuffer(Math.round(parsed));
  };

  const waterfallChartData = std.waterfall.map((step) => ({
    ...step,
    baseMillion: Math.round((step.chartBase / 1_000_000) * 10) / 10,
    deltaMillion: Math.round((step.chartDelta / 1_000_000) * 10) / 10,
  }));

  return (
    <div className="space-y-6">
      {/* Row 0: Verification Status Control Strip & CFO Editable Safety Buffer */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 p-4 rounded-lg bg-[#F7F9FC] border border-[#DCE2F2]">
        <div className="lg:col-span-7 flex items-start gap-3">
          {std.verificationTier === 'verified' ? (
            <CheckCircle2 className="w-4 h-4 text-[#15803D] shrink-0 mt-0.5" aria-hidden="true" />
          ) : std.verificationTier === 'partial' ? (
            <AlertTriangle className="w-4 h-4 text-[#1577AA] shrink-0 mt-0.5" aria-hidden="true" />
          ) : (
            <Lock className="w-4 h-4 text-[#B45309] shrink-0 mt-0.5" aria-hidden="true" />
          )}
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs">
              <span className="font-semibold text-[#232B78]">
                Trạng thái xác minh thanh khoản:
              </span>
              <span
                className={`font-semibold tabular-nums ${
                  std.verificationTier === 'verified'
                    ? 'text-[#15803D]'
                    : std.verificationTier === 'partial'
                      ? 'text-[#1577AA]'
                      : 'text-[#B45309]'
                }`}
              >
                {std.verificationStatusLabel}
              </span>
              {std.bankReconciliationCoveragePct !== null && (
                <span className="text-[#475569] font-mono tabular-nums">
                  ({std.bankReconciliationCoveragePct}%)
                </span>
              )}
            </div>
            <p className="text-xs text-[#475569] leading-relaxed">{std.verificationSummary}</p>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-0.5 text-[11px] text-[#475569]">
              <span>
                Quỹ chi chung:{' '}
                <strong className="text-[#232B78]">Đã nằm trong sổ TK Kế toán</strong> (điều chỉnh
                cộng trùng = 0 ₫)
              </span>
              {onOpenReconciliation && std.verificationTier !== 'verified' && (
                <button
                  type="button"
                  onClick={onOpenReconciliation}
                  className="font-semibold text-[#1577AA] hover:text-[#232B78] hover:underline inline-flex items-center gap-0.5 cursor-pointer"
                >
                  Đối chiếu sao kê ngân hàng
                  <ArrowUpRight className="w-3 h-3" aria-hidden="true" />
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Interactive CFO Safety Buffer Control */}
        <div className="lg:col-span-5 lg:border-l lg:border-[#DCE2F2] lg:pl-4">
          <div className="flex items-center justify-between gap-2 mb-1.5">
            <label
              htmlFor="cfo-safety-buffer-input"
              className="text-xs font-semibold text-[#232B78] inline-flex items-center gap-1.5"
            >
              <SlidersHorizontal className="w-3.5 h-3.5 text-[#1577AA]" aria-hidden="true" />
              Ngưỡng đệm an toàn CFO (VND)
            </label>
            {cfoSafetyBufferAmount !== null && (
              <button
                type="button"
                onClick={() => onChangeCfoSafetyBuffer(null)}
                className="text-[11px] text-[#64748B] hover:text-[#B91C1C] inline-flex items-center gap-1 cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" aria-hidden="true" />
                Xóa đệm
              </button>
            )}
          </div>
          <form onSubmit={handleApplyBuffer} className="flex items-center gap-2">
            <input
              id="cfo-safety-buffer-input"
              type="text"
              inputMode="numeric"
              value={bufferInput}
              onChange={(e) => {
                setBufferInput(e.target.value);
                if (bufferError) setBufferError(null);
              }}
              placeholder="VD: 500.000.000 (nhập mức đệm)"
              className="flex-1 min-w-0 h-9 px-2.5 rounded-[7px] border border-[#CBD5E1] bg-white text-xs font-mono tabular-nums text-[#111827] focus:outline-none focus:border-[#1577AA]"
            />
            <button
              type="submit"
              className="h-9 px-3 rounded-[7px] bg-[#232B78] hover:bg-[#1B2261] text-white text-xs font-semibold whitespace-nowrap cursor-pointer shrink-0"
            >
              Áp dụng
            </button>
          </form>
          {bufferError ? (
            <p className="text-[11px] text-[#B91C1C] mt-1">{bufferError}</p>
          ) : (
            <div className="mt-1.5 flex flex-wrap items-center justify-between gap-1.5 text-[11px] text-[#475569]">
              <span>
                {cfoSafetyBufferAmount !== null ? (
                  <>
                    Đang áp dụng:{' '}
                    <strong className="font-mono tabular-nums text-[#232B78]">
                      {formatVND(cfoSafetyBufferAmount)}
                    </strong>
                  </>
                ) : (
                  'Chưa thiết lập (lưu riêng theo pháp nhân trên trình duyệt)'
                )}
              </span>
              {std.suggestedSafetyBuffer4Weeks !== null && (
                <button
                  type="button"
                  onClick={() => onChangeCfoSafetyBuffer(std.suggestedSafetyBuffer4Weeks)}
                  className="font-medium text-[#1577AA] hover:text-[#232B78] hover:underline cursor-pointer tabular-nums"
                >
                  Dùng gợi ý 4 tuần chi ({formatCompactBn(std.suggestedSafetyBuffer4Weeks)})
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Row 1: Standardized 8-Metric Liquidity Grid (4x2) */}
      <div>
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <div>
            <h4 className="text-xs font-semibold text-[#232B78]">
              Hệ thống 8 chỉ số thanh khoản chuẩn hóa (Single Source of Truth)
            </h4>
            <p className="text-[11px] text-[#64748B]">
              Tách bạch số dư sổ sách vs đã đối chiếu sao kê, tiền hạn chế vs nghĩa vụ hoàn ứng, và điều kiện xác minh đầu tư.
            </p>
          </div>
          {std.sharedFundAudit.auditVariance !== null &&
            Math.abs(std.sharedFundAudit.auditVariance) > 1 && (
              <span className="text-[11px] font-semibold text-[#B91C1C] tabular-nums">
                Lệch đối chiếu TK quỹ ({std.sharedFundAudit.matchedFundAccountCode}):{' '}
                {formatVND(Math.abs(std.sharedFundAudit.auditVariance))}
              </span>
            )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
          {std.metrics.map((metric) => {
            const isHighlightedDecision =
              metric.key === 'verified_available_cash' ||
              metric.key === 'potential_investable_cash' ||
              metric.key === 'estimated_available_cash';
            return (
              <div
                key={metric.key}
                className={`p-3.5 rounded-lg border transition-colors ${
                  metric.value === null && metric.status === 'unverified'
                    ? 'bg-[#FFFDF9] border-[#DF8B42]/45'
                    : isHighlightedDecision
                      ? 'bg-[#F8FAFE] border-[#C8D5EE]'
                      : 'bg-white border-[#E2E8F0]'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-[#1F2937] leading-snug">
                      {metric.order}. {metric.label}
                    </p>
                    <p className="text-[10px] text-[#64748B] tracking-wide">
                      {metric.englishLabel}
                    </p>
                  </div>
                </div>
                <p
                  className={`mt-2 text-lg font-bold font-mono tabular-nums leading-tight ${getMetricValueTone(
                    metric.value,
                    metric.classification,
                    metric.status,
                  )}`}
                >
                  {formatLiquidityMetricValue(metric.value, {
                    nullLabel: metric.nullDisplayText,
                  })}
                </p>
                <p
                  className={`mt-1 text-[11px] font-semibold ${getMetricStatusTone(metric.status)}`}
                >
                  {metric.statusLabel}
                </p>
                <p className="mt-1 text-[11px] text-[#64748B] leading-snug">{metric.detail}</p>
              </div>
            );
          })}
        </div>
      </div>

      {/* Row 2: 6-Step Liquidity Waterfall Chart */}
      <div className="pt-4 border-t border-[#E6EBF7] space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h4 className="text-xs font-semibold text-[#232B78]">
              Biểu đồ Thác nước Thanh khoản (Liquidity Waterfall · triệu đ)
            </h4>
            <p className="text-[11px] text-[#64748B] mt-0.5">
              Chuỗi chuyển đổi 6 bước từ Số dư tiền theo sổ → Điều chỉnh quỹ → Tiền hạn chế → Khả dụng trước nghĩa vụ → Nghĩa vụ &amp; dự trữ → Thanh khoản có thể sử dụng.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[#475569]">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs bg-[#232B78]" aria-hidden="true" />
              Tổng / Trung gian
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs bg-[#DF8B42]" aria-hidden="true" />
              Tiền hạn chế
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs bg-[#DC2626]" aria-hidden="true" />
              Nghĩa vụ &amp; Đệm CFO
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs bg-[#15803D]" aria-hidden="true" />
              Đủ điều kiện đầu tư
            </span>
          </div>
        </div>

        <div className="h-[250px] w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={waterfallChartData}
              margin={{ top: 12, right: 16, left: 4, bottom: 8 }}
            >
              <CartesianGrid strokeDasharray="3 3" stroke="#E6EBF7" vertical={false} />
              <XAxis
                dataKey="shortLabel"
                tick={{ fontSize: 11, fill: '#334155' }}
                axisLine={false}
                tickLine={false}
                interval={0}
              />
              <YAxis
                tick={{ fontSize: 11, fill: '#64748B' }}
                axisLine={false}
                tickLine={false}
                width={56}
                tickFormatter={(v) => `${v}tr`}
              />
              <Tooltip
                cursor={{ fill: '#F1F5F9', opacity: 0.6 }}
                content={({ active, payload }) => {
                  if (!active || !payload || payload.length === 0) return null;
                  const step = payload[0]?.payload as LiquidityWaterfallStep | undefined;
                  if (!step) return null;
                  return (
                    <div className="bg-white rounded-lg border border-[#DCE2F2] p-3 text-xs shadow-sm max-w-[300px] space-y-1">
                      <p className="font-semibold text-[#232B78]">
                        Bước {step.stepOrder}: {step.label}
                      </p>
                      <p className="font-mono tabular-nums font-bold text-[#111827]">
                        {step.value !== null
                          ? `${step.kind === 'delta' && step.value > 0 ? '+' : ''}${formatVND(step.value)}`
                          : step.isLockedByVerification
                            ? 'Chưa đủ điều kiện'
                            : 'Chưa đủ dữ liệu'}
                      </p>
                      <p className={`text-[11px] font-semibold ${getMetricStatusTone(step.status)}`}>
                        {step.statusLabel}
                      </p>
                      {step.runningTotal !== null && step.kind === 'delta' && (
                        <p className="text-[11px] text-[#475569] font-mono tabular-nums">
                          Lũy kế sau bước: {formatVND(step.runningTotal)}
                        </p>
                      )}
                      {step.isLockedByVerification &&
                        step.referenceEstimateValue !== null &&
                        step.referenceEstimateValue !== undefined && (
                          <p className="text-[11px] text-[#B45309] font-mono tabular-nums">
                            Tham chiếu theo sổ (chưa xác minh):{' '}
                            {formatVND(step.referenceEstimateValue)}
                          </p>
                        )}
                      <p className="text-[11px] text-[#64748B] leading-snug pt-0.5">{step.note}</p>
                    </div>
                  );
                }}
              />
              <Bar dataKey="baseMillion" stackId="wf" fill="transparent" isAnimationActive={false} />
              <Bar
                dataKey="deltaMillion"
                stackId="wf"
                radius={[4, 4, 0, 0]}
                maxBarSize={54}
                isAnimationActive={false}
              >
                {waterfallChartData.map((step) => (
                  <Cell key={step.id} fill={getWaterfallBarFill(step)} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>

        {/* 6-Step Exact Tabular Summary Strip (readable without hover) */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
          {std.waterfall.map((step) => (
            <div
              key={step.id}
              className={`p-2.5 rounded-lg border text-xs ${
                step.isLockedByVerification
                  ? 'bg-[#FFFDF9] border-[#DF8B42]/45'
                  : 'bg-[#F8FAFC] border-[#E2E8F0]'
              }`}
            >
              <p className="text-[10px] font-medium text-[#64748B] leading-tight">
                {step.stepOrder}. {step.shortLabel}
              </p>
              <p
                className={`mt-1 text-xs font-bold font-mono tabular-nums ${
                  step.value === null
                    ? step.isLockedByVerification
                      ? 'text-[#B45309]'
                      : 'text-[#64748B]'
                    : step.kind === 'delta' && step.value < 0
                      ? 'text-[#B91C1C]'
                      : step.id === 'usable_liquidity'
                        ? 'text-[#15803D]'
                        : 'text-[#232B78]'
                }`}
              >
                {step.value !== null
                  ? `${step.kind === 'delta' && step.value > 0 ? '+' : ''}${formatCompactBn(step.value)}`
                  : step.isLockedByVerification
                    ? 'Chưa đủ điều kiện'
                    : 'Chưa đủ dữ liệu'}
              </p>
              <p className={`mt-0.5 text-[10px] leading-tight ${getMetricStatusTone(step.status)}`}>
                {step.statusLabel}
              </p>
            </div>
          ))}
        </div>
        <p className="text-[11px] text-[#64748B] leading-snug">
          {std.idleCashDisclaimer}
        </p>
      </div>

      {/* Row 3: Shared Fund Budget & Category Breakdown vs 3-Pillar Verified Cashflow */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 pt-4 border-t border-[#E6EBF7]">
        <div className="lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
            <h4 className="text-xs font-semibold text-[#232B78]">
              Kiểm soát Quỹ chi chung (Ngân sách duyệt · Đã chi · Cam kết)
            </h4>
            <span className="text-[11px] text-[#475569] tabular-nums">
              Sử dụng {sharedFund.utilizationPct}% · Còn lại {formatVND(sharedFund.remainingBudget)} · Cần cấp thêm:{' '}
              <strong className="text-[#232B78]">{formatCompactBn(sharedFund.replenishmentNeed)}</strong>
            </span>
          </div>
          {sharedFund.categoryBreakdown.length === 0 ? (
            <p className="text-xs text-[#64748B] py-4">
              Chưa có dòng dữ liệu từ tab <span className="font-medium">Kế hoạch quỹ</span>.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="border-b border-[#E6EBF7] text-[11px] text-[#475569] text-left">
                    <th className="py-2 pr-3 font-medium">Nhóm chi quỹ</th>
                    <th className="py-2 px-2 font-medium text-right">Ngân sách</th>
                    <th className="py-2 px-2 font-medium text-right">Đã chi</th>
                    <th className="py-2 px-2 font-medium text-right">Cam kết</th>
                    <th className="py-2 pl-2 font-medium text-right">Tỷ lệ dùng</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1F5F9]">
                  {sharedFund.categoryBreakdown.map((row) => (
                    <tr key={row.category} className="hover:bg-[#F8FAFC]">
                      <td className="py-2 pr-3 font-medium text-[#1F2937]">{row.category}</td>
                      <td className="py-2 px-2 text-right tabular-nums text-[#475569]">
                        {formatCompactBn(row.budget)}
                      </td>
                      <td className="py-2 px-2 text-right tabular-nums text-[#1F2937]">
                        {formatCompactBn(row.spent)}
                      </td>
                      <td className="py-2 px-2 text-right tabular-nums text-[#1577AA]">
                        {formatCompactBn(row.committed)}
                      </td>
                      <td
                        className={`py-2 pl-2 text-right font-semibold tabular-nums ${
                          row.utilizationPct > 100
                            ? 'text-[#B91C1C]'
                            : row.utilizationPct >= 85
                              ? 'text-[#B45309]'
                              : 'text-[#15803D]'
                        }`}
                      >
                        {row.utilizationPct}%
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="lg:col-span-5 lg:border-l lg:border-[#E6EBF7] lg:pl-6">
          <h4 className="text-xs font-semibold text-[#232B78] mb-2.5">
            Dòng tiền 3 hoạt động đã xác minh (Kế toán)
          </h4>
          <div className="divide-y divide-[#F1F5F9] text-xs">
            {[
              {
                label: 'Dòng tiền Hoạt động kinh doanh',
                inVal: pillars.operatingIn,
                outVal: pillars.operatingOut,
                net: pillars.operatingNet,
              },
              {
                label: 'Dòng tiền Đầu tư tài chính',
                inVal: pillars.investingIn,
                outVal: pillars.investingOut,
                net: pillars.investingNet,
              },
              {
                label: 'Dòng tiền Tài trợ / Vốn & Vay',
                inVal: pillars.financingIn,
                outVal: pillars.financingOut,
                net: pillars.financingNet,
              },
            ].map((p) => (
              <div key={p.label} className="py-2.5 flex items-center justify-between gap-3">
                <div>
                  <p className="font-medium text-[#1F2937]">{p.label}</p>
                  <p className="text-[11px] text-[#64748B] tabular-nums">
                    Thu {formatCompactBn(p.inVal)} · Chi {formatCompactBn(p.outVal)}
                  </p>
                </div>
                <span
                  className={`font-semibold tabular-nums ${
                    p.net >= 0 ? 'text-[#15803D]' : 'text-[#B91C1C]'
                  }`}
                >
                  {p.net >= 0 ? '+' : ''}
                  {formatCompactBn(p.net)}
                </span>
              </div>
            ))}
          </div>
          <div className="mt-3 pt-2.5 border-t border-[#E6EBF7] flex items-center justify-between text-[11px] text-[#475569]">
            <span>Kiểm tra chứng từ Quỹ chi chung</span>
            <span className="tabular-nums font-medium text-[#1F2937]">
              Lệch Gross: {sharedFund.grossMismatchCount} · Trùng CT: {sharedFund.duplicateVoucherCount} · Cần xác minh:{' '}
              {sharedFund.needsVerificationCount}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}

// ============================================================================
// 3. WIDGET 2: NGÂN SÁCH CHI, NGHĨA VỤ 3 TẦNG & TUỔI NỢ PHẢI TRẢ (AP AGING)
// ============================================================================

export function BudgetApObligationsWidget({
  analytics,
}: {
  analytics: CfoMasterAnalyticsResult;
}) {
  const { accounting } = analytics;
  const chartData = accounting.budgetRows.map((r) => ({
    name: r.category.length > 18 ? `${r.category.slice(0, 17)}…` : r.category,
    fullName: r.category,
    nganSach: Math.round(r.budgetAmount / 1_000_000),
    thucChi: Math.round(r.actualSpent / 1_000_000),
    duKien: Math.round(r.committedProjected / 1_000_000),
  }));

  return (
    <div className="space-y-5">
      {/* 3-Tier Obligations Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 pb-4 border-b border-[#E6EBF7]">
        <div>
          <p className="text-[11px] text-[#475569]">1. Nghĩa vụ đã phát sinh (Chưa chi)</p>
          <p className="text-base font-bold text-[#B91C1C] tabular-nums mt-0.5">
            {formatVND(accounting.obligations.incurredAmount)}
          </p>
          <p className="text-[11px] text-[#64748B]">Đã có hóa đơn / xác nhận nghĩa vụ</p>
        </div>
        <div>
          <p className="text-[11px] text-[#475569]">2. Đã duyệt chưa phát sinh</p>
          <p className="text-base font-bold text-[#1577AA] tabular-nums mt-0.5">
            {formatVND(accounting.obligations.approvedNotIncurredAmount)}
          </p>
          <p className="text-[11px] text-[#64748B]">Đã phê duyệt chủ trương, chờ thanh toán</p>
        </div>
        <div>
          <p className="text-[11px] text-[#475569]">3. Chi tiềm năng (Chờ duyệt / Nháp)</p>
          <p className="text-base font-bold text-[#475569] tabular-nums mt-0.5">
            {formatVND(accounting.obligations.potentialSpendAmount)}
          </p>
          <p className="text-[11px] text-[#64748B]">Chưa cam kết chính thức</p>
        </div>
        <div>
          <p className="text-[11px] text-[#475569]">Kiểm soát duyệt chi &amp; phân bổ sao kê</p>
          <p
            className={`text-base font-bold tabular-nums mt-0.5 ${
              accounting.unapprovedPaymentCount + accounting.overAllocatedStatementCount > 0
                ? 'text-[#B91C1C]'
                : 'text-[#15803D]'
            }`}
          >
            {accounting.unapprovedPaymentCount} chưa duyệt · {accounting.overAllocatedStatementCount} vượt sao kê
          </p>
          <p className="text-[11px] text-[#64748B] tabular-nums">
            Giá trị chi khi chưa duyệt: {formatCompactBn(accounting.unapprovedPaymentAmount)}
          </p>
        </div>
      </div>

      {/* Budget vs Actual vs Committed + AP Aging */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
            <h4 className="text-xs font-semibold text-[#232B78]">
              Ngân sách chi vs Thực chi vs Tổng chi dự kiến (triệu đ)
            </h4>
            <span className="text-[11px] text-[#475569] tabular-nums">
              Dự kiến {formatCompactBn(accounting.totalProjectedSpend)} / Ngân sách{' '}
              {formatCompactBn(accounting.totalBudget)} ({accounting.budgetUtilizationPct}%)
            </span>
          </div>
          {chartData.length === 0 ? (
            <p className="text-xs text-[#64748B] py-6">
              Chưa có dữ liệu từ tab <span className="font-medium">Ngân sách chi</span> (File Kế toán).
            </p>
          ) : (
            <div className="h-[230px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData} margin={{ top: 8, right: 12, left: 0, bottom: 8 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E6EBF7" vertical={false} />
                  <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#475569' }} />
                  <YAxis tick={{ fontSize: 11, fill: '#64748B' }} width={46} />
                  <Tooltip
                    formatter={(val, name) => [
                      `${Number(val ?? 0).toLocaleString('vi-VN')} tr`,
                      String(name ?? ''),
                    ]}
                    contentStyle={{
                      fontSize: '12px',
                      borderRadius: '8px',
                      border: '1px solid #DCE2F2',
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: '11px' }} />
                  <Bar dataKey="nganSach" name="Ngân sách" fill="#CBD5E1" radius={[3, 3, 0, 0]} />
                  <Bar dataKey="thucChi" name="Thực chi" fill="#232B78" radius={[3, 3, 0, 0]} />
                  <Bar dataKey="duKien" name="Tổng dự kiến" fill="#DF8B42" radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        <div className="lg:col-span-5 lg:border-l lg:border-[#E6EBF7] lg:pl-6">
          <div className="flex items-center justify-between gap-2 mb-2.5">
            <h4 className="text-xs font-semibold text-[#232B78]">
              Tuổi nghĩa vụ phải trả (AP Aging)
            </h4>
            <span className="text-[11px] text-[#B91C1C] font-medium tabular-nums">
              Quá hạn {accounting.apAging.overdueRatePct}% ({formatCompactBn(accounting.apAging.overdueAmount)})
            </span>
          </div>
          <div className="space-y-2.5">
            {accounting.apAging.buckets.map((b) => {
              const isOverdue = b.key !== 'current';
              return (
                <div key={b.key} className="text-xs">
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <span className="text-[#374151]">
                      {b.label}{' '}
                      <span className="text-[#64748B] tabular-nums">({b.count} khoản)</span>
                    </span>
                    <span
                      className={`font-semibold tabular-nums ${
                        isOverdue && b.amount > 0 ? 'text-[#B91C1C]' : 'text-[#1F2937]'
                      }`}
                    >
                      {formatVND(b.amount)} · {b.sharePct}%
                    </span>
                  </div>
                  <div className="h-1.5 w-full bg-[#EEF2FA] rounded-full overflow-hidden">
                    <div
                      className={`h-full rounded-full ${
                        b.key === 'current'
                          ? 'bg-[#1577AA]'
                          : b.key === 'd1_30'
                            ? 'bg-[#D97706]'
                            : 'bg-[#DC2626]'
                      }`}
                      style={{ width: `${Math.min(100, Math.max(b.amount > 0 ? 4 : 0, b.sharePct))}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}

// ============================================================================
// 4. WIDGET 3: CÔNG NỢ AR AGING (HẠN GỐC), TOP 5 KHÁCH HÀNG & ĐIỀU CHỈNH THU
// ============================================================================

export function ArAgingTop5Widget({
  analytics,
}: {
  analytics: CfoMasterAnalyticsResult;
}) {
  const { contracts } = analytics;

  return (
    <div className="space-y-5">
      {/* Top KPI Row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 pb-4 border-b border-[#E6EBF7]">
        <div>
          <p className="text-[11px] text-[#475569]">Giá trị HĐ đã ký / Còn chờ thu</p>
          <p className="text-base font-bold text-[#232B78] tabular-nums mt-0.5">
            {formatCompactBn(contracts.signedContractValue)}{' '}
            <span className="text-xs font-normal text-[#475569]">
              / chờ thu {formatCompactBn(contracts.remainingReceivable)}
            </span>
          </p>
          <p className="text-[11px] text-[#64748B] tabular-nums">
            Tách riêng {contracts.unsignedOrIneligibleCount} HĐ chưa ký/đủ ĐK ({formatCompactBn(contracts.unsignedOrIneligibleValue)})
          </p>
        </div>
        <div>
          <p className="text-[11px] text-[#475569]">Chuyển hóa HĐ → Tiền mặt (Sau hoàn tiền)</p>
          <p className="text-base font-bold text-[#15803D] tabular-nums mt-0.5">
            {contracts.cashConversionRatePct}%
          </p>
          <p className="text-[11px] text-[#64748B] tabular-nums">
            Thu ròng {formatCompactBn(contracts.netCollectedAfterRefunds)} · Đúng/trước hạn {contracts.onTimeOrEarlyVsLockedPct}%
          </p>
        </div>
        <div>
          <p className="text-[11px] text-[#475569]">Hoàn tiền &amp; Khoản thu có rủi ro</p>
          <p className="text-base font-bold text-[#B45309] tabular-nums mt-0.5">
            {formatVND(contracts.adjustments.totalRefunds)}
          </p>
          <p className="text-[11px] text-[#64748B] tabular-nums">
            Rủi ro {formatCompactBn(contracts.adjustments.riskyReceiptAmount)} · Thu vượt {formatCompactBn(contracts.adjustments.overpaymentTotal)}
          </p>
        </div>
        <div>
          <p className="text-[11px] text-[#475569]">Tiền chưa phân bổ &amp; Quá hạn theo hạn gốc</p>
          <p className="text-base font-bold text-[#B91C1C] tabular-nums mt-0.5">
            {contracts.arAging.overdueRatePct}% quá hạn
          </p>
          <p className="text-[11px] text-[#64748B] tabular-nums">
            Chưa phân bổ {formatCompactBn(contracts.adjustments.unallocatedCash)}
            {contracts.arAging.shiftedButKeptOverdueCount > 0
              ? ` · ${contracts.arAging.shiftedButKeptOverdueCount} đợt dời lịch vẫn giữ quá hạn`
              : ''}
          </p>
        </div>
      </div>

      {/* AR Aging + Service Group & Top 5 Customers */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-5 space-y-4">
          <div>
            <div className="flex items-center justify-between gap-2 mb-2">
              <h4 className="text-xs font-semibold text-[#232B78]">
                Phân tích tuổi nợ phải thu (AR Aging theo hạn gốc)
              </h4>
              <span className="text-[11px] text-[#475569] tabular-nums">
                Tổng {formatCompactBn(contracts.arAging.totalConfirmedAr)}
              </span>
            </div>
            <div className="space-y-2">
              {contracts.arAging.buckets.map((b) => (
                <div key={b.key} className="text-xs">
                  <div className="flex items-center justify-between gap-2 mb-0.5">
                    <span className="text-[#374151]">
                      {b.label} <span className="text-[#64748B] tabular-nums">({b.count})</span>
                    </span>
                    <span
                      className={`font-semibold tabular-nums ${
                        b.key !== 'current' && b.amount > 0 ? 'text-[#B91C1C]' : 'text-[#1F2937]'
                      }`}
                    >
                      {formatCompactBn(b.amount)} · {b.sharePct}%
                    </span>
                  </div>
                  <div className="h-1.5 w-full bg-[#EEF2FA] rounded-full overflow-hidden">
                    <div
                      className={`h-full rounded-full ${
                        b.key === 'current'
                          ? 'bg-[#232B78]'
                          : b.key === 'd1_30'
                            ? 'bg-[#DF8B42]'
                            : 'bg-[#DC2626]'
                      }`}
                      style={{ width: `${Math.min(100, Math.max(b.amount > 0 ? 4 : 0, b.sharePct))}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="pt-3 border-t border-[#E6EBF7]">
            <h4 className="text-xs font-semibold text-[#232B78] mb-2">
              Công nợ theo nhóm dịch vụ
            </h4>
            <div className="divide-y divide-[#F1F5F9] text-xs">
              {contracts.arByServiceGroup.map((g) => (
                <div key={g.serviceGroup} className="py-1.5 flex items-center justify-between gap-2">
                  <span className="text-[#1F2937] font-medium truncate">
                    {g.serviceGroup}{' '}
                    <span className="text-[#64748B] font-normal">({g.contractCount} HĐ)</span>
                  </span>
                  <span className="tabular-nums text-right shrink-0">
                    <strong className="text-[#232B78]">{formatCompactBn(g.remainingAr)}</strong>
                    {g.overdueAr > 0 && (
                      <span className="text-[#B91C1C] ml-1.5">
                        (quá hạn {formatCompactBn(g.overdueAr)})
                      </span>
                    )}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="lg:col-span-7 lg:border-l lg:border-[#E6EBF7] lg:pl-6">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
            <h4 className="text-xs font-semibold text-[#232B78]">
              Top 5 khách hàng &amp; Mức độ tập trung công nợ
            </h4>
            <span className="text-[11px] text-[#475569] tabular-nums">
              Chiếm {contracts.top5SignedSharePct}% giá trị HĐ · {contracts.top5ArSharePct}% công nợ mở
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="border-b border-[#E6EBF7] text-[11px] text-[#475569] text-left">
                  <th className="py-2 pr-3 font-medium">Khách hàng</th>
                  <th className="py-2 px-2 font-medium text-right">Giá trị HĐ</th>
                  <th className="py-2 px-2 font-medium text-right">Còn phải thu</th>
                  <th className="py-2 px-2 font-medium text-right">Quá hạn</th>
                  <th className="py-2 pl-2 font-medium text-right">Tỷ trọng HĐ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1F5F9]">
                {contracts.top5Customers.map((c, idx) => (
                  <tr key={c.counterparty} className="hover:bg-[#F8FAFC]">
                    <td className="py-2 pr-3 font-medium text-[#1F2937]">
                      <span className="text-[#64748B] font-mono mr-1.5">{idx + 1}.</span>
                      {c.counterparty}
                    </td>
                    <td className="py-2 px-2 text-right tabular-nums text-[#1F2937]">
                      {formatCompactBn(c.signedValue)}
                    </td>
                    <td className="py-2 px-2 text-right tabular-nums text-[#232B78] font-medium">
                      {formatCompactBn(c.remainingAr)}
                    </td>
                    <td
                      className={`py-2 px-2 text-right tabular-nums ${
                        c.overdueAr > 0 ? 'text-[#B91C1C] font-semibold' : 'text-[#64748B]'
                      }`}
                    >
                      {c.overdueAr > 0 ? formatCompactBn(c.overdueAr) : '0 đ'}
                    </td>
                    <td className="py-2 pl-2 text-right tabular-nums text-[#475569]">
                      {c.shareOfSignedPct}%
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}

// ============================================================================
// 5. WIDGET 4: ĐỐI CHIẾU 3 CHIỀU, CẢNH BÁO NỘI BỘ & FORECAST VS ACTUAL
// ============================================================================

export function ThreeWayReconFvaWidget({
  analytics,
}: {
  analytics: CfoMasterAnalyticsResult;
}) {
  const { reconciliation, forecastVsActual } = analytics;
  const [alertFilter, setAlertFilter] = useState<'all' | 'shared_fund' | 'accounting' | 'contracts'>('all');

  const filteredAlerts =
    alertFilter === 'all'
      ? reconciliation.alerts
      : reconciliation.alerts.filter((a) => a.sourceFile === alertFilter);

  const fvaChartData = forecastVsActual.periods.map((p) => ({
    name: p.periodLabel.split(' ')[0] + ' ' + (p.periodLabel.split(' ')[1] || ''),
    duBaoThu: Math.round(p.lockedForecastInflow / 1_000_000),
    thucThu: Math.round(p.actualInflow / 1_000_000),
    duBaoChi: Math.round(p.lockedForecastOutflow / 1_000_000),
    thucChi: Math.round(p.actualOutflow / 1_000_000),
  }));

  return (
    <div className="space-y-5">
      {/* 4-column 3-Way Reconciliation Matrix */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 pb-4 border-b border-[#E6EBF7]">
        {reconciliation.cards.map((card) => (
          <div key={card.id} className="space-y-1">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-semibold text-[#232B78]">{card.pairLabel}</p>
              {card.status === 'matched' ? (
                <CheckCircle2 className="w-4 h-4 text-[#15803D] shrink-0" />
              ) : card.status === 'mismatch' ? (
                <ShieldAlert className="w-4 h-4 text-[#B91C1C] shrink-0" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-[#B45309] shrink-0" />
              )}
            </div>
            <p
              className={`text-xs font-semibold ${
                card.status === 'matched'
                  ? 'text-[#15803D]'
                  : card.status === 'mismatch'
                    ? 'text-[#B91C1C]'
                    : card.status === 'warning'
                      ? 'text-[#B45309]'
                      : 'text-[#64748B]'
              }`}
            >
              {card.statusLabel}
            </p>
            <p className="text-[11px] text-[#64748B] leading-snug">{card.summary}</p>
          </div>
        ))}
      </div>

      {/* Left: Unified Control Alerts | Right: Forecast vs Actual */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-6">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
            <h4 className="text-xs font-semibold text-[#232B78]">
              Cảnh báo kiểm soát 3 file ({reconciliation.alerts.length})
            </h4>
            <div className="flex items-center gap-1 p-0.5 bg-[#F1F5F9] rounded-md">
              {[
                { id: 'all', label: 'Tất cả' },
                { id: 'shared_fund', label: 'Quỹ chung' },
                { id: 'accounting', label: 'Kế toán' },
                { id: 'contracts', label: 'Hợp đồng' },
              ].map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() =>
                    setAlertFilter(tab.id as 'all' | 'shared_fund' | 'accounting' | 'contracts')
                  }
                  className={`px-2 py-1 text-[11px] font-medium rounded transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    alertFilter === tab.id
                      ? 'bg-white text-[#232B78] shadow-xs'
                      : 'text-[#475569] hover:text-[#232B78]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {filteredAlerts.length === 0 ? (
            <p className="text-xs text-[#15803D] py-4">
              Không ghi nhận cảnh báo kiểm soát nào trong phạm vi lọc hiện tại.
            </p>
          ) : (
            <div className="divide-y divide-[#F1F5F9] max-h-[260px] overflow-y-auto pr-1">
              {filteredAlerts.map((al) => (
                <div key={al.id} className="py-2.5 flex items-start justify-between gap-3 text-xs">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 text-[11px] text-[#64748B]">
                      <span
                        className={`font-semibold ${
                          al.severity === 'high'
                            ? 'text-[#B91C1C]'
                            : al.severity === 'medium'
                              ? 'text-[#B45309]'
                              : 'text-[#1577AA]'
                        }`}
                      >
                        {al.severity === 'high'
                          ? 'Mức cao'
                          : al.severity === 'medium'
                            ? 'Cần rà soát'
                            : 'Ghi nhận'}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{al.sourceLabel}</span>
                      <span aria-hidden="true">·</span>
                      <span>{al.entityId === 'ALL' ? 'Hợp nhất' : al.entityId}</span>
                    </div>
                    <p className="font-medium text-[#1F2937] mt-0.5">{al.title}</p>
                    <p className="text-[11px] text-[#64748B] mt-0.5 leading-snug">{al.detail}</p>
                  </div>
                  {al.amount > 0 && (
                    <span className="shrink-0 font-semibold tabular-nums text-[#1F2937]">
                      {formatCompactBn(al.amount)}
                    </span>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="lg:col-span-6 lg:border-l lg:border-[#E6EBF7] lg:pl-6">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
            <h4 className="text-xs font-semibold text-[#232B78]">
              Lịch sử dự báo vs Thực tế (Forecast vs Actual · triệu đ)
            </h4>
            <span className="text-[11px] text-[#475569] tabular-nums">
              Độ khớp Thu {forecastVsActual.avgInflowAccuracyPct}% · Đúng/trước hạn{' '}
              {forecastVsActual.avgOnTimeReceiptPct}%
            </span>
          </div>
          {fvaChartData.length === 0 ? (
            <p className="text-xs text-[#64748B] py-6">
              Chưa có dữ liệu từ tab <span className="font-medium">Lịch sử dự báo</span> (File Hợp đồng).
            </p>
          ) : (
            <div className="h-[220px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={fvaChartData} margin={{ top: 8, right: 12, left: 0, bottom: 4 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E6EBF7" vertical={false} />
                  <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#475569' }} />
                  <YAxis tick={{ fontSize: 11, fill: '#64748B' }} width={46} />
                  <Tooltip
                    formatter={(val, name) => [
                      `${Number(val ?? 0).toLocaleString('vi-VN')} tr`,
                      String(name ?? ''),
                    ]}
                    contentStyle={{
                      fontSize: '12px',
                      borderRadius: '8px',
                      border: '1px solid #DCE2F2',
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: '11px' }} />
                  <Bar dataKey="duBaoThu" name="Dự báo thu chốt" fill="#94A3B8" radius={[3, 3, 0, 0]} />
                  <Bar dataKey="thucThu" name="Thực thu" fill="#1577AA" radius={[3, 3, 0, 0]} />
                  <Bar dataKey="thucChi" name="Thực chi" fill="#DF8B42" radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// ============================================================================
// 6. WIDGET 5: SO SÁNH 3 KỊCH BẢN 13 TUẦN & CỬA SỔ TIỀN NHÀN RỖI (PHẦN A2)
// ============================================================================

const HORIZON_OPTIONS: InvestmentHorizonWeeks[] = [4, 8, 13];
const ASSET_TIER_OPTIONS: InvestmentAssetLiquidityTier[] = [
  'liquid_t0',
  'short_term_1m',
  'locked_term_3m',
];
const DYNAMIC_BUFFER_OPTIONS: DynamicBufferWeeksOption[] = [2, 4, 6, 8];

export function ThreeScenarioIdleCashWidget({
  analytics,
  idleCashPolicy,
  onUpdateIdleCashPolicy,
  onOpenForecast,
  onOpenReconciliation,
}: {
  analytics: CfoMasterAnalyticsResult;
  idleCashPolicy: IdleCashPolicyConfig;
  onUpdateIdleCashPolicy: (patch: Partial<IdleCashPolicyConfig>) => void;
  onOpenForecast: () => void;
  onOpenReconciliation?: () => void;
}) {
  const { forecastComparison } = analytics;
  const {
    weeks,
    lowestConservative,
    lowestBase,
    lowestOptimistic,
    idleCashAssessment: a2,
  } = forecastComparison;

  const lineData = weeks.map((w) => ({
    label: `T${w.weekIndex}`,
    fullLabel: `${w.label} (${formatDateVN(w.startDate)})`,
    coSo: Math.round(w.baseClosing / 1_000_000),
    thuanLoi: Math.round(w.optimisticClosing / 1_000_000),
    khaDungDieuChinh: Math.round(w.adjustedAvailableCashConservative / 1_000_000),
    demAnToanTuan: Math.round(w.weeklySafetyBuffer / 1_000_000),
    headroomMillion: Math.round(
      (w.adjustedAvailableCashConservative - w.weeklySafetyBuffer) / 1_000_000,
    ),
    inHorizon: w.weekIndex <= a2.effectiveHorizonWeeks,
  }));

  const idleHeadlineText = !a2.isEligible
    ? 'Chưa đủ điều kiện'
    : (a2.potentialInvestableCash ?? 0) > 0
      ? formatVND(a2.potentialInvestableCash ?? 0)
      : '0 ₫ (Ưu tiên giữ đệm)';

  const idleHeadlineTone = !a2.isEligible
    ? 'text-[#B45309]'
    : (a2.potentialInvestableCash ?? 0) > 0
      ? 'text-[#15803D]'
      : 'text-[#475569]';

  const idleSubText = !a2.isEligible
    ? `${a2.bankAccountsReconciled}/${a2.bankAccountsTotal} TK khớp sao kê · ${a2.materialDiscrepancyCount} sai lệch mức cao`
    : `Kỳ hạn ${a2.effectiveHorizonWeeks}T (${a2.assetTierMeta.shortLabel}) · Nút thắt ${a2.bottleneckWeekLabel}`;

  return (
    <div className="space-y-5">
      {/* Row 0: A2 Investment Policy Controls (Horizon · Asset Liquidity · Weekly Dynamic Buffer) */}
      <div className="p-3.5 rounded-lg bg-[#F7F9FC] border border-[#DCE2F2] flex flex-wrap items-center justify-between gap-x-5 gap-y-3 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold text-[#232B78]">Kỳ hạn đầu tư:</span>
          <div className="inline-flex items-center p-0.5 rounded-md bg-white border border-[#DCE2F2]">
            {HORIZON_OPTIONS.map((h) => {
              const active = idleCashPolicy.horizonWeeks === h;
              const enforcedByTier =
                idleCashPolicy.assetLiquidityTier === 'locked_term_3m' && h < 13;
              return (
                <button
                  key={h}
                  type="button"
                  onClick={() => onUpdateIdleCashPolicy({ horizonWeeks: h })}
                  className={`px-2.5 py-1 text-[11px] font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                    active
                      ? 'bg-[#232B78] text-white'
                      : enforcedByTier
                        ? 'text-[#94A3B8] hover:text-[#475569]'
                        : 'text-[#475569] hover:text-[#232B78]'
                  }`}
                >
                  {h} tuần
                </button>
              );
            })}
          </div>
          {a2.effectiveHorizonWeeks > idleCashPolicy.horizonWeeks && (
            <span className="text-[11px] text-[#B45309] font-medium">
              (Áp tối thiểu {a2.effectiveHorizonWeeks}T do tài sản khóa kỳ hạn)
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold text-[#232B78]">Thanh khoản tài sản:</span>
          <div className="inline-flex items-center p-0.5 rounded-md bg-white border border-[#DCE2F2]">
            {ASSET_TIER_OPTIONS.map((tierId) => {
              const meta = ASSET_LIQUIDITY_TIER_META[tierId];
              const active = idleCashPolicy.assetLiquidityTier === tierId;
              return (
                <button
                  key={tierId}
                  type="button"
                  onClick={() => onUpdateIdleCashPolicy({ assetLiquidityTier: tierId })}
                  title={meta.description}
                  className={`px-2.5 py-1 text-[11px] font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                    active
                      ? 'bg-[#1577AA] text-white'
                      : 'text-[#475569] hover:text-[#232B78]'
                  }`}
                >
                  {meta.shortLabel} ({meta.bufferMultiplier.toFixed(2).replace(/\.00$/, '')}x)
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold text-[#232B78]">Đệm chi trượt:</span>
          <div className="inline-flex items-center p-0.5 rounded-md bg-white border border-[#DCE2F2]">
            {DYNAMIC_BUFFER_OPTIONS.map((w) => {
              const active = idleCashPolicy.dynamicBufferWeeks === w;
              return (
                <button
                  key={w}
                  type="button"
                  onClick={() => onUpdateIdleCashPolicy({ dynamicBufferWeeks: w })}
                  className={`px-2 py-1 text-[11px] font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                    active
                      ? 'bg-[#232B78] text-white'
                      : 'text-[#475569] hover:text-[#232B78]'
                  }`}
                >
                  {w}T
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Row 1: 4-Column Executive Summary */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 pb-4 border-b border-[#E6EBF7]">
        <div>
          <p className="text-[11px] text-[#475569]">Đáy 13 tuần — Thận trọng</p>
          <p
            className={`text-base font-bold tabular-nums mt-0.5 ${
              lowestConservative.amount < 0 ? 'text-[#B91C1C]' : 'text-[#B45309]'
            }`}
          >
            {formatVND(lowestConservative.amount)}
          </p>
          <p className="text-[11px] text-[#64748B]">
            Tại {lowestConservative.weekLabel} ({formatDateVN(lowestConservative.startDate)})
          </p>
        </div>
        <div>
          <p className="text-[11px] text-[#475569]">Đáy 13 tuần — Cơ sở</p>
          <p className="text-base font-bold text-[#232B78] tabular-nums mt-0.5">
            {formatVND(lowestBase.amount)}
          </p>
          <p className="text-[11px] text-[#64748B]">
            Tại {lowestBase.weekLabel} ({formatDateVN(lowestBase.startDate)})
          </p>
        </div>
        <div>
          <p className="text-[11px] text-[#475569]">Đáy 13 tuần — Thuận lợi</p>
          <p className="text-base font-bold text-[#15803D] tabular-nums mt-0.5">
            {formatVND(lowestOptimistic.amount)}
          </p>
          <p className="text-[11px] text-[#64748B]">
            Tại {lowestOptimistic.weekLabel} ({formatDateVN(lowestOptimistic.startDate)})
          </p>
        </div>
        <div>
          <div className="flex items-center justify-between gap-1">
            <p className="text-[11px] text-[#475569]">Hạn mức xem xét đầu tư (A2)</p>
            {!a2.isEligible ? (
              <Lock className="w-3.5 h-3.5 text-[#B45309] shrink-0" aria-hidden="true" />
            ) : (
              <TrendingUp className="w-3.5 h-3.5 text-[#15803D] shrink-0" aria-hidden="true" />
            )}
          </div>
          <p className={`text-base font-bold font-mono tabular-nums mt-0.5 ${idleHeadlineTone}`}>
            {idleHeadlineText}
          </p>
          <p className="text-[11px] text-[#64748B] leading-snug">{idleSubText}</p>
        </div>
      </div>

      {/* Row 2: Verification & Material Discrepancy Gate Panel */}
      {!a2.isEligible ? (
        <div className="rounded-lg bg-[#FFFDF9] border border-[#DF8B42]/50 p-4 space-y-2.5 text-xs">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-start gap-2.5 min-w-0">
              <Lock className="w-4 h-4 text-[#B45309] shrink-0 mt-0.5" aria-hidden="true" />
              <div className="min-w-0 space-y-1">
                <p className="font-semibold text-[#92400E] leading-snug">
                  {a2.blockedMessage ?? IDLE_CASH_INELIGIBLE_MESSAGE}
                </p>
                <p className="text-[11px] text-[#64748B]">
                  Điều kiện mở khóa: Đối chiếu 100% tài khoản ngân hàng, xử lý hết cảnh báo kiểm soát mức cao và thiết lập Ngưỡng đệm an toàn CFO.
                </p>
              </div>
            </div>
            {onOpenReconciliation && !a2.isBankFullyReconciled && (
              <button
                type="button"
                onClick={onOpenReconciliation}
                className="text-xs font-semibold text-[#1577AA] hover:text-[#232B78] hover:underline inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
              >
                Mở đối chiếu sao kê
                <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            )}
          </div>
          {a2.blockingReasons.length > 0 && (
            <ul className="pl-6 list-disc space-y-1 text-[11px] text-[#78350F]">
              {a2.blockingReasons.map((reason) => (
                <li key={reason}>{reason}</li>
              ))}
            </ul>
          )}
          {a2.materialDiscrepancySummary.length > 0 && (
            <div className="pt-2 border-t border-[#DF8B42]/25 text-[11px] text-[#991B1B] space-y-0.5">
              <p className="font-semibold">
                Sai lệch trọng yếu mức cao đang khóa hạn mức ({a2.materialDiscrepancyCount}):
              </p>
              {a2.materialDiscrepancySummary.slice(0, 3).map((item) => (
                <p key={item} className="text-[#7F1D1D]">
                  · {item}
                </p>
              ))}
              {a2.materialDiscrepancySummary.length > 3 && (
                <p className="text-[#64748B]">
                  … và {a2.materialDiscrepancySummary.length - 3} cảnh báo mức cao khác tại bảng Đối chiếu 3 chiều.
                </p>
              )}
            </div>
          )}
        </div>
      ) : (
        <div className="rounded-lg bg-[#F0FDF4]/70 border border-[#15803D]/25 px-4 py-3 text-xs space-y-1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-[#166534] inline-flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4 text-[#15803D]" aria-hidden="true" />
              Đủ điều kiện xác định hạn mức xem xét đầu tư ({a2.bankAccountsReconciled}/{a2.bankAccountsTotal} TK khớp sao kê · 0 sai lệch mức cao)
            </span>
            {a2.minSafetyBufferInHorizon !== null && a2.maxSafetyBufferInHorizon !== null && (
              <span className="text-[11px] font-mono tabular-nums text-[#166534]">
                Đệm tuần trong {a2.effectiveHorizonWeeks}T: {formatCompactBn(a2.minSafetyBufferInHorizon)} – {formatCompactBn(a2.maxSafetyBufferInHorizon)}
              </span>
            )}
          </div>
          {a2.deficitEntitiesWarning && (
            <p className="text-[11px] font-medium text-[#B45309]">{a2.deficitEntitiesWarning}</p>
          )}
        </div>
      )}

      {/* Row 3: 13-Week Trajectory with A2 Adjusted Available Cash & Dynamic Weekly Safety Buffer */}
      <div>
        <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
          <p className="text-xs font-semibold text-[#232B78]">
            Quỹ đạo Tiền khả dụng dự báo (9 yếu tố) vs Đệm an toàn biến thiên từng tuần (triệu đ)
          </p>
          <p className="text-[11px] text-[#64748B] font-mono tabular-nums">
            Công thức A2: MAX(0, MIN<sub>t=1..{a2.effectiveHorizonWeeks}</sub>(Khả dụng<sub>t</sub> − Đệm<sub>t</sub>))
          </p>
        </div>
        <div className="h-[260px] w-full">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={lineData} margin={{ top: 10, right: 16, left: 4, bottom: 4 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#E6EBF7" vertical={false} />
              <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#475569' }} />
              <YAxis
                tick={{ fontSize: 11, fill: '#64748B' }}
                width={56}
                tickFormatter={(v) => `${v}tr`}
              />
              <Tooltip
                formatter={(val, name) => [
                  `${Number(val ?? 0).toLocaleString('vi-VN')} tr`,
                  String(name ?? ''),
                ]}
                labelFormatter={(_label, payload) => {
                  const row = payload?.[0]?.payload as
                    | { fullLabel?: string; headroomMillion?: number; inHorizon?: boolean }
                    | undefined;
                  if (!row) return String(_label);
                  const headroomText =
                    row.headroomMillion !== undefined
                      ? ` · Dư địa: ${row.headroomMillion >= 0 ? '+' : ''}${row.headroomMillion.toLocaleString('vi-VN')} tr`
                      : '';
                  return `${row.fullLabel || _label}${row.inHorizon ? ' (Trong kỳ hạn)' : ''}${headroomText}`;
                }}
                contentStyle={{
                  fontSize: '12px',
                  borderRadius: '8px',
                  border: '1px solid #DCE2F2',
                }}
              />
              <Legend wrapperStyle={{ fontSize: '11px' }} />
              <Line
                type="monotone"
                dataKey="thuanLoi"
                name="Kịch bản Thuận lợi"
                stroke="#15803D"
                strokeWidth={1.5}
                strokeDasharray="3 3"
                dot={false}
              />
              <Line
                type="monotone"
                dataKey="coSo"
                name="Kịch bản Cơ sở"
                stroke="#232B78"
                strokeWidth={2}
                dot={{ r: 2 }}
              />
              <Line
                type="monotone"
                dataKey="khaDungDieuChinh"
                name="Khả dụng dự báo Thận trọng (9 yếu tố)"
                stroke="#1577AA"
                strokeWidth={2.5}
                dot={{ r: 3 }}
              />
              <Line
                type="monotone"
                dataKey="demAnToanTuan"
                name={`Đệm an toàn tuần t (MAX CFO, ${idleCashPolicy.dynamicBufferWeeks}T chi)`}
                stroke="#DC2626"
                strokeWidth={2}
                strokeDasharray="6 3"
                dot={{ r: 2.5 }}
              />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Row 4: Independent Per-Entity Cash Usability Table (NO cross-entity netting) */}
      <div className="pt-3 border-t border-[#E6EBF7] space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className="text-xs font-semibold text-[#232B78]">
              Khả năng sử dụng tiền nhàn rỗi theo từng pháp nhân (Tính độc lập · Không bù trừ chéo)
            </h4>
            <p className="text-[11px] text-[#64748B]">
              Mỗi pháp nhân được đánh giá riêng tiền hạn chế, AP, chi cam kết, hoàn ứng, rủi ro thu chậm và đệm an toàn từng tuần; hợp nhất chỉ cộng phần đủ điều kiện.
            </p>
          </div>
          <span className="text-[11px] text-[#475569] font-mono tabular-nums">
            Đủ điều kiện: {a2.eligibleEntitiesCount}/{a2.totalEntitiesEvaluated} pháp nhân
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs border-collapse">
            <thead>
              <tr className="border-b border-[#E6EBF7] text-[11px] text-[#475569] text-left">
                <th className="py-2 pr-3 font-medium">Pháp nhân</th>
                <th className="py-2 px-2 font-medium text-right">Đối chiếu NH</th>
                <th className="py-2 px-2 font-medium text-right">Sai lệch cao</th>
                <th className="py-2 px-2 font-medium text-right">
                  Khả dụng min ({a2.effectiveHorizonWeeks}T)
                </th>
                <th className="py-2 px-2 font-medium text-right">Đệm tại nút thắt</th>
                <th className="py-2 px-2 font-medium text-right">Hạn mức xem xét đầu tư</th>
                <th className="py-2 pl-2 font-medium text-right">Trạng thái</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1F5F9]">
              {a2.entityEvaluations.map((ev) => (
                <tr key={ev.entityId} className="hover:bg-[#F8FAFC]">
                  <td className="py-2.5 pr-3">
                    <p className="font-semibold text-[#1F2937]">{ev.entityShortName}</p>
                    <p className="text-[10px] text-[#64748B] tabular-nums">
                      Nút thắt: {ev.bottleneckWeekLabel}
                      {ev.lateReceiptHaircutPct > 0
                        ? ` · Chiết khấu thu chậm -${ev.lateReceiptHaircutPct}%`
                        : ''}
                    </p>
                  </td>
                  <td
                    className={`py-2.5 px-2 text-right font-mono tabular-nums font-medium ${
                      ev.isBankFullyReconciled ? 'text-[#15803D]' : 'text-[#B45309]'
                    }`}
                  >
                    {ev.bankAccountsReconciled}/{ev.bankAccountsTotal} TK
                  </td>
                  <td
                    className={`py-2.5 px-2 text-right font-mono tabular-nums font-medium ${
                      ev.materialDiscrepancyCount > 0 ? 'text-[#B91C1C]' : 'text-[#15803D]'
                    }`}
                  >
                    {ev.materialDiscrepancyCount}
                  </td>
                  <td className="py-2.5 px-2 text-right font-mono tabular-nums text-[#232B78]">
                    {ev.minForecastAvailableCash !== null
                      ? formatCompactBn(ev.minForecastAvailableCash)
                      : 'Chưa đủ dữ liệu'}
                  </td>
                  <td className="py-2.5 px-2 text-right font-mono tabular-nums text-[#475569]">
                    {ev.safetyBufferAtBottleneck !== null
                      ? formatCompactBn(ev.safetyBufferAtBottleneck)
                      : 'Chưa nhập đệm'}
                  </td>
                  <td
                    className={`py-2.5 px-2 text-right font-mono tabular-nums font-semibold ${
                      !ev.isEligible
                        ? 'text-[#B45309]'
                        : (ev.potentialInvestableCash ?? 0) > 0
                          ? 'text-[#15803D]'
                          : 'text-[#475569]'
                    }`}
                  >
                    {ev.isEligible && ev.potentialInvestableCash !== null
                      ? formatCompactBn(ev.potentialInvestableCash)
                      : 'Chưa đủ điều kiện'}
                  </td>
                  <td className="py-2.5 pl-2 text-right whitespace-nowrap">
                    {!ev.isEligible ? (
                      <span className="text-[11px] font-semibold text-[#B45309]">
                        {!ev.isBankFullyReconciled
                          ? 'Chưa đủ đối chiếu'
                          : ev.materialDiscrepancyCount > 0
                            ? 'Khóa · Có sai lệch'
                            : 'Thiếu đệm CFO'}
                      </span>
                    ) : (ev.potentialInvestableCash ?? 0) > 0 ? (
                      <span className="text-[11px] font-semibold text-[#15803D]">
                        Đủ điều kiện
                      </span>
                    ) : (
                      <span className="text-[11px] font-medium text-[#64748B]">
                        Giữ đệm an toàn
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Deduplication Audit Notes */}
        <div className="pt-1 text-[11px] text-[#64748B] space-y-0.5">
          {a2.deduplicationNotes.map((note) => (
            <p key={note}>· {note}</p>
          ))}
        </div>
      </div>

      {/* Row 5: Mandatory Governance Disclaimer & Action Link */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-[#E6EBF7] text-xs">
        <div className="space-y-0.5 min-w-0">
          <p className="font-medium text-[#232B78] leading-snug">
            {a2.disclaimer || IDLE_CASH_DECISION_DISCLAIMER}
          </p>
          <p className="text-[11px] text-[#64748B] leading-snug">{a2.recommendation}</p>
        </div>
        <button
          type="button"
          onClick={onOpenForecast}
          className="text-xs font-medium text-[#1577AA] hover:underline inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
        >
          Điều chỉnh giả định &amp; Đánh giá quá hạn
          <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
