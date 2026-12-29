// ============================================================================
// KNA FINANCE HUB V2.2 — IDENTITY, ACCESS MANAGEMENT, RBAC & APPROVAL ENGINE
// Pure, deterministic domain logic shared across Frontend, Backend & Tests.
// ============================================================================

export const ROOT_ADMIN_EMAIL = 'baophamgia.work@gmail.com' as const;
export const REMOVED_LEGACY_ADMIN_EMAIL = 'anhanknguyen05@gmail.com' as const;
export const PRODUCTION_DOMAIN_URL = 'https://k-capital.vn' as const;

export const DEFAULT_INVITATION_TTL_HOURS = 72;
export const ACCESS_REQUEST_COOLDOWN_MS = 10 * 60 * 1000; // 10 phút chống spam gửi liên tiếp

// ============================================================================
// 1. SEVEN DEFAULT ROLES (SECTION 03)
// ============================================================================

export type IamRoleId =
  | 'ROOT_ADMIN'
  | 'ADMINISTRATOR'
  | 'EXECUTIVE'
  | 'FINANCE_MANAGER'
  | 'ACCOUNTANT'
  | 'FUND_MANAGER'
  | 'VIEWER';

export const IAM_ROLE_LIST: readonly IamRoleId[] = [
  'ROOT_ADMIN',
  'ADMINISTRATOR',
  'EXECUTIVE',
  'FINANCE_MANAGER',
  'ACCOUNTANT',
  'FUND_MANAGER',
  'VIEWER',
] as const;

export interface IamRoleDefinition {
  id: IamRoleId;
  nameVi: string;
  shortLabel: string;
  description: string;
  category: 'system_governance' | 'executive' | 'financial_operations' | 'readonly';
  isSystemOwnerOnly?: boolean;
  canBeSelfRequested: boolean;
  /** Các vai trò tối đa mà vai trò này có thể ủy quyền (chỉ áp dụng cho vai trò quản trị) */
  delegatableRoles: IamRoleId[];
  defaultLandingTab: 'dashboard' | 'archive' | 'common_fund' | 'forecast' | 'approvals' | 'admin';
  defaultDashboardLens: 'consolidated' | 'cfo' | 'ceo';
}

export const IAM_ROLE_DEFINITIONS: Record<IamRoleId, IamRoleDefinition> = {
  ROOT_ADMIN: {
    id: 'ROOT_ADMIN',
    nameVi: 'Root Admin · Quản trị & CFO (Duy nhất)',
    shortLabel: 'Admin · CFO',
    description:
      'Tài khoản duy nhất kiêm nhiệm Root Admin, Administrator và CFO (baophamgia.work@gmail.com). Toàn quyền phân quyền theo tab, cấu hình 4 nguồn Google Sheets, khóa sổ và kiểm toán.',
    category: 'system_governance',
    isSystemOwnerOnly: true,
    canBeSelfRequested: false,
    delegatableRoles: [
      'ADMINISTRATOR',
      'EXECUTIVE',
      'FINANCE_MANAGER',
      'ACCOUNTANT',
      'FUND_MANAGER',
      'VIEWER',
    ],
    defaultLandingTab: 'dashboard',
    defaultDashboardLens: 'consolidated',
  },
  ADMINISTRATOR: {
    id: 'ADMINISTRATOR',
    nameVi: 'Quản trị viên (Administrator)',
    shortLabel: 'Admin',
    description:
      'Quản lý thành viên thông thường, xét duyệt yêu cầu tham gia, gửi/hủy lời mời trong phạm vi được ủy quyền. Không thay đổi Owner hay chính sách bảo mật cốt lõi.',
    category: 'system_governance',
    canBeSelfRequested: false,
    delegatableRoles: ['EXECUTIVE', 'FINANCE_MANAGER', 'ACCOUNTANT', 'FUND_MANAGER', 'VIEWER'],
    defaultLandingTab: 'admin',
    defaultDashboardLens: 'consolidated',
  },
  EXECUTIVE: {
    id: 'EXECUTIVE',
    nameVi: 'CEO (Giám đốc điều hành)',
    shortLabel: 'CEO',
    description:
      'Tài khoản riêng của Giám đốc điều hành. Xem Dashboard điều hành, báo cáo quản trị, dự báo dòng tiền, thanh khoản A1/A2 và phê duyệt theo thẩm quyền.',
    category: 'executive',
    canBeSelfRequested: true,
    delegatableRoles: [],
    defaultLandingTab: 'dashboard',
    defaultDashboardLens: 'ceo',
  },
  FINANCE_MANAGER: {
    id: 'FINANCE_MANAGER',
    nameVi: 'Quản lý Tài chính / CFO',
    shortLabel: 'CFO',
    description:
      'Quản lý hợp đồng, kế hoạch thu, công nợ AR, thanh khoản A1, tiền nhàn rỗi A2, dự báo 13 tuần, ngân sách, lập đề xuất tài chính và duyệt trong phạm vi ủy quyền.',
    category: 'financial_operations',
    canBeSelfRequested: true,
    delegatableRoles: [],
    defaultLandingTab: 'dashboard',
    defaultDashboardLens: 'cfo',
  },
  ACCOUNTANT: {
    id: 'ACCOUNTANT',
    nameVi: 'Kế toán (Accountant)',
    shortLabel: 'Kế toán',
    description:
      'Quản lý giao dịch ngân hàng, thu chi, đối soát số dư, chi phí, AR/AP nghiệp vụ, cập nhật BCTC và khóa sổ theo quyền. Không quản lý vai trò hay tự duyệt đề xuất của mình.',
    category: 'financial_operations',
    canBeSelfRequested: true,
    delegatableRoles: [],
    defaultLandingTab: 'archive',
    defaultDashboardLens: 'cfo',
  },
  FUND_MANAGER: {
    id: 'FUND_MANAGER',
    nameVi: 'Quản lý Quỹ chung (Fund Manager)',
    shortLabel: 'Quỹ chung',
    description:
      'Chỉ truy cập tab Quỹ chung, ghi nhận chi tiêu về Nhật ký quỹ và gửi đề xuất bổ sung quỹ. Tuyệt đối không đọc tiền thực nhận của khách hàng, hợp đồng hay số dư ngân hàng.',
    category: 'financial_operations',
    canBeSelfRequested: true,
    delegatableRoles: [],
    defaultLandingTab: 'common_fund',
    defaultDashboardLens: 'consolidated',
  },
  VIEWER: {
    id: 'VIEWER',
    nameVi: 'Người xem (Viewer)',
    shortLabel: 'Viewer',
    description:
      'Chỉ xem module và pháp nhân được cấp quyền. Không mặc định xuất file, không chỉnh sửa dữ liệu, không phê duyệt và không quản trị hệ thống.',
    category: 'readonly',
    canBeSelfRequested: true,
    delegatableRoles: [],
    defaultLandingTab: 'dashboard',
    defaultDashboardLens: 'consolidated',
  },
};

// ============================================================================
// 2. MODULES & ACTIONS MATRIX (SECTION 04 — 20 MODULES × 20 ACTIONS)
// ============================================================================

export type IamModuleId =
  | 'executive_dashboard'
  | 'cfo_dashboard'
  | 'contracts'
  | 'accounts_receivable'
  | 'accounts_payable'
  | 'bank_transactions'
  | 'common_fund'
  | 'cash_flow'
  | 'financial_statements'
  | 'budget'
  | 'forecast'
  | 'liquidity_a1'
  | 'idle_cash_a2'
  | 'investment_portfolio'
  | 'management_reports'
  | 'data_quality_center'
  | 'action_center'
  | 'approval_center'
  | 'user_management'
  | 'system_settings';

export type IamActionId =
  | 'view'
  | 'view_detail'
  | 'create'
  | 'edit'
  | 'delete'
  | 'submit'
  | 'approve'
  | 'reject'
  | 'export'
  | 'print'
  | 'import'
  | 'sync'
  | 'reconcile'
  | 'close_period'
  | 'reopen_period'
  | 'manage_members'
  | 'manage_roles'
  | 'manage_data_sources'
  | 'manage_approval_policies'
  | 'view_audit_log';

export interface IamModuleMeta {
  id: IamModuleId;
  labelVi: string;
  group: 'dashboard' | 'operations' | 'treasury' | 'governance';
  sensitiveFinancialData: boolean;
}

export const IAM_MODULES: readonly IamModuleMeta[] = [
  { id: 'executive_dashboard', labelVi: 'Executive Dashboard', group: 'dashboard', sensitiveFinancialData: true },
  { id: 'cfo_dashboard', labelVi: 'CFO Dashboard', group: 'dashboard', sensitiveFinancialData: true },
  { id: 'contracts', labelVi: 'Contracts (Hợp đồng)', group: 'operations', sensitiveFinancialData: true },
  { id: 'accounts_receivable', labelVi: 'Accounts Receivable (Công nợ phải thu)', group: 'operations', sensitiveFinancialData: true },
  { id: 'accounts_payable', labelVi: 'Accounts Payable (Công nợ phải trả)', group: 'operations', sensitiveFinancialData: true },
  { id: 'bank_transactions', labelVi: 'Bank Transactions (Giao dịch NH)', group: 'operations', sensitiveFinancialData: true },
  { id: 'common_fund', labelVi: 'Common Fund (Quỹ chi chung)', group: 'operations', sensitiveFinancialData: false },
  { id: 'cash_flow', labelVi: 'Cash Flow (Dòng tiền)', group: 'treasury', sensitiveFinancialData: true },
  { id: 'financial_statements', labelVi: 'Financial Statements (BCTC)', group: 'treasury', sensitiveFinancialData: true },
  { id: 'budget', labelVi: 'Budget (Ngân sách)', group: 'treasury', sensitiveFinancialData: true },
  { id: 'forecast', labelVi: 'Forecast (Dự báo 13 tuần)', group: 'treasury', sensitiveFinancialData: true },
  { id: 'liquidity_a1', labelVi: 'Liquidity A1 (Thanh khoản khả dụng)', group: 'treasury', sensitiveFinancialData: true },
  { id: 'idle_cash_a2', labelVi: 'Idle Cash A2 (Tiền nhàn rỗi)', group: 'treasury', sensitiveFinancialData: true },
  { id: 'investment_portfolio', labelVi: 'Investment Portfolio (Đầu tư)', group: 'treasury', sensitiveFinancialData: true },
  { id: 'management_reports', labelVi: 'Management Reports (Báo cáo quản trị)', group: 'dashboard', sensitiveFinancialData: true },
  { id: 'data_quality_center', labelVi: 'Data Quality Center', group: 'governance', sensitiveFinancialData: false },
  { id: 'action_center', labelVi: 'Action Center', group: 'governance', sensitiveFinancialData: false },
  { id: 'approval_center', labelVi: 'Approval Center', group: 'governance', sensitiveFinancialData: false },
  { id: 'user_management', labelVi: 'User Management (Thành viên)', group: 'governance', sensitiveFinancialData: false },
  { id: 'system_settings', labelVi: 'System Settings (Cấu hình)', group: 'governance', sensitiveFinancialData: false },
] as const;

export const IAM_ACTIONS: readonly { id: IamActionId; labelVi: string }[] = [
  { id: 'view', labelVi: 'Xem' },
  { id: 'view_detail', labelVi: 'Xem chi tiết' },
  { id: 'create', labelVi: 'Tạo mới' },
  { id: 'edit', labelVi: 'Chỉnh sửa' },
  { id: 'delete', labelVi: 'Xóa' },
  { id: 'submit', labelVi: 'Gửi duyệt' },
  { id: 'approve', labelVi: 'Phê duyệt' },
  { id: 'reject', labelVi: 'Từ chối' },
  { id: 'export', labelVi: 'Xuất file' },
  { id: 'print', labelVi: 'In ấn' },
  { id: 'import', labelVi: 'Nhập dữ liệu' },
  { id: 'sync', labelVi: 'Đồng bộ Sheets' },
  { id: 'reconcile', labelVi: 'Đối soát' },
  { id: 'close_period', labelVi: 'Khóa sổ' },
  { id: 'reopen_period', labelVi: 'Mở lại kỳ' },
  { id: 'manage_members', labelVi: 'Quản lý thành viên' },
  { id: 'manage_roles', labelVi: 'Quản lý vai trò' },
  { id: 'manage_data_sources', labelVi: 'Quản lý nguồn dữ liệu' },
  { id: 'manage_approval_policies', labelVi: 'Quản lý chính sách duyệt' },
  { id: 'view_audit_log', labelVi: 'Xem Audit Log' },
] as const;

export type RolePermissionMatrix = Record<IamRoleId, Partial<Record<IamModuleId, IamActionId[]>>>;

/**
 * Ma trận phân quyền mặc định theo đúng nguyên tắc Deny-by-Default (Section 03 & 04):
 * - ROOT_ADMIN: toàn quyền quản trị hệ thống & giám sát workspace (phê duyệt tài chính vẫn chịu tách bạch & chống tự duyệt).
 * - ADMINISTRATOR: chỉ quản lý thành viên/lời mời/yêu cầu truy cập thông thường — KHÔNG tự xem toàn bộ dữ liệu tài chính nhạy cảm.
 * - EXECUTIVE: xem điều hành & phê duyệt theo thẩm quyền — không sửa giao dịch gốc hay quản trị hệ thống.
 * - FINANCE_MANAGER: vận hành tài chính/CFO, lập đề xuất, duyệt trong phạm vi ủy quyền.
 * - ACCOUNTANT: vận hành sổ ngân hàng, thu chi, đối soát, chi phí, BCTC, khóa sổ — không quản lý vai trò.
 * - FUND_MANAGER: CHỈ quỹ chi chung & đề xuất bổ sung quỹ — TUYỆT ĐỐI KHÔNG xem ngân hàng, hợp đồng, doanh thu.
 * - VIEWER: chỉ xem tối thiểu module được cấp — không export, không edit, không approve.
 */
export const DEFAULT_ROLE_PERMISSION_MATRIX: RolePermissionMatrix = {
  ROOT_ADMIN: {
    executive_dashboard: ['view', 'view_detail', 'export', 'print'],
    cfo_dashboard: ['view', 'view_detail', 'export', 'print'],
    contracts: ['view', 'view_detail', 'create', 'edit', 'delete', 'export', 'import', 'sync'],
    accounts_receivable: ['view', 'view_detail', 'create', 'edit', 'reconcile', 'export'],
    accounts_payable: ['view', 'view_detail', 'create', 'edit', 'reconcile', 'export'],
    bank_transactions: ['view', 'view_detail', 'create', 'edit', 'reconcile', 'sync', 'export'],
    common_fund: ['view', 'view_detail', 'create', 'edit', 'reconcile', 'export'],
    cash_flow: ['view', 'view_detail', 'export', 'print'],
    financial_statements: ['view', 'view_detail', 'edit', 'export', 'print', 'close_period', 'reopen_period'],
    budget: ['view', 'view_detail', 'create', 'edit', 'submit', 'export'],
    forecast: ['view', 'view_detail', 'edit', 'export', 'print'],
    liquidity_a1: ['view', 'view_detail', 'edit', 'export'],
    idle_cash_a2: ['view', 'view_detail', 'edit', 'export'],
    investment_portfolio: ['view', 'view_detail', 'create', 'edit', 'delete', 'export'],
    management_reports: ['view', 'view_detail', 'export', 'print'],
    data_quality_center: ['view', 'view_detail', 'sync', 'reconcile'],
    action_center: ['view', 'view_detail', 'create', 'edit'],
    approval_center: ['view', 'view_detail', 'create', 'submit', 'approve', 'reject', 'manage_approval_policies'],
    user_management: ['view', 'view_detail', 'manage_members', 'manage_roles', 'approve', 'reject'],
    system_settings: [
      'view',
      'view_detail',
      'edit',
      'manage_data_sources',
      'manage_approval_policies',
      'manage_roles',
      'view_audit_log',
      'close_period',
      'reopen_period',
      'sync',
    ],
  },
  ADMINISTRATOR: {
    // Lưu ý Section 03: Administrator KHÔNG tự ý truy cập toàn bộ dữ liệu tài chính,
    // KHÔNG thay đổi Root Admin và KHÔNG thay đổi chính sách bảo mật cốt lõi.
    data_quality_center: ['view', 'view_detail', 'sync'],
    action_center: ['view', 'view_detail'],
    approval_center: ['view', 'view_detail', 'approve', 'reject'],
    user_management: ['view', 'view_detail', 'manage_members', 'approve', 'reject'],
    system_settings: ['view', 'view_detail', 'view_audit_log'],
  },
  EXECUTIVE: {
    executive_dashboard: ['view', 'view_detail', 'export', 'print'],
    cfo_dashboard: ['view', 'view_detail', 'print'],
    contracts: ['view', 'view_detail'],
    accounts_receivable: ['view', 'view_detail'],
    accounts_payable: ['view', 'view_detail'],
    bank_transactions: ['view'],
    common_fund: ['view', 'view_detail'],
    cash_flow: ['view', 'view_detail', 'print'],
    financial_statements: ['view', 'view_detail', 'export', 'print'],
    budget: ['view', 'view_detail', 'approve', 'reject'],
    forecast: ['view', 'view_detail', 'print'],
    liquidity_a1: ['view', 'view_detail'],
    idle_cash_a2: ['view', 'view_detail', 'approve', 'reject'],
    investment_portfolio: ['view', 'view_detail'],
    management_reports: ['view', 'view_detail', 'export', 'print'],
    data_quality_center: ['view'],
    action_center: ['view', 'view_detail'],
    approval_center: ['view', 'view_detail', 'create', 'submit', 'approve', 'reject'],
  },
  FINANCE_MANAGER: {
    executive_dashboard: ['view', 'view_detail', 'print'],
    cfo_dashboard: ['view', 'view_detail', 'export', 'print'],
    contracts: ['view', 'view_detail', 'create', 'edit', 'sync', 'export'],
    accounts_receivable: ['view', 'view_detail', 'create', 'edit', 'reconcile', 'export'],
    accounts_payable: ['view', 'view_detail', 'edit'],
    bank_transactions: ['view', 'view_detail'],
    common_fund: ['view', 'view_detail', 'approve', 'reject'],
    cash_flow: ['view', 'view_detail', 'edit', 'export', 'print'],
    financial_statements: ['view', 'view_detail', 'export', 'print'],
    budget: ['view', 'view_detail', 'create', 'edit', 'submit', 'export'],
    forecast: ['view', 'view_detail', 'edit', 'export', 'print'],
    liquidity_a1: ['view', 'view_detail', 'edit', 'export'],
    idle_cash_a2: ['view', 'view_detail', 'submit', 'export'],
    investment_portfolio: ['view', 'view_detail', 'create', 'edit', 'submit', 'export'],
    management_reports: ['view', 'view_detail', 'export', 'print'],
    data_quality_center: ['view', 'view_detail', 'sync', 'reconcile'],
    action_center: ['view', 'view_detail', 'create', 'edit'],
    approval_center: ['view', 'view_detail', 'create', 'submit', 'approve', 'reject'],
  },
  ACCOUNTANT: {
    cfo_dashboard: ['view'],
    accounts_receivable: ['view', 'view_detail', 'edit', 'reconcile'],
    accounts_payable: ['view', 'view_detail', 'create', 'edit', 'reconcile'],
    bank_transactions: ['view', 'view_detail', 'create', 'edit', 'reconcile', 'sync', 'import'],
    common_fund: ['view', 'view_detail', 'reconcile'],
    cash_flow: ['view', 'view_detail'],
    financial_statements: ['view', 'view_detail', 'create', 'edit', 'close_period'],
    budget: ['view', 'view_detail'],
    data_quality_center: ['view', 'view_detail', 'reconcile', 'sync'],
    action_center: ['view', 'view_detail', 'edit'],
    approval_center: ['view', 'view_detail', 'create', 'submit'],
  },
  FUND_MANAGER: {
    // Tuyệt đối chỉ Quỹ chi chung, ngân sách quỹ được giao & đề xuất bổ sung quỹ
    common_fund: ['view', 'view_detail', 'create', 'edit', 'reconcile', 'submit'],
    action_center: ['view', 'view_detail'],
    approval_center: ['view', 'view_detail', 'create', 'submit'],
  },
  VIEWER: {
    // Deny-by-default: chỉ xem module được cấp tường minh (hoặc dashboard cơ bản nếu không lọc)
    executive_dashboard: ['view'],
    management_reports: ['view'],
  },
};

// ============================================================================
// 3. MEMBER, INVITATION & ACCESS REQUEST DATA TYPES (SECTIONS 05 & 06)
// ============================================================================

export type MemberStatus =
  | 'PENDING_ACTIVATION'
  | 'INVITED'
  | 'PENDING'
  | 'ACTIVE'
  | 'SUSPENDED'
  | 'REVOKED'
  | 'EXPIRED'
  | 'REJECTED';

export interface PermissionOverrideEntry {
  module: IamModuleId;
  action: IamActionId;
  reason?: string;
}

export interface WorkspaceMemberRecord {
  uid: string;
  workspaceId: string;
  email: string;
  displayName: string;
  avatarUrl?: string;
  title?: string;
  department?: string;
  /** Phương thức đăng nhập chuẩn: Google cho Root Admin, Email/Mật khẩu cho nhân viên */
  authProvider?: 'google' | 'password';
  /** Bắt buộc đổi mật khẩu cá nhân sau lần đăng nhập đầu hoặc khi Admin yêu cầu đặt lại */
  mustChangePassword?: boolean;
  roles: IamRoleId[];
  /** Phạm vi pháp nhân được phép truy cập. Mảng rỗng [] chỉ có nghĩa "Tất cả pháp nhân" đối với ROOT_ADMIN/EXECUTIVE/FINANCE_MANAGER khi allEntitiesAllowed = true */
  entityScopes: string[];
  allEntitiesAllowed: boolean;
  departmentScopes: string[];
  /** Nếu có giá trị (>0 phần tử), giới hạn thêm phạm vi module hiển thị (chỉ thu hẹp, không mở rộng ngoài quyền vai trò trừ explicitAllows) */
  allowedModules?: IamModuleId[];
  /** Danh sách các tab sidebar được Admin tick cấp quyền trực tiếp (V3.0 checkbox-per-tab) */
  allowedTabs?: string[];
  /** Danh sách các tab được Admin tick "Cho phép nhập liệu" song song với quyền truy cập */
  editableTabs?: string[];
  explicitAllows: PermissionOverrideEntry[];
  explicitDenies: PermissionOverrideEntry[];
  canExportData: boolean;
  /** Hạn mức phê duyệt cá nhân (VND); null = chưa cấu hình / không cấp hạn mức riêng */
  approvalLimitVnd: number | null;
  status: MemberStatus;
  createdAt?: string;
  activatedAt?: string;
  joinedAt?: string;
  lastLoginAt?: string;
  accessExpiresAt?: string | null;
  invitedByUid?: string;
  invitedByEmail?: string;
  notes?: string;
  /** Dấu mốc thu hồi phiên để vô hiệu hóa phiên đang mở ngay lập tức */
  sessionRevokedAfterMs?: number;
  updatedAt: string;
}

export type InvitationStatus = 'pending' | 'accepted' | 'expired' | 'revoked';

export interface MemberInvitationRecord {
  id: string;
  workspaceId: string;
  email: string;
  fullName: string;
  title?: string;
  department?: string;
  roles: IamRoleId[];
  entityScopes: string[];
  allEntitiesAllowed: boolean;
  allowedModules: IamModuleId[];
  canExportData: boolean;
  accessExpiresAt?: string | null;
  notes?: string;
  /** CHỈ lưu mã băm SHA-256 của token lời mời — KHÔNG lưu token dạng rõ trong DB */
  tokenHash: string;
  ttlHours: number;
  expiresAt: string;
  status: InvitationStatus;
  emailDeliveryStatus: 'not_configured_copy_link' | 'sent';
  invitedByUid: string;
  invitedByEmail: string;
  createdAt: string;
  acceptedAt?: string;
  acceptedByUid?: string;
  revokedAt?: string;
  revokedByUid?: string;
  updatedAt: string;
}

export type AccessRequestStatus =
  | 'PENDING'
  | 'NEED_MORE_INFORMATION'
  | 'APPROVED'
  | 'REJECTED'
  | 'CANCELLED';

export interface AccessRequestRecord {
  id: string;
  displayCode: string; // ACC-2026-0001
  workspaceId: string;
  requesterUid: string;
  verifiedEmail: string;
  fullName: string;
  department: string;
  title: string;
  requestedRole: IamRoleId;
  reason: string;
  requestedEntityScopes: string[];
  requestedModules: IamModuleId[];
  requestedTabs?: string[];
  requestedActions?: IamActionId[];
  status: AccessRequestStatus;
  submittedAt: string;
  moreInfoNote?: string;
  reviewedByUid?: string;
  reviewedByEmail?: string;
  reviewedAt?: string;
  finalGrantedRoles?: IamRoleId[];
  finalEntityScopes?: string[];
  rejectionReason?: string;
  updatedAt: string;
}

// ============================================================================
// 4. APPROVAL CENTER & POLICY ENGINE DATA TYPES (SECTIONS 07, 08, 09)
// ============================================================================

export type ApprovalRequestGroup = 'ACCESS' | 'FINANCIAL';

export type ApprovalRequestType =
  // Group A — Access Requests
  | 'access_join_workspace'
  | 'access_add_permission'
  | 'access_change_role'
  | 'access_entity_scope'
  | 'access_export_data'
  | 'access_restore'
  | 'access_grant_admin'
  // Group B — Financial Requests
  | 'fin_budget_proposal'
  | 'fin_fund_replenishment'
  | 'fin_off_budget_expense'
  | 'fin_cashflow_plan_adjustment'
  | 'fin_ar_handling'
  | 'fin_liquidity_threshold_change'
  | 'fin_idle_cash_allocation'
  | 'fin_period_reopen'
  | 'fin_confirmed_data_adjustment';

export type ApprovalLifecycleStatus =
  | 'DRAFT'
  | 'SUBMITTED'
  | 'PENDING_APPROVAL'
  | 'NEED_MORE_INFORMATION'
  | 'APPROVED'
  | 'REJECTED'
  | 'CANCELLED'
  | 'EXPIRED'
  | 'IMPLEMENTED'
  | 'CLOSED';

export interface ApprovalPolicyStep {
  level: number;
  approverRoles: IamRoleId[];
  delegateUids?: string[];
  label: string;
}

export interface ApprovalPolicyRecord {
  id: string;
  workspaceId: string;
  name: string;
  requestType: ApprovalRequestType;
  requestGroup: ApprovalRequestGroup;
  /** 'ALL' hoặc mã pháp nhân cụ thể */
  entityScope: string;
  submitterRoles: IamRoleId[];
  steps: ApprovalPolicyStep[];
  /** Hạn mức tối thiểu / tối đa (null = chưa cấu hình hạn mức tiền cụ thể; Owner tự nhập) */
  minAmount: number | null;
  maxAmount: number | null;
  currency: 'VND' | 'USD';
  /** Phải có Owner cấu hình tường minh trước khi áp dụng hạn mức tiền */
  thresholdConfigured: boolean;
  requiresIndependentApprover: boolean;
  slaHours: number;
  effectiveFrom: string;
  effectiveTo?: string | null;
  status: 'active' | 'draft_unconfigured' | 'inactive';
  updatedByEmail?: string;
  updatedAt: string;
}

export interface ApprovalCommentEntry {
  id: string;
  authorUid: string;
  authorEmail: string;
  authorName: string;
  message: string;
  createdAt: string;
}

export interface ApprovalDecisionEntry {
  id: string;
  stepLevel: number;
  action: 'APPROVE' | 'REJECT' | 'REQUEST_MORE_INFO' | 'CANCEL' | 'MARK_IMPLEMENTED' | 'CLOSE';
  actorUid: string;
  actorEmail: string;
  actorRoles: IamRoleId[];
  reason?: string;
  contentVersion: number;
  decidedAt: string;
}

export interface ApprovalRequestRecord {
  id: string; // UUID duy nhất — không dựa vào displayCode làm khóa chính
  displayCode: string; // REQ-2026-0001 / FIN-2026-0001 / ACC-2026-0001
  workspaceId: string;
  requestGroup: ApprovalRequestGroup;
  requestType: ApprovalRequestType;
  title: string;
  requesterUid: string;
  requesterEmail: string;
  requesterName: string;
  requesterRoles: IamRoleId[];
  entityId: string;
  createdAt: string;
  submittedAt?: string;
  content: string;
  reason: string;
  amount?: number | null;
  currency?: 'VND' | 'USD';
  supportingDataSummary?: string;
  attachments?: Array<{ name: string; url?: string }>;
  policyId?: string | null;
  routingStatus: 'routed' | 'awaiting_policy_config';
  assignedApproverRoles: IamRoleId[];
  assignedApproverUids?: string[];
  currentStepLevel: number;
  totalStepLevels: number;
  dueAt?: string;
  status: ApprovalLifecycleStatus;
  comments: ApprovalCommentEntry[];
  decisions: ApprovalDecisionEntry[];
  /** Tăng phiên bản mỗi khi nội dung tài chính thay đổi sau khi gửi để buộc xét duyệt lại */
  contentVersion: number;
  /** Khóa lạc quan chống phê duyệt trùng khi nhiều thao tác diễn ra đồng thời */
  decisionVersion: number;
  /** ID công việc liên kết trong Action Center khi đã duyệt và cần thực thi bước tiếp theo */
  linkedActionId?: string | null;
  /** Tách biệt rõ quyết định quản trị nội bộ với thực thi tiền thật */
  executionMode: 'governance_decision_only' | 'access_grant_after_approval';
  executesExternalMoneyMovement: false;
  /** Tham chiếu accessRequestId nếu xuất phát từ luồng xin truy cập */
  linkedAccessRequestId?: string | null;
  updatedAt: string;
}

// ============================================================================
// 5. NOTIFICATION CENTER & SANITIZED AUDIT LOG TYPES (SECTIONS 10 & 11)
// ============================================================================

export type IamNotificationEventType =
  | 'member_join_request'
  | 'member_invited'
  | 'access_request_submitted'
  | 'invitation_accepted'
  | 'permission_request'
  | 'approval_pending'
  | 'approval_approved'
  | 'approval_rejected'
  | 'approval_more_info'
  | 'role_changed'
  | 'access_expiring_soon'
  | 'approval_due_soon'
  | 'action_assigned'
  | 'data_quality_alert'
  | 'policy_config_needed';

export interface IamNotificationRecord {
  id: string;
  workspaceId: string;
  recipientUid: string;
  eventType: IamNotificationEventType;
  title: string;
  summary: string;
  priority: 'high' | 'medium' | 'low';
  read: boolean;
  targetTab:
    | 'dashboard'
    | 'archive'
    | 'common_fund'
    | 'forecast'
    | 'reports'
    | 'approvals'
    | 'workspace'
    | 'admin'
    | 'project_control'
    | 'my_projects'
    | 'my_tasks';
  targetRecordId?: string;
  requiredModule?: IamModuleId;
  channel: 'in_app';
  createdAt: string;
}

export type IamAuditActionType =
  | 'member_invited'
  | 'invitation_accepted'
  | 'invitation_revoked'
  | 'access_request_submitted'
  | 'access_request_approved'
  | 'access_request_rejected'
  | 'permission_granted'
  | 'permission_revoked'
  | 'permission_override_changed'
  | 'role_changed'
  | 'member_suspended'
  | 'member_restored'
  | 'member_revoked'
  | 'scope_changed'
  | 'approval_submitted'
  | 'approval_approved'
  | 'approval_rejected'
  | 'approval_more_info'
  | 'approval_policy_changed'
  | 'data_source_changed'
  | 'sensitive_export'
  | 'period_closed'
  | 'period_reopened'
  | 'liquidity_threshold_changed'
  | 'root_admin_cutover'
  | 'reconcile_receipt_allocation'
  | 'revert_receipt_reconciliation';

export interface IamAuditLogRecord {
  eventId: string;
  serverTime: string;
  actorUid: string;
  actorEmail: string;
  actorName: string;
  action: IamAuditActionType;
  targetType: string;
  targetId: string;
  workspaceId: string;
  entityId: string;
  beforeSanitized?: Record<string, unknown> | null;
  afterSanitized?: Record<string, unknown> | null;
  reason?: string;
  outcome: 'success' | 'denied' | 'conflict';
}

// ============================================================================
// 6. PURE HELPERS — EMAIL, HASHING, SANITIZATION, EFFECTIVE PERMISSIONS
// ============================================================================

export function normalizeIamEmail(raw?: string | null): string {
  return (raw || '').trim().toLowerCase();
}

/**
 * CHỈ có duy nhất 1 tài khoản Root Admin được chỉ định: baophamgia.work@gmail.com.
 * Tài khoản cũ anhanknguyen05@gmail.com KHÔNG còn bất kỳ đặc quyền nào.
 */
export function isDesignatedRootAdminEmail(rawEmail?: string | null): boolean {
  return normalizeIamEmail(rawEmail) === ROOT_ADMIN_EMAIL;
}

export function isLegacyRemovedAdminEmail(rawEmail?: string | null): boolean {
  return normalizeIamEmail(rawEmail) === REMOVED_LEGACY_ADMIN_EMAIL;
}

/**
 * Băm SHA-256 thuần JS (hoạt động đồng nhất trên mọi môi trường browser + Node đồng bộ không cần async)
 * để không bao giờ lưu invitation token dạng rõ trong database.
 */
export function sha256HexSync(input: string): string {
  const K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ]);
  const encoder = new TextEncoder();
  const data = encoder.encode(input);
  const bitLen = data.length * 8;
  const paddedLen = Math.ceil((data.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(data);
  padded[data.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;
  const W = new Uint32Array(64);
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) W[i] = view.getUint32(offset + i * 4, false);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(W[i - 15], 7) ^ rotr(W[i - 15], 18) ^ (W[i - 15] >>> 3);
      const s1 = rotr(W[i - 2], 17) ^ rotr(W[i - 2], 19) ^ (W[i - 2] >>> 10);
      W[i] = (W[i - 16] + s0 + W[i - 7] + s1) >>> 0;
    }
    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + K[i] + W[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }
    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }
  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((v) => v.toString(16).padStart(8, '0'))
    .join('');
}

export function generateOneTimeInviteToken(): string {
  const bytes = new Uint8Array(24);
  if (typeof globalThis.crypto !== 'undefined' && globalThis.crypto.getRandomValues) {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function hashInvitationToken(rawToken: string): string {
  return sha256HexSync(`kna-invite-v22:${rawToken.trim()}`);
}

export function isMemberExpired(member: WorkspaceMemberRecord, nowISO: string): boolean {
  if (!member.accessExpiresAt) return false;
  return new Date(member.accessExpiresAt).getTime() <= new Date(nowISO).getTime();
}

export function getEffectiveMemberStatus(
  member: WorkspaceMemberRecord,
  nowISO: string = new Date().toISOString(),
): MemberStatus {
  if (member.status === 'ACTIVE' && isMemberExpired(member, nowISO)) {
    return 'EXPIRED';
  }
  return member.status;
}

export interface PermissionTraceEntry {
  module: IamModuleId;
  action: IamActionId;
  allowed: boolean;
  grantedByRoles: IamRoleId[];
  explicitlyAllowed: boolean;
  explicitlyDenied: boolean;
  reason: string;
}

export interface EffectiveMemberPermissions {
  uid: string;
  email: string;
  effectiveStatus: MemberStatus;
  isActive: boolean;
  isOwner: boolean;
  roles: IamRoleId[];
  allEntitiesAllowed: boolean;
  allowedEntityIds: string[];
  canExportData: boolean;
  approvalLimitVnd: number | null;
  /** Ma trận kết quả thực tế (module -> tập action được phép) */
  allowedMap: Record<IamModuleId, IamActionId[]>;
  /** Chi tiết truy vết nguồn gốc từng quyền (phục vụ màn hình Xem trước quyền thực tế của Root Admin) */
  traces: PermissionTraceEntry[];
}

export function evaluateEffectivePermissions(
  member: WorkspaceMemberRecord | null | undefined,
  nowISO: string = new Date().toISOString(),
): EffectiveMemberPermissions {
  const emptyMap = {} as Record<IamModuleId, IamActionId[]>;
  for (const mod of IAM_MODULES) emptyMap[mod.id] = [];

  if (!member) {
    return {
      uid: '',
      email: '',
      effectiveStatus: 'REVOKED',
      isActive: false,
      isOwner: false,
      roles: [],
      allEntitiesAllowed: false,
      allowedEntityIds: [],
      canExportData: false,
      approvalLimitVnd: null,
      allowedMap: emptyMap,
      traces: [],
    };
  }

  const effectiveStatus = getEffectiveMemberStatus(member, nowISO);
  const isOwner =
    member.roles.includes('ROOT_ADMIN') && isDesignatedRootAdminEmail(member.email);
  const isActive = effectiveStatus === 'ACTIVE';

  if (!isActive) {
    return {
      uid: member.uid,
      email: member.email,
      effectiveStatus,
      isActive: false,
      isOwner: false,
      roles: member.roles,
      allEntitiesAllowed: false,
      allowedEntityIds: [],
      canExportData: false,
      approvalLimitVnd: null,
      allowedMap: emptyMap,
      traces: [],
    };
  }

  // Filter out spoofed ROOT_ADMIN if email is not the designated Owner
  const sanitizedRoles = member.roles.filter((r) =>
    r === 'ROOT_ADMIN' ? isDesignatedRootAdminEmail(member.email) : true,
  );

  const allowOverrideSet = new Set(member.explicitAllows.map((e) => `${e.module}:${e.action}`));
  const denyOverrideSet = new Set(member.explicitDenies.map((e) => `${e.module}:${e.action}`));
  const moduleRestrictionSet =
    member.allowedModules && member.allowedModules.length > 0
      ? new Set<IamModuleId>(member.allowedModules)
      : null;

  const traces: PermissionTraceEntry[] = [];

  for (const mod of IAM_MODULES) {
    const allowedActions: IamActionId[] = [];
    for (const act of IAM_ACTIONS) {
      const key = `${mod.id}:${act.id}`;
      const grantedByRoles = sanitizedRoles.filter((roleId) =>
        (DEFAULT_ROLE_PERMISSION_MATRIX[roleId]?.[mod.id] ?? []).includes(act.id),
      );
      const explicitlyAllowed = allowOverrideSet.has(key);
      const explicitlyDenied = denyOverrideSet.has(key);

      let allowed = false;
      let reason = 'Mặc định từ chối (Deny-by-default)';

      if (explicitlyDenied) {
        // Explicit Deny LUÔN thắng Explicit Allow và vai trò (Section 04)
        allowed = false;
        reason = 'Bị từ chối tường minh (Explicit Deny ưu tiên tuyệt đối)';
      } else if (act.id === 'export' && !member.canExportData && !isOwner) {
        allowed = false;
        reason = 'Chưa được bật quyền xuất dữ liệu (canExportData = false)';
      } else if (
        moduleRestrictionSet &&
        !moduleRestrictionSet.has(mod.id) &&
        !explicitlyAllowed &&
        !isOwner
      ) {
        allowed = false;
        reason = 'Module nằm ngoài phạm vi được cấp cho thành viên';
      } else if (explicitlyAllowed) {
        allowed = true;
        reason =
          grantedByRoles.length > 0
            ? `Từ vai trò (${grantedByRoles.join(', ')}) + Cấp riêng`
            : 'Được cấp quyền riêng (Explicit Allow)';
      } else if (grantedByRoles.length > 0) {
        allowed = true;
        reason = `Từ vai trò: ${grantedByRoles.map((r) => IAM_ROLE_DEFINITIONS[r].shortLabel).join(', ')}`;
      }

      if (allowed) allowedActions.push(act.id);

      // Ghi trace cho các quyền có liên quan (được cấp hoặc bị từ chối rõ)
      if (allowed || explicitlyDenied || grantedByRoles.length > 0 || explicitlyAllowed) {
        traces.push({
          module: mod.id,
          action: act.id,
          allowed,
          grantedByRoles,
          explicitlyAllowed,
          explicitlyDenied,
          reason,
        });
      }
    }
    emptyMap[mod.id] = allowedActions;
  }

  return {
    uid: member.uid,
    email: member.email,
    effectiveStatus,
    isActive: true,
    isOwner,
    roles: sanitizedRoles,
    allEntitiesAllowed: isOwner || member.allEntitiesAllowed,
    allowedEntityIds: isOwner || member.allEntitiesAllowed ? [] : [...member.entityScopes],
    canExportData: isOwner || member.canExportData,
    approvalLimitVnd: member.approvalLimitVnd,
    allowedMap: emptyMap,
    traces,
  };
}

export function hasModuleActionPermission(
  effective: EffectiveMemberPermissions,
  moduleId: IamModuleId,
  action: IamActionId,
  entityId?: string,
): boolean {
  if (!effective.isActive) return false;
  const actions = effective.allowedMap[moduleId] ?? [];
  if (!actions.includes(action)) return false;

  if (entityId && entityId !== 'ALL' && !effective.allEntitiesAllowed) {
    return effective.allowedEntityIds.includes(entityId);
  }
  return true;
}

/**
 * Lọc danh sách pháp nhân được phép hiển thị cho người dùng (không cho phép xem pháp nhân ngoài phạm vi).
 */
export function filterEntitiesForMember<T extends { id: string }>(
  effective: EffectiveMemberPermissions,
  allEntities: readonly T[],
): T[] {
  if (!effective.isActive) return [];
  if (effective.allEntitiesAllowed) return [...allEntities];
  const allowed = new Set(effective.allowedEntityIds);
  return allEntities.filter((e) => allowed.has(e.id));
}

/**
 * Kiểm tra xem bản ghi thuộc pháp nhân entityId có được phép truy cập hay không.
 */
export function canAccessEntityData(
  effective: EffectiveMemberPermissions,
  entityId: string,
): boolean {
  if (!effective.isActive) return false;
  if (effective.allEntitiesAllowed) return true;
  return effective.allowedEntityIds.includes(entityId);
}

// ============================================================================
// 7. MEMBER MUTATION & PRIVILEGE ESCALATION GUARDS (SECTIONS 01, 03, 05)
// ============================================================================

export function validateMemberGovernanceAction(params: {
  actor: WorkspaceMemberRecord;
  target: WorkspaceMemberRecord | null;
  action: 'invite' | 'update_roles' | 'update_scope' | 'suspend' | 'restore' | 'revoke' | 'extend';
  nextRoles?: IamRoleId[];
  allMembers: WorkspaceMemberRecord[];
  nowISO?: string;
}): { ok: true } | { ok: false; code: string; message: string } {
  const { actor, target, action, nextRoles, allMembers, nowISO = new Date().toISOString() } = params;
  const actorEff = evaluateEffectivePermissions(actor, nowISO);

  if (!actorEff.isActive) {
    return { ok: false, code: 'ACTOR_INACTIVE', message: 'Tài khoản thực hiện không còn hoạt động.' };
  }

  const canManageMembers = hasModuleActionPermission(actorEff, 'user_management', 'manage_members');
  if (!canManageMembers) {
    return {
      ok: false,
      code: 'FORBIDDEN_MANAGE_MEMBERS',
      message: 'Bạn không có quyền quản lý thành viên.',
    };
  }

  // Không cho phép bất kỳ ai tự chỉnh sửa vai trò / trạng thái / phạm vi của chính mình
  if (target && target.uid === actor.uid) {
    return {
      ok: false,
      code: 'SELF_MODIFICATION_BLOCKED',
      message: 'Không được phép tự chỉnh sửa vai trò, quyền hạn hoặc trạng thái của chính mình.',
    };
  }

  const targetIsOwner =
    target !== null &&
    (target.roles.includes('ROOT_ADMIN') || isDesignatedRootAdminEmail(target.email));

  // Không bao giờ cho phép xóa, tạm đình chỉ, thu hồi hay hạ quyền Root Admin cuối cùng
  if (targetIsOwner) {
    if (action === 'suspend' || action === 'revoke') {
      return {
        ok: false,
        code: 'CANNOT_REVOKE_OWNER',
        message: 'Không được phép tạm đình chỉ hoặc thu hồi quyền của Chủ sở hữu (Root Admin) duy nhất.',
      };
    }
    if (!actorEff.isOwner) {
      return {
        ok: false,
        code: 'ADMIN_CANNOT_ALTER_OWNER',
        message: 'Quản trị viên (Administrator) không được phép chỉnh sửa tài khoản Root Admin.',
      };
    }
    if (action === 'update_roles' && nextRoles && !nextRoles.includes('ROOT_ADMIN')) {
      const otherActiveOwners = allMembers.filter(
        (m) =>
          m.uid !== target.uid &&
          m.roles.includes('ROOT_ADMIN') &&
          getEffectiveMemberStatus(m, nowISO) === 'ACTIVE',
      );
      if (otherActiveOwners.length === 0) {
        return {
          ok: false,
          code: 'CANNOT_REMOVE_LAST_OWNER',
          message: 'Không thể hạ quyền Root Admin cuối cùng của hệ thống.',
        };
      }
    }
  }

  // Kiểm tra giới hạn ủy quyền khi gán vai trò mới
  if (nextRoles && nextRoles.length > 0) {
    if (nextRoles.includes('ROOT_ADMIN')) {
      return {
        ok: false,
        code: 'ROOT_ADMIN_IMMUTABLE',
        message: 'Không cho phép tự động cấp hoặc chuyển quyền Root Admin qua luồng quản lý thành viên.',
      };
    }

    // Administrator không được cấp quyền ADMINISTRATOR hoặc quyền cao hơn phạm vi được ủy quyền
    if (!actorEff.isOwner) {
      const allowedDelegation = new Set<IamRoleId>();
      for (const r of actorEff.roles) {
        for (const d of IAM_ROLE_DEFINITIONS[r].delegatableRoles) {
          allowedDelegation.add(d);
        }
      }
      for (const requestedRole of nextRoles) {
        if (!allowedDelegation.has(requestedRole)) {
          return {
            ok: false,
            code: 'ESCALATION_BEYOND_DELEGATION',
            message: `Vai trò của bạn không có thẩm quyền cấp vai trò ${IAM_ROLE_DEFINITIONS[requestedRole].nameVi}.`,
          };
        }
      }
      if (target && target.roles.includes('ADMINISTRATOR')) {
        return {
          ok: false,
          code: 'ADMIN_CANNOT_ALTER_PEER_ADMIN',
          message: 'Chỉ Root Admin mới được phép thay đổi tài khoản Quản trị viên (Administrator).',
        };
      }
    }
  }

  return { ok: true };
}

// ============================================================================
// 8. INVITATION & ACCESS REQUEST VALIDATION (SECTION 06)
// ============================================================================

export function validateInvitationAcceptance(params: {
  invitation: MemberInvitationRecord;
  rawToken: string;
  callerUid: string;
  callerEmail: string;
  emailVerified: boolean;
  nowISO?: string;
}): { ok: true } | { ok: false; code: string; message: string } {
  const { invitation, rawToken, callerUid, callerEmail, emailVerified, nowISO = new Date().toISOString() } = params;

  if (!callerUid || !emailVerified) {
    return {
      ok: false,
      code: 'EMAIL_NOT_VERIFIED',
      message: 'Chỉ tài khoản Google đã xác minh email mới được phép chấp nhận lời mời.',
    };
  }
  if (invitation.status === 'accepted') {
    return {
      ok: false,
      code: 'INVITATION_ALREADY_USED',
      message: 'Lời mời này đã được sử dụng và không thể tái sử dụng.',
    };
  }
  if (invitation.status === 'revoked') {
    return {
      ok: false,
      code: 'INVITATION_REVOKED',
      message: 'Lời mời này đã bị quản trị viên thu hồi.',
    };
  }
  if (invitation.status === 'expired' || new Date(invitation.expiresAt).getTime() <= new Date(nowISO).getTime()) {
    return {
      ok: false,
      code: 'INVITATION_EXPIRED',
      message: 'Lời mời đã hết hiệu lực. Vui lòng liên hệ quản trị viên gửi lời mời mới.',
    };
  }
  if (normalizeIamEmail(callerEmail) !== normalizeIamEmail(invitation.email)) {
    return {
      ok: false,
      code: 'EMAIL_MISMATCH',
      message: `Lời mời được cấp riêng cho ${invitation.email}, không khớp tài khoản ${callerEmail}.`,
    };
  }
  const incomingHash = hashInvitationToken(rawToken);
  if (incomingHash !== invitation.tokenHash) {
    return {
      ok: false,
      code: 'INVALID_TOKEN',
      message: 'Mã xác thực lời mời không hợp lệ.',
    };
  }
  if (invitation.roles.includes('ROOT_ADMIN')) {
    return {
      ok: false,
      code: 'INVALID_INVITE_ROLE',
      message: 'Lời mời không được phép cấp vai trò Root Admin.',
    };
  }
  return { ok: true };
}

export function validateAccessRequestSubmission(params: {
  requesterUid: string;
  verifiedEmail: string;
  emailVerified: boolean;
  fullName: string;
  department: string;
  title: string;
  requestedRole: IamRoleId;
  reason: string;
  existingRequests: AccessRequestRecord[];
  nowISO?: string;
}): { ok: true } | { ok: false; code: string; message: string } {
  const {
    requesterUid,
    verifiedEmail,
    emailVerified,
    fullName,
    department,
    title,
    requestedRole,
    reason,
    existingRequests,
    nowISO = new Date().toISOString(),
  } = params;

  if (!requesterUid || !emailVerified || !normalizeIamEmail(verifiedEmail)) {
    return { ok: false, code: 'UNVERIFIED_EMAIL', message: 'Cần xác minh email Google hợp lệ.' };
  }
  if (!fullName.trim() || !department.trim() || !title.trim() || reason.trim().length < 10) {
    return {
      ok: false,
      code: 'MISSING_FIELDS',
      message: 'Vui lòng điền đầy đủ họ tên, phòng ban, chức danh và lý do (tối thiểu 10 ký tự).',
    };
  }
  // Không cho phép người dùng tự chọn Root Admin hoặc tự kích hoạt quyền quản trị
  if (requestedRole === 'ROOT_ADMIN' || requestedRole === 'ADMINISTRATOR') {
    return {
      ok: false,
      code: 'PRIVILEGED_ROLE_SELF_REQUEST_BLOCKED',
      message: 'Không được phép tự yêu cầu vai trò Root Admin hoặc Quản trị viên hệ thống.',
    };
  }

  const cleanEmail = normalizeIamEmail(verifiedEmail);
  const duplicatePending = existingRequests.find(
    (r) =>
      normalizeIamEmail(r.verifiedEmail) === cleanEmail &&
      (r.status === 'PENDING' || r.status === 'NEED_MORE_INFORMATION'),
  );
  if (duplicatePending) {
    return {
      ok: false,
      code: 'DUPLICATE_PENDING_REQUEST',
      message: `Bạn đã có yêu cầu đang chờ xử lý (${duplicatePending.displayCode}). Vui lòng chờ quản trị viên xét duyệt.`,
    };
  }

  const nowMs = new Date(nowISO).getTime();
  const recentRequest = existingRequests.find(
    (r) =>
      normalizeIamEmail(r.verifiedEmail) === cleanEmail &&
      nowMs - new Date(r.submittedAt).getTime() < ACCESS_REQUEST_COOLDOWN_MS,
  );
  if (recentRequest) {
    return {
      ok: false,
      code: 'RATE_LIMITED',
      message: 'Bạn vừa gửi yêu cầu gần đây. Vui lòng đợi vài phút trước khi gửi lại.',
    };
  }

  return { ok: true };
}

// ============================================================================
// 9. APPROVAL POLICY ENGINE & WORKFLOW EXECUTION (SECTIONS 07, 08, 09)
// ============================================================================

export const APPROVAL_REQUEST_TYPE_LABELS: Record<
  ApprovalRequestType,
  { labelVi: string; group: ApprovalRequestGroup; codePrefix: 'ACC' | 'FIN' | 'REQ' }
> = {
  access_join_workspace: { labelVi: 'Xin tham gia hệ thống', group: 'ACCESS', codePrefix: 'ACC' },
  access_add_permission: { labelVi: 'Xin thêm quyền truy cập', group: 'ACCESS', codePrefix: 'ACC' },
  access_change_role: { labelVi: 'Xin thay đổi vai trò', group: 'ACCESS', codePrefix: 'ACC' },
  access_entity_scope: { labelVi: 'Xin truy cập pháp nhân', group: 'ACCESS', codePrefix: 'ACC' },
  access_export_data: { labelVi: 'Xin quyền xuất dữ liệu', group: 'ACCESS', codePrefix: 'ACC' },
  access_restore: { labelVi: 'Xin khôi phục quyền', group: 'ACCESS', codePrefix: 'ACC' },
  access_grant_admin: { labelVi: 'Đề nghị cấp quyền quản trị', group: 'ACCESS', codePrefix: 'ACC' },
  fin_budget_proposal: { labelVi: 'Đề xuất ngân sách', group: 'FINANCIAL', codePrefix: 'FIN' },
  fin_fund_replenishment: { labelVi: 'Đề xuất bổ sung quỹ chung', group: 'FINANCIAL', codePrefix: 'FIN' },
  fin_off_budget_expense: { labelVi: 'Đề xuất chi ngoài ngân sách', group: 'FINANCIAL', codePrefix: 'FIN' },
  fin_cashflow_plan_adjustment: { labelVi: 'Đề xuất điều chỉnh kế hoạch dòng tiền', group: 'FINANCIAL', codePrefix: 'FIN' },
  fin_ar_handling: { labelVi: 'Đề xuất xử lý công nợ', group: 'FINANCIAL', codePrefix: 'FIN' },
  fin_liquidity_threshold_change: { labelVi: 'Đề xuất điều chỉnh đệm an toàn / ngưỡng thanh khoản', group: 'FINANCIAL', codePrefix: 'FIN' },
  fin_idle_cash_allocation: { labelVi: 'Đề xuất phân bổ tiền nhàn rỗi (A2)', group: 'FINANCIAL', codePrefix: 'FIN' },
  fin_period_reopen: { labelVi: 'Đề nghị mở lại kỳ đã khóa', group: 'FINANCIAL', codePrefix: 'REQ' },
  fin_confirmed_data_adjustment: { labelVi: 'Đề nghị điều chỉnh dữ liệu đã xác nhận', group: 'FINANCIAL', codePrefix: 'REQ' },
};

/**
 * Bộ chính sách phê duyệt mặc định gợi ý cho KNA (Section 09):
 * - Chính sách truy cập: sẵn sàng áp dụng.
 * - Chính sách tài chính có hạn mức tiền: mặc định `minAmount: null, maxAmount: null, thresholdConfigured: false, status: 'draft_unconfigured'`
 *   — TUYỆT ĐỐI KHÔNG tự động kích hoạt hạn mức tiền cụ thể trước khi Owner cấu hình!
 */
export function buildDefaultKnaApprovalPolicies(workspaceId = 'kna-main'): ApprovalPolicyRecord[] {
  const now = '2026-12-01T00:00:00.000Z';
  return [
    {
      id: 'pol-access-standard',
      workspaceId,
      name: 'Phê duyệt yêu cầu truy cập thông thường',
      requestType: 'access_join_workspace',
      requestGroup: 'ACCESS',
      entityScope: 'ALL',
      submitterRoles: ['VIEWER', 'ACCOUNTANT', 'FUND_MANAGER', 'FINANCE_MANAGER', 'EXECUTIVE', 'ADMINISTRATOR'],
      steps: [{ level: 1, approverRoles: ['ADMINISTRATOR', 'ROOT_ADMIN'], label: 'Admin / Owner duyệt truy cập' }],
      minAmount: null,
      maxAmount: null,
      currency: 'VND',
      thresholdConfigured: true,
      requiresIndependentApprover: true,
      slaHours: 24,
      effectiveFrom: '2026-01-01',
      status: 'active',
      updatedByEmail: ROOT_ADMIN_EMAIL,
      updatedAt: now,
    },
    {
      id: 'pol-access-admin',
      workspaceId,
      name: 'Cấp quyền Quản trị viên (Administrator)',
      requestType: 'access_grant_admin',
      requestGroup: 'ACCESS',
      entityScope: 'ALL',
      submitterRoles: ['ADMINISTRATOR', 'EXECUTIVE', 'FINANCE_MANAGER'],
      steps: [{ level: 1, approverRoles: ['ROOT_ADMIN'], label: 'Chỉ Root Admin (Owner) phê duyệt' }],
      minAmount: null,
      maxAmount: null,
      currency: 'VND',
      thresholdConfigured: true,
      requiresIndependentApprover: true,
      slaHours: 24,
      effectiveFrom: '2026-01-01',
      status: 'active',
      updatedByEmail: ROOT_ADMIN_EMAIL,
      updatedAt: now,
    },
    {
      id: 'pol-fin-fund-replenish',
      workspaceId,
      name: 'Đề xuất bổ sung quỹ chi chung (Chờ Owner cấu hình hạn mức)',
      requestType: 'fin_fund_replenishment',
      requestGroup: 'FINANCIAL',
      entityScope: 'ALL',
      submitterRoles: ['FUND_MANAGER', 'ACCOUNTANT', 'FINANCE_MANAGER'],
      steps: [
        { level: 1, approverRoles: ['FINANCE_MANAGER'], label: 'CFO thẩm định bổ sung quỹ' },
        { level: 2, approverRoles: ['EXECUTIVE'], label: 'CEO phê duyệt hạn mức cao' },
      ],
      minAmount: null,
      maxAmount: null,
      currency: 'VND',
      thresholdConfigured: false,
      requiresIndependentApprover: true,
      slaHours: 48,
      effectiveFrom: '2026-01-01',
      status: 'draft_unconfigured',
      updatedByEmail: ROOT_ADMIN_EMAIL,
      updatedAt: now,
    },
    {
      id: 'pol-fin-budget',
      workspaceId,
      name: 'Phê duyệt ngân sách (CEO — Chờ Owner cấu hình hạn mức)',
      requestType: 'fin_budget_proposal',
      requestGroup: 'FINANCIAL',
      entityScope: 'ALL',
      submitterRoles: ['FINANCE_MANAGER', 'ACCOUNTANT'],
      steps: [{ level: 1, approverRoles: ['EXECUTIVE'], label: 'CEO phê duyệt ngân sách' }],
      minAmount: null,
      maxAmount: null,
      currency: 'VND',
      thresholdConfigured: false,
      requiresIndependentApprover: true,
      slaHours: 72,
      effectiveFrom: '2026-01-01',
      status: 'draft_unconfigured',
      updatedByEmail: ROOT_ADMIN_EMAIL,
      updatedAt: now,
    },
    {
      id: 'pol-fin-off-budget',
      workspaceId,
      name: 'Khoản chi ngoài ngân sách (Chờ Owner cấu hình hạn mức)',
      requestType: 'fin_off_budget_expense',
      requestGroup: 'FINANCIAL',
      entityScope: 'ALL',
      submitterRoles: ['FINANCE_MANAGER', 'ACCOUNTANT', 'FUND_MANAGER'],
      steps: [
        { level: 1, approverRoles: ['FINANCE_MANAGER'], label: 'CFO thẩm định tác động dòng tiền' },
        { level: 2, approverRoles: ['EXECUTIVE'], label: 'CEO phê duyệt chi ngoài ngân sách' },
      ],
      minAmount: null,
      maxAmount: null,
      currency: 'VND',
      thresholdConfigured: false,
      requiresIndependentApprover: true,
      slaHours: 48,
      effectiveFrom: '2026-01-01',
      status: 'draft_unconfigured',
      updatedByEmail: ROOT_ADMIN_EMAIL,
      updatedAt: now,
    },
    {
      id: 'pol-fin-idle-cash',
      workspaceId,
      name: 'Phân bổ tiền nhàn rỗi A2 (CEO — Chờ Owner cấu hình hạn mức)',
      requestType: 'fin_idle_cash_allocation',
      requestGroup: 'FINANCIAL',
      entityScope: 'ALL',
      submitterRoles: ['FINANCE_MANAGER'],
      steps: [{ level: 1, approverRoles: ['EXECUTIVE'], label: 'CEO phê duyệt phương án đầu tư tiền nhàn rỗi' }],
      minAmount: null,
      maxAmount: null,
      currency: 'VND',
      thresholdConfigured: false,
      requiresIndependentApprover: true,
      slaHours: 48,
      effectiveFrom: '2026-01-01',
      status: 'draft_unconfigured',
      updatedByEmail: ROOT_ADMIN_EMAIL,
      updatedAt: now,
    },
    {
      id: 'pol-fin-liquidity-buffer',
      workspaceId,
      name: 'Thay đổi đệm an toàn / ngưỡng thanh khoản (CEO)',
      requestType: 'fin_liquidity_threshold_change',
      requestGroup: 'FINANCIAL',
      entityScope: 'ALL',
      submitterRoles: ['FINANCE_MANAGER'],
      steps: [{ level: 1, approverRoles: ['EXECUTIVE'], label: 'CEO phê duyệt thay đổi đệm an toàn' }],
      minAmount: null,
      maxAmount: null,
      currency: 'VND',
      thresholdConfigured: false,
      requiresIndependentApprover: true,
      slaHours: 48,
      effectiveFrom: '2026-01-01',
      status: 'draft_unconfigured',
      updatedByEmail: ROOT_ADMIN_EMAIL,
      updatedAt: now,
    },
    {
      id: 'pol-fin-period-reopen',
      workspaceId,
      name: 'Mở lại kỳ đã khóa (Người duyệt độc lập)',
      requestType: 'fin_period_reopen',
      requestGroup: 'FINANCIAL',
      entityScope: 'ALL',
      submitterRoles: ['ACCOUNTANT', 'FINANCE_MANAGER'],
      steps: [{ level: 1, approverRoles: ['EXECUTIVE', 'FINANCE_MANAGER', 'ROOT_ADMIN'], label: 'Người duyệt độc lập xác nhận mở khóa kỳ' }],
      minAmount: null,
      maxAmount: null,
      currency: 'VND',
      thresholdConfigured: true,
      requiresIndependentApprover: true,
      slaHours: 24,
      effectiveFrom: '2026-01-01',
      status: 'active',
      updatedByEmail: ROOT_ADMIN_EMAIL,
      updatedAt: now,
    },
    {
      id: 'pol-fin-confirmed-adjustment',
      workspaceId,
      name: 'Điều chỉnh dữ liệu đã xác nhận (Người duyệt độc lập)',
      requestType: 'fin_confirmed_data_adjustment',
      requestGroup: 'FINANCIAL',
      entityScope: 'ALL',
      submitterRoles: ['ACCOUNTANT', 'FINANCE_MANAGER'],
      steps: [{ level: 1, approverRoles: ['FINANCE_MANAGER', 'EXECUTIVE', 'ROOT_ADMIN'], label: 'Người duyệt độc lập thẩm định điều chỉnh' }],
      minAmount: null,
      maxAmount: null,
      currency: 'VND',
      thresholdConfigured: true,
      requiresIndependentApprover: true,
      slaHours: 24,
      effectiveFrom: '2026-01-01',
      status: 'active',
      updatedByEmail: ROOT_ADMIN_EMAIL,
      updatedAt: now,
    },
  ];
}

export function resolveMatchingApprovalPolicy(params: {
  requestType: ApprovalRequestType;
  entityId: string;
  amount?: number | null;
  currency?: 'VND' | 'USD';
  policies: ApprovalPolicyRecord[];
  referenceDateISO?: string;
}): { policy: ApprovalPolicyRecord | null; reason?: string } {
  const {
    requestType,
    entityId,
    amount = null,
    currency = 'VND',
    policies,
    referenceDateISO = new Date().toISOString().slice(0, 10),
  } = params;

  const activeMatching = policies.filter((p) => {
    if (p.status !== 'active') return false;
    if (p.requestType !== requestType) return false;
    if (p.entityScope !== 'ALL' && p.entityScope !== entityId) return false;
    if (p.effectiveFrom && referenceDateISO < p.effectiveFrom) return false;
    if (p.effectiveTo && referenceDateISO > p.effectiveTo) return false;
    if (p.requestGroup === 'FINANCIAL' && amount !== null && amount !== undefined) {
      if (!p.thresholdConfigured) return false;
      if (p.currency !== currency) return false;
      if (p.minAmount !== null && amount < p.minAmount) return false;
      if (p.maxAmount !== null && amount > p.maxAmount) return false;
    }
    return true;
  });

  if (activeMatching.length === 0) {
    return {
      policy: null,
      reason:
        'Chưa có chính sách phê duyệt đang hoạt động hoặc chưa cấu hình hạn mức phù hợp. Đề xuất chuyển sang trạng thái chờ cấu hình và cảnh báo Owner (không tự động phê duyệt).',
    };
  }

  // Ưu tiên chính sách khớp chính xác pháp nhân hơn chính sách ALL
  activeMatching.sort((a, b) => {
    const aExact = a.entityScope === entityId ? 1 : 0;
    const bExact = b.entityScope === entityId ? 1 : 0;
    return bExact - aExact;
  });

  return { policy: activeMatching[0] };
}

export function generateDisplayApprovalCode(
  requestType: ApprovalRequestType,
  existingRequests: readonly ApprovalRequestRecord[],
  year: number = new Date().getFullYear(),
): string {
  const prefix = APPROVAL_REQUEST_TYPE_LABELS[requestType].codePrefix;
  const regex = new RegExp(`^${prefix}-${year}-(\\d+)$`);
  let maxSeq = 0;
  for (const r of existingRequests) {
    const m = r.displayCode.match(regex);
    if (m) {
      const n = Number.parseInt(m[1], 10);
      if (n > maxSeq) maxSeq = n;
    }
  }
  return `${prefix}-${year}-${String(maxSeq + 1).padStart(4, '0')}`;
}

export interface ProcessApprovalDecisionInput {
  request: ApprovalRequestRecord;
  actor: WorkspaceMemberRecord;
  action: 'APPROVE' | 'REJECT' | 'REQUEST_MORE_INFO' | 'CANCEL';
  reason?: string;
  expectedDecisionVersion: number;
  policies: ApprovalPolicyRecord[];
  nowISO?: string;
}

export type ProcessApprovalDecisionResult =
  | {
      ok: true;
      updatedRequest: ApprovalRequestRecord;
      shouldCreateLinkedAction: boolean;
      shouldAlertOwnerForConfig: boolean;
    }
  | {
      ok: false;
      code:
        | 'CONFLICT_ALREADY_DECIDED'
        | 'INVALID_STATE'
        | 'SELF_APPROVAL_FORBIDDEN'
        | 'ACTOR_INACTIVE'
        | 'POLICY_NOT_CONFIGURED'
        | 'UNAUTHORIZED_APPROVER'
        | 'ENTITY_OUT_OF_SCOPE'
        | 'EXCEEDS_APPROVER_LIMIT'
        | 'REASON_REQUIRED';
      message: string;
    };

/**
 * Trái tim xử lý quyết định phê duyệt (dùng chung cho cả Backend API & Frontend validation):
 * - Chống phê duyệt trùng khi nhiều thao tác diễn ra đồng thời (`expectedDecisionVersion`).
 * - Chống tự duyệt tuyệt đối (kể cả Root Admin hay người nắm nhiều vai trò!).
 * - Chặn duyệt vượt hạn mức, ngoài pháp nhân, không đủ vai trò, hoặc khi chính sách chưa cấu hình.
 * - Bắt buộc lý do khi Từ chối / Yêu cầu bổ sung.
 * - Quyết định tài chính APPROVED CHỈ ghi nhận quyết định quản trị, KHÔNG thực hiện giao dịch tiền thật.
 */
export function processApprovalDecision(
  input: ProcessApprovalDecisionInput,
): ProcessApprovalDecisionResult {
  const {
    request,
    actor,
    action,
    reason = '',
    expectedDecisionVersion,
    policies,
    nowISO = new Date().toISOString(),
  } = input;

  // 1. Khóa lạc quan chống phê duyệt trùng đồng thời
  if (request.decisionVersion !== expectedDecisionVersion) {
    return {
      ok: false,
      code: 'CONFLICT_ALREADY_DECIDED',
      message: 'Yêu cầu vừa được cập nhật bởi thao tác khác. Vui lòng tải lại trước khi xử lý.',
    };
  }

  const actorEff = evaluateEffectivePermissions(actor, nowISO);
  if (!actorEff.isActive) {
    return {
      ok: false,
      code: 'ACTOR_INACTIVE',
      message: 'Tài khoản phê duyệt không còn hiệu lực hoạt động.',
    };
  }

  // Người gửi chỉ được phép HỦY bản nháp hoặc yêu cầu chưa duyệt
  if (action === 'CANCEL') {
    if (request.requesterUid !== actor.uid && !actorEff.isOwner) {
      return {
        ok: false,
        code: 'UNAUTHORIZED_APPROVER',
        message: 'Chỉ người tạo đề xuất hoặc Chủ sở hữu mới được hủy yêu cầu này.',
      };
    }
    if (['APPROVED', 'REJECTED', 'CANCELLED', 'IMPLEMENTED', 'CLOSED'].includes(request.status)) {
      return {
        ok: false,
        code: 'INVALID_STATE',
        message: 'Không thể hủy yêu cầu đã hoàn tất quyết định.',
      };
    }
    const decisionEntry: ApprovalDecisionEntry = {
      id: `dec-${request.decisionVersion + 1}-${Date.now()}`,
      stepLevel: request.currentStepLevel,
      action: 'CANCEL',
      actorUid: actor.uid,
      actorEmail: actor.email,
      actorRoles: actorEff.roles,
      reason: reason.trim() || 'Người gửi hủy đề xuất',
      contentVersion: request.contentVersion,
      decidedAt: nowISO,
    };
    return {
      ok: true,
      updatedRequest: {
        ...request,
        status: 'CANCELLED',
        decisionVersion: request.decisionVersion + 1,
        decisions: [...request.decisions, decisionEntry],
        updatedAt: nowISO,
      },
      shouldCreateLinkedAction: false,
      shouldAlertOwnerForConfig: false,
    };
  }

  // Các hành động APPROVE / REJECT / REQUEST_MORE_INFO chỉ hợp lệ trên yêu cầu đang chờ duyệt
  if (request.status !== 'PENDING_APPROVAL' && request.status !== 'SUBMITTED') {
    return {
      ok: false,
      code: 'INVALID_STATE',
      message: `Yêu cầu đang ở trạng thái ${request.status}, không thể thực hiện thao tác ${action}.`,
    };
  }

  // 2. Chặn tuyệt đối TỰ DUYỆT (kể cả người có đa vai trò hoặc Root Admin!)
  if (request.requesterUid === actor.uid || normalizeIamEmail(request.requesterEmail) === normalizeIamEmail(actor.email)) {
    return {
      ok: false,
      code: 'SELF_APPROVAL_FORBIDDEN',
      message: 'Vi phạm kiểm soát xung đột lợi ích: không được tự phê duyệt hoặc xử lý đề xuất do chính mình gửi.',
    };
  }

  // 3. Chặn duyệt khi chính sách chưa được cấu hình hợp lệ
  if (request.routingStatus === 'awaiting_policy_config' || !request.policyId) {
    return {
      ok: false,
      code: 'POLICY_NOT_CONFIGURED',
      message: 'Yêu cầu đang chờ Owner cấu hình chính sách phê duyệt hợp lệ, không thể duyệt tự động.',
    };
  }

  const policy = policies.find((p) => p.id === request.policyId);
  if (!policy || policy.status !== 'active') {
    return {
      ok: false,
      code: 'POLICY_NOT_CONFIGURED',
      message: 'Chính sách phê duyệt gắn với yêu cầu không còn hiệu lực hoặc chưa được kích hoạt.',
    };
  }

  if (request.requestGroup === 'FINANCIAL' && request.amount !== null && request.amount !== undefined && !policy.thresholdConfigured) {
    return {
      ok: false,
      code: 'POLICY_NOT_CONFIGURED',
      message: 'Chưa cấu hình hạn mức tài chính cho chính sách này. Owner cần thiết lập hạn mức trước.',
    };
  }

  // 4. Kiểm tra phạm vi pháp nhân của người duyệt
  if (request.entityId && request.entityId !== 'ALL' && !canAccessEntityData(actorEff, request.entityId)) {
    return {
      ok: false,
      code: 'ENTITY_OUT_OF_SCOPE',
      message: `Bạn không có thẩm quyền phê duyệt cho pháp nhân ${request.entityId}.`,
    };
  }

  // 5. Kiểm tra quyền duyệt cấp hiện tại theo chính sách
  const currentStep = policy.steps.find((s) => s.level === request.currentStepLevel) ?? policy.steps[0];
  const hasRoleForStep = currentStep
    ? currentStep.approverRoles.some((r) => actorEff.roles.includes(r))
    : false;
  const isDelegatedForStep = currentStep?.delegateUids?.includes(actor.uid) ?? false;

  if (!hasRoleForStep && !isDelegatedForStep) {
    return {
      ok: false,
      code: 'UNAUTHORIZED_APPROVER',
      message: `Cấp duyệt ${request.currentStepLevel} yêu cầu vai trò: ${(currentStep?.approverRoles ?? []).join(', ')}.`,
    };
  }

  // Kiểm tra quyền approve trên module Approval Center
  if (!hasModuleActionPermission(actorEff, 'approval_center', action === 'REJECT' ? 'reject' : 'approve')) {
    return {
      ok: false,
      code: 'UNAUTHORIZED_APPROVER',
      message: 'Tài khoản không có quyền phê duyệt / từ chối trong Trung tâm Phê duyệt.',
    };
  }

  // 6. Kiểm tra hạn mức phê duyệt (cá nhân & chính sách)
  if (request.requestGroup === 'FINANCIAL' && typeof request.amount === 'number') {
    if (policy.maxAmount !== null && request.amount > policy.maxAmount) {
      return {
        ok: false,
        code: 'EXCEEDS_APPROVER_LIMIT',
        message: `Số tiền đề xuất (${request.amount.toLocaleString('vi-VN')} ₫) vượt hạn mức tối đa của chính sách (${policy.maxAmount.toLocaleString('vi-VN')} ₫).`,
      };
    }
    if (actorEff.approvalLimitVnd !== null && request.amount > actorEff.approvalLimitVnd) {
      return {
        ok: false,
        code: 'EXCEEDS_APPROVER_LIMIT',
        message: `Số tiền đề xuất (${request.amount.toLocaleString('vi-VN')} ₫) vượt hạn mức phê duyệt cá nhân của bạn (${actorEff.approvalLimitVnd.toLocaleString('vi-VN')} ₫).`,
      };
    }
  }

  // 7. Bắt buộc lý do khi Từ chối hoặc Yêu cầu bổ sung
  if ((action === 'REJECT' || action === 'REQUEST_MORE_INFO') && reason.trim().length < 5) {
    return {
      ok: false,
      code: 'REASON_REQUIRED',
      message:
        action === 'REJECT'
          ? 'Bắt buộc nhập lý do từ chối (tối thiểu 5 ký tự).'
          : 'Bắt buộc ghi rõ thông tin cần người gửi bổ sung (tối thiểu 5 ký tự).',
    };
  }

  const decisionEntry: ApprovalDecisionEntry = {
    id: `dec-${request.decisionVersion + 1}-${nowISO}`,
    stepLevel: request.currentStepLevel,
    action,
    actorUid: actor.uid,
    actorEmail: actor.email,
    actorRoles: actorEff.roles,
    reason: reason.trim() || undefined,
    contentVersion: request.contentVersion,
    decidedAt: nowISO,
  };

  if (action === 'REJECT') {
    return {
      ok: true,
      updatedRequest: {
        ...request,
        status: 'REJECTED',
        decisionVersion: request.decisionVersion + 1,
        decisions: [...request.decisions, decisionEntry],
        updatedAt: nowISO,
      },
      shouldCreateLinkedAction: false,
      shouldAlertOwnerForConfig: false,
    };
  }

  if (action === 'REQUEST_MORE_INFO') {
    return {
      ok: true,
      updatedRequest: {
        ...request,
        status: 'NEED_MORE_INFORMATION',
        decisionVersion: request.decisionVersion + 1,
        decisions: [...request.decisions, decisionEntry],
        comments: [
          ...request.comments,
          {
            id: `cmt-${Date.now()}`,
            authorUid: actor.uid,
            authorEmail: actor.email,
            authorName: actor.displayName,
            message: `[Yêu cầu bổ sung] ${reason.trim()}`,
            createdAt: nowISO,
          },
        ],
        updatedAt: nowISO,
      },
      shouldCreateLinkedAction: false,
      shouldAlertOwnerForConfig: false,
    };
  }

  // action === 'APPROVE'
  const hasNextStep = request.currentStepLevel < policy.steps.length;
  if (hasNextStep) {
    const nextStep = policy.steps[request.currentStepLevel]; // 0-indexed for level+1
    return {
      ok: true,
      updatedRequest: {
        ...request,
        currentStepLevel: request.currentStepLevel + 1,
        assignedApproverRoles: nextStep?.approverRoles ?? [],
        status: 'PENDING_APPROVAL',
        decisionVersion: request.decisionVersion + 1,
        decisions: [...request.decisions, decisionEntry],
        updatedAt: nowISO,
      },
      shouldCreateLinkedAction: false,
      shouldAlertOwnerForConfig: false,
    };
  }

  // Hoàn tất cấp duyệt cuối cùng -> APPROVED (không tự chuyển tiền hay sửa sổ gốc!)
  const linkedActionId =
    request.requestGroup === 'FINANCIAL' ? `act-${request.id.slice(0, 12)}` : null;

  return {
    ok: true,
    updatedRequest: {
      ...request,
      status: 'APPROVED',
      decisionVersion: request.decisionVersion + 1,
      decisions: [...request.decisions, decisionEntry],
      linkedActionId,
      executesExternalMoneyMovement: false,
      updatedAt: nowISO,
    },
    shouldCreateLinkedAction: request.requestGroup === 'FINANCIAL',
    shouldAlertOwnerForConfig: false,
  };
}

/**
 * Chỉnh sửa nội dung đề xuất tài chính sau khi gửi:
 * - BỊ CHẶN tuyệt đối nếu đề xuất đã APPROVED / IMPLEMENTED / CLOSED (không cho sửa âm thầm!).
 * - Nếu đang chờ duyệt hoặc cần bổ sung -> tăng contentVersion, đưa lại về cấp 1 PENDING_APPROVAL để xét duyệt lại.
 */
export function reviseApprovalRequestContent(params: {
  request: ApprovalRequestRecord;
  actorUid: string;
  nextTitle?: string;
  nextContent?: string;
  nextAmount?: number | null;
  nextReason?: string;
  policies: ApprovalPolicyRecord[];
  nowISO?: string;
}): { ok: true; updatedRequest: ApprovalRequestRecord } | { ok: false; code: string; message: string } {
  const { request, actorUid, nextTitle, nextContent, nextAmount, nextReason, policies, nowISO = new Date().toISOString() } = params;

  if (request.requesterUid !== actorUid) {
    return {
      ok: false,
      code: 'ONLY_REQUESTER_CAN_REVISE',
      message: 'Chỉ người gửi đề xuất mới được cập nhật nội dung đề xuất.',
    };
  }
  if (['APPROVED', 'IMPLEMENTED', 'CLOSED', 'CANCELLED'].includes(request.status)) {
    return {
      ok: false,
      code: 'IMMUTABLE_AFTER_APPROVAL',
      message: 'Không cho phép chỉnh sửa âm thầm nội dung sau khi đề xuất đã được phê duyệt hoặc đóng.',
    };
  }

  const effectiveAmount = nextAmount !== undefined ? nextAmount : request.amount;
  const matched = resolveMatchingApprovalPolicy({
    requestType: request.requestType,
    entityId: request.entityId,
    amount: effectiveAmount,
    currency: request.currency ?? 'VND',
    policies,
    referenceDateISO: nowISO.slice(0, 10),
  });

  const nextStatus: ApprovalLifecycleStatus =
    request.status === 'DRAFT' ? 'DRAFT' : 'PENDING_APPROVAL';

  return {
    ok: true,
    updatedRequest: {
      ...request,
      title: nextTitle !== undefined ? nextTitle.trim() : request.title,
      content: nextContent !== undefined ? nextContent.trim() : request.content,
      amount: effectiveAmount,
      reason: nextReason !== undefined ? nextReason.trim() : request.reason,
      contentVersion: request.contentVersion + 1,
      decisionVersion: request.decisionVersion + 1,
      currentStepLevel: 1,
      policyId: matched.policy?.id ?? null,
      routingStatus: matched.policy ? 'routed' : 'awaiting_policy_config',
      assignedApproverRoles: matched.policy?.steps[0]?.approverRoles ?? [],
      totalStepLevels: matched.policy?.steps.length ?? 1,
      status: nextStatus,
      updatedAt: nowISO,
    },
  };
}

// ============================================================================
// 10. AUDIT LOG SANITIZER (SECTION 11 — STRIP SECRETS / TOKENS / ACCOUNT NOS)
// ============================================================================

const SENSITIVE_KEY_PATTERN =
  /password|secret|token|private.?key|apikey|api_key|credential|account.?number|card.?number|cvv|pin/i;

export function sanitizeAuditPayload(
  raw: Record<string, unknown> | null | undefined,
): Record<string, unknown> | null {
  if (!raw || typeof raw !== 'object') return null;
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (SENSITIVE_KEY_PATTERN.test(k)) {
      clean[k] = '[REDACTED]';
    } else if (v && typeof v === 'object' && !Array.isArray(v)) {
      clean[k] = sanitizeAuditPayload(v as Record<string, unknown>);
    } else if (typeof v === 'string' && v.length > 400) {
      clean[k] = `${v.slice(0, 400)}…`;
    } else {
      clean[k] = v;
    }
  }
  return clean;
}

// ============================================================================
// 11. DEMO SEED DATA FOR V2.2 (7 ROLES — ZERO PRIVILEGES FOR LEGACY EMAIL)
// ============================================================================

export function buildDemoV22Members(workspaceId = 'kna-main'): WorkspaceMemberRecord[] {
  const now = '2026-12-11T08:00:00.000Z';
  return [
    {
      uid: 'demo-admin',
      workspaceId,
      email: ROOT_ADMIN_EMAIL,
      displayName: 'Phạm Gia Bảo (Root Admin · CFO)',
      title: 'Chủ sở hữu hệ thống · Giám đốc Tài chính',
      department: 'Ban Tài chính K Capital',
      roles: ['ROOT_ADMIN', 'FINANCE_MANAGER'],
      entityScopes: [],
      allEntitiesAllowed: true,
      departmentScopes: [],
      explicitAllows: [],
      explicitDenies: [],
      canExportData: true,
      approvalLimitVnd: 5_000_000_000,
      status: 'ACTIVE',
      joinedAt: '2026-01-01T08:00:00.000Z',
      lastLoginAt: '2026-12-11T08:30:00.000Z',
      accessExpiresAt: null,
      invitedByEmail: ROOT_ADMIN_EMAIL,
      updatedAt: now,
    },
    {
      uid: 'demo-ops-admin',
      workspaceId,
      email: 'ops.admin@k-capital.vn',
      displayName: 'Nguyễn Minh Quân (Administrator)',
      title: 'Quản trị viên vận hành',
      department: 'Vận hành & CNTT',
      roles: ['ADMINISTRATOR'],
      entityScopes: [],
      allEntitiesAllowed: false,
      departmentScopes: [],
      explicitAllows: [],
      explicitDenies: [],
      canExportData: false,
      approvalLimitVnd: null,
      status: 'ACTIVE',
      joinedAt: '2026-02-15T08:00:00.000Z',
      lastLoginAt: '2026-12-10T16:15:00.000Z',
      accessExpiresAt: null,
      invitedByEmail: ROOT_ADMIN_EMAIL,
      updatedAt: now,
    },
    {
      uid: 'demo-ceo',
      workspaceId,
      email: 'ceo@k-capital.vn',
      displayName: 'Lê Hoàng Nam (CEO)',
      title: 'Tổng Giám đốc KNA Group',
      department: 'Ban Giám đốc',
      roles: ['EXECUTIVE'],
      entityScopes: [],
      allEntitiesAllowed: true,
      departmentScopes: [],
      explicitAllows: [],
      explicitDenies: [],
      canExportData: true,
      approvalLimitVnd: 20_000_000_000,
      status: 'ACTIVE',
      joinedAt: '2026-01-05T08:00:00.000Z',
      lastLoginAt: '2026-12-11T07:50:00.000Z',
      accessExpiresAt: null,
      invitedByEmail: ROOT_ADMIN_EMAIL,
      updatedAt: now,
    },
    {
      uid: 'demo-cfo',
      workspaceId,
      email: 'cfo@k-capital.vn',
      displayName: 'Trần Minh Đức (CFO / Finance Manager)',
      title: 'Quản lý Tài chính',
      department: 'Phòng Tài chính',
      roles: ['FINANCE_MANAGER'],
      entityScopes: [],
      allEntitiesAllowed: true,
      departmentScopes: [],
      explicitAllows: [],
      explicitDenies: [],
      canExportData: true,
      approvalLimitVnd: 2_000_000_000,
      status: 'ACTIVE',
      joinedAt: '2026-01-10T08:00:00.000Z',
      lastLoginAt: '2026-12-11T08:10:00.000Z',
      accessExpiresAt: null,
      invitedByEmail: ROOT_ADMIN_EMAIL,
      updatedAt: now,
    },
    {
      uid: 'demo-accountant',
      workspaceId,
      email: 'ketoan@k-capital.vn',
      displayName: 'Vũ Thu Hà (Kế toán trưởng)',
      title: 'Kế toán trưởng',
      department: 'Phòng Kế toán',
      roles: ['ACCOUNTANT'],
      entityScopes: ['KNA-HOLDINGS', 'KNA-TRADING'],
      allEntitiesAllowed: false,
      departmentScopes: ['Kế toán'],
      explicitAllows: [],
      explicitDenies: [],
      canExportData: false,
      approvalLimitVnd: null,
      status: 'ACTIVE',
      joinedAt: '2026-01-12T08:00:00.000Z',
      lastLoginAt: '2026-12-11T08:25:00.000Z',
      accessExpiresAt: null,
      invitedByEmail: ROOT_ADMIN_EMAIL,
      updatedAt: now,
    },
    {
      uid: 'demo-fund-manager',
      workspaceId,
      email: 'quychung@k-capital.vn',
      displayName: 'Phạm Hoàng Lan (Quản lý Quỹ chung)',
      title: 'Phụ trách Quỹ chi chung',
      department: 'Hành chính & Quỹ chung',
      roles: ['FUND_MANAGER'],
      entityScopes: ['KNA-HOLDINGS'],
      allEntitiesAllowed: false,
      departmentScopes: ['Quỹ chung'],
      explicitAllows: [],
      explicitDenies: [],
      canExportData: false,
      approvalLimitVnd: null,
      status: 'ACTIVE',
      joinedAt: '2026-02-01T08:00:00.000Z',
      lastLoginAt: '2026-12-10T17:40:00.000Z',
      accessExpiresAt: null,
      invitedByEmail: ROOT_ADMIN_EMAIL,
      updatedAt: now,
    },
    {
      uid: 'demo-viewer',
      workspaceId,
      email: 'analyst@k-capital.vn',
      displayName: 'Đỗ Quốc Khánh (Viewer · KNA Services)',
      title: 'Chuyên viên phân tích',
      department: 'Kinh doanh',
      roles: ['VIEWER'],
      entityScopes: ['KNA-SERVICES'],
      allEntitiesAllowed: false,
      departmentScopes: [],
      explicitAllows: [],
      explicitDenies: [],
      canExportData: false,
      approvalLimitVnd: null,
      status: 'ACTIVE',
      joinedAt: '2026-05-01T08:00:00.000Z',
      lastLoginAt: '2026-12-09T11:20:00.000Z',
      accessExpiresAt: '2027-01-15T23:59:59.000Z',
      invitedByEmail: ROOT_ADMIN_EMAIL,
      updatedAt: now,
    },
  ];
}

export function buildDemoV22ApprovalRequests(workspaceId = 'kna-main'): ApprovalRequestRecord[] {
  return [
    {
      id: 'req-demo-fin-001',
      displayCode: 'FIN-2026-0001',
      workspaceId,
      requestGroup: 'FINANCIAL',
      requestType: 'fin_fund_replenishment',
      title: 'Đề xuất bổ sung quỹ chi chung tháng 12/2026 — KNA Holdings',
      requesterUid: 'demo-fund-manager',
      requesterEmail: 'quychung@k-capital.vn',
      requesterName: 'Phạm Hoàng Lan (Quản lý Quỹ chung)',
      requesterRoles: ['FUND_MANAGER'],
      entityId: 'KNA-HOLDINGS',
      createdAt: '2026-12-10T09:00:00.000Z',
      submittedAt: '2026-12-10T09:15:00.000Z',
      content: 'Số dư thực tế Quỹ chi chung giảm xuống 18 triệu đ; cần bổ sung 50 triệu đ phục vụ chi phí văn phòng, tiếp khách và hoàn ứng cuối năm.',
      reason: 'Đảm bảo quỹ vận hành tối thiểu cho 2 tuần cuối tháng 12/2026.',
      amount: 50_000_000,
      currency: 'VND',
      supportingDataSummary: 'Số dư quỹ 18tr · Ứng hộ chờ hoàn 12tr · Kế hoạch chi đã duyệt 45tr',
      policyId: 'pol-fin-fund-replenish',
      routingStatus: 'awaiting_policy_config',
      assignedApproverRoles: ['FINANCE_MANAGER'],
      currentStepLevel: 1,
      totalStepLevels: 2,
      dueAt: '2026-12-12T09:15:00.000Z',
      status: 'PENDING_APPROVAL',
      comments: [],
      decisions: [],
      contentVersion: 1,
      decisionVersion: 1,
      linkedActionId: null,
      executionMode: 'governance_decision_only',
      executesExternalMoneyMovement: false,
      updatedAt: '2026-12-10T09:15:00.000Z',
    },
    {
      id: 'req-demo-reopen-002',
      displayCode: 'REQ-2026-0001',
      workspaceId,
      requestGroup: 'FINANCIAL',
      requestType: 'fin_period_reopen',
      title: 'Đề nghị mở khóa tạm kỳ 11/2026 bổ sung chứng từ khấu trừ thuế',
      requesterUid: 'demo-accountant',
      requesterEmail: 'ketoan@k-capital.vn',
      requesterName: 'Vũ Thu Hà (Kế toán trưởng)',
      requesterRoles: ['ACCOUNTANT'],
      entityId: 'KNA-TRADING',
      createdAt: '2026-12-11T07:30:00.000Z',
      submittedAt: '2026-12-11T07:45:00.000Z',
      content: 'Cần mở lại phạm vi 28/11–30/11/2026 trong 4 giờ để khớp chứng từ thuế GTGT phát sinh muộn từ nhà cung cấp.',
      reason: 'Đảm bảo số liệu BCTC tháng 11/2026 khớp 100% tờ khai thuế.',
      amount: null,
      currency: 'VND',
      supportingDataSummary: 'Hóa đơn GTGT số 0004821 — 14.500.000 ₫',
      policyId: 'pol-fin-period-reopen',
      routingStatus: 'routed',
      assignedApproverRoles: ['EXECUTIVE', 'FINANCE_MANAGER', 'ROOT_ADMIN'],
      currentStepLevel: 1,
      totalStepLevels: 1,
      dueAt: '2026-12-12T07:45:00.000Z',
      status: 'PENDING_APPROVAL',
      comments: [],
      decisions: [],
      contentVersion: 1,
      decisionVersion: 1,
      linkedActionId: null,
      executionMode: 'governance_decision_only',
      executesExternalMoneyMovement: false,
      updatedAt: '2026-12-11T07:45:00.000Z',
    },
  ];
}

export function buildDemoV22AccessRequests(workspaceId = 'kna-main'): AccessRequestRecord[] {
  return [
    {
      id: 'acc-demo-001',
      displayCode: 'ACC-2026-0001',
      workspaceId,
      requesterUid: 'demo-applicant-1',
      verifiedEmail: 'chuyenvien.hd@k-capital.vn',
      fullName: 'Hoàng Ngọc Diệp',
      department: 'Phòng Tư vấn Pháp lý & Hợp đồng',
      title: 'Chuyên viên Hợp đồng',
      requestedRole: 'FINANCE_MANAGER',
      reason: 'Cần theo dõi danh mục hợp đồng dịch vụ và tiến độ công nợ khách hàng mảng Pháp lý của KNA Services.',
      requestedEntityScopes: ['KNA-SERVICES'],
      requestedModules: ['contracts', 'accounts_receivable'],
      status: 'PENDING',
      submittedAt: '2026-12-11T06:20:00.000Z',
      updatedAt: '2026-12-11T06:20:00.000Z',
    },
  ];
}

export function buildDemoV22Notifications(workspaceId = 'kna-main'): IamNotificationRecord[] {
  return [
    {
      id: 'notif-demo-1',
      workspaceId,
      recipientUid: 'demo-admin',
      eventType: 'member_join_request',
      title: 'Yêu cầu tham gia mới: Hoàng Ngọc Diệp (ACC-2026-0001)',
      summary: 'Chuyên viên Hợp đồng xin quyền truy cập KNA Services — đang chờ xét duyệt.',
      priority: 'high',
      read: false,
      targetTab: 'admin',
      targetRecordId: 'acc-demo-001',
      requiredModule: 'user_management',
      channel: 'in_app',
      createdAt: '2026-12-11T06:20:00.000Z',
    },
    {
      id: 'notif-demo-2',
      workspaceId,
      recipientUid: 'demo-admin',
      eventType: 'policy_config_needed',
      title: 'Cần cấu hình hạn mức cho FIN-2026-0001',
      summary: 'Đề xuất bổ sung quỹ 50 triệu đ đang ở trạng thái chờ Owner kích hoạt hạn mức chính sách.',
      priority: 'high',
      read: false,
      targetTab: 'approvals',
      targetRecordId: 'req-demo-fin-001',
      requiredModule: 'approval_center',
      channel: 'in_app',
      createdAt: '2026-12-10T09:16:00.000Z',
    },
    {
      id: 'notif-demo-3',
      workspaceId,
      recipientUid: 'demo-ceo',
      eventType: 'approval_pending',
      title: 'Chờ phê duyệt: Mở khóa tạm kỳ 11/2026 (REQ-2026-0001)',
      summary: 'Kế toán trưởng đề nghị mở lại phạm vi 28/11–30/11/2026 để khớp chứng từ thuế.',
      priority: 'medium',
      read: false,
      targetTab: 'approvals',
      targetRecordId: 'req-demo-reopen-002',
      requiredModule: 'approval_center',
      channel: 'in_app',
      createdAt: '2026-12-11T07:45:00.000Z',
    },
  ];
}

export function buildDemoV22AuditLogs(workspaceId = 'kna-main'): IamAuditLogRecord[] {
  return [
    {
      eventId: 'evt-v22-001',
      serverTime: '2026-12-01T08:00:00.000Z',
      actorUid: 'demo-admin',
      actorEmail: ROOT_ADMIN_EMAIL,
      actorName: 'Phạm Gia Bảo (Root Admin)',
      action: 'root_admin_cutover',
      targetType: 'workspace_owner',
      targetId: workspaceId,
      workspaceId,
      entityId: 'ALL',
      beforeSanitized: { ownerModel: 'legacy_bootstrap_email' },
      afterSanitized: { ownerEmail: ROOT_ADMIN_EMAIL, roles: ['ROOT_ADMIN'] },
      reason: 'Chỉ định baophamgia.work@gmail.com là Root Admin duy nhất theo KNA Finance Hub V2.2.',
      outcome: 'success',
    },
    {
      eventId: 'evt-v22-002',
      serverTime: '2026-12-05T09:30:00.000Z',
      actorUid: 'demo-admin',
      actorEmail: ROOT_ADMIN_EMAIL,
      actorName: 'Phạm Gia Bảo (Root Admin)',
      action: 'member_invited',
      targetType: 'member_invitation',
      targetId: 'inv-demo-001',
      workspaceId,
      entityId: 'KNA-SERVICES',
      beforeSanitized: null,
      afterSanitized: { email: 'analyst@k-capital.vn', roles: ['VIEWER'], canExportData: false },
      reason: 'Cấp quyền xem báo cáo cho chuyên viên KNA Services.',
      outcome: 'success',
    },
  ];
}
