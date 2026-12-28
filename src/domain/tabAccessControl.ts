import type {
  EffectiveMemberPermissions,
  IamActionId,
  IamModuleId,
  PermissionOverrideEntry,
  WorkspaceMemberRecord,
} from './iamV22';
import {
  evaluateEffectivePermissions,
  hasModuleActionPermission,
  isDesignatedRootAdminEmail,
} from './iamV22';
import type { ProjectMembership, ProjectRecord, ProjectTask } from './projectManagement';
import {
  isP04OnlyMember,
  isSoleSystemAdmin,
} from './projectManagement';

export type SidebarGroupId = 'executive' | 'operations' | 'personal_system';

export type SidebarTabId =
  | 'dashboard'
  | 'reports'
  | 'forecast'
  | 'investments'
  | 'archive'
  | 'common_fund'
  | 'project_control'
  | 'my_projects'
  | 'my_tasks'
  | 'approvals'
  | 'workspace'
  | 'admin';

export type TabGranularActionId =
  | 'view'
  | 'create'
  | 'edit'
  | 'approve'
  | 'reconcile'
  | 'export';

export const TAB_GRANULAR_ACTIONS: ReadonlyArray<{
  id: TabGranularActionId;
  labelVi: string;
}> = [
  { id: 'view', labelVi: 'Xem' },
  { id: 'create', labelVi: 'Nhập' },
  { id: 'edit', labelVi: 'Sửa' },
  { id: 'approve', labelVi: 'Duyệt' },
  { id: 'reconcile', labelVi: 'Đối soát' },
  { id: 'export', labelVi: 'Xuất dữ liệu' },
] as const;

export interface SidebarGroupDefinition {
  id: SidebarGroupId;
  labelVi: string;
  order: number;
}

export const SIDEBAR_GROUP_DEFINITIONS: readonly SidebarGroupDefinition[] = [
  { id: 'executive', labelVi: 'ĐIỀU HÀNH', order: 1 },
  { id: 'operations', labelVi: 'VẬN HÀNH', order: 2 },
  { id: 'personal_system', labelVi: 'CÁ NHÂN & HỆ THỐNG', order: 3 },
] as const;

export interface SidebarTabDefinition {
  id: SidebarTabId;
  group: SidebarGroupId;
  labelVi: string;
  shortDescriptionVi: string;
  /** Module đại diện chính khi bật/tắt checkbox tab */
  primaryModule: IamModuleId | null;
  /** Toàn bộ module liên quan đến tab này */
  mappedModules: readonly IamModuleId[];
  /** Các thao tác có thể mở rộng khi Admin phân quyền chi tiết cho tab */
  supportedActions: readonly TabGranularActionId[];
  /** Tab cá nhân luôn khả dụng cho mọi tài khoản đang hoạt động */
  alwaysUnlockedForActiveMember?: boolean;
  /** Chỉ Root Admin mới mở mặc định (có thể cấp rõ nếu là Admin ủy quyền) */
  adminOnlyByDefault?: boolean;
  /** Cho phép mở động khi user được giao làm Project Lead hoặc Assignee */
  dynamicProjectAccess?: 'lead' | 'assignee';
}

export const SIDEBAR_TAB_DEFINITIONS: readonly SidebarTabDefinition[] = [
  // 1. ĐIỀU HÀNH
  {
    id: 'dashboard',
    group: 'executive',
    labelVi: 'Tổng quan tài chính',
    shortDescriptionVi:
      'Bảng điều hành tổng hợp dòng tiền, tiền khả dụng A1, tiền nhàn rỗi A2 và sức khỏe tài chính.',
    primaryModule: 'executive_dashboard',
    mappedModules: ['executive_dashboard', 'cfo_dashboard', 'liquidity_a1', 'idle_cash_a2'],
    supportedActions: ['view', 'export'],
  },
  {
    id: 'reports',
    group: 'executive',
    labelVi: 'Báo cáo quản trị',
    shortDescriptionVi:
      'Báo cáo quản trị, báo cáo tài chính tháng, phân tích công nợ, doanh thu và chi phí.',
    primaryModule: 'management_reports',
    mappedModules: ['management_reports', 'financial_statements', 'budget'],
    supportedActions: ['view', 'export'],
  },
  {
    id: 'forecast',
    group: 'executive',
    labelVi: 'Dự báo dòng tiền',
    shortDescriptionVi:
      'Dự báo dòng tiền 13 tuần theo kế hoạch thu hợp đồng, chi phí định kỳ và 3 kịch bản.',
    primaryModule: 'forecast',
    mappedModules: ['forecast', 'cash_flow'],
    supportedActions: ['view', 'edit', 'export'],
  },
  {
    id: 'investments',
    group: 'executive',
    labelVi: 'Đầu tư tài chính',
    shortDescriptionVi:
      'Danh mục đầu tư tài chính, ghi nhận giao dịch đồng bộ về sổ KNA_Dau_tu và kế hoạch dòng tiền đầu tư.',
    primaryModule: 'investment_portfolio',
    mappedModules: ['investment_portfolio', 'idle_cash_a2'],
    supportedActions: ['view', 'create', 'edit', 'export'],
  },

  // 2. VẬN HÀNH
  {
    id: 'archive',
    group: 'operations',
    labelVi: 'Sổ sách & Đối chiếu',
    shortDescriptionVi:
      'Danh mục hợp đồng, tiền thực nhận của khách hàng, chi phí và đối chiếu giao dịch ngân hàng theo tháng.',
    primaryModule: 'contracts',
    mappedModules: ['contracts', 'accounts_receivable', 'accounts_payable', 'bank_transactions'],
    supportedActions: ['view', 'create', 'edit', 'reconcile', 'export'],
  },
  {
    id: 'common_fund',
    group: 'operations',
    labelVi: 'Quỹ chung',
    shortDescriptionVi:
      'Quản lý quỹ chi chung, ghi nhận chi tiêu trực tiếp về tab Nhật ký quỹ (KNA_Quy_chi_chung) và theo dõi đồng bộ.',
    primaryModule: 'common_fund',
    mappedModules: ['common_fund'],
    supportedActions: ['view', 'create', 'edit', 'approve', 'reconcile', 'export'],
  },
  {
    id: 'project_control',
    group: 'operations',
    labelVi: 'Tiến độ & Dòng tiền',
    shortDescriptionVi:
      'Trung tâm điều phối dự án hợp đồng, gán Project Lead, theo dõi tiến độ thực hiện và tác động dòng tiền.',
    primaryModule: 'contracts',
    mappedModules: ['contracts', 'forecast', 'accounts_receivable'],
    supportedActions: ['view', 'edit', 'approve', 'reconcile'],
    adminOnlyByDefault: true,
  },
  {
    id: 'my_projects',
    group: 'operations',
    labelVi: 'Hợp đồng tôi phụ trách',
    shortDescriptionVi:
      'Không gian làm việc cho Project Lead quản lý đầu việc, tiến độ đợt nghiệm thu và đề xuất ngày thu dự kiến.',
    primaryModule: null,
    mappedModules: [],
    supportedActions: ['view', 'create', 'edit'],
    dynamicProjectAccess: 'lead',
  },
  {
    id: 'my_tasks',
    group: 'operations',
    labelVi: 'Công việc của tôi',
    shortDescriptionVi:
      'Danh sách đầu việc được giao trong các dự án hợp đồng để nhận việc, cập nhật trạng thái và báo cáo vướng mắc.',
    primaryModule: null,
    mappedModules: [],
    supportedActions: ['view', 'edit'],
    dynamicProjectAccess: 'assignee',
  },

  // 3. CÁ NHÂN & HỆ THỐNG
  {
    id: 'approvals',
    group: 'personal_system',
    labelVi: 'Phê duyệt',
    shortDescriptionVi:
      'Trung tâm trình duyệt và phê duyệt đề xuất tài chính, bổ sung quỹ chung và yêu cầu truy cập.',
    primaryModule: 'approval_center',
    mappedModules: ['approval_center', 'action_center'],
    supportedActions: ['view', 'create', 'approve'],
  },
  {
    id: 'workspace',
    group: 'personal_system',
    labelVi: 'Cá nhân',
    shortDescriptionVi:
      'Hồ sơ tài khoản, thông báo cá nhân, quyền đang được cấp và gửi phản hồi / báo lỗi dữ liệu cho Quản trị.',
    primaryModule: null,
    mappedModules: [],
    supportedActions: ['view'],
    alwaysUnlockedForActiveMember: true,
  },
  {
    id: 'admin',
    group: 'personal_system',
    labelVi: 'Quản trị hệ thống',
    shortDescriptionVi:
      'Phân quyền theo tab, quản lý thành viên, liên kết 4 sổ Google Sheets, khóa sổ kỳ và nhật ký kiểm toán.',
    primaryModule: 'user_management',
    mappedModules: ['user_management', 'system_settings', 'data_quality_center'],
    supportedActions: ['view', 'create', 'edit', 'approve', 'reconcile', 'export'],
    adminOnlyByDefault: true,
  },
] as const;

export const SIDEBAR_TAB_MAP: Record<SidebarTabId, SidebarTabDefinition> =
  SIDEBAR_TAB_DEFINITIONS.reduce(
    (acc, tab) => {
      acc[tab.id] = tab;
      return acc;
    },
    {} as Record<SidebarTabId, SidebarTabDefinition>,
  );

export function getSidebarTabsByGroup(group: SidebarGroupId): SidebarTabDefinition[] {
  return SIDEBAR_TAB_DEFINITIONS.filter((t) => t.group === group);
}

export interface TabAccessEvaluationContext {
  projects?: readonly ProjectRecord[];
  memberships?: readonly ProjectMembership[];
  tasks?: readonly ProjectTask[];
  nowISO?: string;
}

export interface TabAccessResult {
  tabId: SidebarTabId;
  allowed: boolean;
  locked: boolean;
  actions: TabGranularActionId[];
  reason: string;
}

/**
 * Kiểm tra thành viên có bị explicit deny trên toàn bộ module chính của tab không.
 */
function hasExplicitDenyOnTabPrimary(
  member: WorkspaceMemberRecord,
  tabDef: SidebarTabDefinition,
): boolean {
  if (!tabDef.primaryModule) return false;
  return member.explicitDenies.some(
    (d) => d.module === tabDef.primaryModule && d.action === 'view',
  );
}

/**
 * Đánh giá quyền truy cập một tab sidebar cho thành viên theo đúng nguyên tắc:
 * - Root Admin (baophamgia.work@gmail.com) luôn mở toàn bộ 12 tab.
 * - Thành viên bị khóa/hết hạn/thu hồi: khóa toàn bộ tab.
 * - Nếu Admin đã cấu hình `member.allowedTabs` tường minh (checkbox theo từng tab), tôn trọng danh sách đó
 *   (trừ `workspace` luôn mở cho member ACTIVE, và `admin` không mở cho non-admin nếu chưa có quyền quản trị).
 * - Khắc phục triệt để lỗi rò rỉ: `FUND_MANAGER` chỉ mở `common_fund`, `approvals`, `workspace` (và project tab nếu được giao);
 *   TUYỆT ĐỐI KHÔNG mở `archive` (nơi chứa Tiền thực nhận khách hàng & Hợp đồng).
 */
export function evaluateMemberTabAccess(
  member: WorkspaceMemberRecord | null | undefined,
  tabId: SidebarTabId,
  ctx: TabAccessEvaluationContext = {},
): TabAccessResult {
  const tabDef = SIDEBAR_TAB_MAP[tabId];
  const nowISO = ctx.nowISO ?? new Date().toISOString();

  if (!member) {
    return {
      tabId,
      allowed: false,
      locked: true,
      actions: [],
      reason: 'Chưa đăng nhập hoặc chưa có hồ sơ thành viên.',
    };
  }

  const eff: EffectiveMemberPermissions = evaluateEffectivePermissions(member, nowISO);
  if (!eff.isActive) {
    return {
      tabId,
      allowed: false,
      locked: true,
      actions: [],
      reason: `Tài khoản đang ở trạng thái ${eff.effectiveStatus}.`,
    };
  }

  // Root Admin duy nhất (baophamgia.work@gmail.com) = Administrator = CFO
  if (isSoleSystemAdmin(member) || (eff.isOwner && isDesignatedRootAdminEmail(member.email))) {
    return {
      tabId,
      allowed: true,
      locked: false,
      actions: [...tabDef.supportedActions],
      reason: 'Root Admin / Quản trị & CFO toàn quyền truy cập.',
    };
  }

  // Tab Cá nhân (gồm Hồ sơ, Thông báo, Phản hồi) luôn mở cho mọi thành viên ACTIVE
  if (tabDef.alwaysUnlockedForActiveMember) {
    return {
      tabId,
      allowed: true,
      locked: false,
      actions: ['view'],
      reason: 'Không gian cá nhân mặc định cho thành viên đang hoạt động.',
    };
  }

  const hasExplicitTabConfig = Array.isArray(member.allowedTabs);
  const explicitTabs = new Set<string>(member.allowedTabs ?? []);

  // Kiểm tra action chi tiết từ effective permissions
  const computeTabActions = (): TabGranularActionId[] => {
    const found = new Set<TabGranularActionId>();
    for (const action of tabDef.supportedActions) {
      if (action === 'export') {
        if (eff.canExportData) {
          const anyExport =
            tabDef.mappedModules.length === 0 ||
            tabDef.mappedModules.some((m) => hasModuleActionPermission(eff, m, 'export'));
          if (anyExport) found.add('export');
        }
        continue;
      }
      if (tabDef.mappedModules.length === 0) {
        found.add(action);
        continue;
      }
      if (tabDef.mappedModules.some((m) => hasModuleActionPermission(eff, m, action))) {
        found.add(action);
      }
    }
    return Array.from(found);
  };

  // Explicit Deny ở module chính luôn khóa tab
  if (hasExplicitDenyOnTabPrimary(member, tabDef)) {
    return {
      tabId,
      allowed: false,
      locked: true,
      actions: [],
      reason: 'Quyền truy cập tab này đã bị Quản trị viên thu hồi tường minh.',
    };
  }

  // Nếu Admin đã tick/bỏ tick bằng ma trận checkbox theo tab
  if (hasExplicitTabConfig) {
    if (!explicitTabs.has(tabId)) {
      return {
        tabId,
        allowed: false,
        locked: true,
        actions: [],
        reason: 'Tab chưa được Quản trị viên cấp quyền. Bạn có thể gửi yêu cầu mở khóa cho Admin.',
      };
    }
    // Với tab admin, chỉ cho phép nếu thành viên thực sự có quyền user_management hoặc system_settings
    if (
      tabId === 'admin' &&
      !hasModuleActionPermission(eff, 'user_management', 'view') &&
      !hasModuleActionPermission(eff, 'system_settings', 'view')
    ) {
      return {
        tabId,
        allowed: false,
        locked: true,
        actions: [],
        reason: 'Quản trị hệ thống yêu cầu quyền Quản trị viên hợp lệ.',
      };
    }
    const actions = computeTabActions();
    return {
      tabId,
      allowed: true,
      locked: false,
      actions: actions.length > 0 ? actions : ['view'],
      reason: 'Đã được Quản trị viên cấp quyền truy cập tab.',
    };
  }

  // Fallback theo vai trò & module khi member chưa có `allowedTabs` tường minh (tương thích dữ liệu cũ)
  const projects = ctx.projects ?? [];
  const memberships = ctx.memberships ?? [];
  const tasks = ctx.tasks ?? [];
  const p04Only = isP04OnlyMember(member);

  switch (tabId) {
    case 'dashboard': {
      if (p04Only) break;
      const ok =
        hasModuleActionPermission(eff, 'executive_dashboard', 'view') ||
        hasModuleActionPermission(eff, 'cfo_dashboard', 'view');
      if (ok) {
        return { tabId, allowed: true, locked: false, actions: computeTabActions(), reason: 'Có quyền xem Tổng quan tài chính.' };
      }
      break;
    }
    case 'reports': {
      if (p04Only) break;
      const ok =
        hasModuleActionPermission(eff, 'management_reports', 'view') ||
        hasModuleActionPermission(eff, 'financial_statements', 'view');
      if (ok) {
        return { tabId, allowed: true, locked: false, actions: computeTabActions(), reason: 'Có quyền xem Báo cáo quản trị.' };
      }
      break;
    }
    case 'forecast': {
      if (p04Only) break;
      const ok =
        hasModuleActionPermission(eff, 'forecast', 'view') ||
        hasModuleActionPermission(eff, 'cash_flow', 'view');
      if (ok) {
        return { tabId, allowed: true, locked: false, actions: computeTabActions(), reason: 'Có quyền xem Dự báo dòng tiền.' };
      }
      break;
    }
    case 'investments': {
      if (p04Only) break;
      const ok = hasModuleActionPermission(eff, 'investment_portfolio', 'view');
      if (ok) {
        return { tabId, allowed: true, locked: false, actions: computeTabActions(), reason: 'Có quyền Đầu tư tài chính.' };
      }
      break;
    }
    case 'archive': {
      // QUAN TRỌNG: TUYỆT ĐỐI KHÔNG bao gồm `common_fund` ở đây để chặn rò rỉ Tiền thực nhận cho Quản lý quỹ!
      if (p04Only) break;
      const ok =
        hasModuleActionPermission(eff, 'contracts', 'view') ||
        hasModuleActionPermission(eff, 'accounts_receivable', 'view') ||
        hasModuleActionPermission(eff, 'accounts_payable', 'view') ||
        hasModuleActionPermission(eff, 'bank_transactions', 'view');
      if (ok) {
        return { tabId, allowed: true, locked: false, actions: computeTabActions(), reason: 'Có quyền Sổ sách & Đối chiếu.' };
      }
      break;
    }
    case 'common_fund': {
      if (p04Only) break;
      const ok = hasModuleActionPermission(eff, 'common_fund', 'view');
      if (ok) {
        return { tabId, allowed: true, locked: false, actions: computeTabActions(), reason: 'Có quyền quản lý Quỹ chung.' };
      }
      break;
    }
    case 'project_control': {
      if (
        isSoleSystemAdmin(member) ||
        (!p04Only &&
          (hasModuleActionPermission(eff, 'contracts', 'view') ||
            hasModuleActionPermission(eff, 'executive_dashboard', 'view') ||
            hasModuleActionPermission(eff, 'cfo_dashboard', 'view')))
      ) {
        return { tabId, allowed: true, locked: false, actions: computeTabActions(), reason: 'Có quyền điều phối Tiến độ & Dòng tiền.' };
      }
      break;
    }
    case 'my_projects': {
      const isLeadOfAnyProject =
        projects.some((p) => p.leadUid === member.uid) ||
        memberships.some(
          (m) => m.uid === member.uid && m.active && m.role === 'PROJECT_LEAD',
        );
      if (isLeadOfAnyProject) {
        return { tabId, allowed: true, locked: false, actions: ['view', 'create', 'edit'], reason: 'Đang phụ trách ít nhất một hợp đồng dự án.' };
      }
      break;
    }
    case 'my_tasks': {
      const hasAssignedTask = tasks.some((t) => t.assigneeUid === member.uid);
      const isProjectMember = memberships.some(
        (m) => m.uid === member.uid && m.active,
      );
      if (hasAssignedTask || isProjectMember) {
        return { tabId, allowed: true, locked: false, actions: ['view', 'edit'], reason: 'Có công việc hoặc tham gia dự án được giao.' };
      }
      break;
    }
    case 'approvals': {
      if (p04Only) break;
      const ok = hasModuleActionPermission(eff, 'approval_center', 'view');
      if (ok) {
        return { tabId, allowed: true, locked: false, actions: computeTabActions(), reason: 'Có quyền Phê duyệt / gửi đề xuất.' };
      }
      break;
    }
    case 'admin': {
      const ok =
        hasModuleActionPermission(eff, 'user_management', 'view') ||
        hasModuleActionPermission(eff, 'system_settings', 'view');
      if (ok) {
        return { tabId, allowed: true, locked: false, actions: computeTabActions(), reason: 'Có quyền Quản trị hệ thống.' };
      }
      break;
    }
  }

  return {
    tabId,
    allowed: false,
    locked: true,
    actions: [],
    reason: 'Tab chưa được cấp quyền. Nhấn vào để gửi yêu cầu mở khóa tới Quản trị viên.',
  };
}

/**
 * Tính danh sách các tab đang mở của một thành viên (dùng để render checkbox trong màn hình Phân quyền Admin).
 */
export function resolveEffectiveAllowedTabs(
  member: WorkspaceMemberRecord | null | undefined,
  ctx: TabAccessEvaluationContext = {},
): SidebarTabId[] {
  if (!member) return [];
  return SIDEBAR_TAB_DEFINITIONS.filter((tab) =>
    evaluateMemberTabAccess(member, tab.id, ctx).allowed,
  ).map((tab) => tab.id);
}

/**
 * Áp dụng thao tác tick / bỏ tick một tab sidebar trong giao diện phân quyền bằng checkbox của Admin.
 * - Đồng bộ đồng thời `allowedTabs`, `allowedModules`, `explicitAllows`, `explicitDenies` và `canExportData`
 *   để UI, Context, API và Firestore Rules nhất quán 100%.
 */
export function applyTabCheckboxChange(params: {
  member: WorkspaceMemberRecord;
  tabId: SidebarTabId;
  granted: boolean;
  granularActions?: TabGranularActionId[];
  ctx?: TabAccessEvaluationContext;
}): Pick<
  WorkspaceMemberRecord,
  'allowedTabs' | 'allowedModules' | 'explicitAllows' | 'explicitDenies' | 'canExportData'
> {
  const { member, tabId, granted, granularActions, ctx } = params;
  const tabDef = SIDEBAR_TAB_MAP[tabId];

  const currentTabs = new Set<SidebarTabId>(
    Array.isArray(member.allowedTabs)
      ? (member.allowedTabs as SidebarTabId[])
      : resolveEffectiveAllowedTabs(member, ctx),
  );
  currentTabs.add('workspace');

  if (granted) {
    currentTabs.add(tabId);
  } else if (tabId !== 'workspace') {
    currentTabs.delete(tabId);
  }

  // Giữ nguyên các override của module không thuộc tab đang chỉnh
  const targetModuleSet = new Set<IamModuleId>(tabDef.mappedModules);
  // Chỉ xóa/thêm trên primaryModule + các module độc quyền của tab này để không vô tình tắt tab khác dùng chung module
  const otherEnabledModules = new Set<IamModuleId>();
  for (const enabledTabId of currentTabs) {
    if (enabledTabId === tabId) continue;
    for (const m of SIDEBAR_TAB_MAP[enabledTabId].mappedModules) {
      otherEnabledModules.add(m);
    }
  }

  let nextAllows: PermissionOverrideEntry[] = member.explicitAllows.filter(
    (entry) => !targetModuleSet.has(entry.module),
  );
  let nextDenies: PermissionOverrideEntry[] = member.explicitDenies.filter(
    (entry) => !targetModuleSet.has(entry.module),
  );

  let nextCanExport = member.canExportData;

  if (granted) {
    const actionsToGrant: TabGranularActionId[] =
      granularActions && granularActions.length > 0
        ? Array.from(new Set<TabGranularActionId>(['view', ...granularActions]))
        : ['view'];

    if (actionsToGrant.includes('export')) {
      nextCanExport = true;
    }

    for (const mod of tabDef.mappedModules) {
      for (const act of actionsToGrant) {
        nextAllows.push({
          module: mod,
          action: act,
          reason: `Admin cấp quyền tab "${tabDef.labelVi}"`,
        });
        if (act === 'view') {
          nextAllows.push({
            module: mod,
            action: 'view_detail',
            reason: `Admin cấp quyền xem chi tiết tab "${tabDef.labelVi}"`,
          });
        }
      }
    }
  } else {
    // Khi bỏ tick, thêm Explicit Deny cho các module không còn thuộc tab nào đang bật
    for (const mod of tabDef.mappedModules) {
      if (otherEnabledModules.has(mod)) continue;
      for (const act of ['view', 'view_detail', 'create', 'edit', 'approve', 'reconcile', 'export'] as IamActionId[]) {
        nextDenies.push({
          module: mod,
          action: act,
          reason: `Admin thu hồi quyền tab "${tabDef.labelVi}"`,
        });
      }
    }
  }

  // Dedupe allows & denies
  const dedupeOverrides = (list: PermissionOverrideEntry[]) => {
    const seen = new Set<string>();
    return list.filter((e) => {
      const key = `${e.module}:${e.action}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  };
  nextAllows = dedupeOverrides(nextAllows);
  nextDenies = dedupeOverrides(nextDenies);

  // Tính lại allowedModules từ các tab đang bật (đảm bảo Firestore Rules đọc `allowedModules` khớp chính xác!)
  const computedModules = new Set<IamModuleId>();
  for (const enabledTabId of currentTabs) {
    for (const mod of SIDEBAR_TAB_MAP[enabledTabId].mappedModules) {
      computedModules.add(mod);
    }
  }

  return {
    allowedTabs: Array.from(currentTabs),
    allowedModules: Array.from(computedModules),
    explicitAllows: nextAllows,
    explicitDenies: nextDenies,
    canExportData: nextCanExport,
  };
}

/**
 * Ma trận cô lập dữ liệu nghiêm ngặt dùng chung cho UI Context, Firestore Listeners và Backend API.
 * Đảm bảo Quản lý quỹ (FUND_MANAGER) TUYỆT ĐỐI KHÔNG thể đọc Tiền thực nhận của khách hàng,
 * Hợp đồng, Số dư ngân hàng hay Giao dịch ngân hàng ngay cả khi gọi trực tiếp API/state!
 */
export interface MemberDataIsolationFlags {
  isActive: boolean;
  isRootAdmin: boolean;
  /** Quyền đọc Hợp đồng & Tiền thực nhận của khách hàng */
  canReadContractsAndReceipts: boolean;
  /** Quyền đọc Sổ ngân hàng, Số dư tài khoản & Giao dịch thu chi ngân hàng */
  canReadBankLedgers: boolean;
  /** Quyền đọc & ghi Quỹ chi chung (KNA_Quy_chi_chung) */
  canReadCommonFund: boolean;
  canWriteCommonFund: boolean;
  /** Quyền nhân viên gửi đề xuất chi Quỹ chung qua thanh chat */
  canProposeCommonFund: boolean;
  /** Quyền chị A (Quản lý quỹ) / Root Admin duyệt đề xuất, báo trạng thái quỹ và tick bù ứng hộ */
  canApproveCommonFund: boolean;
  /** Quyền đọc & ghi Đầu tư tài chính (KNA_Dau_tu) */
  canReadInvestments: boolean;
  canWriteInvestments: boolean;
  /** Quyền đọc Chi phí vận hành (ngoài Quỹ chung) */
  canReadOperatingExpenses: boolean;
  /** Quyền đọc Báo cáo quản trị / BCTC / Dự báo */
  canReadExecutiveAndReports: boolean;
  /** Quyền quản trị hệ thống */
  canManageSystem: boolean;
}

export function resolveMemberDataIsolation(
  member: WorkspaceMemberRecord | null | undefined,
  nowISO: string = new Date().toISOString(),
): MemberDataIsolationFlags {
  if (!member) {
    return {
      isActive: false,
      isRootAdmin: false,
      canReadContractsAndReceipts: false,
      canReadBankLedgers: false,
      canReadCommonFund: false,
      canWriteCommonFund: false,
      canProposeCommonFund: false,
      canApproveCommonFund: false,
      canReadInvestments: false,
      canWriteInvestments: false,
      canReadOperatingExpenses: false,
      canReadExecutiveAndReports: false,
      canManageSystem: false,
    };
  }

  const eff = evaluateEffectivePermissions(member, nowISO);
  if (!eff.isActive) {
    return {
      isActive: false,
      isRootAdmin: false,
      canReadContractsAndReceipts: false,
      canReadBankLedgers: false,
      canReadCommonFund: false,
      canWriteCommonFund: false,
      canProposeCommonFund: false,
      canApproveCommonFund: false,
      canReadInvestments: false,
      canWriteInvestments: false,
      canReadOperatingExpenses: false,
      canReadExecutiveAndReports: false,
      canManageSystem: false,
    };
  }

  const isRootAdmin =
    isSoleSystemAdmin(member) || (eff.isOwner && isDesignatedRootAdminEmail(member.email));

  if (isRootAdmin) {
    return {
      isActive: true,
      isRootAdmin: true,
      canReadContractsAndReceipts: true,
      canReadBankLedgers: true,
      canReadCommonFund: true,
      canWriteCommonFund: true,
      canProposeCommonFund: true,
      canApproveCommonFund: true,
      canReadInvestments: true,
      canWriteInvestments: true,
      canReadOperatingExpenses: true,
      canReadExecutiveAndReports: true,
      canManageSystem: true,
    };
  }

  const p04Only = isP04OnlyMember(member);
  const explicitTabs = Array.isArray(member.allowedTabs)
    ? new Set<string>(member.allowedTabs)
    : null;

  const tabPermits = (tabId: SidebarTabId) => !explicitTabs || explicitTabs.has(tabId);

  const canReadContractsAndReceipts =
    !p04Only &&
    (tabPermits('archive') || tabPermits('project_control') || tabPermits('reports') || tabPermits('forecast') || tabPermits('dashboard')) &&
    (hasModuleActionPermission(eff, 'contracts', 'view') ||
      hasModuleActionPermission(eff, 'accounts_receivable', 'view'));

  const canReadBankLedgers =
    !p04Only &&
    (tabPermits('archive') || tabPermits('dashboard') || tabPermits('forecast') || tabPermits('reports')) &&
    (hasModuleActionPermission(eff, 'bank_transactions', 'view') ||
      hasModuleActionPermission(eff, 'cash_flow', 'view') ||
      hasModuleActionPermission(eff, 'liquidity_a1', 'view'));

  const canReadCommonFund =
    !p04Only &&
    tabPermits('common_fund') &&
    hasModuleActionPermission(eff, 'common_fund', 'view');

  const canWriteCommonFund =
    canReadCommonFund &&
    (hasModuleActionPermission(eff, 'common_fund', 'create') ||
      hasModuleActionPermission(eff, 'common_fund', 'edit'));

  const canProposeCommonFund = eff.isActive;

  const canApproveCommonFund =
    canReadCommonFund &&
    (member.roles.includes('FUND_MANAGER') ||
      member.roles.includes('ADMINISTRATOR') ||
      hasModuleActionPermission(eff, 'common_fund', 'approve') ||
      hasModuleActionPermission(eff, 'common_fund', 'reconcile') ||
      hasModuleActionPermission(eff, 'common_fund', 'edit'));

  const canReadInvestments =
    !p04Only &&
    tabPermits('investments') &&
    hasModuleActionPermission(eff, 'investment_portfolio', 'view');

  const canWriteInvestments =
    canReadInvestments &&
    (hasModuleActionPermission(eff, 'investment_portfolio', 'create') ||
      hasModuleActionPermission(eff, 'investment_portfolio', 'edit'));

  const canReadOperatingExpenses =
    !p04Only &&
    (tabPermits('archive') || tabPermits('dashboard') || tabPermits('reports') || tabPermits('forecast')) &&
    (hasModuleActionPermission(eff, 'accounts_payable', 'view') ||
      hasModuleActionPermission(eff, 'budget', 'view') ||
      hasModuleActionPermission(eff, 'cash_flow', 'view'));

  const canReadExecutiveAndReports =
    !p04Only &&
    (hasModuleActionPermission(eff, 'executive_dashboard', 'view') ||
      hasModuleActionPermission(eff, 'cfo_dashboard', 'view') ||
      hasModuleActionPermission(eff, 'management_reports', 'view') ||
      hasModuleActionPermission(eff, 'financial_statements', 'view') ||
      hasModuleActionPermission(eff, 'forecast', 'view'));

  const canManageSystem =
    tabPermits('admin') &&
    (hasModuleActionPermission(eff, 'user_management', 'view') ||
      hasModuleActionPermission(eff, 'system_settings', 'view'));

  return {
    isActive: true,
    isRootAdmin: false,
    canReadContractsAndReceipts,
    canReadBankLedgers,
    canReadCommonFund,
    canWriteCommonFund,
    canProposeCommonFund,
    canApproveCommonFund,
    canReadInvestments,
    canWriteInvestments,
    canReadOperatingExpenses,
    canReadExecutiveAndReports,
    canManageSystem,
  };
}
