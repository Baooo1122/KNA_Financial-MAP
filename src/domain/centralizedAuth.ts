import type {
  IamActionId,
  IamModuleId,
  IamRoleId,
  PermissionOverrideEntry,
  WorkspaceMemberRecord,
} from './iamV22.ts';
import { OFFICIAL_PRODUCTION_HOSTNAMES } from './firebaseAuthErrors.ts';
import {
  evaluateMemberTabAccess,
  SIDEBAR_TAB_DEFINITIONS,
  SIDEBAR_TAB_MAP,
  type SidebarTabId,
} from './tabAccessControl.ts';

/**
 * Mã khởi tạo kích hoạt lần đầu dành cho nhân viên mới.
 * LƯU Ý BẢO MẬT: Mã này CHỈ dùng để kích hoạt gửi liên kết xác minh một lần đến Gmail thật,
 * TUYỆT ĐỐI KHÔNG bao giờ được dùng làm mật khẩu mở dữ liệu trực tiếp.
 */
export const EMPLOYEE_ACTIVATION_CODE = '11223344' as const;
export const MIN_EMPLOYEE_PASSWORD_LENGTH = 8;

export interface TabEntryMatrixRow {
  tabId: SidebarTabId;
  labelVi: string;
  supportsEntry: boolean;
  alwaysUnlocked?: boolean;
  adminLocked?: boolean;
}

/**
 * Bảng ma trận 12 phân hệ chuẩn theo mô hình quản lý tài khoản tập trung:
 * - Tổng quan tài chính & Báo cáo quản trị: chỉ xem (cột nhập liệu = "—")
 * - Cá nhân: mặc định bật cả truy cập & nhập liệu cho tài khoản hoạt động
 * - Quản trị hệ thống: khóa cố định 🔒 (chỉ dành cho Root Admin)
 */
export const TAB_ENTRY_MATRIX_ROWS: readonly TabEntryMatrixRow[] = [
  { tabId: 'dashboard', labelVi: 'Tổng quan tài chính', supportsEntry: false },
  { tabId: 'reports', labelVi: 'Báo cáo quản trị', supportsEntry: false },
  { tabId: 'forecast', labelVi: 'Dự báo dòng tiền', supportsEntry: true },
  { tabId: 'investments', labelVi: 'Đầu tư tài chính', supportsEntry: true },
  { tabId: 'archive', labelVi: 'Sổ sách & Đối chiếu', supportsEntry: true },
  { tabId: 'common_fund', labelVi: 'Quỹ chung', supportsEntry: true },
  { tabId: 'project_control', labelVi: 'Tiến độ & Dòng tiền', supportsEntry: true },
  { tabId: 'my_projects', labelVi: 'Hợp đồng tôi phụ trách', supportsEntry: true },
  { tabId: 'my_tasks', labelVi: 'Công việc của tôi', supportsEntry: true },
  { tabId: 'approvals', labelVi: 'Phê duyệt', supportsEntry: true },
  { tabId: 'workspace', labelVi: 'Cá nhân', supportsEntry: true, alwaysUnlocked: true },
  { tabId: 'admin', labelVi: 'Quản trị hệ thống', supportsEntry: true, adminLocked: true },
] as const;

export type MemberRoleTemplateId =
  | 'fund_manager'
  | 'ceo'
  | 'cfo'
  | 'accountant'
  | 'project_lead'
  | 'employee_basic';

export interface MemberRoleTemplate {
  id: MemberRoleTemplateId;
  labelVi: string;
  descriptionVi: string;
  roles: IamRoleId[];
  defaultAccessTabs: SidebarTabId[];
  defaultEntryTabs: SidebarTabId[];
  defaultCanExport: boolean;
}

export const MEMBER_ROLE_TEMPLATES: readonly MemberRoleTemplate[] = [
  {
    id: 'fund_manager',
    labelVi: 'Quản lý quỹ chung',
    descriptionVi: 'Chuyên trách Quỹ chung & phê duyệt đề xuất chi quỹ; cô lập khỏi sổ ngân hàng và hợp đồng.',
    roles: ['FUND_MANAGER'],
    defaultAccessTabs: ['common_fund', 'workspace'],
    defaultEntryTabs: ['common_fund', 'workspace'],
    defaultCanExport: false,
  },
  {
    id: 'ceo',
    labelVi: 'CEO (Giám đốc điều hành)',
    descriptionVi: 'Xem toàn bộ Tổng quan, Báo cáo quản trị, Dự báo, Đầu tư, Tiến độ và Phê duyệt.',
    roles: ['EXECUTIVE'],
    defaultAccessTabs: [
      'dashboard',
      'reports',
      'forecast',
      'investments',
      'project_control',
      'approvals',
      'workspace',
    ],
    defaultEntryTabs: ['approvals', 'workspace'],
    defaultCanExport: true,
  },
  {
    id: 'cfo',
    labelVi: 'Quản lý Tài chính / CFO',
    descriptionVi: 'Điều hành tài chính, sổ sách, dự báo 13 tuần, đầu tư, quỹ chung và phê duyệt.',
    roles: ['FINANCE_MANAGER'],
    defaultAccessTabs: [
      'dashboard',
      'reports',
      'forecast',
      'investments',
      'archive',
      'common_fund',
      'project_control',
      'approvals',
      'workspace',
    ],
    defaultEntryTabs: [
      'forecast',
      'investments',
      'archive',
      'common_fund',
      'project_control',
      'approvals',
      'workspace',
    ],
    defaultCanExport: true,
  },
  {
    id: 'accountant',
    labelVi: 'Kế toán',
    descriptionVi: 'Vận hành sổ sách, đối chiếu ngân hàng, quỹ chung, dự báo và báo cáo quản trị.',
    roles: ['ACCOUNTANT'],
    defaultAccessTabs: [
      'dashboard',
      'reports',
      'forecast',
      'archive',
      'common_fund',
      'approvals',
      'workspace',
    ],
    defaultEntryTabs: ['forecast', 'archive', 'common_fund', 'approvals', 'workspace'],
    defaultCanExport: true,
  },
  {
    id: 'project_lead',
    labelVi: 'Project Lead (Phụ trách dự án)',
    descriptionVi: 'Theo dõi hợp đồng phụ trách, công việc được giao và đề xuất quỹ chung.',
    roles: ['VIEWER'],
    defaultAccessTabs: ['my_projects', 'my_tasks', 'common_fund', 'workspace'],
    defaultEntryTabs: ['my_projects', 'my_tasks', 'workspace'],
    defaultCanExport: false,
  },
  {
    id: 'employee_basic',
    labelVi: 'Nhân viên / Người xem',
    descriptionVi: 'Truy cập công việc cá nhân và gửi đề xuất quỹ chung cơ bản.',
    roles: ['VIEWER'],
    defaultAccessTabs: ['common_fund', 'my_tasks', 'workspace'],
    defaultEntryTabs: ['workspace'],
    defaultCanExport: false,
  },
] as const;

export function normalizeHostnameForGate(hostname?: string | null): string {
  if (!hostname || typeof hostname !== 'string') return '';
  return hostname
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/\/.*$/, '')
    .replace(/:\d+$/, '');
}

/**
 * Nhận diện hostname thuộc môi trường Production chính thức (www.k-capital.vn / k-capital.vn).
 */
export function isProductionHostname(hostname?: string | null): boolean {
  const clean = normalizeHostnameForGate(
    hostname !== undefined
      ? hostname
      : typeof window !== 'undefined'
        ? window.location.hostname
        : '',
  );
  return (OFFICIAL_PRODUCTION_HOSTNAMES as readonly string[]).includes(clean);
}

/**
 * Trên website Production, ẩn nút "Xem dữ liệu mẫu" tại màn hình đăng nhập;
 * chỉ Quản trị viên sau khi đăng nhập mới có thể bật chế độ Demo trong mục Quản trị hệ thống.
 */
export function shouldHideLoginDemoButton(hostname?: string | null): boolean {
  return isProductionHostname(hostname);
}

export function isOnboardingActivationCode(inputPassword: string): boolean {
  return inputPassword.trim() === EMPLOYEE_ACTIVATION_CODE;
}

export function validatePersonalPassword(
  password: string,
  confirmPassword?: string,
): { ok: boolean; message?: string } {
  const trimmed = password.trim();
  if (trimmed.length < MIN_EMPLOYEE_PASSWORD_LENGTH) {
    return {
      ok: false,
      message: `Mật khẩu mới cần tối thiểu ${MIN_EMPLOYEE_PASSWORD_LENGTH} ký tự.`,
    };
  }
  if (trimmed === EMPLOYEE_ACTIVATION_CODE) {
    return {
      ok: false,
      message: `Không được đặt mật khẩu cá nhân trùng mã khởi tạo ${EMPLOYEE_ACTIVATION_CODE}.`,
    };
  }
  if (confirmPassword !== undefined && password !== confirmPassword) {
    return {
      ok: false,
      message: 'Mật khẩu xác nhận không khớp với mật khẩu mới.',
    };
  }
  return { ok: true };
}

/**
 * Sinh mật khẩu khởi tạo ngẫu nhiên độ bền cao dùng nội bộ khi Admin tạo tài khoản trên Firebase Auth.
 * Không bao giờ dùng mã 11223344 làm mật khẩu thật để chặn người khác đăng nhập trước chính chủ.
 */
export function generateHighEntropyBootstrapPassword(length = 28): string {
  const alphabet =
    'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%^&*-_+=';
  const bytes = new Uint8Array(Math.max(16, length));
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  let out = 'Kna#';
  for (let i = 0; i < bytes.length; i += 1) {
    out += alphabet[bytes[i] % alphabet.length];
  }
  return out;
}

export interface BuiltTabMatrixPermissions {
  allowedTabs: SidebarTabId[];
  editableTabs: SidebarTabId[];
  allowedModules: IamModuleId[];
  explicitAllows: PermissionOverrideEntry[];
  explicitDenies: PermissionOverrideEntry[];
  canExportData: boolean;
}

/**
 * Chuyển đổi ma trận 12 tab (Cho phép truy cập × Cho phép nhập liệu) thành bộ quyền đồng bộ
 * cho UI, Context, API và Firestore Rules (không bao giờ cấp tab `admin` cho nhân viên thường).
 */
export function buildPermissionsFromTabMatrix(params: {
  roles: IamRoleId[];
  accessTabs: SidebarTabId[];
  entryTabs: SidebarTabId[];
  canExportData?: boolean;
  allowAdminTab?: boolean;
}): BuiltTabMatrixPermissions {
  const allowAdminTab = Boolean(params.allowAdminTab);
  const accessSet = new Set<SidebarTabId>(['workspace']);
  const entrySet = new Set<SidebarTabId>(['workspace']);

  const rowMap = new Map(TAB_ENTRY_MATRIX_ROWS.map((r) => [r.tabId, r]));

  for (const tabId of params.accessTabs) {
    const row = rowMap.get(tabId);
    if (!row) continue;
    if (row.adminLocked && !allowAdminTab) continue;
    accessSet.add(tabId);
  }

  for (const tabId of params.entryTabs) {
    const row = rowMap.get(tabId);
    if (!row || !row.supportsEntry) continue;
    if (row.adminLocked && !allowAdminTab) continue;
    accessSet.add(tabId);
    entrySet.add(tabId);
  }

  const allowedTabs = TAB_ENTRY_MATRIX_ROWS.map((r) => r.tabId).filter((id) => accessSet.has(id));
  const editableTabs = TAB_ENTRY_MATRIX_ROWS.map((r) => r.tabId).filter((id) => entrySet.has(id));

  const allowedModulesSet = new Set<IamModuleId>();
  const editableModulesSet = new Set<IamModuleId>();

  for (const tabId of allowedTabs) {
    const def = SIDEBAR_TAB_MAP[tabId];
    for (const mod of def.mappedModules) {
      allowedModulesSet.add(mod);
      if (entrySet.has(tabId)) {
        editableModulesSet.add(mod);
      }
    }
  }

  const explicitAllows: PermissionOverrideEntry[] = [];
  const explicitDenies: PermissionOverrideEntry[] = [];

  const allMappedModules = new Set<IamModuleId>();
  for (const def of SIDEBAR_TAB_DEFINITIONS) {
    for (const mod of def.mappedModules) {
      allMappedModules.add(mod);
    }
  }

  const canExportData = Boolean(params.canExportData);
  const isFundManager = params.roles.includes('FUND_MANAGER');

  for (const mod of allMappedModules) {
    if (allowedModulesSet.has(mod)) {
      explicitAllows.push(
        { module: mod, action: 'view', reason: 'Cấp quyền truy cập theo ma trận tab' },
        { module: mod, action: 'view_detail', reason: 'Cấp quyền xem chi tiết theo ma trận tab' },
      );
      if (editableModulesSet.has(mod)) {
        explicitAllows.push(
          { module: mod, action: 'create', reason: 'Cấp quyền nhập liệu theo ma trận tab' },
          { module: mod, action: 'edit', reason: 'Cấp quyền chỉnh sửa theo ma trận tab' },
        );
        if (mod === 'common_fund' && isFundManager) {
          explicitAllows.push(
            { module: mod, action: 'approve', reason: 'Quản lý quỹ duyệt đề xuất quỹ chung' },
            { module: mod, action: 'reconcile', reason: 'Quản lý quỹ đối soát & bù ứng hộ' },
          );
        }
        if (mod === 'approval_center' && (params.roles.includes('EXECUTIVE') || params.roles.includes('FINANCE_MANAGER'))) {
          explicitAllows.push({
            module: mod,
            action: 'approve',
            reason: 'Cấp quyền phê duyệt theo ma trận tab',
          });
        }
      } else {
        // Tab chỉ cho phép truy cập (chỉ xem), chặn nhập liệu/sửa tường minh
        for (const writeAct of ['create', 'edit', 'delete'] as IamActionId[]) {
          explicitDenies.push({
            module: mod,
            action: writeAct,
            reason: 'Chỉ cấp quyền xem, không cấp quyền nhập liệu',
          });
        }
      }
      if (canExportData) {
        explicitAllows.push({
          module: mod,
          action: 'export',
          reason: 'Cấp quyền xuất dữ liệu',
        });
      }
    } else {
      for (const act of ['view', 'view_detail', 'create', 'edit', 'approve', 'reconcile', 'export'] as IamActionId[]) {
        explicitDenies.push({
          module: mod,
          action: act,
          reason: 'Tab chưa được cấp quyền truy cập',
        });
      }
    }
  }

  const dedupe = (items: PermissionOverrideEntry[]) => {
    const seen = new Set<string>();
    return items.filter((item) => {
      const key = `${item.module}:${item.action}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  };

  return {
    allowedTabs,
    editableTabs,
    allowedModules: Array.from(allowedModulesSet),
    explicitAllows: dedupe(explicitAllows),
    explicitDenies: dedupe(explicitDenies),
    canExportData,
  };
}

/**
 * Đọc lại trạng thái ma trận (Truy cập × Nhập liệu) hiện tại từ một WorkspaceMemberRecord
 * để hiển thị chính xác trên form Chỉnh sửa quyền truy cập.
 */
export function extractTabMatrixFromMember(member: WorkspaceMemberRecord): {
  accessTabs: SidebarTabId[];
  entryTabs: SidebarTabId[];
} {
  const accessSet = new Set<SidebarTabId>(['workspace']);
  const entrySet = new Set<SidebarTabId>(['workspace']);

  if (Array.isArray(member.allowedTabs)) {
    for (const id of member.allowedTabs) {
      if (id in SIDEBAR_TAB_MAP) {
        accessSet.add(id as SidebarTabId);
      }
    }
  } else {
    for (const row of TAB_ENTRY_MATRIX_ROWS) {
      if (evaluateMemberTabAccess(member, row.tabId).allowed) {
        accessSet.add(row.tabId);
      }
    }
  }

  if (Array.isArray(member.editableTabs)) {
    for (const id of member.editableTabs) {
      const row = TAB_ENTRY_MATRIX_ROWS.find((r) => r.tabId === id);
      if (row && row.supportsEntry && accessSet.has(row.tabId)) {
        entrySet.add(row.tabId);
      }
    }
  } else {
    for (const row of TAB_ENTRY_MATRIX_ROWS) {
      if (!row.supportsEntry || !accessSet.has(row.tabId)) continue;
      const evalRes = evaluateMemberTabAccess(member, row.tabId);
      if (evalRes.actions.includes('create') || evalRes.actions.includes('edit')) {
        entrySet.add(row.tabId);
      }
    }
  }

  return {
    accessTabs: TAB_ENTRY_MATRIX_ROWS.map((r) => r.tabId).filter((id) => accessSet.has(id)),
    entryTabs: TAB_ENTRY_MATRIX_ROWS.map((r) => r.tabId).filter((id) => entrySet.has(id)),
  };
}

/**
 * Sao chép bộ quyền từ thành viên nguồn sang thành viên đích một cách an toàn:
 * - Tự động loại bỏ ROOT_ADMIN, ADMINISTRATOR và tab `admin` để chống leo thang đặc quyền.
 */
export function buildCopiedPermissionsPatch(
  source: WorkspaceMemberRecord,
): Pick<
  WorkspaceMemberRecord,
  | 'roles'
  | 'entityScopes'
  | 'allEntitiesAllowed'
  | 'allowedTabs'
  | 'editableTabs'
  | 'allowedModules'
  | 'explicitAllows'
  | 'explicitDenies'
  | 'canExportData'
> {
  const safeRoles: IamRoleId[] = source.roles.filter(
    (r) => r !== 'ROOT_ADMIN' && r !== 'ADMINISTRATOR',
  );
  const effectiveRoles: IamRoleId[] = safeRoles.length > 0 ? safeRoles : ['VIEWER'];
  const matrix = extractTabMatrixFromMember(source);
  const safeAccessTabs = matrix.accessTabs.filter((t) => t !== 'admin');
  const safeEntryTabs = matrix.entryTabs.filter((t) => t !== 'admin');

  const built = buildPermissionsFromTabMatrix({
    roles: effectiveRoles,
    accessTabs: safeAccessTabs,
    entryTabs: safeEntryTabs,
    canExportData: source.canExportData,
    allowAdminTab: false,
  });

  return {
    roles: effectiveRoles,
    entityScopes: [...source.entityScopes],
    allEntitiesAllowed: source.allEntitiesAllowed,
    ...built,
  };
}

/**
 * Kiểm tra phiên hiện tại có bị vô hiệu hóa bởi thao tác "Đăng xuất khỏi tất cả thiết bị" của Admin hay không.
 */
export function isSessionRevokedByTimestamp(
  sessionAuthTimeMs: number | null | undefined,
  sessionRevokedAfterMs?: number,
): boolean {
  if (!sessionRevokedAfterMs || sessionRevokedAfterMs <= 0) return false;
  if (!sessionAuthTimeMs || sessionAuthTimeMs <= 0) return false;
  return sessionAuthTimeMs < sessionRevokedAfterMs;
}

/**
 * Định dạng nhãn "Đăng nhập gần nhất" trong bảng quản trị thành viên:
 * "Chưa đăng nhập" | "Hôm nay" | "Hôm qua" | "DD/MM/YYYY"
 */
export function formatMemberLastLoginLabel(
  lastLoginAt?: string | null,
  nowDate: Date = new Date(),
): string {
  if (!lastLoginAt) return 'Chưa đăng nhập';
  const parsed = new Date(lastLoginAt);
  if (Number.isNaN(parsed.getTime())) return 'Chưa đăng nhập';

  const toDayKey = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

  const todayKey = toDayKey(nowDate);
  const yesterday = new Date(nowDate.getTime() - 24 * 60 * 60 * 1000);
  const yesterdayKey = toDayKey(yesterday);
  const targetKey = toDayKey(parsed);

  if (targetKey === todayKey) return 'Hôm nay';
  if (targetKey === yesterdayKey) return 'Hôm qua';

  const dd = String(parsed.getDate()).padStart(2, '0');
  const mm = String(parsed.getMonth() + 1).padStart(2, '0');
  const yyyy = parsed.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}
