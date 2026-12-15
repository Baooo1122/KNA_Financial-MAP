import React from 'react';
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from 'lucide-react';

interface TablePaginationProps {
  page: number;
  pageSize: number;
  totalItems: number;
  totalPages: number;
  startIndex: number;
  endIndex: number;
  onPageChange: (nextPage: number) => void;
  onPageSizeChange: (nextSize: number) => void;
  kpiNote?: string;
}

/**
 * Thanh phân trang bảng hiển thị — tách biệt hoàn toàn với tính toán KPI toàn tập.
 */
export function TablePagination({
  page,
  pageSize,
  totalItems,
  totalPages,
  startIndex,
  endIndex,
  onPageChange,
  onPageSizeChange,
  kpiNote = 'Tổng KPI luôn tính trên 100% tập dữ liệu thỏa bộ lọc, không đổi khi chuyển trang.',
}: TablePaginationProps) {
  return (
    <nav
      aria-label="Phân trang dữ liệu bảng"
      className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-t border-[#DCE2F2] bg-[#F7F9FC] text-xs text-[#475569]"
    >
      <div className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-3">
        <span className="font-medium text-[#232B78] tabular-nums">
          {totalItems === 0
            ? 'Không có bản ghi nào'
            : `Hiển thị ${startIndex.toLocaleString('vi-VN')}–${endIndex.toLocaleString('vi-VN')} / ${totalItems.toLocaleString('vi-VN')} bản ghi`}
        </span>
        <span className="text-[11px] text-[#1577AA] font-medium">{kpiNote}</span>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <label className="inline-flex items-center gap-1.5 text-[#475569]">
          <span>Hiển thị</span>
          <select
            aria-label="Số dòng hiển thị mỗi trang"
            value={pageSize}
            onChange={(e) => onPageSizeChange(Number(e.target.value))}
            className="min-h-[36px] sm:min-h-[32px] rounded-[7px] border border-[#DCE2F2] bg-white px-2.5 py-1 text-xs font-semibold text-[#232B78] focus:outline-none focus:border-[#1D95D1]"
          >
            <option value={25}>25 dòng</option>
            <option value={50}>50 dòng</option>
            <option value={100}>100 dòng</option>
          </select>
        </label>

        <div className="inline-flex items-center gap-1">
          <button
            type="button"
            onClick={() => onPageChange(1)}
            disabled={page <= 1}
            aria-label="Trang đầu"
            className="min-w-[36px] min-h-[36px] sm:min-w-[32px] sm:min-h-[32px] flex items-center justify-center rounded-[7px] border border-[#DCE2F2] bg-white text-[#232B78] hover:bg-[#EDF7FD] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-colors"
          >
            <ChevronsLeft className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onPageChange(page - 1)}
            disabled={page <= 1}
            aria-label="Trang trước"
            className="min-w-[36px] min-h-[36px] sm:min-w-[32px] sm:min-h-[32px] flex items-center justify-center rounded-[7px] border border-[#DCE2F2] bg-white text-[#232B78] hover:bg-[#EDF7FD] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-colors"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
          </button>
          <span className="px-2.5 py-1 font-semibold text-[#232B78] font-mono tabular-nums">
            Trang {page} / {totalPages}
          </span>
          <button
            type="button"
            onClick={() => onPageChange(page + 1)}
            disabled={page >= totalPages}
            aria-label="Trang sau"
            className="min-w-[36px] min-h-[36px] sm:min-w-[32px] sm:min-h-[32px] flex items-center justify-center rounded-[7px] border border-[#DCE2F2] bg-white text-[#232B78] hover:bg-[#EDF7FD] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-colors"
          >
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onPageChange(totalPages)}
            disabled={page >= totalPages}
            aria-label="Trang cuối"
            className="min-w-[36px] min-h-[36px] sm:min-w-[32px] sm:min-h-[32px] flex items-center justify-center rounded-[7px] border border-[#DCE2F2] bg-white text-[#232B78] hover:bg-[#EDF7FD] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-colors"
          >
            <ChevronsRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </nav>
  );
}
