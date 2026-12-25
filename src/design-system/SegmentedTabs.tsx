import React from 'react';

export interface TabOption<T extends string = string> {
  id: T;
  label: string;
  count?: number;
  icon?: React.ReactNode;
  disabled?: boolean;
}

export interface SegmentedTabsProps<T extends string = string> {
  items: readonly TabOption<T>[];
  value: T;
  onChange: (next: T) => void;
  variant?: 'segmented' | 'underline';
  size?: 'sm' | 'md';
  ariaLabel: string;
  className?: string;
}

/**
 * Bộ chuyển đổi Tab chuẩn hóa KNA Finance Hub V2.4.
 * Hỗ trợ 2 kiểu chính: segmented (chuyển chế độ/góc nhìn) và underline (chuyển phân khu trang).
 */
export function SegmentedTabs<T extends string = string>({
  items,
  value,
  onChange,
  variant = 'segmented',
  size = 'sm',
  ariaLabel,
  className = '',
}: SegmentedTabsProps<T>) {
  if (variant === 'underline') {
    return (
      <div
        role="tablist"
        aria-label={ariaLabel}
        className={`flex items-center gap-1 overflow-x-auto border-b border-[#DCE2F2] ${className}`}
      >
        {items.map((item) => {
          const active = item.id === value;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={active}
              disabled={item.disabled}
              onClick={() => onChange(item.id)}
              className={`inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 border-b-2 transition-colors duration-150 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                size === 'md' ? 'px-3.5 py-2.5 text-xs' : 'px-3 py-2 text-xs'
              } ${
                active
                  ? 'border-[#232B78] text-[#232B78] font-semibold'
                  : 'border-transparent text-[#64748B] hover:text-[#232B78] hover:border-[#DCE2F2] font-medium'
              }`}
            >
              {item.icon && (
                <span className="inline-flex shrink-0" aria-hidden="true">
                  {item.icon}
                </span>
              )}
              <span>{item.label}</span>
              {typeof item.count === 'number' && (
                <span
                  className={`font-mono tabular-nums text-[11px] px-1.5 py-0.5 rounded-[5px] ${
                    active ? 'bg-[#EEF1F9] text-[#232B78]' : 'bg-[#F1F5F9] text-[#64748B]'
                  }`}
                >
                  {item.count.toLocaleString('vi-VN')}
                </span>
              )}
            </button>
          );
        })}
      </div>
    );
  }

  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={`inline-flex items-center gap-0.5 p-1 rounded-[8px] bg-[#EEF1F9] border border-[#DCE2F2] ${className}`}
    >
      {items.map((item) => {
        const active = item.id === value;
        return (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={active}
            disabled={item.disabled}
            onClick={() => onChange(item.id)}
            className={`inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-[6px] transition-colors duration-150 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
              size === 'md' ? 'px-3 py-1.5 text-xs' : 'px-2.5 py-1 text-xs'
            } ${
              active
                ? 'bg-[#232B78] text-white font-semibold'
                : 'text-[#475569] hover:text-[#232B78] font-medium'
            }`}
          >
            {item.icon && (
              <span className="inline-flex shrink-0" aria-hidden="true">
                {item.icon}
              </span>
            )}
            <span>{item.label}</span>
            {typeof item.count === 'number' && (
              <span
                className={`font-mono tabular-nums text-[11px] ${
                  active ? 'text-white/80' : 'text-[#64748B]'
                }`}
              >
                ({item.count.toLocaleString('vi-VN')})
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
