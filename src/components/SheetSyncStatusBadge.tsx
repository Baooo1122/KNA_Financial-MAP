import React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Loader2,
  RefreshCw,
} from 'lucide-react';
import type { SheetWriteStatus } from '../domain/types.ts';

interface SheetSyncStatusBadgeProps {
  status?: SheetWriteStatus;
  updatedRange?: string;
  errorMessage?: string;
  sandboxMode?: boolean;
  readbackVerified?: boolean;
  attempts?: number;
  onRetry?: () => void;
  retrying?: boolean;
}

export const SheetSyncStatusBadge: React.FC<SheetSyncStatusBadgeProps> = ({
  status,
  updatedRange,
  errorMessage,
  sandboxMode,
  readbackVerified,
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

  if (status === 'synced') {
    return (
      <div className="inline-flex flex-col items-start gap-0.5">
        <span
          className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700"
          title={
            updatedRange
              ? `Vị trí ghi: ${updatedRange}${readbackVerified ? ' · Đã đọc đối chiếu' : ''}`
              : 'Đã ghi đồng bộ Google Sheets'
          }
        >
          <CheckCircle2 className="w-3 h-3" />
          Đã ghi Sheets{sandboxMode ? ' (Demo)' : ''}
        </span>
        {updatedRange && (
          <span className="text-[10px] font-mono text-slate-500">{updatedRange}</span>
        )}
      </div>
    );
  }

  if (status === 'pending_sync') {
    return (
      <div className="inline-flex flex-wrap items-center gap-1.5">
        <span
          className="inline-flex items-center gap-1 rounded-md border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800"
          title={errorMessage || 'Đang chờ đồng bộ về Google Sheets'}
        >
          <Clock className="w-3 h-3" />
          Chờ đồng bộ
        </span>
        {onRetry && (
          <button
            type="button"
            onClick={onRetry}
            className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 transition"
          >
            <RefreshCw className="w-3 h-3" />
            Thử lại
          </button>
        )}
      </div>
    );
  }

  // write_error
  return (
    <div className="inline-flex flex-col items-start gap-1">
      <div className="inline-flex flex-wrap items-center gap-1.5">
        <span
          className="inline-flex items-center gap-1 rounded-md border border-rose-200 bg-rose-50 px-2.5 py-0.5 text-[11px] font-semibold text-rose-700"
          title={errorMessage || 'Lỗi ghi Google Sheets'}
        >
          <AlertTriangle className="w-3 h-3" />
          Lỗi ghi{attempts && attempts > 1 ? ` (${attempts})` : ''}
        </span>
        {onRetry && (
          <button
            type="button"
            onClick={onRetry}
            className="inline-flex items-center gap-1 rounded-md border border-rose-200 bg-white px-2 py-0.5 text-[11px] font-semibold text-rose-700 hover:bg-rose-50 transition"
          >
            <RefreshCw className="w-3 h-3" />
            Thử lại
          </button>
        )}
      </div>
      {errorMessage && (
        <span className="text-[10px] text-rose-600 max-w-[240px] leading-snug">
          {errorMessage}
        </span>
      )}
    </div>
  );
};
