import React from 'react';
import type { SemanticTone } from './tokens.ts';

export interface StatusBadgeProps {
  tone?: SemanticTone;
  size?: 'xs' | 'sm';
  icon?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}

const TONE_CLASSES: Record<SemanticTone, string> = {
  neutral: 'bg-[#F1F5F9] text-[#475569] border-[#DCE2F2]',
  info: 'bg-[#EDF7FD] text-[#0F5E88] border-[#1D95D1]/30',
  success: 'bg-[#F0FDF4] text-[#15803D] border-[#16A34A]/30',
  warning: 'bg-[#FEF6EE] text-[#9A4A10] border-[#DF8B42]/45',
  danger: 'bg-[#FEF2F2] text-[#991B1B] border-[#DC2626]/30',
  brand: 'bg-[#EEF1F9] text-[#232B78] border-[#232B78]/20',
};

const SIZE_CLASSES: Record<'xs' | 'sm', string> = {
  xs: 'px-2 py-0.5 text-[11px] gap-1',
  sm: 'px-2.5 py-1 text-xs gap-1.5',
};

/**
 * Nhãn trạng thái ngữ nghĩa chuẩn doanh nghiệp (V2.4).
 * Luôn dùng bo góc nhẹ (rounded-md), độ tương phản WCAG AA, kết hợp nhãn chữ tường minh thay vì chỉ màu sắc.
 */
export function StatusBadge({
  tone = 'neutral',
  size = 'xs',
  icon,
  children,
  className = '',
}: StatusBadgeProps) {
  return (
    <span
      className={`inline-flex items-center font-medium leading-tight whitespace-nowrap rounded-[6px] border ${TONE_CLASSES[tone]} ${SIZE_CLASSES[size]} ${className}`}
    >
      {icon && (
        <span className="inline-flex shrink-0" aria-hidden="true">
          {icon}
        </span>
      )}
      <span>{children}</span>
    </span>
  );
}
