import React, { useEffect, useId, useRef, useState } from 'react';
import { HelpCircle, X } from 'lucide-react';

interface InfoTooltipProps {
  /** Nhãn truy cập cho nút giải thích (vd: "Giải thích chỉ số Số dư tiền theo sổ") */
  label: string;
  /** Tiêu đề ngắn trong hộp chú giải */
  title?: string;
  /** Nội dung giải thích ngắn gọn bằng tiếng Việt dễ hiểu cho người mới */
  content: string;
  /** Dùng trên nền tối (như banner xanh tím than) */
  inverted?: boolean;
  /** Canh lề hộp chú giải */
  align?: 'left' | 'right';
}

/**
 * Nút chú giải trực tiếp ngay trên thẻ KPI hoặc tiêu đề chuyên môn.
 * Hỗ trợ bấm chạm trên mobile, bấm hoặc nhấn Enter/Space bằng bàn phím, Escape hoặc bấm ngoài để đóng.
 * Tự chặn nổi bọt (stopPropagation) để dùng an toàn bên trong thẻ KPI có thể bấm mở ngăn kéo.
 */
export function InfoTooltip({
  label,
  title,
  content,
  inverted = false,
  align = 'left',
}: InfoTooltipProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLSpanElement | null>(null);
  const popoverId = useId();

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (e: MouseEvent | TouchEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('touchstart', handlePointerDown, { passive: true });
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('touchstart', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const stopBubble = (e: React.SyntheticEvent) => {
    e.stopPropagation();
  };

  return (
    <span
      ref={rootRef}
      className="relative inline-flex items-center align-middle"
      onClick={stopBubble}
      onKeyDown={stopBubble}
    >
      <span
        role="button"
        tabIndex={0}
        aria-label={label}
        aria-expanded={open}
        aria-controls={open ? popoverId : undefined}
        onClick={(e) => {
          e.stopPropagation();
          e.preventDefault();
          setOpen((v) => !v);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.stopPropagation();
            e.preventDefault();
            setOpen((v) => !v);
          } else if (e.key === 'Escape' && open) {
            e.stopPropagation();
            setOpen(false);
          }
        }}
        className={`inline-flex items-center justify-center w-5 h-5 rounded-full transition-colors cursor-pointer select-none ${
          inverted
            ? 'text-[#C8D3F5] hover:text-white hover:bg-white/15'
            : 'text-[#6B7280] hover:text-[#232B78] hover:bg-[#EEF1F9]'
        }`}
      >
        <HelpCircle className="w-3.5 h-3.5" aria-hidden="true" />
      </span>

      {open && (
        <div
          id={popoverId}
          role="tooltip"
          className={`absolute top-full mt-1.5 z-40 w-64 sm:w-72 rounded-xl border border-[#232B78]/20 bg-white text-[#111827] shadow-lg p-3 text-left font-sans font-normal normal-case tracking-normal ${
            align === 'right' ? 'right-0' : 'left-0'
          }`}
        >
          <div className="flex items-start justify-between gap-2">
            {title && (
              <p className="text-xs font-semibold text-[#232B78] leading-snug">{title}</p>
            )}
            <span
              role="button"
              tabIndex={0}
              aria-label="Đóng chú giải"
              onClick={(e) => {
                e.stopPropagation();
                setOpen(false);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.stopPropagation();
                  e.preventDefault();
                  setOpen(false);
                }
              }}
              className="ml-auto p-0.5 rounded text-[#6B7280] hover:text-[#232B78] hover:bg-[#F7F9FC] cursor-pointer shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </span>
          </div>
          <p className="text-[11px] leading-relaxed text-[#475569] mt-1">{content}</p>
        </div>
      )}
    </span>
  );
}
