import React from 'react';
import { InfoTooltip } from '../components/InfoTooltip.tsx';

export type CardTone = 'default' | 'subtle' | 'interactive' | 'warning' | 'danger';
export type CardPadding = 'none' | 'sm' | 'md' | 'lg';

export interface CardProps extends React.HTMLAttributes<HTMLDivElement> {
  tone?: CardTone;
  padding?: CardPadding;
  as?: 'div' | 'section' | 'article';
}

const TONE_CLASSES: Record<CardTone, string> = {
  default: 'bg-white border border-[#DCE2F2]',
  subtle: 'bg-[#F8FAFC] border border-[#E6EBF7]',
  interactive:
    'bg-white border border-[#DCE2F2] hover:border-[#1D95D1]/60 transition-colors duration-150',
  warning: 'bg-[#FEF6EE] border border-[#DF8B42]/45',
  danger: 'bg-[#FEF2F2] border border-[#DC2626]/30',
};

const PADDING_CLASSES: Record<CardPadding, string> = {
  none: '',
  sm: 'p-3.5 sm:p-4',
  md: 'p-4 sm:p-5',
  lg: 'p-5 sm:p-6',
};

/**
 * Bề mặt Card đơn cấp chuẩn KNA Finance Hub (Single-Elevation Depth).
 * Tránh lồng thẻ trong thẻ; tách nhóm thông tin bằng khoảng trắng và đường phân cách mảnh.
 */
export function Card({
  tone = 'default',
  padding = 'md',
  as = 'div',
  className = '',
  children,
  ...rest
}: CardProps) {
  const Component = as;
  return (
    <Component
      className={`rounded-[12px] ${TONE_CLASSES[tone]} ${PADDING_CLASSES[padding]} ${className}`}
      {...rest}
    >
      {children}
    </Component>
  );
}

export interface SectionHeaderProps {
  title: string;
  tooltipTitle?: string;
  tooltipContent?: string;
  meta?: React.ReactNode;
  actions?: React.ReactNode;
  divider?: boolean;
  className?: string;
}

/**
 * Tiêu đề phân khu chuẩn trong Card / View.
 * Giữ tiêu đề ngắn gọn; đưa phương pháp tính hoặc giải thích vào InfoTooltip.
 */
export function SectionHeader({
  title,
  tooltipTitle,
  tooltipContent,
  meta,
  actions,
  divider = false,
  className = '',
}: SectionHeaderProps) {
  return (
    <div
      className={`flex flex-wrap items-center justify-between gap-2.5 ${
        divider ? 'pb-3 mb-4 border-b border-[#E6EBF7]' : 'mb-3'
      } ${className}`}
    >
      <div className="min-w-0">
        <div className="flex items-center gap-1.5">
          <h2 className="font-sans text-sm sm:text-[15px] font-semibold text-[#232B78] leading-snug">
            {title}
          </h2>
          {tooltipContent && (
            <InfoTooltip
              label={`Giải thích ${title}`}
              title={tooltipTitle || title}
              content={tooltipContent}
            />
          )}
        </div>
        {meta && <div className="text-xs text-[#64748B] mt-0.5">{meta}</div>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div>}
    </div>
  );
}

export interface NumericValueProps {
  children: React.ReactNode;
  align?: 'left' | 'right';
  tone?: 'default' | 'brand' | 'positive' | 'negative' | 'warning' | 'muted';
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  weight?: 'normal' | 'medium' | 'semibold' | 'bold';
  className?: string;
}

const NUMERIC_TONE: Record<NonNullable<NumericValueProps['tone']>, string> = {
  default: 'text-[#111827]',
  brand: 'text-[#232B78]',
  positive: 'text-[#15803D]',
  negative: 'text-[#DC2626]',
  warning: 'text-[#9A4A10]',
  muted: 'text-[#64748B]',
};

const NUMERIC_SIZE: Record<NonNullable<NumericValueProps['size']>, string> = {
  xs: 'text-[11px]',
  sm: 'text-xs',
  md: 'text-sm',
  lg: 'text-lg sm:text-xl',
  xl: 'text-xl sm:text-2xl',
};

const NUMERIC_WEIGHT: Record<NonNullable<NumericValueProps['weight']>, string> = {
  normal: 'font-normal',
  medium: 'font-medium',
  semibold: 'font-semibold',
  bold: 'font-bold',
};

/**
 * Chuẩn hiển thị con số tài chính (JetBrains Mono + tabular-nums).
 */
export function NumericValue({
  children,
  align = 'left',
  tone = 'default',
  size = 'sm',
  weight = 'semibold',
  className = '',
}: NumericValueProps) {
  return (
    <span
      className={`font-mono tabular-nums ${NUMERIC_TONE[tone]} ${NUMERIC_SIZE[size]} ${NUMERIC_WEIGHT[weight]} ${
        align === 'right' ? 'block text-right' : 'inline-block'
      } ${className}`}
    >
      {children}
    </span>
  );
}
