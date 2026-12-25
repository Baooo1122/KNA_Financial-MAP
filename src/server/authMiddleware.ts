import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { NineTabReadOnlyBundle } from '../domain/financialOverview.ts';
import {
  evaluateEffectivePermissions,
  hasModuleActionPermission,
  isDesignatedRootAdminEmail,
  type EffectiveMemberPermissions,
  type WorkspaceMemberRecord,
} from '../domain/iamV22.ts';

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

  if (!eff.isActive) {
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
