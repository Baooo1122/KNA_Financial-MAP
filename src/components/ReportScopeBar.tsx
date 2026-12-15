import React from 'react';
import { Building2, Calendar, FlaskConical, Radio, RotateCcw } from 'lucide-react';
import { useFinance } from '../context/FinanceContext.tsx';
import { formatDateVN } from '../domain/engine.ts';

interface ReportScopeBarProps {
  /** Nhãn bổ sung cho màn hình cụ thể (vd: kịch bản dự báo, loại tài sản đang lọc) */
  extraScopeLabel?: string;
  /** Có đang bật bộ lọc chéo hoặc bộ lọc cục bộ muốn cho đặt lại cùng lúc hay không */
  hasLocalFilters?: boolean;
  onResetLocalFilters?: () => void;
}

/**
 * Thanh phạm vi báo cáo nhất quán trên các màn hình:
 * Giúp người lần đầu luôn thấy ngay con số đang tính cho Pháp nhân nào, Ngày chốt nào và Nguồn dữ liệu nào,
 * kể cả trên mobile (nơi ô chọn ngày chốt ở top bar bị ẩn).
 */
export function ReportScopeBar({
  extraScopeLabel,
  hasLocalFilters = false,
  onResetLocalFilters,
}: ReportScopeBarProps) {
  const {
    mode,
    workspace,
    entityFilter,
    setEntityFilter,
    cutoffDateISO,
    isCustomCutoff,
    setCutoffDateISO,
    resetCutoffDate,
  } = useFinance();

  const selectedEntity = workspace.entities.find((e) => e.id === entityFilter);
  const entityName = selectedEntity ? selectedEntity.shortName : 'Tất cả pháp nhân KNA';
  const hasAnyActiveFilter = entityFilter !== 'ALL' || isCustomCutoff || hasLocalFilters;

  const handleResetAll = () => {
    if (entityFilter !== 'ALL') setEntityFilter('ALL');
    if (isCustomCutoff) resetCutoffDate();
    if (hasLocalFilters && onResetLocalFilters) onResetLocalFilters();
  };

  return (
    <section
      aria-label="Phạm vi báo cáo đang áp dụng"
      className="rounded-xl border border-[#DCE2F2] bg-white px-3.5 sm:px-4 py-2.5 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-xs"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[#475569]">
        <span className="font-semibold text-[#232B78] inline-flex items-center gap-1.5">
          <Building2 className="w-3.5 h-3.5 text-[#1D95D1] shrink-0" aria-hidden="true" />
          <span>Phạm vi:</span>
          <strong className="text-[#111827]">{entityName}</strong>
        </span>

        <span className="text-[#CBD5E1]" aria-hidden="true">
          |
        </span>

        <span className="inline-flex items-center gap-1.5">
          <Calendar
            className={`w-3.5 h-3.5 shrink-0 ${isCustomCutoff ? 'text-[#DF8B42]' : 'text-[#1D95D1]'}`}
            aria-hidden="true"
          />
          <span>Ngày chốt:</span>
          <strong
            className={`font-mono tabular-nums ${
              isCustomCutoff ? 'text-[#9A4E16]' : 'text-[#232B78]'
            }`}
          >
            {formatDateVN(cutoffDateISO)}
          </strong>
          {isCustomCutoff && (
            <span className="text-[11px] font-medium text-[#9A4E16]">(đang chốt lùi/tùy chọn)</span>
          )}
        </span>

        <span className="hidden sm:inline text-[#CBD5E1]" aria-hidden="true">
          |
        </span>

        <span className="hidden sm:inline-flex items-center gap-1.5">
          {mode === 'demo' ? (
            <>
              <FlaskConical className="w-3.5 h-3.5 text-[#DF8B42] shrink-0" aria-hidden="true" />
              <span className="text-[#9A4E16] font-medium">Nguồn: Dữ liệu mẫu</span>
            </>
          ) : (
            <>
              <Radio className="w-3.5 h-3.5 text-[#1577AA] shrink-0" aria-hidden="true" />
              <span className="text-[#1577AA] font-medium">Nguồn: Sheet thực</span>
            </>
          )}
        </span>

        {extraScopeLabel && (
          <>
            <span className="text-[#CBD5E1]" aria-hidden="true">
              |
            </span>
            <span className="font-medium text-[#232B78]">{extraScopeLabel}</span>
          </>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {/* Cho phép đổi nhanh ngày chốt ngay trên mobile mà không cần mở menu */}
        <label className="md:hidden inline-flex items-center gap-1.5 text-[11px] text-[#475569]">
          <span className="sr-only">Đổi ngày chốt số liệu</span>
          <input
            type="date"
            aria-label="Đổi ngày chốt số liệu"
            value={cutoffDateISO}
            onChange={(e) => {
              if (e.target.value) setCutoffDateISO(e.target.value);
            }}
            className="px-2 py-1 rounded-md border border-[#DCE2F2] bg-[#F7F9FC] font-mono text-[11px] text-[#232B78] focus:outline-none focus:border-[#1D95D1]"
          />
        </label>

        {hasAnyActiveFilter && (
          <button
            type="button"
            onClick={handleResetAll}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[7px] border border-[#DCE2F2] bg-[#F7F9FC] hover:bg-[#EDF7FD] hover:border-[#1D95D1]/40 text-[11px] font-semibold text-[#1577AA] transition-colors cursor-pointer"
          >
            <RotateCcw className="w-3 h-3" aria-hidden="true" />
            Về phạm vi mặc định
          </button>
        )}
      </div>
    </section>
  );
}
