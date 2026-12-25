import React from 'react';
import { Loader2 } from 'lucide-react';

export type ButtonVariant = 'primary' | 'secondary' | 'accent' | 'ghost' | 'danger' | 'subtle';
export type ButtonSize = 'xs' | 'sm' | 'md' | 'lg';

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  leftIcon?: React.ReactNode;
  rightIcon?: React.ReactNode;
  fullWidth?: boolean;
}

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary:
    'bg-[#232B78] hover:bg-[#2D3791] active:bg-[#1A2060] text-white border border-transparent',
  secondary:
    'bg-white hover:bg-[#F7F9FC] active:bg-[#EEF1F9] text-[#232B78] border border-[#DCE2F2]',
  accent:
    'bg-[#1577AA] hover:bg-[#0F5E88] active:bg-[#0F5E88] text-white border border-transparent',
  ghost:
    'bg-transparent hover:bg-[#EEF1F9]/80 active:bg-[#EEF1F9] text-[#475569] hover:text-[#232B78] border border-transparent',
  danger:
    'bg-[#DC2626] hover:bg-[#B91C1C] active:bg-[#991B1B] text-white border border-transparent',
  subtle:
    'bg-[#EDF7FD] hover:bg-[#DFF1FB] text-[#0F5E88] border border-[#1D95D1]/30',
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  xs: 'h-7 px-2.5 text-[11px] gap-1 rounded-[6px]',
  sm: 'h-8 px-3 text-xs gap-1.5 rounded-[7px]',
  md: 'h-9 px-3.5 text-xs gap-1.5 rounded-[8px]',
  lg: 'h-10 px-4 text-sm gap-2 rounded-[8px]',
};

/**
 * Nút thao tác chuẩn hóa KNA Finance Hub V2.4.
 * Bảo đảm một dòng (whitespace-nowrap), focus-visible rõ ràng và chuyển động <= 150ms.
 */
export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  {
    variant = 'secondary',
    size = 'md',
    loading = false,
    leftIcon,
    rightIcon,
    fullWidth = false,
    disabled,
    type = 'button',
    className = '',
    children,
    ...rest
  },
  ref,
) {
  const isDisabled = Boolean(disabled || loading);

  return (
    <button
      ref={ref}
      type={type}
      disabled={isDisabled}
      className={`inline-flex items-center justify-center font-medium whitespace-nowrap shrink-0 select-none transition-colors duration-150 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${VARIANT_CLASSES[variant]} ${SIZE_CLASSES[size]} ${fullWidth ? 'w-full' : ''} ${className}`}
      {...rest}
    >
      {loading ? (
        <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" aria-hidden="true" />
      ) : (
        leftIcon && <span className="inline-flex shrink-0" aria-hidden="true">{leftIcon}</span>
      )}
      {children}
      {!loading && rightIcon && (
        <span className="inline-flex shrink-0" aria-hidden="true">
          {rightIcon}
        </span>
      )}
    </button>
  );
});
