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
      className={`flex flex-col sm:flex-row sm:flex-wrap sm:items-center justify-between gap-3 pb-1 min-w-0 max-w-full ${className}`}
    >
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2 min-w-0">
          <h1 className="font-editorial text-lg sm:text-[22px] font-semibold text-[#232B78] leading-tight break-words">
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
        <div className="w-full sm:w-auto flex flex-wrap items-center gap-2 min-w-0 max-w-full">
          {actions}
        </div>
      )}
    </header>
  );
}
