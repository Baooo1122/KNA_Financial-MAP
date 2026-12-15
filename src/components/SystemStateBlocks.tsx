import React from 'react';
import {
  AlertTriangle,
  FileSpreadsheet,
  Inbox,
  RefreshCw,
  Settings,
  ShieldAlert,
} from 'lucide-react';

export function DashboardSkeleton() {
  return (
    <div className="space-y-5 animate-pulse" aria-busy="true" aria-label="Đang tải dữ liệu tài chính">
      <div className="h-24 rounded-xl bg-[#DCE2F2]/70" />
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="h-28 rounded-xl bg-white border border-[#DCE2F2]" />
        <div className="h-28 rounded-xl bg-white border border-[#DCE2F2]" />
        <div className="h-28 rounded-xl bg-white border border-[#DCE2F2]" />
        <div className="h-28 rounded-xl bg-white border border-[#DCE2F2]" />
      </div>
      <div className="h-[360px] rounded-xl bg-white border border-[#DCE2F2]" />
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="h-56 rounded-xl bg-white border border-[#DCE2F2]" />
        <div className="h-56 rounded-xl bg-white border border-[#DCE2F2]" />
      </div>
    </div>
  );
}

interface InlineErrorCardProps {
  title?: string;
  message: string;
  onRetry?: () => void;
  retryLabel?: string;
  busy?: boolean;
}

export function InlineErrorCard({
  title = 'Không thể tải hoặc đồng bộ dữ liệu mới nhất',
  message,
  onRetry,
  retryLabel = 'Thử lại ngay',
  busy = false,
}: InlineErrorCardProps) {
  return (
    <div
      role="alert"
      className="rounded-xl border border-[#DC2626]/30 bg-[#FEF2F2] px-4 py-3.5 flex flex-wrap items-center justify-between gap-3 text-xs"
    >
      <div className="flex items-start gap-2.5 min-w-0">
        <AlertTriangle className="w-4 h-4 text-[#DC2626] shrink-0 mt-0.5" />
        <div className="min-w-0">
          <p className="font-semibold text-[#991B1B]">{title}</p>
          <p className="text-[#7F1D1D] mt-0.5 leading-relaxed">{message}</p>
        </div>
      </div>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          disabled={busy}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[7px] bg-white border border-[#DC2626]/30 text-[#991B1B] hover:bg-[#FEE2E2]/60 font-semibold disabled:opacity-50 shrink-0 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
          {retryLabel}
        </button>
      )}
    </div>
  );
}

interface EmptyStateCardProps {
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
}

export function EmptyStateCard({
  title,
  description,
  actionLabel,
  onAction,
}: EmptyStateCardProps) {
  return (
    <div className="rounded-xl border border-[#DCE2F2] bg-white p-8 text-center space-y-2.5">
      <div className="w-10 h-10 rounded-full bg-[#EEF1F9] text-[#232B78] flex items-center justify-center mx-auto">
        <Inbox className="w-5 h-5" />
      </div>
      <h3 className="text-sm font-semibold text-[#232B78]">{title}</h3>
      <p className="text-xs text-[#6B7280] max-w-md mx-auto leading-relaxed">{description}</p>
      {actionLabel && onAction && (
        <div className="pt-1">
          <button
            type="button"
            onClick={onAction}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-[7px] bg-[#232B78] hover:bg-[#2D3791] text-white text-xs font-medium cursor-pointer"
          >
            {actionLabel}
          </button>
        </div>
      )}
    </div>
  );
}

interface RestrictedAccessCardProps {
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
}

export function RestrictedAccessCard({
  title,
  description,
  actionLabel,
  onAction,
}: RestrictedAccessCardProps) {
  return (
    <div className="max-w-xl mx-auto mt-8 rounded-xl border border-[#DC2626]/25 bg-white p-7 text-center space-y-3">
      <div className="w-10 h-10 rounded-full bg-[#FEF2F2] text-[#DC2626] flex items-center justify-center mx-auto">
        <ShieldAlert className="w-5 h-5" />
      </div>
      <h2 className="font-editorial text-xl font-semibold text-[#232B78]">{title}</h2>
      <p className="text-xs text-[#4B5563] leading-relaxed">{description}</p>
      {actionLabel && onAction && (
        <div className="pt-1">
          <button
            type="button"
            onClick={onAction}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-[7px] bg-[#232B78] hover:bg-[#2D3791] text-white text-xs font-medium cursor-pointer"
          >
            {actionLabel}
          </button>
        </div>
      )}
    </div>
  );
}

interface LiveUnconfiguredGuideProps {
  isAdmin: boolean;
  onOpenAdmin: () => void;
  onRequestDemo: () => void;
}

/**
 * Hướng dẫn thiết lập 3 bước khi đang ở chế độ Sheet thực nhưng chưa kết nối Google Sheet nguồn.
 */
export function LiveUnconfiguredGuide({
  isAdmin,
  onOpenAdmin,
  onRequestDemo,
}: LiveUnconfiguredGuideProps) {
  return (
    <div className="max-w-2xl mx-auto mt-6 bg-white rounded-xl border border-[#DCE2F2] p-6 sm:p-8 space-y-6">
      <div className="space-y-2">
        <div className="inline-flex items-center gap-2 text-xs font-semibold text-[#1D95D1]">
          <FileSpreadsheet className="w-4 h-4" />
          <span>Chế độ Sheet thực · Chưa kết nối bảng tính nguồn</span>
        </div>
        <h1 className="font-editorial text-2xl font-semibold text-[#232B78]">
          Thiết lập kết nối <span className="italic text-[#1D95D1]">Google Sheet</span> cho dữ liệu thực
        </h1>
        <p className="text-sm text-[#4B5563] leading-relaxed">
          Tài khoản của bạn đã được cấp quyền dữ liệu thực, nhưng hệ thống chưa có liên kết Google Sheet nguồn để đọc sổ sách. Hoàn tất 3 bước sau để bắt đầu:
        </p>
      </div>

      <ol className="space-y-3 text-xs text-[#374151]">
        <li className="p-3.5 rounded-lg bg-[#F7F9FC] border border-[#E6EBF7] flex items-start gap-3">
          <span className="w-6 h-6 rounded-full bg-[#232B78] text-white font-mono font-semibold flex items-center justify-center shrink-0">
            1
          </span>
          <div>
            <p className="font-semibold text-[#232B78]">Gắn liên kết Google Sheet nguồn của KNA Group</p>
            <p className="text-[#4B5563] mt-0.5">
              Dán URL file Google Sheet chính (và đảm bảo tài khoản đồng bộ đã được chia sẻ quyền xem/sửa trên Google Drive).
            </p>
          </div>
        </li>
        <li className="p-3.5 rounded-lg bg-[#F7F9FC] border border-[#E6EBF7] flex items-start gap-3">
          <span className="w-6 h-6 rounded-full bg-[#232B78] text-white font-mono font-semibold flex items-center justify-center shrink-0">
            2
          </span>
          <div>
            <p className="font-semibold text-[#232B78]">Xác nhận đủ 5 tab sổ sách bắt buộc</p>
            <p className="text-[#4B5563] mt-0.5">
              Hợp đồng · Tiền thực nhận · Chi phí · Giao dịch thu chi · Đầu tư tài chính.
            </p>
          </div>
        </li>
        <li className="p-3.5 rounded-lg bg-[#F7F9FC] border border-[#E6EBF7] flex items-start gap-3">
          <span className="w-6 h-6 rounded-full bg-[#232B78] text-white font-mono font-semibold flex items-center justify-center shrink-0">
            3
          </span>
          <div>
            <p className="font-semibold text-[#232B78]">Chạy đồng bộ lần đầu để công bố báo cáo</p>
            <p className="text-[#4B5563] mt-0.5">
              Hệ thống sẽ kiểm tra cấu trúc cột, lưu liên kết trực tiếp tới từng tab và tính toàn bộ Dashboard &amp; Dự báo 13 tuần.
            </p>
          </div>
        </li>
      </ol>

      <div className="pt-2 border-t border-[#E6EBF7] flex flex-wrap items-center justify-between gap-3">
        {isAdmin ? (
          <button
            type="button"
            onClick={onOpenAdmin}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-[7px] bg-[#232B78] hover:bg-[#2D3791] text-white text-xs font-semibold cursor-pointer"
          >
            <Settings className="w-4 h-4" />
            Mở Quản trị &amp; Kết nối Sheet
          </button>
        ) : (
          <p className="text-xs text-[#4B5563]">
            Vui lòng liên hệ Quản trị viên (Admin) KNA Group để gắn liên kết Google Sheet nguồn cho phiên làm việc này.
          </p>
        )}

        <button
          type="button"
          onClick={onRequestDemo}
          className="px-3.5 py-2 rounded-[7px] border border-[#DCE2F2] text-xs font-medium text-[#4B5563] hover:text-[#232B78] hover:bg-[#F7F9FC] cursor-pointer"
        >
          Xem thử bằng Dữ liệu mẫu
        </button>
      </div>
    </div>
  );
}
