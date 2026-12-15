import React, { useState } from 'react';
import { BookOpen, Info, X } from 'lucide-react';
import { useFinance } from '../context/FinanceContext.tsx';

const INTRO_STORAGE_KEY = 'kna_first_time_intro_dismissed_v1';

/**
 * Khối giới thiệu ngắn gọn cho người dùng lần đầu (P2.5):
 * - Không chặn thao tác xem Tổng quan tài chính.
 * - Lưu trạng thái đóng ở localStorage trình duyệt (không tạo collection Firestore).
 */
export function FirstTimeIntroCard() {
  const { setActiveTab } = useFinance();
  const [dismissed, setDismissed] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(INTRO_STORAGE_KEY) === '1';
    } catch {
      return false;
    }
  });

  if (dismissed) return null;

  const handleDismiss = () => {
    setDismissed(true);
    try {
      window.localStorage.setItem(INTRO_STORAGE_KEY, '1');
    } catch {
      // Bỏ qua nếu trình duyệt chặn storage
    }
  };

  return (
    <section
      aria-label="Hướng dẫn nhanh cách vận hành hệ thống"
      className="rounded-xl border border-[#DCE2F2] bg-[#F7F9FC] px-4 py-3 text-sm text-[#1F2937]"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2.5 min-w-0">
          <Info className="w-4 h-4 text-[#1577AA] shrink-0 mt-1" aria-hidden="true" />
          <div className="min-w-0 space-y-1">
            <p className="text-sm text-[#111827] leading-relaxed">
              <strong>Nhập và sửa sổ gốc trên Google Sheets.</strong> Xem tổng hợp, đối chiếu và đánh giá dự báo tại đây.
            </p>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
              <button
                type="button"
                onClick={() => setActiveTab('feedback')}
                className="inline-flex items-center gap-1 font-semibold text-[#1577AA] hover:text-[#232B78] underline underline-offset-2 cursor-pointer"
              >
                <BookOpen className="w-3.5 h-3.5" aria-hidden="true" />
                Xem hướng dẫn sử dụng &amp; phản hồi
              </button>
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={handleDismiss}
          aria-label="Đóng hướng dẫn nhanh"
          className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-lg text-[#475569] hover:text-[#232B78] hover:bg-white border border-transparent hover:border-[#DCE2F2] transition-colors shrink-0 cursor-pointer"
        >
          <X className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>
    </section>
  );
}
