export type GoogleSignInErrorCode =
  | 'auth/unauthorized-domain'
  | 'auth/unauthorized-continue-uri'
  | 'auth/popup-blocked'
  | 'auth/popup-closed-by-user'
  | 'auth/cancelled-popup-request'
  | 'auth/network-request-failed'
  | 'auth/invalid-credential'
  | 'auth/wrong-password'
  | 'auth/user-not-found'
  | 'auth/invalid-email'
  | 'auth/user-disabled'
  | 'auth/too-many-requests'
  | 'auth/weak-password'
  | 'auth/email-already-in-use'
  | 'auth/requires-recent-login'
  | 'auth/operation-not-allowed'
  | 'unknown';

export type GoogleSignInErrorSeverity = 'error' | 'info';

export interface GoogleSignInErrorInfo {
  code: GoogleSignInErrorCode;
  severity: GoogleSignInErrorSeverity;
  title: string;
  summary: string;
  toastMessage: string;
  hostname: string | null;
  projectId: string;
  authDomain: string;
  recommendedDomains: string[];
  adminGuidance: string[];
}

export const OFFICIAL_PRODUCTION_HOSTNAMES = ['www.k-capital.vn', 'k-capital.vn'] as const;
export const OFFICIAL_FIREBASE_PROJECT_ID = 'norse-gantry-hv85f';
export const OFFICIAL_FIREBASE_AUTH_DOMAIN = 'norse-gantry-hv85f.firebaseapp.com';

export function getFirebaseAuthorizedDomainsUrl(projectId = OFFICIAL_FIREBASE_PROJECT_ID): string {
  const cleanId = projectId.trim() || OFFICIAL_FIREBASE_PROJECT_ID;
  return `https://console.firebase.google.com/project/${encodeURIComponent(cleanId)}/authentication/settings`;
}

export function getFirebaseSignInProvidersUrl(projectId = OFFICIAL_FIREBASE_PROJECT_ID): string {
  const cleanId = projectId.trim() || OFFICIAL_FIREBASE_PROJECT_ID;
  return `https://console.firebase.google.com/project/${encodeURIComponent(cleanId)}/authentication/providers`;
}

export function getGoogleCloudCredentialsUrl(projectId = OFFICIAL_FIREBASE_PROJECT_ID): string {
  const cleanId = projectId.trim() || OFFICIAL_FIREBASE_PROJECT_ID;
  return `https://console.cloud.google.com/apis/credentials?project=${encodeURIComponent(cleanId)}`;
}

export function isDomainAuthorizationErrorCode(code: GoogleSignInErrorCode): boolean {
  return code === 'auth/unauthorized-domain' || code === 'auth/unauthorized-continue-uri';
}

export function extractFirebaseAuthErrorCode(err: unknown): string | null {
  if (err && typeof err === 'object' && 'code' in err) {
    const rawCode = (err as { code?: unknown }).code;
    if (typeof rawCode === 'string' && rawCode.trim()) {
      return rawCode.trim().toLowerCase();
    }
  }
  const rawMessage = err instanceof Error ? err.message : typeof err === 'string' ? err : '';
  const match = rawMessage.match(/\b(auth\/[a-z0-9-]+)\b/i);
  return match ? match[1].toLowerCase() : null;
}

export function normalizeHostname(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const cleaned = raw.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  return cleaned || null;
}

export function buildRecommendedAuthorizedDomains(hostname: string | null): string[] {
  const normalized = normalizeHostname(hostname);
  const ordered: string[] = [];
  if (
    normalized &&
    !(OFFICIAL_PRODUCTION_HOSTNAMES as readonly string[]).includes(normalized) &&
    normalized !== 'localhost' &&
    normalized !== '127.0.0.1'
  ) {
    ordered.push(normalized);
  }
  for (const domain of OFFICIAL_PRODUCTION_HOSTNAMES) {
    if (!ordered.includes(domain)) {
      ordered.push(domain);
    }
  }
  return ordered;
}

export function classifyFirebaseGoogleSignInError(
  err: unknown,
  options?: {
    hostname?: string | null;
    projectId?: string;
    authDomain?: string;
  },
): GoogleSignInErrorInfo {
  const rawCode = extractFirebaseAuthErrorCode(err);
  const hostname = normalizeHostname(
    options && 'hostname' in options
      ? options.hostname
      : typeof window !== 'undefined'
        ? window.location.hostname
        : null,
  );
  const projectId = options?.projectId?.trim() || OFFICIAL_FIREBASE_PROJECT_ID;
  const authDomain = options?.authDomain?.trim() || OFFICIAL_FIREBASE_AUTH_DOMAIN;

  if (rawCode === 'auth/unauthorized-domain' || rawCode === 'auth/unauthorized-continue-uri') {
    const recommendedDomains = buildRecommendedAuthorizedDomains(hostname);
    const domainListText = recommendedDomains.join(' và ');
    const isProductionPair =
      hostname !== null && (OFFICIAL_PRODUCTION_HOSTNAMES as readonly string[]).includes(hostname);
    const isContinueUri = rawCode === 'auth/unauthorized-continue-uri';
    const summary = hostname
      ? isContinueUri
        ? `Tên miền "${hostname}" chưa nằm trong danh sách Authorized domains của dự án Firebase "${projectId}" nên chưa thể gửi liên kết kích hoạt hoặc đặt lại mật khẩu. Quản trị viên cần bổ sung cả www.k-capital.vn và k-capital.vn vào Authorized domains.`
        : isProductionPair
          ? `Tên miền "${hostname}" chưa nằm trong danh sách Authorized domains của dự án Firebase "${projectId}". Vì Firebase Authentication coi www.k-capital.vn và k-capital.vn là hai tên miền độc lập, Quản trị viên cần bổ sung cả hai tên miền này.`
          : `Tên miền "${hostname}" chưa nằm trong danh sách Authorized domains của dự án Firebase "${projectId}". Quản trị viên cần cấp phép tên miền này trước khi đăng nhập Google.`
      : `Tên miền hiện tại chưa nằm trong danh sách Authorized domains của dự án Firebase "${projectId}". Quản trị viên cần bổ sung tên miền Production vào Firebase Console.`;

    return {
      code: rawCode,
      severity: 'error',
      title: isContinueUri
        ? 'Tên miền chưa được cấp phép gửi liên kết xác thực'
        : 'Tên miền chưa được cấp phép đăng nhập Google',
      summary,
      toastMessage: hostname
        ? `Tên miền ${hostname} chưa được cấp phép trong Firebase Auth (${projectId}). Admin cần thêm vào Authorized domains.`
        : `Tên miền hiện tại chưa được cấp phép trong Firebase Auth (${projectId}).`,
      hostname,
      projectId,
      authDomain,
      recommendedDomains,
      adminGuidance: [
        `Mở Firebase Console của dự án ${projectId} → Authentication → Settings → tab Authorized domains.`,
        `Nhấn "Add domain" và thêm lần lượt: ${domainListText} (chỉ nhập hostname, không nhập https://).`,
        isContinueUri
          ? 'Lưu cấu hình, đợi 1–2 phút để Firebase đồng bộ rồi thử gửi lại liên kết kích hoạt hoặc đặt lại mật khẩu.'
          : 'Lưu cấu hình, đợi 1–2 phút để Firebase đồng bộ rồi tải lại trang và bấm "Đăng nhập bằng Google".',
        `Nếu vẫn gặp lỗi OAuth/API Key, kiểm tra thêm Authorized JavaScript origins và HTTP referrers trên Google Cloud Console của dự án ${projectId}.`,
      ],
    };
  }

  if (rawCode === 'auth/operation-not-allowed') {
    return {
      code: 'auth/operation-not-allowed',
      severity: 'error',
      title: 'Chưa bật đăng nhập Email/Mật khẩu trên Firebase',
      summary: `Dự án Firebase "${projectId}" chưa bật phương thức đăng nhập Email/Password. Quản trị viên cần bật trong Authentication → Sign-in method.`,
      toastMessage: `Chưa bật Email/Password trong Firebase Auth (${projectId}).`,
      hostname,
      projectId,
      authDomain,
      recommendedDomains: [],
      adminGuidance: [
        `Mở Firebase Console của dự án ${projectId} → Authentication → Sign-in method.`,
        'Chọn nhà cung cấp "Email/Password", bật trạng thái Enabled và nhấn Save.',
      ],
    };
  }

  if (
    rawCode === 'auth/invalid-credential' ||
    rawCode === 'auth/wrong-password' ||
    rawCode === 'auth/user-not-found'
  ) {
    return {
      code: rawCode,
      severity: 'error',
      title: 'Email hoặc mật khẩu chưa chính xác',
      summary:
        'Thông tin đăng nhập chưa đúng hoặc tài khoản chưa được kích hoạt. Nếu đây là lần đầu đăng nhập, hãy nhập Email đã được cấp cùng mã khởi tạo 11223344 hoặc nhấn "Quên mật khẩu?" để nhận liên kết thiết lập mật khẩu.',
      toastMessage: 'Email hoặc mật khẩu không chính xác.',
      hostname,
      projectId,
      authDomain,
      recommendedDomains: [],
      adminGuidance: [],
    };
  }

  if (rawCode === 'auth/invalid-email') {
    return {
      code: 'auth/invalid-email',
      severity: 'error',
      title: 'Địa chỉ email không hợp lệ',
      summary: 'Vui lòng kiểm tra lại định dạng địa chỉ email đã được Quản trị viên cấp.',
      toastMessage: 'Địa chỉ email không hợp lệ.',
      hostname,
      projectId,
      authDomain,
      recommendedDomains: [],
      adminGuidance: [],
    };
  }

  if (rawCode === 'auth/user-disabled') {
    return {
      code: 'auth/user-disabled',
      severity: 'error',
      title: 'Tài khoản đã bị khóa',
      summary: 'Tài khoản này đang bị tạm khóa bởi Quản trị viên. Vui lòng liên hệ Quản trị viên để được hỗ trợ.',
      toastMessage: 'Tài khoản đã bị khóa bởi Quản trị viên.',
      hostname,
      projectId,
      authDomain,
      recommendedDomains: [],
      adminGuidance: [],
    };
  }

  if (rawCode === 'auth/too-many-requests') {
    return {
      code: 'auth/too-many-requests',
      severity: 'error',
      title: 'Thử đăng nhập quá nhiều lần',
      summary: 'Tài khoản tạm thời bị giới hạn do nhập sai mật khẩu nhiều lần. Vui lòng đợi vài phút rồi thử lại hoặc chọn "Quên mật khẩu?".',
      toastMessage: 'Quá nhiều lần thử đăng nhập. Vui lòng đợi vài phút rồi thử lại.',
      hostname,
      projectId,
      authDomain,
      recommendedDomains: [],
      adminGuidance: [],
    };
  }

  if (rawCode === 'auth/weak-password') {
    return {
      code: 'auth/weak-password',
      severity: 'error',
      title: 'Mật khẩu chưa đủ mạnh',
      summary: 'Mật khẩu mới cần tối thiểu 8 ký tự để đảm bảo an toàn tài khoản.',
      toastMessage: 'Mật khẩu mới cần tối thiểu 8 ký tự.',
      hostname,
      projectId,
      authDomain,
      recommendedDomains: [],
      adminGuidance: [],
    };
  }

  if (rawCode === 'auth/requires-recent-login') {
    return {
      code: 'auth/requires-recent-login',
      severity: 'error',
      title: 'Cần xác thực lại mật khẩu hiện tại',
      summary: 'Phiên đăng nhập đã lâu, vui lòng nhập đúng mật khẩu hiện tại hoặc đăng nhập lại trước khi đổi mật khẩu.',
      toastMessage: 'Vui lòng đăng nhập lại để đổi mật khẩu.',
      hostname,
      projectId,
      authDomain,
      recommendedDomains: [],
      adminGuidance: [],
    };
  }

  if (rawCode === 'auth/email-already-in-use') {
    return {
      code: 'auth/email-already-in-use',
      severity: 'info',
      title: 'Email đã tồn tại trong Firebase Auth',
      summary: 'Email này đã có tài khoản xác thực trước đó; hệ thống sẽ gửi liên kết đặt lại mật khẩu để nhân viên kích hoạt truy cập.',
      toastMessage: 'Email đã tồn tại trên Firebase Auth — đã chuyển sang gửi liên kết đặt lại mật khẩu.',
      hostname,
      projectId,
      authDomain,
      recommendedDomains: [],
      adminGuidance: [],
    };
  }

  if (rawCode === 'auth/popup-blocked') {
    return {
      code: 'auth/popup-blocked',
      severity: 'error',
      title: 'Trình duyệt đang chặn cửa sổ đăng nhập Google',
      summary: hostname
        ? `Trình duyệt đã chặn popup đăng nhập Google trên "${hostname}". Hãy cho phép cửa sổ bật lên (Pop-ups) cho trang này rồi bấm "Đăng nhập bằng Google" lại.`
        : 'Trình duyệt đã chặn popup đăng nhập Google. Hãy cho phép cửa sổ bật lên (Pop-ups) cho trang này rồi thử lại.',
      toastMessage:
        'Trình duyệt đang chặn cửa sổ đăng nhập Google. Hãy bật cho phép Pop-up rồi thử lại.',
      hostname,
      projectId,
      authDomain,
      recommendedDomains: [],
      adminGuidance: [],
    };
  }

  if (rawCode === 'auth/popup-closed-by-user' || rawCode === 'auth/cancelled-popup-request') {
    return {
      code: rawCode,
      severity: 'info',
      title: 'Đã hủy đăng nhập Google',
      summary:
        'Cửa sổ đăng nhập Google đã được đóng trước khi hoàn tất. Anh/chị có thể bấm "Đăng nhập bằng Google" lại bất cứ lúc nào.',
      toastMessage: 'Bạn đã đóng cửa sổ đăng nhập Google trước khi hoàn tất.',
      hostname,
      projectId,
      authDomain,
      recommendedDomains: [],
      adminGuidance: [],
    };
  }

  if (rawCode === 'auth/network-request-failed') {
    return {
      code: 'auth/network-request-failed',
      severity: 'error',
      title: 'Không thể kết nối máy chủ xác thực Google',
      summary: `Kết nối mạng tới ${authDomain} bị gián đoạn. Vui lòng kiểm tra đường truyền Internet hoặc tường lửa doanh nghiệp rồi thử lại.`,
      toastMessage: `Không thể kết nối tới ${authDomain}. Vui lòng kiểm tra mạng và thử lại.`,
      hostname,
      projectId,
      authDomain,
      recommendedDomains: [],
      adminGuidance: [],
    };
  }

  const fallbackDetail =
    err instanceof Error && err.message.trim()
      ? err.message.trim()
      : 'Không thể hoàn tất xác thực tài khoản.';

  return {
    code: 'unknown',
    severity: 'error',
    title: 'Đăng nhập không thành công',
    summary: fallbackDetail,
    toastMessage: `Đăng nhập thất bại: ${fallbackDetail}`,
    hostname,
    projectId,
    authDomain,
    recommendedDomains: [],
    adminGuidance: [],
  };
}
