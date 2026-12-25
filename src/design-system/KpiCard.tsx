import React from 'react';
import { ArrowUpRight } from 'lucide-react';
import { InfoTooltip } from '../components/InfoTooltip.tsx';

export interface KpiCardProps {
  label: string;
  value: React.ReactNode;
  subtext?: React.ReactNode;
  delta?: React.ReactNode;
  tone?: 'default' | 'brand' | 'positive' | 'negative' | 'warning';
  tooltipTitle?: string;
  tooltipContent?: string;
  onClick?: () => void;
  ariaLabel?: string;
  className?: string;
}

const VALUE_TONE_CLASS: Record<NonNullable<KpiCardProps['tone']>, string> = {
  default: 'text-[#111827]',
  brand: 'text-[#232B78]',
  positive: 'text-[#15803D]',
  negative: 'text-[#DC2626]',
  warning: 'text-[#9A4A10]',
};

/**
 * Thẻ KPI điều hành chuẩn hóa KNA Finance Hub V2.4.
 * Cấu trúc nhất quán: Nhãn ngắn (+ InfoTooltip) → Giá trị tabular-nums chủ đạo → So sánh / Ghi chú gọn.
 */
export function KpiCard({
  label,
  value,
  subtext,
  delta,
  tone = 'brand',
  tooltipTitle,
  tooltipContent,
  onClick,
  ariaLabel,
  className = '',
}: KpiCardProps) {
  const interactive = Boolean(onClick);
  const content = (
    <>
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-1 min-w-0">
          <span className="text-xs font-medium text-[#475569] leading-snug">{label}</span>
          {tooltipContent && (
            <InfoTooltip
              label={`Giải thích ${label}`}
              title={tooltipTitle || label}
              content={tooltipContent}
            />
          )}
        </div>
        {interactive && (
          <ArrowUpRight
            className="w-3.5 h-3.5 text-[#94A3B8] group-hover:text-[#1577AA] shrink-0 transition-colors"
            aria-hidden="true"
          />
        )}
      </div>

      <div
        className={`mt-2 font-mono tabular-nums text-xl sm:text-[22px] font-bold tracking-tight leading-none ${VALUE_TONE_CLASS[tone]}`}
      >
        {value}
      </div>

      {(delta || subtext) && (
        <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[#64748B]">
          {delta && <span className="font-medium">{delta}</span>}
          {subtext && <span>{subtext}</span>}
        </div>
      )}
    </>
  );

  if (interactive) {
    return (
      <button
        type="button"
        onClick={onClick}
        aria-label={ariaLabel || `Xem chi tiết ${label}`}
        className={`group w-full text-left bg-white rounded-[12px] border border-[#DCE2F2] hover:border-[#1D95D1]/70 px-4 py-3.5 transition-colors duration-150 cursor-pointer ${className}`}
      >
        {content}
      </button>
    );
  }

  return (
    <div
      className={`bg-white rounded-[12px] border border-[#DCE2F2] px-4 py-3.5 ${className}`}
    >
      {content}
    </div>
  );
}
