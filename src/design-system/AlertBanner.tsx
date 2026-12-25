import React from 'react';
import { AlertTriangle, CheckCircle2, Info, ShieldAlert } from 'lucide-react';

export type AlertTone = 'info' | 'warning' | 'danger' | 'success';

export interface AlertBannerProps {
  tone?: AlertTone;
  title?: string;
  children: React.ReactNode;
  actions?: React.ReactNode;
  className?: string;
}

const ALERT_STYLES: Record<AlertTone, { container: string; iconColor: string; Icon: React.ElementType }> = {
  info: {
    container: 'border-[#1D95D1]/35 bg-[#EDF7FD] text-[#0F5E88]',
    iconColor: 'text-[#1577AA]',
    Icon: Info,
  },
  warning: {
    container: 'border-[#DF8B42]/45 bg-[#FEF6EE] text-[#9A4A10]',
    iconColor: 'text-[#C6722B]',
    Icon: AlertTriangle,
  },
  danger: {
    container: 'border-[#DC2626]/35 bg-[#FEF2F2] text-[#991B1B]',
    iconColor: 'text-[#DC2626]',
    Icon: ShieldAlert,
  },
  success: {
    container: 'border-[#16A34A]/30 bg-[#F0FDF4] text-[#15803D]',
    iconColor: 'text-[#16A34A]',
    Icon: CheckCircle2,
  },
};

/**
 * Dải cảnh báo sự cố / ngoại lệ chuẩn hóa (V2.4).
 * Dùng viền mảnh đồng đều 1px (không dùng thanh viền dày lệch cạnh), luôn đi kèm biểu tượng + nội dung rõ tác động.
 */
export function AlertBanner({
  tone = 'warning',
  title,
  children,
  actions,
  className = '',
}: AlertBannerProps) {
  const { container, iconColor, Icon } = ALERT_STYLES[tone];

  return (
    <div
      role={tone === 'danger' || tone === 'warning' ? 'alert' : 'status'}
      className={`rounded-[10px] border px-3.5 py-2.5 text-xs flex flex-wrap items-center justify-between gap-2.5 ${container} ${className}`}
    >
      <div className="flex items-start gap-2 min-w-0">
        <Icon className={`w-4 h-4 shrink-0 mt-0.5 ${iconColor}`} aria-hidden="true" />
        <div className="min-w-0 leading-relaxed">
          {title && <strong className="font-semibold mr-1">{title}</strong>}
          <span>{children}</span>
        </div>
      </div>
      {actions && <div className="flex items-center gap-2 shrink-0">{actions}</div>}
    </div>
  );
}
