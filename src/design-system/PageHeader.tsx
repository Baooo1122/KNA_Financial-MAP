import React from 'react';
import { InfoTooltip } from '../components/InfoTooltip.tsx';

export interface PageHeaderProps {
  title: string;
  tooltipTitle?: string;
  tooltipContent?: string;
  meta?: React.ReactNode;
  actions?: React.ReactNode;
  className?: string;
}

/**
 * Tiêu đề trang chuẩn cho toàn bộ các phân hệ KNA Finance Hub (V2.4).
 * Giữ mật độ gọn gàng: H1 (Lora) + InfoTooltip tùy chọn + metadata text phẳng (không pill) + cụm thao tác bên phải.
 */
export function PageHeader({
  title,
  tooltipTitle,
  tooltipContent,
  meta,
  actions,
  className = '',
}: PageHeaderProps) {
  return (
    <header
      className={`flex flex-wrap items-center justify-between gap-3 pb-1 ${className}`}
    >
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          <h1 className="font-editorial text-xl sm:text-[22px] font-semibold text-[#232B78] leading-tight">
            {title}
          </h1>
          {tooltipContent && (
            <InfoTooltip
              label={`Hướng dẫn ${title}`}
              title={tooltipTitle || title}
              content={tooltipContent}
            />
          )}
        </div>
        {meta && (
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#64748B]">
            {meta}
          </div>
        )}
      </div>

      {actions && (
        <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div>
      )}
    </header>
  );
}
