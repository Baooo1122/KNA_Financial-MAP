import React from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  CheckCircle2,
  Clock,
  HardDrive,
  Loader2,
  RefreshCw,
} from 'lucide-react';
import type { SheetWriteStatus } from '../domain/types.ts';

interface SheetSyncStatusBadgeProps {
  status?: SheetWriteStatus;
  updatedRange?: string;
  fixedRowId?: string;
  controlStatus?: string;
  errorMessage?: string;
  sandboxMode?: boolean;
  readbackVerified?: boolean;
  retryLocked?: boolean;
  attempts?: number;
  onRetry?: () => void;
  retrying?: boolean;
}

export const SheetSyncStatusBadge: React.FC<SheetSyncStatusBadgeProps> = ({
  status,
  updatedRange,
  fixedRowId,
  controlStatus,
  errorMessage,
  sandboxMode,
  readbackVerified,
  retryLocked = false,
  attempts,
  onRetry,
  retrying = false,
}) => {
  if (!status) {
    return (
      <span className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-500">
        Đọc từ sổ gốc
      </span>
    );
  }

  if (status === 'saving' || retrying) {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-md border border-blue-200 bg-blue-50 px-2.5 py-0.5 text-[11px] font-semibold text-blue-700">
        <Loader2 className="w-3 h-3 animate-spin" />
        Đang lưu
      </span>
    );
  }

  if (status === 'saved_local') {
    return (
      <div className="inline-flex flex-wrap items-center gap-1.5">
        <span
          className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-slate-100 px-2.5 py-0.5 text-[11px] font-semibold text-slate-700"
          title={errorMessage || 'Đã lưu tạm trên hệ thống, chưa đồng bộ sang Google Sheets'}
        >
          <HardDrive className="w-3 h-3" />
          Đã lưu tạm
        </span>
        {onRetry && !retryLocked && (
          <button
            type="button"
            onClick={onRetry}
            className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 transition cursor-pointer"
          >
            <RefreshCw className="w-3 h-3" />
            Đồng bộ Sheets
          </button>
        )}
      </div>
    );
  }

  if (status === 'synced') {
    return (
      <div className="inline-flex flex-col items-start gap-0.5">
        <span
          className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700"
          title={
            updatedRange
              ? `Vị trí ghi: ${updatedRange}${fixedRowId ? ` · ID sổ: ${fixedRowId}` : ''}${readbackVerified ? ' · Đã đối chiếu công thức & dữ liệu' : ''}`
              : 'Đã đồng bộ Google Sheets'
          }
        >
          <CheckCircle2 className="w-3 h-3" />
          Đã đồng bộ Google Sheets{sandboxMode ? ' (Mô phỏng)' : ''}
        </span>
        <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-slate-500">
          {fixedRowId && <span className="font-mono font-semibold text-[#232B78]">{fixedRowId}</span>}
          {updatedRange && <span className="font-mono">{updatedRange}</span>}
          {controlStatus && (
            <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-700">
              {controlStatus}
            </span>
          )}
        </div>
      </div>
    );
  }

  if (status === 'pending_sync') {
    return (
      <div className="inline-flex flex-col items-start gap-1">
        <div className="inline-flex flex-wrap items-center gap-1.5">
          <span
            className="inline-flex items-center gap-1 rounded-md border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800"
            title={errorMessage || 'Đang chờ đồng bộ về Google Sheets'}
          >
            <Clock className="w-3 h-3" />
            Chờ đồng bộ
          </span>
          {onRetry && !retryLocked && (
            <button
              type="button"
              onClick={onRetry}
              className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 transition cursor-pointer"
            >
              <RefreshCw className="w-3 h-3" />
              Thử lại
            </button>
          )}
        </div>
        {errorMessage && (
          <span className="text-[10px] text-amber-700 max-w-[260px] leading-snug">
            {errorMessage}
          </span>
        )}
      </div>
    );
  }

  if (status === 'needs_reconciliation') {
    return (
      <div className="inline-flex flex-col items-start gap-1">
        <span
          className="inline-flex items-center gap-1 rounded-md border border-purple-300 bg-purple-50 px-2.5 py-0.5 text-[11px] font-semibold text-purple-800"
          title={
            errorMessage ||
            'Cần đối chiếu trực tiếp trên Google Sheets. Đã khóa nút gửi lại tự động để tránh tạo dòng trùng.'
          }
        >
          <AlertOctagon className="w-3 h-3" />
          Cần đối chiếu (Đã khóa gửi lại)
        </span>
        {fixedRowId && (
          <span className="text-[10px] font-mono text-purple-700">ID sổ dự kiến: {fixedRowId}</span>
        )}
        {errorMessage && (
          <span className="text-[10px] text-purple-700 max-w-[260px] leading-snug">
            {errorMessage}
          </span>
        )}
      </div>
    );
  }

  // write_error (Đồng bộ thất bại)
  return (
    <div className="inline-flex flex-col items-start gap-1">
      <div className="inline-flex flex-wrap items-center gap-1.5">
        <span
          className="inline-flex items-center gap-1 rounded-md border border-rose-200 bg-rose-50 px-2.5 py-0.5 text-[11px] font-semibold text-rose-700"
          title={errorMessage || 'Đồng bộ Google Sheets thất bại'}
        >
          <AlertTriangle className="w-3 h-3" />
          Đồng bộ thất bại{attempts && attempts > 1 ? ` (${attempts})` : ''}
        </span>
        {onRetry && !retryLocked && (
          <button
            type="button"
            onClick={onRetry}
            className="inline-flex items-center gap-1 rounded-md border border-rose-200 bg-white px-2 py-0.5 text-[11px] font-semibold text-rose-700 hover:bg-rose-50 transition cursor-pointer"
          >
            <RefreshCw className="w-3 h-3" />
            Thử lại an toàn
          </button>
        )}
      </div>
      {errorMessage && (
        <span className="text-[10px] text-rose-600 max-w-[260px] leading-snug">
          {errorMessage}
        </span>
      )}
    </div>
  );
};
