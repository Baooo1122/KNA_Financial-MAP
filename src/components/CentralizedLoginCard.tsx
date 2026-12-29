import React, { useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  Info,
  KeyRound,
  Mail,
  X,
} from 'lucide-react';
import { useFinance } from '../context/FinanceContext.tsx';
import { shouldHideLoginDemoButton } from '../domain/centralizedAuth.ts';
import {
  getFirebaseAuthorizedDomainsUrl,
  getFirebaseSignInProvidersUrl,
  getGoogleCloudCredentialsUrl,
  isDomainAuthorizationErrorCode,
} from '../domain/firebaseAuthErrors.ts';
import { Button } from '../design-system/index.ts';
import {
  BRAND_LOGO_PATHS,
  KCapitalSignature,
  KnaEcosystemStrip,
} from './KnaBrandAssets.tsx';

function GoogleLogoSvg() {
  return (
    <svg className="w-4 h-4 shrink-0" viewBox="0 0 48 48" aria-hidden="true">
      <path
        fill="#EA4335"
        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
      />
      <path
        fill="#4285F4"
        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
      />
      <path
        fill="#FBBC05"
        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
      />
      <path
        fill="#34A853"
        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
      />
    </svg>
  );
}

export function CentralizedLoginCard() {
  const {
    setMode,
    signInGoogle,
    signInWithEmailPassword,
    requestPasswordResetEmail,
    googleSignInError,
    clearGoogleSignInError,
    authNotice,
    clearAuthNotice,
  } = useFinance();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [forgotMode, setForgotMode] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [copiedDomain, setCopiedDomain] = useState<string | null>(null);

  const hideDemoOnLogin = shouldHideLoginDemoButton();

  const handleCopyHostname = async (hostname: string) => {
    try {
      await navigator.clipboard.writeText(hostname);
      setCopiedDomain(hostname);
      window.setTimeout(() => {
        setCopiedDomain((prev) => (prev === hostname ? null : prev));
      }, 2000);
    } catch {
      setCopiedDomain(null);
    }
  };

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    setIsSubmitting(true);
    try {
      const res = await signInWithEmailPassword({
        email,
        password,
        rememberMe,
      });
      if (res.activatedFlow) {
        setPassword('');
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleForgotSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    setIsSubmitting(true);
    try {
      await requestPasswordResetEmail(email);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="max-w-xl mx-auto mt-4 sm:mt-6 bg-white rounded-xl border border-[#DCE2F2] p-6 sm:p-8 space-y-6">
      <div className="text-center space-y-3">
        <div className="flex justify-center">
          <img
            src={BRAND_LOGO_PATHS.knaGroup}
            alt="KNA Group — Kiến tạo giá trị - Phát triển bền vững"
            referrerPolicy="no-referrer"
            className="h-14 sm:h-16 w-auto object-contain"
          />
        </div>
        <div className="space-y-1">
          <h1 className="font-editorial text-2xl sm:text-3xl font-semibold text-[#232B78]">
            KNA Finance Hub
          </h1>
          <p className="text-sm text-[#4B5563]">
            Hệ thống quản trị tài chính nội bộ KNA Group
          </p>
        </div>
      </div>

      {!forgotMode ? (
        <form onSubmit={handlePasswordSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <label
              htmlFor="kna-login-email"
              className="block text-xs font-semibold text-[#1E293B]"
            >
              Email đăng nhập
            </label>
            <div className="relative">
              <Mail className="w-4 h-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="kna-login-email"
                type="email"
                autoComplete="username"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="Nhập địa chỉ email đã được cấp"
                className="w-full pl-9 pr-3 py-2.5 text-sm text-[#0F172A] bg-white border border-[#CBD5E1] rounded-lg focus:outline-none focus:border-[#1D95D1] focus:ring-2 focus:ring-[#1D95D1]/15"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="kna-login-password"
              className="block text-xs font-semibold text-[#1E293B]"
            >
              Mật khẩu
            </label>
            <div className="relative">
              <KeyRound className="w-4 h-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="kna-login-password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full pl-9 pr-10 py-2.5 text-sm text-[#0F172A] bg-white border border-[#CBD5E1] rounded-lg focus:outline-none focus:border-[#1D95D1] focus:ring-2 focus:ring-[#1D95D1]/15"
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#64748B] hover:text-[#232B78] cursor-pointer"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
            <p className="text-[11px] text-[#64748B]">
              Lần đầu kích hoạt: nhập Email đã được cấp cùng mã khởi tạo{' '}
              <code className="font-mono font-semibold text-[#232B78]">11223344</code> để nhận liên kết xác minh một lần qua Gmail.
            </p>
          </div>

          <div className="flex items-center justify-between gap-2 text-xs">
            <label className="inline-flex items-center gap-2 text-[#334155] cursor-pointer select-none">
              <input
                type="checkbox"
                checked={rememberMe}
                onChange={(e) => setRememberMe(e.target.checked)}
                className="w-4 h-4 rounded border-[#CBD5E1] text-[#232B78] focus:ring-[#1D95D1]"
              />
              Ghi nhớ đăng nhập
            </label>
            <button
              type="button"
              onClick={() => {
                clearGoogleSignInError();
                clearAuthNotice();
                setForgotMode(true);
              }}
              className="font-medium text-[#1D95D1] hover:text-[#232B78] hover:underline cursor-pointer"
            >
              Quên mật khẩu?
            </button>
          </div>

          <Button
            type="submit"
            variant="primary"
            size="lg"
            disabled={isSubmitting}
            className="w-full justify-center"
          >
            {isSubmitting ? 'Đang xác thực...' : 'Đăng nhập'}
          </Button>
        </form>
      ) : (
        <form onSubmit={handleForgotSubmit} className="space-y-4">
          <div className="space-y-1">
            <h2 className="text-sm font-semibold text-[#232B78]">
              Khôi phục / Thiết lập lại mật khẩu
            </h2>
            <p className="text-xs text-[#4B5563] leading-relaxed">
              Nhập địa chỉ Gmail đã được Quản trị viên cấp. Hệ thống sẽ gửi liên kết đặt lại mật khẩu một lần đến hộp thư của bạn.
            </p>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="kna-reset-email"
              className="block text-xs font-semibold text-[#1E293B]"
            >
              Email đăng nhập
            </label>
            <input
              id="kna-reset-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="Nhập địa chỉ email đã được cấp"
              className="w-full px-3 py-2.5 text-sm text-[#0F172A] bg-white border border-[#CBD5E1] rounded-lg focus:outline-none focus:border-[#1D95D1] focus:ring-2 focus:ring-[#1D95D1]/15"
            />
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
            <Button
              type="submit"
              variant="primary"
              size="lg"
              disabled={isSubmitting}
              className="flex-1 justify-center"
            >
              {isSubmitting ? 'Đang gửi liên kết...' : 'Gửi liên kết đặt lại mật khẩu'}
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="lg"
              onClick={() => {
                clearGoogleSignInError();
                clearAuthNotice();
                setForgotMode(false);
              }}
              className="justify-center"
            >
              <ArrowLeft className="w-4 h-4" />
              Quay lại
            </Button>
          </div>
        </form>
      )}

      <div className="relative flex items-center py-1">
        <div className="flex-grow border-t border-[#E6EBF7]" />
        <span className="px-3 text-xs text-[#64748B]">Hoặc</span>
        <div className="flex-grow border-t border-[#E6EBF7]" />
      </div>

      <div className="space-y-3">
        <Button
          type="button"
          variant="secondary"
          size="lg"
          onClick={() => void signInGoogle()}
          className="w-full justify-center"
        >
          <span className="w-5 h-5 rounded-full bg-white flex items-center justify-center border border-[#E2E8F0]">
            <GoogleLogoSvg />
          </span>
          Đăng nhập bằng Google dành cho Quản trị viên
        </Button>

        <p className="text-center text-xs text-[#64748B]">
          Bạn chưa có tài khoản? Vui lòng liên hệ Quản trị viên.
        </p>

        {!hideDemoOnLogin && (
          <div className="pt-1 text-center">
            <button
              type="button"
              onClick={() => setMode('demo')}
              className="text-xs font-medium text-[#475569] hover:text-[#232B78] underline underline-offset-2 cursor-pointer"
            >
              Xem dữ liệu mẫu (chỉ hiển thị ngoài Production)
            </button>
          </div>
        )}
      </div>

      {authNotice && (
        <div
          role={authNotice.tone === 'error' ? 'alert' : 'status'}
          className={`rounded-lg border p-4 text-left space-y-1.5 ${
            authNotice.tone === 'error'
              ? 'bg-[#FEF2F2] border-[#FECACA] text-[#7F1D1D]'
              : authNotice.tone === 'success'
                ? 'bg-[#ECFDF5] border-[#A7F3D0] text-[#065F46]'
                : 'bg-[#F0F7FF] border-[#BFDBFE] text-[#1E3A8A]'
          }`}
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-2.5 min-w-0">
              {authNotice.tone === 'success' ? (
                <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0 text-[#059669]" />
              ) : authNotice.tone === 'error' ? (
                <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0 text-[#B91C1C]" />
              ) : (
                <Info className="w-4 h-4 mt-0.5 shrink-0 text-[#1D95D1]" />
              )}
              <div className="space-y-1 min-w-0">
                <h2 className="text-sm font-semibold leading-snug">{authNotice.title}</h2>
                <p className="text-xs leading-relaxed opacity-95">{authNotice.message}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={clearAuthNotice}
              aria-label="Đóng thông báo"
              className="p-1 rounded hover:bg-black/5 shrink-0 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {googleSignInError && (
        <div
          role={googleSignInError.severity === 'error' ? 'alert' : 'status'}
          className={`rounded-lg border p-4 text-left space-y-3 ${
            googleSignInError.severity === 'error'
              ? 'bg-[#FEF2F2] border-[#FECACA] text-[#7F1D1D]'
              : 'bg-[#F0F7FF] border-[#BFDBFE] text-[#1E3A8A]'
          }`}
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-2.5 min-w-0">
              <AlertTriangle
                className={`w-4 h-4 mt-0.5 shrink-0 ${
                  googleSignInError.severity === 'error' ? 'text-[#B91C1C]' : 'text-[#1D95D1]'
                }`}
              />
              <div className="space-y-1 min-w-0">
                <h2 className="text-sm font-semibold leading-snug">
                  {googleSignInError.title}
                </h2>
                <p className="text-xs leading-relaxed opacity-95">
                  {googleSignInError.summary}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={clearGoogleSignInError}
              aria-label="Đóng thông báo lỗi đăng nhập"
              className="p-1 rounded hover:bg-black/5 shrink-0 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {(isDomainAuthorizationErrorCode(googleSignInError.code) ||
            googleSignInError.code === 'auth/operation-not-allowed') && (
            <div className="pt-2.5 border-t border-[#FECACA] space-y-2.5 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                {googleSignInError.hostname && (
                  <div className="bg-white/80 border border-[#FECACA] rounded px-2.5 py-1.5">
                    <span className="block text-[11px] text-[#991B1B]">Tên miền đang truy cập</span>
                    <code className="font-mono font-semibold text-[#7F1D1D] break-all">
                      {googleSignInError.hostname}
                    </code>
                  </div>
                )}
                <div className="bg-white/80 border border-[#FECACA] rounded px-2.5 py-1.5">
                  <span className="block text-[11px] text-[#991B1B]">Dự án Firebase</span>
                  <code className="font-mono font-semibold text-[#7F1D1D] break-all">
                    {googleSignInError.projectId}
                  </code>
                </div>
                <div className="bg-white/80 border border-[#FECACA] rounded px-2.5 py-1.5">
                  <span className="block text-[11px] text-[#991B1B]">Auth Domain</span>
                  <code className="font-mono font-semibold text-[#7F1D1D] break-all">
                    {googleSignInError.authDomain}
                  </code>
                </div>
              </div>

              {isDomainAuthorizationErrorCode(googleSignInError.code) &&
                googleSignInError.recommendedDomains.length > 0 && (
                  <div className="space-y-1.5">
                    <p className="font-semibold text-[#7F1D1D]">
                      Tên miền cần thêm vào Authorized domains (nhấn để sao chép nhanh):
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {googleSignInError.recommendedDomains.map((domain) => {
                        const isCopied = copiedDomain === domain;
                        return (
                          <button
                            key={domain}
                            type="button"
                            onClick={() => void handleCopyHostname(domain)}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded border border-[#FCA5A5] bg-white hover:bg-[#FFF5F5] text-[#7F1D1D] font-mono text-[11px] font-semibold cursor-pointer"
                            title={`Sao chép ${domain}`}
                          >
                            <span>{domain}</span>
                            {isCopied ? (
                              <Check className="w-3.5 h-3.5 text-[#059669]" />
                            ) : (
                              <Copy className="w-3.5 h-3.5 text-[#991B1B]" />
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

              {googleSignInError.adminGuidance.length > 0 && (
                <div className="space-y-1">
                  <p className="font-semibold text-[#7F1D1D]">
                    Hướng dẫn xử lý cho Quản trị viên:
                  </p>
                  <ol className="list-decimal pl-4 space-y-1 leading-relaxed text-[#7F1D1D]">
                    {googleSignInError.adminGuidance.map((step, idx) => (
                      <li key={idx}>{step}</li>
                    ))}
                  </ol>
                </div>
              )}

              <div className="pt-1 flex flex-wrap items-center gap-x-4 gap-y-1.5">
                <a
                  href={
                    googleSignInError.code === 'auth/operation-not-allowed'
                      ? getFirebaseSignInProvidersUrl(googleSignInError.projectId)
                      : getFirebaseAuthorizedDomainsUrl(googleSignInError.projectId)
                  }
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-medium text-[#232B78] underline underline-offset-2 hover:text-[#1D95D1]"
                >
                  {googleSignInError.code === 'auth/operation-not-allowed'
                    ? `Mở Firebase Console → Sign-in method (${googleSignInError.projectId})`
                    : `Mở Firebase Console → Authorized domains (${googleSignInError.projectId})`}
                  <ExternalLink className="w-3 h-3 shrink-0" />
                </a>
                {isDomainAuthorizationErrorCode(googleSignInError.code) && (
                  <a
                    href={getGoogleCloudCredentialsUrl(googleSignInError.projectId)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-medium text-[#232B78] underline underline-offset-2 hover:text-[#1D95D1]"
                  >
                    Google Cloud Console → Credentials
                    <ExternalLink className="w-3 h-3 shrink-0" />
                  </a>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      <div className="pt-5 border-t border-[#E6EBF7]">
        <KnaEcosystemStrip title="Hệ sinh thái KNA Group" />
      </div>

      <div className="pt-4 border-t border-[#E6EBF7] flex justify-center">
        <div className="w-48 text-center">
          <KCapitalSignature caption="K Capital · KNA Group" />
        </div>
      </div>
    </div>
  );
}

export function MandatoryPasswordChangeGate() {
  const { activeV22Member, changeMyPassword, signOutGoogle } = useFinance();
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setErrorMsg(null);
    if (newPassword !== confirmPassword) {
      setErrorMsg('Mật khẩu xác nhận không khớp với mật khẩu mới.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await changeMyPassword({ currentPassword, newPassword, confirmPassword });
      if (!res.ok) {
        setErrorMsg(res.message);
      } else {
        setCurrentPassword('');
        setNewPassword('');
        setConfirmPassword('');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="max-w-lg mx-auto mt-8 bg-white rounded-xl border border-[#DCE2F2] p-6 sm:p-8 space-y-5">
      <div className="space-y-1.5">
        <div className="inline-flex items-center gap-2 text-xs font-semibold text-[#1577AA]">
          <KeyRound className="w-4 h-4" />
          <span>Yêu cầu bảo mật bắt buộc</span>
        </div>
        <h1 className="font-editorial text-xl sm:text-2xl font-semibold text-[#232B78]">
          Thiết lập mật khẩu cá nhân mới
        </h1>
        <p className="text-xs text-[#4B5563] leading-relaxed">
          Tài khoản <strong className="font-mono text-[#232B78]">{activeV22Member?.email}</strong> được yêu cầu đổi sang mật khẩu cá nhân mới trước khi truy cập dữ liệu tài chính KNA Group.
        </p>
      </div>

      {errorMsg && (
        <div
          role="alert"
          className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-xs text-[#991B1B] flex items-start gap-2"
        >
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-[#DC2626]" />
          <span>{errorMsg}</span>
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="space-y-1.5">
          <label htmlFor="kna-force-curr-pw" className="block text-xs font-semibold text-[#1E293B]">
            Mật khẩu hiện tại
          </label>
          <div className="relative">
            <input
              id="kna-force-curr-pw"
              type={showCurrent ? 'text' : 'password'}
              autoComplete="current-password"
              required
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              className="w-full px-3 pr-10 py-2.5 text-sm border border-[#CBD5E1] rounded-lg focus:outline-none focus:border-[#1D95D1]"
            />
            <button
              type="button"
              onClick={() => setShowCurrent((v) => !v)}
              aria-label={showCurrent ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#64748B] hover:text-[#232B78] cursor-pointer"
            >
              {showCurrent ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          </div>
        </div>

        <div className="space-y-1.5">
          <label htmlFor="kna-force-new-pw" className="block text-xs font-semibold text-[#1E293B]">
            Mật khẩu cá nhân mới
          </label>
          <div className="relative">
            <input
              id="kna-force-new-pw"
              type={showNew ? 'text' : 'password'}
              autoComplete="new-password"
              required
              minLength={8}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="Tối thiểu 8 ký tự, gồm cả chữ và số"
              className="w-full px-3 pr-10 py-2.5 text-sm border border-[#CBD5E1] rounded-lg focus:outline-none focus:border-[#1D95D1]"
            />
            <button
              type="button"
              onClick={() => setShowNew((v) => !v)}
              aria-label={showNew ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#64748B] hover:text-[#232B78] cursor-pointer"
            >
              {showNew ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          </div>
          <p className="text-[11px] text-[#64748B]">
            Không được sử dụng lại mã khởi tạo 11223344. Mật khẩu website độc lập với mật khẩu Gmail cá nhân.
          </p>
        </div>

        <div className="space-y-1.5">
          <label htmlFor="kna-force-confirm-pw" className="block text-xs font-semibold text-[#1E293B]">
            Xác nhận mật khẩu mới
          </label>
          <input
            id="kna-force-confirm-pw"
            type={showNew ? 'text' : 'password'}
            autoComplete="new-password"
            required
            minLength={8}
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            className="w-full px-3 py-2.5 text-sm border border-[#CBD5E1] rounded-lg focus:outline-none focus:border-[#1D95D1]"
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
          <Button type="button" variant="secondary" size="md" onClick={() => void signOutGoogle()}>
            Đăng xuất
          </Button>
          <Button type="submit" variant="primary" size="md" disabled={submitting}>
            {submitting ? 'Đang cập nhật...' : 'Lưu mật khẩu mới & Tiếp tục'}
          </Button>
        </div>
      </form>
    </div>
  );
}

