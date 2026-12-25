import React from 'react';
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from 'lucide-react';
import { Button } from '../design-system/index.ts';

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
 * Thanh phân trang bảng hiển thị chuẩn hóa KNA Design System V2.4.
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
  kpiNote = 'KPI tính trên toàn bộ dữ liệu thỏa bộ lọc.',
}: TablePaginationProps) {
  return (
    <nav
      aria-label="Phân trang dữ liệu bảng"
      className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 border-t border-[#DCE2F2] bg-[#F8FAFC] text-xs text-[#475569]"
    >
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
        <span className="font-medium text-[#232B78] font-mono tabular-nums">
          {totalItems === 0
            ? 'Không có bản ghi nào'
            : `${startIndex.toLocaleString('vi-VN')}–${endIndex.toLocaleString('vi-VN')} / ${totalItems.toLocaleString('vi-VN')} bản ghi`}
        </span>
        <span className="text-[11px] text-[#64748B]">· {kpiNote}</span>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <label className="inline-flex items-center gap-1.5 text-[#475569]">
          <span>Hiển thị</span>
          <select
            aria-label="Số dòng hiển thị mỗi trang"
            value={pageSize}
            onChange={(e) => onPageSizeChange(Number(e.target.value))}
            className="h-8 rounded-[7px] border border-[#DCE2F2] bg-white px-2 text-xs font-medium text-[#232B78] focus:outline-none focus:border-[#1577AA]"
          >
            <option value={25}>25 dòng</option>
            <option value={50}>50 dòng</option>
            <option value={100}>100 dòng</option>
          </select>
        </label>

        <div className="inline-flex items-center gap-1">
          <Button
            variant="secondary"
            size="sm"
            onClick={() => onPageChange(1)}
            disabled={page <= 1}
            aria-label="Trang đầu"
            className="!px-2"
          >
            <ChevronsLeft className="w-3.5 h-3.5" />
          </Button>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => onPageChange(page - 1)}
            disabled={page <= 1}
            aria-label="Trang trước"
            className="!px-2"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
          </Button>
          <span className="px-2.5 py-1 font-medium text-[#232B78] font-mono tabular-nums">
            {page} / {totalPages}
          </span>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => onPageChange(page + 1)}
            disabled={page >= totalPages}
            aria-label="Trang sau"
            className="!px-2"
          >
            <ChevronRight className="w-3.5 h-3.5" />
          </Button>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => onPageChange(totalPages)}
            disabled={page >= totalPages}
            aria-label="Trang cuối"
            className="!px-2"
          >
            <ChevronsRight className="w-3.5 h-3.5" />
          </Button>
        </div>
      </div>
    </nav>
  );
}
