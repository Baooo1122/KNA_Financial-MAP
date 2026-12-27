import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ContractRecord } from '../domain/types.ts';
import type { NineTabReadOnlyBundle } from '../domain/financialOverview.ts';
import {
  evaluateEffectivePermissions,
  hasModuleActionPermission,
  isDesignatedRootAdminEmail,
  type EffectiveMemberPermissions,
  type IamModuleId,
  type WorkspaceMemberRecord,
} from '../domain/iamV22.ts';
import {
  canAssignProjectLead,
  canManageProjectTasks,
  canUpdateExpectedCollectionDate,
  filterContractsByMemberAccess,
  isP04OnlyMember,
  isSoleSystemAdmin,
  projectSafeContractForMember,
  validateTaskStatusTransition,
  type ProjectMembership,
  type ProjectRecord,
  type ProjectTask,
  type ProjectTaskStatus,
  type SafeProjectedContract,
} from '../domain/projectManagement.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const FIREBASE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

interface CertCache {
  certs: Record<string, string>;
  expiresAtMs: number;
}

let certCache: CertCache | null = null;
let cachedProjectId: string | null = null;

export function getFirebaseProjectId(): string {
  if (cachedProjectId) return cachedProjectId;
  try {
    const cfgPath = path.resolve(__dirname, '../../firebase-applet-config.json');
    const raw = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as { projectId?: string };
    cachedProjectId = raw.projectId || process.env.FIREBASE_PROJECT_ID || 'norse-gantry-hv85f';
  } catch {
    cachedProjectId = process.env.FIREBASE_PROJECT_ID || 'norse-gantry-hv85f';
  }
  return cachedProjectId;
}

async function fetchFirebasePublicCerts(): Promise<Record<string, string>> {
  const now = Date.now();
  if (certCache && certCache.expiresAtMs > now + 30_000) {
    return certCache.certs;
  }
  const resp = await fetch(FIREBASE_CERTS_URL);
  if (!resp.ok) {
    throw new Error(`Không thể tải chứng thư xác thực Firebase Auth (HTTP ${resp.status}).`);
  }
  const cacheControl = resp.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const maxAgeSec = maxAgeMatch ? Number.parseInt(maxAgeMatch[1], 10) : 3600;
  const certs = (await resp.json()) as Record<string, string>;
  certCache = {
    certs,
    expiresAtMs: now + Math.max(60, maxAgeSec) * 1000,
  };
  return certs;
}

function base64UrlDecodeToBuffer(segment: string): Buffer {
  const normalized = segment.replace(/-/g, '+').replace(/_/g, '/');
  const pad = normalized.length % 4 === 0 ? '' : '='.repeat(4 - (normalized.length % 4));
  return Buffer.from(normalized + pad, 'base64');
}

export interface VerifiedFirebaseCaller {
  uid: string;
  email: string;
  emailVerified: boolean;
  displayName?: string;
  isRootAdmin: boolean;
  authTimeSec: number;
  expSec: number;
}

/**
 * Xác thực chữ ký mật mã RS256 của Firebase ID Token (không cần quyền IAM trên project Starter Tier).
 * Từ chối token hết hạn, sai projectId/issuer hoặc chưa xác minh email (`email_verified !== true`).
 */
export async function verifyFirebaseIdToken(
  rawToken: string,
  expectedProjectId: string = getFirebaseProjectId(),
): Promise<VerifiedFirebaseCaller> {
  const token = rawToken.trim();
  const parts = token.split('.');
  if (parts.length !== 3) {
    throw new Error('Firebase ID Token không đúng định dạng JWT.');
  }

  const [headerB64, payloadB64, signatureB64] = parts;
  const header = JSON.parse(base64UrlDecodeToBuffer(headerB64).toString('utf8')) as {
    alg?: string;
    kid?: string;
  };
  if (header.alg !== 'RS256' || !header.kid) {
    throw new Error('Thuật toán hoặc khóa ký của Firebase ID Token không hợp lệ.');
  }

  const certs = await fetchFirebasePublicCerts();
  const certPem = certs[header.kid];
  if (!certPem) {
    throw new Error('Không tìm thấy chứng thư công khai tương ứng với Firebase ID Token.');
  }

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();
  const sigBuf = base64UrlDecodeToBuffer(signatureB64);
  const validSig = verifier.verify(certPem, sigBuf);
  if (!validSig) {
    throw new Error('Chữ ký Firebase ID Token không hợp lệ.');
  }

  const payload = JSON.parse(base64UrlDecodeToBuffer(payloadB64).toString('utf8')) as {
    aud?: string;
    iss?: string;
    sub?: string;
    email?: string;
    email_verified?: boolean;
    name?: string;
    exp?: number;
    iat?: number;
    auth_time?: number;
  };

  const nowSec = Math.floor(Date.now() / 1000);
  if (payload.aud !== expectedProjectId) {
    throw new Error('Firebase ID Token không thuộc dự án KNA Finance Hub.');
  }
  if (payload.iss !== `https://securetoken.google.com/${expectedProjectId}`) {
    throw new Error('Issuer của Firebase ID Token không hợp lệ.');
  }
  if (!payload.sub || typeof payload.sub !== 'string' || payload.sub.length > 128) {
    throw new Error('Firebase UID (sub) không hợp lệ.');
  }
  if (!payload.exp || payload.exp <= nowSec) {
    throw new Error('Phiên đăng nhập Firebase đã hết hạn.');
  }
  if (payload.iat && payload.iat > nowSec + 300) {
    throw new Error('Thời điểm phát hành token không hợp lệ.');
  }
  if (!payload.email || payload.email_verified !== true) {
    throw new Error('Tài khoản Google chưa xác minh email (email_verified = false).');
  }

  const email = payload.email.trim().toLowerCase();
  return {
    uid: payload.sub,
    email,
    emailVerified: true,
    displayName: payload.name,
    isRootAdmin: isDesignatedRootAdminEmail(email),
    authTimeSec: payload.auth_time ?? payload.iat ?? nowSec,
    expSec: payload.exp,
  };
}

/**
 * Lọc gói dữ liệu 9 tab Google Sheets ngay phía server theo đúng quyền và phạm vi pháp nhân của thành viên.
 * - Nếu thành viên không có quyền xem Bank / Contracts / BCTC (VD: FUND_MANAGER), server cắt bỏ hoàn toàn
 *   các mảng dữ liệu đó trước khi trả về trình duyệt!
 * - Nếu thành viên bị giới hạn pháp nhân (`allEntitiesAllowed = false`), chỉ trả đúng các dòng thuộc pháp nhân được cấp.
 */
export function filterNineTabBundleByMemberScope(
  bundle: NineTabReadOnlyBundle,
  member: WorkspaceMemberRecord | null | undefined,
  nowISO: string = new Date().toISOString(),
): NineTabReadOnlyBundle {
  if (!member) return bundle;
  const eff: EffectiveMemberPermissions = evaluateEffectivePermissions(member, nowISO);

  if (!eff.isActive || isP04OnlyMember(member)) {
    return {
      ...bundle,
      contracts: [],
      receipts: [],
      bankTransactions: [],
      cashBalances: [],
      fixedExpenses: [],
      adHocExpenses: [],
      monthlyBctc: [],
      fundJournal: [],
      fundClosings: [],
    };
  }

  const canBank = hasModuleActionPermission(eff, 'bank_transactions', 'view');
  const canContracts = hasModuleActionPermission(eff, 'contracts', 'view');
  const canReceivables = hasModuleActionPermission(eff, 'accounts_receivable', 'view');
  const canPayables = hasModuleActionPermission(eff, 'accounts_payable', 'view');
  const canFund = hasModuleActionPermission(eff, 'common_fund', 'view');
  const canBctc = hasModuleActionPermission(eff, 'financial_statements', 'view');
  const canCashFlow = hasModuleActionPermission(eff, 'cash_flow', 'view');

  const allowedSet = new Set(eff.allowedEntityIds);
  const entityMatches = (entityId?: string | null) => {
    if (eff.allEntitiesAllowed) return true;
    if (!entityId) return false;
    return allowedSet.has(entityId);
  };

  return {
    ...bundle,
    contracts: canContracts ? bundle.contracts.filter((r) => entityMatches(r.entityId)) : [],
    receipts:
      canContracts || canReceivables
        ? bundle.receipts.filter((r) => entityMatches(r.entityId))
        : [],
    bankTransactions:
      canBank || canCashFlow
        ? bundle.bankTransactions.filter((r) => entityMatches(r.entityId))
        : [],
    cashBalances:
      canBank || canCashFlow ? bundle.cashBalances.filter((r) => entityMatches(r.entityId)) : [],
    fixedExpenses:
      canPayables || canCashFlow
        ? bundle.fixedExpenses.filter((r) => entityMatches(r.entityId))
        : [],
    adHocExpenses:
      canPayables || canCashFlow
        ? bundle.adHocExpenses.filter((r) => entityMatches(r.entityId))
        : [],
    monthlyBctc: canBctc ? bundle.monthlyBctc.filter((r) => entityMatches(r.entityId)) : [],
    fundJournal: canFund ? bundle.fundJournal.filter((r) => entityMatches(r.entityId)) : [],
    fundClosings: canFund ? bundle.fundClosings.filter((r) => entityMatches(r.entityId)) : [],
  };
}

// ============================================================================
// SERVER-SIDE SINGLE-FLIGHT CONCURRENCY LOCK FOR APPROVAL DECISIONS (TEST 15)
// ============================================================================

const activeApprovalLocks = new Map<string, number>();

export function tryAcquireApprovalDecisionLock(
  requestId: string,
  expectedDecisionVersion: number,
): boolean {
  const lockKey = `${requestId}::v${expectedDecisionVersion}`;
  if (activeApprovalLocks.has(lockKey)) {
    return false;
  }
  activeApprovalLocks.set(lockKey, Date.now());
  return true;
}

export function releaseApprovalDecisionLock(
  requestId: string,
  expectedDecisionVersion: number,
): void {
  const lockKey = `${requestId}::v${expectedDecisionVersion}`;
  activeApprovalLocks.delete(lockKey);
}

/**
 * Tạo invitation token bảo mật bằng `crypto.randomBytes` ở phía server.
 */
export function generateServerInvitationToken(): string {
  return crypto.randomBytes(24).toString('hex');
}

/**
 * Lọc danh mục hợp đồng & cắt bỏ hoàn toàn giá trị tài chính ngay phía server theo đúng quyền
 * (Admin / Project Lead có cờ tùy chọn / Project Assignee bị ẩn 100% giá trị tiền).
 */
export function buildServerScopedContractsForMember(params: {
  contracts: ContractRecord[];
  member: WorkspaceMemberRecord | null | undefined;
  projects: ProjectRecord[];
  memberships: ProjectMembership[];
}): SafeProjectedContract[] {
  const { contracts, member, projects, memberships } = params;
  const visible = filterContractsByMemberAccess({
    actor: member,
    contracts,
    projects,
    memberships,
  });
  return visible
    .map((contract) => {
      const project = projects.find((p) => p.contractId === contract.id) ?? null;
      return projectSafeContractForMember({
        actor: member,
        contract,
        projectId: project?.id,
        memberships,
      });
    })
    .filter((item): item is SafeProjectedContract => item !== null);
}

const FINANCIAL_READ_MODULES: readonly IamModuleId[] = [
  'executive_dashboard',
  'cfo_dashboard',
  'accounts_receivable',
  'accounts_payable',
  'bank_transactions',
  'common_fund',
  'cash_flow',
  'financial_statements',
  'budget',
  'forecast',
  'liquidity_a1',
  'idle_cash_a2',
  'investment_portfolio',
  'management_reports',
];

/**
 * Kiểm tra phía máy chủ xem thành viên có thực sự có quyền đọc dữ liệu tài chính hay không.
 * - Thành viên bị khóa/hết hạn/thu hồi quyền: FALSE.
 * - Thành viên chỉ có quyền P04 (My Tasks / My Projects, không có module tài chính): FALSE.
 * - Admin hoặc thành viên được cấp ít nhất 1 module tài chính (P01/P02/P03/Tài chính): TRUE.
 */
export function hasServerFinancialReadAccess(
  member: WorkspaceMemberRecord | null | undefined,
  nowISO: string = new Date().toISOString(),
): boolean {
  if (!member) return false;
  if (isSoleSystemAdmin(member)) return true;
  if (isP04OnlyMember(member)) return false;
  const eff = evaluateEffectivePermissions(member, nowISO);
  if (!eff.isActive) return false;
  if (eff.isOwner || eff.roles.includes('ADMINISTRATOR')) return true;
  return FINANCIAL_READ_MODULES.some((mod) => hasModuleActionPermission(eff, mod, 'view'));
}

/**
 * Kiểm tra phía máy chủ quyền đọc Tiền thực nhận của khách hàng & Hợp đồng.
 * - Quản lý quỹ (FUND_MANAGER) chỉ có `common_fund` => TUYỆT ĐỐI trả về FALSE!
 */
export function hasServerCustomerReceiptsReadAccess(
  member: WorkspaceMemberRecord | null | undefined,
  nowISO: string = new Date().toISOString(),
): boolean {
  if (!member) return false;
  if (isSoleSystemAdmin(member)) return true;
  if (isP04OnlyMember(member)) return false;
  const eff = evaluateEffectivePermissions(member, nowISO);
  if (!eff.isActive) return false;
  if (eff.isOwner || eff.roles.includes('ADMINISTRATOR')) return true;
  if (Array.isArray(member.allowedTabs) && !member.allowedTabs.includes('archive') && !member.allowedTabs.includes('project_control') && !member.allowedTabs.includes('dashboard') && !member.allowedTabs.includes('reports') && !member.allowedTabs.includes('forecast')) {
    return false;
  }
  return (
    hasModuleActionPermission(eff, 'contracts', 'view') ||
    hasModuleActionPermission(eff, 'accounts_receivable', 'view')
  );
}

/**
 * Kiểm tra phía máy chủ quyền đọc Quỹ chi chung (KNA_Quy_chi_chung).
 */
export function hasServerCommonFundReadAccess(
  member: WorkspaceMemberRecord | null | undefined,
  nowISO: string = new Date().toISOString(),
): boolean {
  if (!member) return false;
  if (isSoleSystemAdmin(member)) return true;
  if (isP04OnlyMember(member)) return false;
  const eff = evaluateEffectivePermissions(member, nowISO);
  if (!eff.isActive) return false;
  if (eff.isOwner || eff.roles.includes('ADMINISTRATOR')) return true;
  if (Array.isArray(member.allowedTabs) && !member.allowedTabs.includes('common_fund')) {
    return false;
  }
  return hasModuleActionPermission(eff, 'common_fund', 'view');
}

/**
 * Kiểm tra phía máy chủ quyền đọc Đầu tư tài chính (KNA_Dau_tu).
 */
export function hasServerInvestmentReadAccess(
  member: WorkspaceMemberRecord | null | undefined,
  nowISO: string = new Date().toISOString(),
): boolean {
  if (!member) return false;
  if (isSoleSystemAdmin(member)) return true;
  if (isP04OnlyMember(member)) return false;
  const eff = evaluateEffectivePermissions(member, nowISO);
  if (!eff.isActive) return false;
  if (eff.isOwner || eff.roles.includes('ADMINISTRATOR')) return true;
  if (Array.isArray(member.allowedTabs) && !member.allowedTabs.includes('investments')) {
    return false;
  }
  return hasModuleActionPermission(eff, 'investment_portfolio', 'view');
}

export type ServerSheetWriteTarget = 'common_fund' | 'investment';

/**
 * Kiểm định quyền phía máy chủ cho luồng ghi ngược Web -> Google Sheets:
 * - `common_fund`: ghi vào tab Nhật ký quỹ của `KNA_Quy_chi_chung` (chỉ Admin/CFO hoặc thành viên có quyền nhập/sửa Quỹ chung).
 * - `investment`: ghi vào `KNA_Dau_tu` (chỉ Admin/CFO hoặc thành viên có quyền nhập/sửa Đầu tư tài chính).
 */
export function authorizeSheetWriteActionServer(params: {
  actor: WorkspaceMemberRecord | null | undefined;
  target: ServerSheetWriteTarget;
  entityId?: string;
  nowISO?: string;
}): { ok: boolean; code?: string; message?: string } {
  const { actor, target, entityId, nowISO = new Date().toISOString() } = params;
  if (!actor || actor.status !== 'ACTIVE') {
    return {
      ok: false,
      code: 'ACTOR_INACTIVE',
      message: 'Tài khoản không hợp lệ hoặc đã bị khóa truy cập.',
    };
  }
  if (isSoleSystemAdmin(actor)) {
    return { ok: true };
  }
  const eff = evaluateEffectivePermissions(actor, nowISO);
  if (!eff.isActive) {
    return {
      ok: false,
      code: 'ACTOR_INACTIVE',
      message: `Tài khoản đang ở trạng thái ${eff.effectiveStatus}.`,
    };
  }
  if (entityId && !eff.allEntitiesAllowed && !eff.allowedEntityIds.includes(entityId)) {
    return {
      ok: false,
      code: 'ENTITY_OUT_OF_SCOPE',
      message: `Bạn không có quyền ghi dữ liệu cho pháp nhân ${entityId}.`,
    };
  }

  if (target === 'common_fund') {
    if (Array.isArray(actor.allowedTabs) && !actor.allowedTabs.includes('common_fund')) {
      return {
        ok: false,
        code: 'TAB_LOCKED',
        message: 'Tab Quỹ chung chưa được cấp quyền cho tài khoản này.',
      };
    }
    const allowed =
      hasModuleActionPermission(eff, 'common_fund', 'create') ||
      hasModuleActionPermission(eff, 'common_fund', 'edit');
    if (!allowed) {
      return {
        ok: false,
        code: 'FORBIDDEN_COMMON_FUND_WRITE',
        message: 'Bạn không có quyền nhập chi tiêu Quỹ chung (KNA_Quy_chi_chung).',
      };
    }
    return { ok: true };
  }

  if (Array.isArray(actor.allowedTabs) && !actor.allowedTabs.includes('investments')) {
    return {
      ok: false,
      code: 'TAB_LOCKED',
      message: 'Tab Đầu tư tài chính chưa được cấp quyền cho tài khoản này.',
    };
  }
  const allowedInv =
    hasModuleActionPermission(eff, 'investment_portfolio', 'create') ||
    hasModuleActionPermission(eff, 'investment_portfolio', 'edit');
  if (!allowedInv) {
    return {
      ok: false,
      code: 'FORBIDDEN_INVESTMENT_WRITE',
      message: 'Bạn không có quyền ghi giao dịch Đầu tư tài chính (KNA_Dau_tu).',
    };
  }
  return { ok: true };
}

export type ProjectServerAction =
  | 'ASSIGN_LEAD'
  | 'REVOKE_MEMBER'
  | 'MANAGE_TASKS'
  | 'UPDATE_COLLECTION_DATE'
  | 'TRANSITION_TASK_STATUS'
  | 'APPROVE_COLLECTION_CHANGE'
  | 'RECONCILE_RECEIPT_ALLOCATION';

/**
 * Kiểm định quyền phía server cho mọi hành động trọng yếu của phân hệ Project & Dòng tiền.
 */
export function authorizeProjectActionServer(params: {
  action: ProjectServerAction;
  actor: WorkspaceMemberRecord | null | undefined;
  project?: ProjectRecord | null;
  memberships: ProjectMembership[];
  task?: ProjectTask | null;
  nextTaskStatus?: ProjectTaskStatus;
}): { ok: boolean; code?: string; message?: string } {
  const { action, actor, project, memberships, task, nextTaskStatus } = params;
  if (!actor || actor.status !== 'ACTIVE') {
    return {
      ok: false,
      code: 'ACTOR_INACTIVE',
      message: 'Tài khoản không hợp lệ hoặc đã bị khóa truy cập.',
    };
  }

  switch (action) {
    case 'RECONCILE_RECEIPT_ALLOCATION':
      if (!isSoleSystemAdmin(actor)) {
        return {
          ok: false,
          code: 'ADMIN_ONLY_RECONCILIATION',
          message: 'Chỉ Admin hệ thống mới được đối soát/phân bổ nội bộ khoản tiền sai mã đợt.',
        };
      }
      return { ok: true };

    case 'ASSIGN_LEAD':
    case 'REVOKE_MEMBER':
    case 'APPROVE_COLLECTION_CHANGE':
      if (!canAssignProjectLead(actor) && !isSoleSystemAdmin(actor)) {
        return {
          ok: false,
          code: 'ADMIN_ONLY',
          message: 'Chỉ Admin hệ thống mới có quyền thực hiện thao tác quản trị này.',
        };
      }
      return { ok: true };

    case 'MANAGE_TASKS':
      if (!project || !canManageProjectTasks(actor, project, memberships)) {
        return {
          ok: false,
          code: 'FORBIDDEN_TASK_MANAGEMENT',
          message: 'Chỉ Admin hoặc Lead của dự án chưa bị khóa mới được giao/điều phối công việc.',
        };
      }
      return { ok: true };

    case 'UPDATE_COLLECTION_DATE':
      if (!project || !canUpdateExpectedCollectionDate(actor, project, memberships)) {
        return {
          ok: false,
          code: 'FORBIDDEN_COLLECTION_UPDATE',
          message: 'Chỉ Admin hoặc Lead của dự án mới được cập nhật ngày dự kiến thu tiền.',
        };
      }
      return { ok: true };

    case 'TRANSITION_TASK_STATUS':
      if (!project || !task || !nextTaskStatus) {
        return { ok: false, code: 'MISSING_TASK_CONTEXT', message: 'Thiếu ngữ cảnh công việc.' };
      }
      return validateTaskStatusTransition({
        actor,
        project,
        memberships,
        task,
        nextStatus: nextTaskStatus,
      });

    default:
      return { ok: false, code: 'UNKNOWN_ACTION', message: 'Hành động không được hỗ trợ.' };
  }
}

