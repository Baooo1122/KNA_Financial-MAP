import { BOOTSTRAP_ADMIN_EMAIL } from './demoData.ts';
import { buildEmailDocId, normalizeEmail } from './engine.ts';
import type { AllowedEmailRecord, UserProfile } from './types.ts';

export type AccessRevocationCode =
  | 'unverified_email'
  | 'not_in_allowlist'
  | 'allowlist_inactive'
  | 'email_mismatch'
  | 'profile_deactivated'
  | 'invalid_role';

export type EffectiveAccessDecision =
  | {
      allowed: true;
      isBootstrapAdmin: boolean;
      effectiveRole: 'admin' | 'member';
      profileRole: 'admin' | 'finance';
      canExportMaster: boolean;
      allowedEmailDocId: string;
      syncedProfile: UserProfile;
    }
  | {
      allowed: false;
      revocationCode: AccessRevocationCode;
      reason: string;
    };

/**
 * Các trường duy nhất người dùng thường được phép tự cập nhật trên hồ sơ `users/{uid}` của mình.
 * Tuyệt đối chặn tự sửa `role`, `active`, `canExportMaster`, `entityScopes`, `departmentScopes`, `allowedEmailDocId`.
 */
export const USER_SELF_UPDATABLE_PROFILE_KEYS = ['displayName', 'updatedAt'] as const;

export const PROTECTED_RBAC_PROFILE_KEYS = [
  'uid',
  'email',
  'role',
  'active',
  'canExportMaster',
  'entityScopes',
  'departmentScopes',
  'allowedEmailDocId',
] as const;

export function isBootstrapAdminEmail(rawEmail?: string | null): boolean {
  if (!rawEmail) return false;
  return normalizeEmail(rawEmail) === BOOTSTRAP_ADMIN_EMAIL;
}

/**
 * Kiểm tra liệu tập trường thay đổi trên `users/{uid}` có hợp lệ cho thao tác tự cập nhật của chính người dùng hay không.
 */
export function canUserSelfUpdateProfileKeys(changedKeys: readonly string[]): boolean {
  if (changedKeys.length === 0) return true;
  const allowed = new Set<string>(USER_SELF_UPDATABLE_PROFILE_KEYS);
  return changedKeys.every((key) => allowed.has(key));
}

/**
 * Nguồn phân quyền thống nhất duy nhất (`allowed_emails` + tài khoản admin gốc bất biến):
 * - Khớp 1-1 với logic kiểm tra trong `firestore.rules`.
 * - Đổi vai trò trên `allowed_emails` có hiệu lực tức thời ngay cả khi `users/{uid}` cũ còn lưu role trước đó.
 * - Khóa (`active: false`) hoặc xóa khỏi `allowed_emails` (hoặc khóa `users/{uid}`) lập tức thu hồi quyền.
 */
export function resolveEffectiveSessionAccess(params: {
  authUid: string;
  authEmail: string;
  authDisplayName?: string;
  emailVerified?: boolean;
  allowRecord: AllowedEmailRecord | null | undefined;
  userProfile: UserProfile | null | undefined;
  nowISO?: string;
}): EffectiveAccessDecision {
  const {
    authUid,
    authEmail,
    authDisplayName,
    emailVerified = true,
    allowRecord,
    userProfile,
    nowISO = new Date().toISOString(),
  } = params;

  const cleanEmail = normalizeEmail(authEmail);
  const emailDocId = buildEmailDocId(cleanEmail);

  if (!emailVerified || !cleanEmail) {
    return {
      allowed: false,
      revocationCode: 'unverified_email',
      reason: 'Tài khoản Google chưa xác minh email (email_verified = false).',
    };
  }

  const isRoot = isBootstrapAdminEmail(cleanEmail);

  if (isRoot) {
    const syncedProfile: UserProfile = {
      uid: authUid,
      email: cleanEmail,
      displayName: authDisplayName || userProfile?.displayName || 'Quản trị viên KNA',
      role: 'admin',
      entityScopes: [],
      departmentScopes: [],
      canExportMaster: true,
      active: true,
      allowedEmailDocId: emailDocId,
      updatedAt: nowISO,
    };
    return {
      allowed: true,
      isBootstrapAdmin: true,
      effectiveRole: 'admin',
      profileRole: 'admin',
      canExportMaster: true,
      allowedEmailDocId: emailDocId,
      syncedProfile,
    };
  }

  if (!allowRecord) {
    return {
      allowed: false,
      revocationCode: 'not_in_allowlist',
      reason: `Email ${cleanEmail} chưa có hoặc đã bị gỡ khỏi danh sách cho phép (Lớp 2: Ứng dụng & Firestore). Vui lòng liên hệ quản trị viên (${BOOTSTRAP_ADMIN_EMAIL}).`,
    };
  }

  if (normalizeEmail(allowRecord.email) !== cleanEmail) {
    return {
      allowed: false,
      revocationCode: 'email_mismatch',
      reason: `Hồ sơ phân quyền không khớp địa chỉ email đăng nhập (${cleanEmail}).`,
    };
  }

  if (!allowRecord.active) {
    return {
      allowed: false,
      revocationCode: 'allowlist_inactive',
      reason: `Tài khoản ${cleanEmail} đang bị tạm khóa quyền truy cập bởi quản trị viên.`,
    };
  }

  if (allowRecord.role !== 'admin' && allowRecord.role !== 'member') {
    return {
      allowed: false,
      revocationCode: 'invalid_role',
      reason: `Vai trò phân quyền của ${cleanEmail} không hợp lệ.`,
    };
  }

  if (userProfile && userProfile.active === false) {
    return {
      allowed: false,
      revocationCode: 'profile_deactivated',
      reason: `Hồ sơ người dùng ${cleanEmail} đã bị vô hiệu hóa bởi quản trị viên.`,
    };
  }

  const effectiveRole: 'admin' | 'member' = allowRecord.role;
  const profileRole: 'admin' | 'finance' = effectiveRole === 'admin' ? 'admin' : 'finance';
  const canExportMaster = effectiveRole === 'admin';

  const syncedProfile: UserProfile = {
    uid: authUid,
    email: cleanEmail,
    displayName:
      authDisplayName ||
      allowRecord.displayName ||
      userProfile?.displayName ||
      cleanEmail.split('@')[0],
    role: profileRole,
    entityScopes: Array.isArray(userProfile?.entityScopes) ? userProfile.entityScopes : [],
    departmentScopes: Array.isArray(userProfile?.departmentScopes)
      ? userProfile.departmentScopes
      : [],
    canExportMaster,
    active: true,
    allowedEmailDocId: emailDocId,
    updatedAt: nowISO,
  };

  return {
    allowed: true,
    isBootstrapAdmin: false,
    effectiveRole,
    profileRole,
    canExportMaster,
    allowedEmailDocId: emailDocId,
    syncedProfile,
  };
}

/**
 * Kiểm tra điều kiện hợp lệ trước khi thao tác quản trị trên danh sách `allowed_emails`:
 * - Thành viên (member) không được phép quản lý tài khoản hoặc cấu hình quản trị.
 * - Tuyệt đối bảo vệ tài khoản admin gốc của dự án (`anhanknguyen05@gmail.com`).
 */
export function validateAdminAllowlistMutation(params: {
  actorRole: UserProfile['role'];
  targetEmail: string;
  action: 'upsert' | 'delete';
  nextRole?: 'admin' | 'member';
  nextActive?: boolean;
}): { ok: true } | { ok: false; message: string } {
  if (params.actorRole !== 'admin') {
    return {
      ok: false,
      message: 'Chỉ Quản trị viên (Admin) mới được phép quản lý danh sách tài khoản và phân quyền.',
    };
  }
  const cleanTarget = normalizeEmail(params.targetEmail);
  if (!cleanTarget || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanTarget)) {
    return {
      ok: false,
      message: 'Địa chỉ Email Google không hợp lệ.',
    };
  }
  if (isBootstrapAdminEmail(cleanTarget)) {
    if (params.action === 'delete') {
      return {
        ok: false,
        message: `Không thể xóa tài khoản quản trị viên gốc của dự án (${BOOTSTRAP_ADMIN_EMAIL}).`,
      };
    }
    if (params.nextActive === false) {
      return {
        ok: false,
        message: `Không thể tạm khóa tài khoản quản trị viên gốc của dự án (${BOOTSTRAP_ADMIN_EMAIL}).`,
      };
    }
    if (params.nextRole && params.nextRole !== 'admin') {
      return {
        ok: false,
        message: `Không thể hạ vai trò tài khoản quản trị viên gốc của dự án (${BOOTSTRAP_ADMIN_EMAIL}).`,
      };
    }
  }
  return { ok: true };
}
