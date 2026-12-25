import React from 'react';

export interface DataTableContainerProps {
  children: React.ReactNode;
  maxHeightClass?: string;
  className?: string;
}

/**
 * Khung bảng tài chính chuẩn hóa (V2.4):
 * - Đường viền 1px thống nhất, cuộn ngang an toàn trên màn hình nhỏ.
 * - Dòng mật độ cao (40px), số căn phải tabular-nums, chữ căn trái.
 */
export function DataTableContainer({
  children,
  maxHeightClass = '',
  className = '',
}: DataTableContainerProps) {
  return (
    <div
      className={`overflow-x-auto rounded-[12px] border border-[#DCE2F2] bg-white ${maxHeightClass} ${className}`}
    >
      {children}
    </div>
  );
}

export interface TableHeadCellProps extends React.ThHTMLAttributes<HTMLTableCellElement> {
  align?: 'left' | 'right' | 'center';
}

export function TableHeadCell({
  align = 'left',
  className = '',
  children,
  ...rest
}: TableHeadCellProps) {
  const alignCls =
    align === 'right' ? 'text-right' : align === 'center' ? 'text-center' : 'text-left';
  return (
    <th
      scope="col"
      className={`px-3.5 py-2.5 text-[11px] font-semibold text-[#475569] bg-[#F8FAFC] border-b border-[#DCE2F2] whitespace-nowrap ${alignCls} ${className}`}
      {...rest}
    >
      {children}
    </th>
  );
}

export interface TableCellProps extends React.TdHTMLAttributes<HTMLTableCellElement> {
  align?: 'left' | 'right' | 'center';
  numeric?: boolean;
}

export function TableCell({
  align = 'left',
  numeric = false,
  className = '',
  children,
  ...rest
}: TableCellProps) {
  const alignCls =
    align === 'right' || numeric
      ? 'text-right'
      : align === 'center'
        ? 'text-center'
        : 'text-left';
  return (
    <td
      className={`px-3.5 py-2.5 text-xs text-[#111827] border-b border-[#E6EBF7] ${alignCls} ${
        numeric ? 'font-mono tabular-nums whitespace-nowrap' : ''
      } ${className}`}
      {...rest}
    >
      {children}
    </td>
  );
}

export interface TableRowProps extends React.HTMLAttributes<HTMLTableRowElement> {
  interactive?: boolean;
  selected?: boolean;
}

export function TableRow({
  interactive = false,
  selected = false,
  className = '',
  children,
  ...rest
}: TableRowProps) {
  return (
    <tr
      className={`transition-colors duration-100 ${
        selected
          ? 'bg-[#EDF7FD]/70'
          : interactive
            ? 'hover:bg-[#F7F9FC] cursor-pointer'
            : 'hover:bg-[#F8FAFC]'
      } ${className}`}
      {...rest}
    >
      {children}
    </tr>
  );
}

export interface TableEmptyRowProps {
  colSpan: number;
  message: string;
}

export function TableEmptyRow({ colSpan, message }: TableEmptyRowProps) {
  return (
    <tr>
      <td colSpan={colSpan} className="px-4 py-10 text-center text-xs text-[#64748B]">
        {message}
      </td>
    </tr>
  );
}
