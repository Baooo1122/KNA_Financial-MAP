import React, { useMemo } from 'react';
import { RotateCcw } from 'lucide-react';
import { useFinance } from '../context/FinanceContext.tsx';

interface ReportScopeBarProps {
  /** Nhãn phạm vi riêng của phân hệ khi thực sự khác với bộ lọc chung */
  extraScopeLabel?: string;
  /** Có đang bật bộ lọc cục bộ muốn cho đặt lại nhanh hay không */
  hasLocalFilters?: boolean;
  onResetLocalFilters?: () => void;
}

/**
 * Thanh phạm vi cục bộ (V2.3):
 * Không lặp lại Pháp nhân, Ngày chốt hay Nguồn dữ liệu đã có sẵn trên Global Filter Bar.
 * Chỉ hiển thị khi phân hệ đang áp dụng phạm vi/bộ lọc cục bộ khác với mặc định,
 * hoặc trên mobile khi người dùng cần đổi nhanh ngày chốt.
 */
export function ReportScopeBar({
  extraScopeLabel,
  hasLocalFilters = false,
  onResetLocalFilters,
}: ReportScopeBarProps) {
  const {
    cutoffDateISO,
    isCustomCutoff,
    setCutoffDateISO,
    resetCutoffDate,
  } = useFinance();

  const hasLocalScope = Boolean(extraScopeLabel || hasLocalFilters);

  const handleReset = useMemo(
    () => () => {
      if (hasLocalFilters && onResetLocalFilters) onResetLocalFilters();
      else if (isCustomCutoff) resetCutoffDate();
    },
    [hasLocalFilters, onResetLocalFilters, isCustomCutoff, resetCutoffDate],
  );

  // Khi không có bộ lọc riêng của phân hệ, ẩn hoàn toàn trên desktop (chỉ giữ ô chọn ngày chốt gọn trên mobile nếu đang chốt lùi)
  if (!hasLocalScope && !isCustomCutoff) {
    return null;
  }

  return (
    <section
      aria-label="Bộ lọc đang áp dụng"
      className={`${
        hasLocalScope ? 'flex' : 'flex md:hidden'
      } rounded-lg border border-[#DCE2F2] bg-[#F8FAFC] px-3.5 py-2 flex-wrap items-center justify-between gap-x-3 gap-y-1.5 text-xs`}
    >
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[#334155]">
        {extraScopeLabel && <span className="font-medium text-[#232B78]">{extraScopeLabel}</span>}
        {!hasLocalScope && isCustomCutoff && (
          <span className="text-[#9A4E16] font-medium">Đang xem theo mốc ngày tùy chọn</span>
        )}
      </div>

      <div className="flex items-center gap-2 ml-auto">
        <label className="md:hidden inline-flex items-center text-[11px] text-[#475569]">
          <span className="sr-only">Ngày chốt số liệu</span>
          <input
            type="date"
            aria-label="Ngày chốt số liệu"
            value={cutoffDateISO}
            onChange={(e) => {
              if (e.target.value) setCutoffDateISO(e.target.value);
            }}
            className="px-2 py-1 rounded-md border border-[#DCE2F2] bg-white font-mono text-[11px] text-[#232B78] focus:outline-none focus:border-[#1D95D1]"
          />
        </label>

        {(hasLocalFilters || isCustomCutoff) && (
          <button
            type="button"
            onClick={handleReset}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium text-[#1577AA] hover:text-[#232B78] hover:bg-white transition-colors cursor-pointer"
          >
            <RotateCcw className="w-3 h-3" aria-hidden="true" />
            Đặt lại
          </button>
        )}
      </div>
    </section>
  );
}
