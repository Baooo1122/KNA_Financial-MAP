import React from 'react';
import { ArrowLeft, X } from 'lucide-react';
import { useFinance } from '../context/FinanceContext.tsx';

interface ReturnContextBarProps {
  /** Gọi khi người dùng muốn xóa bộ lọc bản ghi đích phát sinh từ cảnh báo. */
  onClearTargetFilter?: () => void;
  clearFilterLabel?: string;
}

/**
 * Thanh ngữ cảnh điều hướng từ cảnh báo (P2.2):
 * Giúp người dùng biết rõ đang xem bản ghi đích từ đâu và có thể quay lại ngữ cảnh trước trong 1 chạm.
 */
export function ReturnContextBar({
  onClearTargetFilter,
  clearFilterLabel = 'Bỏ lọc bản ghi này',
}: ReturnContextBarProps) {
  const {
    navigationReturnContext,
    returnToPreviousContext,
    clearNavigationReturnContext,
  } = useFinance();

  if (!navigationReturnContext) return null;

  return (
    <div
      role="status"
      className="rounded-xl border border-[#1577AA]/30 bg-[#EDF7FD] px-4 py-2.5 flex flex-wrap items-center justify-between gap-2.5 text-sm"
    >
      <div className="flex flex-wrap items-center gap-2 min-w-0">
        <button
          type="button"
          onClick={returnToPreviousContext}
          className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[7px] bg-[#232B78] hover:bg-[#1B2261] text-white text-xs font-semibold transition-colors cursor-pointer shrink-0"
        >
          <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
          Quay lại {navigationReturnContext.fromLabel}
        </button>
        <span className="text-xs sm:text-sm text-[#1F2937] leading-snug">
          {navigationReturnContext.note}
        </span>
      </div>
      <div className="flex items-center gap-2 shrink-0">
        {onClearTargetFilter && (
          <button
            type="button"
            onClick={() => {
              onClearTargetFilter();
              clearNavigationReturnContext();
            }}
            className="min-h-[36px] inline-flex items-center gap-1 px-2.5 py-1 rounded-[7px] border border-[#1577AA]/30 bg-white hover:bg-[#F7F9FC] text-xs font-semibold text-[#232B78] cursor-pointer"
          >
            <X className="w-3.5 h-3.5" aria-hidden="true" />
            {clearFilterLabel}
          </button>
        )}
      </div>
    </div>
  );
}
