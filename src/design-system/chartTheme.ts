/**
 * KNA Finance Hub V2.4 — Standardized Chart & Data Visualization Theme
 * Shared across Recharts components (Dashboard, FinancialOverview, Forecast, ManagementReport).
 */

import { KNA_COLORS } from './tokens.ts';

export const KNA_CHART_COLORS = {
  inflow: KNA_COLORS.brand.sky,         // #1D95D1 — Thực thu / Tiền vào
  inflowDeep: KNA_COLORS.brand.skyHover, // #1577AA — Tiền vào phụ / nhấn
  outflow: KNA_COLORS.status.danger.icon, // #DC2626 — Thực chi / Tiền ra
  balance: KNA_COLORS.brand.navy,        // #232B78 — Số dư tiền / Đường chủ đạo
  balanceDeep: KNA_COLORS.brand.navyDeep, // #1A2060 — Số dư cuối kỳ
  accent: KNA_COLORS.brand.amber,        // #DF8B42 — Điểm nhấn / Điểm đáy / Cảnh báo
  positive: KNA_COLORS.status.success.icon, // #16A34A — Dương / Tăng trưởng
  negative: KNA_COLORS.status.danger.icon,  // #DC2626 — Âm / Thiếu hụt
  baseline: '#94A3B8',                   // Đường kịch bản cơ sở (nét đứt)
  neutralBar: '#CBD5E1',                 // Khoản chưa phân loại / khác
  gridStroke: KNA_COLORS.border.subtle,  // #E6EBF7
  axisTick: KNA_COLORS.ink.secondary,    // #475569
  axisMuted: KNA_COLORS.ink.muted,       // #64748B
  cursorFill: KNA_COLORS.surface.muted,  // #EEF1F9
} as const;

/** Bảng màu phân loại tối đa 6 chuỗi (theo thứ tự tương phản nhận diện KNA) */
export const KNA_CHART_SERIES_PALETTE = [
  KNA_COLORS.brand.navy,     // #232B78
  KNA_COLORS.brand.sky,      // #1D95D1
  KNA_COLORS.brand.amber,    // #DF8B42
  '#0F766E',                 // Teal đậm trung tính (bổ trợ danh mục thứ 4)
  '#4F46E5',                 // Indigo trầm (danh mục thứ 5)
  '#64748B',                 // Slate trung tính (Khác / Chưa ghép)
] as const;

export const KNA_CHART_GRID_PROPS = {
  strokeDasharray: '3 3',
  stroke: KNA_CHART_COLORS.gridStroke,
  vertical: false,
} as const;

export const KNA_CHART_XAXIS_TICK = {
  fontSize: 11,
  fill: KNA_CHART_COLORS.axisTick,
} as const;

export const KNA_CHART_YAXIS_TICK = {
  fontSize: 11,
  fill: KNA_CHART_COLORS.axisTick,
} as const;

export const KNA_CHART_TOOLTIP_CLASS =
  'bg-white border border-[#DCE2F2] rounded-lg px-3 py-2.5 shadow-[0_8px_24px_rgba(26,32,96,0.10)] text-xs space-y-1';

export const KNA_CHART_TOOLTIP_CONTENT_STYLE = {
  backgroundColor: KNA_COLORS.surface.card,
  borderColor: KNA_COLORS.border.default,
  borderRadius: '8px',
  boxShadow: '0 8px 24px rgba(26, 32, 96, 0.10)',
  fontSize: '12px',
  color: KNA_COLORS.ink.primary,
} as const;
