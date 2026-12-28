import React, { useMemo } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ReferenceArea,
  ReferenceDot,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { findLowest13WeekBalance, formatDateVN, formatVND } from '../domain/engine.ts';
import type { WeeklyForecastBucket } from '../domain/types.ts';
import {
  KNA_CHART_COLORS,
  KNA_CHART_GRID_PROPS,
  KNA_CHART_TOOLTIP_CLASS,
  KNA_CHART_XAXIS_TICK,
  KNA_CHART_YAXIS_TICK,
} from '../design-system/chartTheme.ts';

interface CashflowSplitChartsProps {
  buckets: WeeklyForecastBucket[];
  /** Đường số dư kịch bản cơ sở để đối chiếu khi đang xem kịch bản khác (tùy chọn). */
  baselineBuckets?: WeeklyForecastBucket[];
  reserve?: number;
  expanded?: boolean;
  /** Nhãn chuỗi số dư chính (mặc định: "Số dư tiền theo sổ cuối tuần"). */
  balanceSeriesLabel?: string;
  /** Tiêu đề phụ giải thích giả định đang áp dụng (tùy chọn). */
  subtitleNote?: string;
  /** Sync ID dùng chung Recharts để đồng bộ tooltip giữa 2 biểu đồ. */
  syncId?: string;
  /** Chiều cao gọn hơn cho Dashboard hoặc rộng hơn cho Dự báo 13 tuần. */
  compact?: boolean;
  /** Cho phép bấm vào một tuần để mở chi tiết (tùy chọn). */
  onSelectWeek?: (bucket: WeeklyForecastBucket) => void;
}

interface SplitChartPoint {
  weekIndex: number;
  label: string;
  shortRange: string;
  fullRange: string;
  inflowScaled: number;
  outflowScaled: number;
  closingScaled: number;
  baselineScaled?: number;
  inflowRaw: number;
  outflowRaw: number;
  netRaw: number;
  closingRaw: number;
  baselineRaw?: number;
}

function formatAxisTick(value: number, useBillion: boolean): string {
  if (Math.abs(value) < 0.0001) return '0';
  if (useBillion) {
    const rounded = Math.round(value * 10) / 10;
    return `${rounded}tỷ`;
  }
  return `${Math.round(value)}tr`;
}

export function CashflowSplitCharts({
  buckets,
  baselineBuckets,
  reserve = 0,
  expanded = false,
  balanceSeriesLabel = 'Số dư tiền theo sổ cuối tuần',
  subtitleNote,
  syncId = 'kna-cashflow-13w',
  compact = false,
  onSelectWeek,
}: CashflowSplitChartsProps) {
  const lowestPoint = useMemo(() => findLowest13WeekBalance(buckets), [buckets]);

  const { data, flowUseBillion, balanceUseBillion, hasNegativeBalance, showBaseline } =
    useMemo(() => {
      const hasBase =
        Array.isArray(baselineBuckets) &&
        baselineBuckets.length === buckets.length &&
        buckets.some((b, idx) => Math.abs(b.closingBalance - baselineBuckets[idx].closingBalance) >= 1);

      let maxFlow = 0;
      let maxAbsBalance = 0;
      let minBalance = Number.POSITIVE_INFINITY;

      for (let i = 0; i < buckets.length; i += 1) {
        const b = buckets[i];
        const inf = b.actualInflow + b.forecastInflow;
        const outf = b.actualOutflow + b.forecastOutflow;
        if (inf > maxFlow) maxFlow = inf;
        if (outf > maxFlow) maxFlow = outf;
        if (Math.abs(b.closingBalance) > maxAbsBalance) maxAbsBalance = Math.abs(b.closingBalance);
        if (b.closingBalance < minBalance) minBalance = b.closingBalance;
        if (hasBase && baselineBuckets) {
          const baseBal = baselineBuckets[i].closingBalance;
          if (Math.abs(baseBal) > maxAbsBalance) maxAbsBalance = Math.abs(baseBal);
          if (baseBal < minBalance) minBalance = baseBal;
        }
      }

      const flowInBillion = maxFlow >= 5_000_000_000;
      const balInBillion = maxAbsBalance >= 5_000_000_000;
      const flowDiv = flowInBillion ? 1_000_000_000 : 1_000_000;
      const balDiv = balInBillion ? 1_000_000_000 : 1_000_000;

      const points: SplitChartPoint[] = buckets.map((b, idx) => {
        const inflowRaw = b.actualInflow + b.forecastInflow;
        const outflowRaw = b.actualOutflow + b.forecastOutflow;
        const baselineRaw = hasBase && baselineBuckets ? baselineBuckets[idx].closingBalance : undefined;
        return {
          weekIndex: b.weekIndex,
          label: b.label,
          shortRange: `${b.startDate.slice(8, 10)}/${b.startDate.slice(5, 7)}`,
          fullRange: `${formatDateVN(b.startDate)} – ${formatDateVN(b.endDate)}`,
          inflowScaled: Math.round((inflowRaw / flowDiv) * 100) / 100,
          outflowScaled: Math.round((outflowRaw / flowDiv) * 100) / 100,
          closingScaled: Math.round((b.closingBalance / balDiv) * 100) / 100,
          baselineScaled:
            baselineRaw !== undefined ? Math.round((baselineRaw / balDiv) * 100) / 100 : undefined,
          inflowRaw,
          outflowRaw,
          netRaw: inflowRaw - outflowRaw,
          closingRaw: b.closingBalance,
          baselineRaw,
        };
      });

      return {
        data: points,
        flowUseBillion: flowInBillion,
        balanceUseBillion: balInBillion,
        hasNegativeBalance: minBalance < 0,
        showBaseline: hasBase,
      };
    }, [buckets, baselineBuckets]);

  const lowestChartPoint = useMemo(
    () => (lowestPoint ? data.find((p) => p.weekIndex === lowestPoint.weekIndex) ?? null : null),
    [data, lowestPoint],
  );

  if (buckets.length === 0) {
    return (
      <div className="py-10 text-center text-sm text-[#6B7280]">
        Chưa có dữ liệu dòng tiền 13 tuần cho phạm vi lọc hiện tại.
      </div>
    );
  }

  const flowHeight = expanded ? 'h-[28vh]' : compact ? 'h-[175px]' : 'h-[195px]';
  const balanceHeight = expanded ? 'h-[32vh]' : compact ? 'h-[165px]' : 'h-[185px]';
  const floor = Math.max(0, reserve) / (balanceUseBillion ? 1_000_000_000 : 1_000_000);
  const min = Math.min(...data.map(p => Math.min(p.closingScaled, p.baselineScaled ?? p.closingScaled)));
  const max = Math.max(...data.map(p => Math.max(p.closingScaled, p.baselineScaled ?? p.closingScaled)));
  const pad = Math.max((max - min) * .12, Math.abs(max) * .01, .01);
  const lower = min - pad, upper = max + pad;
  const flowUnitLabel = flowUseBillion ? 'Đơn vị: Tỷ VND' : 'Đơn vị: Triệu VND';
  const balanceUnitLabel = balanceUseBillion ? 'Đơn vị: Tỷ VND' : 'Đơn vị: Triệu VND';

  return (
    <div className="space-y-4">
      {/* Tóm tắt điểm đáy 13 tuần & chú thích trục thời gian chung */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[#4B5563]">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-xs bg-[#1D95D1]" aria-hidden="true" />
            Thu tiền mặt
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-xs bg-[#DF8B42]" aria-hidden="true" />
            Chi tiền mặt
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-0.5 bg-[#232B78]" aria-hidden="true" />
            {balanceSeriesLabel}
          </span>
          {reserve > 0 && (
            <span className="text-[#A0383C]">Dự trữ {formatVND(reserve, true)} · {data.filter(p => p.closingRaw < reserve).length} tuần dưới ngưỡng</span>
          )}
          {showBaseline && (
            <span className="inline-flex items-center gap-1.5 text-[#6B7280]">
              <span className="w-3 h-0.5 border-t border-dashed border-[#94A3B8]" aria-hidden="true" />
              Đường kịch bản Cơ sở
            </span>
          )}
        </div>

        {lowestPoint && (
          <button
            type="button"
            onClick={() => {
              const target = buckets.find((b) => b.weekIndex === lowestPoint.weekIndex);
              if (target && onSelectWeek) onSelectWeek(target);
            }}
            className={`font-mono tabular-nums text-xs inline-flex items-center gap-1.5 ${
              onSelectWeek ? 'hover:underline cursor-pointer' : 'cursor-default'
            } ${lowestPoint.amount < 0 ? 'text-[#DC2626] font-semibold' : 'text-[#232B78] font-medium'}`}
          >
            <span>
              Đáy 13 tuần: <strong>{formatVND(lowestPoint.amount, true)}</strong> tại{' '}
              {lowestPoint.weekLabel} ({formatDateVN(lowestPoint.startDate)} –{' '}
              {formatDateVN(lowestPoint.endDate)})
            </span>
          </button>
        )}
      </div>

      {subtitleNote && <p className="text-xs text-[#6B7280] -mt-2">{subtitleNote}</p>}

      {/* Biểu đồ 1: Lưu chuyển Thu – Chi từng tuần */}
      <div className="pt-1">
        <div className="flex items-center justify-between gap-2 mb-1.5">
          <p className="text-xs font-semibold text-[#232B78]">1. Lưu chuyển Thu – Chi theo tuần</p>
          <span className="text-[11px] text-[#6B7280] font-mono tabular-nums">{flowUnitLabel}</span>
        </div>
        <div className={`${flowHeight} w-full`}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={data}
              syncId={syncId}
              margin={{ top: 6, right: 12, left: 4, bottom: 0 }}
              onClick={(state) => {
                if (!onSelectWeek || state?.activeTooltipIndex == null) return;
                const idx = Number(state.activeTooltipIndex);
                if (Number.isInteger(idx) && buckets[idx]) {
                  onSelectWeek(buckets[idx]);
                }
              }}
            >
              <CartesianGrid {...KNA_CHART_GRID_PROPS} />
              <XAxis
                dataKey="label"
                tick={KNA_CHART_XAXIS_TICK}
                axisLine={false}
                tickLine={false}
              />
              <YAxis
                width={54}
                tick={KNA_CHART_YAXIS_TICK}
                axisLine={false}
                tickLine={false}
                tickFormatter={(v) => formatAxisTick(Number(v), flowUseBillion)}
              />
              <Tooltip
                cursor={{ fill: KNA_CHART_COLORS.cursorFill, fillOpacity: 0.55 }}
                content={({ active, payload }) => {
                  if (!active || !payload || payload.length === 0) return null;
                  const point = payload[0]?.payload as SplitChartPoint | undefined;
                  if (!point) return null;
                  return (
                    <div className={KNA_CHART_TOOLTIP_CLASS + ' kna-week-tooltip'}>
                      <p className="font-semibold text-[#232B78]">
                        {point.label} · {point.fullRange}
                      </p>
                      <div className="flex items-center justify-between gap-4 font-mono tabular-nums">
                        <span className="text-[#1D95D1]">Thu tiền mặt:</span>
                        <strong className="text-[#232B78]">{formatVND(point.inflowRaw)}</strong>
                      </div>
                      <div className="flex items-center justify-between gap-4 font-mono tabular-nums">
                        <span className="text-[#9A4A10]">Chi tiền mặt:</span>
                        <strong className="text-[#232B78]">{formatVND(point.outflowRaw)}</strong>
                      </div>
                      <div className="pt-1 border-t border-[#E6EBF7] flex items-center justify-between gap-4 font-mono tabular-nums">
                        <span className="text-[#475569]">Dòng tiền thuần tuần:</span>
                        <strong className={point.netRaw >= 0 ? 'text-[#15803D]' : 'text-[#DC2626]'}>
                          {point.netRaw >= 0 ? '+' : ''}
                          {formatVND(point.netRaw)}
                        </strong>
                      </div>
                    </div>
                  );
                }}
              />
              <Bar
                dataKey="inflowScaled"
                name="Thu tiền mặt"
                fill={KNA_CHART_COLORS.inflow}
                radius={[3, 3, 0, 0]}
                maxBarSize={20}
              />
              <Bar
                dataKey="outflowScaled"
                name="Chi tiền mặt"
                fill={KNA_CHART_COLORS.accent}
                radius={[3, 3, 0, 0]}
                maxBarSize={20}
              />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Đường phân cách mảnh nối hai biểu đồ chung trục thời gian */}
      <div className="border-t border-[#E6EBF7] pt-3">
        <div className="flex items-center justify-between gap-2 mb-1.5">
          <p className="text-xs font-semibold text-[#232B78]">
            2. {balanceSeriesLabel}{' '}
            <span className="font-normal text-[#6B7280]">(chưa trừ tiền bị hạn chế sử dụng)</span>
          </p>
          <span className="text-[11px] text-[#6B7280] font-mono tabular-nums">
            {balanceUnitLabel}
          </span>
        </div>
        <div className={`${balanceHeight} w-full`}>
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart
              data={data}
              syncId={syncId}
              margin={{ top: 10, right: 12, left: 4, bottom: 0 }}
              onClick={(state) => {
                if (!onSelectWeek || state?.activeTooltipIndex == null) return;
                const idx = Number(state.activeTooltipIndex);
                if (Number.isInteger(idx) && buckets[idx]) {
                  onSelectWeek(buckets[idx]);
                }
              }}
            >
              <defs>
                <linearGradient id={`${syncId}-balance-fill`} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor={KNA_CHART_COLORS.balance} stopOpacity={0.14} />
                  <stop offset="95%" stopColor={KNA_CHART_COLORS.balance} stopOpacity={0.01} />
                </linearGradient>
              </defs>
              <CartesianGrid {...KNA_CHART_GRID_PROPS} />
              <XAxis
                dataKey="label"
                tick={KNA_CHART_XAXIS_TICK}
                axisLine={false}
                tickLine={false}
              />
              <YAxis
                width={54}
                tick={KNA_CHART_YAXIS_TICK}
                axisLine={false}
                tickLine={false}
                tickFormatter={(v) => formatAxisTick(Number(v), balanceUseBillion)}
                domain={[lower, upper]}
              />
              {floor > lower && <ReferenceArea y1={lower} y2={Math.min(upper, floor)}
                fill={KNA_CHART_COLORS.negative} fillOpacity={.07} />}
              {reserve > 0 && <ReferenceLine y={floor} stroke={KNA_CHART_COLORS.negative} strokeDasharray="5 4" />}
              <Tooltip
                content={({ active, payload }) => {
                  if (!active || !payload || payload.length === 0) return null;
                  const point = payload[0]?.payload as SplitChartPoint | undefined;
                  if (!point) return null;
                  const isLowest = lowestPoint && point.weekIndex === lowestPoint.weekIndex;
                  return (
                    <div className={KNA_CHART_TOOLTIP_CLASS + ' kna-week-tooltip'}>
                      <p className="font-semibold text-[#232B78]">
                        {point.label} · {point.fullRange}
                        {isLowest ? ' (Số dư thấp nhất)' : ''}
                      </p>
                      <div className="flex items-center justify-between gap-4 font-mono tabular-nums">
                        <span className="text-[#475569]">{balanceSeriesLabel}:</span>
                        <strong className={point.closingRaw < 0 ? 'text-[#DC2626]' : 'text-[#232B78]'}>
                          {formatVND(point.closingRaw)}
                        </strong>
                      </div>
                      {showBaseline && point.baselineRaw !== undefined && (
                        <div className="flex items-center justify-between gap-4 font-mono tabular-nums text-[#64748B]">
                          <span>Kịch bản Cơ sở:</span>
                          <span>{formatVND(point.baselineRaw)}</span>
                        </div>
                      )}
                    </div>
                  );
                }}
              />
              {hasNegativeBalance && (
                <ReferenceLine
                  y={0}
                  stroke={KNA_CHART_COLORS.negative}
                  strokeDasharray="4 4"
                  strokeWidth={1.25}
                />
              )}
              {showBaseline && (
                <Area
                  type="linear"
                  dataKey="baselineScaled"
                  name="Kịch bản Cơ sở"
                  stroke={KNA_CHART_COLORS.baseline}
                  strokeWidth={1.75}
                  strokeDasharray="4 4"
                  fill="none"
                  dot={false}
                />
              )}
              <Area
                type="linear"
                dataKey="closingScaled"
                name={balanceSeriesLabel}
                stroke={KNA_CHART_COLORS.balance}
                strokeWidth={2.4}
                fill={`url(#${syncId}-balance-fill)`}
                dot={{ r: 3, fill: KNA_CHART_COLORS.balance, strokeWidth: 0 }}
                activeDot={{
                  r: 5,
                  fill: KNA_CHART_COLORS.accent,
                  stroke: KNA_CHART_COLORS.balance,
                  strokeWidth: 2,
                }}
              />
              {lowestChartPoint && (
                <ReferenceDot
                  x={lowestChartPoint.label}
                  y={lowestChartPoint.closingScaled}
                  r={6}
                  fill={
                    lowestChartPoint.closingRaw < reserve
                      ? KNA_CHART_COLORS.negative
                      : KNA_CHART_COLORS.accent
                  }
                  stroke="#FFFFFF"
                  strokeWidth={2}
                />
              )}
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </div>
    </div>
  );
}
