import React from 'react';
import {
  FileSpreadsheet,
  Inbox,
  RefreshCw,
  Settings,
  ShieldAlert,
} from 'lucide-react';
import { AlertBanner, Button, Card } from '../design-system/index.ts';

export function DashboardSkeleton() {
  return (
    <div
      className="space-y-4 animate-pulse"
      aria-busy="true"
      aria-label="Đang tải dữ liệu tài chính"
    >
      <div className="h-14 rounded-[12px] bg-[#DCE2F2]/60" />
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
        <div className="h-24 rounded-[12px] bg-white border border-[#DCE2F2]" />
        <div className="h-24 rounded-[12px] bg-white border border-[#DCE2F2]" />
        <div className="h-24 rounded-[12px] bg-white border border-[#DCE2F2]" />
        <div className="h-24 rounded-[12px] bg-white border border-[#DCE2F2]" />
      </div>
      <div className="h-[340px] rounded-[12px] bg-white border border-[#DCE2F2]" />
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="h-52 rounded-[12px] bg-white border border-[#DCE2F2]" />
        <div className="h-52 rounded-[12px] bg-white border border-[#DCE2F2]" />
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
    <AlertBanner
      tone="danger"
      title={title}
      actions={
        onRetry ? (
          <Button
            variant="secondary"
            size="sm"
            loading={busy}
            leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
            onClick={onRetry}
          >
            {retryLabel}
          </Button>
        ) : undefined
      }
    >
      {message}
    </AlertBanner>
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
    <Card padding="lg" className="text-center space-y-2.5">
      <div className="w-10 h-10 rounded-full bg-[#EEF1F9] text-[#232B78] flex items-center justify-center mx-auto">
        <Inbox className="w-5 h-5" aria-hidden="true" />
      </div>
      <h3 className="text-sm font-semibold text-[#232B78]">{title}</h3>
      <p className="text-xs text-[#64748B] max-w-md mx-auto leading-relaxed">{description}</p>
      {actionLabel && onAction && (
        <div className="pt-1">
          <Button variant="primary" size="md" onClick={onAction}>
            {actionLabel}
          </Button>
        </div>
      )}
    </Card>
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
    <Card
      padding="lg"
      className="max-w-xl mx-auto mt-8 border-[#DC2626]/25 text-center space-y-3"
    >
      <div className="w-10 h-10 rounded-full bg-[#FEF2F2] text-[#DC2626] flex items-center justify-center mx-auto">
        <ShieldAlert className="w-5 h-5" aria-hidden="true" />
      </div>
      <h2 className="font-editorial text-xl font-semibold text-[#232B78]">{title}</h2>
      <p className="text-xs text-[#475569] leading-relaxed">{description}</p>
      {actionLabel && onAction && (
        <div className="pt-1">
          <Button variant="primary" size="md" onClick={onAction}>
            {actionLabel}
          </Button>
        </div>
      )}
    </Card>
  );
}

interface LiveUnconfiguredGuideProps {
  isAdmin: boolean;
  onOpenAdmin: () => void;
  onRequestDemo?: () => void;
}

/**
 * Hướng dẫn thiết lập 3 bước khi đang ở chế độ dữ liệu thực nhưng chưa kết nối Google Sheet nguồn.
 */
export function LiveUnconfiguredGuide({
  isAdmin,
  onOpenAdmin,
  onRequestDemo,
}: LiveUnconfiguredGuideProps) {
  return (
    <Card padding="lg" className="max-w-2xl mx-auto mt-6 space-y-5">
      <div className="space-y-1.5">
        <div className="inline-flex items-center gap-2 text-xs font-semibold text-[#1577AA]">
          <FileSpreadsheet className="w-4 h-4" aria-hidden="true" />
          <span>Dữ liệu thực · Chưa kết nối bảng tính nguồn</span>
        </div>
        <h1 className="font-editorial text-xl sm:text-2xl font-semibold text-[#232B78]">
          Thiết lập kết nối Google Sheet cho dữ liệu thực
        </h1>
        <p className="text-xs sm:text-sm text-[#475569] leading-relaxed">
          Tài khoản đã được cấp quyền dữ liệu thực, nhưng hệ thống chưa có liên kết Google Sheet nguồn để đọc sổ sách. Hoàn tất 3 bước sau để bắt đầu:
        </p>
      </div>

      <ol className="space-y-2.5 text-xs text-[#334155]">
        <li className="p-3.5 rounded-[10px] bg-[#F8FAFC] border border-[#E6EBF7] flex items-start gap-3">
          <span className="w-6 h-6 rounded-[6px] bg-[#232B78] text-white font-mono font-semibold flex items-center justify-center shrink-0">
            1
          </span>
          <div>
            <p className="font-semibold text-[#232B78]">Gắn đúng URL file Google Sheets (không dùng link thư mục Drive)</p>
            <p className="text-[#475569] mt-0.5">
              Cấu hình độc lập các file nguồn KNA_hop_dong, KNA_Ke_toan, KNA_Quy_chi_chung và (tùy chọn) KNA_Dau_tu trong Quản trị hệ thống → Nguồn dữ liệu.
            </p>
          </div>
        </li>
        <li className="p-3.5 rounded-[10px] bg-[#F8FAFC] border border-[#E6EBF7] flex items-start gap-3">
          <span className="w-6 h-6 rounded-[6px] bg-[#232B78] text-white font-mono font-semibold flex items-center justify-center shrink-0">
            2
          </span>
          <div>
            <p className="font-semibold text-[#232B78]">Kiểm tra kết nối chỉ-đọc (READ-ONLY)</p>
            <p className="text-[#475569] mt-0.5">
              Hệ thống tự động đối chiếu metadata tab thực tế của từng file; nguồn chưa cấu hình như KNA_Dau_tu không chặn các nguồn còn lại.
            </p>
          </div>
        </li>
        <li className="p-3.5 rounded-[10px] bg-[#F8FAFC] border border-[#E6EBF7] flex items-start gap-3">
          <span className="w-6 h-6 rounded-[6px] bg-[#232B78] text-white font-mono font-semibold flex items-center justify-center shrink-0">
            3
          </span>
          <div>
            <p className="font-semibold text-[#232B78]">Đồng bộ dữ liệu để hiển thị toàn bộ báo cáo thực</p>
            <p className="text-[#475569] mt-0.5">
              Mỗi nguồn đồng bộ độc lập và cô lập lỗi, không làm mất dữ liệu hợp lệ của các nguồn khác.
            </p>
          </div>
        </li>
      </ol>

      <div className="pt-3 border-t border-[#E6EBF7] flex flex-wrap items-center justify-between gap-3">
        {isAdmin ? (
          <Button
            variant="primary"
            size="md"
            leftIcon={<Settings className="w-4 h-4" />}
            onClick={onOpenAdmin}
          >
            Mở Quản trị &amp; Kết nối Sheet
          </Button>
        ) : (
          <p className="text-xs text-[#475569]">
            Vui lòng liên hệ Quản trị hệ thống KNA Group để gắn liên kết Google Sheet nguồn.
          </p>
        )}

        {onRequestDemo && (
          <Button variant="secondary" size="md" onClick={onRequestDemo}>
            Xem thử bằng Dữ liệu mẫu
          </Button>
        )}
      </div>
    </Card>
  );
}
