import React from 'react';
import { ArrowLeft, X } from 'lucide-react';
import { useFinance } from '../context/FinanceContext.tsx';
import { AlertBanner, Button } from '../design-system/index.ts';

interface ReturnContextBarProps {
  /** Gọi khi người dùng muốn xóa bộ lọc bản ghi đích phát sinh từ cảnh báo. */
  onClearTargetFilter?: () => void;
  clearFilterLabel?: string;
}

/**
 * Thanh ngữ cảnh điều hướng từ cảnh báo — chuẩn hóa bằng AlertBanner & Button (V2.4).
 */
export function ReturnContextBar({
  onClearTargetFilter,
  clearFilterLabel = 'Bỏ lọc bản ghi này',
}: ReturnContextBarProps) {
  const {
    navigationReturnContext,
    returnToPreviousContext,
    clearNavigationReturnContext,
  } = useFinance();

  if (!navigationReturnContext) return null;

  return (
    <AlertBanner
      tone="info"
      actions={
        <>
          <Button
            variant="primary"
            size="sm"
            leftIcon={<ArrowLeft className="w-3.5 h-3.5" />}
            onClick={returnToPreviousContext}
          >
            Quay lại {navigationReturnContext.fromLabel}
          </Button>
          {onClearTargetFilter && (
            <Button
              variant="secondary"
              size="sm"
              leftIcon={<X className="w-3.5 h-3.5" />}
              onClick={() => {
                onClearTargetFilter();
                clearNavigationReturnContext();
              }}
            >
              {clearFilterLabel}
            </Button>
          )}
        </>
      }
    >
      {navigationReturnContext.note}
    </AlertBanner>
  );
}
