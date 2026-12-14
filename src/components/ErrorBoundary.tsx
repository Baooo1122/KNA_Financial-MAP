import React from 'react';

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error.message || 'Đã xảy ra lỗi không mong muốn trong giao diện.',
    };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#F6F8FC] flex items-center justify-center p-6">
          <div className="max-w-lg w-full bg-white border border-[#DFE6F7] rounded-xl p-6 shadow-[0_4px_20px_-2px_rgba(15,28,63,0.06)]">
            <h1 className="font-editorial text-xl font-semibold text-[#0F1C3F]">
              Phiên làm việc gặp sự cố hiển thị
            </h1>
            <p className="mt-2 text-sm text-[#4B5563] leading-relaxed">
              Hệ thống đã chặn lỗi để bảo vệ dữ liệu sổ cái. Bạn có thể tải lại trang hoặc chuyển về
              chế độ dữ liệu mẫu để tiếp tục kiểm tra.
            </p>
            <pre className="mt-4 p-3 bg-[#F6F8FC] border border-[#DFE6F7] rounded-[7px] text-xs font-mono text-[#DC2626] overflow-x-auto whitespace-pre-wrap break-words">
              {this.state.errorMessage}
            </pre>
            <div className="mt-5 flex items-center gap-3">
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="px-4 py-2 text-sm font-medium bg-[#208D79] text-white rounded-[7px] hover:bg-[#27AF95] transition-colors cursor-pointer"
              >
                Tải lại ứng dụng
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
